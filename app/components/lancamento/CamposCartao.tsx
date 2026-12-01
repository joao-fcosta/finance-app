/* Compra no crédito: escolha do cartão, data da compra e prévia da fatura. */
import Icon from '@/app/components/Icon'
import { formatarData, formatarDataCurta } from '@/app/lib/datas'
import { formatarMesCurto } from '@/app/lib/meses'
import type { Cartao } from '@/app/lib/types'
import { bordaCampo, classeCampo, type Campo, type Erros, type PreviaFatura } from './campos'

export default function CamposCartao({
  credito, cartoesAtivos, cartaoId, setCartaoId, limparErro, erros, recorrente, dataCompra, setDataCompra, previaFatura, cartaoSelecionado,
}: {
  credito: boolean
  cartoesAtivos: Cartao[]
  cartaoId: string
  setCartaoId: (id: string) => void
  limparErro: (campo: Campo) => void
  erros: Erros
  recorrente: boolean
  dataCompra: string
  setDataCompra: (data: string) => void
  previaFatura: PreviaFatura | null
  cartaoSelecionado: Cartao | null
}) {
  return (
    <>
      {/* Cartão (crédito) */}
      {credito && (
        <div className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50/40 p-4 dark:border-sky-900/60 dark:bg-sky-950/20">
          {cartoesAtivos.length === 0 ? (
            <p className="text-sm text-slate-700 dark:text-slate-200">
              Nenhum cartão ativo.{' '}
              <a href="/cartoes" className="font-bold text-sky-700 underline dark:text-sky-400">Cadastre um cartão</a>{' '}
              para lançar compras no crédito.
            </p>
          ) : (
            <fieldset>
              <legend className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">Cartão</legend>
              <div className="flex flex-wrap gap-2">
                {cartoesAtivos.map((c) => (
                  <label
                    key={c.id}
                    className={`flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-sm font-bold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500 ${
                      cartaoId === c.id
                        ? 'border-sky-500 bg-white text-sky-800 shadow-sm dark:bg-slate-950 dark:text-sky-300'
                        : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="cartao"
                      checked={cartaoId === c.id}
                      onChange={() => {
                        setCartaoId(c.id)
                        limparErro('cartao')
                      }}
                      className="sr-only"
                    />
                    <Icon name="credit-card" size={15} />
                    {c.nome}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {erros.cartao && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{erros.cartao}</p>}

          {!recorrente && (
            <div>
              <label htmlFor="campo-data-compra" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Data da compra
              </label>
              <input
                id="campo-data-compra"
                type="date"
                value={dataCompra}
                onChange={(e) => {
                  setDataCompra(e.target.value)
                  limparErro('dataCompra')
                }}
                aria-invalid={!!erros.dataCompra}
                className={`${classeCampo} ${bordaCampo(erros.dataCompra)}`}
              />
              {erros.dataCompra && <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erros.dataCompra}</p>}
            </div>
          )}

          {previaFatura && (
            <p aria-live="polite" className="rounded-xl bg-white px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">
              {previaFatura.quantidade > 1 ? (
                <>
                  Parcelas nas faturas de <strong className="capitalize">{formatarMesCurto(previaFatura.primeira.mes_referencia)}</strong> a{' '}
                  <strong className="capitalize">{formatarMesCurto(previaFatura.ultima.mes_referencia)}</strong>.
                </>
              ) : (
                <>
                  Entra na fatura de <strong className="capitalize">{formatarMesCurto(previaFatura.primeira.mes_referencia)}</strong>{' '}
                  (fecha {formatarDataCurta(previaFatura.primeira.data_fechamento)}, vence {formatarData(previaFatura.primeira.data_vencimento)}).
                </>
              )}
            </p>
          )}
          {credito && recorrente && cartaoSelecionado && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Cada cobrança entra na fatura correspondente à sua data.
            </p>
          )}
        </div>
      )}
    </>
  )
}
