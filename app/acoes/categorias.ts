'use server'

/*
 * Categorias cadastráveis por usuário (FASE 9).
 */
import type { Categoria, CategoriaComUso } from '@/app/lib/types'
import { ErroBanco, ErroValidacao, Resultado, executar, mensagemDoBanco, obterContexto } from './_base'

/** Lista simples dos cartões (formulários e rótulos). Em caso de erro: vazia. */
/*
 * =====================================================
 * CATEGORIAS (FASE 9)
 * =====================================================
 */

function validarNomeCategoria(nome: string) {
  const limpo = String(nome ?? '').trim().replace(/\s+/g, ' ')
  if (!limpo) throw new ErroValidacao('Informe o nome da categoria.')
  if (limpo.length > 40) throw new ErroValidacao('Use no máximo 40 caracteres.')
  return limpo
}

function validarIdCategoria(id: number) {
  if (!Number.isInteger(id) || id <= 0) throw new ErroValidacao('Categoria inválida.')
  return id
}

function erroCategoria(error: ErroBanco, padrao: string) {
  if (error.code === '23505') return 'Já existe uma categoria com esse nome.'
  return mensagemDoBanco(error, padrao)
}

/**
 * Categorias do usuário (ativas e arquivadas). Quem ainda não tem
 * nenhuma recebe as categorias iniciais.
 */
export async function listarCategorias(): Promise<Categoria[]> {
  const { supabase, user } = await obterContexto()

  const consultar = () =>
    supabase.from('categorias').select('id, nome, ativa').eq('usuario_id', user.id).order('nome', { ascending: true })

  let { data, error } = await consultar()
  if (!error && data && data.length === 0) {
    const criacao = await supabase.rpc('criar_categorias_padrao')
    if (criacao.error) console.error('Erro ao criar categorias iniciais:', criacao.error)
    else ({ data, error } = await consultar())
  }

  if (error) {
    console.error('Erro ao listar categorias:', error)
    return []
  }
  return (data ?? []) as Categoria[]
}

/** Categorias com a quantidade de lançamentos e recorrências (tela de gestão). */
export async function listarCategoriasComUso(): Promise<CategoriaComUso[]> {
  const { supabase } = await obterContexto()
  const { data, error } = await supabase.rpc('categorias_com_uso')
  if (error) {
    console.error('Erro ao listar categorias:', error)
    throw new Error('Não foi possível carregar suas categorias.')
  }
  return (data ?? []) as CategoriaComUso[]
}

export async function criarCategoria(nome: string): Promise<Resultado<{ categoria: Categoria }>> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .insert({ usuario_id: user.id, nome: validarNomeCategoria(nome) })
      .select('id, nome, ativa')
      .single()

    if (error || !data) {
      return { ok: false, erro: erroCategoria(error ?? { message: 'sem retorno' }, 'Não foi possível criar a categoria.') }
    }
    return { ok: true, mensagem: 'Categoria criada.', dados: { categoria: data as Categoria } }
  }, 'Não foi possível criar a categoria.')
}

export async function renomearCategoria(id: number, nome: string): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .update({ nome: validarNomeCategoria(nome) })
      .eq('id', validarIdCategoria(id))
      .eq('usuario_id', user.id)
      .select('id')

    if (error) return { ok: false, erro: erroCategoria(error, 'Não foi possível renomear a categoria.') }
    if (!data?.length) return { ok: false, erro: 'Categoria não encontrada.' }
    return { ok: true, mensagem: 'Categoria renomeada.' }
  }, 'Não foi possível renomear a categoria.')
}

/** Arquivar esconde a categoria das opções de novos lançamentos; o histórico fica. */
export async function definirCategoriaAtiva(id: number, ativa: boolean): Promise<Resultado> {
  return executar(async () => {
    const { supabase, user } = await obterContexto()
    const { data, error } = await supabase
      .from('categorias')
      .update({ ativa: !!ativa })
      .eq('id', validarIdCategoria(id))
      .eq('usuario_id', user.id)
      .select('id')

    if (error) return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a categoria.') }
    if (!data?.length) return { ok: false, erro: 'Categoria não encontrada.' }
    return { ok: true, mensagem: ativa ? 'Categoria reativada.' : 'Categoria arquivada.' }
  }, 'Não foi possível atualizar a categoria.')
}

/** Exclui; se estiver em uso, move tudo para `destinoId` antes. */
export async function excluirCategoria(id: number, destinoId: number | null): Promise<Resultado<{ movidos: number }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()
    const { data, error } = await supabase.rpc('excluir_categoria', {
      p_categoria_id: validarIdCategoria(id),
      p_destino_id: destinoId === null ? null : validarIdCategoria(destinoId),
    })

    if (error) return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível excluir a categoria.') }
    const movidos = Number(data ?? 0)
    return {
      ok: true,
      mensagem: movidos > 0 ? `Categoria excluída. ${movidos} ${movidos === 1 ? 'item movido' : 'itens movidos'}.` : 'Categoria excluída.',
      dados: { movidos },
    }
  }, 'Não foi possível excluir a categoria.')
}
