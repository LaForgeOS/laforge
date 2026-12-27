-- A step is one model decision, including transport retries and fallback.
-- An answer after a tool result is a new decision. Legacy holds have no ID.
ALTER TABLE public.credit_holds ADD COLUMN step_id uuid;

-- Keep a charged step claimed even after its original expiry time. A release
-- or expiry permits a later attempt, with a fresh hold of its own.
CREATE UNIQUE INDEX credit_holds_once_per_step
  ON public.credit_holds (user_id, step_id)
  WHERE step_id IS NOT NULL AND (settled_at IS NULL OR outcome = 'charged');

-- Only the server supplies the authenticated account. A duplicate receives
-- just its status, so it cannot run the model, settle or release another
-- request's hold. No row still means insufficient credit.
CREATE FUNCTION public.credit_hold_once(
  p_user_id    uuid,
  p_max_micros bigint,
  p_min_micros bigint,
  p_kind       text,
  p_step_id    uuid,
  p_meta       jsonb DEFAULT '{}'::jsonb
) RETURNS TABLE (hold_id uuid, amount_micros bigint, duplicate_status text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_id uuid;
  v_amount bigint;
BEGIN
  IF p_step_id IS NULL THEN
    RAISE EXCEPTION 'A step ID is required' USING ERRCODE = '22004';
  END IF;

  -- Same lock order as credit_hold, credit_settle, credit_release and the
  -- sweep. Check the claim even when the first attempt used all the funds.
  PERFORM 1 FROM public.credit_balances WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public._credit_expire_holds(p_user_id);

  SELECT COALESCE(h.outcome, 'pending') INTO v_status
    FROM public.credit_holds h
   WHERE h.user_id = p_user_id AND h.step_id = p_step_id
     AND (h.settled_at IS NULL OR h.outcome = 'charged');
  IF FOUND THEN
    RETURN QUERY SELECT NULL::uuid, NULL::bigint, v_status;
    RETURN;
  END IF;

  -- Reuse the original amount checks, reservation and balance update.
  SELECT h.hold_id, h.amount_micros INTO v_id, v_amount
    FROM public.credit_hold(p_user_id, p_max_micros, p_min_micros, p_kind, p_meta) h;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.credit_holds SET step_id = p_step_id WHERE id = v_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Could not claim the new hold'; END IF;
  RETURN QUERY SELECT v_id, v_amount, NULL::text;
END;
$$;

REVOKE ALL ON FUNCTION public.credit_hold_once(uuid, bigint, bigint, text, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_hold_once(uuid, bigint, bigint, text, uuid, jsonb)
  TO service_role;
