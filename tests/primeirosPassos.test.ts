import { describe, expect, it } from 'vitest'
import { type ProgressoDados, type ProgressoLocal, montarPassos, roteiroVisivel } from '../app/lib/primeirosPassos'

const nada: ProgressoDados = { temReceita: false, temContaFixa: false, temCartao: false, temDespesaAvulsa: false }
const tudo: ProgressoDados = { temReceita: true, temContaFixa: true, temCartao: true, temDespesaAvulsa: true }
const local = (campos: Partial<ProgressoLocal> = {}): ProgressoLocal => ({ semCartao: false, categoriasVistas: false, oculto: false, ...campos })

const feitos = (dados: ProgressoDados, l: ProgressoLocal) =>
  montarPassos(dados, l).filter((p) => p.feito).map((p) => p.id)

describe('primeiros passos', () => {
  it('conta novo: tudo pendente e o roteiro aparece', () => {
    const passos = montarPassos(nada, local())
    expect(passos.map((p) => p.id)).toEqual(['renda', 'contas-fixas', 'cartao', 'categorias', 'despesa'])
    expect(passos.every((p) => !p.feito)).toBe(true)
    expect(roteiroVisivel(passos, local())).toBe(true)
  })

  it('as etapas se marcam pelos dados', () => {
    expect(feitos({ ...nada, temReceita: true, temCartao: true }, local())).toEqual(['renda', 'cartao'])
  })

  it('categorias contam como feitas depois de abrir a tela', () => {
    expect(feitos(nada, local({ categoriasVistas: true }))).toEqual(['categorias'])
  })

  it('"Não uso cartão" conclui a etapa; quem já tem cartão não vê a opção de pular', () => {
    expect(feitos(nada, local({ semCartao: true }))).toEqual(['cartao'])
    expect(montarPassos(nada, local()).find((p) => p.id === 'cartao')?.pulavel).toBe(true)
    expect(montarPassos({ ...nada, temCartao: true }, local()).find((p) => p.id === 'cartao')?.pulavel).toBe(false)
  })

  it('some quando tudo está feito ou quando o usuário oculta', () => {
    expect(roteiroVisivel(montarPassos(tudo, local({ categoriasVistas: true })), local({ categoriasVistas: true }))).toBe(false)
    expect(roteiroVisivel(montarPassos(nada, local({ oculto: true })), local({ oculto: true }))).toBe(false)
  })
})
