/* Nova recorrência: frequência, intervalo, primeira data, data final e prévia. */
import { dataValida, formatarDataCurta } from '@/app/lib/datas'
import { FREQUENCIAS, type Frequencia } from '@/app/lib/recorrencias'
import type { TipoTransacao } from '@/app/lib/types'
import { bordaCampo, classeCampo, type Campo, type Erros } from './campos'

const UNIDADE_INTERVALO: Record<Frequencia, [string, string]> = {
  semanal: ['semana', 'semanas'],
  mensal: ['mês', 'meses'],
  anual: ['ano', 'anos'],
}

export default function CamposRecorrencia({
  recorrente, frequencia, setFrequencia, intervaloTexto, setIntervaloTexto, intervalo, limparErro, erros, tipo, dataInicio, setDataInicio, temFim, setTemFim, dataFim, setDataFim, previaRecorrencia,
}: {
  recorrente: boolean
  frequencia: Frequencia
  setFrequencia: (frequencia: Frequencia) => void
  intervaloTexto: string
  setIntervaloTexto: (texto: string) => void
  intervalo: number
  limparErro: (campo: Campo) => void
  erros: Erros
  tipo: TipoTransacao
  dataInicio: string
  setDataInicio: (data: string) => void
  temFim: boolean
  setTemFim: (temFim: boolean) => void
  dataFim: string
  setDataFim: (data: string) => void
  previaRecorrencia: { descricao: string; proximas: string[] } | null
}) {
  return (
    <>
      {/* Recorrência */}
      {recorrente && (
        <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
          <fieldset>
            <legend className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">Frequência</legend>
            <div className="grid grid-cols-3 gap-2">
              {FREQUENCIAS.map((f) => (
                <label
                  key={f.valor}
                  className={`flex min-h-10 cursor-pointer items-center justify-center rounded-xl border text-sm font-bold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500 ${
                    frequencia === f.valor
                      ? 'border-violet-500 bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <input type="radio" name="frequencia" value={f.valor} checked={frequencia === f.valor} onChange={() => setFrequencia(f.valor)} className="sr-only" />
                  {f.rotulo}
                </label>
              ))}
            </div>
            <div className="mt-2 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <label htmlFor="campo-intervalo">Repetir a cada</label>
              <input
                id="campo-intervalo"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={intervaloTexto}
                onChange={(e) => {
                  setIntervaloTexto(e.target.value.replace(/\D/g, '').slice(0, 2))
                  limparErro('intervalo')
                }}
                aria-invalid={!!erros.intervalo}
                className={`${classeCampo} ${bordaCampo(erros.intervalo)} w-16 px-2 py-2 text-center font-bold`}
              />
              <span>{UNIDADE_INTERVALO[frequencia][intervalo === 1 ? 0 : 1]}</span>
            </div>
            {erros.intervalo && <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erros.intervalo}</p>}
          </fieldset>

          <div>
            <label htmlFor="campo-data-inicio" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
              {tipo === 'receita' ? 'Primeiro recebimento' : 'Primeiro vencimento'}
            </label>
            <input
              id="campo-data-inicio"
              type="date"
              value={dataInicio}
              onChange={(e) => {
                setDataInicio(e.target.value)
                limparErro('dataInicio')
              }}
              aria-invalid={!!erros.dataInicio}
              className={`${classeCampo} ${bordaCampo(erros.dataInicio)}`}
            />
            {erros.dataInicio && <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erros.dataInicio}</p>}
          </div>

          <div>
            <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={temFim}
                onChange={(e) => {
                  setTemFim(e.target.checked)
                  limparErro('dataFim')
                }}
                className="h-5 w-5 accent-emerald-600"
              />
              Tem data para terminar
            </label>
            {temFim && (
              <input
                id="campo-data-fim"
                type="date"
                value={dataFim}
                min={dataValida(dataInicio) ? dataInicio : undefined}
                onChange={(e) => {
                  setDataFim(e.target.value)
                  limparErro('dataFim')
                }}
                aria-label="Data final"
                aria-invalid={!!erros.dataFim}
                className={`${classeCampo} ${bordaCampo(erros.dataFim)} mt-2`}
              />
            )}
            {erros.dataFim && <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">{erros.dataFim}</p>}
            {!temFim && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Sem data final: repete até você pausar ou encerrar.</p>}
          </div>

          <div aria-live="polite" className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-950 dark:text-slate-300">
            {previaRecorrencia ? (
              <>
                <p className="font-bold text-slate-800 dark:text-slate-100">{previaRecorrencia.descricao}</p>
                <p className="mt-0.5">
                  Próximas: {previaRecorrencia.proximas.map(formatarDataCurta).join(', ')}
                </p>
              </>
            ) : (
              <p>Escolha a frequência e a primeira data.</p>
            )}
          </div>
        </div>
      )}
    </>
  )
}
