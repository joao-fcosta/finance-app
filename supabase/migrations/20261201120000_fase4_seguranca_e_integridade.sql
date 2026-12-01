-- =====================================================================
-- FASE 4 — Segurança e integridade das tabelas originais
-- =====================================================================
--
-- Validada contra o banco real em 2026-12-01 (somente leitura via MCP do
-- Supabase): todos os registros existentes já satisfazem as novas
-- restrições.
--
-- CONTEXTO
--
--   As tabelas criadas nas FASES 2 e 3 (recorrencias, cartoes, faturas,
--   pagamentos_fatura) já seguem o padrão do projeto. As tabelas
--   originais (transacoes, parcelamentos, categorias) ficaram com:
--     - uma única política FOR ALL, para o papel public, chamando
--       auth.uid() por linha (aviso de desempenho do Supabase);
--     - todos os privilégios para anon (inclusive TRUNCATE, que ignora o
--       RLS) e TRIGGER/REFERENCES/TRUNCATE para authenticated;
--     - poucas restrições de dados (nenhuma checagem de mês, valor, nome
--       ou coerência de parcela).
--
-- O QUE ESTA MIGRATION FAZ
--
--   1. transacoes e parcelamentos: troca a política FOR ALL por quatro
--      políticas (select/insert/update/delete) só para authenticated,
--      com (select auth.uid()). O efeito para o usuário é o mesmo: cada
--      um vê e altera apenas os próprios registros.
--   2. Privilégios mínimos: anon perde todo acesso às três tabelas;
--      authenticated fica com select/insert/update/delete em transacoes e
--      parcelamentos, e só leitura em categorias (dado de referência
--      compartilhado, com política de leitura explícita).
--   3. Defaults iguais aos das tabelas novas: usuario_id = auth.uid() e
--      id = gen_random_uuid().
--   4. Restrições de dados em transacoes e parcelamentos (abaixo).
--   5. Índices: parcelamentos(usuario_id) e índices de transacoes que
--      cobrem as FKs compostas de cartão e fatura.
--
-- O QUE ESTA MIGRATION NÃO FAZ
--
--   - Não altera nenhum dado. Em especial, NÃO preenche status_pagamento
--     dos registros antigos (NULL = "sem status", ver FASE 1): o app trata
--     esses registros de forma própria e não presume que foram pagos.
--   - Não altera funções. Todas continuam SECURITY INVOKER.
--   - Não restringe escrita direta de authenticated nas tabelas: as RPCs
--     são SECURITY INVOKER e precisam desses privilégios. As restrições
--     do item 4 passam a proteger também quem grava sem passar por elas.
--
-- Aplicar via MCP (apply_migration), que já executa em uma transação.
-- Idempotente.
-- =====================================================================

do $$
begin
  if to_regclass('public.pagamentos_fatura') is null then
    raise exception 'FASE 4: aplique antes a migration da FASE 3 (pagamentos_fatura ausente).';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Políticas de RLS de transacoes e parcelamentos
-- ---------------------------------------------------------------------
drop policy if exists "Usuário gerencia suas próprias transações" on public.transacoes;
drop policy if exists "Usuário gerencia seus parcelamentos" on public.parcelamentos;

do $$
declare
  t text;
  sufixo text;
  op text;
  nome text;
begin
  foreach t in array array['transacoes', 'parcelamentos'] loop
    sufixo := case t when 'transacoes' then '_proprias' else '_proprios' end;
    execute format('alter table public.%I enable row level security', t);

    foreach op in array array['select', 'insert', 'update', 'delete'] loop
      nome := t || '_' || op || sufixo;
      if not exists (
        select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = nome
      ) then
        execute format(
          'create policy %I on public.%I for %s to authenticated %s',
          nome, t, op,
          case op
            when 'insert' then 'with check ((select auth.uid()) = usuario_id)'
            when 'update' then 'using ((select auth.uid()) = usuario_id) with check ((select auth.uid()) = usuario_id)'
            else 'using ((select auth.uid()) = usuario_id)'
          end
        );
      end if;
    end loop;

    -- ---------------------------------------------------------------
    -- 2. Privilégios mínimos
    -- ---------------------------------------------------------------
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end
$$;

-- categorias: dado de referência (regra 50/30/20), igual para todos.
-- Leitura para authenticated; ninguém altera pela API.
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'categorias' and policyname = 'categorias_select_autenticados'
  ) then
    create policy categorias_select_autenticados on public.categorias
      for select to authenticated using (true);
  end if;
end
$$;

revoke all on table public.categorias from anon, authenticated;
grant select on table public.categorias to authenticated;
revoke all on sequence public.categorias_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Defaults
-- ---------------------------------------------------------------------
alter table public.transacoes
  alter column id set default gen_random_uuid(),
  alter column usuario_id set default auth.uid();

alter table public.parcelamentos
  alter column id set default gen_random_uuid(),
  alter column usuario_id set default auth.uid();

-- ---------------------------------------------------------------------
-- 4. Restrições de dados
-- ---------------------------------------------------------------------
-- Os limites de tamanho do nome continuam no app e nas RPCs (o nome de
-- uma parcela tem o sufixo " (i/n)"); aqui só se impede nome vazio.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transacoes_mes_check') then
    alter table public.transacoes add constraint transacoes_mes_check
      check (mes_referencia ~ '^\d{4}-(0[1-9]|1[0-2])$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'transacoes_nome_check') then
    alter table public.transacoes add constraint transacoes_nome_check
      check (length(btrim(nome)) >= 1);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'transacoes_valor_estimado_check') then
    alter table public.transacoes add constraint transacoes_valor_estimado_check
      check (valor_estimado > 0);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'transacoes_valor_real_check') then
    alter table public.transacoes add constraint transacoes_valor_real_check
      check (valor_real is null or valor_real >= 0);
  end if;

  -- Parcela tem parcelamento e número (>= 1); transação avulsa não tem
  -- nenhum dos dois. (Escrita sem OR/AND com NULL: uma CHECK que resulta
  -- em NULL é aceita pelo Postgres.)
  if not exists (select 1 from pg_constraint where conname = 'transacoes_parcela_check') then
    alter table public.transacoes add constraint transacoes_parcela_check
      check ((parcelamento_id is null) = (numero_parcela is null) and coalesce(numero_parcela, 1) >= 1);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'parcelamentos_nome_check') then
    alter table public.parcelamentos add constraint parcelamentos_nome_check
      check (length(btrim(nome)) >= 1);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'parcelamentos_total_parcelas_check') then
    alter table public.parcelamentos add constraint parcelamentos_total_parcelas_check
      check (total_parcelas >= 1);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'parcelamentos_valor_total_check') then
    alter table public.parcelamentos add constraint parcelamentos_valor_total_check
      check (valor_total >= 0);
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 5. Índices
-- ---------------------------------------------------------------------
-- buscarParcelamentos filtra por usuario_id.
create index if not exists parcelamentos_usuario_idx on public.parcelamentos (usuario_id);

-- Os índices de cartão e fatura passam a cobrir as FKs compostas
-- (cartao_id, usuario_id) e (fatura_id, usuario_id), usadas ao excluir
-- cartões e faturas.
do $$
begin
  if exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'transacoes_cartao_idx'
       and indexdef not like '%(cartao_id, usuario_id)%'
  ) then
    drop index public.transacoes_cartao_idx;
  end if;

  if exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'transacoes_fatura_idx'
       and indexdef not like '%(fatura_id, usuario_id)%'
  ) then
    drop index public.transacoes_fatura_idx;
  end if;
end
$$;

create index if not exists transacoes_cartao_idx
  on public.transacoes (cartao_id, usuario_id) where cartao_id is not null;
create index if not exists transacoes_fatura_idx
  on public.transacoes (fatura_id, usuario_id) where fatura_id is not null;
