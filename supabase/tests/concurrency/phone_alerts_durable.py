"""Real PG17, disposable Verify database workflow only. No network transport.

The supplied fixture JWT sub simulates the already-authenticated boundary; it
does not test signing, PostgREST, VAPID, worker settings, or browser delivery.
Read committed and explicit row locks: postgresql.org/docs/17/explicit-locking.html
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import time
from uuid import uuid4


if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
    raise SystemExit("Disposable hosted Verify database job only")

BASE = [
    "/usr/bin/stdbuf", "-oL", "-eL", "/usr/bin/psql", "-h", "/tmp", "-p", "55439", "-U", "postgres",
    "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
]
# Do not inherit any PG URL, service, password, startup, or options environment.
ENV = {
    "PATH": "/usr/bin:/bin",
    "HOME": "/nonexistent",
    "LC_ALL": "C",
    "PGOPTIONS": "-c statement_timeout=8000 -c idle_in_transaction_session_timeout=12000",
}
ROOT = Path(__file__).resolve().parents[3]
DB = "df_phone_fixture_" + uuid4().hex
OWNER, FOREIGN, A, B, C, DEVICE, EP1, EP2, EP3, EP4 = map(str, (uuid4() for _ in range(10)))


def sql(query, db=DB, name="df_phone_probe"):
    return subprocess.run(
        BASE + ["-d", db], env={**ENV, "PGAPPNAME": name}, input=query,
        text=True, capture_output=True, timeout=15, check=False,
    )


def checked(query, db=DB, name="df_phone_probe"):
    result = sql(query, db, name)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def reject(query):
    result = sql(query)
    assert result.returncode != 0 and "42501" in result.stderr, result.stderr


def actor(query, identity=OWNER, role="authenticated"):
    return (
        f'begin; set local role {role}; set local "request.jwt.claim.sub" = \'{identity}\';'
        f" {query}; commit;"
    )


def consent(depot, seen, enabled):
    return f"select phone_fixture.set_consent('{depot}','{DEVICE}',{seen},{str(enabled).lower()})"


def claim(depot, episode, owner=OWNER):
    return f"select phone_fixture.claim('{depot}','{owner}','{DEVICE}','{episode}')"


def queue(depot, episode, revision):
    # Fixture insertion only: no production stock writes or event/queue trigger.
    checked(
        "insert into phone_fixture.outbox (depot_id,owner_id,binding,episode,consent_revision)"
        f" values ('{depot}','{OWNER}','{DEVICE}','{episode}',{revision})"
        " on conflict do nothing"
    )


def claimed(depot, episode, owner=OWNER, name="df_phone_worker"):
    return checked(actor(claim(depot, episode, owner), owner, "service_role"), name=name)


def consumed(depot, episode):
    return checked(
        "select attempt_consumed from phone_fixture.outbox"
        f" where depot_id='{depot}' and episode='{episode}'"
    )


@contextmanager
def held(query):
    proc = subprocess.Popen(
        BASE + ["-d", DB], env={**ENV, "PGAPPNAME": "df_phone_lock_holder"},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    try:
        proc.stdin.write(query + "\n\\echo df_lock_barrier\n")
        proc.stdin.flush()
        output = []
        for line in proc.stdout:
            if line.strip() == "df_lock_barrier":
                break
            output.append(line.strip())
        else:
            raise AssertionError(proc.stderr.read())
        yield proc, [value for value in output if value]
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.communicate(timeout=5)


def release(proc):
    proc.stdin.write("commit;\n")
    proc.stdin.flush()
    proc.stdin.close()
    proc.stdin = None
    _, error = proc.communicate(timeout=12)
    assert proc.returncode == 0, error


def has_blocked(name):
    # Verify actual simultaneous contention independent of arbitrary sleeps.
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        if checked(
            "select exists(select 1 from pg_stat_activity"
            f" where datname=current_database() and application_name='{name}'"
            " and cardinality(pg_blocking_pids(pid)) > 0)"
        ) == "t":
            return
        time.sleep(0.025)
    raise AssertionError("Expected an independently observed blocked backend")


def run_proof():
    # The foundation migration assumes this namespace from older migrations.
    checked("create schema private; revoke all on schema private from public")
    for path in (
        ROOT / "supabase/tests/bootstrap.sql",
        ROOT / "supabase/migrations/20261016020000_private_business_membership_foundation.sql",
        ROOT / "supabase/tests/fixtures/phone_alerts_durable.sql",
    ):
        checked(path.read_text(encoding="utf-8"))
    checked(f"""
insert into auth.users(id) values ('{OWNER}'),('{FOREIGN}');
insert into private.businesses(id,status) values ('{A}','active'),('{B}','active'),('{C}','active');
insert into private.business_memberships(business_id,user_id,status) values
  ('{A}','{OWNER}','active'),('{B}','{OWNER}','active'),('{C}','{FOREIGN}','active');
""")

    reject(actor(consent(A, 0, True), FOREIGN))
    reject(actor(consent(A, 0, True), role="anon"))
    reject(actor(consent(A, 0, True), identity=""))  # authenticated role, absent subject
    assert checked(actor(consent(A, 0, True))) == "1"
    assert checked(actor(consent(B, 0, True))) == "1"
    reject(actor(consent(A, 1, False), FOREIGN))
    reject(actor("select revision,enabled from phone_fixture.consent", FOREIGN))
    reject(actor(consent(C, 0, True), FOREIGN))  # own depot, another owner's device
    reject(actor("select endpoint,mock_key from phone_fixture.device"))
    reject(actor("select endpoint,mock_key from phone_fixture.device", role="service_role"))
    reject(actor("update phone_fixture.outbox set attempt_consumed=false", role="service_role"))
    reject(actor(claim(A, EP1)))
    reject(actor(consent(A, 1, False), role="service_role"))
    assert checked("select count(*) from phone_fixture.device") == "1"
    print("PASS signed-boundary simulation and private ACLs (two owners)")

    queue(A, EP1, 1)
    revoke_a = actor(consent(A, 1, False)).removesuffix(" commit;")
    with ThreadPoolExecutor(max_workers=1) as pool, held(revoke_a) as (proc, output):
        assert output == ["2"], output
        loser = pool.submit(claimed, A, EP1, OWNER, "df_phone_optout_race")
        has_blocked("df_phone_optout_race")
        release(proc)
        assert loser.result() == ""
    assert consumed(A, EP1) == "f"
    assert checked(actor(consent(A, 1, True))) == ""  # stale client cannot re-enable
    assert checked(actor(consent(A, 2, True))) == "3"
    assert claimed(A, EP1) == ""  # a new consent revision doesn't revive old work
    queue(B, EP2, 1)
    assert claimed(B, EP2, FOREIGN) == ""
    claim_b = actor(claim(B, EP2), OWNER, "service_role").removesuffix(" commit;")
    with ThreadPoolExecutor(max_workers=1) as pool, held(claim_b) as (proc, output):
        assert len(output) == 1 and json.loads(output[0]) == {
            "title": "DepotFlow",
            "body": "Open DepotFlow to see what needs attention.",
            "path": "/businesses",
        }
        loser = pool.submit(claimed, B, EP2, OWNER, "df_phone_claim_race")
        has_blocked("df_phone_claim_race")
        release(proc)
        assert loser.result() == ""
    # First claimant exits after commit; another worker/process sees the
    # durable consumed right even with no send result and identical enqueue.
    queue(B, EP2, 1)
    assert consumed(B, EP2) == "t"
    assert claimed(B, EP2, name="df_phone_worker_restarted") == ""
    print("PASS per-depot opt-out, consent epochs, and one committed claim across workers")

    queue(B, EP3, 1)
    disable_membership = (
        "begin; update private.business_memberships set status='disabled'"
        f" where business_id='{B}' and user_id='{OWNER}';"
    )
    with ThreadPoolExecutor(max_workers=1) as pool, held(disable_membership) as (proc, _):
        loser = pool.submit(claimed, B, EP3, OWNER, "df_phone_membership_race")
        has_blocked("df_phone_membership_race")
        release(proc)
        assert loser.result() == ""
    assert consumed(B, EP3) == "f"
    reject(actor(consent(B, 1, True)))
    checked(
        "update private.business_memberships set status='active'"
        f" where business_id='{B}' and user_id='{OWNER}'"
    )
    assert claimed(B, EP3) == ""  # old membership epoch can't reappear on reactivation
    assert checked(actor(consent(B, 1, True))) == "2"
    queue(B, EP4, 2)
    with held(actor(claim(B, EP4), OWNER, "service_role").removesuffix(" commit;")) as (_, output):
        assert len(output) == 1
        # Process dies before COMMIT. Its uncommitted result is never send permission.
    assert consumed(B, EP4) == "f"
    assert json.loads(claimed(B, EP4))["title"] == "DepotFlow"
    assert claimed(B, EP4) == ""
    print("PASS membership ordering, stale authority, and rollback vs committed restart")


assert checked(
    "select inet_server_addr() is null and current_user='postgres'"
    " and current_database()='postgres'"
    " and current_setting('port')='55439'"
    " and current_setting('server_version_num')::int / 10000 = 17", db="postgres"
) == "t", "Expected the local disposable PG17 Unix socket"
checked(f"create database {DB} template template0", db="postgres")
try:
    run_proof()
finally:
    # DB is randomly named, created above in this invocation, and contains
    # only fixture data. Process handles are closed before exact cleanup.
    checked(f"drop database {DB} with (force)", db="postgres")
