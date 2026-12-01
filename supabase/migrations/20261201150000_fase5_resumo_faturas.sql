-- =====================================================================
-- FASE 5 — Totais de fatura calculados no banco
-- =====================================================================
--
-- Validada contra o banco real em 2026-12-01 (somente leitura via MCP do
-- Supabase).
--
-- MOTIVO
--
--   A tela de cartões carregava todas as faturas com todas as compras e
--   pagamentos, mais todas as compras no crédito do usuário, e somava
--   tudo em JavaScript. O volume crescia sem limite com o histórico. O
--   painel fazia a mesma soma para as faturas do período.
--
-- O QUE ESTA MIGRATION FAZ
--
--   1. Cria resumo_faturas(p_mes_inicio, p_mes_fim): uma linha por fatura
--      do usuário, com total das compras (valor_real ?? valor_estimado),
--      total pago e quantidade de compras. Período opcional (meses no
--      formato YYYY-MM, inclusive). SECURITY INVOKER: o RLS continua
--      valendo, e a função também filtra por auth.uid().
--   2. Garante que uma compra e a sua fatura são do mesmo cartão
--      (FK (fatura_id, cartao_id) → faturas(id, cartao_id)). Assim o
--      total de compras do cartão é exatamente a soma das suas faturas.
--
-- O QUE ESTA MIGRATION NÃO FAZ
--
--   - Não altera dados nem funções existentes.
--
-- Aplicar via MCP (apply_migration) ou no SQL Editor entre BEGIN/COMMIT.
-- Idempotente.
-- =====================================================================

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transacoes_parcela_check') then
    raise exception 'FASE 5: aplique antes a migration da FASE 4.';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Compra e fatura do mesmo cartão
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'faturas_id_cartao_key') then
    alter table public.faturas add constraint faturas_id_cartao_key unique (id, cartao_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'transacoes_fatura_cartao_fkey') then
    alter table public.transacoes add constraint transacoes_fatura_cartao_fkey
      foreign key (fatura_id, cartao_id) references public.faturas (id, cartao_id);
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 2. resumo_faturas
-- ---------------------------------------------------------------------
create or replace function public.resumo_faturas(
  p_mes_inicio text default null,
  p_mes_fim text default null
)
returns table (
  id uuid,
  cartao_id uuid,
  cartao_nome text,
  mes_referencia text,
  data_fechamento date,
  data_vencimento date,
  total numeric,
  pago numeric,
  quantidade_compras integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select f.id,
         f.cartao_id,
         c.nome::text,
         f.mes_referencia::text,
         f.data_fechamento,
         f.data_vencimento,
         coalesce(compras.total, 0),
         coalesce(pagamentos.pago, 0),
         coalesce(compras.quantidade, 0)::integer
    from public.faturas f
    join public.cartoes c on c.id = f.cartao_id and c.usuario_id = f.usuario_id
    left join lateral (
      select sum(coalesce(t.valor_real, t.valor_estimado)) as total, count(*) as quantidade
        from public.transacoes t
       where t.fatura_id = f.id and t.usuario_id = f.usuario_id
    ) compras on true
    left join lateral (
      select sum(p.valor) as pago
        from public.pagamentos_fatura p
       where p.fatura_id = f.id and p.usuario_id = f.usuario_id
    ) pagamentos on true
   where f.usuario_id = (select auth.uid())
     and (p_mes_inicio is null or f.mes_referencia >= p_mes_inicio)
     and (p_mes_fim is null or f.mes_referencia <= p_mes_fim)
   order by f.mes_referencia, f.cartao_id
$$;

revoke all on function public.resumo_faturas(text, text) from public, anon;
grant execute on function public.resumo_faturas(text, text) to authenticated;
