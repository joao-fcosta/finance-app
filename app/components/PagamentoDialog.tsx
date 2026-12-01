'use client'

import { FormEvent, useEffect, useId, useRef, useState } from 'react'
import { centavosParaTextoCampo, formatarCentavos, textoParaCentavos } from '@/app/lib/money'

interface PagamentoDialogProps {
  nome: string
  receita: boolean
  /** Valor previsto (valor_estimado) em centavos. */
  previstoCentavos: number
  /** Valor atual (pago/recebido, ou o previsto) em centavos. */
  valorCentavos: number
  /** "dd/mm/aaaa" do pagamento, quando conhecido. */
  dataPagamento?: string | null
  carregando: boolean
  onSalvarValor: (centavos: number) => void
  onDesfazer: () => void
  onFechar: () => void
}

/**
 * Conta paga (ou receita recebida): ajustar o valor efetivo ou desfazer.
 * O valor começa preenchido; igual ao previsto não grava nada à parte.
 */
export default function PagamentoDialog({
  nome,
  receita,
  previstoCentavos,
  valorCentavos,
  dataPagamento,
  carregando,
  onSalvarValor,
  onDesfazer,
  onFechar,
}: PagamentoDialogProps) {
  const tituloId = useId()
  const campoId = useId()
  const campoRef = useRef<HTMLInputElement>(null)
  const [centavos, setCentavos] = useState(valorCentavos)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    campoRef.current?.focus()
    campoRef.current?.select()
    const aoTeclar = (e: KeyboardEvent) => e.key === 'Escape' && !carregando && onFechar()
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [carregando, onFechar])

  const salvar = (e: FormEvent) => {
    e.preventDefault()
    if (centavos <= 0) {
      setErro('Informe um valor maior que zero.')
      return
    }
    onSalvarValor(centavos)
  }

  const verbo = receita ? 'recebido' : 'pago'
  const diferenca = centavos - previstoCentavos

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && !carregando && onFechar()}
    >
      <form
        onSubmit={salvar}
        role="dialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        className="w-full max-w-sm rounded-t-3xl bg-white p-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-2xl dark:bg-slate-900 sm:rounded-3xl sm:pb-5"
      >
        <h3 id={tituloId} className="text-lg font-bold text-slate-900 dark:text-white">
          {receita ? 'Receita recebida' : 'Conta paga'}
        </h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          <strong>{nome}</strong>
          {dataPagamento ? ` · ${receita ? 'recebida' : 'paga'} em ${dataPagamento}` : ''}
        </p>

        <label htmlFor={campoId} className="mb-1.5 mt-4 block text-sm font-semibold text-slate-700 dark:text-slate-200">
          Valor {verbo}
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400">R$</span>
          <input
            ref={campoRef}
            id={campoId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={centavosParaTextoCampo(centavos)}
            onChange={(e) => {
              setCentavos(textoParaCentavos(e.target.value))
              setErro(null)
            }}
            placeholder="0,00"
            aria-invalid={!!erro}
            className={`w-full rounded-2xl border bg-slate-50 px-4 py-3 pl-12 text-right text-lg font-bold tabular-nums text-slate-900 outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-500/30 dark:bg-slate-950 dark:text-white ${
              erro ? 'border-rose-400 dark:border-rose-500' : 'border-slate-200 dark:border-slate-700'
            }`}
          />
        </div>
        <p className={`mt-1.5 text-xs ${erro ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
          {erro ??
            (diferenca === 0
              ? `Igual ao previsto (${formatarCentavos(previstoCentavos)}).`
              : `Previsto: ${formatarCentavos(previstoCentavos)} (${diferenca > 0 ? '+' : '−'}${formatarCentavos(Math.abs(diferenca))}).`)}
        </p>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="submit"
            disabled={carregando}
            className="min-h-12 w-full rounded-2xl bg-emerald-600 px-4 text-sm font-bold text-white transition hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50"
          >
            {carregando ? 'Salvando...' : 'Salvar valor'}
          </button>
          <button
            type="button"
            onClick={onDesfazer}
            disabled={carregando}
            className="min-h-12 w-full rounded-2xl border border-rose-200 px-4 text-left text-sm font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <span className="block">{receita ? 'Desfazer recebimento' : 'Desfazer pagamento'}</span>
            <span className="mt-0.5 block text-xs font-medium opacity-80">Volta a ficar {receita ? 'a receber' : 'pendente'}.</span>
          </button>
          <button
            type="button"
            onClick={onFechar}
            disabled={carregando}
            className="min-h-12 w-full rounded-2xl px-4 text-sm font-bold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
        </div>
      </form>
    </div>
  )
}
