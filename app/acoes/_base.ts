/*
 * Infraestrutura das server actions: cliente Supabase, sessão, execução com
 * Resultado, tradução de erros do banco e validações comuns. Só servidor.
 */
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { DataISO, dataValida } from '@/app/lib/datas'
import { normalizarMes } from '@/app/lib/meses'
import { MAX_CENTAVOS, formatarCentavos } from '@/app/lib/money'
import type { TipoTransacao } from '@/app/lib/types'

export async function criarSupabase() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },

        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          } catch {
            // O proxy já cuida da atualização das cookies.
          }
        },
      },
    }
  )
}

/*
 * =====================================================
 * INFRAESTRUTURA
 * =====================================================
 *
 * Mutações retornam um Resultado em vez de lançar exceção: em produção
 * o Next.js oculta a mensagem de erros lançados por Server Actions, e o
 * usuário veria apenas um erro genérico.
 */

export type ClienteSupabase = Awaited<ReturnType<typeof criarSupabase>>

export type Resultado<T = undefined> =
  | { ok: true; mensagem: string; dados?: T }
  | { ok: false; erro: string }

export class ErroValidacao extends Error {}

export interface ErroBanco {
  code?: string
  message: string
}

export const MAX_PARCELAS = 120

/** Traduz erros do banco para mensagens seguras de exibir. */
export function mensagemDoBanco(error: ErroBanco, padrao: string) {
  console.error(padrao, error)

  // Erros de regra de negócio lançados pelas funções RPC (raise exception
  // com errcode 22023) já têm mensagem pensada para o usuário.
  if (error.code === '22023' || error.code === 'P0002') {
    return error.message
  }

  // unique_violation em cartões/faturas: operação repetida.
  if (error.code === '23505') {
    return 'Este registro já existe.'
  }

  // numeric_value_out_of_range: soma acima do limite de numeric(10,2).
  if (error.code === '22003') {
    return `O valor excede o limite de ${formatarCentavos(MAX_CENTAVOS)}.`
  }

  // foreign_key_violation: excluir cartão que ainda tem compras ou
  // recorrências; ou referência a registro inexistente/de outro usuário.
  if (error.code === '23503') {
    if (/table "cartoes"/.test(error.message)) {
      return 'Este cartão tem compras ou recorrências registradas. Desative-o para mantê-lo no histórico.'
    }
    if (/categoria/.test(error.message)) {
      return 'Categoria não encontrada. Escolha outra.'
    }
    return 'Registro relacionado não encontrado.'
  }

  return padrao
}

export async function executar<T>(
  operacao: () => Promise<Resultado<T>>,
  padrao: string
): Promise<Resultado<T>> {
  try {
    return await operacao()
  } catch (error) {
    if (error instanceof ErroValidacao) {
      return { ok: false, erro: error.message }
    }

    console.error(padrao, error)
    return { ok: false, erro: padrao }
  }
}

export async function obterContexto() {
  const supabase = await criarSupabase()

  // Valida o JWT localmente (sem ida ao servidor do Auth). As consultas
  // continuam protegidas pelo RLS, que confere o mesmo token no banco.
  const { data, error } = await supabase.auth.getClaims()
  const usuarioId = data?.claims?.sub

  if (error || !usuarioId) {
    throw new ErroValidacao('Sua sessão expirou. Entre novamente.')
  }

  return { supabase, user: { id: usuarioId } }
}

export function validarNome(nome: string) {
  const limpo = nome.trim()

  if (!limpo) {
    throw new ErroValidacao('Informe o nome da transação.')
  }

  if (limpo.length > 120) {
    throw new ErroValidacao('O nome deve ter no máximo 120 caracteres.')
  }

  return limpo
}

export function validarCentavos(valorCentavos: number) {
  if (!Number.isInteger(valorCentavos) || valorCentavos <= 0) {
    throw new ErroValidacao('O valor deve ser maior que zero.')
  }

  if (valorCentavos > MAX_CENTAVOS) {
    throw new ErroValidacao(`O valor máximo é ${formatarCentavos(MAX_CENTAVOS)}.`)
  }

  return valorCentavos
}

export function validarMes(mes: string) {
  const normalizado = normalizarMes(mes)

  if (!normalizado) {
    throw new ErroValidacao('Mês de referência inválido.')
  }

  return normalizado
}

export function validarCategoria(tipo: TipoTransacao, categoriaId?: number) {
  if (tipo !== 'despesa') {
    return null
  }

  // A posse da categoria é garantida pela FK composta (categoria_id, usuario_id).
  if (categoriaId === undefined || !Number.isInteger(categoriaId) || categoriaId <= 0) {
    throw new ErroValidacao('Selecione uma categoria.')
  }

  return categoriaId
}

export function validarData(data: string | null | undefined, mensagem: string): DataISO {
  if (!data || !dataValida(data)) {
    throw new ErroValidacao(mensagem)
  }

  return data
}
