-- A dispute La Forge wins brings the money back, so the credit it took comes
-- back too: what the dispute's own rows took, less what was given back
-- already, as one more refund row with the signs turned round (a later refund
-- still nets against covers_micros). The Stripe webhook calls it on
-- charge.dispute.funds_reinstated; a second call gives nothing.
CREATE OR REPLACE FUNCTION public.restore_credit_topup(
  p_user_id    uuid,
  p_session_id text,
  p_dispute_id text,
  p_metadata   jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (credited_micros bigint, balance_after_micros bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_took    bigint;
  v_covers  bigint;
  v_granted bigint;
  v_paid    bigint;
  v_after   bigint;
BEGIN
  IF p_dispute_id IS NULL OR p_dispute_id = '' THEN
    RAISE EXCEPTION 'A dispute id is required';
  END IF;

  PERFORM 1 FROM credit_balances WHERE user_id = p_user_id FOR UPDATE;

  SELECT COALESCE(SUM(amount_micros) FILTER (WHERE type IN ('topup', 'bonus')), 0),
         COALESCE(SUM(amount_micros) FILTER (WHERE type = 'topup'), 0),
         COALESCE(-SUM(amount_micros) FILTER (WHERE type = 'refund' AND metadata->>'dispute_id' = p_dispute_id), 0),
         COALESCE(SUM((metadata->>'covers_micros')::bigint) FILTER (WHERE type = 'refund' AND metadata->>'dispute_id' = p_dispute_id), 0)
    INTO v_granted, v_paid, v_took, v_covers
    FROM credit_transactions WHERE user_id = p_user_id AND stripe_session_id = p_session_id;
  IF v_covers <= 0 THEN RETURN QUERY SELECT 0::bigint, NULL::bigint; RETURN; END IF;

  UPDATE credit_balances
     SET balance_micros = balance_micros + v_took,
         lifetime_purchased_micros = lifetime_purchased_micros
           + CASE WHEN v_granted > 0 THEN ROUND(v_covers::numeric * v_paid / v_granted)::bigint ELSE 0 END,
         updated_at = now()
   WHERE user_id = p_user_id
  RETURNING balance_micros INTO v_after;

  INSERT INTO credit_transactions (user_id, type, amount_micros, balance_after_micros, stripe_session_id, metadata)
  VALUES (p_user_id, 'refund', v_took, v_after, p_session_id,
          COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('dispute_id', p_dispute_id, 'covers_micros', -v_covers));

  RETURN QUERY SELECT v_took, v_after;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_credit_topup(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_credit_topup(uuid, text, text, jsonb) TO service_role;
