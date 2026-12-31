-- Relay keeps the original control_* tables and existing inbox grants.
-- The OAuth function continues to bind each grant to one provider and inbox.
alter table public.control_links
  drop constraint control_links_provider_check,
  add constraint control_links_provider_check check (provider in ('claude', 'chatgpt', 'grok'));

alter table public.control_authorizations
  drop constraint control_authorizations_provider_check,
  add constraint control_authorizations_provider_check check (provider in ('claude', 'chatgpt', 'grok'));

alter table public.control_grants
  drop constraint control_grants_provider_check,
  add constraint control_grants_provider_check check (provider in ('claude', 'chatgpt', 'grok'));
