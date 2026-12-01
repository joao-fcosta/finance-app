import { beforeEach, describe, expect, it } from 'vitest'
import { Banco, USUARIO_A as A, criarBanco } from './banco'

const fixarHoje = (b: Banco, data: string) => b.db.exec(`select set_config('app.hoje', '${data}', false)`)

const parcelamento = (b: Banco, id: string) =>
  b.q<{ valor_total: string; total_parcelas: number; valor_contratado: string }>(
    `select valor_total, total_parcelas, valor_contratado from parcelamentos where id = $1`, [id])
    .then(([p]) => ({ total: Number(p.valor_total), qtd: p.total_parcelas, contratado: Number(p.valor_contratado) }))

const parcelas = (b: Banco, id: string) =>
  b.q<{ id: string; numero_parcela: number }>(`select id, numero_parcela from transacoes where parcelamento_id = $1 order by numero_parcela`, [id])

describe('FASE 10 — totais do parcelamento', () => {
  let b: Banco
  let id: string

  beforeEach(async () => {
    b = await criarBanco()
    ;[{ id }] = await b.qComo<{ id: string }>(A,
      `select criar_parcelamento('TV', 'despesa', 1, '2026-12', array[100, 100, 100]::numeric[]) as id`)
  })

  it('alterar o valor de uma parcela direto recalcula o total', async () => {
    const [primeira] = await parcelas(b, id)
    await b.qComo(A, `update transacoes set valor_estimado = 150 where id = $1`, [primeira.id])
    expect(await parcelamento(b, id)).toEqual({ total: 350, qtd: 3, contratado: 300 })
  })

  it('excluir ou incluir parcela direto recalcula total e quantidade', async () => {
    const [, , terceira] = await parcelas(b, id)
    await b.qComo(A, `delete from transacoes where id = $1`, [terceira.id])
    expect(await parcelamento(b, id)).toEqual({ total: 200, qtd: 2, contratado: 300 })

    await b.qComo(A,
      `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id, parcelamento_id, numero_parcela)
       values ('TV (3/3)', '2027-02', 120, 'despesa', 1, $1, 3)`, [id])
    expect(await parcelamento(b, id)).toEqual({ total: 320, qtd: 3, contratado: 300 })
  })

  it('totais e valor contratado não aceitam valores gravados direto', async () => {
    await b.qComo(A, `update parcelamentos set valor_total = 1, total_parcelas = 99, valor_contratado = 5, nome = 'TV 55' where id = $1`, [id])
    expect(await parcelamento(b, id)).toEqual({ total: 300, qtd: 3, contratado: 300 })
    // o nome pode mudar
    expect((await b.q<{ nome: string }>(`select nome from parcelamentos where id = $1`, [id]))[0].nome).toBe('TV 55')
  })

  it('RPCs continuam funcionando: editar, excluir parcela, cancelar futuras e excluir tudo', async () => {
    await fixarHoje(b, '2026-12-01')
    const [primeira, segunda] = await parcelas(b, id)
    await b.qComo(A, `select editar_parcela($1, 'futuras', 'TV', 80, '2026-12', 1)`, [primeira.id])
    expect(await parcelamento(b, id)).toEqual({ total: 240, qtd: 3, contratado: 300 })

    await b.qComo(A, `select excluir_parcela($1)`, [segunda.id])
    expect(await parcelamento(b, id)).toEqual({ total: 160, qtd: 2, contratado: 300 })

    await b.qComo(A, `select cancelar_parcelas_futuras($1)`, [id])
    expect(await parcelamento(b, id)).toEqual({ total: 80, qtd: 1, contratado: 300 })

    await b.qComo(A, `select excluir_parcelamento($1)`, [id])
    expect(await b.q(`select 1 from parcelamentos where id = $1`, [id])).toEqual([])
  })
})

describe('FASE 10 — parcela paga', () => {
  it('valor e mês não mudam direto; status e valor pago podem', async () => {
    const b = await criarBanco()
    const [{ id }] = await b.qComo<{ id: string }>(A,
      `select criar_parcelamento('TV', 'despesa', 1, '2026-12', array[100, 100]::numeric[]) as id`)
    const [primeira] = await parcelas(b, id)
    await b.qComo(A, `update transacoes set status_pagamento = 'pago', pago_em = now() where id = $1`, [primeira.id])

    for (const sql of [
      `update transacoes set valor_estimado = 50 where id = $1`,
      `update transacoes set mes_referencia = '2027-05' where id = $1`,
    ]) {
      expect(await b.erro(() => b.qComo(A, sql, [primeira.id])), sql).toMatch(/^22023 .*já foi paga/)
    }

    expect(await b.erro(() => b.qComo(A, `update transacoes set valor_real = 95, nome = 'TV (1/2) ok' where id = $1`, [primeira.id]))).toBeNull()
    expect(await b.erro(() => b.qComo(A, `update transacoes set status_pagamento = 'pendente', pago_em = null where id = $1`, [primeira.id]))).toBeNull()
    expect(await b.erro(() => b.qComo(A, `update transacoes set valor_estimado = 50 where id = $1`, [primeira.id]))).toBeNull()
  })
})

describe('FASE 10 — cartão e fatura', () => {
  let b: Banco
  let cartao: string

  beforeEach(async () => {
    b = await criarBanco()
    await fixarHoje(b, '2026-11-18')
    ;[{ id: cartao }] = await b.qComo<{ id: string }>(A,
      `insert into cartoes (nome, limite, dia_fechamento, dia_vencimento) values ('Nubank', 5000, 25, 5) returning id`)
    await b.qComo(A, `select registrar_compra_cartao($1, 'Mercado', 1, '2026-11-20', array[100]::numeric[])`, [cartao])
  })

  const fatura = () =>
    b.q<{ id: string; mes: string; fech: string; venc: string }>(
      `select id, mes_referencia mes, to_char(data_fechamento, 'YYYY-MM-DD') fech, to_char(data_vencimento, 'YYYY-MM-DD') venc
         from faturas where cartao_id = $1 order by mes_referencia`, [cartao])

  it('compra no cartão fica no mês da fatura', async () => {
    expect(await b.erro(() => b.qComo(A, `update transacoes set mes_referencia = '2027-03' where nome = 'Mercado'`))).toMatch(/^22023 .*fatura/)
    const [f] = await fatura()
    expect(await b.erro(() => b.qComo(A,
      `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id, forma_pagamento, cartao_id, fatura_id)
       values ('x', '2027-03', 1, 'despesa', 1, 'credito', $1, $2)`, [cartao, f.id]))).toMatch(/^22023 /)
  })

  it('pagamentos não passam do total da fatura, nem direto', async () => {
    const [f] = await fatura()
    expect(await b.erro(() => b.qComo(A,
      `insert into pagamentos_fatura (fatura_id, valor, data_pagamento) values ($1, 150, '2026-12-01')`, [f.id]))).toMatch(/^22023 .*excede o saldo/)

    await b.qComo(A, `insert into pagamentos_fatura (fatura_id, valor, data_pagamento) values ($1, 60, '2026-12-01')`, [f.id])
    expect(await b.erro(() => b.qComo(A,
      `insert into pagamentos_fatura (fatura_id, valor, data_pagamento) values ($1, 41, '2026-12-02')`, [f.id]))).toMatch(/^22023 .*R\$ 40[.,]00/)
    expect(await b.erro(() => b.qComo(A, `update pagamentos_fatura set valor = 101 where fatura_id = $1`, [f.id]))).toMatch(/^22023 /)
    expect(await b.erro(() => b.qComo(A, `update pagamentos_fatura set valor = 100 where fatura_id = $1`, [f.id]))).toBeNull()
    // a RPC continua respondendo com a própria mensagem
    expect(await b.erro(() => b.qComo(A, `select pagar_fatura($1, 1, '2026-12-03')`, [f.id]))).toMatch(/já está paga/)
  })

  it('fatura não muda de cartão nem de mês; datas podem ser ajustadas', async () => {
    const [f] = await fatura()
    expect(await b.erro(() => b.qComo(A, `update faturas set mes_referencia = '2027-06' where id = $1`, [f.id]))).toMatch(/^22023 /)
    const [{ id: outro }] = await b.qComo<{ id: string }>(A,
      `insert into cartoes (nome, limite, dia_fechamento, dia_vencimento) values ('Inter', 100, 10, 20) returning id`)
    expect(await b.erro(() => b.qComo(A, `update faturas set cartao_id = $2 where id = $1`, [f.id, outro]))).toMatch(/^22023 /)
  })

  it('mudar os dias do cartão direto ajusta só as faturas abertas', async () => {
    // fatura fechada (out) + aberta (dez, da compra de 20/11)
    await b.qComo(A, `select fase3_garantir_fatura($1, '2026-11', '2026-10-25', '2026-11-05')`, [cartao])
    await b.qComo(A, `update cartoes set dia_fechamento = 20, dia_vencimento = 28 where id = $1`, [cartao])

    expect((await fatura()).map((f) => [f.mes, f.fech, f.venc])).toEqual([
      ['2026-11', '2026-10-25', '2026-11-05'], // fechada: não muda
      ['2026-12', '2026-12-20', '2026-12-28'], // aberta: novas datas
    ])
  })
})
