import { beforeEach, describe, expect, it } from 'vitest'
import { Banco, USUARIO_A as A, USUARIO_B as B, criarBanco } from './banco'

interface Painel {
  transacoes: Record<string, unknown>[]
  faturas: Record<string, unknown>[]
  pendentes: Record<string, unknown>[]
}

const fixarHoje = (b: Banco, data: string) => b.db.exec(`select set_config('app.hoje', '${data}', false)`)

// Mesmos parâmetros que o app envia com hoje = 2026-11-18.
const carregar = async (b: Banco, usuario: string | null, mes = '2026-12', gerarAte = '2027-02-28') =>
  (await b.qComo<{ p: Painel }>(usuario,
    `select carregar_painel($1, $2::date, '2026-08', '2027-05', '2026-08', '2027-05') p`, [mes, gerarAte]))[0].p

const lancar = (b: Banco, usuario: string, nome: string, mes: string, valor: number, tipo = 'despesa', status = 'pendente') =>
  b.qComo(usuario,
    `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, status_pagamento, pago_em)
     values ($1, $2, $3, $4, $5, case when $5 = 'pago' then now() end)`, [nome, mes, valor, tipo, status])

const criarRecorrencia = async (b: Banco, usuario: string, gerarAte: string) =>
  (await b.qComo<{ id: string }>(usuario,
    `select criar_recorrencia_v2('Academia', 'despesa', 2, 99.9, 'mensal', 1, '2026-11-10', null, $1::date, null, null) id`,
    [gerarAte]))[0].id

describe('FASE 7 — carregar_painel', () => {
  let b: Banco

  beforeEach(async () => {
    b = await criarBanco()
    await fixarHoje(b, '2026-11-18')
  })

  it('devolve as transações do mês com todas as colunas, mais recentes primeiro', async () => {
    await lancar(b, A, 'Primeira', '2026-12', 10)
    await b.db.exec(`select pg_sleep(0.01)`)
    await lancar(b, A, 'Segunda', '2026-12', 20, 'receita')
    await lancar(b, A, 'Outro mês', '2027-01', 30)

    const { transacoes } = await carregar(b, A)
    expect(transacoes.map((t) => t.nome)).toEqual(['Segunda', 'Primeira'])
    expect(Object.keys(transacoes[0]).sort()).toEqual([
      'cartao_id', 'categoria_id', 'created_at', 'data_compra', 'data_vencimento', 'fatura_id',
      'forma_pagamento', 'id', 'mes_referencia', 'nome', 'numero_parcela', 'pago_em',
      'parcelamento_id', 'recorrencia_id', 'status_pagamento', 'tipo', 'valor_estimado', 'valor_real',
    ])
    expect(transacoes[1]).toMatchObject({ valor_estimado: 10, status_pagamento: 'pendente', valor_real: null })
  })

  it('gera as ocorrências que faltam e já as devolve na mesma chamada', async () => {
    await criarRecorrencia(b, A, '2026-11-30') // só a ocorrência de novembro
    const painel = await carregar(b, A, '2027-01', '2027-02-28')

    expect(painel.transacoes.map((t) => [t.nome, t.data_vencimento])).toEqual([['Academia', '2027-01-10']])
    expect(painel.pendentes.map((p) => p.data_vencimento)).toEqual(['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10'])
  })

  it('pendentes: só despesas fora do cartão, pendentes ou sem status, dentro da janela', async () => {
    await lancar(b, A, 'Luz', '2026-12', 100)
    await lancar(b, A, 'Água', '2026-12', 50, 'despesa', 'pago')
    await lancar(b, A, 'Salário', '2026-12', 5000, 'receita')
    await lancar(b, A, 'Fora da janela', '2027-06', 10)
    await b.q(`insert into transacoes (usuario_id, nome, mes_referencia, valor_estimado, tipo, status_pagamento)
               values ('${A}', 'Antiga', '2026-10', 70, 'despesa', null)`)
    const [{ id: cartao }] = await b.qComo<{ id: string }>(A,
      `insert into cartoes (nome, limite, dia_fechamento, dia_vencimento) values ('Nubank', 1000, 25, 5) returning id`)
    await b.qComo(A, `select registrar_compra_cartao($1, 'No cartão', 2, '2026-11-20', array[10]::numeric[])`, [cartao])

    const { pendentes, faturas } = await carregar(b, A)
    expect(pendentes.map((p) => p.nome)).toEqual(['Antiga', 'Luz'])
    expect(Object.keys(pendentes[0]).sort()).toEqual([
      'categoria_id', 'data_vencimento', 'fatura_id', 'id', 'mes_referencia', 'nome', 'parcelamento_id',
      'recorrencia_id', 'status_pagamento', 'tipo', 'valor_estimado', 'valor_real',
    ])

    // faturas = resumo_faturas no mesmo período
    const esperado = await b.qComo(A, `select * from resumo_faturas('2026-08', '2027-05')`)
    expect(faturas.map((f) => [f.id, Number(f.total), f.cartao_nome])).toEqual(
      esperado.map((f) => [f.id, Number(f.total), f.cartao_nome]))
    expect(faturas).toHaveLength(1)
  })

  it('cada usuário só recebe os próprios dados', async () => {
    await lancar(b, A, 'Luz', '2026-12', 100)
    await criarRecorrencia(b, A, '2027-02-28')

    const painelB = await carregar(b, B)
    expect(painelB).toEqual({ transacoes: [], faturas: [], pendentes: [] })
    // B carregando não gera nada para A
    expect((await b.q(`select 1 from transacoes where usuario_id = '${B}'`)).length).toBe(0)
  })

  it('falha na geração não impede as leituras', async () => {
    await lancar(b, A, 'Luz', '2026-12', 100)
    await b.db.exec(`create or replace function public.gerar_ocorrencias(p_ate date) returns integer
                     language plpgsql as $$ begin raise exception 'falha simulada'; end $$`)

    const { transacoes } = await carregar(b, A)
    expect(transacoes.map((t) => t.nome)).toEqual(['Luz'])
  })

  it('valida os meses e a data limite', async () => {
    for (const chamada of [
      `select carregar_painel('2026-13', '2027-01-31', '2026-08', '2027-05', '2026-08', '2027-05')`,
      `select carregar_painel(null, '2027-01-31', '2026-08', '2027-05', '2026-08', '2027-05')`,
      `select carregar_painel('2026-12', '2027-01-31', null, '2027-05', '2026-08', '2027-05')`,
      `select carregar_painel('2026-12', null, '2026-08', '2027-05', '2026-08', '2027-05')`,
    ]) {
      expect(await b.erro(() => b.qComo(A, chamada)), chamada).toMatch(/^22023 /)
    }
  })

  it('anon não executa a função', async () => {
    expect(await b.erro(() => carregar(b, null))).toMatch(/permission denied/)
  })
})
