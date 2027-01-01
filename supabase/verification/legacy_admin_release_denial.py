#!/usr/bin/env python3
"""Final-head denial fence. The 20+8 historical lock races remain mandatory
on the pre-lockdown contract; new privacy races test the supported head APIs.
These probes deliberately do not wait on locks: disabled APIs must reject
before reaching legacy case or billing mutation logic.
"""
import admin_case_billing_concurrency as b

def main():
    f = b.Fixture()
    try:
        case_id = f.case("support_lookup")
        # A legitimate historical case and approved, live MFA actor still
        # cannot enter the quarantined RPC on the current release.
        commands = [
            f.support(case_id),
            f.internal(),
            f"select public.admin_grant_coach_role('{f.member}')",
            f"select public.admin_assign_coach_client('{f.coach}','{f.member}')",
            "select public.admin_mfa_ready()",
        ]
        before = f.current_rows()
        for command in commands:
            session = b.Session(f.actor())
            try:
                session.start(command)
                b.expect(session.outcome(), {"42501"}, "Quarantined administrator RPC must deny")
            finally:
                session.close()
            b.safety(f.ledger(case_id) == "0:0", "No legacy case consumption/audit")
            b.safety(f.current_rows() == before, "No billing mutation")
        print(f"Legacy administrator fence: {len(commands)}/{len(commands)} denied; case and billing unchanged")
    finally:
        f.cleanup()

if __name__ == "__main__":
    main()
