'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { obterPerfil, type Perfil } from '@/app/actions'
import Icon from '@/app/components/Icon'
import { assinarInstalacao, ehIOS, instalar, podeInstalar, rodandoInstalado } from '@/app/lib/instalacao'
import { supabase } from '@/app/lib/supabase'

/** Botão do usuário no topo: conta Google conectada e "Sair". */
export default function MenuPerfil() {
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [aberto, setAberto] = useState(false)
  const [saindo, setSaindo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const menuId = useId()
  const raizRef = useRef<HTMLDivElement>(null)
  const router = useRouter()
  const conviteDisponivel = useSyncExternalStore(assinarInstalacao, podeInstalar, () => false)
  const [instrucoesIOS, setInstrucoesIOS] = useState(false)

  useEffect(() => {
    let cancelado = false
    obterPerfil()
      .then((p) => !cancelado && setPerfil(p))
      .catch((e) => console.error('Erro ao carregar o perfil:', e))
    return () => {
      cancelado = true
    }
  }, [])

  // Fecha ao clicar fora ou com Esc.
  useEffect(() => {
    if (!aberto) return
    const aoClicar = (e: MouseEvent) => {
      if (!raizRef.current?.contains(e.target as Node)) setAberto(false)
    }
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false)
    document.addEventListener('mousedown', aoClicar)
    window.addEventListener('keydown', aoTeclar)
    return () => {
      document.removeEventListener('mousedown', aoClicar)
      window.removeEventListener('keydown', aoTeclar)
    }
  }, [aberto])

  const sair = async () => {
    setSaindo(true)
    setErro(null)
    // 'local': encerra só a sessão deste aparelho.
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) {
      console.error('Erro ao sair:', error)
      setErro('Não foi possível sair. Tente novamente.')
      setSaindo(false)
      return
    }
    router.replace('/login')
    router.refresh()
  }

  // Só calculado com o menu aberto (no navegador), então não afeta a hidratação.
  const mostrarInstalar = aberto && !rodandoInstalado() && (conviteDisponivel || ehIOS())

  const instalarApp = async () => {
    if (conviteDisponivel) {
      setAberto(false)
      await instalar()
    } else {
      setInstrucoesIOS((v) => !v)
    }
  }

  const iniciais = (perfil?.nome ?? perfil?.email ?? '')
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase())
    .join('')

  return (
    <div ref={raizRef} className="relative">
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? menuId : undefined}
        aria-label="Minha conta"
        className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-white text-sm font-bold text-slate-600 transition hover:border-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
      >
        {perfil?.avatarUrl ? (
          // Foto da conta Google (domínio externo; sem otimização do next/image).
          // eslint-disable-next-line @next/next/no-img-element
          <img src={perfil.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
        ) : iniciais ? (
          iniciais
        ) : (
          <Icon name="user" size={18} />
        )}
      </button>

      {aberto && (
        <div
          id={menuId}
          role="menu"
          aria-label="Minha conta"
          className="absolute right-0 top-12 z-50 w-64 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="px-3 py-2">
            <p className="truncate text-sm font-bold">{perfil?.nome ?? 'Minha conta'}</p>
            {perfil?.email && <p className="truncate text-xs text-slate-500 dark:text-slate-400">{perfil.email}</p>}
          </div>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <Link
            href="/categorias"
            role="menuitem"
            onClick={() => setAberto(false)}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Icon name="tag" size={16} />
            Categorias
          </Link>
          {mostrarInstalar && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void instalarApp()}
                aria-expanded={conviteDisponivel ? undefined : instrucoesIOS}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
              >
                <Icon name="plus" size={16} />
                Instalar app
              </button>
              {instrucoesIOS && !conviteDisponivel && (
                <p className="mx-3 mb-2 rounded-xl bg-slate-100 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  No Safari, toque em <strong>Compartilhar</strong> (quadrado com seta) e depois em <strong>Adicionar à Tela de Início</strong>.
                </p>
              )}
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => void sair()}
            disabled={saindo}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <Icon name="log-out" size={16} />
            {saindo ? 'Saindo...' : 'Sair'}
          </button>
          {erro && <p className="px-3 pb-2 text-xs font-medium text-rose-600 dark:text-rose-400">{erro}</p>}
        </div>
      )}
    </div>
  )
}
