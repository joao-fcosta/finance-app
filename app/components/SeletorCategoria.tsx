'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { criarCategoria } from '@/app/actions'
import Icon from '@/app/components/Icon'
import type { Categoria } from '@/app/lib/types'

/**
 * Escolha da categoria de uma despesa, com criação rápida ("+ Nova") e
 * atalho para a tela de categorias. Mostra as ativas e, se for o caso, a
 * categoria atual mesmo arquivada (para não sumir na edição).
 */
export default function SeletorCategoria({
  categorias,
  valor,
  onChange,
  erro,
  onCategoriaCriada,
  onGerenciar,
}: {
  categorias: Categoria[]
  valor: number | null
  onChange: (id: number) => void
  erro?: string
  /** Avisa para recarregar a lista (ex.: no AppShell). */
  onCategoriaCriada?: () => void
  /** Chamado ao abrir a tela de categorias (ex.: fechar o formulário). */
  onGerenciar?: () => void
}) {
  const grupo = useId()
  const [criadas, setCriadas] = useState<Categoria[]>([])
  const [novaAberta, setNovaAberta] = useState(false)
  const [nomeNova, setNomeNova] = useState('')
  const [criando, setCriando] = useState(false)
  const [erroNova, setErroNova] = useState<string | null>(null)

  // Criadas aqui aparecem na hora, antes de a lista do app recarregar.
  const todas = [...categorias, ...criadas.filter((c) => !categorias.some((x) => x.id === c.id))]
  const opcoes = todas
    .filter((c) => c.ativa || c.id === valor)
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

  const criar = async () => {
    if (criando) return
    setCriando(true)
    setErroNova(null)
    try {
      const resultado = await criarCategoria(nomeNova)
      if (!resultado.ok || !resultado.dados) {
        setErroNova(resultado.ok ? 'Não foi possível criar a categoria.' : resultado.erro)
        return
      }
      const nova = resultado.dados.categoria
      setCriadas((atual) => [...atual, nova])
      onChange(nova.id)
      setNomeNova('')
      setNovaAberta(false)
      onCategoriaCriada?.()
    } catch (e) {
      console.error(e)
      setErroNova('Não foi possível criar a categoria.')
    } finally {
      setCriando(false)
    }
  }

  return (
    <fieldset>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <legend className="text-sm font-semibold text-slate-700 dark:text-slate-200">Categoria</legend>
        <Link href="/categorias" onClick={onGerenciar} className="text-xs font-bold text-emerald-700 hover:underline dark:text-emerald-400">
          Gerenciar
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {opcoes.map((c) => {
          const ativa = valor === c.id
          return (
            <label
              key={c.id}
              className={`cursor-pointer rounded-full border px-3 py-2 text-xs font-bold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500 ${
                ativa
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              <input type="radio" name={grupo} value={c.id} checked={ativa} onChange={() => onChange(c.id)} className="sr-only" />
              {c.nome}
              {!c.ativa && <span className="ml-1 font-semibold opacity-60">(arquivada)</span>}
            </label>
          )
        })}

        {!novaAberta && (
          <button
            type="button"
            onClick={() => setNovaAberta(true)}
            className="flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 py-2 text-xs font-bold text-slate-500 transition hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-600 dark:text-slate-400"
          >
            <Icon name="plus" size={14} />
            Nova
          </button>
        )}
      </div>

      {opcoes.length === 0 && !novaAberta && (
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Crie sua primeira categoria em “Nova”.</p>
      )}

      {novaAberta && (
        <div className="mt-2 flex gap-2">
          <input
            type="text"
            value={nomeNova}
            onChange={(e) => {
              setNomeNova(e.target.value)
              setErroNova(null)
            }}
            onKeyDown={(e) => {
              // Enter cria a categoria (sem enviar o formulário do lançamento).
              if (e.key === 'Enter') {
                e.preventDefault()
                void criar()
              }
              if (e.key === 'Escape') {
                e.stopPropagation()
                setNovaAberta(false)
              }
            }}
            maxLength={40}
            autoFocus
            placeholder="Ex.: Mercado, Pets, Academia"
            aria-label="Nome da nova categoria"
            aria-invalid={!!erroNova}
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="button"
            onClick={() => void criar()}
            disabled={criando || !nomeNova.trim()}
            className="rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {criando ? 'Criando...' : 'Criar'}
          </button>
          <button
            type="button"
            onClick={() => {
              setNovaAberta(false)
              setErroNova(null)
            }}
            aria-label="Cancelar nova categoria"
            className="flex w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      )}

      {(erroNova || erro) && <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erroNova ?? erro}</p>}
    </fieldset>
  )
}
