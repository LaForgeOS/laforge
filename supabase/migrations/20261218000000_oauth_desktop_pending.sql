-- Connector sign-ins from the desktop app, held until claimed.
--
-- The La Forge desktop app connects Stripe, GitHub and the rest in the
-- user's own browser. A start link works in any browser, so someone could
-- make one for their own account and get you to open it. So the provider's
-- callback for a desktop flow saves nothing: it is kept here under the hash
-- of a random claim id that only the browser that finished receives (on to
-- laforgeos.com/desktop-return and the app's laforge:// link). The app then
-- claims it with its user's JWT; only when that user is user_id does the
-- callback run (nice-functions _shared/oauth-session.ts, desktopCallback and
-- desktopClaim). A claim deletes the row whoever makes it.
--
-- callback_url carries the provider's one-time code, good for about ten
-- minutes and useless without the function's own secrets. Rows last ten
-- minutes and each new hold clears the expired ones. The edge functions'
-- service role alone reads or writes it: RLS on, no policies, no grants.

BEGIN;

CREATE TABLE IF NOT EXISTS public.oauth_desktop_pending (
  id_hash text PRIMARY KEY CHECK (char_length(id_hash) = 43),
  function_name text NOT NULL CHECK (function_name ~ '^[a-z][a-z0-9-]{0,40}-oauth$'),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  callback_url text NOT NULL CHECK (char_length(callback_url) <= 8192),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS oauth_desktop_pending_expires_at ON public.oauth_desktop_pending (expires_at);

ALTER TABLE public.oauth_desktop_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.oauth_desktop_pending FROM anon, authenticated;

DO $check$
BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'public.oauth_desktop_pending', 'SELECT'),
    'held sign-ins should stay the server''s';
  ASSERT NOT has_table_privilege('anon', 'public.oauth_desktop_pending', 'SELECT'),
    'held sign-ins should stay the server''s';
END
$check$;

COMMIT;
