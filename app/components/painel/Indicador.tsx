/* Card de indicador do painel (ex.: Receitas, A pagar). */
import Icon, { type IconName } from '@/app/components/Icon';

export function Indicador({ rotulo, valor, detalhe, icone, cor, onClick }: { rotulo: string; valor: string; detalhe?: string; icone: IconName; cor: string; onClick?: () => void }) {
  const Elemento = onClick ? 'button' : 'div';
  return (
    <Elemento
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-sm dark:border-slate-800 dark:bg-slate-900 ${onClick ? 'transition hover:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-[0.99] dark:hover:border-emerald-800' : ''}`}
    >
      <div className="mb-2.5 flex items-center gap-2">
        <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${cor}`}>
          <Icon name={icone} size={17} />
        </span>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{rotulo}</span>
      </div>
      <p className="break-words text-lg font-bold tracking-tight tabular-nums">{valor}</p>
      {detalhe && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{detalhe}</p>}
    </Elemento>
  );
}
