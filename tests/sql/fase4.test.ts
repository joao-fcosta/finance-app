import { beforeEach, describe, expect, it } from 'vitest'
import { Banco, USUARIO_A as A, USUARIO_B as B, criarBanco } from './banco'

const inserirTransacao = (b: Banco, usuario: string, campos = `'Mercado', '2026-12', 100, 'despesa'`) =>
  b.qComo<{ id: string; usuario_id: string }>(usuario,
    `insert into transacoes (nome, mes_referencia, valor_estimado, tipo) values (${campos}) returning id, usuario_id`)

describe('FASE 4 — políticas e privilégios', () => {
  let b: Banco

  beforeEach(async () => {
    b = await criarBanco()
  })

  it('transacoes e parcelamentos têm uma política por operação, só para authenticated', async () => {
    const politicas = await b.q<{ tablename: string; policyname: string; roles: string; qual: string | null; with_check: string | null }>(
      `select tablename, policyname, roles::text, qual, with_check from pg_policies
        where schemaname = 'public' and tablename in ('transacoes', 'parcelamentos') order by 1, 2`)

    expect(politicas.map((p) => p.policyname)).toEqual([
      'parcelamentos_delete_proprios', 'parcelamentos_insert_proprios', 'parcelamentos_select_proprios', 'parcelamentos_update_proprios',
      'transacoes_delete_proprias', 'transacoes_insert_proprias', 'transacoes_select_proprias', 'transacoes_update_proprias',
    ])
    for (const p of politicas) {
      expect(p.roles).toBe('{authenticated}')
      // auth.uid() avaliado uma vez por consulta, não por linha
      for (const expr of [p.qual, p.with_check].filter(Boolean)) {
        expect(expr).toMatch(/SELECT auth\.uid\(\)/)
      }
    }
  })

  it('anon não tem nenhum privilégio nas tabelas originais', async () => {
    const privilegios = await b.q<{ n: number }>(
      `select count(*)::int n from information_schema.role_table_grants
        where table_schema = 'public' and grantee = 'anon' and table_name in ('transacoes', 'parcelamentos', 'categorias')`)
    expect(privilegios[0].n).toBe(0)

    for (const tabela of ['transacoes', 'parcelamentos', 'categorias']) {
      expect(await b.erro(() => b.qComo(null, `select * from ${tabela}`))).toMatch(/permission denied/)
    }
  })

  it('authenticated não pode truncar', async () => {
    for (const tabela of ['transacoes', 'parcelamentos', 'categorias']) {
      expect(await b.erro(() => b.qComo(A, `truncate ${tabela} cascade`))).toMatch(/permission denied/)
    }
  })

  // Desde a FASE 9 cada usuário gerencia as próprias categorias (ver fase9.test.ts).
  it('categorias: cada usuário só vê as próprias', async () => {
    expect((await b.qComo<{ id: number }>(A, `select id from categorias order by id`)).map((c) => c.id)).toEqual([1, 2, 3])
    expect((await b.qComo<{ id: number }>(B, `select id from categorias order by id`)).map((c) => c.id)).toEqual([11, 12, 13])
  })

  it('cada usuário só vê e altera as próprias transações', async () => {
    const [{ id, usuario_id }] = await inserirTransacao(b, A)
    expect(usuario_id).toBe(A) // default auth.uid()

    expect((await b.qComo(A, `select * from transacoes`)).length).toBe(1)
    expect((await b.qComo(B, `select * from transacoes`)).length).toBe(0)

    expect(await b.qComo(B, `update transacoes set nome = 'invadido' where id = $1 returning id`, [id])).toEqual([])
    expect(await b.qComo(B, `delete from transacoes where id = $1 returning id`, [id])).toEqual([])
    expect((await b.q<{ nome: string }>(`select nome from transacoes where id = $1`, [id]))[0].nome).toBe('Mercado')

    // não dá para gravar em nome de outro usuário nem transferir o registro
    expect(await b.erro(() => b.qComo(B,
      `insert into transacoes (usuario_id, nome, mes_referencia, valor_estimado, tipo) values ('${A}', 'x', '2026-12', 1, 'despesa')`))).toMatch(/row-level security/)
    expect(await b.erro(() => b.qComo(A, `update transacoes set usuario_id = '${B}' where id = $1`, [id]))).toMatch(/row-level security/)
  })

  it('parcelamentos isolados por usuário', async () => {
    const [{ id }] = await b.qComo<{ id: string }>(A,
      `select criar_parcelamento('Notebook', 'despesa', 1, '2026-12', array[100, 100]::numeric[]) as id`)

    expect((await b.qComo(A, `select * from parcelamentos`)).length).toBe(1)
    expect((await b.qComo(B, `select * from parcelamentos`)).length).toBe(0)
    expect(await b.qComo(B, `delete from parcelamentos where id = $1 returning id`, [id])).toEqual([])
  })
})

describe('FASE 4 — restrições de dados', () => {
  let b: Banco

  beforeEach(async () => {
    b = await criarBanco()
  })

  it.each([
    ['mês fora do formato', `'x', '2026-13', 1, 'despesa'`, 'transacoes_mes_check'],
    ['mês sem zero à esquerda', `'x', '2026-1', 1, 'despesa'`, 'transacoes_mes_check'],
    ['nome vazio', `'   ', '2026-12', 1, 'despesa'`, 'transacoes_nome_check'],
    ['valor zero', `'x', '2026-12', 0, 'despesa'`, 'transacoes_valor_estimado_check'],
    ['valor negativo', `'x', '2026-12', -5, 'receita'`, 'transacoes_valor_estimado_check'],
  ])('transação rejeita %s', async (_caso, campos, restricao) => {
    expect(await b.erro(() => inserirTransacao(b, A, campos))).toMatch(new RegExp(`^23514 .*${restricao}`))
  })

  it('valor_real negativo é rejeitado; zero é aceito', async () => {
    const [{ id }] = await inserirTransacao(b, A)
    expect(await b.erro(() => b.qComo(A, `update transacoes set valor_real = -1 where id = $1`, [id]))).toMatch(/transacoes_valor_real_check/)
    expect(await b.erro(() => b.qComo(A, `update transacoes set valor_real = 0 where id = $1`, [id]))).toBeNull()
  })

  it('parcela exige parcelamento e número; avulsa não tem nenhum dos dois', async () => {
    const [{ id: parcelamento }] = await b.qComo<{ id: string }>(A,
      `select criar_parcelamento('Notebook', 'despesa', 1, '2026-12', array[100, 100]::numeric[]) as id`)
    const [{ id: avulsa }] = await inserirTransacao(b, A)

    expect(await b.erro(() => b.qComo(A, `update transacoes set numero_parcela = 3 where id = $1`, [avulsa])))
      .toMatch(/transacoes_parcela_check/)
    expect(await b.erro(() => b.qComo(A,
      `update transacoes set numero_parcela = null where parcelamento_id = $1 and numero_parcela = 1`, [parcelamento])))
      .toMatch(/transacoes_parcela_check/)
    expect(await b.erro(() => b.qComo(A,
      `update transacoes set numero_parcela = 0 where parcelamento_id = $1 and numero_parcela = 1`, [parcelamento])))
      .toMatch(/transacoes_parcela_check/)
  })

  it('parcelamento rejeita nome vazio, zero parcelas e total negativo', async () => {
    const [{ id }] = await b.qComo<{ id: string }>(A,
      `select criar_parcelamento('Notebook', 'despesa', 1, '2026-12', array[100, 100]::numeric[]) as id`)

    expect(await b.erro(() => b.qComo(A, `update parcelamentos set nome = '' where id = $1`, [id]))).toMatch(/parcelamentos_nome_check/)
    // Em UPDATE, desde a FASE 10 os totais são recalculados das parcelas
    // (ver fase10.test.ts); as restrições continuam valendo na inserção.
    expect(await b.erro(() => b.qComo(A,
      `insert into parcelamentos (nome, total_parcelas, valor_total, valor_contratado) values ('x', 0, 10, 10)`))).toMatch(/parcelamentos_total_parcelas_check/)
    expect(await b.erro(() => b.qComo(A,
      `insert into parcelamentos (nome, total_parcelas, valor_total, valor_contratado) values ('x', 1, -1, 10)`))).toMatch(/parcelamentos_valor_total_check/)
  })

  it('status_pagamento NULL de registros antigos continua permitido', async () => {
    const [{ id }] = await inserirTransacao(b, A)
    expect(await b.erro(() => b.qComo(A, `update transacoes set status_pagamento = null where id = $1`, [id]))).toBeNull()
  })
})

describe('FASE 4 — índices', () => {
  it('cobrem as FKs compostas de cartão e fatura e o usuario_id de parcelamentos', async () => {
    const b = await criarBanco()
    const indices = await b.q<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes where schemaname = 'public'
        and indexname in ('transacoes_cartao_idx', 'transacoes_fatura_idx', 'parcelamentos_usuario_idx') order by 1`)

    expect(indices.map((i) => i.indexname)).toEqual(['parcelamentos_usuario_idx', 'transacoes_cartao_idx', 'transacoes_fatura_idx'])
    expect(indices[1].indexdef).toMatch(/\(cartao_id, usuario_id\)/)
    expect(indices[2].indexdef).toMatch(/\(fatura_id, usuario_id\)/)
  })
})
