-- One token balance (2026-12-03)
--
-- La Forge drops Pro and the Claude and Premium add-ons for token packs: every
-- paid model now draws on one balance, the `standard` pool, and nice-ai reads
-- no subscription. This folds what is left in every pool into standard's
-- `purchased` (which never expires) and empties the allowance fields, so no
-- token anyone holds is lost and nothing refills monthly.
--
-- The pool keys stay (token_balances_pools_shape requires all three), and so
-- do the identifiers: `standard` is simply the balance now.
--
-- Safe: Stripe holds no active subscriptions (all eight are cancelled tests),
-- so no allowance is still being paid for.

DO $$
DECLARE
  before_total numeric;
  after_total  numeric;
BEGIN
  SELECT COALESCE(SUM(
    GREATEST(0, COALESCE((pools->'standard'->>'allowance')::numeric, 0) - COALESCE((pools->'standard'->>'used')::numeric, 0)) + COALESCE((pools->'standard'->>'purchased')::numeric, 0) +
    GREATEST(0, COALESCE((pools->'claude'->>'allowance')::numeric, 0)   - COALESCE((pools->'claude'->>'used')::numeric, 0))   + COALESCE((pools->'claude'->>'purchased')::numeric, 0) +
    GREATEST(0, COALESCE((pools->'premium'->>'allowance')::numeric, 0)  - COALESCE((pools->'premium'->>'used')::numeric, 0))  + COALESCE((pools->'premium'->>'purchased')::numeric, 0)
  ), 0) INTO before_total FROM public.token_balances;

  UPDATE public.token_balances SET
    pools = jsonb_build_object(
      'standard', jsonb_build_object('allowance', 0, 'used', 0, 'purchased',
        GREATEST(0, COALESCE((pools->'standard'->>'allowance')::numeric, 0) - COALESCE((pools->'standard'->>'used')::numeric, 0)) + COALESCE((pools->'standard'->>'purchased')::numeric, 0) +
        GREATEST(0, COALESCE((pools->'claude'->>'allowance')::numeric, 0)   - COALESCE((pools->'claude'->>'used')::numeric, 0))   + COALESCE((pools->'claude'->>'purchased')::numeric, 0) +
        GREATEST(0, COALESCE((pools->'premium'->>'allowance')::numeric, 0)  - COALESCE((pools->'premium'->>'used')::numeric, 0))  + COALESCE((pools->'premium'->>'purchased')::numeric, 0)),
      'claude',  jsonb_build_object('allowance', 0, 'used', 0, 'purchased', 0),
      'premium', jsonb_build_object('allowance', 0, 'used', 0, 'purchased', 0)
    ),
    updated_at = now();

  SELECT COALESCE(SUM(COALESCE((pools->'standard'->>'purchased')::numeric, 0)), 0)
    INTO after_total FROM public.token_balances;

  ASSERT before_total = after_total, format('token total changed: %s -> %s', before_total, after_total);
END $$;
