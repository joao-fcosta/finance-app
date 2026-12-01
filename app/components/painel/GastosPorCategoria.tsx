/* Gráfico de barras "Gastos por categoria" do painel. */
import { NomeDaCategoria } from './estilos';
import { formatarCentavos } from '@/app/lib/money';

/** Cores das barras de "Gastos por categoria" (na ordem do maior gasto). */
export const CORES_BARRAS = ['bg-emerald-500', 'bg-sky-500', 'bg-violet-500', 'bg-amber-500', 'bg-rose-500', 'bg-teal-500'];
/** Quantas categorias aparecem antes de agrupar o resto em "Outras". */
export const MAX_CATEGORIAS_GRAFICO = 6;

export interface FatiaCategoria {
  id: number | null;
  nome: string;
  centavos: number;
}

/** Maiores categorias do mês; o resto vira "Outras". Sem categoria = id null. */
export function fatiasPorCategoria(porCategoria: Record<number, number>, nomeDaCategoria: NomeDaCategoria): FatiaCategoria[] {
  const fatias = Object.entries(porCategoria)
    .map(([chave, centavos]) => {
      const id = Number(chave) || null;
      return { id, nome: id === null ? 'Sem categoria' : nomeDaCategoria(id) ?? 'Categoria removida', centavos };
    })
    .filter((f) => f.centavos > 0)
    .sort((a, b) => b.centavos - a.centavos);

  if (fatias.length <= MAX_CATEGORIAS_GRAFICO) return fatias;
  const principais = fatias.slice(0, MAX_CATEGORIAS_GRAFICO - 1);
  const resto = fatias.slice(MAX_CATEGORIAS_GRAFICO - 1).reduce((total, f) => total + f.centavos, 0);
  return [...principais, { id: null, nome: 'Outras', centavos: resto }];
}

export function BarraCategoria({ fatia, totalCentavos, cor, onClick }: { fatia: FatiaCategoria; totalCentavos: number; cor: string; onClick?: () => void }) {
  const percentual = totalCentavos > 0 ? (fatia.centavos / totalCentavos) * 100 : 0;
  const conteudo = (
    <>
      <div className="mb-1.5 flex items-end justify-between gap-3">
        <span className="truncate text-sm font-semibold">{fatia.nome}</span>
        <span className="shrink-0 text-right">
          <span className="text-sm font-bold tabular-nums">{formatarCentavos(fatia.centavos)}</span>
          <span className="ml-1.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">{percentual.toFixed(0)}%</span>
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
        <div className={`h-full rounded-full ${cor} transition-all`} style={{ width: `${Math.min(percentual, 100)}%` }} />
      </div>
    </>
  );
  const rotulo = `${fatia.nome}: ${formatarCentavos(fatia.centavos)}, ${percentual.toFixed(0)}% das despesas`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`${rotulo}. Ver lançamentos`} className="block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
      {conteudo}
    </button>
  ) : (
    <div aria-label={rotulo}>{conteudo}</div>
  );
}
