'use server'

/*
 * Contas e receitas recorrentes (FASE 2).
 */
import { hoje } from '@/app/lib/datas'
import { normalizarMes } from '@/app/lib/meses'
import { centavosParaReais } from '@/app/lib/money'
import { Frequencia, horizonteGeracao } from '@/app/lib/recorrencias'
import type { FormaPagamentoTransacao, Recorrencia, TipoTransacao } from '@/app/lib/types'
import { ErroValidacao, Resultado, executar, mensagemDoBanco, obterContexto, validarCategoria, validarCentavos, validarData, validarNome } from './_base'

/*
 * =====================================================
 * RECORRÊNCIAS (FASE 2)
 * =====================================================
 */

const FREQUENCIAS_VALIDAS: Frequencia[] = ['semanal', 'mensal', 'anual']

interface NovaRecorrencia {
  nome: string
  valorCentavos: number
  tipo: TipoTransacao
  categoriaId?: number
  frequencia: Frequencia
  intervalo: number
  dataInicio: string
  dataFim?: string | null
  /** Mês visualizado, para gerar as ocorrências até ele. */
  mesVisualizado?: string
  formaPagamento?: FormaPagamentoTransacao | null
  cartaoId?: string | null
}

export async function criarRecorrencia(
  dados: NovaRecorrencia
): Promise<Resultado<{ recorrenciaId: string }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    if (dados.tipo !== 'receita' && dados.tipo !== 'despesa') {
      throw new ErroValidacao('Tipo de transação inválido.')
    }

    const nome = validarNome(dados.nome)
    const valorCentavos = validarCentavos(dados.valorCentavos)
    const categoriaId = validarCategoria(dados.tipo, dados.categoriaId)

    if (!FREQUENCIAS_VALIDAS.includes(dados.frequencia)) {
      throw new ErroValidacao('Escolha a frequência.')
    }

    if (!Number.isInteger(dados.intervalo) || dados.intervalo < 1 || dados.intervalo > 24) {
      throw new ErroValidacao('O intervalo deve ser entre 1 e 24.')
    }

    const dataInicio = validarData(dados.dataInicio, 'Informe a data da primeira ocorrência.')
    const dataFim = dados.dataFim ? validarData(dados.dataFim, 'Data final inválida.') : null

    if (dataFim && dataFim < dataInicio) {
      throw new ErroValidacao('A data final deve ser igual ou posterior à primeira ocorrência.')
    }

    const mes = normalizarMes(dados.mesVisualizado ?? '') ?? dataInicio.slice(0, 7)

    const forma = dados.tipo === 'despesa' ? dados.formaPagamento ?? null : null
    if (forma === 'credito' && !dados.cartaoId) {
      throw new ErroValidacao('Escolha o cartão.')
    }

    const parametros = {
      p_nome: nome,
      p_tipo: dados.tipo,
      p_categoria_id: categoriaId,
      p_valor: centavosParaReais(valorCentavos),
      p_frequencia: dados.frequencia,
      p_intervalo: dados.intervalo,
      p_data_inicio: dataInicio,
      p_data_fim: dataFim,
      p_gerar_ate: horizonteGeracao(mes > dataInicio.slice(0, 7) ? mes : dataInicio.slice(0, 7), hoje()),
    }

    const { data, error } = await supabase.rpc('criar_recorrencia_v2', {
      ...parametros,
      p_forma_pagamento: forma,
      p_cartao_id: forma === 'credito' ? dados.cartaoId : null,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível criar a recorrência.') }
    }

    return {
      ok: true,
      mensagem: dados.tipo === 'receita' ? 'Receita recorrente criada.' : 'Conta recorrente criada.',
      dados: { recorrenciaId: data as string },
    }
  }, 'Não foi possível criar a recorrência.')
}

export async function buscarRecorrencias(): Promise<Recorrencia[]> {
  const { supabase, user } = await obterContexto()

  const { data, error } = await supabase
    .from('recorrencias')
    .select('id, nome, tipo, categoria_id, valor, frequencia, intervalo, data_inicio, data_fim, status, created_at')
    .eq('usuario_id', user.id)
    .order('nome', { ascending: true })

  if (error) {
    console.error('Erro ao buscar recorrências:', error)
    throw new Error('Não foi possível carregar suas recorrências.')
  }

  return (data ?? []) as unknown as Recorrencia[]
}

interface EdicaoRecorrencia {
  id: string
  nome: string
  valorCentavos: number
  categoriaId?: number
  dataFim?: string | null
}

export async function editarRecorrencia(dados: EdicaoRecorrencia): Promise<Resultado<{ afetadas: number }>> {
  return executar(async () => {
    const { supabase } = await obterContexto()

    const nome = validarNome(dados.nome)
    const valorCentavos = validarCentavos(dados.valorCentavos)
    const dataFim = dados.dataFim ? validarData(dados.dataFim, 'Data final inválida.') : null

    if (dados.categoriaId !== undefined && ![1, 2, 3].includes(dados.categoriaId)) {
      throw new ErroValidacao('Selecione uma categoria.')
    }

    const { data, error } = await supabase.rpc('editar_recorrencia', {
      p_recorrencia_id: dados.id,
      p_nome: nome,
      p_valor: centavosParaReais(valorCentavos),
      p_categoria_id: dados.categoriaId ?? null,
      p_data_fim: dataFim,
    })

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, 'Não foi possível atualizar a recorrência.') }
    }

    const afetadas = Number(data ?? 0)

    return {
      ok: true,
      mensagem:
        afetadas > 0
          ? `Recorrência atualizada (${afetadas} ${afetadas === 1 ? 'ocorrência futura' : 'ocorrências futuras'}).`
          : 'Recorrência atualizada.',
      dados: { afetadas },
    }
  }, 'Não foi possível atualizar a recorrência.')
}

type AcaoRecorrencia = 'pausar' | 'reativar' | 'encerrar' | 'excluir'

const MENSAGENS_ACAO: Record<AcaoRecorrencia, { ok: string; erro: string }> = {
  pausar: { ok: 'Recorrência pausada.', erro: 'Não foi possível pausar a recorrência.' },
  reativar: { ok: 'Recorrência reativada.', erro: 'Não foi possível reativar a recorrência.' },
  encerrar: { ok: 'Recorrência encerrada. O histórico foi mantido.', erro: 'Não foi possível encerrar a recorrência.' },
  excluir: { ok: 'Recorrência excluída. O histórico foi mantido.', erro: 'Não foi possível excluir a recorrência.' },
}

export async function alterarStatusRecorrencia(id: string, acao: AcaoRecorrencia): Promise<Resultado> {
  const mensagens = MENSAGENS_ACAO[acao]

  return executar(async () => {
    const { supabase } = await obterContexto()

    if (!mensagens) {
      throw new ErroValidacao('Ação inválida.')
    }

    const chamada =
      acao === 'reativar'
        ? supabase.rpc('reativar_recorrencia', {
            p_recorrencia_id: id,
            p_gerar_ate: horizonteGeracao(hoje().slice(0, 7), hoje()),
          })
        : supabase.rpc(`${acao}_recorrencia`, { p_recorrencia_id: id })

    const { error } = await chamada

    if (error) {
      return { ok: false, erro: mensagemDoBanco(error, mensagens.erro) }
    }

    return { ok: true, mensagem: mensagens.ok }
  }, mensagens?.erro ?? 'Não foi possível concluir a operação.')
}
