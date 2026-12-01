import { beforeEach, describe, expect, it } from 'vitest'
import { Banco, USUARIO_A as A, USUARIO_B as B, criarBanco } from './banco'

const fixarHoje = (b: Banco, data: string) => b.db.exec(`select set_config('app.hoje', '${data}', false)`)

async function criarCartao(b: Banco, usuario: string, nome = 'Nubank', fechamento = 25, vencimento = 5): Promise<string> {
  const [{ id }] = await b.qComo<{ id: string }>(usuario,
    `insert into cartoes (nome, limite, dia_fechamento, dia_vencimento) values ($1, 5000, ${fechamento}, ${vencimento}) returning id`, [nome])
  return id
}

const comprar = (b: Banco, usuario: string, cartao: string, data: string, valores: number[]) =>
  b.qComo(usuario, `select registrar_compra_cartao($1, 'Compra', ${usuario === B ? 12 : 2}, $2::date, $3::numeric[])`, [cartao, data, valores])

interface LinhaResumo {
  id: string
  cartao_id: string
  cartao_nome: string
  mes_referencia: string
  total: string
  pago: string
  quantidade_compras: number
}

const resumo = (b: Banco, usuario: string, inicio: string | null = null, fim: string | null = null) =>
  b.qComo<LinhaResumo>(usuario, `select * from resumo_faturas($1, $2)`, [inicio, fim])

describe('FASE 5 — resumo_faturas', () => {
  let b: Banco
  let nubank: string
  let inter: string

  beforeEach(async () => {
    b = await criarBanco()
    await fixarHoje(b, '2026-11-18')
    nubank = await criarCartao(b, A, 'Nubank')
    inter = await criarCartao(b, A, 'Inter', 10, 20)
  })

  it('soma compras, pagamentos e quantidade por fatura, igual à soma linha a linha', async () => {
    await comprar(b, A, nubank, '2026-11-20', [100.1])
    await comprar(b, A, nubank, '2026-11-21', [0.2, 0.2, 0.2])
    await comprar(b, A, inter, '2026-11-05', [33.33])

    // valor_real prevalece sobre o estimado
    await b.q(`update transacoes set valor_real = 99.9 where valor_estimado = 100.1`)

    const [dez] = (await resumo(b, A)).filter((f) => f.cartao_id === nubank && f.mes_referencia === '2026-12')
    await b.qComo(A, `select pagar_fatura($1, 50, '2026-12-01')`, [dez.id])
    await b.qComo(A, `select pagar_fatura($1, 0.1, '2026-12-02')`, [dez.id])

    const linhas = await resumo(b, A)
    const esperado = await b.q<{ id: string; total: string; pago: string; quantidade: number }>(`
      select f.id,
             (select coalesce(sum(coalesce(valor_real, valor_estimado)), 0) from transacoes where fatura_id = f.id) total,
             (select coalesce(sum(valor), 0) from pagamentos_fatura where fatura_id = f.id) pago,
             (select count(*)::int from transacoes where fatura_id = f.id) quantidade
        from faturas f`)

    expect(linhas.length).toBe(esperado.length)
    for (const e of esperado) {
      const l = linhas.find((x) => x.id === e.id)!
      expect([Number(l.total), Number(l.pago), l.quantidade_compras]).toEqual([Number(e.total), Number(e.pago), e.quantidade])
    }

    const dezNubank = linhas.find((f) => f.id === dez.id)!
    expect(dezNubank).toMatchObject({ cartao_nome: 'Nubank', quantidade_compras: 2 })
    expect(Number(dezNubank.total)).toBe(100.1) // 99,90 (real) + 0,20 (1ª parcela)
    expect(Number(dezNubank.pago)).toBe(50.1)
  })

  it('fatura sem compras aparece com totais zerados', async () => {
    await b.qComo(A, `select fase3_garantir_fatura($1, '2027-03', '2027-02-25', '2027-03-05')`, [nubank])
    const [f] = await resumo(b, A, '2027-03', '2027-03')
    expect([Number(f.total), Number(f.pago), f.quantidade_compras]).toEqual([0, 0, 0])
  })

  it('filtra o período (meses inclusive) e ordena por mês', async () => {
    await comprar(b, A, nubank, '2026-11-20', [10, 10, 10, 10])
    const meses = (await resumo(b, A, '2027-01', '2027-02')).map((f) => f.mes_referencia)
    expect(meses).toEqual(['2027-01', '2027-02'])
    expect((await resumo(b, A)).map((f) => f.mes_referencia)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03'])
  })

  it('cada usuário só vê as próprias faturas', async () => {
    await comprar(b, A, nubank, '2026-11-20', [10])
    const cartaoB = await criarCartao(b, B)
    await comprar(b, B, cartaoB, '2026-11-20', [20])

    expect((await resumo(b, A)).map((f) => f.cartao_id)).toEqual([nubank])
    expect((await resumo(b, B)).map((f) => f.cartao_id)).toEqual([cartaoB])
  })

  it('anon não executa a função', async () => {
    expect(await b.erro(() => b.qComo(null, `select * from resumo_faturas()`))).toMatch(/permission denied/)
  })

  it('compra não pode apontar para a fatura de outro cartão', async () => {
    await comprar(b, A, nubank, '2026-11-20', [10])
    const [faturaInter] = await b.qComo<{ id: string }>(A,
      `select fase3_garantir_fatura($1, '2026-12', '2026-12-10', '2026-12-20') as id`, [inter])

    expect(await b.erro(() => b.qComo(A,
      `update transacoes set fatura_id = $1 where cartao_id = $2`, [faturaInter.id, nubank]))).toMatch(/transacoes_fatura_cartao_fkey/)
  })
})
