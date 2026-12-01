/*
 * Busca e filtros da aba Lançamentos. Funções puras sobre as transações
 * e faturas do mês já carregadas (sem nova ida ao banco).
 */

import { compararMeses } from './meses'
import type { StatusPagamento, TipoTransacao } from './types'

export type SituacaoFiltro = 'todas' | 'pendentes' | 'quitadas'
/** Id da categoria; 0 = todas. */
export type CategoriaFiltro = number

export interface FiltroLancamentos {
  texto: string
  situacao: SituacaoFiltro
  /** 0 = todas. Com categoria escolhida, só despesas aparecem. */
  categoria: CategoriaFiltro
}

export const FILTRO_VAZIO: FiltroLancamentos = { texto: '', situacao: 'todas', categoria: 0 }

export interface LancamentoFiltravel {
  nome: string
  tipo: TipoTransacao
  categoria_id: number | null
  status_pagamento: StatusPagamento
  mes_referencia: string
  fatura_id: string | null
}

export interface FaturaFiltravel {
  cartao_nome: string
  totalCentavos: number
  pagoCentavos: number
}

/** Minúsculas e sem acentos, para comparar "Água" com "agua". */
export function normalizarBusca(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

export function filtroAtivo(f: FiltroLancamentos): boolean {
  return normalizarBusca(f.texto) !== '' || f.situacao !== 'todas' || f.categoria !== 0
}

/**
 * Paga (despesa) ou recebida (receita). Receita sem status conta como
 * recebida; despesa sem status, não (o sistema não presume pagamento).
 */
function quitada(t: LancamentoFiltravel): boolean {
  return t.status_pagamento === 'pago' || (t.tipo === 'receita' && t.status_pagamento === null)
}

/**
 * Pendente: receita a receber, ou despesa pendente. Despesa antiga sem
 * status só conta a partir do mês atual (mesma regra do painel).
 */
function pendente(t: LancamentoFiltravel, mesHoje: string): boolean {
  if (t.tipo === 'receita') return t.status_pagamento === 'pendente'
  if (t.status_pagamento === 'pendente') return true
  return t.status_pagamento === null && compararMeses(t.mes_referencia, mesHoje) >= 0
}

/**
 * O lançamento aparece com este filtro? Compras no cartão (pagas pela
 * fatura) só entram quando há texto buscado e nenhum filtro de situação.
 */
export function lancamentoCorresponde(
  t: LancamentoFiltravel,
  f: FiltroLancamentos,
  mesHoje: string,
  /** Nome da categoria, para a busca por texto também achar por ela. */
  nomeDaCategoria: (id: number | null) => string | null = () => null
): boolean {
  const busca = normalizarBusca(f.texto)

  if (t.fatura_id && (busca === '' || f.situacao !== 'todas')) return false

  if (f.categoria !== 0 && (t.tipo !== 'despesa' || t.categoria_id !== f.categoria)) return false

  if (f.situacao === 'pendentes' && !pendente(t, mesHoje)) return false
  if (f.situacao === 'quitadas' && (t.fatura_id || !quitada(t))) return false

  if (busca) {
    const alvo = normalizarBusca(`${t.nome} ${nomeDaCategoria(t.categoria_id) ?? ''}`)
    if (!alvo.includes(busca)) return false
  }

  return true
}

/** Faturas do mês: filtram por nome do cartão e situação; somem com categoria. */
export function faturaCorresponde(fatura: FaturaFiltravel, f: FiltroLancamentos): boolean {
  if (f.categoria !== 0) return false

  const falta = fatura.totalCentavos - fatura.pagoCentavos
  if (f.situacao === 'pendentes' && falta <= 0) return false
  if (f.situacao === 'quitadas' && falta > 0) return false

  const busca = normalizarBusca(f.texto)
  return !busca || normalizarBusca(`fatura ${fatura.cartao_nome}`).includes(busca)
}

/**
 * Pode ser marcado como pago/recebido em lote: despesa pendente ou sem
 * status, ou receita a receber. Compras no cartão ficam de fora (pagas
 * pela fatura); o que já está quitado também.
 */
export function selecionavelEmLote(t: Pick<LancamentoFiltravel, 'tipo' | 'status_pagamento' | 'fatura_id'>): boolean {
  if (t.fatura_id) return false
  return t.status_pagamento === 'pendente' || (t.status_pagamento === null && t.tipo === 'despesa')
}
