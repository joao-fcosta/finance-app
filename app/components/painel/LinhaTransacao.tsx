/* Linha de lançamento do mês (com modo de seleção em lote). */
import { COR_ORIGEM, NomeDaCategoria } from './estilos';
import BadgeSituacao from '@/app/components/BadgeSituacao';
import Icon from '@/app/components/Icon';
import { formatarDataPagamento } from '@/app/components/useOperacoesTransacao';
import { formatarDataCurta } from '@/app/lib/datas';
import { formatarCentavos, reaisParaCentavos } from '@/app/lib/money';
import { situacaoParcela } from '@/app/lib/parcelamentos';
import type { Transacao } from '@/app/lib/types';

export function valorCentavos(transacao: Transacao) {
  return reaisParaCentavos(Number(transacao.valor_real ?? transacao.valor_estimado));
}

export interface SelecaoLinha {
  /** Modo de seleção ligado na lista. */
  ativa: boolean;
  /** Esta linha pode ser marcada em lote (pendente, fora do cartão). */
  selecionavel: boolean;
  marcada: boolean;
  onAlternar: () => void;
}

export function LinhaTransacao({ transacao, ultima, mesHoje, pagando, onEditar, onExcluir, onPagamento, selecao, nomeDaCategoria }: {
  transacao: Transacao;
  nomeDaCategoria: NomeDaCategoria;
  ultima: boolean;
  mesHoje: string;
  pagando: boolean;
  onEditar: () => void;
  onExcluir: () => void;
  onPagamento: () => void;
  selecao?: SelecaoLinha;
}) {
  const receita = transacao.tipo === 'receita';
  // Compra no cartão (só aparece na busca): é paga pela fatura.
  const noCartao = !!transacao.fatura_id;
  const ehParcela = !!transacao.parcelamento_id;
  const ehRecorrente = !!transacao.recorrencia_id;
  const paga = transacao.status_pagamento === 'pago';
  // Receita sem status (anterior ao controle de recebimento) conta como recebida.
  const quitada = paga || (receita && transacao.status_pagamento === null);
  const aReceber = receita && !quitada;
  // Parcelas e recorrentes mostram sempre a situação; avulsas, só quando pagas.
  const situacao = !receita && !noCartao && (ehParcela || ehRecorrente || paga) ? situacaoParcela(transacao, mesHoje) : null;
  const valorDiferente = transacao.valor_real !== null && Number(transacao.valor_real) !== Number(transacao.valor_estimado);
  const rotuloQuitada = receita ? 'recebida' : 'paga';

  const detalhes = [
    receita ? null : nomeDaCategoria(transacao.categoria_id) || 'Despesa',
    noCartao ? 'No cartão' : null,
    ehRecorrente ? 'Recorrente' : ehParcela ? 'Parcela' : null,
    transacao.data_vencimento ? `vence ${formatarDataCurta(transacao.data_vencimento)}` : null,
    valorDiferente ? `previsto ${formatarCentavos(reaisParaCentavos(Number(transacao.valor_estimado)))}` : null,
    paga && transacao.pago_em ? `${rotuloQuitada} em ${formatarDataPagamento(transacao.pago_em)}` : null,
  ].filter(Boolean).join(' · ');

  const borda = !ultima ? 'border-b border-slate-100 dark:border-slate-800' : '';
  const conteudo = (
    <>
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${receita ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400' : COR_ORIGEM[noCartao ? 'fatura' : ehRecorrente ? 'recorrente' : ehParcela ? 'parcela' : 'avulsa']}`}>
        <Icon name={noCartao ? 'credit-card' : ehParcela ? 'layers' : ehRecorrente ? 'repeat' : receita ? 'arrow-down-left' : 'arrow-up-right'} size={18} />
      </div>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-semibold ${paga && !receita ? 'line-through decoration-slate-400' : ''}`}>{transacao.nome}</p>
        <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          {situacao && <BadgeSituacao situacao={situacao} />}
          {aReceber && (
            <span className="inline-flex shrink-0 items-center rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/50 dark:text-amber-400">
              A receber
            </span>
          )}
          <span className="truncate">{detalhes}</span>
        </p>
      </div>
    </>
  );
  const valor = (
    <p className={`text-sm font-bold tabular-nums ${receita ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
      {receita ? '+' : '−'}{formatarCentavos(valorCentavos(transacao))}
    </p>
  );

  // Modo de seleção: a linha inteira vira a caixa de marcar.
  if (selecao?.ativa) {
    if (!selecao.selecionavel) {
      return (
        <div className={`flex items-center gap-3 px-4 py-3.5 opacity-45 ${borda}`} aria-disabled="true">
          {conteudo}
          <div className="flex shrink-0 flex-col items-end gap-1.5">{valor}</div>
        </div>
      );
    }
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={selecao.marcada}
        onClick={selecao.onAlternar}
        className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${borda} ${selecao.marcada ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}
      >
        {conteudo}
        <div className="flex shrink-0 items-center gap-3">
          {valor}
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-lg border-2 transition ${selecao.marcada ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}
            aria-hidden="true"
          >
            {selecao.marcada && <Icon name="check" size={14} />}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className={`flex items-center gap-3 px-4 py-3.5 ${borda} ${paga && !receita ? 'opacity-70' : ''}`}>
      {conteudo}
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {valor}
        <div className="flex items-center gap-0.5">
          {!noCartao && (
          <button
            type="button"
            onClick={onPagamento}
            disabled={pagando}
            aria-pressed={quitada}
            aria-label={quitada ? `${transacao.nome}: ${rotuloQuitada}. Ajustar valor ou desfazer` : `Marcar ${transacao.nome} como ${rotuloQuitada}`}
            title={quitada ? 'Ajustar valor ou desfazer' : `Marcar como ${rotuloQuitada}`}
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition disabled:opacity-50 ${quitada ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-400' : 'text-slate-400 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-slate-800 dark:hover:text-emerald-400'}`}
          >
            <Icon name="check" size={16} />
          </button>
          )}
          <button type="button" onClick={onEditar} aria-label={`Editar ${transacao.nome}`} title="Editar" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-slate-800 dark:hover:text-sky-400">
            <Icon name="pencil" size={15} />
          </button>
          <button type="button" onClick={onExcluir} aria-label={`Excluir ${transacao.nome}`} title="Excluir" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400">
            <Icon name="trash" size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
