/* Tipos e estilos compartilhados pelos campos do formulário de lançamento. */
import type { ciclosDasParcelas } from '@/app/lib/cartoes'

export type Campo = 'nome' | 'valor' | 'mes' | 'categoria' | 'parcelas' | 'dataInicio' | 'dataFim' | 'intervalo' | 'cartao' | 'dataCompra' | 'vencimento'
export type Erros = Partial<Record<Campo, string>>

type CicloFatura = ReturnType<typeof ciclosDasParcelas>[number]

/** Fatura em que a compra (ou cada parcela) vai entrar. */
export interface PreviaFatura {
  primeira: CicloFatura
  ultima: CicloFatura
  quantidade: number
}

export const classeCampo =
  'w-full rounded-2xl border bg-slate-50 px-4 py-3 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-950 dark:text-white dark:focus:bg-slate-950'

export function bordaCampo(erro?: string) {
  return erro
    ? 'border-rose-400 dark:border-rose-500'
    : 'border-slate-200 dark:border-slate-700'
}
