/* Resultado da busca em todos os meses. */
import { COR_ORIGEM, ICONE_ORIGEM, NomeDaCategoria } from './estilos';
import type { LancamentoBusca } from '@/app/actions';
import Icon from '@/app/components/Icon';
import { formatarDataCurta } from '@/app/lib/datas';
import { formatarCentavos, reaisParaCentavos } from '@/app/lib/money';
import type { OrigemCompromisso } from '@/app/lib/painel';

export function situacaoBusca(r: LancamentoBusca, mesHoje: string): string {
  if (r.tipo === 'receita') return r.status_pagamento === 'pendente' ? 'A receber' : 'Recebida';
  if (r.fatura_id) return 'No cartão';
  if (r.status_pagamento === 'pago') return 'Paga';
  if (r.status_pagamento === null) return 'Sem status';
  return r.mes_referencia < mesHoje ? 'Vencida' : 'Pendente';
}

export function LinhaBusca({ r, mesHoje, ultima, onAbrir, nomeDaCategoria }: { r: LancamentoBusca; mesHoje: string; ultima: boolean; onAbrir: () => void; nomeDaCategoria: NomeDaCategoria }) {
  const receita = r.tipo === 'receita';
  const origem: OrigemCompromisso = r.fatura_id ? 'fatura' : r.recorrencia_id ? 'recorrente' : r.parcelamento_id ? 'parcela' : 'avulsa';
  const detalhes = [
    receita ? 'Receita' : nomeDaCategoria(r.categoria_id) || 'Despesa',
    situacaoBusca(r, mesHoje),
    r.data_vencimento ? `vence ${formatarDataCurta(r.data_vencimento)}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <li>
      <button
        type="button"
        onClick={onAbrir}
        className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 dark:hover:bg-slate-800/50 ${!ultima ? 'border-b border-slate-100 dark:border-slate-800' : ''}`}
      >
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${receita ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400' : COR_ORIGEM[origem]}`}>
          <Icon name={receita ? 'arrow-down-left' : ICONE_ORIGEM[origem]} size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{r.nome}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{detalhes}</span>
        </span>
        <span className={`shrink-0 text-sm font-bold tabular-nums ${receita ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
          {receita ? '+' : '−'}{formatarCentavos(reaisParaCentavos(Number(r.valor_real ?? r.valor_estimado)))}
        </span>
        <Icon name="chevron-right" size={16} />
      </button>
    </li>
  );
}
