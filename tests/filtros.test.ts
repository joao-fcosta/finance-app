import { describe, expect, it } from 'vitest'
import {
  FILTRO_VAZIO,
  type FiltroLancamentos,
  type LancamentoFiltravel,
  faturaCorresponde,
  filtroAtivo,
  lancamentoCorresponde,
  normalizarBusca,
  selecionavelEmLote,
} from '../app/lib/filtros'

const MES_HOJE = '2026-12'

const l = (campos: Partial<LancamentoFiltravel>): LancamentoFiltravel => ({
  nome: 'Conta',
  tipo: 'despesa',
  categoria_id: 1,
  status_pagamento: 'pendente',
  mes_referencia: MES_HOJE,
  fatura_id: null,
  ...campos,
})

const filtro = (campos: Partial<FiltroLancamentos>): FiltroLancamentos => ({ ...FILTRO_VAZIO, ...campos })
// Categorias do usuário (cadastráveis): o nome vem de fora.
const NOMES: Record<number, string> = { 1: 'Moradia', 2: 'Lazer e diversão' }
const nomeDaCategoria = (id: number | null) => (id === null ? null : NOMES[id] ?? null)
const casa = (t: LancamentoFiltravel, f: Partial<FiltroLancamentos>) => lancamentoCorresponde(t, filtro(f), MES_HOJE, nomeDaCategoria)

describe('busca por texto', () => {
  it('ignora acentos, maiúsculas e espaços nas pontas', () => {
    expect(normalizarBusca('  Água e LUZ ')).toBe('agua e luz')
    expect(casa(l({ nome: 'Conta de Água' }), { texto: 'agua' })).toBe(true)
    expect(casa(l({ nome: 'Conta de agua' }), { texto: 'ÁGUA' })).toBe(true)
    expect(casa(l({ nome: 'Internet' }), { texto: 'agua' })).toBe(false)
  })

  it('também procura no nome da categoria', () => {
    expect(casa(l({ nome: 'Cinema', categoria_id: 2 }), { texto: 'diversao' })).toBe(true)
    expect(casa(l({ nome: 'Cinema', categoria_id: 2 }), { texto: 'moradia' })).toBe(false)
  })

  it('sem filtro, tudo aparece, exceto compras no cartão (ficam na fatura)', () => {
    expect(filtroAtivo(FILTRO_VAZIO)).toBe(false)
    expect(filtroAtivo(filtro({ texto: '   ' }))).toBe(false)
    expect(casa(l({}), {})).toBe(true)
    expect(casa(l({ fatura_id: 'f1' }), {})).toBe(false)
  })

  it('com texto, encontra também compras no cartão', () => {
    expect(casa(l({ nome: 'Mercado', fatura_id: 'f1' }), { texto: 'merc' })).toBe(true)
  })
})

describe('situação', () => {
  it('pendentes: despesas pendentes e receitas a receber', () => {
    expect(casa(l({ status_pagamento: 'pendente' }), { situacao: 'pendentes' })).toBe(true)
    expect(casa(l({ status_pagamento: 'pago' }), { situacao: 'pendentes' })).toBe(false)
    expect(casa(l({ tipo: 'receita', status_pagamento: 'pendente' }), { situacao: 'pendentes' })).toBe(true)
    expect(casa(l({ tipo: 'receita', status_pagamento: null }), { situacao: 'pendentes' })).toBe(false)
  })

  it('despesa sem status: pendente só do mês atual em diante', () => {
    expect(casa(l({ status_pagamento: null, mes_referencia: '2026-12' }), { situacao: 'pendentes' })).toBe(true)
    expect(casa(l({ status_pagamento: null, mes_referencia: '2026-10' }), { situacao: 'pendentes' })).toBe(false)
    expect(casa(l({ status_pagamento: null, mes_referencia: '2026-10' }), { situacao: 'quitadas' })).toBe(false)
  })

  it('pagas/recebidas: inclui receita antiga sem status', () => {
    expect(casa(l({ status_pagamento: 'pago' }), { situacao: 'quitadas' })).toBe(true)
    expect(casa(l({ tipo: 'receita', status_pagamento: null }), { situacao: 'quitadas' })).toBe(true)
    expect(casa(l({ status_pagamento: 'pendente' }), { situacao: 'quitadas' })).toBe(false)
  })

  it('compras no cartão não entram em filtros de situação (são pagas pela fatura)', () => {
    expect(casa(l({ nome: 'Mercado', fatura_id: 'f1' }), { texto: 'merc', situacao: 'pendentes' })).toBe(false)
    expect(casa(l({ nome: 'Mercado', fatura_id: 'f1', status_pagamento: 'pago' }), { texto: 'merc', situacao: 'quitadas' })).toBe(false)
  })
})

describe('categoria', () => {
  it('mostra só despesas da categoria', () => {
    expect(casa(l({ categoria_id: 2 }), { categoria: 2 })).toBe(true)
    expect(casa(l({ categoria_id: 1 }), { categoria: 2 })).toBe(false)
    expect(casa(l({ tipo: 'receita', categoria_id: null }), { categoria: 2 })).toBe(false)
  })

  it('combina com texto e situação', () => {
    const cinema = l({ nome: 'Cinema', categoria_id: 2, status_pagamento: 'pago' })
    expect(casa(cinema, { categoria: 2, texto: 'cine', situacao: 'quitadas' })).toBe(true)
    expect(casa(cinema, { categoria: 2, texto: 'cine', situacao: 'pendentes' })).toBe(false)
  })
})

describe('faturas do mês', () => {
  const aberta = { cartao_nome: 'Nubank', totalCentavos: 50000, pagoCentavos: 20000 }
  const paga = { cartao_nome: 'Inter', totalCentavos: 30000, pagoCentavos: 30000 }

  it('filtram por situação e nome do cartão', () => {
    expect(faturaCorresponde(aberta, filtro({}))).toBe(true)
    expect(faturaCorresponde(aberta, filtro({ situacao: 'pendentes' }))).toBe(true)
    expect(faturaCorresponde(paga, filtro({ situacao: 'pendentes' }))).toBe(false)
    expect(faturaCorresponde(paga, filtro({ situacao: 'quitadas' }))).toBe(true)
    expect(faturaCorresponde(aberta, filtro({ texto: 'nubank' }))).toBe(true)
    expect(faturaCorresponde(aberta, filtro({ texto: 'fatura' }))).toBe(true)
    expect(faturaCorresponde(aberta, filtro({ texto: 'inter' }))).toBe(false)
  })

  it('somem quando há categoria escolhida', () => {
    expect(faturaCorresponde(aberta, filtro({ categoria: 1 }))).toBe(false)
  })
})

describe('seleção em lote', () => {
  it('só o que ainda falta pagar ou receber, fora do cartão', () => {
    expect(selecionavelEmLote(l({ status_pagamento: 'pendente' }))).toBe(true)
    expect(selecionavelEmLote(l({ status_pagamento: null, mes_referencia: '2026-10' }))).toBe(true) // antiga sem status
    expect(selecionavelEmLote(l({ status_pagamento: 'pago' }))).toBe(false)
    expect(selecionavelEmLote(l({ tipo: 'receita', status_pagamento: 'pendente' }))).toBe(true)
    expect(selecionavelEmLote(l({ tipo: 'receita', status_pagamento: null }))).toBe(false) // já conta como recebida
    expect(selecionavelEmLote(l({ fatura_id: 'f1' }))).toBe(false)
  })
})
