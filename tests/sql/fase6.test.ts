import { describe, expect, it } from 'vitest'
import { USUARIO_A as A, criarBanco } from './banco'

describe('FASE 6 — limpeza da compatibilidade', () => {
  it('criar_recorrencia (v1) não existe mais; a v2 continua', async () => {
    const b = await criarBanco()
    const funcoes = await b.q<{ proname: string }>(
      `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'criar_recorrencia%' order by 1`)
    expect(funcoes.map((f) => f.proname)).toEqual(['criar_recorrencia_v2'])
  })

  // O app reconhece "cartão em uso" pela mensagem da FK (mensagemDoBanco).
  it('excluir cartão com compras falha com 23503 citando a tabela cartoes', async () => {
    const b = await criarBanco()
    await b.db.exec(`select set_config('app.hoje', '2026-11-18', false)`)
    const [{ id }] = await b.qComo<{ id: string }>(A,
      `insert into cartoes (nome, limite, dia_fechamento, dia_vencimento) values ('Nubank', 1000, 25, 5) returning id`)
    await b.qComo(A, `select registrar_compra_cartao($1, 'Compra', 2, '2026-11-20', array[10]::numeric[])`, [id])

    expect(await b.erro(() => b.qComo(A, `delete from cartoes where id = $1`, [id]))).toMatch(/^23503 .*table "cartoes"/)
  })
})
