/* Linha de "Próximos vencimentos". */
import Link from 'next/link';
import { COR_ORIGEM, ICONE_ORIGEM } from './estilos';
import Icon from '@/app/components/Icon';
import { descreverPrazo, formatarDataCurta } from '@/app/lib/datas';
import { formatarMesCurto } from '@/app/lib/meses';
import { formatarCentavos } from '@/app/lib/money';
import type { Compromisso } from '@/app/lib/painel';

export function LinhaCompromisso({ compromisso, hoje, pagando, onPagar }: { compromisso: Compromisso; hoje: string; pagando: boolean; onPagar: () => void }) {
  const c = compromisso;
  const prazo = c.data ? descreverPrazo(c.data, hoje) : null;
  const conteudo = (
    <>
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${COR_ORIGEM[c.origem]}`}>
        <Icon name={ICONE_ORIGEM[c.origem]} size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{c.nome}</span>
        <span className={`block text-xs ${c.vencida ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
          {c.vencida
            ? `Vencida${prazo ? ` ${prazo}` : ''}`
            : c.data
              ? `Vence ${prazo} · ${formatarDataCurta(c.data)}`
              : `Em ${formatarMesCurto(c.mes_referencia)}`}
        </span>
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums">{formatarCentavos(c.valorCentavos)}</span>
    </>
  );

  if (c.tipo === 'fatura') {
    return (
      <li>
        <Link href={`/cartoes?id=${c.cartao_id}&fatura=${c.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
          {conteudo}
          <Icon name="chevron-right" size={16} />
        </Link>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      {conteudo}
      <button
        type="button"
        onClick={onPagar}
        disabled={pagando}
        aria-label={`Marcar ${c.nome} como paga`}
        title="Marcar como paga"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-emerald-400"
      >
        <Icon name="check" size={16} />
      </button>
    </li>
  );
}
