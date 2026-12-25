-- Allow multiple rows per user_id in subscriptions, keyed by stripe_subscription_id.
--
-- NICE's Stripe catalog uses one Payment Link per product (Pro, Claude add-on,
-- Premium add-on). Each Payment Link creates a separate Stripe subscription.
-- A Pro user who buys the Claude add-on ends up with two `sub_...` IDs in Stripe.
--
-- Prior schema had UNIQUE(user_id), so stripe-webhook's upsert-by-user_id
-- clobbered the first row every time a new subscription landed. Drop that
-- constraint and switch the natural key to stripe_subscription_id.
-- Reads aggregate plan + addons across all active subscriptions for a user.

-- Drop the UNIQUE(user_id) constraint / index
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname='public' AND tablename='subscriptions'
      AND indexname='subscriptions_user_id_key'
  ) THEN
    EXECUTE 'ALTER TABLE public.subscriptions DROP CONSTRAINT subscriptions_user_id_key';
  END IF;
END $$;

-- Keep the non-unique btree index on user_id for read performance
-- (already exists as `idx_subscriptions_user`).

-- Add UNIQUE(stripe_subscription_id). Rows with NULL stripe_subscription_id
-- (the free-plan bootstrap rows) are allowed in multiples — NULL doesn't
-- participate in UNIQUE by default in Postgres.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_stripe_subscription_id_key
  ON public.subscriptions (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

-- The one account whose two subscriptions had ended up in one row was put
-- right here too. It ran once and is left out now: it named the account.
