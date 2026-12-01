import type { ReactNode } from 'react'
import Icon, { type IconName } from '@/app/components/Icon'

/** Tela cheia de aviso (erro, página não encontrada), no visual do app. */
export default function TelaAviso({
  icone,
  tom = 'neutro',
  titulo,
  children,
  acoes,
  rodape,
}: {
  icone: IconName
  tom?: 'neutro' | 'erro'
  titulo: string
  children: ReactNode
  acoes: ReactNode
  rodape?: ReactNode
}) {
  return (
    <main className="flex min-h-[70vh] flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-[28px] border border-slate-200/80 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <span
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
            tom === 'erro'
              ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400'
              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400'
          }`}
        >
          <Icon name={icone} size={26} />
        </span>
        <h1 className="mt-5 text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">{titulo}</h1>
        <div className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{children}</div>
        <div className="mt-6 flex flex-col gap-2">{acoes}</div>
        {rodape && <div className="mt-4 text-[11px] text-slate-400 dark:text-slate-500">{rodape}</div>}
      </div>
    </main>
  )
}

export const classeBotaoPrincipal =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-bold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900'

export const classeBotaoSecundario =
  'flex min-h-12 w-full items-center justify-center rounded-2xl px-4 text-sm font-bold text-slate-600 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-slate-300 dark:hover:bg-slate-800'
