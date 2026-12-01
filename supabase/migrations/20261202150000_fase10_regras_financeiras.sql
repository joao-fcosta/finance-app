-- =====================================================================
-- FASE 10 — Regras financeiras garantidas por triggers
-- =====================================================================
--
-- MOTIVO
--
--   As RPCs são SECURITY INVOKER e o app grava algumas coisas direto nas
--   tabelas, então authenticated tem INSERT/UPDATE/DELETE. As RPCs já
--   respeitam as regras abaixo; os triggers garantem as mesmas regras
--   para QUALQUER caminho de escrita (inclusive chamadas diretas à API).
--   Como valem para as RPCs também, foram escritos para ser compatíveis
--   com elas (mesmos resultados, mesmas mensagens quando possível).
--
-- REGRAS
--
--   1. Parcelamento: valor_total = soma das parcelas e total_parcelas =
--      quantidade de parcelas, sempre (recalculados no banco).
--      valor_contratado (valor original) nunca muda.
--   2. Parcela paga: valor e mês só mudam depois de desfazer o pagamento.
--   3. Compra no cartão: o mês de referência é o mês da fatura.
--   4. Pagamento de fatura: a soma dos pagamentos não passa do total das
--      compras da fatura.
--   5. Fatura: não muda de cartão nem de mês.
--   6. Cartão: mudar dia de fechamento/vencimento ajusta as faturas que
--      ainda não fecharam (o mesmo que editar_cartao já fazia).
--
-- ALTERAÇÃO DE DADOS (única)
--
--   Parcelamentos antigos cujo valor_total não era a soma das parcelas
--   (registros anteriores à FASE 1, nunca recalculados) passam a ter o
--   valor_total correto. valor_contratado é preservado. No banco real em
--   2026-12-02: 1 parcelamento (548,46 → 545,28; contratado 548,46).
--
-- Aplicar via MCP (apply_migration) ou no SQL Editor entre BEGIN/COMMIT.
-- Idempotente.
-- =====================================================================

do $$
begin
  if to_regprocedure('public.excluir_categoria(integer, integer)') is null then
    raise exception 'FASE 10: aplique antes a migration da FASE 9.';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Totais do parcelamento
-- ---------------------------------------------------------------------

-- Antes de qualquer UPDATE em parcelamentos: totais vêm das parcelas e o
-- valor contratado não muda. Sem parcelas (ex.: no meio da exclusão do
-- parcelamento), mantém os valores anteriores.
create or replace function public.fase10_parcelamento_totais()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_soma numeric;
  v_qtd integer;
begin
  new.valor_contratado := old.valor_contratado;

  select coalesce(sum(t.valor_estimado), 0), count(*)
    into v_soma, v_qtd
    from public.transacoes t
   where t.parcelamento_id = new.id and t.usuario_id = new.usuario_id;

  if v_qtd > 0 then
    new.valor_total := v_soma;
    new.total_parcelas := v_qtd;
  else
    new.valor_total := old.valor_total;
    new.total_parcelas := old.total_parcelas;
  end if;

  return new;
end
$$;

drop trigger if exists fase10_parcelamento_totais on public.parcelamentos;
create trigger fase10_parcelamento_totais
  before update on public.parcelamentos
  for each row execute function public.fase10_parcelamento_totais();

-- Depois de mudar parcelas (inserir, alterar, excluir): "toca" os
-- parcelamentos afetados para o trigger acima recalcular. Uma vez por
-- comando, com as tabelas de transição.
create or replace function public.fase10_parcelas_alteradas()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.parcelamentos p set valor_total = p.valor_total
     where p.id in (select distinct parcelamento_id from novas where parcelamento_id is not null);
  elsif tg_op = 'DELETE' then
    update public.parcelamentos p set valor_total = p.valor_total
     where p.id in (select distinct parcelamento_id from antigas where parcelamento_id is not null);
  else
    update public.parcelamentos p set valor_total = p.valor_total
     where p.id in (
       select parcelamento_id from novas where parcelamento_id is not null
       union
       select parcelamento_id from antigas where parcelamento_id is not null
     );
  end if;
  return null;
end
$$;

drop trigger if exists fase10_parcelas_inseridas on public.transacoes;
drop trigger if exists fase10_parcelas_atualizadas on public.transacoes;
drop trigger if exists fase10_parcelas_excluidas on public.transacoes;

create trigger fase10_parcelas_inseridas
  after insert on public.transacoes
  referencing new table as novas
  for each statement execute function public.fase10_parcelas_alteradas();

create trigger fase10_parcelas_atualizadas
  after update on public.transacoes
  referencing old table as antigas new table as novas
  for each statement execute function public.fase10_parcelas_alteradas();

create trigger fase10_parcelas_excluidas
  after delete on public.transacoes
  referencing old table as antigas
  for each statement execute function public.fase10_parcelas_alteradas();

-- ---------------------------------------------------------------------
-- 2. Parcela paga: valor e mês fixos
-- ---------------------------------------------------------------------
create or replace function public.fase10_parcela_paga_imutavel()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  raise exception 'Esta parcela já foi paga. Desfaça o pagamento para alterar valor ou mês.' using errcode = '22023';
end
$$;

drop trigger if exists fase10_parcela_paga_imutavel on public.transacoes;
create trigger fase10_parcela_paga_imutavel
  before update on public.transacoes
  for each row
  when (
    old.parcelamento_id is not null
    and old.status_pagamento = 'pago'
    and new.status_pagamento = 'pago'
    and (new.valor_estimado is distinct from old.valor_estimado or new.mes_referencia is distinct from old.mes_referencia)
  )
  execute function public.fase10_parcela_paga_imutavel();

-- ---------------------------------------------------------------------
-- 3. Compra no cartão: mês da fatura
-- ---------------------------------------------------------------------
create or replace function public.fase10_compra_mes_da_fatura()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_mes text;
begin
  select f.mes_referencia into v_mes
    from public.faturas f
   where f.id = new.fatura_id and f.usuario_id = new.usuario_id;

  -- Fatura inexistente/de outro usuário: a FK composta responde.
  if v_mes is not null and v_mes <> new.mes_referencia then
    raise exception 'Compras no cartão ficam na fatura definida pela data da compra; o mês não pode ser alterado.'
      using errcode = '22023';
  end if;

  return new;
end
$$;

drop trigger if exists fase10_compra_mes_da_fatura on public.transacoes;
create trigger fase10_compra_mes_da_fatura
  before insert or update of fatura_id, mes_referencia on public.transacoes
  for each row
  when (new.fatura_id is not null)
  execute function public.fase10_compra_mes_da_fatura();

-- ---------------------------------------------------------------------
-- 4. Pagamento de fatura até o saldo
-- ---------------------------------------------------------------------
create or replace function public.fase10_pagamento_ate_o_saldo()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_total numeric;
  v_pago numeric;
begin
  -- Serializa pagamentos da mesma fatura (como pagar_fatura). Fatura
  -- inexistente ou de outro usuário: a FK composta responde.
  perform 1 from public.faturas where id = new.fatura_id and usuario_id = new.usuario_id for update;
  if not found then
    return new;
  end if;

  select coalesce(sum(coalesce(t.valor_real, t.valor_estimado)), 0) into v_total
    from public.transacoes t
   where t.fatura_id = new.fatura_id and t.usuario_id = new.usuario_id;

  select coalesce(sum(p.valor), 0) into v_pago
    from public.pagamentos_fatura p
   where p.fatura_id = new.fatura_id and p.usuario_id = new.usuario_id
     and (tg_op = 'INSERT' or p.id <> old.id);

  if v_pago + new.valor > v_total then
    raise exception 'O valor excede o saldo da fatura (R$ %).', to_char(greatest(v_total - v_pago, 0), 'FM999G999G990D00')
      using errcode = '22023';
  end if;

  return new;
end
$$;

drop trigger if exists fase10_pagamento_ate_o_saldo on public.pagamentos_fatura;
create trigger fase10_pagamento_ate_o_saldo
  before insert or update of valor, fatura_id on public.pagamentos_fatura
  for each row execute function public.fase10_pagamento_ate_o_saldo();

-- ---------------------------------------------------------------------
-- 5. Fatura: cartão e mês fixos
-- ---------------------------------------------------------------------
create or replace function public.fase10_fatura_imutavel()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  raise exception 'Uma fatura não muda de cartão nem de mês.' using errcode = '22023';
end
$$;

drop trigger if exists fase10_fatura_imutavel on public.faturas;
create trigger fase10_fatura_imutavel
  before update on public.faturas
  for each row
  when (new.cartao_id is distinct from old.cartao_id or new.mes_referencia is distinct from old.mes_referencia)
  execute function public.fase10_fatura_imutavel();

-- ---------------------------------------------------------------------
-- 6. Cartão: novas datas valem para as faturas abertas
-- ---------------------------------------------------------------------
-- Mesmo cálculo de editar_cartao (FASE 3): faturas que ainda não fecharam
-- passam a usar os novos dias; as fechadas não mudam.
create or replace function public.fase10_cartao_datas()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.faturas f
     set data_vencimento = public.fase3_dia_no_mes(x.indice_vencimento, new.dia_vencimento),
         data_fechamento = public.fase3_dia_no_mes(
           x.indice_vencimento - case when new.dia_vencimento > new.dia_fechamento then 0 else 1 end,
           new.dia_fechamento)
    from (
      select id,
             split_part(mes_referencia, '-', 1)::int * 12 + split_part(mes_referencia, '-', 2)::int - 1 as indice_vencimento
        from public.faturas
       where cartao_id = new.id and usuario_id = new.usuario_id and data_fechamento > public.fase2_hoje()
    ) x
   where f.id = x.id and f.usuario_id = new.usuario_id;

  return null;
end
$$;

drop trigger if exists fase10_cartao_datas on public.cartoes;
create trigger fase10_cartao_datas
  after update of dia_fechamento, dia_vencimento on public.cartoes
  for each row
  when (new.dia_fechamento is distinct from old.dia_fechamento or new.dia_vencimento is distinct from old.dia_vencimento)
  execute function public.fase10_cartao_datas();

-- ---------------------------------------------------------------------
-- 7. Permissões: funções de trigger não são chamáveis diretamente
-- ---------------------------------------------------------------------
-- (o disparo do trigger não depende de EXECUTE do usuário)
revoke all on function public.fase10_parcelamento_totais() from public, anon, authenticated;
revoke all on function public.fase10_parcelas_alteradas() from public, anon, authenticated;
revoke all on function public.fase10_parcela_paga_imutavel() from public, anon, authenticated;
revoke all on function public.fase10_compra_mes_da_fatura() from public, anon, authenticated;
revoke all on function public.fase10_pagamento_ate_o_saldo() from public, anon, authenticated;
revoke all on function public.fase10_fatura_imutavel() from public, anon, authenticated;
revoke all on function public.fase10_cartao_datas() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Dados existentes: totais corretos (valor_contratado preservado)
-- ---------------------------------------------------------------------
update public.parcelamentos p
   set valor_total = p.valor_total
 where p.valor_total <> coalesce((select sum(t.valor_estimado) from public.transacoes t where t.parcelamento_id = p.id), 0)
    or p.total_parcelas <> (select count(*) from public.transacoes t where t.parcelamento_id = p.id);
