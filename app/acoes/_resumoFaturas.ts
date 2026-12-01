/*
 * Resumo das faturas (RPC resumo_faturas), usado por cartões e pelo painel.
 * Só servidor.
 */
import { reaisParaCentavos } from '@/app/lib/money'
import type { FaturaResumo } from '@/app/lib/types'
import { ClienteSupabase, ErroBanco } from './_base'

/*
 * =====================================================
 * CARTÕES E FATURAS (FASE 3)
 * =====================================================
 */

export function somarReaisEmCentavos(valores: (number | null | undefined)[]): number {
  return valores.reduce<number>((total, v) => total + (v == null ? 0 : reaisParaCentavos(Number(v))), 0)
}

export type ResumoFatura = FaturaResumo & { cartao_nome: string }

export interface LinhaResumoFatura {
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
export async function carregarResumoFaturas(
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

export function paraResumoFatura(f: LinhaResumoFatura): ResumoFatura {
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
