/*
 * Roteiro de primeiro acesso ("Primeiros passos"). As etapas se marcam
 * sozinhas a partir dos dados do usuário; algumas podem ser puladas.
 */

/** O que já existe nos dados do usuário (vem do servidor). */
export interface ProgressoDados {
  temReceita: boolean
  temContaFixa: boolean
  temCartao: boolean
  temDespesaAvulsa: boolean
}

/** Preferências guardadas no aparelho. */
export interface ProgressoLocal {
  semCartao: boolean
  categoriasVistas: boolean
  oculto: boolean
}

export type IdPasso = 'renda' | 'contas-fixas' | 'cartao' | 'categorias' | 'despesa'

export interface Passo {
  id: IdPasso
  titulo: string
  detalhe: string
  feito: boolean
  /** Pode ser pulado ("Não uso cartão"). */
  pulavel: boolean
}

export function montarPassos(dados: ProgressoDados, local: ProgressoLocal): Passo[] {
  return [
    {
      id: 'renda',
      titulo: 'Cadastre sua renda',
      detalhe: 'Salário ou outra entrada fixa, como receita recorrente.',
      feito: dados.temReceita,
      pulavel: false,
    },
    {
      id: 'contas-fixas',
      titulo: 'Adicione suas contas fixas',
      detalhe: 'Aluguel, internet, academia: cadastre uma vez e elas se repetem sozinhas.',
      feito: dados.temContaFixa,
      pulavel: false,
    },
    {
      id: 'cartao',
      titulo: 'Cadastre seu cartão de crédito',
      detalhe: 'Com fechamento e vencimento, cada compra cai na fatura certa.',
      feito: dados.temCartao || local.semCartao,
      pulavel: !dados.temCartao,
    },
    {
      id: 'categorias',
      titulo: 'Organize suas categorias',
      detalhe: 'Renomeie, crie ou exclua para refletir seus gastos.',
      feito: local.categoriasVistas,
      pulavel: false,
    },
    {
      id: 'despesa',
      titulo: 'Lance um gasto do dia a dia',
      detalhe: 'Mercado, farmácia, um café: assim o painel fica completo.',
      feito: dados.temDespesaAvulsa,
      pulavel: false,
    },
  ]
}

/** Mostra o roteiro enquanto houver etapa pendente e o usuário não o ocultou. */
export function roteiroVisivel(passos: Passo[], local: ProgressoLocal): boolean {
  return !local.oculto && passos.some((p) => !p.feito)
}
