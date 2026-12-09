-- Chats that follow the account to every device.
--
-- La Forge keeps an account's projects, chats and messages in the browser
-- (ChatStore). ChatSync copies each project, and each chat with its
-- messages, into one row here, and reads back the rows other devices
-- wrote. A row is one item, as JSON: the newer change to an item wins, and
-- two devices that both added messages to one chat keep both (ChatSync
-- merges them by message id). A deleted item stays as a row marked deleted,
-- so every device learns it is gone. Files sent with messages stay on the
-- device that sent them (FileStore); only their names are here.
--
-- Only the account itself reads or writes its rows, and an account with
-- two-step sign-in needs its code first, like every table (mfa_required).
-- updated_at is set by the database, so devices with wrong clocks still
-- agree on what came last. A row is kept under about 5 MB, and an account
-- under 20,000 rows.

CREATE TABLE IF NOT EXISTS public.chat_sync_items (
  user_id    uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  kind       text        NOT NULL CHECK (kind IN ('project', 'chat')),
  item_id    text        NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 100),
  data       jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(data::text) <= 5000000),
  deleted    boolean     NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, item_id)
);

CREATE INDEX IF NOT EXISTS chat_sync_items_user_updated ON public.chat_sync_items (user_id, updated_at);

-- The database's clock, never the device's; and a cap on rows per account.
CREATE OR REPLACE FUNCTION public.chat_sync_items_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM public.chat_sync_items WHERE user_id = NEW.user_id) >= 20000 THEN
    RAISE EXCEPTION 'chat_sync_items: this account has too many synced items' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_sync_items_stamp ON public.chat_sync_items;
CREATE TRIGGER chat_sync_items_stamp
  BEFORE INSERT OR UPDATE ON public.chat_sync_items
  FOR EACH ROW EXECUTE FUNCTION public.chat_sync_items_stamp();

ALTER TABLE public.chat_sync_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_sync_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_sync_items TO authenticated;

DROP POLICY IF EXISTS chat_sync_items_own ON public.chat_sync_items;
CREATE POLICY chat_sync_items_own ON public.chat_sync_items
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- The two-step rule every table with row security carries
-- (20261201000000_require_mfa_code.sql).
DROP POLICY IF EXISTS mfa_required ON public.chat_sync_items;
CREATE POLICY mfa_required ON public.chat_sync_items AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.mfa_satisfied())) WITH CHECK ((SELECT public.mfa_satisfied()));
