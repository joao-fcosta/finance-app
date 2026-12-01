'use server'

/*
 * Busca de lançamentos em todos os meses (FASE 8).
 */
import { normalizarBusca } from '@/app/lib/filtros'
import { TransacaoPainel } from '@/app/lib/painel'
import { obterContexto } from './_base'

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
