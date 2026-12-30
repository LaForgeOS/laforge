"""Run with python3 supabase/tests/nice1_feedback.py and PostgreSQL 17 on PATH.

Uses a fresh cluster listening only on a private socket. No external database,
env file, access token or user data required. The claims and auth schema are
fixtures. Exercise the previous client before upgrading, then verify that
training stays paused and that product ratings remain separate.
"""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

PG = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def check(socket, env, pause_only=False):
    psql = [PG / "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]
    env = dict(env, PGOPTIONS="-c statement_timeout=10000 -c client_min_messages=warning")

    def run(sql, error=None):
        result = subprocess.run(psql, input=sql, text=True, env=env, capture_output=True)
        if error:
            assert result.returncode and error in result.stderr, (result.stdout, result.stderr, error)
        else:
            assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def migrate(filename):
        run("BEGIN;\n" + (MIGRATIONS / filename).read_text() + "\nCOMMIT;")

    user, other, guest = (str(uuid4()) for _ in range(3))
    run(f"""
        CREATE ROLE anon;
        CREATE ROLE authenticated;
        CREATE ROLE service_role BYPASSRLS;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
        CREATE SCHEMA auth;
        GRANT USAGE ON SCHEMA auth TO authenticated;
        CREATE TABLE auth.users(id uuid PRIMARY KEY, is_anonymous boolean NOT NULL);
        CREATE TABLE auth.mfa_factors(user_id uuid, status text);
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS
          $$ SELECT current_setting('request.jwt.claims', true)::jsonb $$;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
          $$ SELECT (auth.jwt()->>'sub')::uuid $$;
        CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false,
                                     display_name text, avatar_url text, updated_at timestamptz);
        ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
        CREATE POLICY read_self ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
        CREATE POLICY edit_self ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id);
        INSERT INTO auth.users VALUES ('{user}', false), ('{other}', false), ('{guest}', true);
        INSERT INTO public.profiles(id) SELECT id FROM auth.users;
        INSERT INTO auth.mfa_factors VALUES ('{user}', 'verified');
    """)
    # These two migrations already contain their own BEGIN/COMMIT.
    run((MIGRATIONS / "20260425025820_profiles_add_push_subscription_and_model_intel.sql").read_text())
    migrate("20260630000000_training_consent.sql")
    run((MIGRATIONS / "20260805000000_guard_profile_is_admin.sql").read_text())
    migrate("20261201000000_require_mfa_code.sql")
    migrate("20261210020000_profiles_column_grants.sql")
    assert run("SELECT has_column_privilege('authenticated','profiles','training_consent','UPDATE')") == "t"
    run("DELETE FROM auth.mfa_factors")
    run(f"""UPDATE public.profiles SET training_consent=true,
           training_consent_at='2026-01-01 08:00:00Z', training_consent_version='original' WHERE id='{user}'""")
    migrate("20261230194000_nice1_feedback.sql")

    def session(who=user, **overrides):
        claims = dict(sub=who, role="authenticated", is_anonymous=False, aal="aal1")
        claims.update(overrides)
        return f"SET ROLE authenticated; SET request.jwt.claims='{json.dumps(claims)}'; "

    def rpc(action, payload=None, who=user, version="nice1-v1", name="nice1_feedback"):
        args = "" if payload is None else ", $data$" + json.dumps(payload) + "$data$"
        return f"SELECT public.{name}('{who}','{action}','{version}'{args});"

    def call(*args, who=user, error=None):
        result = run(session(who) + rpc(*args, who=who), error)
        if not error:
            return json.loads(result)

    for role in ("anon", "authenticated", "service_role"):
        assert run(f"""SELECT has_function_privilege('{role}',
            'public.nice1_feedback(uuid,text,text,jsonb)','EXECUTE')""") == ("t" if role == "authenticated" else "f")
        for table in ("nice1_consent", "nice1_contributions"):
            assert run(f"SELECT has_table_privilege('{role}','{table}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')") == "f"
            assert run(f"""SELECT relrowsecurity AND EXISTS (
                SELECT FROM pg_policy WHERE polrelid=oid_of_table.oid AND polname='mfa_required' AND NOT polpermissive
              ) FROM pg_class oid_of_table WHERE oid_of_table.oid='public.{table}'::regclass""") == "t"
    for role in ("anon", "authenticated"):
        assert run(f"SELECT has_table_privilege('{role}','profiles','INSERT,UPDATE')") == "f"
        for column in ("training_consent", "training_consent_at", "training_consent_version", "training_consent_retired_at"):
            assert run(f"SELECT has_column_privilege('{role}','profiles','{column}','INSERT,UPDATE')") == "f"
    for column in ("display_name", "avatar_url", "updated_at", "push_subscription", "model_intel"):
        assert run(f"SELECT has_column_privilege('authenticated','profiles','{column}','UPDATE')") == "t"
    run(session() + "INSERT INTO profiles (training_consent) VALUES (true)", "permission denied")
    run(session() + "UPDATE profiles SET training_consent=true", "permission denied")
    run(session() + "UPDATE profiles SET display_name='Local tester'")
    assert run("SELECT count(*) FROM profiles WHERE display_name='Local tester'") == "1"
    assert run("SELECT count(*) FROM profiles WHERE training_consent") == "0"
    assert run("SELECT count(*) FROM profiles WHERE training_consent_retired_at IS NOT NULL") == "1"
    assert run(f"""SELECT training_consent_at='2026-01-01 08:00:00Z' AND training_consent_version='original'
                 AND training_consent_retired_at IS NOT NULL FROM profiles WHERE id='{user}'""") == "t"
    run("UPDATE profiles SET training_consent=true", "training_consent_retired")
    off = {"version": "nice1-v1", "enabled": False, "items": []}
    assert call("status") == call("status", who=other) == off
    assert run("SELECT count(*) FROM nice1_consent") == "0"
    for claims in (session(guest), session(is_anonymous=True), session(role="anon"), session(sub=None), session(other)):
        run(claims + rpc("enable"), "nice1_auth_required")
    run(f"INSERT INTO auth.mfa_factors VALUES ('{user}', 'verified')")
    call("enable", error="nice1_auth_required")
    assert json.loads(run(session(aal="aal2") + rpc("status"))) == off
    run("DELETE FROM auth.mfa_factors")
    print("PASS legacy opt-in retired, default off, grants, RLS, owner, anonymous and MFA checks")

    up = dict(id=str(uuid4()), rating="up", outcome="yes")
    down = dict(id=str(uuid4()), rating="down", outcome="partly", model="gemma-4-31b",
                reason="accuracy", question="What is 2 + 2?", correction="  Four.  ")
    call("submit", up, error="nice1_consent_required")
    run(session() + rpc("enable", version="old"), "nice1_version_changed")
    call("enable", {"auto": True}, error="nice1_invalid_payload")
    call("unrecognized", error="nice1_invalid_payload")
    assert call("enable") == dict(off, enabled=True)
    run(session() + rpc("submit", up, version="old"), "nice1_version_changed")
    for bad in [[], True, {}, dict(up, id="bad"), dict(up, id=None), dict(up, rating="bad"),
                dict(up, outcome=None), dict(up, model="custom"), dict(up, reason=None),
                dict(up, reason="private"), dict(up, model=[]), dict(up, conversation_id=str(uuid4())),
                dict(up, messages=[]), dict(up, attachment={}), dict(up, reply="answer"), dict(up, tools=[]),
                dict(up, question="alone"), dict(up, correction="alone"), dict(down, correction=" \n"),
                dict(down, question=None), dict(down, correction=3), dict(down, question="a " * 1001)]:
        call("submit", bad, error="nice1_invalid_payload")
    for i, sensitive in enumerate(["test@example.invalid", "+1 (555) 123-4567", "sk-dummyvalue",
                                    "https://example.invalid", "-----BEGIN PRIVATE KEY-----", "bearer test",
                                    "password = example", "hello\x02", "abc＠example", "a\u200bb"]):
        field = "question" if i % 2 else "correction"
        call("submit", dict(down, **{field: sensitive}), error="nice1_sensitive_content")
    assert call("status")["items"] == []
    print("PASS consent version, strict keys, types, paired text and sensitive data rejection")

    assert call("submit", up) == call("submit", up)
    call("submit", dict(up, rating="down"), error="nice1_id_conflict")
    items = call("submit", down)["items"]
    assert [i["id"] for i in items] == [down["id"], up["id"]]
    assert [i["example"] for i in items] == [True, False]
    assert all(set(i) == {"id", "rating", "example", "created_at"} for i in items)
    assert run("SELECT correction, consent_version FROM nice1_contributions WHERE question IS NOT NULL") == "Four.|nice1-v1"
    assert run("SELECT count(*) FROM profiles WHERE training_consent") == "0"
    call("enable", who=other)
    assert call("delete", {"id": down["id"]}, who=other)["items"] == []
    assert call("status")["items"] == items
    call("submit", up, who=other)
    call("delete", up, error="nice1_invalid_payload")
    assert call("delete", {"id": up["id"]})["items"] == items[:1]
    assert call("disable") == off
    assert call("status", who=other)["items"][0]["id"] == up["id"]
    assert run(f"SELECT count(*) FROM nice1_contributions WHERE user_id='{user}'") == "0"
    print("PASS idempotency, per-user keys, metadata-only response, deletion and withdrawal")

    # Simulate an earlier grant with a contribution made on those terms.
    run(f"""
        INSERT INTO nice1_consent (user_id, version, granted_at)
          VALUES ('{user}', 'nice1-v0', '2025-01-01');
        INSERT INTO nice1_contributions (user_id, id, consent_version, rating, outcome)
          VALUES ('{user}', '{up["id"]}', 'nice1-v0', 'up', 'yes');
    """)
    expired = call("status")
    assert not expired["enabled"] and expired["items"][0]["id"] == up["id"]
    call("submit", down, error="nice1_consent_required")
    run(session() + rpc("enable", version="nice1-v0"), "nice1_version_changed")
    assert call("enable") == dict(expired, enabled=True)
    grant_time = f"SELECT granted_at FROM nice1_consent WHERE user_id='{user}' AND version='nice1-v1'"
    renewed = run(grant_time)
    assert renewed and not renewed.startswith("2025-01-01")
    call("enable")
    assert run(grant_time) == renewed
    call("submit", down)
    assert run(f"""SELECT rating,consent_version FROM nice1_contributions
                   WHERE user_id='{user}' ORDER BY rating""") == "down|nice1-v1\nup|nice1-v0"
    assert call("disable") == off
    print("PASS expired consent, explicit renewal, preserved grant times and contribution versions")

    def wait_for(condition):
        deadline = time.monotonic() + 5
        while run("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE " + condition + ")") != "t":
            if time.monotonic() > deadline:
                raise AssertionError("Database session never reached " + condition)
            time.sleep(0.01)

    def race(first, second, error=None):
        # The second request must wait on the first transaction then see its committed result.
        with subprocess.Popen(psql, env=dict(env, PGAPPNAME="nice1_a"), text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as a:
            a.stdin.write("BEGIN; " + session() + first + "\n")
            a.stdin.flush()
            wait_for("application_name='nice1_a' AND state='idle in transaction'")
            with subprocess.Popen(psql + ["-c", session() + second], env=dict(env, PGAPPNAME="nice1_b"),
                                  text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as b:
                wait_for("application_name='nice1_b' AND wait_event_type='Lock'")
                left = a.communicate("COMMIT;\n")[0]
                right, err = b.communicate()
                assert a.returncode == 0
                if error:
                    assert b.returncode and error in err, err
                else:
                    assert b.returncode == 0, err
                    return json.loads(left), json.loads(right)

    call("enable")
    left, right = race(rpc("submit", up), rpc("submit", up))
    assert left == right and len(right["items"]) == 1
    assert race(rpc("submit", down), rpc("disable"))[1] == off
    call("enable")
    race(rpc("disable"), rpc("submit", down), "nice1_consent_required")
    assert call("status") == off
    call("enable")
    run(session() + "".join(rpc("submit", dict(up, id=str(uuid4()))) for _ in range(99)))
    race(rpc("submit", up), rpc("submit", down), "nice1_limit_reached")
    assert len(call("submit", up)["items"]) == 100
    call("delete", {"id": up["id"]})
    assert len(call("submit", down)["items"]) == 100
    run("DELETE FROM auth.users")
    assert run("SELECT count(*) FROM nice1_consent") == run("SELECT count(*) FROM nice1_contributions") == "0"
    call("enable", error="nice1_auth_required")
    print("PASS concurrent duplicates, withdrawal in both orders, 100-item cap and account deletion")

    # Recreate the state of an account that enrolled and sent feedback before
    # the pause. Another account never opted in. Keep the old client contract
    # for listing receipts, individual deletion and withdrawal.
    run(f"INSERT INTO auth.users VALUES ('{user}', false), ('{other}', false), ('{guest}', true)")
    call("enable")
    call("submit", up)
    before = call("submit", down)["items"]
    grant = run(grant_time)
    (pause_migration,) = MIGRATIONS.glob("*_pause_nice1.sql")
    migrate(pause_migration.name)
    paused = dict(off, paused=True, has_consent=False)
    saved = dict(paused, has_consent=True, items=before)
    assert call("status") == saved
    assert call("status", who=other) == paused
    assert run(grant_time) == grant
    assert run("SELECT correction FROM nice1_contributions WHERE question IS NOT NULL") == "Four."
    for who in (user, other):
        call("enable", who=who, error="nice1_paused")
        call("submit", up, who=who, error="nice1_paused")
        call("submit", dict(down, id=str(uuid4())), who=who, error="nice1_paused")
    for role in ("anon", "authenticated", "service_role"):
        for table in ("nice1_consent", "nice1_contributions"):
            assert run(f"SELECT has_table_privilege('{role}','{table}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')") == "f"
    # Even a direct write by the owner must fail, including the writes an
    # in-flight copy of the old function could attempt after the migration.
    run(f"INSERT INTO nice1_consent(user_id,version) VALUES ('{other}', 'nice1-v1')", "nice1_consent_paused")
    run("UPDATE nice1_consent SET version='nice1-v1'", "nice1_consent_paused")
    run(f"""INSERT INTO nice1_contributions(user_id,id,consent_version,rating,outcome)
            VALUES ('{user}', '{uuid4()}', 'nice1-v1', 'up', 'yes')""", "nice1_contributions_paused")
    run("UPDATE nice1_contributions SET rating='down'", "nice1_contributions_paused")
    run(session(other) + rpc("disable"), "nice1_auth_required")
    run(session() + rpc("delete", {"id": up["id"]}, version="old"), "nice1_version_changed")
    call("delete", up, error="nice1_invalid_payload")
    call("disable", {"question": "ignored?"}, error="nice1_invalid_payload")
    assert call("delete", {"id": down["id"]}, who=other) == paused
    assert call("status") == saved
    assert call("delete", {"id": down["id"]}) == dict(saved, items=before[1:])
    print("PASS old clients and direct writes blocked, existing records preserved and individually removable")
    if pause_only:
        assert call("disable") == paused
        assert run("SELECT count(*) FROM nice1_consent") == run("SELECT count(*) FROM nice1_contributions") == "0"
        print("PASS withdrawal during the pause")
        return

    (ratings_migration,) = MIGRATIONS.glob("*_product_feedback.sql")
    migrate(ratings_migration.name)

    def rating_rpc(action, payload=None, who=user, version="product-v1"):
        return rpc(action, payload, who, version, "product_feedback")

    def product(*args, who=user, error=None):
        result = run(session(who) + rating_rpc(*args, who=who), error)
        if not error:
            return json.loads(result)

    empty = {"version": "product-v1", "items": []}
    assert product("status") == product("status", who=other) == empty
    for role in ("anon", "authenticated", "service_role"):
        assert run(f"""SELECT has_function_privilege('{role}',
            'public.product_feedback(uuid,text,text,jsonb)','EXECUTE')""") == ("t" if role == "authenticated" else "f")
        assert run(f"""SELECT has_table_privilege('{role}','product_ratings',
                   'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')""") == "f"
    assert run("SELECT relrowsecurity FROM pg_class WHERE oid='public.product_ratings'::regclass") == "t"
    for claims in (session(guest), session(is_anonymous=True), session(role="anon"), session(sub=None), session(other)):
        run(claims + rating_rpc("submit", up), "product_auth_required")
    run(session(guest) + rating_rpc("status", who=guest), "product_auth_required")
    run(session() + rating_rpc("submit", up, version="nice1-v1"), "product_version_changed")
    run(f"INSERT INTO auth.mfa_factors VALUES ('{user}', 'verified')")
    product("submit", up, error="product_auth_required")
    call("disable", error="nice1_auth_required")
    assert json.loads(run(session(aal="aal2") + rating_rpc("status"))) == empty
    run("DELETE FROM auth.mfa_factors")
    print("PASS product permissions, MFA, version and account boundaries")

    for action in ("enable", "disable", "unknown"):
        product(action, error="product_invalid_payload")
    for action in ("status", "clear", "delete"):
        product(action, up, error="product_invalid_payload")
    for bad in [[], True, {}, down, dict(up, id=None), dict(up, id="bad"), dict(up, outcome=None),
                dict(up, rating="custom"), dict(up, reason=None), dict(up, reason="free text")]:
        product("submit", bad, error="product_invalid_payload")
    for key in ("question", "correction", "model", "reply", "text", "messages", "file", "tools",
                "conversation_id", "user_id", "training_consent"):
        product("submit", {**up, key: "private"}, error="product_invalid_payload")
    assert product("status") == empty

    # Reuse an ID from a training receipt. Neither submitting, deleting nor
    # clearing a product rating should affect training consent or examples.
    prior = call("status")
    helpful = product("submit", up)
    assert helpful == product("submit", up)
    (receipt,) = helpful["items"]
    assert receipt["created_at"] and receipt == {**up, "reason": None, "created_at": receipt["created_at"]}
    for change in (dict(rating="down"), dict(reason="accuracy"), dict(outcome="no")):
        product("submit", dict(up, **change), error="product_id_conflict")
    assert product("delete", {"id": up["id"]}, who=other) == empty
    assert product("status") == helpful
    assert product("delete", {"id": up["id"]}) == empty
    retry = dict(id=str(uuid4()), rating="down", outcome="partly", reason="instructions")
    left, right = race(rating_rpc("submit", retry), rating_rpc("submit", retry))
    assert left == right and len(right["items"]) == 1
    assert right["items"][0]["reason"] == "instructions"
    independent = product("submit", retry, who=other)
    assert race(rating_rpc("submit", up), rating_rpc("clear"))[1] == empty
    assert product("status", who=other) == independent
    assert call("status") == prior and call("status", who=other) == paused
    product("submit", up)
    assert call("disable") == paused
    assert call("status") == paused and len(product("status")["items"]) == 1
    call("enable", error="nice1_paused")
    call("submit", up, error="nice1_paused")
    assert run("SELECT count(*) FROM nice1_consent") == run("SELECT count(*) FROM nice1_contributions") == "0"
    assert run("SELECT count(*) FROM profiles WHERE training_consent") == "0"
    print("PASS ratings accept no free text, isolate accounts and never opt in, train or repurpose prior data")

    run(session() + "".join(rating_rpc("submit", dict(up, id=str(uuid4()))) for _ in range(98)))
    last = dict(up, id=str(uuid4()), outcome="unknown", reason="other")
    race(rating_rpc("submit", last), rating_rpc("submit", retry), "product_limit_reached")
    assert len(product("submit", last)["items"]) == 100
    product("delete", {"id": last["id"]})
    assert len(product("submit", retry)["items"]) == 100
    run(f"DELETE FROM auth.users WHERE id='{user}'")
    assert product("status", who=other) == independent
    assert run("SELECT count(*) FROM product_ratings") == "1"
    product("submit", up, error="product_auth_required")
    run("DELETE FROM auth.users")
    assert run("SELECT count(*) FROM product_ratings") == "0"
    print("PASS concurrent retries, clearing, capacity and account deletion")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--pause-only", action="store_true", help="Stop before the product ratings migration")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run without -O so assertions are enabled")
    version = subprocess.check_output([PG / "postgres", "--version"], text=True).strip()
    if "PostgreSQL) 17." not in version:
        raise RuntimeError("Expected PostgreSQL 17, got " + version)
    print(version)
    with TemporaryDirectory(prefix="nice1-", dir="/tmp") as socket:
        env = {"PATH": os.environ["PATH"], "HOME": socket, "LC_ALL": "C"}
        data = Path(socket) / "data"
        subprocess.run([PG / "initdb", "-D", data, "-U", "postgres", "-E", "UTF8", "--locale=C",
                        "--auth-host=reject", "--auth-local=trust", "--no-sync"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        ctl = [PG / "pg_ctl", "-s", "-w", "-D", data]
        subprocess.run(ctl + ["start", "-l", Path(socket) / "log", "-o", f"-F -h '' -k {socket}"],
                       env=env, check=True)
        try:
            check(socket, env, args.pause_only)
        finally:
            subprocess.run(ctl + ["stop", "-m", "immediate"], env=env, check=True)
