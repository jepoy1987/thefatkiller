#!/usr/bin/env python3
"""Additional real-session regressions for post-lock authorization hardening.

Uses the same disposable-only fixture runner as PR #50, without altering its
20 scenarios. No hosted access, real tokens, provider credentials or payments.
"""
import admin_case_billing_concurrency as base


def revoke_role_waiting(f):
    c = f.case("support_lookup")
    out = base.race(base.owner(), f"select id from private.admin_case_grants where id='{c}' for update",
                    f.actor(), f.support(c), while_blocked=lambda: base.sql(
                        f"update public.user_roles set role='user' where user_id='{f.a}';"))
    base.expect(out, {"42501"}, "Role revoked during case wait must deny")
    base.safety(f.ledger(c) == "0:0", "Revoked role must not consume case or ledger")


def mfa_age_waiting(f):
    c = f.case("support_lookup")
    sid = f.sessions[f.a]
    # Server AMR and signed-token fixture represent an MFA verification just
    # under 15 minutes old. Observe expiry on the database clock while queued.
    base.sql(f"""update auth.mfa_amr_claims set created_at=clock_timestamp()-interval '896 seconds',
      updated_at=clock_timestamp()-interval '896 seconds' where session_id='{sid}';""")
    # Auth table is not client-readable: construct the synthetic JWT timestamp
    # from the owner observer and preserve the exact value in the claims fixture.
    epoch = base.sql(f"select floor(extract(epoch from created_at)) from auth.mfa_amr_claims where session_id='{sid}';")
    prefix = f.actor() + f"""select set_config('request.jwt.claims',jsonb_build_object('sub','{f.a}',
      'aal','aal2','session_id','{sid}','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',{epoch})))::text,true);"""
    def expire():
        base.safety(base.istrue(f"select greatest(created_at,updated_at)+interval '15 minutes'>clock_timestamp() from auth.mfa_amr_claims where session_id='{sid}'"), "MFA not fresh when queued")
        base.wait_until(lambda: base.istrue(f"select greatest(created_at,updated_at)+interval '15 minutes'<=clock_timestamp() from auth.mfa_amr_claims where session_id='{sid}'"), "MFA expiry did not occur")
    out = base.race(base.owner(), f"select id from private.admin_case_grants where id='{c}' for update",
                    prefix, f.support(c), while_blocked=expire)
    base.expect(out, {"42501"}, "Wall-clock MFA expiry during wait must deny")
    base.safety(f.ledger(c) == "0:0", "Expired verification must not consume case or audit")


def revoke_session_on_unique_wait(f):
    base.enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    # The provider INSERT remains uncommitted. The administrator gets past
    # explicit locks and blocks on the current-state unique index. Roll back
    # the provider after committed Auth revocation; provisional write must fail.
    out = base.race(base.provider(), f.provider_insert(), f.actor(), f.internal(), commit=False,
                    while_blocked=lambda: base.sql(f"delete from auth.sessions where id='{f.sessions[f.a]}';"))
    base.expect(out, {"42501"}, "Revoked session during uniqueness wait must deny even after provider rollback")
    base.safety(f.ledger(c) == "0:0" and f.current_rows() == "" and f.provider_rows() == "[]",
                "Provisional internal write and success case/audit must roll back")


def disable_on_unique_wait(f):
    base.enable_billing()
    c = f.case("grant_internal_plan", plan="premium")
    out = base.race(base.provider(), f.provider_insert(), f.actor(), f.internal(), commit=False,
                    while_blocked=lambda: base.sql("update private.admin_operations_config set internal_grants_enabled=false;"))
    base.expect(out, {"42501"}, "Owner disable during uniqueness wait must deny even after provider rollback")
    base.safety(f.ledger(c) == "0:0" and f.current_rows() == "" and f.provider_rows() == "[]",
                "Late config failure must roll back the provisional grant")


def revoke_after_linearization(f):
    c = f.case("support_lookup")
    # Completed SQL holds auth rows through commit; concurrent sign-out waits.
    out = base.race(f.actor(), f.support(c), base.owner(), f"delete from auth.sessions where id='{f.sessions[f.a]}'")
    base.expect(out, {"00000"}, "Session revocation should serialize after the first permitted transaction")
    base.safety(f.ledger(c) == "1:1", "Only the completed support request used its case")
    waiter = base.Session(f.actor())
    try:
        waiter.start(f.support(c))
        base.expect(waiter.outcome(), {"42501"}, "Next request with revoked session must deny")
        base.safety(f.ledger(c) == "1:1", "No later use or success audit")
    finally:
        waiter.close()


def reject_repeatable_read(f):
    c = f.case("support_lookup")
    waiter = base.Session("set transaction isolation level repeatable read; " + f.actor())
    try:
        waiter.start(f.support(c))
        base.expect(waiter.outcome(), {"42501"}, "Repeatable-read operations cannot promise fresh post-lock snapshots")
        base.safety(f.ledger(c) == "0:0", "Non-read-committed operation must not consume anything")
    finally:
        waiter.close()


def case_lock_timeout(f):
    c = f.case("support_lookup")
    holder = base.Session(base.owner())
    waiter = None
    try:
        holder.hold(f"select id from private.admin_case_grants where id='{c}' for update")
        waiter = base.Session(f.actor() + "set local lock_timeout='700ms';")
        waiter.start(f.support(c))
        base.wait_until(lambda: base.blocked(waiter, holder), "Lock-timeout schedule was not observed", timeout=3)
        base.expect(waiter.outcome(), {"55P03"}, "Lock timeout must fail closed")
        holder.release()
        base.safety(f.ledger(c) == "0:0", "Timeout must not consume the case or write audit")
    finally:
        if waiter:
            waiter.close()
        holder.close()


def role_write_wait(f):
    c = f.case("grant_coach_role")
    # Block a target role row, not a case row; revoke approval after the case
    # was locked, while waiting for the target role mutation lock.
    out = base.race(base.owner(), f"select user_id from public.user_roles where user_id='{f.member}' for update",
                    f.actor(), f"select public.admin_grant_coach_role('{f.member}')",
                    while_blocked=lambda: base.sql(f"update private.admin_mfa_approved_factors set revoked_at=clock_timestamp() where factor_id='{f.factors[f.a]}';"))
    base.expect(out, {"42501"}, "Revoked approval during role mutation wait must deny")
    base.safety(f.ledger(c) == "0:0" and base.istrue(f"select role='user' from public.user_roles where user_id='{f.member}'"), "Role unchanged; no case/audit consumption")


if __name__ == "__main__":
    base.SCENARIOS = [
        ("R01 operator role revoked during case wait", revoke_role_waiting),
        ("R02 real wall-clock MFA expiry during case wait", mfa_age_waiting),
        ("R03 Auth revocation during provider unique-index wait", revoke_session_on_unique_wait),
        ("R04 disable switch during provider unique-index wait", disable_on_unique_wait),
        ("R05 revocation after successful linearization serializes, next call denied", revoke_after_linearization),
        ("R06 repeatable read fails closed", reject_repeatable_read),
        ("R07 lock timeout rolls back usage/audit", case_lock_timeout),
        ("R08 MFA revocation during target role row wait", role_write_wait),
    ]
    raise SystemExit(base.main())
