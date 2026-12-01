/*
 * Ponto único de importação das server actions. O código fica em
 * app/acoes/, um módulo por assunto; aqui só se reexporta.
 */
export type { Resultado } from './acoes/_base'
export * from './acoes/perfil'
export * from './acoes/transacoes'
export * from './acoes/busca'
export * from './acoes/parcelamentos'
export * from './acoes/pagamentos'
export * from './acoes/recorrencias'
export * from './acoes/cartoes'
export * from './acoes/categorias'
export * from './acoes/primeirosPassos'
export * from './acoes/painel'
