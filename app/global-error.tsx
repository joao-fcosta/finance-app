'use client'

import { useEffect } from 'react'
import TelaAviso, { classeBotaoPrincipal } from '@/app/components/TelaAviso'
import './globals.css'

/**
 * Último recurso: erro no próprio layout raiz. Substitui o layout inteiro,
 * por isso declara <html> e <body>.
 */
export default function ErroGeral({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('Erro geral:', error)
  }, [error])

  return (
    <html lang="pt-BR">
      <body className="flex min-h-screen flex-col bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        <TelaAviso
          icone="alert"
          tom="erro"
          titulo="O Finance encontrou um problema"
          acoes={
            <>
              <button type="button" onClick={reset} className={classeBotaoPrincipal}>
                Tentar novamente
              </button>
              {/* Recarrega do zero, de propósito sem <Link>: o layout raiz falhou
                  e a navegação do Next reaproveitaria o estado quebrado. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className="flex min-h-12 w-full items-center justify-center rounded-2xl px-4 text-sm font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
                Recarregar o app
              </a>
            </>
          }
          rodape={error.digest ? `Código do erro: ${error.digest}` : undefined}
        >
          Seus dados estão salvos. Tente de novo em instantes.
        </TelaAviso>
      </body>
    </html>
  )
}
