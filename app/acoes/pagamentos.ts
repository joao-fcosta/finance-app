'use server'

/*
 * Pagamento/recebimento: marcar, desfazer, valor pago e lote.
 */
import { centavosParaReais, reaisParaCentavos } from '@/app/lib/money'
import { ErroValidacao, Resultado, executar, mensagemDoBanco, obterContexto, validarCentavos } from './_base'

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
