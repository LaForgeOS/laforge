-- The old marketplace: no screen of the app writes to these tables, but an
-- account still could, and each listing asked for a paid review.
drop trigger if exists marketplace_listings_auto_review_trg on public.marketplace_listings;
revoke insert, update, delete, truncate on
  public.agent_blueprints, public.spaceship_blueprints, public.capabilities, public.ship_slots,
  public.marketplace_listings, public.marketplace_reviews, public.community_reports
  from anon, authenticated;
revoke execute on function public.increment_listing_download(uuid) from public, anon, authenticated;
