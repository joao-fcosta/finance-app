-- =====================================================================
-- FASE 7 — Painel em uma única chamada
-- =====================================================================
--
-- MOTIVO
--
--   O painel fazia duas idas ao banco em sequência: gerar_ocorrencias
--   (precisa terminar antes, pois as leituras incluem o que foi gerado)
--   e, depois, três leituras em paralelo. Esta função faz tudo em uma
--   chamada, na mesma transação.
--
-- O QUE ESTA MIGRATION FAZ
--
--   Cria carregar_painel(...), que:
--     1. gera as ocorrências recorrentes que faltam até p_gerar_ate
--        (mesma função gerar_ocorrencias). Se a geração falhar, registra
--        um aviso e segue: as leituras dos dados existentes continuam,
--        como já acontecia no app;
--     2. devolve um jsonb com:
--          transacoes  transações do mês p_mes (mais recentes primeiro);
--          faturas     resumo_faturas(p_faturas_inicio, p_faturas_fim);
--          pendentes   despesas fora do cartão, pendentes ou sem status,
--                      de p_pendentes_inicio a p_pendentes_fim.
--   As datas e janelas (hoje no fuso de Brasília, meses de cada lista)
--   continuam calculadas no app e chegam como parâmetros.
--   SECURITY INVOKER: o RLS continua valendo, e a função também filtra
--   por auth.uid().
--
-- O QUE ESTA MIGRATION NÃO FAZ
--
--   - Não altera dados, tabelas nem funções existentes.
--
-- Aplicar via MCP (apply_migration) ou no SQL Editor entre BEGIN/COMMIT.
-- Idempotente.
-- =====================================================================

do $$
begin
  if to_regprocedure('public.resumo_faturas(text, text)') is null then
    raise exception 'FASE 7: aplique antes a migration da FASE 5 (resumo_faturas ausente).';
  end if;
end
$$;

create or replace function public.carregar_painel(
  p_mes text,
  p_gerar_ate date,
  p_faturas_inicio text,
  p_faturas_fim text,
  p_pendentes_inicio text,
  p_pendentes_fim text
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_formato constant text := '^\d{4}-(0[1-9]|1[0-2])$';
  v_transacoes jsonb;
  v_faturas jsonb;
  v_pendentes jsonb;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  -- (coalesce: com NULL a comparação daria NULL e passaria.)
  if exists (
    select 1
      from unnest(array[p_mes, p_faturas_inicio, p_faturas_fim, p_pendentes_inicio, p_pendentes_fim]) m
     where coalesce(m, '') !~ v_formato
  ) then
    raise exception 'Mês de referência inválido.' using errcode = '22023';
  end if;

  if p_gerar_ate is null then
    raise exception 'Informe a data limite.' using errcode = '22023';
  end if;

  -- 1. Ocorrências recorrentes (em subtransação: uma falha não impede
  --    as leituras).
  begin
    perform public.gerar_ocorrencias(p_gerar_ate);
  exception when others then
    raise warning 'carregar_painel: falha ao gerar ocorrências: % (%)', sqlerrm, sqlstate;
  end;

  -- 2. Leituras
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb)
    into v_transacoes
    from (
      select id, nome, mes_referencia, valor_estimado, valor_real, tipo, categoria_id,
             parcelamento_id, numero_parcela, created_at,
             status_pagamento, pago_em, recorrencia_id, data_vencimento,
             forma_pagamento, cartao_id, fatura_id, data_compra
        from public.transacoes
       where usuario_id = v_uid and mes_referencia = p_mes
    ) t;

  select coalesce(jsonb_agg(to_jsonb(f) order by f.mes_referencia, f.cartao_id), '[]'::jsonb)
    into v_faturas
    from public.resumo_faturas(p_faturas_inicio, p_faturas_fim) f;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.mes_referencia, p.id), '[]'::jsonb)
    into v_pendentes
    from (
      select id, nome, tipo, valor_estimado, valor_real, mes_referencia, categoria_id,
             status_pagamento, data_vencimento, fatura_id, recorrencia_id, parcelamento_id
        from public.transacoes
       where usuario_id = v_uid
         and tipo = 'despesa'
         and fatura_id is null
         and (status_pagamento is null or status_pagamento = 'pendente')
         and mes_referencia between p_pendentes_inicio and p_pendentes_fim
    ) p;

  return jsonb_build_object(
    'transacoes', v_transacoes,
    'faturas', v_faturas,
    'pendentes', v_pendentes
  );
end
$$;

revoke all on function public.carregar_painel(text, date, text, text, text, text) from public, anon;
grant execute on function public.carregar_painel(text, date, text, text, text, text) to authenticated;
