-- Run only with the isolated control_inbox.py cluster and its fixture users schema.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  inbox uuid := gen_random_uuid();
  wrong uuid := gen_random_uuid();
  foreign_inbox uuid := gen_random_uuid();
  grok_inbox uuid;
  start_request jsonb := '{"provider":"claude","challenge":"abcdefghijklmnopqrstuvwxyz1234567890abcdefg","ticket":"browser","state":"opaque"}';
  review jsonb := jsonb_build_object('ticket','browser','user_id',a);
  ok jsonb := review || jsonb_build_object('link_id',inbox,'code','code1');
  redeem jsonb := start_request || '{"access":"access1","refresh":"refresh1","digest":"code1"}';
  rotate jsonb := '{"provider":"claude","access":"access2","refresh":"refresh2","digest":"refresh1"}';
begin
  assert not has_function_privilege('anon', 'public.control_oauth(text,jsonb)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.control_oauth(text,jsonb)', 'EXECUTE');
  assert has_function_privilege('service_role', 'public.control_oauth(text,jsonb)', 'EXECUTE');
  assert not has_table_privilege('authenticated','public.control_grants','SELECT');
  assert not has_table_privilege('anon','public.control_authorizations','INSERT');
  assert not has_table_privilege('service_role','public.control_spent_refresh','SELECT');

  insert into auth.users(id) values(a),(b);
  insert into public.control_links(id,user_id,provider,title)
    values(inbox,a,'claude','One'),(wrong,a,'chatgpt','Two'),(foreign_inbox,b,'claude','Three');
  begin
    insert into public.control_links(user_id,provider,title) values(a,'unsupported','Invalid');
    raise exception 'Unknown inbox provider accepted';
  exception when check_violation then null;
  end;
  set local role service_role;
  -- Grok is a separate public client. The same owner cannot cross-wire
  -- providers at consent, code exchange, token rotation or revocation.
  grok_inbox := (public.control_inbox('create',a,'{"provider":"grok","title":"Four"}') #>> '{link,id}')::uuid;
  assert grok_inbox is not null;
  assert public.control_oauth('start',start_request || '{"provider":"grok"}') = 'true'::jsonb;
  assert public.control_oauth('authorization',review) = '{"provider":"grok"}'::jsonb;
  assert public.control_oauth('approve',ok) is null;
  assert public.control_oauth('approve',ok || jsonb_build_object('link_id',wrong)) is null;
  assert public.control_oauth('approve',ok || jsonb_build_object('link_id',grok_inbox))
      = '{"provider":"grok","state":"opaque"}'::jsonb;
  assert public.control_oauth('exchange',redeem) is null;
  assert public.control_oauth('exchange',redeem || '{"provider":"grok"}') = '3600'::jsonb;
  assert public.control_oauth('refresh',rotate || '{"provider":"chatgpt"}') is null;
  assert public.control_oauth('refresh',rotate || '{"provider":"grok"}') = '3600'::jsonb;
  perform public.control_oauth('revoke','{"provider":"claude","digest":"access2"}');
  assert public.control_inbox('authenticate',p_access_hash=>'access2') = '{"ok":true}'::jsonb;
  perform public.control_oauth('revoke','{"provider":"grok","digest":"access2"}');
  assert public.control_inbox('authenticate',p_access_hash=>'access2') = '{"error":"unauthorized"}'::jsonb;

  assert public.control_oauth('start',start_request) = 'true'::jsonb;
  assert public.control_oauth('approve',ok) is null;
  assert public.control_oauth('authorization',review) = '{"provider":"claude"}'::jsonb;
  assert public.control_oauth('authorization',review || jsonb_build_object('user_id',b)) is null;
  assert public.control_oauth('deny',review || jsonb_build_object('user_id',b)) is null;
  assert public.control_oauth('approve',ok || jsonb_build_object('link_id',wrong)) is null;
  assert public.control_oauth('approve',ok || jsonb_build_object('link_id',foreign_inbox)) is null;
  assert public.control_oauth('approve',ok) = '{"provider":"claude","state":"opaque"}'::jsonb;
  assert public.control_oauth('approve',ok) is null;
  assert public.control_oauth('exchange',redeem || '{"provider":"chatgpt"}') is null;
  assert public.control_oauth('exchange',redeem || '{"challenge":"incorrect"}') is null;
  assert public.control_oauth('exchange',redeem) = '3600'::jsonb;
  assert public.control_oauth('exchange',redeem) is null;
  assert public.control_inbox('authenticate',p_access_hash=>'access1') = '{"ok":true}'::jsonb;
  assert public.control_oauth('refresh',rotate || '{"provider":"chatgpt"}') is null;
  assert public.control_oauth('refresh',rotate) = '3600'::jsonb;
  assert public.control_inbox('authenticate',p_access_hash=>'access1') = '{"error":"unauthorized"}'::jsonb;
  assert public.control_inbox('authenticate',p_access_hash=>'access2') = '{"ok":true}'::jsonb;
  -- Two generations of rotation, then a spent refresh token revokes them all.
  assert public.control_oauth('refresh',rotate || '{"digest":"refresh2","refresh":"refresh3","access":"access3"}') = '3600'::jsonb;
  assert public.control_oauth('refresh',rotate) is null;
  assert public.control_inbox('authenticate',p_access_hash=>'access3') = '{"error":"unauthorized"}'::jsonb;
  assert public.control_oauth('refresh',rotate || '{"digest":"refresh3"}') is null;
  assert public.control_oauth('start',start_request) = 'true'::jsonb;
  assert public.control_oauth('authorization',review) is not null;
  assert public.control_oauth('deny',review) = '{"provider":"claude","state":"opaque"}'::jsonb;
  assert public.control_oauth('approve',ok) is null;

  -- Expired tickets/codes fail before cleanup. Unlink and user removal
  -- cascade through pending consents, granted tokens and retired digests.
  reset role;
  perform public.control_oauth('start',start_request);
  update public.control_authorizations set expires_at=now() where ticket_hash='browser';
  assert public.control_oauth('authorization',review) is null;
  perform public.control_oauth('start',start_request);
  perform public.control_oauth('authorization',review);
  perform public.control_oauth('approve',ok);
  update public.control_authorizations set expires_at=now() where ticket_hash='browser';
  assert public.control_oauth('exchange',redeem) is null;
  perform public.control_oauth('start',start_request);
  perform public.control_oauth('authorization',review);
  perform public.control_oauth('approve',ok);
  perform public.control_oauth('exchange',redeem);
  insert into public.control_messages(link_id,request_id,body) values(inbox,gen_random_uuid(),'private');
  perform public.control_oauth('start',start_request);
  perform public.control_oauth('authorization',review);
  perform public.control_oauth('approve',ok);
  assert public.control_oauth('exchange',redeem || '{"access":"replacement"}')='3600'::jsonb;
  assert (select status='cancelled' and body='' from public.control_messages where link_id=inbox);
  assert public.control_inbox('authenticate',p_access_hash=>'access1') = '{"error":"unauthorized"}'::jsonb;
  insert into public.control_messages(link_id,request_id,body,status) values(inbox,gen_random_uuid(),'private','fetched');
  perform public.control_oauth('revoke','{"provider":"claude","digest":"replacement"}');
  assert not exists(select from public.control_messages where link_id=inbox and body<>'');
  assert not exists(select from public.control_grants where link_id=inbox);
  perform public.control_oauth('start',start_request);
  perform public.control_oauth('authorization',review);
  perform public.control_oauth('approve',ok);
  perform public.control_oauth('exchange',redeem);
  perform public.control_oauth('refresh',rotate);
  assert exists(select from public.control_spent_refresh where link_id=inbox);
  delete from public.control_links where id=inbox;
  assert not exists(select from public.control_grants where link_id=inbox);
  assert not exists(select from public.control_spent_refresh where link_id=inbox);
  perform public.control_oauth('start',start_request);
  perform public.control_oauth('authorization',review);
  delete from auth.users where id=a;
  assert not exists(select from public.control_authorizations where ticket_hash='browser');
end;
$$;
rollback;
