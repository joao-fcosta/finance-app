-- =====================================================================
-- FASE 6 — Remove criar_recorrencia (versão da FASE 2)
-- =====================================================================
--
-- A FASE 3 criou criar_recorrencia_v2 (com forma de pagamento e cartão)
-- e manteve a versão anterior só para o app funcionar antes de a FASE 3
-- ser aplicada. Todas as fases estão aplicadas e o app usa apenas a v2,
-- então a versão antiga sai: uma porta a menos exposta pela API.
--
-- Não altera dados. Idempotente.
-- =====================================================================

do $$
begin
  if to_regprocedure(
    'public.criar_recorrencia_v2(text, text, integer, numeric, text, integer, date, date, date, text, uuid)'
  ) is null then
    raise exception 'FASE 6: criar_recorrencia_v2 ausente. Aplique antes a migration da FASE 3.';
  end if;
end
$$;

drop function if exists public.criar_recorrencia(text, text, integer, numeric, text, integer, date, date, date);
