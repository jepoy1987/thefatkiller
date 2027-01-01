#!/usr/bin/env python3
"""Strict, real concurrent-session security regression; fresh disposable loopback DB only.

Uses authenticated role and synthetic MFA session/approval fixtures, not a hosted
JWT, provider API, payment or service credential. Provider SQL models a trusted
writer at the database boundary, not an implemented Stripe webhook.
Exit 1 on any failed safety invariant; no expected-failure suppression.
"""
from __future__ import annotations

import json
import os
import queue
import re
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass

if os.environ.get("TFK_DISPOSABLE_LOCAL") != "1":
    raise SystemExit("Explicit disposable environment required")
if os.environ.get("PGHOST") != "127.0.0.1" or os.environ.get("PGDATABASE") != "postgres":
    raise SystemExit("Loopback postgres database required")
PORT = int(os.environ["PGPORT"])
if not 1024 < PORT < 65536:
    raise SystemExit("Non-privileged loopback port required")
PSQL = ["psql", "-X", "-qAt", "-h", "127.0.0.1", "-p", str(PORT), "-U", "postgres", "-d", "postgres",
        "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
CURRENT = "('active','trialing','past_due','incomplete')"


def uid():
    return str(uuid.uuid4())


def sql(statement):
    result = subprocess.run(PSQL, input=statement, text=True, capture_output=True, timeout=15)
    if result.returncode:
        raise RuntimeError("Fixture/observer SQL failed: " + (re.search(r"ERROR:  ([0-9A-Z]{5})", result.stderr) or ["", "unknown"])[1])
    return result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""


def istrue(statement):
    return sql(statement) == "t"


def safety(value, message):
    if not value:
        raise AssertionError(message)


@dataclass
class Outcome:
    code: str
    result: str


class Session:
    def __init__(self, prefix):
        self.name = "tfk_race_" + uuid.uuid4().hex
        self.output = queue.Queue()
        self.errors = []
        self.process = subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                        text=True, bufsize=1)
        self.reader = threading.Thread(target=self._read, args=(self.process.stdout, self.output), daemon=True)
        self.errreader = threading.Thread(target=self._read, args=(self.process.stderr, self.errors), daemon=True)
        self.reader.start()
        self.errreader.start()
        self.send(f"set application_name='{self.name}'; set statement_timeout='20s'; set lock_timeout='15s'; "
                  "begin isolation level read committed; " + prefix)

    @staticmethod
    def _read(stream, dest):
        for line in stream:
            if isinstance(dest, list):
                dest.append(line.rstrip())
            else:
                dest.put(line.rstrip())

    def send(self, statement):
        if self.process.poll() is not None:
            raise RuntimeError("SQL session exited unexpectedly")
        self.process.stdin.write(statement + "\n")
        self.process.stdin.flush()

    def hold(self, statement):
        self.send(statement + "; select 'RACE_HOLDER_READY';")
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                if self.output.get(timeout=.1) == "RACE_HOLDER_READY":
                    return
            except queue.Empty:
                if self.process.poll() is not None:
                    break
        if self.process.poll() is not None:
            raise RuntimeError("Holder did not acquire lock: " + self.outcome().code)
        raise RuntimeError("Holder never became ready")

    def start(self, statement):
        self.send(statement + "; commit;\n\\q")

    def release(self, commit=True):
        self.send(("commit" if commit else "rollback") + ";\n\\q")
        if self.outcome().code != "00000":
            raise RuntimeError("Holder could not finish transaction")

    def outcome(self):
        self.process.wait(timeout=22)
        self.reader.join(timeout=2)
        self.errreader.join(timeout=2)
        values = []
        while not self.output.empty():
            values.append(self.output.get_nowait())
        if self.process.returncode == 0:
            return Outcome("00000", values[-1] if values else "")
        match = re.search(r"ERROR:  ([0-9A-Z]{5}):", "\n".join(self.errors))
        return Outcome(match.group(1) if match else "UNKNOWN", "")

    def close(self):
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait(timeout=5)
        self.reader.join(timeout=1)
        self.errreader.join(timeout=1)


def wait_until(predicate, message, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(.04)
    raise RuntimeError(message)


def blocked(waiter, holder):
    return istrue(f"""select exists(select 1 from pg_stat_activity w,pg_stat_activity h
      where w.application_name='{waiter.name}' and h.application_name='{holder.name}'
      and h.pid=any(pg_blocking_pids(w.pid)));""")


def race(holder_prefix, holder_query, waiter_prefix, waiter_query, *, commit=True, while_blocked=None):
    h = Session(holder_prefix)
    w = None
    try:
        h.hold(holder_query)
        w = Session(waiter_prefix)
        w.start(waiter_query)
        wait_until(lambda: blocked(w, h), "Schedule not verified: waiting session did not block on holder")
        if while_blocked:
            while_blocked()
        h.release(commit)
        return w.outcome()
    finally:
        if w:
            w.close()
        h.close()


def owner():
    return ""


def provider():
    return "set local role service_role;"


class Fixture:
    def __init__(self):
        self.a, self.b, self.member, self.approver, self.coach = (uid() for _ in range(5))
        self.ids = (self.a, self.b, self.member, self.approver, self.coach)
        self.cases = []
        self.factors = {}
        self.sessions = {}
        self.init()

    def init(self):
        values = ",".join(f"('{u}','authenticated','authenticated','{u}@concurrency.example.test','{{}}','{{}}')" for u in self.ids)
        sql(f"insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values {values}; "
            f"update public.user_roles set role='admin' where user_id in ('{self.a}','{self.b}'); "
            f"update public.user_roles set role='coach' where user_id='{self.coach}';")
        for actor in (self.a, self.b):
            factor, session = uid(), uid()
            self.factors[actor], self.sessions[actor] = factor, session
            sql(f"""insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
                    values('{factor}','{actor}','totp','verified',now(),now());
                insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at)
                    values('{session}','{actor}','{factor}','aal2',now(),now());
                insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
                    values(gen_random_uuid(),'{session}','totp',now(),now());
                insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by)
                    values('{factor}','{actor}','{self.approver}');""")

    def actor(self, actor=None):
        actor = actor or self.a
        session = self.sessions[actor]
        return f"""set local role authenticated;
          select set_config('request.jwt.claims',jsonb_build_object('sub','{actor}','aal','aal2',
          'session_id','{session}','amr',jsonb_build_array(jsonb_build_object('method','totp',
          'timestamp',floor(extract(epoch from now())))))::text,true);"""

    def case(self, action, actor=None, plan=None, coach=None, expiry=3600, membership=86400):
        actor = actor or self.a
        c = uid()
        self.cases.append(c)
        columns = "id,operator_id,target_id,approved_by,action,expires_at"
        values = f"'{c}','{actor}','{self.member}','{self.approver}','{action}',clock_timestamp()+interval '{expiry} seconds'"
        if plan:
            columns += ",plan_code,membership_end"
            values += f",'{plan}',clock_timestamp()+interval '{membership} seconds'"
        if coach:
            columns += ",coach_id"
            values += f",'{coach}'"
        sql(f"insert into private.admin_case_grants({columns}) values({values});")
        return c

    def ledger(self, case):
        return sql(f"""select uses||':'||(select count(*) from private.admin_case_audit where case_id='{case}')
            from private.admin_case_grants where id='{case}';""")

    def support(self, case):
        return f"select public.admin_support_lookup('{self.member}','{case}')"

    def internal(self, plan="premium"):
        return f"select public.admin_assign_internal_plan('{self.member}','{plan}')"

    def billing_lock(self):
        return f"select pg_advisory_xact_lock(hashtextextended('{self.member}',0))"

    def provider_insert(self, status="active"):
        return f"""insert into public.user_subscriptions(user_id,plan_id,status,provider,provider_customer_id,provider_subscription_id)
          select '{self.member}',id,'{status}','stripe','synthetic-customer','synthetic-subscription'
          from public.plans where code='premium'"""

    def current_rows(self):
        return sql(f"""select coalesce(string_agg(s.provider||':'||p.code||':'||s.status,',' order by s.id),'')
         from public.user_subscriptions s join public.plans p on p.id=s.plan_id
         where s.user_id='{self.member}' and s.status in {CURRENT};""")

    def provider_rows(self):
        return sql(f"""select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]')::text from public.user_subscriptions s
          where s.user_id='{self.member}' and s.provider='stripe';""")

    def cleanup(self):
        ids = ",".join(f"'{u}'" for u in self.ids)
        # Audit isn't cascading by design. Remove only our synthetic records.
        sql(f"delete from private.admin_case_audit where operator_id in ({ids}) or target_id in ({ids}); "
            f"delete from auth.users where id in ({ids}); "
            "update private.admin_operations_config set internal_grants_enabled=false;")
        # Check full synthetic Auth-session/factor and owner-case cascades too.
        safety(istrue(f"""select not exists(select 1 from auth.users where id in ({ids}))
          and not exists(select 1 from auth.sessions where user_id in ({ids}))
          and not exists(select 1 from auth.mfa_factors where user_id in ({ids}))
          and not exists(select 1 from private.admin_case_grants where operator_id in ({ids}) or target_id in ({ids}))
          and not exists(select 1 from private.admin_case_audit where operator_id in ({ids}) or target_id in ({ids}));"""),
               "Synthetic fixture cleanup incomplete")


def enable_billing():
    sql("update private.admin_operations_config set internal_grants_enabled=true;")


def expect(out, codes, message):
    safety(out.code in codes, f"{message} (observed SQLSTATE {out.code})")


def one_role(f):
    c = f.case("grant_coach_role")
    q = f"select public.admin_grant_coach_role('{f.member}')"
    out = race(f.actor(), q, f.actor(), q)
    expect(out, {"42501"}, "Second role grant should be denied")
    safety(f.ledger(c) == "1:1" and istrue(f"select role='coach' from public.user_roles where user_id='{f.member}'"), "Exactly one role/audit required")


def rollback_case(f):
    c = f.case("grant_coach_role")
    q = f"select public.admin_grant_coach_role('{f.member}')"
    out = race(f.actor(), q, f.actor(), q, commit=False)
    expect(out, {"00000"}, "Retry after rollback should succeed")
    safety(f.ledger(c) == "1:1" and istrue(f"select role='coach' from public.user_roles where user_id='{f.member}'"), "Rolled-back attempt must not consume case or ledger")


def one_assignment(f):
    c = f.case("assign_coach", coach=f.coach)
    q = f"select public.admin_assign_coach_client('{f.coach}','{f.member}')"
    out = race(f.actor(), q, f.actor(), q)
    expect(out, {"42501"}, "Second use of assignment case should be denied")
    safety(f.ledger(c) == "1:1" and istrue(f"select count(*)=1 from public.coach_client_relationships where client_user_id='{f.member}' and coach_user_id='{f.coach}'"), "Exactly one assignment and ledger event required")


def support_cap(f):
    c = f.case("support_lookup")
    q = f.support(c)
    sql("begin;" + f.actor() + ";".join([q] * 9) + ";commit;")
    safety(f.ledger(c) == "9:9", "Nine actual prior support reads required")
    out = race(f.actor(), q, f.actor(), q)
    expect(out, {"42501"}, "Eleventh support read must be denied")
    safety(f.ledger(c) == "10:10", "Exactly ten support reads and audit events required")


def revoke_case(f):
    c = f.case("support_lookup")
    out = race(owner(), f"update private.admin_case_grants set revoked_at=clock_timestamp() where id='{c}'",
               f.actor(), f.support(c))
    expect(out, {"42501"}, "Revocation committed before lock acquired must deny use")
    safety(f.ledger(c) == "0:0", "Revoked case must not consume use or write success")


def expire_case(f):
    c = f.case("support_lookup", expiry=4)
    def expire():
        safety(istrue(f"select expires_at>clock_timestamp() from private.admin_case_grants where id='{c}'"), "Case was not valid when queued")
        wait_until(lambda: istrue(f"select expires_at<=clock_timestamp() from private.admin_case_grants where id='{c}'"), "Expiry not reached")
    out = race(owner(), f"select id from private.admin_case_grants where id='{c}' for update",
               f.actor(), f.support(c), while_blocked=expire)
    safety(out.code == "42501" and f.ledger(c) == "0:0", f"Case expiry while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)})")


def revoke_mfa_while_case_waits(f):
    c = f.case("support_lookup")
    def revoke():
        sql(f"update private.admin_mfa_approved_factors set revoked_at=clock_timestamp() where factor_id='{f.factors[f.a]}';")
    out = race(owner(), f"select id from private.admin_case_grants where id='{c}' for update",
               f.actor(), f.support(c), while_blocked=revoke)
    safety(out.code == "42501" and f.ledger(c) == "0:0", f"MFA revocation while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)})")


def delete_target_while_case_waits(f):
    c = f.case("support_lookup")
    def delete_request():
        sql(f"begin; set local role authenticated; select set_config('request.jwt.claim.sub','{f.member}',true); select public.request_account_deletion('DELETE MY ACCOUNT'); commit;")
    out = race(owner(), f"select id from private.admin_case_grants where id='{c}' for update",
               f.actor(), f.support(c), while_blocked=delete_request)
    safety(out.code == "42501" and f.ledger(c) == "0:0", f"Pending deletion while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)})")


def one_internal(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(f.actor(), f.internal(), f.actor(), f.internal())
    expect(out, {"42501"}, "Second use of billing case should be denied")
    safety(f.ledger(c) == "1:1" and f.current_rows() == "internal:premium:active", "Exactly one active plan and ledger required")


def distinct_cases(f):
    enable_billing()
    c1 = f.case("grant_internal_plan", plan="premium")
    c2 = f.case("grant_internal_plan", actor=f.b, plan="coach")
    out = race(f.actor(), f.internal(), f.actor(f.b), f.internal("coach"))
    expect(out, {"00000"}, "Independent explicit cases should serialize, not deadlock")
    safety(f.ledger(c1) == f.ledger(c2) == "1:1" and f.current_rows() == "internal:coach:active", "Second authorized plan must be sole current row")
    safety(istrue(f"select count(*)=1 from public.user_subscriptions where user_id='{f.member}' and provider='internal' and status='expired'"), "Previous internal plan retained as history")


def provider_wins(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(provider(), f.provider_insert(), f.actor(), f.internal())
    expect(out, {"42501", "23505"}, "Provider-wins conflict must fail closed")
    safety(f.ledger(c) == "0:0" and f.current_rows() == "stripe:premium:active", "Provider row must remain current; case unused")
    rows = json.loads(f.provider_rows())
    safety(len(rows) == 1 and rows[0]["provider_customer_id"] == "synthetic-customer" and rows[0]["provider_subscription_id"] == "synthetic-subscription", "Provider identifiers must remain unchanged")


def administrator_wins(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(f.actor(), f.internal(), provider(), f.provider_insert())
    expect(out, {"23505"}, "Competing provider insert must not create duplicate current state")
    safety(f.ledger(c) == "1:1" and f.current_rows() == "internal:premium:active" and f.provider_rows() == "[]", "Current-state uniqueness and audit required")


def provider_update(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    sql(f.provider_insert("trialing") + ";")
    out = race(provider(), f"update public.user_subscriptions set status='active' where user_id='{f.member}' and provider='stripe'",
               f.actor(), f.internal())
    expect(out, {"42501"}, "External provider row must not be expired by admin")
    safety(f.ledger(c) == "0:0" and f.current_rows() == "stripe:premium:active", "Provider transition must win without admin mutation")
    rows = json.loads(f.provider_rows())
    safety(len(rows) == 1 and rows[0]["provider_subscription_id"] == "synthetic-subscription", "Provider row preserved")


def expire_membership(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium", membership=4)
    def expire():
        safety(istrue(f"select membership_end>clock_timestamp() from private.admin_case_grants where id='{c}'"), "Membership was not valid when queued")
        wait_until(lambda: istrue(f"select membership_end<=clock_timestamp() from private.admin_case_grants where id='{c}'"), "Membership expiry not reached")
    out = race(owner(), f.billing_lock(), f.actor(), f.internal(), while_blocked=expire)
    safety(out.code == "42501" and f.ledger(c) == "0:0" and f.current_rows() == "", f"Membership expiry while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)}, current={bool(f.current_rows())})")


def expire_billing_case(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium", expiry=4)
    def expire():
        safety(istrue(f"select expires_at>clock_timestamp() from private.admin_case_grants where id='{c}'"), "Billing case not valid when queued")
        wait_until(lambda: istrue(f"select expires_at<=clock_timestamp() from private.admin_case_grants where id='{c}'"), "Case expiry not reached")
    out = race(owner(), f.billing_lock(), f.actor(), f.internal(), while_blocked=expire)
    safety(out.code == "42501" and f.ledger(c) == "0:0" and f.current_rows() == "", f"Billing case expiry while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)}, current={bool(f.current_rows())})")


def disable_billing_while_waiting(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(owner(), f.billing_lock(), f.actor(), f.internal(),
               while_blocked=lambda: sql("update private.admin_operations_config set internal_grants_enabled=false;"))
    safety(out.code == "42501" and f.ledger(c) == "0:0" and f.current_rows() == "", f"Billing disable while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)}, current={bool(f.current_rows())})")


def revoke_mfa_while_billing_waits(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(owner(), f.billing_lock(), f.actor(), f.internal(),
               while_blocked=lambda: sql(f"delete from auth.sessions where id='{f.sessions[f.a]}';"))
    safety(out.code == "42501" and f.ledger(c) == "0:0" and f.current_rows() == "", f"Session revocation while queued must deny (SQLSTATE {out.code}, uses:audit {f.ledger(c)}, current={bool(f.current_rows())})")


def rollback_billing_case(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(f.actor(), f.internal(), f.actor(), f.internal(), commit=False)
    expect(out, {"00000"}, "Billing retry after rollback should succeed")
    safety(f.ledger(c) == "1:1" and f.current_rows() == "internal:premium:active", "Exactly one current plan and one success ledger required")
    safety(istrue(f"select count(*)=1 from public.user_subscriptions where user_id='{f.member}'"), "First rolled-back plan must not leave history")


def provider_rollback(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = race(provider(), f.provider_insert(), f.actor(), f.internal(), commit=False)
    expect(out, {"00000"}, "Provider rollback must allow the independently authorized internal grant")
    safety(f.ledger(c) == "1:1" and f.current_rows() == "internal:premium:active" and f.provider_rows() == "[]",
           "Provider rollback must leave no provider row and exactly one valid internal grant")


def target_deletion_while_billing_waits(f):
    enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    def delete_request():
        sql(f"begin; set local role authenticated; select set_config('request.jwt.claim.sub','{f.member}',true); select public.request_account_deletion('DELETE MY ACCOUNT'); commit;")
    out = race(owner(), f.billing_lock(), f.actor(), f.internal(), while_blocked=delete_request)
    expect(out, {"42501"}, "Pending deletion during billing wait must deny write")
    safety(f.ledger(c) == "0:0" and f.current_rows() == "", "Deletion denial must roll back grant consumption and audit")

SCENARIOS = [
    ("C01 same role case, concurrent use", one_role),
    ("C02 first transaction rollback, second retry", rollback_case),
    ("C03 same assignment case, concurrent use", one_assignment),
    ("C04 support final tenth use vs eleventh", support_cap),
    ("C05 case revoked before waiting lock acquired", revoke_case),
    ("C06 support case expires during wait", expire_case),
    ("C07 MFA approval revoked during case wait", revoke_mfa_while_case_waits),
    ("C08 target deletion committed during case wait", delete_target_while_case_waits),
    ("B01 same billing case, concurrent use", one_internal),
    ("B02 independent authorized cases serialize", distinct_cases),
    ("B03 provider insert wins current-state race", provider_wins),
    ("B04 admin insert wins; duplicate provider rejected", administrator_wins),
    ("B05 provider update wins row-lock race", provider_update),
    ("B06 membership expiry during billing lock wait", expire_membership),
    ("B07 case expires during billing lock wait", expire_billing_case),
    ("B08 owner disables internal grants during wait", disable_billing_while_waiting),
    ("B09 Auth session revoked during billing wait", revoke_mfa_while_billing_waits),
    ("B10 first billing transaction rollback, second retry", rollback_billing_case),
    ("B11 competing provider transaction rolls back", provider_rollback),
    ("B12 pending target deletion during billing wait", target_deletion_while_billing_waits),
]


def main():
    # Deliberately refuse even a loopback database if it has any existing users,
    # case rows or billing records: the configured service must be disposable.
    if not istrue("""select inet_server_addr()=inet '127.0.0.1' and current_database()='postgres'
      and not exists(select 1 from auth.users) and not exists(select 1 from public.user_subscriptions)
      and not exists(select 1 from private.admin_case_grants) and not exists(select 1 from private.admin_case_audit)
      and (select not internal_grants_enabled from private.admin_operations_config where singleton);"""):
        raise SystemExit("Database is not a fresh disposable test target")
    counts = """select concat_ws(':',(select count(*) from auth.users),(select count(*) from auth.sessions),
      (select count(*) from auth.mfa_factors),(select count(*) from auth.mfa_amr_claims),
      (select count(*) from private.admin_mfa_approved_factors),(select count(*) from private.admin_case_grants),
      (select count(*) from private.admin_case_audit),(select count(*) from public.user_subscriptions),
      (select count(*) from private.account_deletions),(select count(*) from public.coach_client_relationships),
      (select count(*) from public.coaching_privacy_settings))"""
    before=sql(counts)
    passed, failed, errors = 0, 0, 0
    for name, run in SCENARIOS:
        fixture = Fixture()
        try:
            run(fixture)
            print("PASS:", name, flush=True)
            passed += 1
        except AssertionError as exc:
            print("FAIL:", name, "-", str(exc), flush=True)
            failed += 1
        except Exception as exc:
            print("ERROR:", name, "-", str(exc), flush=True)
            errors += 1
        finally:
            fixture.cleanup()
    safety(sql(counts)==before and istrue("select not internal_grants_enabled from private.admin_operations_config where singleton"),
           "Auth/application fixture count or billing enablement changed")
    print("Fixture cleanup verified: Auth sessions, factors, AMR, approvals, cases, audit, subscriptions, deletion queue, relationships and privacy rows restored; billing disabled", flush=True)
    print(f"Concurrency results: {passed}/{len(SCENARIOS)} passed; {failed} failed safety invariants; {errors} harness errors", flush=True)
    return 1 if failed or errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
