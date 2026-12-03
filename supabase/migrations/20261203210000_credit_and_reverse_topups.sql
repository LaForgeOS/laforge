-- Token purchases credit and reverse atomically (2026-12-03)
--
-- stripe-webhook used to read the whole token_balances.pools, change it in
-- the function and upsert it back, then write the ledger row. Two writes, no
-- lock: a crash between them lost or doubled a credit, and a debit_pool
-- landing in between was erased. These functions do each step in one
-- transaction under the row lock debit_pool takes, so a purchase is credited
-- exactly once and nothing else on the balance is overwritten.
--
-- One balance (20261203200000): every credit and refund is the `standard`
-- pool's `purchased`.

-- One topup row per checkout session: the second credit for a session is
-- refused even if two webhook events race. Fails loudly if a session already
-- has two (there have been no paying customers; check first with
--   SELECT stripe_session_id, count(*) FROM token_transactions
--    WHERE type = 'topup' AND stripe_session_id IS NOT NULL
--    GROUP BY 1 HAVING count(*) > 1;).
CREATE UNIQUE INDEX IF NOT EXISTS token_transactions_topup_once_per_session
  ON public.token_transactions (stripe_session_id)
  WHERE type = 'topup' AND stripe_session_id IS NOT NULL;

-- Credit `p_tokens` for a paid session, once. Returns credited = false when
-- the session was already credited.
CREATE OR REPLACE FUNCTION public.credit_topup(
  p_user_id    uuid,
  p_session_id text,
  p_tokens     integer,
  p_metadata   jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (credited boolean, balance_after bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pools     jsonb;
  v_allowance bigint;
  v_used      bigint;
  v_purchased bigint;
  v_after     bigint;
BEGIN
  IF p_tokens IS NULL OR p_tokens <= 0 THEN
    RAISE EXCEPTION 'Tokens must be positive';
  END IF;
  IF p_session_id IS NULL OR p_session_id = '' THEN
    RAISE EXCEPTION 'A session id is required';
  END IF;

  -- A first purchase may come before the user has a balance row.
  -- Same columns stripe-webhook's upsert has always written for a new user.
  INSERT INTO token_balances (user_id, pools, lifetime_purchased, updated_at)
  VALUES (p_user_id,
          '{"standard":{"allowance":0,"used":0,"purchased":0},"claude":{"allowance":0,"used":0,"purchased":0},"premium":{"allowance":0,"used":0,"purchased":0}}'::jsonb,
          0, now())
  ON CONFLICT (user_id) DO NOTHING;

  SELECT pools INTO v_pools FROM token_balances WHERE user_id = p_user_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM token_transactions
              WHERE user_id = p_user_id AND stripe_session_id = p_session_id AND type = 'topup') THEN
    RETURN QUERY SELECT false, NULL::bigint;
    RETURN;
  END IF;

  v_allowance := COALESCE((v_pools->'standard'->>'allowance')::bigint, 0);
  v_used      := COALESCE((v_pools->'standard'->>'used')::bigint, 0);
  v_purchased := COALESCE((v_pools->'standard'->>'purchased')::bigint, 0) + p_tokens;
  v_after     := GREATEST(v_allowance - v_used, 0) + v_purchased;

  UPDATE token_balances
     SET pools = jsonb_set(pools, '{standard,purchased}', to_jsonb(v_purchased)),
         lifetime_purchased = COALESCE(lifetime_purchased, 0) + p_tokens,
         updated_at = now()
   WHERE user_id = p_user_id;

  INSERT INTO token_transactions (user_id, type, pool, amount, balance_after, model, stripe_session_id, metadata)
  VALUES (p_user_id, 'topup', 'standard', p_tokens, v_after, NULL, p_session_id, COALESCE(p_metadata, '{}'::jsonb));

  RETURN QUERY SELECT true, v_after;
END;
$$;

-- Take back what a refund or dispute covers: `p_ratio` of what the session
-- actually credited (its topup rows), less every refund already taken for
-- it. Never more than was credited; a session never credited takes nothing.
CREATE OR REPLACE FUNCTION public.reverse_topup(
  p_user_id    uuid,
  p_session_id text,
  p_ratio      numeric,
  p_metadata   jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (debited bigint, balance_after bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pools     jsonb;
  v_granted   bigint;
  v_already   bigint;
  v_debit     bigint;
  v_allowance bigint;
  v_used      bigint;
  v_purchased bigint;
  v_after     bigint;
  v_held      bigint;
BEGIN
  IF p_ratio IS NULL OR p_ratio < 0 OR p_ratio > 1 THEN
    RAISE EXCEPTION 'Ratio must be between 0 and 1';
  END IF;

  SELECT pools INTO v_pools FROM token_balances WHERE user_id = p_user_id FOR UPDATE;
  IF v_pools IS NULL THEN
    RETURN QUERY SELECT 0::bigint, NULL::bigint;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(ABS(amount)), 0) INTO v_granted FROM token_transactions
   WHERE user_id = p_user_id AND stripe_session_id = p_session_id AND type = 'topup';
  SELECT COALESCE(SUM(ABS(amount)), 0) INTO v_already FROM token_transactions
   WHERE user_id = p_user_id AND stripe_session_id = p_session_id AND type = 'refund';

  v_debit := GREATEST(ROUND(v_granted * p_ratio)::bigint - v_already, 0);
  IF v_debit = 0 THEN
    RETURN QUERY SELECT 0::bigint, NULL::bigint;
    RETURN;
  END IF;

  v_allowance := COALESCE((v_pools->'standard'->>'allowance')::bigint, 0);
  v_used      := COALESCE((v_pools->'standard'->>'used')::bigint, 0);
  v_held      := COALESCE((v_pools->'standard'->>'purchased')::bigint, 0);
  v_purchased := GREATEST(v_held - v_debit, 0);
  v_after     := GREATEST(v_allowance - v_used, 0) + v_purchased;

  UPDATE token_balances
     SET pools = jsonb_set(pools, '{standard,purchased}', to_jsonb(v_purchased)),
         lifetime_purchased = GREATEST(COALESCE(lifetime_purchased, 0) - v_debit, 0),
         updated_at = now()
   WHERE user_id = p_user_id;

  INSERT INTO token_transactions (user_id, type, pool, amount, balance_after, model, stripe_session_id, metadata)
  -- The row records what the refund covers (so a later partial refund nets
  -- against it); if some of those tokens were already spent, metadata says
  -- how many the balance couldn't give back.
  VALUES (p_user_id, 'refund', 'standard', v_debit, v_after, NULL, p_session_id,
          COALESCE(p_metadata, '{}'::jsonb) || CASE WHEN v_held < v_debit
            THEN jsonb_build_object('already_spent', v_debit - v_held) ELSE '{}'::jsonb END);

  RETURN QUERY SELECT v_debit, v_after;
END;
$$;

-- The webhook (service role) alone may call them.
REVOKE EXECUTE ON FUNCTION public.credit_topup(uuid, text, integer, jsonb)  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reverse_topup(uuid, text, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.credit_topup(uuid, text, integer, jsonb)  TO service_role;
GRANT  EXECUTE ON FUNCTION public.reverse_topup(uuid, text, numeric, jsonb) TO service_role;

DO $smoke$
BEGIN
  ASSERT NOT has_function_privilege('anon',          'public.credit_topup(uuid,text,integer,jsonb)', 'EXECUTE'),  'anon can credit_topup';
  ASSERT NOT has_function_privilege('authenticated', 'public.credit_topup(uuid,text,integer,jsonb)', 'EXECUTE'),  'authenticated can credit_topup';
  ASSERT NOT has_function_privilege('anon',          'public.reverse_topup(uuid,text,numeric,jsonb)', 'EXECUTE'), 'anon can reverse_topup';
  ASSERT NOT has_function_privilege('authenticated', 'public.reverse_topup(uuid,text,numeric,jsonb)', 'EXECUTE'), 'authenticated can reverse_topup';
  ASSERT has_function_privilege('service_role', 'public.credit_topup(uuid,text,integer,jsonb)', 'EXECUTE'),  'service_role lost credit_topup';
  ASSERT has_function_privilege('service_role', 'public.reverse_topup(uuid,text,numeric,jsonb)', 'EXECUTE'), 'service_role lost reverse_topup';
END
$smoke$;
