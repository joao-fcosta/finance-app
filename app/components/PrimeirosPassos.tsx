'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { obterPrimeirosPassos } from '@/app/actions'
import { useApp } from '@/app/components/AppShell'
import Icon from '@/app/components/Icon'
import { usePreferencia } from '@/app/lib/preferencias'
import { type IdPasso, type Passo, type ProgressoDados, montarPassos, roteiroVisivel } from '@/app/lib/primeirosPassos'

export const PREF_SEM_CARTAO = 'primeiros-passos:sem-cartao'
export const PREF_CATEGORIAS_VISTAS = 'primeiros-passos:categorias'
const PREF_OCULTO = 'primeiros-passos:oculto'

const classeAcao =
  'inline-flex h-8 shrink-0 items-center rounded-full bg-emerald-600 px-3 text-xs font-bold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900'

/**
 * "Primeiros passos": roteiro de configuração para quem está começando.
 * As etapas se marcam sozinhas pelos dados; some quando tudo está feito
 * ou quando o usuário oculta.
 */
export default function PrimeirosPassos() {
  const { abrirLancamento, versaoDados } = useApp()
  const [dados, setDados] = useState<ProgressoDados | null>(null)
  const [semCartao, setSemCartao] = usePreferencia(PREF_SEM_CARTAO)
  const [categoriasVistas] = usePreferencia(PREF_CATEGORIAS_VISTAS)
  const [oculto, setOculto] = usePreferencia(PREF_OCULTO)
  const ocultado = oculto === '1'

  useEffect(() => {
    if (ocultado) return
    let cancelado = false
    obterPrimeirosPassos()
      .then((d) => !cancelado && setDados(d))
      .catch((e) => console.error('Erro ao carregar primeiros passos:', e))
    return () => {
      cancelado = true
    }
  }, [versaoDados, ocultado])

  // Sem os dados ainda, não mostra nada (evita piscar para quem já configurou).
  if (!dados) return null

  const local = { semCartao: semCartao === '1', categoriasVistas: categoriasVistas === '1', oculto: ocultado }
  const passos = montarPassos(dados, local)
  if (!roteiroVisivel(passos, local)) return null

  const feitos = passos.filter((p) => p.feito).length
  const proximo = passos.find((p) => !p.feito)?.id

  const acao = (passo: Passo) => {
    const acoes: Record<IdPasso, { rotulo: string; onClick?: () => void; href?: string }> = {
      renda: { rotulo: 'Cadastrar', onClick: () => abrirLancamento({ tipo: 'receita', modo: 'recorrente' }) },
      'contas-fixas': { rotulo: 'Adicionar', onClick: () => abrirLancamento({ tipo: 'despesa', modo: 'recorrente' }) },
      cartao: { rotulo: 'Cadastrar', href: '/cartoes?novo=1' },
      categorias: { rotulo: 'Abrir', href: '/categorias' },
      despesa: { rotulo: 'Lançar', onClick: () => abrirLancamento({ tipo: 'despesa', modo: 'unica' }) },
    }
    const a = acoes[passo.id]
    return a.href ? (
      <Link href={a.href} className={classeAcao}>{a.rotulo}</Link>
    ) : (
      <button type="button" onClick={a.onClick} className={classeAcao}>{a.rotulo}</button>
    )
  }

  return (
    <section aria-labelledby="titulo-primeiros-passos" className="mb-5 rounded-3xl border border-emerald-200 bg-white p-5 shadow-sm dark:border-emerald-900/60 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="titulo-primeiros-passos" className="font-bold">Primeiros passos</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {feitos === 0 ? 'Configure o app em poucos minutos.' : `${feitos} de ${passos.length} concluídos. Falta pouco!`}
          </p>
        </div>
        <button type="button" onClick={() => setOculto('1')} className="shrink-0 text-xs font-bold text-slate-500 hover:text-slate-700 hover:underline dark:text-slate-400 dark:hover:text-slate-200">
          Ocultar
        </button>
      </div>

      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-label="Progresso dos primeiros passos" aria-valuemin={0} aria-valuemax={passos.length} aria-valuenow={feitos}>
        <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(feitos / passos.length) * 100}%` }} />
      </div>

      <ol className="mt-4 space-y-3">
        {passos.map((passo, indice) => (
          <li key={passo.id} className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                passo.feito
                  ? 'bg-emerald-600 text-white'
                  : passo.id === proximo
                    ? 'border-2 border-emerald-500 text-emerald-700 dark:text-emerald-400'
                    : 'border-2 border-slate-200 text-slate-400 dark:border-slate-700'
              }`}
              aria-hidden="true"
            >
              {passo.feito ? <Icon name="check" size={13} /> : indice + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${passo.feito ? 'text-slate-400 line-through decoration-slate-300 dark:text-slate-500' : ''}`}>
                {passo.titulo}
                <span className="sr-only">{passo.feito ? ' (concluído)' : ' (pendente)'}</span>
              </p>
              {!passo.feito && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{passo.detalhe}</p>}
              {!passo.feito && passo.pulavel && (
                <button type="button" onClick={() => setSemCartao('1')} className="mt-1 text-xs font-bold text-slate-500 hover:underline dark:text-slate-400">
                  Não uso cartão
                </button>
              )}
            </div>
            {!passo.feito && acao(passo)}
          </li>
        ))}
      </ol>
    </section>
  )
}
