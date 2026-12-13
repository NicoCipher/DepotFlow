"""Exercise both commit orders using only the isolated PG17 CI clone."""
import json
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor

DB = "depotflow_crate_count_race"
PSQL = ["psql", "-h", "/tmp", "-p", "55439", "-d", DB, "-XqAt", "-v", "ON_ERROR_STOP=1"]
BUSINESS = "89b00000-0000-4000-9000-000000000021"
ACTOR = "89b00000-0000-4000-8000-000000000002"
CRATE = "89b00000-0000-4000-9000-000000000031"
SAVED = "89b00000-0000-4000-9000-000000000108"
CLOSED = "89b00000-0000-4000-9000-000000000109"
BEGIN = f"""begin;
set local statement_timeout='8s';
set local idle_in_transaction_session_timeout='12s';
set local role authenticated;
set local "request.jwt.claim.sub"='{ACTOR}';
"""


def run(sql, application="crate-race-admin"):
    return subprocess.run(
        PSQL, input=sql, capture_output=True, text=True, timeout=12,
        env=dict(os.environ, PGAPPNAME=application),
    )


def checked(sql):
    result = run(sql)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def hold_first(first, second, second_name):
    # The holder does not commit until PostgreSQL reports a real advisory-lock
    # wait on the other connection; this isn't based on a timing guess.
    with subprocess.Popen(
        PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    ) as holder:
        try:
            holder.stdin.write(BEGIN + first + "\nselect 'holder-ready';\n")
            holder.stdin.flush()
            response = json.loads(holder.stdout.readline())
            assert holder.stdout.readline().strip() == "holder-ready"
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(run, BEGIN + second + "\ncommit;\n", second_name)
                try:
                    stop = time.monotonic() + 5
                    while time.monotonic() < stop:
                        if checked(f"""select exists(select 1 from pg_stat_activity
                            where datname='{DB}' and application_name='{second_name}'
                            and wait_event_type='Lock' and wait_event='advisory');""") == "t":
                            break
                        assert not pending.done(), "Second operation finished without the request lock"
                        time.sleep(0.04)
                    else:
                        raise AssertionError("Second operation was never observed waiting on the request lock")
                finally:
                    holder.stdin.write("commit;\n\\q\n")
                    holder.stdin.flush()
                outcome = pending.result(timeout=12)
            assert holder.wait(timeout=8) == 0, holder.stderr.read()
            return response, outcome
        finally:
            if holder.poll() is None:
                holder.kill()


def count(req, qty, expected):
    return (f"select public.count_business_empty_crates('{BUSINESS}','{req}','{CRATE}',"
            f"{qty},{expected},'2026-10-18');")


def close(req):
    return f"select public.close_business_empty_crate_count('{BUSINESS}','{req}');"


assert checked(f"select current_database() = '{DB}'") == "t"
assert checked(f"select quantity from public.empty_crate_stock where crate_type_id='{CRATE}'") == "4"

writer, closer = hold_first(count(SAVED, 5, 4), close(SAVED), "crate-race-close-waits")
assert writer["quantity"] == 5
assert closer.returncode == 0, closer.stderr
recovered = json.loads(closer.stdout)
assert recovered == {**writer, "status": "recorded", "businessDate": "2026-10-18"}, recovered

closed, writer = hold_first(close(CLOSED), count(CLOSED, 99, 5), "crate-race-write-waits")
assert closed == {"status": "closed", "businessId": BUSINESS, "requestId": CLOSED}, closed
assert writer.returncode != 0 and "closed and cannot be saved" in writer.stderr, writer.stderr

assert checked(f"select quantity from public.empty_crate_stock where crate_type_id='{CRATE}'") == "5"
assert checked(f"""select count(*) from private.business_empty_crate_counts
  where business_id='{BUSINESS}' and request_id in ('{SAVED}','{CLOSED}');""") == "1"
assert checked(f"""select count(*) from private.business_empty_crate_count_fences
  where business_id='{BUSINESS}' and request_id='{CLOSED}';""") == "1"
print("PASS: both request lock orders settle exactly once without changing stock on late write")
