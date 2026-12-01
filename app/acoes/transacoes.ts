'use server'

/*
 * Lançamentos: adicionar, atualizar e excluir.
 */
import { DataISO, dataNoMes, partes } from '@/app/lib/datas'
import { centavosParaReais, distribuirParcelas } from '@/app/lib/money'
import type { EscopoEdicao, FormaPagamentoTransacao, TipoTransacao } from '@/app/lib/types'
import { ErroValidacao, MAX_PARCELAS, Resultado, executar, mensagemDoBanco, obterContexto, validarCategoria, validarCentavos, validarData, validarMes, validarNome } from './_base'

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
