'use server'

/*
 * Perfil da conta Google (menu do usuário).
 */
import { criarSupabase } from './_base'

export interface Perfil {
  nome: string | null
  email: string | null
  avatarUrl: string | null
}

/** Dados da conta Google exibidos no menu de perfil (do próprio JWT). */
export async function obterPerfil(): Promise<Perfil> {
  const supabase = await criarSupabase()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  const meta = (claims?.user_metadata ?? {}) as Record<string, unknown>
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

  return {
    nome: texto(meta.full_name) ?? texto(meta.name),
    email: texto(claims?.email),
    avatarUrl: texto(meta.avatar_url) ?? texto(meta.picture),
  }
}
