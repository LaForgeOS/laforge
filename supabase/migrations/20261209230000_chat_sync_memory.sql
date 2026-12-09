-- Memory notes follow the account too.
--
-- chat_sync_items (20261209210000) took projects and chats. The notes
-- every chat knows about the user (MemoryStore) are one more item per
-- account, kind 'memory', synced the same way and under the same rules.

ALTER TABLE public.chat_sync_items DROP CONSTRAINT IF EXISTS chat_sync_items_kind_check;
ALTER TABLE public.chat_sync_items ADD CONSTRAINT chat_sync_items_kind_check CHECK (kind IN ('project', 'chat', 'memory'));
