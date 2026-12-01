'use client'

import Link from 'next/link'
import { FormEvent, useEffect, useState } from 'react'
import {
  criarCategoria,
  definirCategoriaAtiva,
  excluirCategoria,
  listarCategoriasComUso,
  renomearCategoria,
  type Resultado,
} from '@/app/actions'
import { useApp } from '@/app/components/AppShell'
import Icon from '@/app/components/Icon'
import { PREF_CATEGORIAS_VISTAS } from '@/app/components/PrimeirosPassos'
import { definirPreferencia } from '@/app/lib/preferencias'
import type { CategoriaComUso } from '@/app/lib/types'

function descreverUso(c: CategoriaComUso) {
  const partes = [
    c.lancamentos ? `${c.lancamentos} ${c.lancamentos === 1 ? 'lançamento' : 'lançamentos'}` : null,
    c.recorrencias ? `${c.recorrencias} ${c.recorrencias === 1 ? 'recorrência' : 'recorrências'}` : null,
  ].filter(Boolean)
  return partes.length ? partes.join(' · ') : 'Sem uso'
}

const botaoIcone =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200'

function LinhaCategoria({
  categoria,
  processando,
  onRenomear,
  onAlternarAtiva,
  onExcluir,
}: {
  categoria: CategoriaComUso
  processando: boolean
  onRenomear: (nome: string) => Promise<boolean>
  onAlternarAtiva: () => void
  onExcluir: () => void
}) {
  const [editando, setEditando] = useState(false)
  const [nome, setNome] = useState(categoria.nome)

  const salvar = async (e: FormEvent) => {
    e.preventDefault()
    if (nome.trim() === categoria.nome) return setEditando(false)
    if (await onRenomear(nome)) setEditando(false)
  }

  if (editando) {
    return (
      <li className="px-4 py-3">
        <form onSubmit={salvar} className="flex items-center gap-2">
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (setNome(categoria.nome), setEditando(false))}
            maxLength={40}
            autoFocus
            aria-label={`Novo nome para ${categoria.nome}`}
            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 dark:border-slate-700 dark:bg-slate-950"
          />
          <button type="submit" disabled={processando || !nome.trim()} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            Salvar
          </button>
          <button
            type="button"
            onClick={() => {
              setNome(categoria.nome)
              setEditando(false)
            }}
            aria-label="Cancelar"
            className={botaoIcone}
          >
            <Icon name="x" size={16} />
          </button>
        </form>
      </li>
    )
  }

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${categoria.ativa ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400' : 'bg-slate-100 text-slate-400 dark:bg-slate-800'}`}>
        <Icon name="tag" size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-semibold ${categoria.ativa ? '' : 'text-slate-500 dark:text-slate-400'}`}>{categoria.nome}</span>
        <span className="block text-xs text-slate-500 dark:text-slate-400">{descreverUso(categoria)}</span>
      </span>
      <button type="button" onClick={() => setEditando(true)} disabled={processando} aria-label={`Renomear ${categoria.nome}`} title="Renomear" className={botaoIcone}>
        <Icon name="pencil" size={15} />
      </button>
      <button
        type="button"
        onClick={onAlternarAtiva}
        disabled={processando}
        aria-label={categoria.ativa ? `Arquivar ${categoria.nome}` : `Reativar ${categoria.nome}`}
        title={categoria.ativa ? 'Arquivar (some das opções, mantém o histórico)' : 'Reativar'}
        className={botaoIcone}
      >
        <Icon name={categoria.ativa ? 'pause' : 'play'} size={15} />
      </button>
      <button type="button" onClick={onExcluir} disabled={processando} aria-label={`Excluir ${categoria.nome}`} title="Excluir" className={`${botaoIcone} hover:!bg-rose-50 hover:!text-rose-600 dark:hover:!bg-rose-950/40`}>
        <Icon name="trash" size={15} />
      </button>
    </li>
  )
}

/** Exclusão: se a categoria está em uso, escolhe para onde mover. */
function DialogoExcluir({
  categoria,
  opcoes,
  processando,
  onConfirmar,
  onFechar,
}: {
  categoria: CategoriaComUso
  opcoes: CategoriaComUso[]
  processando: boolean
  onConfirmar: (destinoId: number | null) => void
  onFechar: () => void
}) {
  const emUso = categoria.lancamentos + categoria.recorrencias > 0
  const [destino, setDestino] = useState<number | null>(null)

  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && !processando && onFechar()
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [processando, onFechar])

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && !processando && onFechar()}
    >
      <div role="alertdialog" aria-modal="true" aria-labelledby="titulo-excluir-categoria" className="w-full max-w-sm rounded-t-3xl bg-white p-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-2xl dark:bg-slate-900 sm:rounded-3xl sm:pb-5">
        <h3 id="titulo-excluir-categoria" className="text-lg font-bold">Excluir “{categoria.nome}”?</h3>
        {emUso ? (
          <>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Ela está em uso ({descreverUso(categoria).toLowerCase()}). Escolha para qual categoria mover tudo antes de excluir:
            </p>
            {opcoes.length === 0 ? (
              <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                Crie outra categoria primeiro, ou arquive esta para escondê-la mantendo o histórico.
              </p>
            ) : (
              <div className="mt-3 flex max-h-48 flex-wrap gap-2 overflow-y-auto" role="radiogroup" aria-label="Mover para">
                {opcoes.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={destino === c.id}
                    onClick={() => setDestino(c.id)}
                    className={`rounded-full border px-3 py-2 text-xs font-bold transition ${
                      destino === c.id
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {c.nome}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Ela não tem lançamentos nem recorrências.</p>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onConfirmar(emUso ? destino : null)}
            disabled={processando || (emUso && destino === null)}
            className="min-h-12 w-full rounded-2xl bg-rose-600 px-4 text-sm font-bold text-white transition hover:bg-rose-700 disabled:opacity-50"
          >
            {processando ? 'Excluindo...' : emUso ? 'Mover e excluir' : 'Excluir'}
          </button>
          <button type="button" onClick={onFechar} disabled={processando} className="min-h-12 w-full rounded-2xl px-4 text-sm font-bold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  )
}

export default function PaginaCategorias() {
  const { mostrar, notificarAlteracao, versaoDados } = useApp()
  const [lista, setLista] = useState<CategoriaComUso[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [nova, setNova] = useState('')
  const [processando, setProcessando] = useState(false)
  const [excluindo, setExcluindo] = useState<CategoriaComUso | null>(null)

  // Etapa "Organize suas categorias" dos primeiros passos.
  useEffect(() => definirPreferencia(PREF_CATEGORIAS_VISTAS, '1'), [])

  useEffect(() => {
    let cancelado = false
    listarCategoriasComUso()
      .then((dados) => {
        if (cancelado) return
        setLista(dados)
        setErro(null)
      })
      .catch(() => !cancelado && setErro('Não foi possível carregar suas categorias.'))
    return () => {
      cancelado = true
    }
  }, [versaoDados])

  /** Executa, avisa e recarrega tudo (esta lista e as categorias do app). */
  const executar = async (acao: () => Promise<Resultado<unknown>>) => {
    setProcessando(true)
    try {
      const r = await acao()
      if (r.ok) {
        mostrar(r.mensagem)
        notificarAlteracao()
        return true
      }
      mostrar(r.erro, 'erro')
      return false
    } catch (e) {
      console.error(e)
      mostrar('Não foi possível concluir a operação.', 'erro')
      return false
    } finally {
      setProcessando(false)
    }
  }

  const criar = async (e: FormEvent) => {
    e.preventDefault()
    if (!nova.trim()) return
    if (await executar(() => criarCategoria(nova))) setNova('')
  }

  const ativas = (lista ?? []).filter((c) => c.ativa)
  const arquivadas = (lista ?? []).filter((c) => !c.ativa)

  const renderLista = (itens: CategoriaComUso[]) => (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
      {itens.map((c) => (
        <LinhaCategoria
          key={`${c.id}-${c.nome}`}
          categoria={c}
          processando={processando}
          onRenomear={(nome) => executar(() => renomearCategoria(c.id, nome))}
          onAlternarAtiva={() => void executar(() => definirCategoriaAtiva(c.id, !c.ativa))}
          onExcluir={() => setExcluindo(c)}
        />
      ))}
    </ul>
  )

  return (
    <main>
      <div className="mx-auto w-full max-w-lg px-4 pb-8 pt-5 sm:px-5 md:max-w-2xl lg:px-8 lg:pt-8">
        <header className="mb-6 flex items-center gap-3">
          <Link href="/" aria-label="Voltar ao início" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            <Icon name="arrow-left" size={20} />
          </Link>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">Categorias</h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Organize suas despesas do seu jeito.</p>
          </div>
        </header>

        <form onSubmit={criar} className="mb-6 flex gap-2">
          <input
            value={nova}
            onChange={(e) => setNova(e.target.value)}
            maxLength={40}
            placeholder="Nova categoria (ex.: Mercado, Pets)"
            aria-label="Nome da nova categoria"
            className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 dark:border-slate-800 dark:bg-slate-900"
          />
          <button
            type="submit"
            disabled={processando || !nova.trim()}
            className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-emerald-600 px-4 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <Icon name="plus" size={16} />
            Criar
          </button>
        </form>

        {erro && <p className="mb-4 rounded-2xl bg-rose-50 px-4 py-3 text-center text-sm text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">{erro}</p>}

        {lista === null && !erro ? (
          <p className="py-8 text-center text-sm text-slate-500" role="status">Carregando...</p>
        ) : (
          <>
            <section className="mb-6" aria-labelledby="titulo-ativas">
              <h2 id="titulo-ativas" className="mb-3 text-base font-bold">Em uso ({ativas.length})</h2>
              {ativas.length ? (
                renderLista(ativas)
              ) : (
                <p className="rounded-3xl border border-dashed border-slate-300 px-5 py-6 text-center text-sm text-slate-500 dark:border-slate-700">Nenhuma categoria ativa. Crie uma acima.</p>
              )}
            </section>

            {arquivadas.length > 0 && (
              <section aria-labelledby="titulo-arquivadas">
                <h2 id="titulo-arquivadas" className="mb-1 text-base font-bold">Arquivadas ({arquivadas.length})</h2>
                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Não aparecem nas opções de novos lançamentos, mas o histórico continua.</p>
                {renderLista(arquivadas)}
              </section>
            )}
          </>
        )}
      </div>

      {excluindo && (
        <DialogoExcluir
          key={excluindo.id}
          categoria={excluindo}
          opcoes={(lista ?? []).filter((c) => c.id !== excluindo.id && c.ativa)}
          processando={processando}
          onFechar={() => setExcluindo(null)}
          onConfirmar={(destino) =>
            void executar(() => excluirCategoria(excluindo.id, destino)).then((ok) => ok && setExcluindo(null))
          }
        />
      )}
    </main>
  )
}
