'use client'

import { useEffect } from 'react'
import { iniciarCapturaInstalacao } from '@/app/lib/instalacao'

/**
 * Registra o service worker (só em produção, para não atrapalhar o
 * desenvolvimento) e começa a escutar o convite de instalação.
 */
export default function RegistroPWA() {
  useEffect(() => {
    iniciarCapturaInstalacao()

    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch((erro) => console.error('Não foi possível registrar o service worker:', erro))
  }, [])

  return null
}
