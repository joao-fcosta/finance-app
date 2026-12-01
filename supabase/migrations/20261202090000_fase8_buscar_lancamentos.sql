-- =====================================================================
-- FASE 8 — Busca de lançamentos em todos os meses
-- =====================================================================
--
-- Cria buscar_lancamentos(p_texto, p_categorias, p_limite): procura no
-- nome dos lançamentos do usuário, em todos os meses, sem diferenciar
-- maiúsculas nem acentos (mesma regra da busca do mês no app). O app
-- passa também as categorias cujo nome combina com o texto.
--
-- Os acentos são removidos com translate() (português), sem depender da
-- extensão unaccent. SECURITY INVOKER: o RLS continua valendo, e a
-- função também filtra por auth.uid().
--
-- Não altera dados, tabelas nem funções existentes. Idempotente.
-- =====================================================================

-- Minúsculas e sem acentos.
create or replace function public.fase8_normalizar(p_texto text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(translate(coalesce(p_texto, ''), 'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ', 'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
$$;

create or replace function public.buscar_lancamentos(
  p_texto text,
  p_categorias integer[] default '{}',
  p_limite integer default 50
)
returns table (
  id uuid,
  nome text,
  tipo text,
  mes_referencia text,
  valor_estimado numeric,
  valor_real numeric,
  categoria_id integer,
  status_pagamento text,
  data_vencimento date,
  fatura_id uuid,
  parcelamento_id uuid,
  recorrencia_id uuid
)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_busca text := btrim(public.fase8_normalizar(p_texto));
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  if length(v_busca) < 2 or length(v_busca) > 100 then
    raise exception 'Digite de 2 a 100 caracteres para buscar.' using errcode = '22023';
  end if;

  if p_limite is null or p_limite < 1 or p_limite > 200 then
    raise exception 'Limite de resultados inválido.' using errcode = '22023';
  end if;

  -- strpos em vez de LIKE: % e _ digitados não viram curingas.
  return query
    select t.id, t.nome::text, t.tipo::text, t.mes_referencia::text, t.valor_estimado, t.valor_real,
           t.categoria_id, t.status_pagamento, t.data_vencimento, t.fatura_id, t.parcelamento_id, t.recorrencia_id
      from public.transacoes t
     where t.usuario_id = v_uid
       and (strpos(public.fase8_normalizar(t.nome), v_busca) > 0
            or t.categoria_id = any(coalesce(p_categorias, '{}')))
     order by t.mes_referencia desc, t.created_at desc, t.id
     limit p_limite;
end
$$;

revoke all on function public.fase8_normalizar(text) from public, anon;
revoke all on function public.buscar_lancamentos(text, integer[], integer) from public, anon;
grant execute on function public.fase8_normalizar(text) to authenticated;
grant execute on function public.buscar_lancamentos(text, integer[], integer) to authenticated;
