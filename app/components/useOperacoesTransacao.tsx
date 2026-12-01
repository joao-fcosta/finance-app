'use client'

import { useCallback, useState, type ReactNode } from 'react'
import {
  alterarStatusRecorrencia,
  cancelarParcelasFuturas,
  definirPagamento,
  excluirParcela,
  excluirParcelamento,
  excluirTransacao,
  registrarValorPago,
  type Resultado,
} from '@/app/actions'
import ConfirmDialog, { type AcaoDialogo } from '@/app/components/ConfirmDialog'
import PagamentoDialog from '@/app/components/PagamentoDialog'
import type { AcaoToast } from '@/app/components/Toast'
import { reaisParaCentavos } from '@/app/lib/money'
import type { StatusPagamento, TipoTransacao } from '@/app/lib/types'

export interface AlvoOperacao {
  id: string
  nome: string
  parcelamento_id: string | null
  numero_parcela: number | null
  status_pagamento: StatusPagamento
  pago_em: string | null
  recorrencia_id?: string | null
  /** Para o ajuste do valor pago/recebido. */
  tipo?: TipoTransacao
  valor_estimado?: number
  valor_real?: number | null
}

/** Paga (despesa) ou recebida (receita; sem status conta como recebida). */
function estaQuitada(alvo: AlvoOperacao) {
  return alvo.status_pagamento === 'pago' || (alvo.tipo === 'receita' && alvo.status_pagamento === null)
}

interface OpcoesParcelamento {
  /** Quantidade total de parcelas e de parcelas pagas (para o aviso). */
  totalParcelas?: number
  parcelasPagas?: number
}

type Dialogo =
  | { tipo: 'excluir'; alvo: AlvoOperacao; opcoes: OpcoesParcelamento }
  | { tipo: 'excluir-parcelamento'; parcelamentoId: string; nome: string; opcoes: OpcoesParcelamento }
  | { tipo: 'pagamento'; alvo: AlvoOperacao }
  | { tipo: 'cancelar-futuras'; parcelamentoId: string; nome: string; quantidade: number }

export function formatarDataPagamento(iso: string) {
  return new Date(iso).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

/**
 * Centraliza pagamento e exclusão de transações/parcelas, com os
 * diálogos de confirmação correspondentes.
 */
export function useOperacoesTransacao({
  onConcluido,
  mostrarMensagem,
}: {
  /** Chamado após uma operação bem-sucedida (para recarregar dados). */
  onConcluido: () => void
  mostrarMensagem: (texto: string, tipo?: 'sucesso' | 'erro', acoes?: AcaoToast | AcaoToast[]) => void
}) {
  const [dialogo, setDialogo] = useState<Dialogo | null>(null)
  const [processando, setProcessando] = useState(false)
  const [pagandoId, setPagandoId] = useState<string | null>(null)

  const fechar = useCallback(() => {
    if (!processando) setDialogo(null)
  }, [processando])

  const executar = useCallback(
    async (operacao: () => Promise<Resultado<unknown>>) => {
      setProcessando(true)
      try {
        const resultado = await operacao()

        if (resultado.ok) {
          mostrarMensagem(resultado.mensagem)
          setDialogo(null)
          onConcluido()
        } else {
          mostrarMensagem(resultado.erro, 'erro')
        }
      } catch (error) {
        console.error(error)
        mostrarMensagem('Não foi possível concluir a operação. Tente novamente.', 'erro')
      } finally {
        setProcessando(false)
      }
    },
    [mostrarMensagem, onConcluido]
  )

  /** Desfaz o pagamento/recebimento pelo aviso (sem diálogo). */
  const desfazerPagamento = useCallback(
    async (id: string) => {
      setPagandoId(id)
      try {
        const resultado = await definirPagamento(id, false)
        if (resultado.ok) {
          mostrarMensagem(resultado.mensagem)
          onConcluido()
        } else {
          mostrarMensagem(resultado.erro, 'erro')
        }
      } catch (error) {
        console.error(error)
        mostrarMensagem('Não foi possível desfazer.', 'erro')
      } finally {
        setPagandoId(null)
      }
    },
    [mostrarMensagem, onConcluido]
  )

  const marcarComoPaga = useCallback(
    async (alvo: AlvoOperacao) => {
      setPagandoId(alvo.id)
      try {
        const resultado = await definirPagamento(alvo.id, true)
        if (resultado.ok) {
          const acoes: AcaoToast[] = [
            // Toque errado no ✓: volta a ficar pendente na hora.
            { rotulo: 'Desfazer', onClick: () => void desfazerPagamento(alvo.id) },
          ]
          // Atalho para informar o valor real (ex.: conta de luz).
          if (alvo.valor_estimado !== undefined) {
            acoes.push({
              rotulo: 'Valor diferente?',
              onClick: () =>
                setDialogo({
                  tipo: 'pagamento',
                  alvo: { ...alvo, status_pagamento: 'pago', pago_em: resultado.dados?.pagoEm ?? null },
                }),
            })
          }
          mostrarMensagem(resultado.mensagem, 'sucesso', acoes)
          onConcluido()
        } else {
          mostrarMensagem(resultado.erro, 'erro')
        }
      } catch (error) {
        console.error(error)
        mostrarMensagem('Não foi possível registrar o pagamento.', 'erro')
      } finally {
        setPagandoId(null)
      }
    },
    [mostrarMensagem, onConcluido, desfazerPagamento]
  )

  /** Marca como paga direto; se já paga, abre o ajuste de valor/desfazer. */
  const alternarPagamento = useCallback(
    (alvo: AlvoOperacao) => {
      if (estaQuitada(alvo)) {
        setDialogo({ tipo: 'pagamento', alvo })
      } else {
        void marcarComoPaga(alvo)
      }
    },
    [marcarComoPaga]
  )

  const solicitarExclusao = useCallback(
    (alvo: AlvoOperacao, opcoes: OpcoesParcelamento = {}) => {
      setDialogo({ tipo: 'excluir', alvo, opcoes })
    },
    []
  )

  const solicitarExclusaoParcelamento = useCallback(
    (parcelamentoId: string, nome: string, opcoes: OpcoesParcelamento = {}) => {
      setDialogo({ tipo: 'excluir-parcelamento', parcelamentoId, nome, opcoes })
    },
    []
  )

  /** Cancela só as parcelas pendentes de meses futuros (com confirmação). */
  const solicitarCancelamentoFuturas = useCallback(
    (parcelamentoId: string, nome: string, quantidade: number) => {
      setDialogo({ tipo: 'cancelar-futuras', parcelamentoId, nome, quantidade })
    },
    []
  )

  let titulo = ''
  let descricao: ReactNode = null
  let acoes: AcaoDialogo[] = []

  if (dialogo?.tipo === 'excluir') {
    const { alvo, opcoes } = dialogo
    const paga = alvo.status_pagamento === 'pago'

    if (alvo.parcelamento_id) {
      const parcelamentoId = alvo.parcelamento_id
      const pagas = opcoes.parcelasPagas

      titulo = 'Excluir parcela'
      descricao = (
        <>
          <strong>{alvo.nome}</strong> faz parte de um parcelamento. O que deseja excluir?
        </>
      )
      acoes = [
        {
          label: 'Somente esta parcela',
          detalhe: paga
            ? 'Indisponível: parcela paga. Desfaça o pagamento antes.'
            : 'As demais parcelas continuam como estão.',
          variante: 'neutra',
          desabilitada: paga,
          onClick: () => void executar(() => excluirParcela(alvo.id)),
        },
        {
          label: 'O parcelamento inteiro',
          detalhe:
            opcoes.totalParcelas !== undefined
              ? `Remove as ${opcoes.totalParcelas} parcelas${pagas ? `, incluindo ${pagas} ${pagas === 1 ? 'paga' : 'pagas'}` : ''}.`
              : 'Remove todas as parcelas, inclusive as pagas.',
          variante: 'perigo',
          onClick: () => void executar(() => excluirParcelamento(parcelamentoId)),
        },
      ]
    } else if (alvo.recorrencia_id) {
      const recorrenciaId = alvo.recorrencia_id

      titulo = 'Excluir ocorrência'
      descricao = (
        <>
          <strong>{alvo.nome}</strong> é uma conta recorrente. O que deseja fazer?
        </>
      )
      acoes = [
        {
          label: 'Excluir só esta ocorrência',
          detalhe: 'As próximas continuam sendo geradas normalmente.',
          variante: 'neutra',
          onClick: () => void executar(() => excluirTransacao(alvo.id)),
        },
        {
          label: 'Encerrar a recorrência',
          detalhe: 'Remove as próximas pendentes e para de gerar. O histórico é mantido.',
          variante: 'perigo',
          onClick: () => void executar(() => alterarStatusRecorrencia(recorrenciaId, 'encerrar')),
        },
      ]
    } else {
      titulo = 'Excluir transação?'
      descricao = (
        <>
          <strong>{alvo.nome}</strong> será excluída permanentemente.
        </>
      )
      acoes = [
        {
          label: 'Excluir',
          variante: 'perigo',
          onClick: () => void executar(() => excluirTransacao(alvo.id)),
        },
      ]
    }
  }

  if (dialogo?.tipo === 'excluir-parcelamento') {
    const { parcelamentoId, nome, opcoes } = dialogo
    const pagas = opcoes.parcelasPagas ?? 0

    titulo = 'Excluir parcelamento inteiro?'
    descricao = (
      <>
        <strong>{nome}</strong> e{' '}
        {opcoes.totalParcelas !== undefined ? `suas ${opcoes.totalParcelas} parcelas` : 'todas as suas parcelas'}{' '}
        serão excluídos permanentemente.
        {pagas > 0 && (
          <span className="mt-2 block font-semibold text-rose-600 dark:text-rose-400">
            {pagas} {pagas === 1 ? 'parcela já paga também será excluída' : 'parcelas já pagas também serão excluídas'}, junto com o histórico de pagamento.
          </span>
        )}
      </>
    )
    acoes = [
      {
        label: 'Excluir parcelamento',
        variante: 'perigo',
        onClick: () => void executar(() => excluirParcelamento(parcelamentoId)),
      },
    ]
  }

  if (dialogo?.tipo === 'cancelar-futuras') {
    const { parcelamentoId, nome, quantidade } = dialogo

    titulo = 'Cancelar parcelas futuras?'
    descricao = (
      <>
        {quantidade} {quantidade === 1 ? 'parcela pendente' : 'parcelas pendentes'} de <strong>{nome}</strong> após o mês
        atual {quantidade === 1 ? 'será removida' : 'serão removidas'}. Parcelas pagas, do mês atual e anteriores são mantidas.
      </>
    )
    acoes = [
      {
        label: `Cancelar ${quantidade} ${quantidade === 1 ? 'parcela' : 'parcelas'}`,
        variante: 'perigo',
        onClick: () => void executar(() => cancelarParcelasFuturas(parcelamentoId)),
      },
    ]
  }

  const elemento = dialogo?.tipo === 'pagamento' ? (
    <PagamentoDialog
      key={dialogo.alvo.id}
      nome={dialogo.alvo.nome}
      receita={dialogo.alvo.tipo === 'receita'}
      previstoCentavos={reaisParaCentavos(Number(dialogo.alvo.valor_estimado ?? 0))}
      valorCentavos={reaisParaCentavos(Number(dialogo.alvo.valor_real ?? dialogo.alvo.valor_estimado ?? 0))}
      dataPagamento={dialogo.alvo.pago_em ? formatarDataPagamento(dialogo.alvo.pago_em) : null}
      carregando={processando}
      onSalvarValor={(centavos) => {
        const id = dialogo.alvo.id
        void executar(() => registrarValorPago(id, centavos))
      }}
      onDesfazer={() => {
        const id = dialogo.alvo.id
        void executar(() => definirPagamento(id, false))
      }}
      onFechar={fechar}
    />
  ) : (
    <ConfirmDialog
      aberto={!!dialogo}
      titulo={titulo}
      descricao={descricao}
      acoes={acoes}
      onFechar={fechar}
      carregando={processando}
    />
  )

  return {
    alternarPagamento,
    solicitarExclusao,
    solicitarExclusaoParcelamento,
    solicitarCancelamentoFuturas,
    pagandoId,
    dialogo: elemento,
  }
}
