'use server'

/*
 * Roteiro de primeiro acesso.
 */
import type { ProgressoDados } from '@/app/lib/primeirosPassos'
import { ErroBanco, obterContexto } from './_base'

/*
 * =====================================================
 * PRIMEIROS PASSOS
 * =====================================================
 */

/**
 * O que o usuário já cadastrou, para o roteiro de primeiro acesso.
 * Quatro consultas mínimas (no máximo uma linha cada), em paralelo.
 */
export async function obterPrimeirosPassos(): Promise<ProgressoDados> {
  const { supabase, user } = await obterContexto()
  const existe = async (consulta: PromiseLike<{ data: unknown[] | null; error: ErroBanco | null }>) => {
    const { data, error } = await consulta
    if (error) {
      console.error('Erro ao verificar primeiros passos:', error)
      return true // na dúvida, não insiste com a etapa
    }
    return (data?.length ?? 0) > 0
  }

  const [temReceita, temContaFixa, temCartao, temDespesaAvulsa] = await Promise.all([
    existe(supabase.from('transacoes').select('id').eq('usuario_id', user.id).eq('tipo', 'receita').limit(1)),
    existe(supabase.from('recorrencias').select('id').eq('usuario_id', user.id).eq('tipo', 'despesa').limit(1)),
    existe(supabase.from('cartoes').select('id').eq('usuario_id', user.id).limit(1)),
    existe(
      supabase
        .from('transacoes')
        .select('id')
        .eq('usuario_id', user.id)
        .eq('tipo', 'despesa')
        .is('recorrencia_id', null)
        .limit(1)
    ),
  ])

  return { temReceita, temContaFixa, temCartao, temDespesaAvulsa }
}
