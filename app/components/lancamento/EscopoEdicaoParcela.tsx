/* Edição de parcela: aplicar só nesta ou nesta e nas próximas. */
import type { EscopoEdicao } from '@/app/lib/types'
import type { TransacaoEditavel } from '../TransactionModal'

export default function EscopoEdicaoParcela({
  ehParcela, escopo, setEscopo, parcelaPaga, mes, edicao,
}: {
  ehParcela: boolean
  escopo: EscopoEdicao
  setEscopo: (escopo: EscopoEdicao) => void
  parcelaPaga: boolean
  mes: string
  edicao: Pick<TransacaoEditavel, 'mes_referencia'> | null
}) {
  return (
    <>
      {/* Escopo da edição (parcelas) */}
      {ehParcela && (
        <fieldset className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
          <legend className="px-1 text-sm font-semibold text-slate-700 dark:text-slate-200">Aplicar alterações em</legend>
          <div className="mt-1 space-y-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl p-2 hover:bg-slate-50 dark:hover:bg-slate-800/60">
              <input
                type="radio"
                name="escopo"
                checked={escopo === 'unica'}
                onChange={() => setEscopo('unica')}
                className="mt-0.5 h-5 w-5 accent-emerald-600"
              />
              <span>
                <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">Somente esta parcela</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">As demais parcelas não mudam.</span>
              </span>
            </label>
            <label className={`flex items-start gap-3 rounded-xl p-2 ${parcelaPaga ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}>
              <input
                type="radio"
                name="escopo"
                checked={escopo === 'futuras'}
                onChange={() => setEscopo('futuras')}
                disabled={parcelaPaga}
                className="mt-0.5 h-5 w-5 accent-emerald-600"
              />
              <span>
                <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">Esta e as próximas</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Parcelas já pagas são preservadas.
                  {escopo === 'futuras' && mes !== edicao?.mes_referencia
                    ? ' Ao mudar o mês, as próximas são deslocadas na mesma proporção.'
                    : ''}
                </span>
              </span>
            </label>
          </div>
        </fieldset>
      )}
    </>
  )
}
