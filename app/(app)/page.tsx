'use client';

import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  buscarEmTodosOsMeses,
  buscarPainel,
  desfazerPagosEmLote,
  marcarPagosEmLote,
  type LancamentoBusca,
  type Painel,
  type ResultadoBusca,
} from '@/app/actions';
import { useApp } from '@/app/components/AppShell';
import BadgeSituacao from '@/app/components/BadgeSituacao';
import Icon, { type IconName } from '@/app/components/Icon';
import MenuPerfil from '@/app/components/MenuPerfil';
import PrimeirosPassos from '@/app/components/PrimeirosPassos';
import { formatarDataPagamento, useOperacoesTransacao } from '@/app/components/useOperacoesTransacao';
import { ROTULO_STATUS_FATURA } from '@/app/lib/cartoes';
import { compararDatas, descreverPrazo, formatarDataCurta } from '@/app/lib/datas';
import { adicionarMeses, formatarMes, formatarMesCurto, mesCorrente, normalizarMes } from '@/app/lib/meses';
import { centavosParaReais, formatarCentavos, reaisParaCentavos } from '@/app/lib/money';
import type { Compromisso, OrigemCompromisso } from '@/app/lib/painel';
import {
  FILTRO_VAZIO,
  type CategoriaFiltro,
  type FiltroLancamentos,
  type SituacaoFiltro,
  faturaCorresponde,
  filtroAtivo,
  lancamentoCorresponde,
  normalizarBusca,
  selecionavelEmLote,
} from '@/app/lib/filtros';
import { situacaoParcela } from '@/app/lib/parcelamentos';
import { nomeCategoria, type TipoTransacao, type Transacao } from '@/app/lib/types';

const ICONE_ORIGEM: Record<OrigemCompromisso, IconName> = {
  recorrente: 'repeat',
  parcela: 'layers',
  avulsa: 'receipt',
  fatura: 'credit-card',
};

const COR_ORIGEM: Record<OrigemCompromisso, string> = {
  recorrente: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
  parcela: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400',
  avulsa: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
  fatura: 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-400',
};

/** Cores das barras de "Gastos por categoria" (na ordem do maior gasto). */
const CORES_BARRAS = ['bg-emerald-500', 'bg-sky-500', 'bg-violet-500', 'bg-amber-500', 'bg-rose-500', 'bg-teal-500'];
/** Quantas categorias aparecem antes de agrupar o resto em "Outras". */
const MAX_CATEGORIAS_GRAFICO = 6;
type NomeDaCategoria = (id: number | null) => string | null;

type Aba = 'resumo' | 'lancamentos';
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: 'resumo', rotulo: 'Resumo' },
  { id: 'lancamentos', rotulo: 'Lançamentos' },
];
/** Última aba usada (lembrada neste aparelho). */
const CHAVE_ABA = 'painel:aba';
const ouvintesAba = new Set<() => void>();

function assinarAba(aoMudar: () => void) {
  ouvintesAba.add(aoMudar);
  window.addEventListener('storage', aoMudar);
  return () => {
    ouvintesAba.delete(aoMudar);
    window.removeEventListener('storage', aoMudar);
  };
}

const lerAba = (): Aba => (window.localStorage.getItem(CHAVE_ABA) === 'lancamentos' ? 'lancamentos' : 'resumo');
const abaNoServidor = (): Aba => 'resumo';

/** Extrai o total de parcelas do sufixo "(3/12)" do nome (apenas exibição). */
function totalDoNome(nome: string): number | undefined {
  const correspondencia = nome.match(/\((\d+)\/(\d+)\)\s*$/);
  return correspondencia ? Number(correspondencia[2]) : undefined;
}

function valorCentavos(transacao: Transacao) {
  return reaisParaCentavos(Number(transacao.valor_real ?? transacao.valor_estimado));
}

function Indicador({ rotulo, valor, detalhe, icone, cor, onClick }: { rotulo: string; valor: string; detalhe?: string; icone: IconName; cor: string; onClick?: () => void }) {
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

interface FatiaCategoria {
  id: number | null;
  nome: string;
  centavos: number;
}

/** Maiores categorias do mês; o resto vira "Outras". Sem categoria = id null. */
function fatiasPorCategoria(porCategoria: Record<number, number>, nomeDaCategoria: NomeDaCategoria): FatiaCategoria[] {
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

function BarraCategoria({ fatia, totalCentavos, cor, onClick }: { fatia: FatiaCategoria; totalCentavos: number; cor: string; onClick?: () => void }) {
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

function Chip({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
        ativo
          ? 'border-emerald-600 bg-emerald-600 text-white'
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
      }`}
    >
      {children}
    </button>
  );
}

const SITUACOES: { id: Exclude<SituacaoFiltro, 'todas'>; rotulo: string }[] = [
  { id: 'pendentes', rotulo: 'Pendentes' },
  { id: 'quitadas', rotulo: 'Pagas e recebidas' },
];

function situacaoBusca(r: LancamentoBusca, mesHoje: string): string {
  if (r.tipo === 'receita') return r.status_pagamento === 'pendente' ? 'A receber' : 'Recebida';
  if (r.fatura_id) return 'No cartão';
  if (r.status_pagamento === 'pago') return 'Paga';
  if (r.status_pagamento === null) return 'Sem status';
  return r.mes_referencia < mesHoje ? 'Vencida' : 'Pendente';
}

function LinhaBusca({ r, mesHoje, ultima, onAbrir, nomeDaCategoria }: { r: LancamentoBusca; mesHoje: string; ultima: boolean; onAbrir: () => void; nomeDaCategoria: NomeDaCategoria }) {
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

interface SelecaoLinha {
  /** Modo de seleção ligado na lista. */
  ativa: boolean;
  /** Esta linha pode ser marcada em lote (pendente, fora do cartão). */
  selecionavel: boolean;
  marcada: boolean;
  onAlternar: () => void;
}

function LinhaTransacao({ transacao, ultima, mesHoje, pagando, onEditar, onExcluir, onPagamento, selecao, nomeDaCategoria }: {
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

function LinhaCompromisso({ compromisso, hoje, pagando, onPagar }: { compromisso: Compromisso; hoje: string; pagando: boolean; onPagar: () => void }) {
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

/** Pendentes primeiro (por vencimento), pagas por último. */
function ordenarDespesas(lista: Transacao[]) {
  const peso = (t: Transacao) => (t.status_pagamento === 'pago' ? 1 : 0);
  return [...lista].sort((a, b) => peso(a) - peso(b) || (a.data_vencimento ?? '9999').localeCompare(b.data_vencimento ?? '9999'));
}

export default function Dashboard() {
  const app = useApp();
  const { mostrar, versaoDados, notificarAlteracao, setMesSelecionado, categorias } = app;
  const nomeDaCategoria = useCallback((id: number | null) => nomeCategoria(categorias, id), [categorias]);
  const [mesAtual, setMesAtual] = useState(() => app.mesSelecionado);
  const [painel, setPainel] = useState<Painel | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroCarregamento, setErroCarregamento] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const aba = useSyncExternalStore(assinarAba, lerAba, abaNoServidor);
  const abasRef = useRef<Record<Aba, HTMLButtonElement | null>>({ resumo: null, lancamentos: null });
  // Filtros da aba Lançamentos (mantidos ao trocar de mês).
  const [filtro, setFiltro] = useState<FiltroLancamentos>(FILTRO_VAZIO);
  // Seleção para marcar várias de uma vez.
  const [selecionando, setSelecionando] = useState(false);
  const [selecionados, setSelecionados] = useState<ReadonlySet<string>>(() => new Set());
  const [marcandoLote, setMarcandoLote] = useState(false);
  // Busca em todos os meses (só com texto; os filtros valem sobre o resultado).
  const [escopoBusca, setEscopoBusca] = useState<'mes' | 'todos'>('mes');
  const [buscaGlobal, setBuscaGlobal] = useState<{ chave: string; resultado: ResultadoBusca | null; erro: string | null } | null>(null);
  const seletorMesRef = useRef<HTMLInputElement>(null);

  const recarregar = useCallback(() => setVersao((v) => v + 1), []);

  // O HTML estático sai com "Resumo"; no navegador vale a última aba usada.
  const escolherAba = (nova: Aba, focar = false) => {
    if (nova === 'resumo') {
      setSelecionando(false);
      setSelecionados(new Set());
    }
    window.localStorage.setItem(CHAVE_ABA, nova);
    ouvintesAba.forEach((avisar) => avisar());
    if (focar) abasRef.current[nova]?.focus();
  };
  const operacoes = useOperacoesTransacao({ onConcluido: notificarAlteracao, mostrarMensagem: mostrar });
  const mesHoje = mesCorrente();

  useEffect(() => {
    let cancelado = false;
    buscarPainel(mesAtual)
      .then((dados) => {
        if (cancelado) return;
        setPainel(dados);
        setErroCarregamento(null);
      })
      .catch((error) => {
        if (cancelado) return;
        console.error('Erro ao carregar o painel:', error);
        setErroCarregamento('Não foi possível carregar suas finanças.');
      })
      .finally(() => {
        if (!cancelado) setLoading(false);
      });
    return () => {
      cancelado = true;
    };
  }, [mesAtual, versao, versaoDados]);

  const textoBusca = normalizarBusca(filtro.texto);
  const buscaEmTodos = escopoBusca === 'todos' && textoBusca.length >= 2;
  const idsCategoriasDaBusca = categorias.filter((c) => normalizarBusca(c.nome).includes(textoBusca)).map((c) => c.id);
  const chaveCategoriasDaBusca = idsCategoriasDaBusca.join(',');

  useEffect(() => {
    if (!buscaEmTodos) return;
    let cancelado = false;
    const espera = window.setTimeout(() => {
      buscarEmTodosOsMeses(textoBusca, idsCategoriasDaBusca)
        .then((resultado) => !cancelado && setBuscaGlobal({ chave: textoBusca, resultado, erro: null }))
        .catch((error) => {
          console.error('Erro na busca:', error);
          if (!cancelado) setBuscaGlobal({ chave: textoBusca, resultado: null, erro: 'Não foi possível buscar agora.' });
        });
    }, 350);
    return () => {
      cancelado = true;
      window.clearTimeout(espera);
    };
    // idsCategoriasDaBusca acompanha chaveCategoriasDaBusca.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscaEmTodos, textoBusca, versaoDados, chaveCategoriasDaBusca]);

  const irParaMes = (mes: string) => {
    if (mes === mesAtual) return;
    setLoading(true);
    setMesAtual(mes);
    setMesSelecionado(mes);
  };

  const abrirEdicao = (tipo: TipoTransacao, transacao: Transacao) =>
    app.abrirLancamento({ tipo, transacao, totalParcelas: transacao.parcelamento_id ? totalDoNome(transacao.nome) : undefined });

  const doMes = painel?.mes === mesAtual ? painel : null;
  const transacoes = doMes?.transacoes ?? [];
  const resumo = doMes?.resumo ?? null;
  const comFiltro = filtroAtivo(filtro);
  // Compras no cartão ficam agrupadas na fatura; só aparecem soltas na busca.
  const listaReceitas = transacoes.filter((t) => t.tipo === 'receita' && lancamentoCorresponde(t, filtro, mesHoje, nomeDaCategoria));
  const listaDespesas = ordenarDespesas(transacoes.filter((t) => t.tipo === 'despesa' && lancamentoCorresponde(t, filtro, mesHoje, nomeDaCategoria)));
  const faturasVisiveis = (doMes?.faturasDoMes ?? []).filter((f) => faturaCorresponde(f, filtro));
  const totalResultados = listaDespesas.length + listaReceitas.length + faturasVisiveis.length;
  const comprasNoCartao = transacoes.filter((t) => t.fatura_id).length;
  const alterarFiltro = (parcial: Partial<FiltroLancamentos>) => setFiltro((atual) => ({ ...atual, ...parcial }));

  const buscaAtual = buscaEmTodos && buscaGlobal?.chave === textoBusca ? buscaGlobal : null;
  const resultadosGlobais = (buscaAtual?.resultado?.resultados ?? []).filter((r) => lancamentoCorresponde(r, filtro, mesHoje, nomeDaCategoria));
  const gruposGlobais: { mes: string; itens: LancamentoBusca[] }[] = [];
  for (const r of resultadosGlobais) {
    const ultimo = gruposGlobais[gruposGlobais.length - 1];
    if (ultimo?.mes === r.mes_referencia) ultimo.itens.push(r);
    else gruposGlobais.push({ mes: r.mes_referencia, itens: [r] });
  }

  const abrirResultado = (mes: string) => {
    setEscopoBusca('mes');
    irParaMes(mes);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };


  // Só contam os selecionados que continuam visíveis (mês e filtros atuais).
  const selecionaveis = [...listaDespesas, ...listaReceitas].filter(selecionavelEmLote);
  const marcados = selecionaveis.filter((t) => selecionados.has(t.id));
  const todasMarcadas = selecionaveis.length > 0 && marcados.length === selecionaveis.length;

  const alternarSelecao = (id: string) =>
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });

  const sairDaSelecao = () => {
    setSelecionando(false);
    setSelecionados(new Set());
  };

  const marcarSelecionados = async () => {
    if (marcados.length === 0 || marcandoLote) return;
    setMarcandoLote(true);
    try {
      const resultado = await marcarPagosEmLote(marcados.map((t) => t.id));
      if (!resultado.ok) {
        mostrar(resultado.erro, 'erro');
        return;
      }
      const alteracao = resultado.dados;
      mostrar(
        resultado.mensagem,
        'sucesso',
        alteracao
          ? {
              rotulo: 'Desfazer',
              onClick: () => {
                void desfazerPagosEmLote(alteracao)
                  .then((r) => mostrar(r.ok ? r.mensagem : r.erro, r.ok ? 'sucesso' : 'erro'))
                  .catch(() => mostrar('Não foi possível desfazer.', 'erro'))
                  .finally(notificarAlteracao);
              },
            }
          : undefined
      );
      sairDaSelecao();
      notificarAlteracao();
    } catch (error) {
      console.error(error);
      mostrar('Não foi possível atualizar os lançamentos.', 'erro');
    } finally {
      setMarcandoLote(false);
    }
  };
  const fatias = resumo ? fatiasPorCategoria(resumo.porCategoria, nomeDaCategoria) : [];
  const maiorFuturo = Math.max(1, ...(painel?.futuros ?? []).map((m) => m.totalCentavos));

  const mesAnterior = adicionarMeses(mesAtual, -1);
  const proximoMes = adicionarMeses(mesAtual, 1);
  const carregandoMes = loading || !resumo;
  const pendentesDoMes = resumo ? resumo.contasPendentes + resumo.receitasPendentes : 0;
  const statusBusca = selecionando
    ? 'Toque nos pendentes para selecionar'
    : buscaEmTodos
      ? !buscaAtual
        ? 'Buscando em todos os meses...'
        : buscaAtual.erro ?? `${resultadosGlobais.length} ${resultadosGlobais.length === 1 ? 'resultado' : 'resultados'} em todos os meses${buscaAtual.resultado?.mais ? ' (os mais recentes)' : ''}`
      : comFiltro
        ? carregandoMes ? 'Buscando...' : `${totalResultados} ${totalResultados === 1 ? 'resultado' : 'resultados'} em ${formatarMes(mesAtual)}`
        : '';

  const renderLista = (lista: Transacao[], tipo: TipoTransacao) => {
    if (carregandoMes) return <div className="px-5 py-6 text-center text-sm text-slate-500" role="status">Carregando...</div>;
    if (lista.length === 0 && comFiltro) {
      return <p className="px-5 py-6 text-center text-sm text-slate-500 dark:text-slate-400">Nenhuma {tipo} encontrada com esses filtros.</p>;
    }
    if (lista.length === 0) {
      return (
        <div className="px-5 py-7 text-center">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Nenhuma {tipo} neste mês</p>
          <button type="button" onClick={() => app.abrirLancamento({ tipo, mes: mesAtual })} className="mt-2 text-xs font-bold text-emerald-700 underline dark:text-emerald-400">
            {tipo === 'receita' ? 'Adicionar receita' : 'Adicionar despesa'}
          </button>
        </div>
      );
    }
    return lista.map((transacao, index) => (
      <LinhaTransacao
        nomeDaCategoria={nomeDaCategoria}
        key={transacao.id}
        transacao={transacao}
        ultima={index === lista.length - 1}
        mesHoje={mesHoje}
        pagando={operacoes.pagandoId === transacao.id}
        onEditar={() => abrirEdicao(transacao.tipo, transacao)}
        onExcluir={() => operacoes.solicitarExclusao(transacao, { totalParcelas: totalDoNome(transacao.nome) })}
        onPagamento={() => operacoes.alternarPagamento(transacao)}
        selecao={{
          ativa: selecionando,
          selecionavel: selecionavelEmLote(transacao),
          marcada: selecionados.has(transacao.id),
          onAlternar: () => alternarSelecao(transacao.id),
        }}
      />
    ));
  };

  return (
    <main>
      <div className={`mx-auto w-full max-w-lg px-4 pt-5 sm:px-5 md:max-w-3xl lg:max-w-6xl lg:px-8 lg:pt-8 ${selecionando ? 'pb-28' : 'pb-8'}`}>
        <header className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-sm">
              <Icon name="wallet" size={19} />
            </span>
            <h1 className="text-xl font-extrabold tracking-tight">Finance</h1>
          </div>
          <h1 className="hidden text-2xl font-extrabold tracking-tight lg:block">Início</h1>
          <MenuPerfil />
        </header>

        {/* Navegação mensal */}
        <nav aria-label="Navegação mensal" className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <button type="button" aria-label={`Mês anterior: ${formatarMes(mesAnterior)}`} onClick={() => irParaMes(mesAnterior)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 dark:text-slate-300 dark:hover:bg-slate-800">
            <Icon name="chevron-left" size={20} />
          </button>
          <div className="relative flex min-w-0 flex-1 flex-col items-center">
            <button
              type="button"
              onClick={() => {
                const campo = seletorMesRef.current;
                if (!campo) return;
                try {
                  campo.showPicker();
                } catch {
                  campo.focus();
                }
              }}
              aria-label={`Escolher mês. Mês selecionado: ${formatarMes(mesAtual)}`}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-bold capitalize transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-slate-800"
            >
              <span aria-live="polite">{formatarMes(mesAtual)}</span>
              <Icon name="calendar" size={14} />
            </button>
            {mesAtual !== mesHoje && (
              <button type="button" onClick={() => irParaMes(mesHoje)} className="text-[11px] font-bold text-emerald-700 hover:underline dark:text-emerald-400">
                Voltar para o mês atual
              </button>
            )}
            <input
              ref={seletorMesRef}
              type="month"
              value={mesAtual}
              onChange={(e) => {
                const m = normalizarMes(e.target.value);
                if (m) irParaMes(m);
              }}
              tabIndex={-1}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-0 w-full opacity-0"
            />
          </div>
          <button type="button" aria-label={`Próximo mês: ${formatarMes(proximoMes)}`} onClick={() => irParaMes(proximoMes)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 dark:text-slate-300 dark:hover:bg-slate-800">
            <Icon name="chevron-right" size={20} />
          </button>
        </nav>

        {erroCarregamento && (
          <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-center text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
            {erroCarregamento}{' '}
            <button type="button" onClick={() => { setLoading(true); recarregar(); }} className="font-bold underline">
              Tentar novamente
            </button>
          </div>
        )}

        {/* 1. Saldo disponível */}
        <section className="mb-3 overflow-hidden rounded-[28px] bg-gradient-to-br from-emerald-700 via-emerald-600 to-teal-500 p-5 text-white shadow-lg shadow-emerald-900/10" aria-busy={carregandoMes}>
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-50/90">
            <Icon name="wallet" size={16} />
            Disponível agora
          </p>
          <h2 className="mt-2 break-words text-3xl font-bold tracking-tight tabular-nums">
            {resumo ? formatarCentavos(resumo.disponivelCentavos) : '—'}
          </h2>
          <p className="mt-1 text-xs text-emerald-50/80">O que já entrou no mês menos o que já foi pago</p>
          <div className="mt-4 space-y-1 rounded-2xl bg-white/15 px-3 py-2 text-xs">
            {resumo && resumo.aReceberCentavos > 0 && (
              <div className="flex items-center justify-between">
                <span>A receber ({resumo.receitasPendentes})</span>
                <strong className="tabular-nums">{formatarCentavos(resumo.aReceberCentavos)}</strong>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span>Previsto para o fim do mês</span>
              <strong className="tabular-nums">{resumo ? formatarCentavos(resumo.saldoPrevistoCentavos) : '—'}</strong>
            </div>
          </div>
        </section>

        <PrimeirosPassos />

        {/* Abas */}
        <div className="sticky top-0 z-30 -mx-4 mb-4 bg-slate-50/95 px-4 py-2 backdrop-blur-xl dark:bg-slate-950/95 sm:-mx-5 sm:px-5 lg:hidden">
          <div role="tablist" aria-label="Seções do painel" className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {ABAS.map(({ id, rotulo }, indice) => {
              const ativa = aba === id;
              return (
                <button
                  key={id}
                  ref={(el) => { abasRef.current[id] = el; }}
                  type="button"
                  role="tab"
                  id={`aba-${id}`}
                  aria-selected={ativa}
                  aria-controls={`painel-${id}`}
                  tabIndex={ativa ? 0 : -1}
                  onClick={() => escolherAba(id)}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                    e.preventDefault();
                    escolherAba(ABAS[(indice + (e.key === 'ArrowRight' ? 1 : ABAS.length - 1)) % ABAS.length].id, true);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    ativa ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {rotulo}
                  {id === 'lancamentos' && pendentesDoMes > 0 && (
                    <span
                      className={`min-w-5 rounded-full px-1.5 text-[11px] tabular-nums ${ativa ? 'bg-white/25' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'}`}
                      aria-label={`${pendentesDoMes} ${pendentesDoMes === 1 ? 'pendente' : 'pendentes'}`}
                    >
                      {pendentesDoMes}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
        <div role="tabpanel" id="painel-resumo" aria-labelledby="aba-resumo" className={`${aba === 'resumo' ? '' : 'hidden'} lg:block`}>
          {/* 2-5. Indicadores */}
          <section className="mb-5 grid grid-cols-2 gap-3">
            <Indicador
              rotulo="Receitas"
              valor={resumo ? formatarCentavos(resumo.receitasCentavos) : '—'}
              detalhe={resumo && resumo.receitasCentavos > 0 ? (resumo.aReceberCentavos > 0 ? `${formatarCentavos(resumo.recebidoCentavos)} recebido` : 'tudo recebido') : undefined}
              icone="arrow-down-left"
              cor="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
            />
            <Indicador
              rotulo="Despesas"
              valor={resumo ? formatarCentavos(resumo.despesasCentavos) : '—'}
              detalhe={comprasNoCartao ? `inclui ${comprasNoCartao} no cartão` : undefined}
              icone="arrow-up-right"
              cor="bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400"
            />
            <Indicador
              rotulo="A pagar"
            onClick={() => escolherAba('lancamentos')}
              valor={resumo ? formatarCentavos(resumo.aPagarCentavos) : '—'}
              detalhe={resumo ? `${resumo.contasPendentes} ${resumo.contasPendentes === 1 ? 'conta pendente' : 'contas pendentes'}` : undefined}
              icone="clock"
              cor="bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
            />
            <Indicador
              rotulo="Faturas em aberto"
              valor={resumo ? formatarCentavos(resumo.faturasEmAbertoCentavos) : '—'}
              detalhe={doMes?.faturasDoMes.length ? 'vencem neste mês' : 'nenhuma neste mês'}
              icone="credit-card"
              cor="bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-400"
            />
          </section>

          {/* 6. Próximos vencimentos */}
          <section className="mb-5" aria-labelledby="titulo-proximos">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="titulo-proximos" className="text-base font-bold">Próximos vencimentos</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">próximos 30 dias</span>
            </div>
            <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              {!painel ? (
                <p className="px-5 py-6 text-center text-sm text-slate-500" role="status">Carregando...</p>
              ) : painel.proximos.length === 0 ? (
                <p className="px-5 py-6 text-center text-sm text-slate-500 dark:text-slate-400">Nada vencendo nos próximos 30 dias.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {painel.proximos.map((c) => (
                    <LinhaCompromisso
                      key={c.chave}
                      compromisso={c}
                      hoje={painel.hoje}
                      pagando={operacoes.pagandoId === c.id}
                      onPagar={() => operacoes.alternarPagamento({ id: c.id, nome: c.nome, parcelamento_id: null, numero_parcela: null, status_pagamento: 'pendente', pago_em: null, tipo: 'despesa', valor_estimado: centavosParaReais(c.valorCentavos), valor_real: null })}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* 7. Compromissos futuros */}
          {painel && painel.futuros.some((m) => m.totalCentavos > 0) && (
            <section className="mb-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900" aria-labelledby="titulo-futuros">
              <h2 id="titulo-futuros" className="font-bold">Compromissos futuros</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Contas pendentes, parcelas e faturas já previstas.</p>
              <ul className="mt-4 space-y-2.5">
                {painel.futuros.map((m) => (
                  <li key={m.mes}>
                    <button
                      type="button"
                      onClick={() => irParaMes(m.mes)}
                      className="grid w-full grid-cols-[4.5rem_1fr_auto] items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      aria-label={`${formatarMes(m.mes)}: ${formatarCentavos(m.totalCentavos)}. Ver o mês.`}
                    >
                      <span className="text-xs font-semibold capitalize text-slate-500 dark:text-slate-400">{formatarMesCurto(m.mes)}</span>
                      <span className="flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <span className="h-full bg-amber-400" style={{ width: `${(m.contasCentavos / maiorFuturo) * 100}%` }} />
                        <span className="h-full bg-sky-500" style={{ width: `${(m.faturasCentavos / maiorFuturo) * 100}%` }} />
                      </span>
                      <span className="text-xs font-bold tabular-nums">{formatarCentavos(m.totalCentavos)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" />Contas e parcelas</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-sky-500" />Faturas</span>
              </div>
            </section>
          )}

          {/* Gastos por categoria */}
          <section className="mb-5 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 className="font-bold">Gastos por categoria</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Parte de cada categoria nas despesas do mês. Toque para ver os lançamentos.</p>
              </div>
              <Link href="/categorias" className="shrink-0 text-xs font-bold text-emerald-700 hover:underline dark:text-emerald-400">
                Categorias
              </Link>
            </div>
            {carregandoMes ? (
              <p className="py-4 text-center text-sm text-slate-500" role="status">Carregando...</p>
            ) : fatias.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500 dark:text-slate-400">Nenhuma despesa neste mês.</p>
            ) : (
              <div className="space-y-4">
                {fatias.map((f, indice) => (
                  <BarraCategoria
                    key={`${f.id ?? f.nome}`}
                    fatia={f}
                    totalCentavos={resumo?.despesasCentavos ?? 0}
                    cor={f.nome === 'Outras' || f.id === null ? 'bg-slate-400' : CORES_BARRAS[indice % CORES_BARRAS.length]}
                    onClick={
                      f.id === null
                        ? undefined
                        : () => {
                            setFiltro({ ...FILTRO_VAZIO, categoria: f.id as number });
                            escolherAba('lancamentos');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }
                    }
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <div role="tabpanel" id="painel-lancamentos" aria-labelledby="aba-lancamentos" className={`${aba === 'lancamentos' ? '' : 'hidden'} lg:block`}>
          {/* Busca e filtros */}
          <div className="mb-5 space-y-2.5" role="search">
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                <Icon name="search" size={18} />
              </span>
              <input
                type="search"
                value={filtro.texto}
                onChange={(e) => alterarFiltro({ texto: e.target.value })}
                placeholder="Buscar por nome ou categoria"
                aria-label="Buscar lançamentos"
                enterKeyHint="search"
                autoComplete="off"
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-10 text-sm outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30 dark:border-slate-800 dark:bg-slate-900 [&::-webkit-search-cancel-button]:hidden"
              />
              {filtro.texto && (
                <button
                  type="button"
                  onClick={() => alterarFiltro({ texto: '' })}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                >
                  <Icon name="x" size={16} />
                </button>
              )}
            </div>
            {filtro.texto.trim() && (
              <div role="radiogroup" aria-label="Onde buscar" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-bold dark:bg-slate-900">
                {([['mes', `Em ${formatarMesCurto(mesAtual)}`], ['todos', 'Todos os meses']] as const).map(([valor, rotulo]) => (
                  <button
                    key={valor}
                    type="button"
                    role="radio"
                    aria-checked={escopoBusca === valor}
                    onClick={() => {
                      setEscopoBusca(valor);
                      if (valor === 'todos') sairDaSelecao();
                    }}
                    className={`rounded-lg py-1.5 capitalize transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      escopoBusca === valor ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {rotulo}
                  </button>
                ))}
              </div>
            )}
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-5 sm:px-5" aria-label="Filtros">
              {SITUACOES.map(({ id, rotulo }) => (
                <Chip key={id} ativo={filtro.situacao === id} onClick={() => alterarFiltro({ situacao: filtro.situacao === id ? 'todas' : id })}>
                  {rotulo}
                </Chip>
              ))}
              <span className="w-px shrink-0 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              {categorias.filter((c) => c.ativa || c.id === filtro.categoria).map((c) => (
                <Chip
                  key={c.id}
                  ativo={filtro.categoria === c.id}
                  onClick={() => alterarFiltro({ categoria: (filtro.categoria === c.id ? 0 : c.id) as CategoriaFiltro })}
                >
                  {c.nome}
                </Chip>
              ))}
            </div>
            <div className="flex min-h-6 items-center justify-between gap-3 px-1 text-xs text-slate-500 dark:text-slate-400">
              <span role="status">{statusBusca}</span>
              <span className="flex shrink-0 items-center gap-3 font-bold">
                {selecionando ? (
                  <>
                    {selecionaveis.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelecionados(todasMarcadas ? new Set() : new Set(selecionaveis.map((t) => t.id)))}
                        className="text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {todasMarcadas ? 'Nenhuma' : `Todas pendentes (${selecionaveis.length})`}
                      </button>
                    )}
                    <button type="button" onClick={sairDaSelecao} className="text-slate-600 hover:underline dark:text-slate-300">
                      Cancelar
                    </button>
                  </>
                ) : (
                  <>
                    {comFiltro && (
                      <button type="button" onClick={() => setFiltro(FILTRO_VAZIO)} className="text-emerald-700 hover:underline dark:text-emerald-400">
                        Limpar filtros
                      </button>
                    )}
                    {!buscaEmTodos && (
                      <button
                        type="button"
                        onClick={() => setSelecionando(true)}
                        disabled={carregandoMes}
                        className="text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-400"
                      >
                        Selecionar
                      </button>
                    )}
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Resultados em todos os meses */}
          {buscaEmTodos && (
            <section aria-label="Resultados em todos os meses" className="mb-6 space-y-4">
              {buscaAtual && !buscaAtual.erro && gruposGlobais.length === 0 && (
                <p className="rounded-3xl border border-slate-200/80 bg-white px-5 py-6 text-center text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  Nada encontrado em nenhum mês.
                </p>
              )}
              {gruposGlobais.map((grupo) => (
                <div key={grupo.mes}>
                  <div className="mb-2 flex items-center justify-between px-1">
                    <h3 className="text-sm font-bold capitalize">{formatarMes(grupo.mes)}</h3>
                    <button type="button" onClick={() => abrirResultado(grupo.mes)} className="text-xs font-bold text-emerald-700 hover:underline dark:text-emerald-400">
                      Ver mês
                    </button>
                  </div>
                  <ul className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    {grupo.itens.map((r, indice) => (
                      <LinhaBusca key={r.id} r={r} nomeDaCategoria={nomeDaCategoria} mesHoje={mesHoje} ultima={indice === grupo.itens.length - 1} onAbrir={() => abrirResultado(grupo.mes)} />
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {!buscaEmTodos && (
          <>
          {/* Faturas do mês */}
          {doMes && faturasVisiveis.length > 0 && (
            <section className="mb-5" aria-labelledby="titulo-faturas">
              <h2 id="titulo-faturas" className="mb-3 text-base font-bold">Faturas que vencem neste mês</h2>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {faturasVisiveis.map((f) => {
                  const falta = Math.max(0, f.totalCentavos - f.pagoCentavos);
                  const vencida = falta > 0 && compararDatas(f.data_vencimento, doMes.hoje) < 0;
                  return (
                    <li key={f.id}>
                      <Link href={`/cartoes?id=${f.cartao_id}&fatura=${f.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${COR_ORIGEM.fatura}`}>
                          <Icon name="credit-card" size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{f.cartao_nome}</span>
                          <span className={`block text-xs ${vencida ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            Vence {formatarDataCurta(f.data_vencimento)} ·{' '}
                            {falta === 0 ? ROTULO_STATUS_FATURA.paga : vencida ? `vencida, falta ${formatarCentavos(falta)}` : `falta ${formatarCentavos(falta)}`}
                          </span>
                        </span>
                        <span className="shrink-0 text-sm font-bold tabular-nums text-rose-600 dark:text-rose-400">−{formatarCentavos(f.totalCentavos)}</span>
                        <Icon name="chevron-right" size={16} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Despesas */}
          <section className="mb-6" aria-labelledby="titulo-despesas">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="titulo-despesas" className="text-base font-bold">Despesas do mês</h2>
              <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">{listaDespesas.length}</span>
            </div>
            <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              {renderLista(listaDespesas, 'despesa')}
            </div>
            {comprasNoCartao > 0 && !comFiltro && (
              <p className="mt-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                {comprasNoCartao === 1 ? 'A compra no cartão deste mês está' : `As ${comprasNoCartao} compras no cartão deste mês estão`} nas faturas acima.
              </p>
            )}
          </section>

          {/* Receitas (somem quando o filtro é por categoria de despesa) */}
          {filtro.categoria === 0 && (
          <section className="mb-6" aria-labelledby="titulo-receitas">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="titulo-receitas" className="text-base font-bold">Receitas do mês</h2>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">{listaReceitas.length}</span>
            </div>
            <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              {renderLista(listaReceitas, 'receita')}
            </div>
          </section>
          )}
          </>
          )}
        </div>
        </div>
      </div>

      {selecionando && !buscaEmTodos && (
        <div className="fixed inset-x-0 bottom-[calc(max(env(safe-area-inset-bottom),8px)+96px)] z-50 px-4 lg:bottom-6 lg:pl-64">
          <div className="mx-auto flex max-w-lg items-center gap-3 rounded-2xl bg-slate-900 p-2 pl-4 text-white shadow-xl dark:bg-slate-800">
            <span className="flex-1 text-sm font-semibold" aria-live="polite">
              {marcados.length} {marcados.length === 1 ? 'selecionada' : 'selecionadas'}
            </span>
            <button
              type="button"
              onClick={() => void marcarSelecionados()}
              disabled={marcados.length === 0 || marcandoLote}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-sm font-bold transition hover:bg-emerald-700 disabled:opacity-40"
            >
              <Icon name="check" size={16} />
              {marcandoLote ? 'Salvando...' : marcados.some((t) => t.tipo === 'receita') && marcados.every((t) => t.tipo === 'receita') ? 'Marcar como recebidas' : 'Marcar como pagas'}
            </button>
          </div>
        </div>
      )}

      {operacoes.dialogo}
    </main>
  );
}
