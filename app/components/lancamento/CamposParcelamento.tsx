/* Compra parcelada: quantidade de parcelas (com atalhos) e prévia dos valores. */
import type { RefObject } from 'react'
import { bordaCampo, classeCampo, type Campo, type Erros } from './campos'

const ATALHOS_PARCELAS = [2, 3, 6, 10, 12]

export default function CamposParcelamento({
  parcelado, alterarParcelas, parcelasRef, parcelasTexto, setParcelasTexto, limparErro, erros, quantidadeParcelas, previa, credito,
}: {
  parcelado: boolean
  alterarParcelas: (delta: number) => void
  parcelasRef: RefObject<HTMLInputElement | null>
  parcelasTexto: string
  setParcelasTexto: (texto: string) => void
  limparErro: (campo: Campo) => void
  erros: Erros
  quantidadeParcelas: number
  previa: { linhas: string[]; periodo: string | null } | null
  credito: boolean
}) {
  return (
    <>
      {/* Parcelamento (nova despesa) */}
      {parcelado && (
        <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
          {parcelado && (
            <div className="space-y-3">
              <div>
                <label htmlFor="campo-parcelas" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                  Quantidade de parcelas
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => alterarParcelas(-1)}
                    aria-label="Diminuir parcelas"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 text-xl font-bold text-slate-600 transition hover:bg-slate-100 active:scale-95 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    −
                  </button>
                  <input
                    ref={parcelasRef}
                    id="campo-parcelas"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={parcelasTexto}
                    onChange={(e) => {
                      setParcelasTexto(e.target.value.replace(/\D/g, '').slice(0, 3))
                      limparErro('parcelas')
                    }}
                    aria-invalid={!!erros.parcelas}
                    aria-describedby={erros.parcelas ? 'erro-parcelas' : 'previa-parcelas'}
                    className={`${classeCampo} ${bordaCampo(erros.parcelas)} text-center text-lg font-bold tabular-nums`}
                  />
                  <button
                    type="button"
                    onClick={() => alterarParcelas(1)}
                    aria-label="Aumentar parcelas"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 text-xl font-bold text-slate-600 transition hover:bg-slate-100 active:scale-95 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    +
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ATALHOS_PARCELAS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        setParcelasTexto(String(n))
                        limparErro('parcelas')
                      }}
                      aria-pressed={quantidadeParcelas === n}
                      className={`h-8 rounded-lg px-3 text-xs font-bold transition ${
                        quantidadeParcelas === n
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {n}x
                    </button>
                  ))}
                </div>
                {erros.parcelas && (
                  <p id="erro-parcelas" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erros.parcelas}</p>
                )}
              </div>

              <div id="previa-parcelas" aria-live="polite" className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                {previa ? (
                  <>
                    <p className="font-bold text-slate-800 dark:text-slate-100">{previa.linhas.join(' + ')}</p>
                    {previa.periodo && !credito && <p className="mt-0.5">{previa.periodo}</p>}
                  </>
                ) : (
                  <p>Informe o valor total para ver as parcelas.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
