'use server'

/*
 * Painel do mês em uma única chamada (FASE 7).
 */
import { hoje } from '@/app/lib/datas'
import { adicionarMeses, normalizarMes } from '@/app/lib/meses'
import { Compromisso, FaturaPainel, MesFuturo, ResumoMes, TransacaoPainel, compromissosFuturos, montarCompromissos, proximosVencimentos, resumirMes } from '@/app/lib/painel'
import { horizonteGeracao } from '@/app/lib/recorrencias'
import type { Transacao } from '@/app/lib/types'
import { obterContexto } from './_base'
import { LinhaResumoFatura, paraResumoFatura } from './_resumoFaturas'

/*
 * =====================================================
 * PAINEL (FASE 4)
 * =====================================================
 *
 * Indicadores do mês e compromissos, calculados no servidor a partir das
 * mesmas linhas (transacoes e faturas), sem contagem duplicada.
 */

export interface Painel {
  mes: string
  hoje: string
  transacoes: Transacao[]
  resumo: ResumoMes
  faturasDoMes: FaturaPainel[]
  proximos: Compromisso[]
  futuros: MesFuturo[]
}

interface DadosPainelBanco {
  transacoes: Transacao[]
  faturas: LinhaResumoFatura[]
  pendentes: TransacaoPainel[]
}

/*
 * Uma única ida ao banco (RPC carregar_painel, FASE 7): gera as
 * ocorrências recorrentes que faltam e devolve, na mesma transação, as
 * transações do mês, as faturas e os compromissos pendentes. As janelas
 * de datas são calculadas aqui (fuso de Brasília) e enviadas como
 * parâmetros. A sessão é validada localmente (getClaims).
 */
export async function buscarPainel(mesReferencia: string): Promise<Painel> {
  const mes = normalizarMes(mesReferencia)
  if (!mes) throw new Error('Mês de referência inválido.')

  const { supabase } = await obterContexto()

  const dataHoje = hoje()
  const mesHoje = dataHoje.slice(0, 7)
  const pendentesInicio = adicionarMeses(mesHoje, -3)
  const pendentesFim = adicionarMeses(mesHoje, 6)

  const { data, error } = await supabase.rpc('carregar_painel', {
    p_mes: mes,
    p_gerar_ate: horizonteGeracao(mes, dataHoje),
    p_faturas_inicio: [pendentesInicio, mes].sort()[0],
    p_faturas_fim: [pendentesFim, mes].sort()[1],
    p_pendentes_inicio: pendentesInicio,
    p_pendentes_fim: pendentesFim,
  })

  if (error || !data) {
    console.error('Erro ao carregar o painel:', error)
    throw new Error('Não foi possível carregar o painel.')
  }

  const banco = data as DadosPainelBanco
  const transacoes = banco.transacoes

  const faturas: FaturaPainel[] = banco.faturas.map(paraResumoFatura).map((f) => ({
    id: f.id,
    cartao_id: f.cartao_id,
    cartao_nome: f.cartao_nome,
    mes_referencia: f.mes_referencia,
    data_vencimento: f.data_vencimento,
    totalCentavos: f.totalCentavos,
    pagoCentavos: f.pagoCentavos,
  }))

  const faturasDoMes = faturas.filter((f) => f.mes_referencia === mes && (f.totalCentavos > 0 || f.pagoCentavos > 0))
  const compromissos = montarCompromissos(banco.pendentes, faturas, dataHoje)

  return {
    mes,
    hoje: dataHoje,
    transacoes,
    resumo: resumirMes(transacoes, faturasDoMes),
    faturasDoMes,
    proximos: proximosVencimentos(compromissos, dataHoje).slice(0, 8),
    futuros: compromissosFuturos(compromissos, mesHoje, 6),
  }
}
