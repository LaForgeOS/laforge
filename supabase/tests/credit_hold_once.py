"""Run with python3 supabase/tests/credit_hold_once.py and PostgreSQL 17 on PATH.

Use a disposable cluster on a private Unix socket. Only the Supabase roles,
auth and cron dependencies are stubbed. All billing functions are migrations.
"""

import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from uuid import uuid4


MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
PG = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())


def test_claims(socket):
    # No inherited database URL, service file, startup commands or credentials.
    env = {"HOME": socket, "PATH": os.environ["PATH"], "LC_ALL": "C",
           "PGOPTIONS": "-c statement_timeout=10000 -c plpgsql.check_asserts=on -c client_min_messages=warning"}
    psql = [PG / "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-h", socket, "-U", "postgres", "-d", "postgres"]

    def sql(statement):
        return subprocess.check_output(psql + ["-c", statement], env=env, text=True).strip()

    def apply(filename):
        subprocess.run(psql + ["-1", "-f", MIGRATIONS / filename], env=env, check=True)

    def wait_for(condition):
        deadline = time.monotonic() + 5
        while sql("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE " + condition + ")") != "t":
            if time.monotonic() > deadline:
                raise AssertionError("Database session never reached " + condition)
            time.sleep(0.01)

    def race(first, second):
        # Prove session B actually blocked on A before committing A.
        with subprocess.Popen(psql, env=dict(env, PGAPPNAME="claim_a"), text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as a:
            a.stdin.write("BEGIN; SET ROLE service_role; " + first + ";\n")
            a.stdin.flush()
            wait_for("application_name = 'claim_a' AND state = 'idle in transaction'")
            with subprocess.Popen(psql + ["-c", "SET ROLE service_role; " + second],
                                  env=dict(env, PGAPPNAME="claim_b"), text=True, stdout=subprocess.PIPE) as b:
                wait_for("application_name = 'claim_b' AND wait_event_type = 'Lock'")
                left = a.communicate("COMMIT;\n")[0].strip()
                right = b.communicate()[0].strip()
                assert a.returncode == b.returncode == 0
                return left, right

    sql("""
        CREATE ROLE anon;
        CREATE ROLE authenticated;
        CREATE ROLE service_role BYPASSRLS;
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (id uuid PRIMARY KEY, aud text, role text, email text);
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
        CREATE FUNCTION public.mfa_satisfied() RETURNS boolean LANGUAGE sql AS 'SELECT true';
        CREATE SCHEMA cron;
        CREATE TABLE cron.job (jobname text);
        CREATE FUNCTION cron.schedule(text, text, text) RETURNS bigint LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION cron.unschedule(text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    """)
    apply("20261204120000_dollar_credit_balance.sql")
    apply("20261225160200_credit_hold_six_minutes.sql")
    user, other, empty, step = (uuid4() for _ in range(4))
    sql(f"""
        INSERT INTO auth.users (id) VALUES ('{user}'), ('{other}'), ('{empty}');
        INSERT INTO credit_balances (user_id, balance_micros) VALUES ('{user}', 100), ('{other}', 100);
    """)
    legacy = sql(f"SELECT hold_id FROM credit_hold('{user}', 10, 10, 'reply')")
    apply("20261227222450_credit_hold_once.sql")
    signature = "public.credit_hold_once(uuid,bigint,bigint,text,uuid,jsonb)"
    for role, allowed in [("anon", "f"), ("authenticated", "f"), ("service_role", "t")]:
        assert sql(f"SELECT has_function_privilege('{role}', '{signature}', 'EXECUTE')") == allowed
    assert sql(f"SELECT step_id IS NULL AND credit_release(id) FROM credit_holds WHERE id = '{legacy}'") == "t"
    sql(f"""
        DO $$
        BEGIN
          PERFORM credit_hold_once('{user}', 100, 1, 'reply', NULL);
          RAISE EXCEPTION 'Missing step was accepted';
        EXCEPTION WHEN null_value_not_allowed THEN NULL;
        END $$;
    """)
    print("PASS grants, existing holds and null step rejection")

    def claim(who, key):
        return f"SELECT * FROM credit_hold_once('{who}', 100, 1, 'reply', '{key}')"

    def service(statement):
        return sql("SET ROLE service_role; " + statement)

    def balance(who):
        return sql(f"SELECT balance_micros, held_micros FROM credit_balances WHERE user_id = '{who}'")

    assert service(claim(empty, step)) == ""
    first = f"""SELECT * FROM credit_hold_once('{user}', 100, 1, 'reply', '{step}', '{{"model":"first"}}')"""
    won, blocked = race(first, claim(user, step))
    hold, amount, status = won.split("|")
    assert hold and amount == "100" and status == "" and blocked == "||pending"
    assert sql(f"SELECT meta->>'model' FROM credit_holds WHERE id = '{hold}'") == "first"
    assert balance(user) == "100|100"
    assert service(claim(user, uuid4())) == ""
    assert service(claim(user, step)) == "||pending"
    assert sql(f"SELECT count(*) FROM credit_holds WHERE user_id = '{user}' AND step_id = '{step}'") == "1"
    print("PASS concurrent duplicate claim, no balance, insufficient funds and pending replay")

    # The other account may use exactly the same step ID.
    second = service(claim(other, step)).split("|")[0]
    assert second and second != hold
    settle = f"SELECT charged_micros FROM credit_settle('{hold}', 150, 'first')"
    assert race(settle, f"SELECT credit_release('{hold}')") == ("100", "f")
    assert balance(user) == "0|0"
    assert service(claim(user, step)) == "||charged"
    assert service(settle) == ""
    assert sql(f"SELECT count(*), sum(amount_micros) FROM credit_transactions WHERE user_id = '{user}'") == "1|-100"
    assert balance(other) == "100|100"
    print("PASS user isolation, competing settlement and release, capped charge and charged replay")

    assert race(f"SELECT credit_release('{second}')",
                f"SELECT charged_micros FROM credit_settle('{second}', 20)") == ("t", "")
    retry = service(claim(other, step)).split("|")[0]
    assert retry and retry != second
    sql(f"UPDATE credit_holds SET expires_at = now() - interval '1 second' WHERE id = '{retry}'")
    fresh = service(claim(other, step)).split("|")[0]
    assert fresh and fresh not in (second, retry)
    assert sql(f"SELECT outcome FROM credit_holds WHERE id = '{retry}'") == "expired"
    assert service(f"SELECT charged_micros FROM credit_settle('{retry}', 50)") == ""
    assert service(f"SELECT credit_release('{retry}')") == "f"
    assert balance(other) == "100|100"
    pay = f"SELECT charged_micros FROM credit_settle('{fresh}', 40)"
    assert race(pay, pay) == ("40", "")
    assert balance(other) == "60|0"
    assert service(claim(other, step)) == "||charged"
    assert sql(f"SELECT count(*) FROM credit_transactions WHERE user_id = '{other}'") == "1"
    print("PASS release retry, expiry retry, stale worker and competing settlements")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without -O so assertions are enabled")
    version = subprocess.check_output([PG / "postgres", "--version"], text=True).strip()
    if "PostgreSQL) 17." not in version:
        raise RuntimeError("Expected PostgreSQL 17, got " + version)
    print(version)
    with TemporaryDirectory(prefix="credit-", dir="/tmp") as socket:
        env = {"PATH": os.environ["PATH"], "HOME": socket, "LC_ALL": "C"}
        data = Path(socket) / "data"
        subprocess.run([PG / "initdb", "-D", data, "-U", "postgres", "-E", "UTF8", "--locale=C",
                        "--auth-host=reject", "--auth-local=trust", "--no-sync"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        ctl = [PG / "pg_ctl", "-s", "-w", "-D", data]
        subprocess.run(ctl + ["start", "-l", Path(socket) / "log", "-o", f"-F -h '' -k {socket}"],
                       env=env, check=True)
        try:
            test_claims(socket)
        finally:
            subprocess.run(ctl + ["stop", "-m", "immediate"], env=env, check=True)
