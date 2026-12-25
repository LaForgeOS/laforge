-- A streamed reply renews its hold every 2 minutes while it runs. When the
-- function ends before it could settle, nothing renews it: the credit comes
-- back 6 minutes after the last renewal (three were missed), not 30.
-- Whole replies don't renew theirs and keep the 30 minutes they start with.
CREATE OR REPLACE FUNCTION public.extend_credit_hold(p_hold_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH kept AS (
    UPDATE credit_holds SET expires_at = now() + interval '6 minutes'
     WHERE id = p_hold_id AND settled_at IS NULL AND expires_at > now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM kept);
$$;
