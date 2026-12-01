/* Cores e ícones por origem do compromisso, compartilhados pelo painel. */
import type { IconName } from '@/app/components/Icon';
import type { OrigemCompromisso } from '@/app/lib/painel';

export const ICONE_ORIGEM: Record<OrigemCompromisso, IconName> = {
  recorrente: 'repeat',
  parcela: 'layers',
  avulsa: 'receipt',
  fatura: 'credit-card',
};

export const COR_ORIGEM: Record<OrigemCompromisso, string> = {
  recorrente: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
  parcela: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400',
  avulsa: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
  fatura: 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-400',
};
export type NomeDaCategoria = (id: number | null) => string | null;
