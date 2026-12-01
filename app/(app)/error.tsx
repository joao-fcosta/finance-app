'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import TelaAviso, { classeBotaoPrincipal, classeBotaoSecundario } from '@/app/components/TelaAviso'

/**
 * Erro inesperado em uma tela do app. O menu continua disponível (fica no
 * layout); esta área mostra o aviso com "Tentar novamente".
 */
export default function ErroDaTela({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('Erro na tela:', error)
  }, [error])

  return (
    <TelaAviso
      icone="alert"
      tom="erro"
      titulo="Algo deu errado"
      acoes={
        <>
          <button type="button" onClick={reset} className={classeBotaoPrincipal}>
            Tentar novamente
          </button>
          <Link href="/" className={classeBotaoSecundario}>
            Voltar ao início
          </Link>
        </>
      }
      rodape={error.digest ? `Código do erro: ${error.digest}` : undefined}
    >
      Não foi possível mostrar esta tela agora. Seus dados estão salvos. Verifique a conexão e tente de novo.
    </TelaAviso>
  )
}
