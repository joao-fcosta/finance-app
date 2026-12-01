import { beforeEach, describe, expect, it } from 'vitest'
import { Banco, USUARIO_A as A, USUARIO_B as B, criarBanco } from './banco'

const C = '33333333-3333-3333-3333-333333333333'

// Como no banco real antes da FASE 9: categorias globais 1, 2, 3 usadas
// pelos dois usuários (ids anteriores à migração).
const DADOS_LEGADOS = `
  insert into transacoes (usuario_id, nome, mes_referencia, valor_estimado, tipo, categoria_id) values
    ('${A}', 'Aluguel', '2026-11', 1500, 'despesa', 1),
    ('${A}', 'Cinema', '2026-11', 40, 'despesa', 2),
    ('${A}', 'Salário', '2026-11', 5000, 'receita', null),
    ('${B}', 'Mercado', '2026-11', 300, 'despesa', 1);
`

const nomeDaCategoria = (b: Banco, transacao: string) =>
  b.q<{ usuario: string; categoria: string; dono: string }>(`
    select t.usuario_id::text usuario, c.nome categoria, c.usuario_id::text dono
      from transacoes t join categorias c on c.id = t.categoria_id
     where t.nome = $1`, [transacao])

describe('FASE 9 — migração das categorias globais', () => {
  it('cada usuário com dados recebe cópias, e os registros apontam para elas', async () => {
    const b = await criarBanco({ dadosAntes: DADOS_LEGADOS })

    expect(await b.q(`select 1 from categorias where usuario_id is null`)).toEqual([])
    for (const usuario of [A, B]) {
      const nomes = await b.q<{ nome: string }>(`select nome from categorias where usuario_id = $1 order by id`, [usuario])
      expect(nomes.map((c) => c.nome)).toEqual(['Necessidades', 'Estilo de Vida', 'Projetos e Poupança'])
    }

    for (const [transacao, usuario, categoria] of [['Aluguel', A, 'Necessidades'], ['Cinema', A, 'Estilo de Vida'], ['Mercado', B, 'Necessidades']]) {
      const [linha] = await nomeDaCategoria(b, transacao)
      expect(linha).toEqual({ usuario, categoria, dono: usuario })
    }

    const colunas = await b.q<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'categorias' order by column_name`)
    expect(colunas.map((c) => c.column_name)).toEqual(['ativa', 'created_at', 'id', 'nome', 'usuario_id'])
  })
})

describe('FASE 9 — categorias do usuário', () => {
  let b: Banco

  beforeEach(async () => {
    b = await criarBanco()
  })

  it('cada usuário só vê, altera e exclui as próprias', async () => {
    expect((await b.qComo(B, `select * from categorias where id = 1`)).length).toBe(0)
    expect(await b.qComo(B, `update categorias set nome = 'x' where id = 1 returning id`)).toEqual([])
    expect(await b.qComo(B, `delete from categorias where id = 1 returning id`)).toEqual([])
    expect(await b.erro(() => b.qComo(B, `insert into categorias (usuario_id, nome) values ('${A}', 'x')`))).toMatch(/row-level security/)

    const [{ usuario_id }] = await b.qComo<{ usuario_id: string }>(A, `insert into categorias (nome) values ('Pets') returning usuario_id`)
    expect(usuario_id).toBe(A) // default auth.uid()
  })

  it('ninguém usa a categoria de outro usuário', async () => {
    expect(await b.erro(() => b.qComo(B,
      `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id) values ('x', '2026-12', 1, 'despesa', 1)`))).toMatch(/^23503 /)
    expect(await b.erro(() => b.qComo(B,
      `select criar_parcelamento('x', 'despesa', 1, '2026-12', array[1, 1]::numeric[])`))).toMatch(/^23503 /)
    expect(await b.erro(() => b.qComo(B,
      `select criar_recorrencia_v2('x', 'despesa', 1, 10, 'mensal', 1, '2026-12-01', null, '2026-12-31', null, null)`))).toMatch(/^23503 /)
  })

  it('nome único por usuário, sem diferenciar maiúsculas e acentos; 1 a 40 caracteres', async () => {
    await b.qComo(A, `insert into categorias (nome) values ('Saúde')`)
    expect(await b.erro(() => b.qComo(A, `insert into categorias (nome) values ('  SAUDE ')`))).toMatch(/^23505 /)
    expect(await b.erro(() => b.qComo(B, `insert into categorias (nome) values ('Saúde')`))).toBeNull() // outro usuário pode
    expect(await b.erro(() => b.qComo(A, `insert into categorias (nome) values ('   ')`))).toMatch(/categorias_nome_check/)
    expect(await b.erro(() => b.qComo(A, `insert into categorias (nome) values ($1)`, ['x'.repeat(41)]))).toMatch(/^22001 /)
  })

  it('criar_categorias_padrao só cria para quem não tem nenhuma', async () => {
    await b.q(`insert into auth.users values ('${C}')`)
    expect((await b.qComo<{ n: number }>(C, `select criar_categorias_padrao() n`))[0].n).toBe(7)
    expect((await b.qComo<{ n: number }>(C, `select criar_categorias_padrao() n`))[0].n).toBe(0)
    expect((await b.qComo<{ n: number }>(A, `select criar_categorias_padrao() n`))[0].n).toBe(0)
    const nomes = await b.qComo<{ nome: string }>(C, `select nome from categorias_com_uso()`)
    expect(nomes.map((c) => c.nome)).toEqual(['Alimentação', 'Educação', 'Lazer', 'Moradia', 'Outros', 'Saúde', 'Transporte'])
  })

  it('categorias_com_uso conta lançamentos e recorrências; arquivadas por último', async () => {
    await b.qComo(A, `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id) values ('Luz', '2026-12', 100, 'despesa', 1), ('Água', '2026-12', 50, 'despesa', 1)`)
    await b.qComo(A, `select criar_recorrencia_v2('Aluguel', 'despesa', 1, 1500, 'mensal', 1, '2026-12-05', null, '2026-12-31', null, null)`)
    await b.qComo(A, `update categorias set ativa = false where id = 2`)

    const lista = await b.qComo<{ id: number; ativa: boolean; lancamentos: number; recorrencias: number }>(A, `select * from categorias_com_uso()`)
    expect(lista.map((c) => [c.id, c.ativa, c.lancamentos, c.recorrencias])).toEqual([
      [1, true, 3, 1], // Luz, Água e a ocorrência do aluguel
      [3, true, 0, 0],
      [2, false, 0, 0],
    ])
  })

  describe('excluir_categoria', () => {
    beforeEach(async () => {
      await b.qComo(A, `insert into transacoes (nome, mes_referencia, valor_estimado, tipo, categoria_id) values ('Cinema', '2026-12', 40, 'despesa', 2)`)
      await b.qComo(A, `select criar_recorrencia_v2('Streaming', 'despesa', 2, 30, 'mensal', 1, '2026-12-10', null, '2026-12-31', null, null)`)
    })

    it('sem uso: exclui direto', async () => {
      expect((await b.qComo<{ n: number }>(A, `select excluir_categoria(3, null) n`))[0].n).toBe(0)
      expect((await b.qComo(A, `select 1 from categorias where id = 3`)).length).toBe(0)
    })

    it('em uso: exige destino, move tudo e exclui', async () => {
      expect(await b.erro(() => b.qComo(A, `select excluir_categoria(2, null)`))).toMatch(/^22023 .*Escolha para qual/)
      expect(await b.erro(() => b.qComo(A, `select excluir_categoria(2, 2)`))).toMatch(/^22023 /)
      expect(await b.erro(() => b.qComo(A, `select excluir_categoria(2, 11)`))).toMatch(/^P0002 .*destino/) // categoria de B

      expect((await b.qComo<{ n: number }>(A, `select excluir_categoria(2, 1) n`))[0].n).toBe(3) // Cinema, ocorrência e recorrência
      expect((await b.q(`select 1 from transacoes where categoria_id = 2`)).length).toBe(0)
      expect((await b.q(`select 1 from recorrencias where categoria_id = 2`)).length).toBe(0)
      expect((await b.qComo(A, `select 1 from categorias where id = 2`)).length).toBe(0)
    })

    it('outro usuário não exclui', async () => {
      expect(await b.erro(() => b.qComo(B, `select excluir_categoria(3, null)`))).toMatch(/^P0002 /)
    })

    it('excluir direto pela API com uso falha (sem perder lançamentos)', async () => {
      expect(await b.erro(() => b.qComo(A, `delete from categorias where id = 2`))).toMatch(/^23503 /)
    })
  })

  it('anon não acessa a tabela nem as funções', async () => {
    expect(await b.erro(() => b.qComo(null, `select * from categorias`))).toMatch(/permission denied/)
    for (const f of ['criar_categorias_padrao()', 'categorias_com_uso()', 'excluir_categoria(1, null)']) {
      expect(await b.erro(() => b.qComo(null, `select * from ${f}`)), f).toMatch(/permission denied/)
    }
  })
})
