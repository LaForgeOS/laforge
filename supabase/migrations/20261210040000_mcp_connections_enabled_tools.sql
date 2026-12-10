-- The tools of a connection the account chose to use.
--
-- On the Connectors page the account can tick which of a connection's
-- tools chats and scheduled chats offer the model. NULL (the default) is
-- every tool, as before; a list is just those, and a tool the server adds
-- later stays off until ticked. The account writes it; it holds tool names
-- only, never credentials (auth_config stays the server's alone,
-- 20261030000000_lock_mcp_connection_auth_config.sql). At most 1,000 names.

BEGIN;

ALTER TABLE public.mcp_connections
  ADD COLUMN IF NOT EXISTS enabled_tools text[]
  CONSTRAINT mcp_connections_enabled_tools_size CHECK (enabled_tools IS NULL OR cardinality(enabled_tools) <= 1000);

GRANT INSERT (enabled_tools), UPDATE (enabled_tools) ON public.mcp_connections TO authenticated;

DO $check$
BEGIN
  ASSERT has_column_privilege('authenticated', 'public.mcp_connections', 'enabled_tools', 'UPDATE'),
    'authenticated should update enabled_tools';
  ASSERT NOT has_column_privilege('authenticated', 'public.mcp_connections', 'auth_config', 'UPDATE'),
    'auth_config should stay the server''s';
END
$check$;

COMMIT;
