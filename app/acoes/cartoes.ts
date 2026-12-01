'use server'

/*
 * Cartões de crédito, compras no cartão e faturas (FASE 3).
 */
import { MAX_CENTAVOS, centavosParaReais, distribuirParcelas } from '@/app/lib/money'
import type { Cartao, CartaoComResumo, FaturaDetalhada, FaturaResumo } from '@/app/lib/types'
import { ErroValidacao, MAX_PARCELAS, Resultado, executar, mensagemDoBanco, obterContexto, validarCategoria, validarCentavos, validarData, validarNome } from './_base'
import { carregarResumoFaturas, somarReaisEmCentavos } from './_resumoFaturas'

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
