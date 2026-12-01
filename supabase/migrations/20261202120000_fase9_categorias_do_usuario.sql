-- =====================================================================
-- FASE 9 — Categorias cadastráveis por usuário (fim da regra 50/30/20)
-- =====================================================================
--
-- ANTES
--   categorias era uma tabela global com 3 linhas fixas (Necessidades 50%,
--   Estilo de vida 30%, Projetos e poupança 20%), igual para todos.
--
-- DEPOIS
--   Cada usuário tem as próprias categorias (só para despesas): cria,
--   renomeia, arquiva e exclui. Não há mais percentual ideal.
--
-- O QUE ESTA MIGRATION FAZ
--
--   1. categorias ganha usuario_id, ativa e created_at; percentual_ideal
--      sai (a regra 50/30/20 deixou de existir).
--   2. Dados existentes: cada usuário que tem lançamentos ou recorrências
--      recebe uma cópia das categorias globais (mesmos nomes), e os seus
--      registros passam a apontar para a cópia. Nada perde a categoria.
--      Depois, as linhas globais são removidas.
--   3. Nome único por usuário (sem diferenciar maiúsculas/acentos) e de 1
--      a 40 caracteres.
--   4. FKs compostas (categoria_id, usuario_id) em transacoes e
--      recorrencias: um usuário não consegue usar a categoria de outro.
--   5. RLS por operação, só para authenticated (padrão do projeto).
--   6. Funções:
--        criar_categorias_padrao()      categorias iniciais para quem não
--                                       tem nenhuma;
--        categorias_com_uso()           lista com a quantidade de usos;
--        excluir_categoria(id, destino) move lançamentos e recorrências
--                                       para outra categoria e exclui.
--
-- Aplicar via MCP (apply_migration) ou no SQL Editor entre BEGIN/COMMIT.
-- Idempotente.
-- =====================================================================

do $$
begin
  if to_regprocedure('public.buscar_lancamentos(text, integer[], integer)') is null then
    raise exception 'FASE 9: aplique antes a migration da FASE 8.';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Colunas
-- ---------------------------------------------------------------------
alter table public.categorias
  add column if not exists usuario_id uuid references auth.users (id),
  add column if not exists ativa boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

-- ---------------------------------------------------------------------
-- 2. Cópia das categorias globais para cada usuário com dados
-- ---------------------------------------------------------------------
do $$
declare
  u uuid;
  g record;
  v_nova integer;
begin
  if not exists (select 1 from public.categorias where usuario_id is null) then
    return; -- já migrado
  end if;

  for u in
    select usuario_id from public.transacoes where categoria_id is not null
    union
    select usuario_id from public.recorrencias where categoria_id is not null
  loop
    for g in select id, nome from public.categorias where usuario_id is null order by id loop
      insert into public.categorias (usuario_id, nome) values (u, g.nome) returning id into v_nova;
      update public.transacoes set categoria_id = v_nova where usuario_id = u and categoria_id = g.id;
      update public.recorrencias set categoria_id = v_nova where usuario_id = u and categoria_id = g.id;
    end loop;
  end loop;

  delete from public.categorias where usuario_id is null;
end
$$;

alter table public.categorias
  alter column usuario_id set not null,
  alter column usuario_id set default auth.uid(),
  alter column nome type varchar(40) using left(btrim(nome), 40),
  drop column if exists percentual_ideal;

-- ---------------------------------------------------------------------
-- 3. Restrições e índices
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'categorias_id_usuario_key') then
    alter table public.categorias add constraint categorias_id_usuario_key unique (id, usuario_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'categorias_nome_check') then
    alter table public.categorias add constraint categorias_nome_check
      check (length(btrim(nome)) between 1 and 40);
  end if;
end
$$;

-- Nome único por usuário, sem diferenciar maiúsculas e acentos.
create unique index if not exists categorias_usuario_nome_key
  on public.categorias (usuario_id, public.fase8_normalizar(btrim(nome)));

create index if not exists transacoes_categoria_idx
  on public.transacoes (categoria_id, usuario_id) where categoria_id is not null;
create index if not exists recorrencias_categoria_idx
  on public.recorrencias (categoria_id, usuario_id) where categoria_id is not null;

-- ---------------------------------------------------------------------
-- 4. FKs compostas (a categoria é do mesmo usuário do lançamento)
-- ---------------------------------------------------------------------
alter table public.transacoes drop constraint if exists transacoes_categoria_id_fkey;
alter table public.recorrencias drop constraint if exists recorrencias_categoria_id_fkey;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transacoes_categoria_usuario_fkey') then
    alter table public.transacoes add constraint transacoes_categoria_usuario_fkey
      foreign key (categoria_id, usuario_id) references public.categorias (id, usuario_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'recorrencias_categoria_usuario_fkey') then
    alter table public.recorrencias add constraint recorrencias_categoria_usuario_fkey
      foreign key (categoria_id, usuario_id) references public.categorias (id, usuario_id);
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 5. RLS e privilégios
-- ---------------------------------------------------------------------
drop policy if exists categorias_select_autenticados on public.categorias;

do $$
declare
  op text;
begin
  alter table public.categorias enable row level security;

  foreach op in array array['select', 'insert', 'update', 'delete'] loop
    if not exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = 'categorias' and policyname = 'categorias_' || op || '_proprias'
    ) then
      execute format(
        'create policy %I on public.categorias for %s to authenticated %s',
        'categorias_' || op || '_proprias', op,
        case op
          when 'insert' then 'with check ((select auth.uid()) = usuario_id)'
          when 'update' then 'using ((select auth.uid()) = usuario_id) with check ((select auth.uid()) = usuario_id)'
          else 'using ((select auth.uid()) = usuario_id)'
        end
      );
    end if;
  end loop;
end
$$;

revoke all on table public.categorias from anon, authenticated;
grant select, insert, update, delete on table public.categorias to authenticated;
revoke all on sequence public.categorias_id_seq from anon, authenticated;
grant usage, select on sequence public.categorias_id_seq to authenticated;

-- ---------------------------------------------------------------------
-- 6. Funções
-- ---------------------------------------------------------------------

-- Categorias iniciais, só para quem ainda não tem nenhuma. Idempotente.
create or replace function public.criar_categorias_padrao()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_qtd integer;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  if exists (select 1 from public.categorias where usuario_id = v_uid) then
    return 0;
  end if;

  insert into public.categorias (usuario_id, nome)
  select v_uid, nome
    from unnest(array['Moradia', 'Alimentação', 'Transporte', 'Saúde', 'Lazer', 'Educação', 'Outros']) as nome
  on conflict do nothing;

  get diagnostics v_qtd = row_count;
  return v_qtd;
end
$$;

-- Categorias do usuário com a quantidade de lançamentos e recorrências.
create or replace function public.categorias_com_uso()
returns table (id integer, nome text, ativa boolean, lancamentos integer, recorrencias integer)
language sql
stable
security invoker
set search_path = public
as $$
  select c.id, c.nome::text, c.ativa,
         (select count(*)::integer from public.transacoes t where t.categoria_id = c.id and t.usuario_id = c.usuario_id),
         (select count(*)::integer from public.recorrencias r where r.categoria_id = c.id and r.usuario_id = c.usuario_id)
    from public.categorias c
   where c.usuario_id = (select auth.uid())
   order by c.ativa desc, public.fase8_normalizar(c.nome)
$$;

-- Exclui a categoria. Se estiver em uso, move lançamentos e recorrências
-- para p_destino_id (obrigatório nesse caso). Retorna quantos movidos.
create or replace function public.excluir_categoria(p_categoria_id integer, p_destino_id integer)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_uso integer;
  v_movidos integer := 0;
  v_qtd integer;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  perform 1 from public.categorias where id = p_categoria_id and usuario_id = v_uid for update;
  if not found then
    raise exception 'Categoria não encontrada.' using errcode = 'P0002';
  end if;

  select (select count(*) from public.transacoes where categoria_id = p_categoria_id and usuario_id = v_uid)
       + (select count(*) from public.recorrencias where categoria_id = p_categoria_id and usuario_id = v_uid)
    into v_uso;

  if v_uso > 0 then
    if p_destino_id is null then
      raise exception 'Esta categoria está em uso. Escolha para qual categoria mover os lançamentos.' using errcode = '22023';
    end if;
    if p_destino_id = p_categoria_id then
      raise exception 'Escolha outra categoria para receber os lançamentos.' using errcode = '22023';
    end if;
    perform 1 from public.categorias where id = p_destino_id and usuario_id = v_uid;
    if not found then
      raise exception 'Categoria de destino não encontrada.' using errcode = 'P0002';
    end if;

    update public.transacoes set categoria_id = p_destino_id where categoria_id = p_categoria_id and usuario_id = v_uid;
    get diagnostics v_qtd = row_count;
    v_movidos := v_qtd;
    update public.recorrencias set categoria_id = p_destino_id where categoria_id = p_categoria_id and usuario_id = v_uid;
    get diagnostics v_qtd = row_count;
    v_movidos := v_movidos + v_qtd;
  end if;

  delete from public.categorias where id = p_categoria_id and usuario_id = v_uid;
  return v_movidos;
end
$$;

revoke all on function public.criar_categorias_padrao() from public, anon;
revoke all on function public.categorias_com_uso() from public, anon;
revoke all on function public.excluir_categoria(integer, integer) from public, anon;
grant execute on function public.criar_categorias_padrao() to authenticated;
grant execute on function public.categorias_com_uso() to authenticated;
grant execute on function public.excluir_categoria(integer, integer) to authenticated;
