'use client'

import { useCallback, useSyncExternalStore } from 'react'

/*
 * Preferências simples guardadas no aparelho (localStorage), lidas com
 * useSyncExternalStore: o HTML do servidor sai com o valor padrão (null)
 * e o navegador aplica o valor salvo logo depois, sem erro de hidratação.
 */

const ouvintes = new Set<() => void>()

function assinar(aoMudar: () => void) {
  ouvintes.add(aoMudar)
  window.addEventListener('storage', aoMudar)
  return () => {
    ouvintes.delete(aoMudar)
    window.removeEventListener('storage', aoMudar)
  }
}

export function definirPreferencia(chave: string, valor: string | null) {
  try {
    if (valor === null) window.localStorage.removeItem(chave)
    else window.localStorage.setItem(chave, valor)
  } catch {
    // Armazenamento indisponível (ex.: modo privado restrito): ignora.
  }
  ouvintes.forEach((avisar) => avisar())
}

function ler(chave: string): string | null {
  try {
    return window.localStorage.getItem(chave)
  } catch {
    return null
  }
}

export function usePreferencia(chave: string): [string | null, (valor: string | null) => void] {
  const valor = useSyncExternalStore(assinar, () => ler(chave), () => null)
  const definir = useCallback((novo: string | null) => definirPreferencia(chave, novo), [chave])
  return [valor, definir]
}
