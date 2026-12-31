"""Run with PostgreSQL 17 on PATH. Only the new migrations and a private socket."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

HERE = Path(__file__).resolve().parent
PG = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())


def test_control(socket):
    env = {"HOME": socket, "PATH": os.environ["PATH"], "LC_ALL": "C",
           "PGOPTIONS": "-c statement_timeout=10000 -c client_min_messages=warning"}
    psql = [PG / "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

    def run(sql):
        r = subprocess.run(psql, text=True, env=env, input=sql, capture_output=True)
        assert r.returncode == 0, r.stderr
        return r.stdout.strip()

    run("""
        create role anon;
        create role authenticated;
        create role service_role bypassrls;
        alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
        alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
        create schema auth;
        create table auth.users (id uuid primary key);
        create schema cron;
        create table cron.jobs (job text, command text);
        create function cron.schedule(text,text,text) returns bigint language sql as
          $$ insert into cron.jobs values ($1,$3) returning 1::bigint $$;
    """)
    for migration in sorted((HERE.parent / 'migrations').glob('*_control_*.sql')):
        run("begin;\n" + migration.read_text() + "\ncommit;")
    run((HERE / 'control_oauth.sql').read_text())
    print("PASS authorization, consent, refresh, revocation and cleanup")

    for role in ('anon', 'authenticated', 'service_role'):
        for table in ('control_links','control_messages','control_grants','control_authorizations','control_spent_refresh'):
            assert run(f"""select relrowsecurity and not has_table_privilege('{role}',oid,
                      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') from pg_class where oid='public.{table}'::regclass""") == 't'
        for fn in ('control_inbox(text,uuid,jsonb,text)','control_oauth(text,jsonb)'):
            assert run(f"select has_function_privilege('{role}','public.{fn}','EXECUTE')") == ('t' if role == 'service_role' else 'f')
    print('PASS no client table or RPC grants, row security enabled')

    alice, bob = str(uuid4()), str(uuid4())
    run(f"insert into auth.users values ('{alice}'), ('{bob}');")

    def query(action, who=alice, token=None, **fields):
        uid = "'"+who+"'" if who else 'null'
        hash_arg = "'"+token+"'" if token else 'null'
        return f"select public.control_inbox('{action}',{uid},$body${json.dumps(fields)}$body$,{hash_arg})"

    def call(action, **opts):
        return json.loads(run("set role service_role; " + query(action, **opts)))

    def peer(action, token='access', **opts):
        return call(action, who=None, token=token, **opts)

    def ask(link, request=None, text='Review this'):
        return call('send', linkId=link, requestId=request or str(uuid4()), text=text)

    link = call('create',provider='claude',title='Review')['link']['id']
    other = call('create',who=bob,provider='chatgpt',title='Other')['link']['id']
    assert ask(link) == {'error':'disconnected'}
    run(f"""insert into control_grants values
        ('{link}','{alice}','claude','access',now()+interval '1 hour','refresh',now()+interval '1 day'),
        ('{other}','{bob}','chatgpt','access2',now()+interval '1 hour','refresh2',now()+interval '1 day')""")
    assert call('list') == {'links':[{'id':link,'title':'Review','provider':'claude','connected':True}]}
    for action in ['read','unlink','cancel','send','status']:
        assert call(action, who=bob, linkId=link) == {'error':'not_found'}
    assert peer('read',linkId=link) == {'error':'unauthorized'}
    assert peer('fetch',token='bogus') == {'error':'unauthorized'}
    assert call('fetch',token='access') == {'error':'unauthorized'}
    print('PASS account, grant and tool isolation')

    request = str(uuid4())
    msg = ask(link,request)['message']
    assert ask(link,request)['message'] == msg
    assert ask(link,request,text='changed') == {'error':'conflict'}
    assert ask(link) == {'error':'busy'}
    mid = msg['id']
    assert call('status', linkId=link, messageId=mid) == {'status':'pending'}
    assert call('status', linkId=other, messageId=mid, who=bob) == {'status':None}
    assert peer('status', messageId=mid) == {'error':'unauthorized'}
    assert peer('reply',messageId=mid,reply='too early') == {'error':'conflict'}
    assert peer('fetch',token='access2',linkId=link) == {'message':None}
    assert peer('fetch') == peer('fetch') == {'message':{'messageId':mid,'text':'Review this'}}
    assert peer('reply',token='access2',messageId=mid,reply='forged') == {'error':'not_found'}
    assert peer('reply',messageId=mid,reply='OK') == peer('reply',messageId=mid,reply='OK') == {'ok':True}
    assert call('status', linkId=link, messageId=mid) == {'status':'answered'}
    assert peer('reply',messageId=mid,reply='changed') == {'error':'conflict'}
    assert call('cancel',linkId=link,messageId=mid) == {'error':'conflict'}
    assert call('read',linkId=link)['messages'] == [{**msg,'status':'answered','reply':'OK'}]
    assert peer('fetch') == {'message':None}
    print('PASS delivery, duplicate suppression, reply and readback')

    for fetched in [False,True]:
        mid = ask(link)['message']['id']
        if fetched:
            assert peer('fetch')['message']['messageId'] == mid
        cancelled = call('cancel',linkId=link,messageId=mid)['message']
        assert cancelled['text'] == '' and cancelled['status']=='cancelled'
        assert peer('fetch') == {'message':None}
        assert peer('reply',messageId=mid,reply='late') == {'error':'conflict'}
    run(f"update control_grants set access_expires_at=now() where link_id='{link}'")
    assert peer('fetch') == {'error':'unauthorized'}
    run(f"update control_grants set access_expires_at=now()+interval '1 hour' where link_id='{link}'")
    print('PASS cancellation before and after fetch, expired access rejected')

    run(f"""insert into control_messages(link_id,request_id,body,status)
      select '{link}',gen_random_uuid(),'','cancelled' from generate_series(1,101)""")
    mid = ask(link)['message']['id']
    assert len(call('read',linkId=link)['messages']) == 100
    run("update control_messages set created_at=now()-interval '31 days'")
    assert peer('fetch') == {'message':None}
    assert call('read',linkId=link) == {'messages':[]}
    ask(link)
    run("update control_messages set created_at=now()-interval '31 days'")
    run(run("select command from cron.jobs where job='control_message_cleanup'"))
    assert run('select count(*) from control_messages') == '0'
    print('PASS count limit, expiry and scheduled cleanup')

    # Force an authenticated fetch to wait on a concurrent unlink, then
    # verify the token cannot read a message after that unlink commits.
    ask(link)
    with subprocess.Popen(psql, env=env, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as remover:
        remover.stdin.write("begin; set role service_role; " + query('unlink',linkId=link) + ";\n")
        remover.stdin.flush()
        assert json.loads(remover.stdout.readline()) == {'ok':True}
        fetch = "set role service_role; " + query('fetch',who=None,token='access')
        with subprocess.Popen(psql + ['-c',fetch], env=dict(env,PGAPPNAME='fetch'), text=True, stdout=subprocess.PIPE) as reader:
            deadline = time.monotonic()+4
            while run("select exists(select from pg_stat_activity where application_name='fetch' and wait_event_type='Lock')") != 't':
                if time.monotonic() > deadline:
                    remover.communicate("rollback;\n")
                    raise AssertionError("No competing lock")
                time.sleep(0.01)
            remover.communicate("commit;\n")
            assert json.loads(reader.communicate()[0]) == {'error':'unauthorized'}
    assert call('list') == {'links':[]}
    assert run("select count(*) from control_messages") == '0'
    assert peer('authenticate') == {'error':'unauthorized'}
    assert peer('authenticate', token='access2') == {'ok':True}
    run(f"delete from auth.users where id='{bob}'")
    assert peer('authenticate', token='access2') == {'error':'unauthorized'}
    print('PASS concurrent unlink beats fetch, revocation and account deletion cascade')


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O so assertions are enabled")
    with TemporaryDirectory(prefix="control-", dir="/tmp") as socket:
        env = {"PATH": os.environ["PATH"], "HOME": socket, "LC_ALL": "C"}
        data = Path(socket) / "data"
        subprocess.run([PG / "initdb", "-D", data, "-U", "postgres", "-E", "UTF8", "--locale=C",
                        "--auth-host=reject", "--auth-local=trust", "--no-sync"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        ctl = [PG / "pg_ctl", "-s", "-w", "-D", data]
        subprocess.run(ctl + ["start", "-l", Path(socket) / "log", "-o", f"-F -h '' -k {socket}"],
                       env=env, check=True)
        try:
            test_control(socket)
        finally:
            subprocess.run(ctl + ["stop", "-m", "immediate"], env=env, check=True)
