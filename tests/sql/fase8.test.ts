import { beforeEach, describe, expect, it } from 'vitest'
import { normalizarBusca } from '../../app/lib/filtros'
import { Banco, USUARIO_A as A, USUARIO_B as B, criarBanco } from './banco'

const lancar = (b: Banco, usuario: string, nome: string, mes: string, categoria: number | null = 1, tipo = 'despesa') =>
  b.qComo(usuario,
    `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id) values ($1, $2, 10, $3, $4)`,
    [nome, mes, tipo, tipo === 'despesa' ? categoria : null])

const buscar = (b: Banco, usuario: string | null, texto: string, categorias: number[] = [], limite = 50) =>
  b.qComo<{ nome: string; mes_referencia: string }>(usuario,
    `select * from buscar_lancamentos($1, $2::int[], $3)`, [texto, categorias, limite])

describe('FASE 8 — buscar_lancamentos', () => {
  let b: Banco

  beforeEach(async () => {
    b = await criarBanco()
  })

  it('acha em todos os meses, do mais recente para o mais antigo', async () => {
    await lancar(b, A, 'Conta de Água', '2026-10')
    await lancar(b, A, 'Conta de água', '2027-01')
    await lancar(b, A, 'Internet', '2026-12')
    await lancar(b, A, 'AGUA mineral', '2026-12')

    const linhas = await buscar(b, A, 'agua')
    expect(linhas.map((l) => [l.nome, l.mes_referencia])).toEqual([
      ['Conta de água', '2027-01'],
      ['AGUA mineral', '2026-12'],
      ['Conta de Água', '2026-10'],
    ])
  })

  it('ignora acentos e maiúsculas do lado da busca também', async () => {
    await lancar(b, A, 'Pão de açúcar', '2026-12')
    expect((await buscar(b, A, 'ÁÇUCAR')).length).toBe(1)
    expect((await buscar(b, A, 'pao')).length).toBe(1)
  })

  it('normalização igual à do app (TypeScript) para os acentos do português', async () => {
    const amostra = 'Ação Pão Água Café Ônibus Fênix Crédito Útil Ñandu Ü'
    const [{ sql }] = await b.qComo<{ sql: string }>(A, `select fase8_normalizar($1) sql`, [amostra])
    expect(sql).toBe(normalizarBusca(amostra))
  })

  it('% e _ digitados não viram curingas', async () => {
    await lancar(b, A, 'Desconto 10%', '2026-12')
    await lancar(b, A, 'Mercado', '2026-12')
    expect((await buscar(b, A, '0%')).map((l) => l.nome)).toEqual(['Desconto 10%'])
    expect((await buscar(b, A, 'r_a')).length).toBe(0)
  })

  it('inclui as categorias informadas pelo app', async () => {
    await lancar(b, A, 'Cinema', '2026-12', 2)
    await lancar(b, A, 'Aluguel', '2026-12', 1)
    expect((await buscar(b, A, 'estilo', [2])).map((l) => l.nome)).toEqual(['Cinema'])
  })

  it('respeita o limite', async () => {
    for (const mes of ['2026-08', '2026-09', '2026-10', '2026-11']) await lancar(b, A, 'Academia', mes)
    expect((await buscar(b, A, 'academia', [], 3)).map((l) => l.mes_referencia)).toEqual(['2026-11', '2026-10', '2026-09'])
  })

  it('cada usuário só encontra os próprios lançamentos', async () => {
    await lancar(b, A, 'Academia', '2026-12')
    await lancar(b, B, 'Academia B', '2026-12', 11)
    expect((await buscar(b, A, 'academia')).map((l) => l.nome)).toEqual(['Academia'])
    expect((await buscar(b, B, 'academia')).map((l) => l.nome)).toEqual(['Academia B'])
  })

  it('valida o texto e o limite', async () => {
    for (const [texto, limite] of [['a', 50], ['  ', 50], ['x'.repeat(101), 50], ['agua', 0], ['agua', 201]] as const) {
      expect(await b.erro(() => buscar(b, A, texto, [], limite)), `${texto.length} ${limite}`).toMatch(/^22023 /)
    }
  })

  it('anon não executa a função', async () => {
    expect(await b.erro(() => buscar(b, null, 'agua'))).toMatch(/permission denied/)
  })
})
