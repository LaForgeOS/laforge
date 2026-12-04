-- A dollar balance, charged by the tokens each reply really used (2026-12-04)
--
-- Step 1 of "La Forge: billing by real tokens". This adds the tables and
-- functions; nothing calls them yet. Per-message billing (token_balances,
-- token_transactions, debit_pool) keeps running untouched until the switch,
-- and stays as history after it.
--
-- Money is kept in micros: 1,000,000 = $1, so a 0.005¢ reply is exact.
--
--   credit_balances      one row per user: balance_micros (everything the
--                        user has, holds included) and held_micros (what
--                        replies in progress have set aside). Available is
--                        balance - held.
--   credit_holds         what a reply or mission step set aside at send. It
--                        expires 30 minutes after it was made or last
--                        extended (extend_credit_hold, while a long reply
--                        streams); the sweep returns expired ones.
--   credit_transactions  the new ledger: a signed amount and, for a charge,
--                        the tokens in, out, cached and thinking, and searches.
--
-- Every function is the server's alone (service_role). Users read their own
-- balance and ledger rows.

-- ── Tables ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.credit_balances (
  user_id                   uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  balance_micros            bigint NOT NULL DEFAULT 0 CHECK (balance_micros >= 0),
  held_micros               bigint NOT NULL DEFAULT 0 CHECK (held_micros >= 0),
  lifetime_purchased_micros bigint NOT NULL DEFAULT 0 CHECK (lifetime_purchased_micros >= 0),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_balances_held_within_balance CHECK (held_micros <= balance_micros)
);

CREATE TABLE IF NOT EXISTS public.credit_holds (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  amount_micros bigint NOT NULL CHECK (amount_micros > 0),
  kind          text NOT NULL CHECK (kind IN ('reply', 'mission_step')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  settled_at    timestamptz,
  outcome       text CHECK (outcome IN ('charged', 'released', 'expired')),
  meta          jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT credit_holds_settled_has_outcome CHECK ((settled_at IS NULL) = (outcome IS NULL))
);
CREATE INDEX IF NOT EXISTS credit_holds_open_by_expiry ON public.credit_holds (expires_at) WHERE settled_at IS NULL;
CREATE INDEX IF NOT EXISTS credit_holds_open_by_user   ON public.credit_holds (user_id)    WHERE settled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  type                 text NOT NULL CHECK (type IN ('charge', 'topup', 'bonus', 'refund', 'conversion', 'adjustment')),
  amount_micros        bigint NOT NULL,          -- signed: + credit, - debit
  balance_after_micros bigint NOT NULL,
  model                text,
  tokens_in            integer CHECK (tokens_in >= 0),
  tokens_out           integer CHECK (tokens_out >= 0),
  tokens_cached        integer CHECK (tokens_cached >= 0),
  tokens_thinking      integer CHECK (tokens_thinking >= 0),
  searches             integer CHECK (searches >= 0),
  hold_id              uuid REFERENCES public.credit_holds (id) ON DELETE SET NULL,
  stripe_session_id    text,
  metadata             jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_transactions_by_user ON public.credit_transactions (user_id, created_at DESC);
-- A paid session is credited once, and a hold charged once.
CREATE UNIQUE INDEX IF NOT EXISTS credit_transactions_topup_once_per_session
  ON public.credit_transactions (stripe_session_id) WHERE type = 'topup' AND stripe_session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS credit_transactions_charge_once_per_hold
  ON public.credit_transactions (hold_id) WHERE type = 'charge' AND hold_id IS NOT NULL;

-- ── Row security ────────────────────────────────────────────────────
-- Users read their own balance and ledger; holds are the server's only.
-- No client writes anywhere.

ALTER TABLE public.credit_balances     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_holds        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credit_balances_read_own ON public.credit_balances;
CREATE POLICY credit_balances_read_own ON public.credit_balances
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS credit_transactions_read_own ON public.credit_transactions;
CREATE POLICY credit_transactions_read_own ON public.credit_transactions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.credit_balances, public.credit_holds, public.credit_transactions FROM anon, authenticated;
GRANT SELECT ON public.credit_balances, public.credit_transactions TO authenticated;
GRANT ALL ON public.credit_balances, public.credit_holds, public.credit_transactions TO service_role;

-- The two-step sign-in policy (20261201000000) on every table with row
-- security, these included.
DO $loop$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS mfa_required ON public.%I', t.relname);
    EXECUTE format(
      'CREATE POLICY mfa_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()))',
      t.relname
    );
  END LOOP;
END
$loop$;

-- The app watches its balance live, as it watches token_balances.
DO $rt$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'credit_balances') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.credit_balances;
  END IF;
END
$rt$;

-- ── Holds ───────────────────────────────────────────────────────────

-- Returns expired open holds to their balance. The caller holds the user's
-- balance row lock (credit_hold) or takes it per user (the sweep).
CREATE OR REPLACE FUNCTION public._credit_expire_holds(p_user_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_freed bigint;
BEGIN
  WITH gone AS (
    UPDATE credit_holds
       SET settled_at = now(), outcome = 'expired'
     WHERE user_id = p_user_id AND settled_at IS NULL AND expires_at <= now()
    RETURNING amount_micros
  )
  SELECT COALESCE(SUM(amount_micros), 0) INTO v_freed FROM gone;
  IF v_freed > 0 THEN
    UPDATE credit_balances SET held_micros = held_micros - v_freed, updated_at = now() WHERE user_id = p_user_id;
  END IF;
  RETURN v_freed;
END;
$$;

-- Sets aside up to p_max_micros of the user's available balance for a reply
-- or mission step, under the balance row's lock, so holds made at the same
-- time can never together pass the balance. No row when less than
-- p_min_micros is available: nice-ai then lowers the reply's output limit,
-- or refuses.
CREATE OR REPLACE FUNCTION public.credit_hold(
  p_user_id    uuid,
  p_max_micros bigint,
  p_min_micros bigint,
  p_kind       text,
  p_meta       jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (hold_id uuid, amount_micros bigint, available_after_micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance   bigint;
  v_held      bigint;
  v_available bigint;
  v_amount    bigint;
  v_id        uuid;
BEGIN
  IF p_max_micros IS NULL OR p_max_micros <= 0 OR p_min_micros IS NULL OR p_min_micros <= 0 OR p_min_micros > p_max_micros THEN
    RAISE EXCEPTION 'Hold amounts must be positive, the least no more than the most';
  END IF;

  SELECT b.balance_micros, b.held_micros INTO v_balance, v_held
    FROM credit_balances b WHERE b.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;  -- no balance, nothing to hold
  END IF;

  IF _credit_expire_holds(p_user_id) > 0 THEN
    SELECT b.held_micros INTO v_held FROM credit_balances b WHERE b.user_id = p_user_id;
  END IF;

  v_available := v_balance - v_held;
  IF v_available < p_min_micros THEN
    RETURN;
  END IF;
  v_amount := LEAST(p_max_micros, v_available);

  INSERT INTO credit_holds (user_id, amount_micros, kind, meta)
  VALUES (p_user_id, v_amount, p_kind, COALESCE(p_meta, '{}'::jsonb))
  RETURNING id INTO v_id;
  UPDATE credit_balances SET held_micros = held_micros + v_amount, updated_at = now() WHERE user_id = p_user_id;

  RETURN QUERY SELECT v_id, v_amount, v_available - v_amount;
END;
$$;

-- Keeps an open hold alive another 30 minutes, while its reply still
-- streams. False when it is settled or already expired.
CREATE OR REPLACE FUNCTION public.extend_credit_hold(p_hold_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH kept AS (
    UPDATE credit_holds SET expires_at = now() + interval '30 minutes'
     WHERE id = p_hold_id AND settled_at IS NULL AND expires_at > now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM kept);
$$;

-- Charges what a reply really cost, never more than its hold, and returns
-- the rest. Anything over the hold is noted on the ledger row (over_hold_micros)
-- to watch, not charged. A hold already settled, expired or unknown: nothing
-- happens (charged_micros null).
CREATE OR REPLACE FUNCTION public.credit_settle(
  p_hold_id         uuid,
  p_charge_micros   bigint,
  p_model           text    DEFAULT NULL,
  p_tokens_in       integer DEFAULT NULL,
  p_tokens_out      integer DEFAULT NULL,
  p_tokens_cached   integer DEFAULT NULL,
  p_tokens_thinking integer DEFAULT NULL,
  p_searches        integer DEFAULT NULL,
  p_metadata        jsonb   DEFAULT '{}'::jsonb
) RETURNS TABLE (charged_micros bigint, balance_after_micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user   uuid;
  v_hold   credit_holds%ROWTYPE;
  v_charge bigint;
  v_after  bigint;
  v_meta   jsonb := COALESCE(p_metadata, '{}'::jsonb);
BEGIN
  IF p_charge_micros IS NULL OR p_charge_micros < 0 THEN
    RAISE EXCEPTION 'A charge cannot be negative';
  END IF;

  -- The balance row first, as credit_hold takes it, then the hold.
  SELECT h.user_id INTO v_user FROM credit_holds h WHERE h.id = p_hold_id;
  IF v_user IS NULL THEN RETURN QUERY SELECT NULL::bigint, NULL::bigint; RETURN; END IF;
  PERFORM 1 FROM credit_balances b WHERE b.user_id = v_user FOR UPDATE;
  SELECT * INTO v_hold FROM credit_holds h WHERE h.id = p_hold_id FOR UPDATE;
  IF v_hold.settled_at IS NOT NULL OR v_hold.expires_at <= now() THEN
    RETURN QUERY SELECT NULL::bigint, NULL::bigint;
    RETURN;
  END IF;

  v_charge := LEAST(p_charge_micros, v_hold.amount_micros);
  IF p_charge_micros > v_hold.amount_micros THEN
    v_meta := v_meta || jsonb_build_object('over_hold_micros', p_charge_micros - v_hold.amount_micros);
  END IF;

  UPDATE credit_holds SET settled_at = now(), outcome = 'charged' WHERE id = p_hold_id;
  UPDATE credit_balances
     SET balance_micros = balance_micros - v_charge,
         held_micros    = held_micros - v_hold.amount_micros,
         updated_at     = now()
   WHERE user_id = v_user
  RETURNING balance_micros INTO v_after;

  INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, model,
                                   tokens_in, tokens_out, tokens_cached, tokens_thinking, searches, hold_id, metadata)
  VALUES (v_user, 'charge', -v_charge, v_after, p_model,
          p_tokens_in, p_tokens_out, p_tokens_cached, p_tokens_thinking, p_searches, p_hold_id, v_meta);

  RETURN QUERY SELECT v_charge, v_after;
END;
$$;

-- Returns a hold whole: a reply that failed before any text. False when it
-- was already settled or unknown (an expired one is returned now, as the
-- sweep would).
CREATE OR REPLACE FUNCTION public.credit_release(p_hold_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  v_hold credit_holds%ROWTYPE;
BEGIN
  SELECT h.user_id INTO v_user FROM credit_holds h WHERE h.id = p_hold_id;
  IF v_user IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM credit_balances b WHERE b.user_id = v_user FOR UPDATE;
  SELECT * INTO v_hold FROM credit_holds h WHERE h.id = p_hold_id FOR UPDATE;
  IF v_hold.settled_at IS NOT NULL THEN RETURN false; END IF;

  UPDATE credit_holds SET settled_at = now(), outcome = CASE WHEN expires_at <= now() THEN 'expired' ELSE 'released' END WHERE id = p_hold_id;
  UPDATE credit_balances SET held_micros = held_micros - v_hold.amount_micros, updated_at = now() WHERE user_id = v_user;
  RETURN true;
END;
$$;

-- The sweep: every user's expired holds back to their balance. Returns how
-- many users it touched.
CREATE OR REPLACE FUNCTION public.release_expired_credit_holds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u uuid;
  n integer := 0;
BEGIN
  FOR u IN SELECT DISTINCT user_id FROM credit_holds WHERE settled_at IS NULL AND expires_at <= now() LOOP
    PERFORM 1 FROM credit_balances WHERE user_id = u FOR UPDATE;
    IF _credit_expire_holds(u) > 0 THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$$;

-- ── Purchases ───────────────────────────────────────────────────────

-- Credits a paid session once: what was paid, and the volume bonus as its
-- own row. credited = false when the session was already credited.
CREATE OR REPLACE FUNCTION public.credit_topup(
  p_user_id      uuid,
  p_session_id   text,
  p_paid_micros  bigint,
  p_bonus_micros bigint DEFAULT 0,
  p_metadata     jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (credited boolean, balance_after_micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_after bigint;
BEGIN
  IF p_paid_micros IS NULL OR p_paid_micros <= 0 OR p_bonus_micros IS NULL OR p_bonus_micros < 0 THEN
    RAISE EXCEPTION 'The amount paid must be positive and the bonus not negative';
  END IF;
  IF p_session_id IS NULL OR p_session_id = '' THEN
    RAISE EXCEPTION 'A session id is required';
  END IF;

  INSERT INTO credit_balances (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM credit_balances WHERE user_id = p_user_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM credit_transactions WHERE stripe_session_id = p_session_id AND type = 'topup') THEN
    RETURN QUERY SELECT false, NULL::bigint;
    RETURN;
  END IF;

  UPDATE credit_balances
     SET balance_micros = balance_micros + p_paid_micros,
         lifetime_purchased_micros = lifetime_purchased_micros + p_paid_micros,
         updated_at = now()
   WHERE user_id = p_user_id
  RETURNING balance_micros INTO v_after;
  INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, stripe_session_id, metadata)
  VALUES (p_user_id, 'topup', p_paid_micros, v_after, p_session_id, COALESCE(p_metadata, '{}'::jsonb));

  IF p_bonus_micros > 0 THEN
    UPDATE credit_balances SET balance_micros = balance_micros + p_bonus_micros, updated_at = now()
     WHERE user_id = p_user_id
    RETURNING balance_micros INTO v_after;
    INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, stripe_session_id, metadata)
    VALUES (p_user_id, 'bonus', p_bonus_micros, v_after, p_session_id, COALESCE(p_metadata, '{}'::jsonb));
  END IF;

  RETURN QUERY SELECT true, v_after;
END;
$$;

-- Takes back what a refund or dispute covers: p_ratio of what the session
-- credited (paid and bonus), less what earlier refunds for it covered. It
-- takes only what is available (not what replies in progress hold); the row
-- notes what it couldn't take back. covers_micros on each refund row is what
-- that refund accounted for, so partial refunds net against each other.
CREATE OR REPLACE FUNCTION public.reverse_credit_topup(
  p_user_id    uuid,
  p_session_id text,
  p_ratio      numeric,
  p_metadata   jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (debited_micros bigint, balance_after_micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance bigint;
  v_held    bigint;
  v_granted bigint;
  v_paid    bigint;
  v_already bigint;
  v_covers  bigint;
  v_take    bigint;
  v_after   bigint;
BEGIN
  IF p_ratio IS NULL OR p_ratio < 0 OR p_ratio > 1 THEN
    RAISE EXCEPTION 'Ratio must be between 0 and 1';
  END IF;

  SELECT balance_micros, held_micros INTO v_balance, v_held
    FROM credit_balances WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 0::bigint, NULL::bigint; RETURN; END IF;

  SELECT COALESCE(SUM(amount_micros) FILTER (WHERE type IN ('topup', 'bonus')), 0),
         COALESCE(SUM(amount_micros) FILTER (WHERE type = 'topup'), 0),
         COALESCE(SUM((metadata->>'covers_micros')::bigint) FILTER (WHERE type = 'refund'), 0)
    INTO v_granted, v_paid, v_already
    FROM credit_transactions WHERE user_id = p_user_id AND stripe_session_id = p_session_id;

  v_covers := GREATEST(ROUND(v_granted * p_ratio)::bigint - v_already, 0);
  IF v_covers = 0 THEN RETURN QUERY SELECT 0::bigint, NULL::bigint; RETURN; END IF;
  v_take := LEAST(v_covers, v_balance - v_held);

  UPDATE credit_balances
     SET balance_micros = balance_micros - v_take,
         lifetime_purchased_micros = GREATEST(lifetime_purchased_micros
           - CASE WHEN v_granted > 0 THEN ROUND(v_covers::numeric * v_paid / v_granted)::bigint ELSE 0 END, 0),
         updated_at = now()
   WHERE user_id = p_user_id
  RETURNING balance_micros INTO v_after;

  INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, stripe_session_id, metadata)
  VALUES (p_user_id, 'refund', -v_take, v_after, p_session_id,
          COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('covers_micros', v_covers)
            || CASE WHEN v_take < v_covers THEN jsonb_build_object('not_taken_micros', v_covers - v_take) ELSE '{}'::jsonb END);

  RETURN QUERY SELECT v_take, v_after;
END;
$$;

-- ── The one-time conversion (run at the switch, not here) ───────────
--
-- Each user's remaining tokens become dollars: as many as they paid for at
-- their average paid rate (cents over tokens across their purchases, net of
-- refunds), the rest at p_default_cents a token. A purchase's cents are its
-- metadata.cents (stripe-tokens checkouts), else the sum of p_pack_cents
-- for its metadata.price_ids (old pack links: pass { "<price id>": cents }).
-- A purchase neither prices counts as unpaid. Runs once: it refuses if any
-- conversion row exists. token_balances is left as it is.
CREATE OR REPLACE FUNCTION public.convert_token_balances(
  p_pack_cents    jsonb   DEFAULT '{}'::jsonb,
  p_default_cents numeric DEFAULT 2
) RETURNS TABLE (users integer, tokens bigint, micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r         record;
  v_users   integer := 0;
  v_tokens  bigint := 0;
  v_micros  bigint := 0;
  v_paid_t  numeric;
  v_paid_c  numeric;
  v_part    numeric;
  v_amount  bigint;
  v_after   bigint;
BEGIN
  IF p_default_cents IS NULL OR p_default_cents < 0 THEN
    RAISE EXCEPTION 'The default rate cannot be negative';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('convert_token_balances'));
  IF EXISTS (SELECT 1 FROM credit_transactions WHERE type = 'conversion') THEN
    RAISE EXCEPTION 'Token balances were already converted';
  END IF;

  FOR r IN
    SELECT tb.user_id,
           (GREATEST(COALESCE((tb.pools->'standard'->>'allowance')::numeric, 0) - COALESCE((tb.pools->'standard'->>'used')::numeric, 0), 0)
             + COALESCE((tb.pools->'standard'->>'purchased')::numeric, 0))::bigint AS left_tokens
      FROM token_balances tb
  LOOP
    CONTINUE WHEN r.left_tokens <= 0;

    -- Each purchase, net of its refunds, with what it cost.
    SELECT COALESCE(SUM(net_tokens), 0), COALESCE(SUM(net_cents), 0) INTO v_paid_t, v_paid_c
      FROM (
        SELECT t.amount::numeric - COALESCE(rf.refunded, 0) AS net_tokens,
               pc.cents * (t.amount::numeric - COALESCE(rf.refunded, 0)) / NULLIF(t.amount, 0) AS net_cents
          FROM token_transactions t
          LEFT JOIN LATERAL (
            SELECT SUM(ABS(x.amount))::numeric AS refunded FROM token_transactions x
             WHERE x.user_id = t.user_id AND x.type = 'refund' AND x.stripe_session_id = t.stripe_session_id
          ) rf ON t.stripe_session_id IS NOT NULL
          CROSS JOIN LATERAL (
            SELECT COALESCE(
              (t.metadata->>'cents')::numeric,
              (SELECT SUM((p_pack_cents->>pid)::numeric) FROM jsonb_array_elements_text(
                 CASE WHEN jsonb_typeof(t.metadata->'price_ids') = 'array' THEN t.metadata->'price_ids' ELSE '[]'::jsonb END) pid
               HAVING bool_and(p_pack_cents ? pid))
            ) AS cents
          ) pc
         WHERE t.user_id = r.user_id AND t.type = 'topup' AND t.amount > 0 AND pc.cents IS NOT NULL
      ) s
     WHERE s.net_tokens > 0;

    v_part := LEAST(r.left_tokens::numeric, v_paid_t);
    v_amount := ROUND(
      (CASE WHEN v_paid_t > 0 THEN v_part * (v_paid_c / v_paid_t) ELSE 0 END
       + (r.left_tokens - v_part) * p_default_cents) * 10000)::bigint;  -- 1¢ = 10,000 micros
    CONTINUE WHEN v_amount <= 0;

    INSERT INTO credit_balances (user_id) VALUES (r.user_id) ON CONFLICT (user_id) DO NOTHING;
    UPDATE credit_balances SET balance_micros = balance_micros + v_amount, updated_at = now()
     WHERE user_id = r.user_id
    RETURNING balance_micros INTO v_after;
    INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, metadata)
    VALUES (r.user_id, 'conversion', v_amount, v_after, jsonb_build_object(
      'tokens', r.left_tokens, 'paid_tokens', v_part,
      'paid_cents_per_token', CASE WHEN v_paid_t > 0 THEN round(v_paid_c / v_paid_t, 4) END,
      'default_cents_per_token', p_default_cents));

    v_users := v_users + 1;
    v_tokens := v_tokens + r.left_tokens;
    v_micros := v_micros + v_amount;
  END LOOP;

  RETURN QUERY SELECT v_users, v_tokens, v_micros;
END;
$$;

-- ── Access: the server's alone ──────────────────────────────────────

DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public._credit_expire_holds(uuid)',
    'public.credit_hold(uuid,bigint,bigint,text,jsonb)',
    'public.extend_credit_hold(uuid)',
    'public.credit_settle(uuid,bigint,text,integer,integer,integer,integer,integer,jsonb)',
    'public.credit_release(uuid)',
    'public.release_expired_credit_holds()',
    'public.credit_topup(uuid,text,bigint,bigint,jsonb)',
    'public.reverse_credit_topup(uuid,text,numeric,jsonb)',
    'public.convert_token_balances(jsonb,numeric)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    ASSERT NOT has_function_privilege('anon', f, 'EXECUTE'), 'anon can run ' || f;
    ASSERT NOT has_function_privilege('authenticated', f, 'EXECUTE'), 'authenticated can run ' || f;
    ASSERT has_function_privilege('service_role', f, 'EXECUTE'), 'service_role cannot run ' || f;
  END LOOP;
END
$grants$;

-- ── The sweep, every 5 minutes ──────────────────────────────────────

DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'release_expired_credit_holds') THEN
    PERFORM cron.unschedule('release_expired_credit_holds');
  END IF;
  PERFORM cron.schedule('release_expired_credit_holds', '*/5 * * * *', 'SELECT public.release_expired_credit_holds()');
END
$cron$;

-- ── Checks (fail the migration, and roll it back, if one doesn't hold) ──

DO $check$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO missing
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relrowsecurity
    AND NOT EXISTS (
      SELECT 1 FROM pg_policy p
      WHERE p.polrelid = c.oid AND p.polname = 'mfa_required' AND NOT p.polpermissive
    );
  ASSERT missing IS NULL, 'tables with row security but no mfa_required policy: ' || missing;
  ASSERT NOT has_table_privilege('authenticated', 'public.credit_holds', 'SELECT'), 'users can read holds';
  ASSERT NOT has_table_privilege('authenticated', 'public.credit_balances', 'UPDATE'), 'users can write their balance';
  ASSERT NOT has_table_privilege('authenticated', 'public.credit_transactions', 'INSERT'), 'users can write the ledger';
END
$check$;

-- The functions on a throwaway user, inside a block whose changes are undone.
DO $smoke$
DECLARE
  u  uuid := gen_random_uuid();
  h1 uuid; h2 uuid; h3 uuid;
  a  bigint;
  r  record;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, aud, role, email) VALUES (u, 'authenticated', 'authenticated', 'credit-smoke-' || u || '@example.invalid');

    -- A purchase with its bonus, once.
    SELECT * INTO r FROM credit_topup(u, 'cs_smoke_' || u, 25000000, 2500000, '{}');
    ASSERT r.credited AND r.balance_after_micros = 27500000, 'topup with bonus';
    SELECT * INTO r FROM credit_topup(u, 'cs_smoke_' || u, 25000000, 2500000, '{}');
    ASSERT NOT r.credited, 'a session credited twice';

    -- Holds never pass what is available together.
    SELECT hold_id, amount_micros INTO h1, a FROM credit_hold(u, 20000000, 1000, 'reply');
    ASSERT a = 20000000, 'first hold';
    SELECT hold_id, amount_micros INTO h2, a FROM credit_hold(u, 20000000, 1000, 'reply');
    ASSERT a = 7500000, 'second hold takes only what is left';
    SELECT hold_id INTO h3 FROM credit_hold(u, 20000000, 1000, 'reply');
    ASSERT h3 IS NULL, 'a hold with nothing left';

    -- A charge never passes its hold, and the excess is noted.
    SELECT * INTO r FROM credit_settle(h2, 9000000, 'm', 100, 50);
    ASSERT r.charged_micros = 7500000 AND r.balance_after_micros = 20000000, 'charge capped at the hold';
    ASSERT (SELECT (metadata->>'over_hold_micros')::bigint FROM credit_transactions WHERE hold_id = h2) = 1500000, 'over-hold noted';
    SELECT * INTO r FROM credit_settle(h2, 100, 'm');
    ASSERT r.charged_micros IS NULL, 'a hold charged twice';
    ASSERT NOT credit_release(h2), 'a charged hold released';

    -- A release returns the hold whole, once.
    ASSERT credit_release(h1), 'release';
    ASSERT NOT credit_release(h1), 'a hold released twice';
    ASSERT (SELECT held_micros FROM credit_balances WHERE user_id = u) = 0, 'nothing held after release';

    -- Extending, expiring and the sweep.
    SELECT hold_id INTO h3 FROM credit_hold(u, 1000000, 1000, 'mission_step');
    ASSERT extend_credit_hold(h3), 'extend an open hold';
    UPDATE credit_holds SET expires_at = now() - interval '1 second' WHERE id = h3;
    ASSERT NOT extend_credit_hold(h3), 'extend an expired hold';
    SELECT * INTO r FROM credit_settle(h3, 100);
    ASSERT r.charged_micros IS NULL, 'charge an expired hold';
    ASSERT release_expired_credit_holds() = 1, 'sweep';
    ASSERT (SELECT outcome FROM credit_holds WHERE id = h3) = 'expired', 'swept hold marked';
    ASSERT (SELECT held_micros FROM credit_balances WHERE user_id = u) = 0, 'nothing held after the sweep';

    -- A refund takes back its share once.
    SELECT * INTO r FROM reverse_credit_topup(u, 'cs_smoke_' || u, 0.5);
    ASSERT r.debited_micros = 13750000 AND r.balance_after_micros = 6250000, 'half refund';
    SELECT * INTO r FROM reverse_credit_topup(u, 'cs_smoke_' || u, 0.5);
    ASSERT r.debited_micros = 0, 'the same refund twice';

    RAISE EXCEPTION 'credit_smoke_ok';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'credit_smoke_ok' THEN RAISE; END IF;
  END;
END
$smoke$;
