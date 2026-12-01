'use server'

/*
 * Parcelamentos: listar, excluir parcela/parcelamento e cancelar futuras.
 */
import type { ParcelamentoComParcelas } from '@/app/lib/types'
import { Resultado, executar, mensagemDoBanco, obterContexto } from './_base'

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
