'use server'

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { DataISO, dataNoMes, dataValida, hoje, partes } from '@/app/lib/datas'
import { adicionarMeses, normalizarMes } from '@/app/lib/meses'
import {
  Compromisso,
  FaturaPainel,
  MesFuturo,
  ResumoMes,
  TransacaoPainel,
  compromissosFuturos,
  montarCompromissos,
  proximosVencimentos,
  resumirMes,
} from '@/app/lib/painel'
import { normalizarBusca } from '@/app/lib/filtros'
import type { ProgressoDados } from '@/app/lib/primeirosPassos'
import { Frequencia, horizonteGeracao } from '@/app/lib/recorrencias'
import { MAX_CENTAVOS, centavosParaReais, distribuirParcelas, formatarCentavos, reaisParaCentavos } from '@/app/lib/money'
import type {
  Cartao,
  CartaoComResumo,
  Categoria,
  CategoriaComUso,
  EscopoEdicao,
  FaturaDetalhada,
  FaturaResumo,
  FormaPagamentoTransacao,
  ParcelamentoComParcelas,
  Recorrencia,
  TipoTransacao,
  Transacao,
} from '@/app/lib/types'

async function criarSupabase() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },

        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          } catch {
            // O proxy já cuida da atualização das cookies.
          }
        },
      },
    }
  )
}

/*
 * =====================================================
 * INFRAESTRUTURA
 * =====================================================
 *
 * Mutações retornam um Resultado em vez de lançar exceção: em produção
 * o Next.js oculta a mensagem de erros lançados por Server Actions, e o
 * usuário veria apenas um erro genérico.
 */

type ClienteSupabase = Awaited<ReturnType<typeof criarSupabase>>

export type Resultado<T = undefined> =
  | { ok: true; mensagem: string; dados?: T }
  | { ok: false; erro: string }

class ErroValidacao extends Error {}

interface ErroBanco {
  code?: string
  message: string
}

const MAX_PARCELAS = 120

/** Traduz erros do banco para mensagens seguras de exibir. */
function mensagemDoBanco(error: ErroBanco, padrao: string) {
  console.error(padrao, error)

  // Erros de regra de negócio lançados pelas funções RPC (raise exception
  // com errcode 22023) já têm mensagem pensada para o usuário.
  if (error.code === '22023' || error.code === 'P0002') {
    return error.message
  }

  // unique_violation em cartões/faturas: operação repetida.
  if (error.code === '23505') {
    return 'Este registro já existe.'
  }

  // numeric_value_out_of_range: soma acima do limite de numeric(10,2).
  if (error.code === '22003') {
    return `O valor excede o limite de ${formatarCentavos(MAX_CENTAVOS)}.`
  }

  // foreign_key_violation: excluir cartão que ainda tem compras ou
  // recorrências; ou referência a registro inexistente/de outro usuário.
  if (error.code === '23503') {
    if (/table "cartoes"/.test(error.message)) {
      return 'Este cartão tem compras ou recorrências registradas. Desative-o para mantê-lo no histórico.'
    }
    if (/categoria/.test(error.message)) {
      return 'Categoria não encontrada. Escolha outra.'
    }
    return 'Registro relacionado não encontrado.'
  }

  return padrao
}

async function executar<T>(
  operacao: () => Promise<Resultado<T>>,
  padrao: string
): Promise<Resultado<T>> {
  try {
    return await operacao()
  } catch (error) {
    if (error instanceof ErroValidacao) {
      return { ok: false, erro: error.message }
    }

    console.error(padrao, error)
    return { ok: false, erro: padrao }
  }
}

async function obterContexto() {
  const supabase = await criarSupabase()

  // Valida o JWT localmente (sem ida ao servidor do Auth). As consultas
  // continuam protegidas pelo RLS, que confere o mesmo token no banco.
  const { data, error } = await supabase.auth.getClaims()
  const usuarioId = data?.claims?.sub

  if (error || !usuarioId) {
    throw new ErroValidacao('Sua sessão expirou. Entre novamente.')
  }

  return { supabase, user: { id: usuarioId } }
}

export interface Perfil {
  nome: string | null
  email: string | null
  avatarUrl: string | null
}

/** Dados da conta Google exibidos no menu de perfil (do próprio JWT). */
export async function obterPerfil(): Promise<Perfil> {
  const supabase = await criarSupabase()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  const meta = (claims?.user_metadata ?? {}) as Record<string, unknown>
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

  return {
    nome: texto(meta.full_name) ?? texto(meta.name),
    email: texto(claims?.email),
    avatarUrl: texto(meta.avatar_url) ?? texto(meta.picture),
  }
}

function validarNome(nome: string) {
  const limpo = nome.trim()

  if (!limpo) {
    throw new ErroValidacao('Informe o nome da transação.')
  }

  if (limpo.length > 120) {
    throw new ErroValidacao('O nome deve ter no máximo 120 caracteres.')
  }

  return limpo
}

function validarCentavos(valorCentavos: number) {
  if (!Number.isInteger(valorCentavos) || valorCentavos <= 0) {
    throw new ErroValidacao('O valor deve ser maior que zero.')
  }

  if (valorCentavos > MAX_CENTAVOS) {
    throw new ErroValidacao(`O valor máximo é ${formatarCentavos(MAX_CENTAVOS)}.`)
  }

  return valorCentavos
}

function validarMes(mes: string) {
  const normalizado = normalizarMes(mes)

  if (!normalizado) {
    throw new ErroValidacao('Mês de referência inválido.')
  }

  return normalizado
}

function validarCategoria(tipo: TipoTransacao, categoriaId?: number) {
  if (tipo !== 'despesa') {
    return null
  }

  // A posse da categoria é garantida pela FK composta (categoria_id, usuario_id).
  if (categoriaId === undefined || !Number.isInteger(categoriaId) || categoriaId <= 0) {
    throw new ErroValidacao('Selecione uma categoria.')
  }

  return categoriaId
}

/*
 * =====================================================
 * ADICIONAR TRANSAÇÃO
 * =====================================================
 */

interface NovaTransacao {
  nome: string
  /** Valor TOTAL em centavos inteiros. */
  valorCentavos: number
  mesReferencia: string
  tipo: TipoTransacao
  categoriaId?: number
  parcelas?: number
  /** Pix, débito ou dinheiro. Crédito usa registrarCompraCartao. */
  formaPagamento?: Exclude<FormaPagamentoTransacao, 'credito'> | null
  /** Data de vencimento "YYYY-MM-DD" (opcional; só despesa única). */
  dataVencimento?: string | null
}

const FORMAS_SEM_CARTAO = ['dinheiro', 'pix', 'debito']

/** Vencimento opcional: data válida e dentro do mês de referência. */
function validarVencimento(data: string | null | undefined, mesReferencia: string): DataISO | null {
  if (!data) return null
  const valida = validarData(data, 'Data de vencimento inválida.')
  if (valida.slice(0, 7) !== mesReferencia) {
    throw new ErroValidacao('O vencimento deve ser no mês de referência.')
  }
  return valida
}

export async function adicionarTransacao(
  dados: NovaTransacao
): Promise<Resultado<{ parcelamentoId?: string }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    if (dados.tipo !== 'receita' && dados.tipo !== 'despesa') {
      throw new ErroValidacao('Tipo de transação inválido.')
    }

    const nome = validarNome(dados.nome)
    const totalCentavos = validarCentavos(dados.valorCentavos)
    const mesReferencia = validarMes(dados.mesReferencia)
    const categoriaId = validarCategoria(dados.tipo, dados.categoriaId)
    const quantidade = dados.parcelas ?? 1
    const formaPagamento =
      dados.tipo === 'despesa' && dados.formaPagamento && FORMAS_SEM_CARTAO.includes(dados.formaPagamento)
        ? dados.formaPagamento
        : null

    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS) {
      throw new ErroValidacao(`A quantidade de parcelas deve ser entre 2 e ${MAX_PARCELAS}.`)
    }

    /*
     * Transação simples
     */
    if (quantidade === 1) {
      const dataVencimento = dados.tipo === 'despesa' ? validarVencimento(dados.dataVencimento, mesReferencia) : null

      const { error } = await supabase.from('transacoes').insert({
        usuario_id: user.id,
        nome,
        mes_referencia: mesReferencia,
        valor_estimado: centavosParaReais(totalCentavos),
        tipo: dados.tipo,
        categoria_id: categoriaId,
        parcelamento_id: null,
        numero_parcela: null,
        data_vencimento: dataVencimento,
        ...(formaPagamento ? { forma_pagamento: formaPagamento } : {}),
      })

      if (error) {
        return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível salvar a transação.') }
      }

      return {
        ok: true,
        mensagem: dados.tipo === 'receita' ? 'Receita adicionada.' : 'Despesa adicionada.',
      }
    }

    /*
     * Parcelamento
     *
     * A distribuição é feita em centavos inteiros (sem perda) e o
     * parcelamento + parcelas são criados em uma única transação no
     * banco (RPC criar_parcelamento).
     */
    if (dados.tipo !== 'despesa') {
      throw new ErroValidacao('Somente despesas podem ser parceladas.')
    }

    if (quantidade > totalCentavos) {
      throw new ErroValidacao('O valor total é pequeno demais para essa quantidade de parcelas.')
    }

    const valores = distribuirParcelas(totalCentavos, quantidade).map(centavosParaReais)

    const { data, error } = await supabase.rpc('criar_parcelamento', {
      p_nome: nome,
      p_tipo: dados.tipo,
      p_categoria_id: categoriaId,
      p_mes_inicio: mesReferencia,
      p_valores: valores,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível criar o parcelamento.') }
    }

    // A RPC da FASE 1 não recebe a forma de pagamento; completa aqui.
    if (formaPagamento && data) {
      const { error: formaError } = await supabase
        .from('transacoes')
        .update({ forma_pagamento: formaPagamento })
        .eq('parcelamento_id', data as string)
        .eq('usuario_id', user.id)
      if (formaError) {
        console.error('Erro ao registrar a forma de pagamento do parcelamento:', formaError)
      }
    }

    return {
      ok: true,
      mensagem: `Parcelamento criado em ${quantidade} parcelas.`,
      dados: { parcelamentoId: data as string },
    }
  }, 'Não foi possível salvar a transação.')
}

/*
 * =====================================================
 * ATUALIZAR TRANSAÇÃO
 * =====================================================
 *
 * - Transação simples: atualiza o próprio registro.
 * - Parcela: usa a RPC editar_parcela com escopo explícito:
 *     'unica'   → somente esta parcela
 *     'futuras' → esta e as próximas não pagas
 */

interface AtualizacaoTransacao {
  id: string
  nome: string
  valorCentavos: number
  mesReferencia: string
  categoriaId?: number
  escopo?: EscopoEdicao
  /**
   * Vencimento "YYYY-MM-DD". Despesa avulsa: null remove a data.
   * Ocorrência de recorrência: null/ausente mantém o dia, ajustado ao mês.
   */
  dataVencimento?: string | null
}

export async function atualizarTransacao(
  dados: AtualizacaoTransacao
): Promise<Resultado<{ afetadas: number }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    const nome = validarNome(dados.nome)
    const valorCentavos = validarCentavos(dados.valorCentavos)
    const mesReferencia = validarMes(dados.mesReferencia)

    const { data: transacao, error: buscaError } = await supabase
      .from('transacoes')
      .select('*')
      .eq('id', dados.id)
      .eq('usuario_id', user.id)
      .single()

    if (buscaError || !transacao) {
      return { ok: false, erro: 'Transação não encontrada.' }
    }

    const categoriaId = validarCategoria(transacao.tipo, dados.categoriaId)

    if (transacao.fatura_id && transacao.mes_referencia !== mesReferencia) {
      throw new ErroValidacao(
        'Compras no cartão ficam na fatura definida pela data da compra. Para mudar, exclua e lance novamente.'
      )
    }

    const despesaAvulsa =
      transacao.tipo === 'despesa' && !transacao.recorrencia_id && !transacao.parcelamento_id && !transacao.fatura_id
    const vencimentoEditavel = despesaAvulsa || !!transacao.recorrencia_id

    let dataVencimento: string | null = transacao.data_vencimento ?? null
    if (despesaAvulsa && dados.dataVencimento !== undefined) {
      dataVencimento = validarVencimento(dados.dataVencimento, mesReferencia)
    } else if (transacao.recorrencia_id && dados.dataVencimento) {
      dataVencimento = validarVencimento(dados.dataVencimento, mesReferencia)
    } else if (dataVencimento && dataVencimento.slice(0, 7) !== mesReferencia) {
      // Movida de mês: o vencimento acompanha (mesmo dia, ajustado ao
      // tamanho do mês). Edição individual não altera a recorrência.
      const [ano, mes] = mesReferencia.split('-').map(Number)
      dataVencimento = dataNoMes(ano, mes, partes(dataVencimento).dia)
    }

    if (transacao.parcelamento_id) {
      const escopo: EscopoEdicao = dados.escopo ?? 'unica'

      const { data, error } = await supabase.rpc('editar_parcela', {
        p_transacao_id: dados.id,
        p_escopo: escopo,
        p_nome: nome,
        p_valor: centavosParaReais(valorCentavos),
        p_mes: mesReferencia,
        p_categoria_id: categoriaId,
      })

      if (error) {
        return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a parcela.') }
      }

      const afetadas = Number(data ?? 0)

      return {
        ok: true,
        mensagem:
          escopo === 'unica'
            ? 'Parcela atualizada.'
            : `${afetadas} ${afetadas === 1 ? 'parcela atualizada' : 'parcelas atualizadas'}.`,
        dados: { afetadas },
      }
    }

    const { error } = await supabase
      .from('transacoes')
      .update({
        nome,
        valor_estimado: centavosParaReais(valorCentavos),
        mes_referencia: mesReferencia,
        categoria_id: categoriaId,
        ...(vencimentoEditavel ? { data_vencimento: dataVencimento } : {}),
      })
      .eq('id', dados.id)
      .eq('usuario_id', user.id)

    if (error) {
      if (error.code === '23505') {
        return { ok: false, erro: 'Já existe uma ocorrência desta recorrência nessa data.' }
      }
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a transação.') }
    }

    return { ok: true, mensagem: 'Transação atualizada.', dados: { afetadas: 1 } }
  }, 'Não foi possível atualizar a transação.')
}

/*
 * =====================================================
 * BUSCA EM TODOS OS MESES
 * =====================================================
 */

/** Máximo de resultados devolvidos (os mais recentes). */
const LIMITE_BUSCA = 50

export type LancamentoBusca = TransacaoPainel

export interface ResultadoBusca {
  resultados: LancamentoBusca[]
  /** Há mais resultados além dos LIMITE_BUSCA mais recentes. */
  mais: boolean
}

/**
 * Procura pelo nome (e pelo nome da categoria) em todos os meses, sem
 * diferenciar acentos. Os mais recentes primeiro (RPC buscar_lancamentos,
 * FASE 8).
 */
export async function buscarEmTodosOsMeses(texto: string, categoriasCombinam: number[] = []): Promise<ResultadoBusca> {
  const busca = normalizarBusca(String(texto ?? ''))
  if (busca.length < 2) return { resultados: [], mais: false }
  if (busca.length > 100) throw new Error('Busca longa demais.')

  const { supabase } = await obterContexto()
  // Ids das categorias do usuário cujo nome combina com o texto (o app já
  // as tem carregadas). A função filtra por usuário: ids de outros não acham nada.
  const categorias = (Array.isArray(categoriasCombinam) ? categoriasCombinam : [])
    .filter((id) => Number.isInteger(id) && id > 0)
    .slice(0, 100)

  const { data, error } = await supabase.rpc('buscar_lancamentos', {
    p_texto: busca,
    p_categorias: categorias,
    p_limite: LIMITE_BUSCA + 1,
  })

  if (error) {
    console.error('Erro na busca:', error)
    throw new Error('Não foi possível buscar agora.')
  }

  const linhas = (data ?? []) as LancamentoBusca[]
  return { resultados: linhas.slice(0, LIMITE_BUSCA), mais: linhas.length > LIMITE_BUSCA }
}

/*
 * =====================================================
 * BUSCAR PARCELAMENTOS
 * =====================================================
 */
export async function buscarParcelamentos(): Promise<ParcelamentoComParcelas[]> {
  const { supabase, user } = await obterContexto()

  const { data, error } = await supabase
    .from('parcelamentos')
    .select(`
      id,
      nome,
      total_parcelas,
      valor_total,
      valor_contratado,
      parcelas:transacoes!transacoes_parcelamento_usuario_fkey (
        id,
        nome,
        mes_referencia,
        valor_estimado,
        valor_real,
        tipo,
        categoria_id,
        numero_parcela,
        status_pagamento,
        pago_em
      )
    `)
    .eq('usuario_id', user.id)

  if (error) {
    console.error('Erro ao buscar parcelamentos:', error)
    throw new Error('Não foi possível carregar seus parcelamentos.')
  }

  return (data ?? []) as unknown as ParcelamentoComParcelas[]
}

/*
 * =====================================================
 * PAGAMENTO
 * =====================================================
 */
export async function definirPagamento(
  id: string,
  pago: boolean
): Promise<Resultado<{ pagoEm: string | null }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    const pagoEm = pago ? new Date().toISOString() : null

    const { data, error } = await supabase
      .from('transacoes')
      .update({
        status_pagamento: pago ? 'pago' : 'pendente',
        pago_em: pagoEm,
        // Desfazer também descarta o valor efetivamente pago/recebido.
        ...(pago ? {} : { valor_real: null }),
      })
      .eq('id', id)
      .eq('usuario_id', user.id)
      .select('id, tipo')

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar o pagamento.') }
    }

    if (!data || data.length === 0) {
      return { ok: false, erro: 'Transação não encontrada.' }
    }

    const receita = data[0].tipo === 'receita'

    return {
      ok: true,
      mensagem: receita
        ? pago ? 'Marcada como recebida.' : 'Recebimento desfeito.'
        : pago ? 'Marcada como paga.' : 'Pagamento desfeito.',
      dados: { pagoEm },
    }
  }, 'Não foi possível atualizar o pagamento.')
}

const MAX_LOTE = 300
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function validarIds(ids: unknown): string[] {
  if (!Array.isArray(ids) || ids.length === 0) throw new ErroValidacao('Selecione ao menos um lançamento.')
  if (ids.length > MAX_LOTE) throw new ErroValidacao(`Selecione no máximo ${MAX_LOTE} lançamentos por vez.`)
  if (!ids.every((id) => typeof id === 'string' && FORMATO_UUID.test(id))) throw new ErroValidacao('Seleção inválida.')
  return [...new Set(ids as string[])]
}

/** Status anterior de cada item marcado em lote (para o "Desfazer"). */
export interface AlteracaoLote {
  pendentes: string[]
  semStatus: string[]
}

/**
 * Marca vários lançamentos como pagos/recebidos de uma vez. Só altera o
 * que está pendente (ou despesa sem status): nada já pago tem a data
 * sobrescrita. Compras no cartão ficam de fora (pagas pela fatura).
 */
export async function marcarPagosEmLote(ids: string[]): Promise<Resultado<AlteracaoLote>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const selecionados = validarIds(ids)

    const { data: linhas, error: buscaError } = await supabase
      .from('transacoes')
      .select('id, tipo, status_pagamento')
      .eq('usuario_id', user.id)
      .is('fatura_id', null)
      .in('id', selecionados)

    if (buscaError) {
      return { ok: false, erro: mensagemDoBanco(buscaError, 'Não foi possível atualizar os lançamentos.') }
    }

    // Receita sem status já conta como recebida; despesa sem status, não.
    const alvos = (linhas ?? []).filter(
      (t) => t.status_pagamento === 'pendente' || (t.status_pagamento === null && t.tipo === 'despesa')
    )
    if (alvos.length === 0) {
      return { ok: false, erro: 'Nenhum dos selecionados está pendente.' }
    }

    const { error } = await supabase
      .from('transacoes')
      .update({ status_pagamento: 'pago', pago_em: new Date().toISOString() })
      .eq('usuario_id', user.id)
      .in('id', alvos.map((t) => t.id))

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar os lançamentos.') }
    }

    const receitas = alvos.filter((t) => t.tipo === 'receita').length
    const n = alvos.length
    const mensagem =
      receitas === 0
        ? `${n} ${n === 1 ? 'conta marcada como paga' : 'contas marcadas como pagas'}.`
        : receitas === n
          ? `${n} ${n === 1 ? 'receita marcada como recebida' : 'receitas marcadas como recebidas'}.`
          : `${n} lançamentos marcados como pagos ou recebidos.`

    return {
      ok: true,
      mensagem,
      dados: {
        pendentes: alvos.filter((t) => t.status_pagamento === 'pendente').map((t) => t.id),
        semStatus: alvos.filter((t) => t.status_pagamento === null).map((t) => t.id),
      },
    }
  }, 'Não foi possível atualizar os lançamentos.')
}

/** Desfaz um marcarPagosEmLote, devolvendo cada item ao status anterior. */
export async function desfazerPagosEmLote(alteracao: AlteracaoLote): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const grupos: [string[], 'pendente' | null][] = [
      [alteracao.pendentes ?? [], 'pendente'],
      [alteracao.semStatus ?? [], null],
    ]
    let total = 0

    for (const [ids, status] of grupos) {
      if (ids.length === 0) continue
      const validos = validarIds(ids)
      const { data, error } = await supabase
        .from('transacoes')
        .update({ status_pagamento: status, pago_em: null, valor_real: null })
        .eq('usuario_id', user.id)
        .eq('status_pagamento', 'pago')
        .in('id', validos)
        .select('id')

      if (error) {
        return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível desfazer.') }
      }
      total += data?.length ?? 0
    }

    return { ok: true, mensagem: `${total} ${total === 1 ? 'lançamento voltou' : 'lançamentos voltaram'} a ficar pendente.` }
  }, 'Não foi possível desfazer.')
}

/**
 * Valor efetivamente pago (despesa) ou recebido (receita), quando difere
 * do previsto. Igual ao previsto → valor_real fica vazio. Só para
 * transações pagas/recebidas (receitas antigas sem status contam como
 * recebidas). Compras no cartão são ajustadas pela fatura.
 */
export async function registrarValorPago(id: string, valorCentavos: number): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const centavos = validarCentavos(valorCentavos)

    const { data: transacao, error: buscaError } = await supabase
      .from('transacoes')
      .select('id, tipo, valor_estimado, status_pagamento, fatura_id')
      .eq('id', id)
      .eq('usuario_id', user.id)
      .maybeSingle()

    if (buscaError || !transacao) {
      return { ok: false, erro: 'Transação não encontrada.' }
    }

    const receita = transacao.tipo === 'receita'
    const quitada = transacao.status_pagamento === 'pago' || (receita && transacao.status_pagamento === null)

    if (transacao.fatura_id) {
      throw new ErroValidacao('Compras no cartão são pagas pela fatura.')
    }
    if (!quitada) {
      throw new ErroValidacao(receita ? 'Marque a receita como recebida primeiro.' : 'Marque a conta como paga primeiro.')
    }

    const igualAoPrevisto = centavos === reaisParaCentavos(Number(transacao.valor_estimado))

    const { error } = await supabase
      .from('transacoes')
      .update({ valor_real: igualAoPrevisto ? null : centavosParaReais(centavos) })
      .eq('id', id)
      .eq('usuario_id', user.id)

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível salvar o valor.') }
    }

    return { ok: true, mensagem: receita ? 'Valor recebido atualizado.' : 'Valor pago atualizado.' }
  }, 'Não foi possível salvar o valor.')
}

/*
 * =====================================================
 * EXCLUSÃO
 * =====================================================
 */

/** Exclui uma transação simples (não parcelada). */
export async function excluirTransacao(id: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    const { data: transacao, error: buscaError } = await supabase
      .from('transacoes')
      .select('id, parcelamento_id')
      .eq('id', id)
      .eq('usuario_id', user.id)
      .single()

    if (buscaError || !transacao) {
      return { ok: false, erro: 'Transação não encontrada.' }
    }

    // Parcelas nunca são excluídas por aqui: use excluirParcela ou
    // excluirParcelamento, que deixam a intenção explícita.
    if (transacao.parcelamento_id) {
      return { ok: false, erro: 'Esta transação é uma parcela. Escolha como deseja excluí-la.' }
    }

    const { error } = await supabase
      .from('transacoes')
      .delete()
      .eq('id', id)
      .eq('usuario_id', user.id)

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir a transação.') }
    }

    return { ok: true, mensagem: 'Transação excluída.' }
  }, 'Não foi possível excluir a transação.')
}

/** Exclui somente uma parcela (não paga). */
export async function excluirParcela(id: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const { error } = await supabase.rpc('excluir_parcela', { p_transacao_id: id })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir a parcela.') }
    }

    return { ok: true, mensagem: 'Parcela excluída.' }
  }, 'Não foi possível excluir a parcela.')
}

/** Exclui o parcelamento inteiro e todas as suas parcelas. */
export async function excluirParcelamento(parcelamentoId: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const { data, error } = await supabase.rpc('excluir_parcelamento', {
      p_parcelamento_id: parcelamentoId,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir o parcelamento.') }
    }

    const excluidas = Number(data ?? 0)

    return {
      ok: true,
      mensagem: `Parcelamento excluído (${excluidas} ${excluidas === 1 ? 'parcela' : 'parcelas'}).`,
    }
  }, 'Não foi possível excluir o parcelamento.')
}

/** Cancela só as parcelas pendentes de meses futuros. */
export async function cancelarParcelasFuturas(parcelamentoId: string): Promise<Resultado<{ canceladas: number }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const { data, error } = await supabase.rpc('cancelar_parcelas_futuras', {
      p_parcelamento_id: parcelamentoId,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível cancelar as parcelas futuras.') }
    }

    const canceladas = Number(data ?? 0)

    return {
      ok: true,
      mensagem: `${canceladas} ${canceladas === 1 ? 'parcela futura cancelada' : 'parcelas futuras canceladas'}.`,
      dados: { canceladas },
    }
  }, 'Não foi possível cancelar as parcelas futuras.')
}

/*
 * =====================================================
 * RECORRÊNCIAS (FASE 2)
 * =====================================================
 */

const FREQUENCIAS_VALIDAS: Frequencia[] = ['semanal', 'mensal', 'anual']

function validarData(data: string | null | undefined, mensagem: string): DataISO {
  if (!data || !dataValida(data)) {
    throw new ErroValidacao(mensagem)
  }

  return data
}

interface NovaRecorrencia {
  nome: string
  valorCentavos: number
  tipo: TipoTransacao
  categoriaId?: number
  frequencia: Frequencia
  intervalo: number
  dataInicio: string
  dataFim?: string | null
  /** Mês visualizado, para gerar as ocorrências até ele. */
  mesVisualizado?: string
  formaPagamento?: FormaPagamentoTransacao | null
  cartaoId?: string | null
}

export async function criarRecorrencia(
  dados: NovaRecorrencia
): Promise<Resultado<{ recorrenciaId: string }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    if (dados.tipo !== 'receita' && dados.tipo !== 'despesa') {
      throw new ErroValidacao('Tipo de transação inválido.')
    }

    const nome = validarNome(dados.nome)
    const valorCentavos = validarCentavos(dados.valorCentavos)
    const categoriaId = validarCategoria(dados.tipo, dados.categoriaId)

    if (!FREQUENCIAS_VALIDAS.includes(dados.frequencia)) {
      throw new ErroValidacao('Escolha a frequência.')
    }

    if (!Number.isInteger(dados.intervalo) || dados.intervalo < 1 || dados.intervalo > 24) {
      throw new ErroValidacao('O intervalo deve ser entre 1 e 24.')
    }

    const dataInicio = validarData(dados.dataInicio, 'Informe a data da primeira ocorrência.')
    const dataFim = dados.dataFim ? validarData(dados.dataFim, 'Data final inválida.') : null

    if (dataFim && dataFim < dataInicio) {
      throw new ErroValidacao('A data final deve ser igual ou posterior à primeira ocorrência.')
    }

    const mes = normalizarMes(dados.mesVisualizado ?? '') ?? dataInicio.slice(0, 7)

    const forma = dados.tipo === 'despesa' ? dados.formaPagamento ?? null : null
    if (forma === 'credito' && !dados.cartaoId) {
      throw new ErroValidacao('Escolha o cartão.')
    }

    const parametros = {
      p_nome: nome,
      p_tipo: dados.tipo,
      p_categoria_id: categoriaId,
      p_valor: centavosParaReais(valorCentavos),
      p_frequencia: dados.frequencia,
      p_intervalo: dados.intervalo,
      p_data_inicio: dataInicio,
      p_data_fim: dataFim,
      p_gerar_ate: horizonteGeracao(mes > dataInicio.slice(0, 7) ? mes : dataInicio.slice(0, 7), hoje()),
    }

    const { data, error } = await supabase.rpc('criar_recorrencia_v2', {
      ...parametros,
      p_forma_pagamento: forma,
      p_cartao_id: forma === 'credito' ? dados.cartaoId : null,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível criar a recorrência.') }
    }

    return {
      ok: true,
      mensagem: dados.tipo === 'receita' ? 'Receita recorrente criada.' : 'Conta recorrente criada.',
      dados: { recorrenciaId: data as string },
    }
  }, 'Não foi possível criar a recorrência.')
}

export async function buscarRecorrencias(): Promise<Recorrencia[]> {
  const { supabase, user } = await obterContexto()

  const { data, error } = await supabase
    .from('recorrencias')
    .select('id, nome, tipo, categoria_id, valor, frequencia, intervalo, data_inicio, data_fim, status, created_at')
    .eq('usuario_id', user.id)
    .order('nome', { ascending: true })

  if (error) {
    console.error('Erro ao buscar recorrências:', error)
    throw new Error('Não foi possível carregar suas recorrências.')
  }

  return (data ?? []) as unknown as Recorrencia[]
}

interface EdicaoRecorrencia {
  id: string
  nome: string
  valorCentavos: number
  categoriaId?: number
  dataFim?: string | null
}

export async function editarRecorrencia(dados: EdicaoRecorrencia): Promise<Resultado<{ afetadas: number }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const nome = validarNome(dados.nome)
    const valorCentavos = validarCentavos(dados.valorCentavos)
    const dataFim = dados.dataFim ? validarData(dados.dataFim, 'Data final inválida.') : null

    if (dados.categoriaId !== undefined && ![1, 2, 3].includes(dados.categoriaId)) {
      throw new ErroValidacao('Selecione uma categoria.')
    }

    const { data, error } = await supabase.rpc('editar_recorrencia', {
      p_recorrencia_id: dados.id,
      p_nome: nome,
      p_valor: centavosParaReais(valorCentavos),
      p_categoria_id: dados.categoriaId ?? null,
      p_data_fim: dataFim,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a recorrência.') }
    }

    const afetadas = Number(data ?? 0)

    return {
      ok: true,
      mensagem:
        afetadas > 0
          ? `Recorrência atualizada (${afetadas} ${afetadas === 1 ? 'ocorrência futura' : 'ocorrências futuras'}).`
          : 'Recorrência atualizada.',
      dados: { afetadas },
    }
  }, 'Não foi possível atualizar a recorrência.')
}

type AcaoRecorrencia = 'pausar' | 'reativar' | 'encerrar' | 'excluir'

const MENSAGENS_ACAO: Record<AcaoRecorrencia, { ok: string; erro: string }> = {
  pausar: { ok: 'Recorrência pausada.', erro: 'Não foi possível pausar a recorrência.' },
  reativar: { ok: 'Recorrência reativada.', erro: 'Não foi possível reativar a recorrência.' },
  encerrar: { ok: 'Recorrência encerrada. O histórico foi mantido.', erro: 'Não foi possível encerrar a recorrência.' },
  excluir: { ok: 'Recorrência excluída. O histórico foi mantido.', erro: 'Não foi possível excluir a recorrência.' },
}

export async function alterarStatusRecorrencia(id: string, acao: AcaoRecorrencia): Promise<Resultado> {
  const mensagens = MENSAGENS_ACAO[acao]

  return executar(async () => {
    const { supabase } = await obterContexto()

    if (!mensagens) {
      throw new ErroValidacao('Ação inválida.')
    }

    const chamada =
      acao === 'reativar'
        ? supabase.rpc('reativar_recorrencia', {
            p_recorrencia_id: id,
            p_gerar_ate: horizonteGeracao(hoje().slice(0, 7), hoje()),
          })
        : supabase.rpc(`${acao}_recorrencia`, { p_recorrencia_id: id })

    const { error } = await chamada

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, mensagens.erro) }
    }

    return { ok: true, mensagem: mensagens.ok }
  }, mensagens?.erro ?? 'Não foi possível concluir a operação.')
}

/*
 * =====================================================
 * CARTÕES E FATURAS (FASE 3)
 * =====================================================
 */

function somarReaisEmCentavos(valores: (number | null | undefined)[]): number {
  return valores.reduce<number>((total, v) => total + (v == null ? 0 : reaisParaCentavos(Number(v))), 0)
}

type ResumoFatura = FaturaResumo & { cartao_nome: string }

interface LinhaResumoFatura {
  id: string
  cartao_id: string
  cartao_nome: string
  mes_referencia: string
  data_fechamento: string
  data_vencimento: string
  total: number | string
  pago: number | string
  quantidade_compras: number
}

/**
 * Faturas do usuário com total, pago e quantidade de compras já somados
 * no banco (RPC resumo_faturas, FASE 5). Período opcional, em meses
 * YYYY-MM inclusive. Ordenadas por mês.
 */
async function carregarResumoFaturas(
  supabase: ClienteSupabase,
  periodo: { inicio?: string; fim?: string } = {}
): Promise<{ faturas: ResumoFatura[]; erro: ErroBanco | null }> {
  const { data, error } = await supabase.rpc('resumo_faturas', {
    p_mes_inicio: periodo.inicio ?? null,
    p_mes_fim: periodo.fim ?? null,
  })

  if (error) return { faturas: [], erro: error }

  return { erro: null, faturas: ((data ?? []) as LinhaResumoFatura[]).map(paraResumoFatura) }
}

function paraResumoFatura(f: LinhaResumoFatura): ResumoFatura {
  return {
    id: f.id,
    cartao_id: f.cartao_id,
    cartao_nome: f.cartao_nome,
    mes_referencia: f.mes_referencia,
    data_fechamento: f.data_fechamento,
    data_vencimento: f.data_vencimento,
    totalCentavos: reaisParaCentavos(Number(f.total)),
    pagoCentavos: reaisParaCentavos(Number(f.pago)),
    quantidadeCompras: Number(f.quantidade_compras),
  }
}

/** Cartões com limite utilizado e faturas (total e pago derivados). */
export async function buscarCartoes(): Promise<CartaoComResumo[]> {
  const { supabase, user } = await obterContexto()

  const [cartoes, resumo] = await Promise.all([
    supabase
      .from('cartoes')
      .select('id, nome, bandeira, limite, dia_fechamento, dia_vencimento, ativo')
      .eq('usuario_id', user.id)
      .order('ativo', { ascending: false })
      .order('nome', { ascending: true }),
    carregarResumoFaturas(supabase),
  ])

  const erro = cartoes.error ?? resumo.erro
  if (erro) {
    console.error('Erro ao buscar cartões:', erro)
    throw new Error('Não foi possível carregar seus cartões.')
  }

  // Toda compra no crédito está em uma fatura do mesmo cartão (FK da
  // FASE 5), então compras do cartão = soma dos totais das faturas.
  const faturasPorCartao = new Map<string, FaturaResumo[]>()
  const comprasPorCartao = new Map<string, number>()
  const pagamentosPorCartao = new Map<string, number>()

  for (const f of resumo.faturas) {
    const fatura: FaturaResumo = {
      id: f.id,
      cartao_id: f.cartao_id,
      mes_referencia: f.mes_referencia,
      data_fechamento: f.data_fechamento,
      data_vencimento: f.data_vencimento,
      totalCentavos: f.totalCentavos,
      pagoCentavos: f.pagoCentavos,
      quantidadeCompras: f.quantidadeCompras,
    }
    faturasPorCartao.set(f.cartao_id, [...(faturasPorCartao.get(f.cartao_id) ?? []), fatura])
    comprasPorCartao.set(f.cartao_id, (comprasPorCartao.get(f.cartao_id) ?? 0) + f.totalCentavos)
    pagamentosPorCartao.set(f.cartao_id, (pagamentosPorCartao.get(f.cartao_id) ?? 0) + f.pagoCentavos)
  }

  return ((cartoes.data ?? []) as unknown as CartaoComResumo[]).map((c) => ({
    ...c,
    comprasCentavos: comprasPorCartao.get(c.id) ?? 0,
    pagamentosCentavos: pagamentosPorCartao.get(c.id) ?? 0,
    faturas: faturasPorCartao.get(c.id) ?? [],
  }))
}

interface DadosCartao {
  nome: string
  bandeira?: string | null
  limiteCentavos: number
  diaFechamento: number
  diaVencimento: number
}

function validarCartao(dados: DadosCartao) {
  const nome = dados.nome.trim()
  if (!nome) throw new ErroValidacao('Informe o nome do cartão.')
  if (nome.length > 60) throw new ErroValidacao('O nome deve ter no máximo 60 caracteres.')

  if (!Number.isInteger(dados.limiteCentavos) || dados.limiteCentavos < 0 || dados.limiteCentavos > MAX_CENTAVOS) {
    throw new ErroValidacao('Informe um limite válido.')
  }

  const dias: [number, string][] = [
    [dados.diaFechamento, 'fechamento'],
    [dados.diaVencimento, 'vencimento'],
  ]
  for (const [dia, rotulo] of dias) {
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
      throw new ErroValidacao(`O dia de ${rotulo} deve ser entre 1 e 31.`)
    }
  }

  const bandeira = dados.bandeira?.trim() || null
  if (bandeira && bandeira.length > 30) throw new ErroValidacao('A bandeira deve ter no máximo 30 caracteres.')

  return { nome, bandeira }
}

export async function criarCartao(dados: DadosCartao): Promise<Resultado<{ cartaoId: string }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { nome, bandeira } = validarCartao(dados)

    const { data, error } = await supabase
      .from('cartoes')
      .insert({
        usuario_id: user.id,
        nome,
        bandeira,
        limite: centavosParaReais(dados.limiteCentavos),
        dia_fechamento: dados.diaFechamento,
        dia_vencimento: dados.diaVencimento,
      })
      .select('id')
      .single()

    if (error || !data) {
      return { ok: false, erro: mensagemDoBanco(error ?? { message: 'sem retorno' }, 'Não foi possível cadastrar o cartão.') }
    }

    return { ok: true, mensagem: 'Cartão cadastrado.', dados: { cartaoId: data.id as string } }
  }, 'Não foi possível cadastrar o cartão.')
}

export async function editarCartao(id: string, dados: DadosCartao & { ativo: boolean }): Promise<Resultado> {
  return executar(async () => {
    const { supabase } = await obterContexto()
    const { nome, bandeira } = validarCartao(dados)

    const { error } = await supabase.rpc('editar_cartao', {
      p_cartao_id: id,
      p_nome: nome,
      p_bandeira: bandeira,
      p_limite: centavosParaReais(dados.limiteCentavos),
      p_dia_fechamento: dados.diaFechamento,
      p_dia_vencimento: dados.diaVencimento,
      p_ativo: dados.ativo,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar o cartão.') }
    }

    return { ok: true, mensagem: dados.ativo ? 'Cartão atualizado.' : 'Cartão desativado.' }
  }, 'Não foi possível atualizar o cartão.')
}

/** Exclui um cartão sem compras. Com compras, a orientação é desativar. */
export async function excluirCartao(id: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    const { error } = await supabase.from('cartoes').delete().eq('id', id).eq('usuario_id', user.id)

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir o cartão.') }
    }

    return { ok: true, mensagem: 'Cartão excluído.' }
  }, 'Não foi possível excluir o cartão.')
}

interface CompraCartao {
  cartaoId: string
  nome: string
  /** Valor TOTAL em centavos. */
  valorCentavos: number
  categoriaId?: number
  dataCompra: string
  parcelas?: number
}

/** Registra compra no crédito; a fatura é definida pela data da compra. */
export async function registrarCompraCartao(dados: CompraCartao): Promise<Resultado> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const nome = validarNome(dados.nome)
    const totalCentavos = validarCentavos(dados.valorCentavos)
    const categoriaId = validarCategoria('despesa', dados.categoriaId)
    const dataCompra = validarData(dados.dataCompra, 'Informe a data da compra.')
    const quantidade = dados.parcelas ?? 1

    if (!dados.cartaoId) throw new ErroValidacao('Escolha o cartão.')

    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS) {
      throw new ErroValidacao(`A quantidade de parcelas deve ser entre 1 e ${MAX_PARCELAS}.`)
    }

    if (quantidade > totalCentavos) {
      throw new ErroValidacao('O valor total é pequeno demais para essa quantidade de parcelas.')
    }

    const { error } = await supabase.rpc('registrar_compra_cartao', {
      p_cartao_id: dados.cartaoId,
      p_nome: nome,
      p_categoria_id: categoriaId,
      p_data_compra: dataCompra,
      p_valores: distribuirParcelas(totalCentavos, quantidade).map(centavosParaReais),
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível registrar a compra.') }
    }

    return {
      ok: true,
      mensagem: quantidade > 1 ? `Compra registrada em ${quantidade} faturas.` : 'Compra registrada no cartão.',
    }
  }, 'Não foi possível registrar a compra.')
}

/** Fatura com compras e pagamentos. */
export async function buscarFatura(faturaId: string): Promise<FaturaDetalhada | null> {
  const { supabase, user } = await obterContexto()

  const { data, error } = await supabase
    .from('faturas')
    .select(`
      id, cartao_id, mes_referencia, data_fechamento, data_vencimento,
      compras:transacoes!transacoes_fatura_usuario_fkey (
        id, nome, valor_estimado, valor_real, categoria_id, data_compra,
        numero_parcela, parcelamento_id, recorrencia_id
      ),
      pagamentos:pagamentos_fatura (id, valor, data_pagamento)
    `)
    .eq('id', faturaId)
    .eq('usuario_id', user.id)
    .maybeSingle()

  if (error) {
    console.error('Erro ao buscar fatura:', error)
    throw new Error('Não foi possível carregar a fatura.')
  }

  if (!data) return null

  const fatura = data as unknown as Omit<FaturaDetalhada, 'totalCentavos' | 'pagoCentavos' | 'quantidadeCompras'>
  const compras = [...(fatura.compras ?? [])].sort(
    (a, b) => (a.data_compra ?? '').localeCompare(b.data_compra ?? '') || a.nome.localeCompare(b.nome)
  )
  const pagamentos = [...(fatura.pagamentos ?? [])].sort((a, b) => a.data_pagamento.localeCompare(b.data_pagamento))

  return {
    ...fatura,
    compras,
    pagamentos,
    totalCentavos: somarReaisEmCentavos(compras.map((c) => c.valor_real ?? c.valor_estimado)),
    pagoCentavos: somarReaisEmCentavos(pagamentos.map((p) => p.valor)),
    quantidadeCompras: compras.length,
  }
}

/** Pagamento total ou parcial. Não cria despesa. */
export async function pagarFatura(
  faturaId: string,
  valorCentavos: number,
  dataPagamento: string
): Promise<Resultado<{ pagamentoId: string }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const valor = validarCentavos(valorCentavos)
    const data = validarData(dataPagamento, 'Informe a data do pagamento.')

    const { data: pagamentoId, error } = await supabase.rpc('pagar_fatura', {
      p_fatura_id: faturaId,
      p_valor: centavosParaReais(valor),
      p_data: data,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível registrar o pagamento.') }
    }

    return { ok: true, mensagem: 'Pagamento da fatura registrado.', dados: { pagamentoId: pagamentoId as string } }
  }, 'Não foi possível registrar o pagamento.')
}

export async function desfazerPagamentoFatura(pagamentoId: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()

    const { data, error } = await supabase
      .from('pagamentos_fatura')
      .delete()
      .eq('id', pagamentoId)
      .eq('usuario_id', user.id)
      .select('id')

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível desfazer o pagamento.') }
    }
    if (!data?.length) {
      return { ok: false, erro: 'Pagamento não encontrado.' }
    }

    return { ok: true, mensagem: 'Pagamento desfeito.' }
  }, 'Não foi possível desfazer o pagamento.')
}

/** Lista simples dos cartões (formulários e rótulos). Em caso de erro: vazia. */
/*
 * =====================================================
 * CATEGORIAS (FASE 9)
 * =====================================================
 */

function validarNomeCategoria(nome: string) {
  const limpo = String(nome ?? '').trim().replace(/\s+/g, ' ')
  if (!limpo) throw new ErroValidacao('Informe o nome da categoria.')
  if (limpo.length > 40) throw new ErroValidacao('Use no máximo 40 caracteres.')
  return limpo
}

function validarIdCategoria(id: number) {
  if (!Number.isInteger(id) || id <= 0) throw new ErroValidacao('Categoria inválida.')
  return id
}

function erroCategoria(error: ErroBanco, padrao: string) {
  if (error.code === '23505') return 'Já existe uma categoria com esse nome.'
  return mensagemDoBanco(error, padrao)
}

/**
 * Categorias do usuário (ativas e arquivadas). Quem ainda não tem
 * nenhuma recebe as categorias iniciais.
 */
export async function listarCategorias(): Promise<Categoria[]> {
  const { supabase, user } = await obterContexto()

  const consultar = () =>
    supabase.from('categorias').select('id, nome, ativa').eq('usuario_id', user.id).order('nome', { ascending: true })

  let { data, error } = await consultar()
  if (!error && data && data.length === 0) {
    const criacao = await supabase.rpc('criar_categorias_padrao')
    if (criacao.error) console.error('Erro ao criar categorias iniciais:', criacao.error)
    else ({ data, error } = await consultar())
  }

  if (error) {
    console.error('Erro ao listar categorias:', error)
    return []
  }
  return (data ?? []) as Categoria[]
}

/** Categorias com a quantidade de lançamentos e recorrências (tela de gestão). */
export async function listarCategoriasComUso(): Promise<CategoriaComUso[]> {
  const { supabase } = await obterContexto()
  const { data, error } = await supabase.rpc('categorias_com_uso')
  if (error) {
    console.error('Erro ao listar categorias:', error)
    throw new Error('Não foi possível carregar suas categorias.')
  }
  return (data ?? []) as CategoriaComUso[]
}

export async function criarCategoria(nome: string): Promise<Resultado<{ categoria: Categoria }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .insert({ usuario_id: user.id, nome: validarNomeCategoria(nome) })
      .select('id, nome, ativa')
      .single()

    if (error || !data) {
      return { ok: false, erro: erroCategoria(error ?? { message: 'sem retorno' }, 'Não foi possível criar a categoria.') }
    }
    return { ok: true, mensagem: 'Categoria criada.', dados: { categoria: data as Categoria } }
  }, 'Não foi possível criar a categoria.')
}

export async function renomearCategoria(id: number, nome: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .update({ nome: validarNomeCategoria(nome) })
      .eq('id', validarIdCategoria(id))
      .eq('usuario_id', user.id)
      .select('id')

    if (error) return { ok: false, erro: erroCategoria(error, 'Não foi possível renomear a categoria.') }
    if (!data?.length) return { ok: false, erro: 'Categoria não encontrada.' }
    return { ok: true, mensagem: 'Categoria renomeada.' }
  }, 'Não foi possível renomear a categoria.')
}

/** Arquivar esconde a categoria das opções de novos lançamentos; o histórico fica. */
export async function definirCategoriaAtiva(id: number, ativa: boolean): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .update({ ativa: !!ativa })
      .eq('id', validarIdCategoria(id))
      .eq('usuario_id', user.id)
      .select('id')

    if (error) return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a categoria.') }
    if (!data?.length) return { ok: false, erro: 'Categoria não encontrada.' }
    return { ok: true, mensagem: ativa ? 'Categoria reativada.' : 'Categoria arquivada.' }
  }, 'Não foi possível atualizar a categoria.')
}

/** Exclui; se estiver em uso, move tudo para `destinoId` antes. */
export async function excluirCategoria(id: number, destinoId: number | null): Promise<Resultado<{ movidos: number }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()
    const { data, error } = await supabase.rpc('excluir_categoria', {
      p_categoria_id: validarIdCategoria(id),
      p_destino_id: destinoId === null ? null : validarIdCategoria(destinoId),
    })

    if (error) return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir a categoria.') }
    const movidos = Number(data ?? 0)
    return {
      ok: true,
      mensagem: movidos > 0 ? `Categoria excluída. ${movidos} ${movidos === 1 ? 'item movido' : 'itens movidos'}.` : 'Categoria excluída.',
      dados: { movidos },
    }
  }, 'Não foi possível excluir a categoria.')
}

/*
 * =====================================================
 * PRIMEIROS PASSOS
 * =====================================================
 */

/**
 * O que o usuário já cadastrou, para o roteiro de primeiro acesso.
 * Quatro consultas mínimas (no máximo uma linha cada), em paralelo.
 */
export async function obterPrimeirosPassos(): Promise<ProgressoDados> {
  const { supabase, user } = await obterContexto()
  const existe = async (consulta: PromiseLike<{ data: unknown[] | null; error: ErroBanco | null }>) => {
    const { data, error } = await consulta
    if (error) {
      console.error('Erro ao verificar primeiros passos:', error)
      return true // na dúvida, não insiste com a etapa
    }
    return (data?.length ?? 0) > 0
  }

  const [temReceita, temContaFixa, temCartao, temDespesaAvulsa] = await Promise.all([
    existe(supabase.from('transacoes').select('id').eq('usuario_id', user.id).eq('tipo', 'receita').limit(1)),
    existe(supabase.from('recorrencias').select('id').eq('usuario_id', user.id).eq('tipo', 'despesa').limit(1)),
    existe(supabase.from('cartoes').select('id').eq('usuario_id', user.id).limit(1)),
    existe(
      supabase
        .from('transacoes')
        .select('id')
        .eq('usuario_id', user.id)
        .eq('tipo', 'despesa')
        .is('recorrencia_id', null)
        .limit(1)
    ),
  ])

  return { temReceita, temContaFixa, temCartao, temDespesaAvulsa }
}

export async function listarCartoes(): Promise<Cartao[]> {
  const { supabase, user } = await obterContexto()

  const { data, error } = await supabase
    .from('cartoes')
    .select('id, nome, bandeira, limite, dia_fechamento, dia_vencimento, ativo')
    .eq('usuario_id', user.id)
    .order('nome', { ascending: true })

  if (error) {
    console.error('Erro ao listar cartões:', error)
    return []
  }

  return (data ?? []) as unknown as Cartao[]
}

/*
 * =====================================================
 * PAINEL (FASE 4)
 * =====================================================
 *
 * Indicadores do mês e compromissos, calculados no servidor a partir das
 * mesmas linhas (transacoes e faturas), sem contagem duplicada.
 */

export interface Painel {
  mes: string
  hoje: string
  transacoes: Transacao[]
  resumo: ResumoMes
  faturasDoMes: FaturaPainel[]
  proximos: Compromisso[]
  futuros: MesFuturo[]
}

interface DadosPainelBanco {
  transacoes: Transacao[]
  faturas: LinhaResumoFatura[]
  pendentes: TransacaoPainel[]
}

/*
 * Uma única ida ao banco (RPC carregar_painel, FASE 7): gera as
 * ocorrências recorrentes que faltam e devolve, na mesma transação, as
 * transações do mês, as faturas e os compromissos pendentes. As janelas
 * de datas são calculadas aqui (fuso de Brasília) e enviadas como
 * parâmetros. A sessão é validada localmente (getClaims).
 */
export async function buscarPainel(mesReferencia: string): Promise<Painel> {
  const mes = normalizarMes(mesReferencia)
  if (!mes) throw new Error('Mês de referência inválido.')

  const { supabase } = await obterContexto()

  const dataHoje = hoje()
  const mesHoje = dataHoje.slice(0, 7)
  const pendentesInicio = adicionarMeses(mesHoje, -3)
  const pendentesFim = adicionarMeses(mesHoje, 6)

  const { data, error } = await supabase.rpc('carregar_painel', {
    p_mes: mes,
    p_gerar_ate: horizonteGeracao(mes, dataHoje),
    p_faturas_inicio: [pendentesInicio, mes].sort()[0],
    p_faturas_fim: [pendentesFim, mes].sort()[1],
    p_pendentes_inicio: pendentesInicio,
    p_pendentes_fim: pendentesFim,
  })

  if (error || !data) {
    console.error('Erro ao carregar o painel:', error)
    throw new Error('Não foi possível carregar o painel.')
  }

  const banco = data as DadosPainelBanco
  const transacoes = banco.transacoes

  const faturas: FaturaPainel[] = banco.faturas.map(paraResumoFatura).map((f) => ({
    id: f.id,
    cartao_id: f.cartao_id,
    cartao_nome: f.cartao_nome,
    mes_referencia: f.mes_referencia,
    data_vencimento: f.data_vencimento,
    totalCentavos: f.totalCentavos,
    pagoCentavos: f.pagoCentavos,
  }))

  const faturasDoMes = faturas.filter((f) => f.mes_referencia === mes && (f.totalCentavos > 0 || f.pagoCentavos > 0))
  const compromissos = montarCompromissos(banco.pendentes, faturas, dataHoje)

  return {
    mes,
    hoje: dataHoje,
    transacoes,
    resumo: resumirMes(transacoes, faturasDoMes),
    faturasDoMes,
    proximos: proximosVencimentos(compromissos, dataHoje).slice(0, 8),
    futuros: compromissosFuturos(compromissos, mesHoje, 6),
  }
}
