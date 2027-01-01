#!/usr/bin/env python3
"""Run one explicit stage of the two-database local release regression.
Both stages must pass; a passing head is not a release approval. Use only
fresh disposable local databases with no users, no active cron jobs, no
production credentials and no provider/registry network.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
CURRENT_ONLY = {
    "tracking_only_eligibility_consent.test.sql",
    "server_eligibility_optional_consent.test.sql",
    "tracking_member_privacy_account_access.test.sql",
    "protected_privacy_fulfillment.test.sql",
    "comprehensive_privacy_billing_owner.test.sql",
    "secure_media_privacy_fulfillment.test.sql",
    "release_tracking_exact_contract.test.sql",
}
BASE_RACES = ("admin_case_billing_concurrency", "admin_post_lock_revalidation",
              "sandbox_provider_event_reconciliation", "sandbox_retry_recovery")
HEAD_RACES = ("legacy_admin_release_denial", "sandbox_provider_event_reconciliation",
              "sandbox_retry_recovery", "privacy_release_concurrency")
ROW_COUNTS = """select format('select %L, count(*) from %I.%I;',n.nspname||'.'||c.relname,n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and (n.nspname in ('public','private') or
 (n.nspname='auth' and c.relname in ('users','sessions','mfa_factors','mfa_amr_claims')) or
 (n.nspname='storage' and c.relname='objects'))
order by 1
\\gexec
"""

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("baseline", "head"))
    stage = parser.parse_args().stage
    if (os.environ.get("TFK_DISPOSABLE_LOCAL") != "1"
        or os.environ.get("PGHOST") != "127.0.0.1"
        or os.environ.get("PGDATABASE") != "postgres"
        or os.environ.get("PGUSER") != "postgres"
        or not 1024 < int(os.environ.get("PGPORT", "0")) < 65536
        or any(os.environ.get(k) for k in ("PGSERVICE", "PGSERVICEFILE", "PGHOSTADDR", "PGOPTIONS"))):
        parser.error("Explicit disposable loopback PostgreSQL environment required")
    psql = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"]
    def query(statement):
        return subprocess.run(psql, input=statement, text=True, check=True,
                              stdout=subprocess.PIPE, timeout=30).stdout.strip()

    preflight = query("""select inet_server_addr()::text,
     (select count(*) from auth.users),
     coalesce(current_setting('cron.launch_active_jobs',true),'unknown'),
     to_regclass('private.tracking_policy_documents') is not null,
     to_regprocedure('public.tfk_member_reviewed_media(uuid)') is not null,
     exists(select 1 from pg_policy where polname='tfk_tracking_only_lockdown');""")
    expected = "127.0.0.1/32|0|off|f|f|f" if stage == "baseline" else "127.0.0.1/32|0|off|t|t|t"
    # PostgreSQL inet text may include or omit the host mask.
    if preflight.replace("127.0.0.1/32", "127.0.0.1") != expected.replace("127.0.0.1/32", "127.0.0.1"):
        raise SystemExit("Preflight failed: wrong stage, nonempty Auth, or active cron")
    suites = {p.name: p for p in (ROOT / "tests").glob("*.test.sql")}
    if len(suites) != 45 or not CURRENT_ONLY <= suites.keys():
        raise SystemExit("Unexpected SQL suite inventory; reconcile both stages explicitly")
    selected = sorted(suites.keys() - CURRENT_ONLY if stage == "baseline" else suites.keys())
    before = query(ROW_COUNTS)
    failed = False
    try:
        result = subprocess.run(["pg_prove", *(str(suites[name]) for name in selected)], timeout=120)
        failed |= result.returncode != 0
        for name in BASE_RACES if stage == "baseline" else HEAD_RACES:
            result = subprocess.run([sys.executable, str(ROOT/"verification"/(name+".py"))], timeout=240,
                                    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
            failed |= result.returncode != 0
    finally:
        if query(ROW_COUNTS) != before:
            print("FAIL: synthetic fixture counts differ", file=sys.stderr)
            failed = True
    print(f"{stage}: {'FAIL' if failed else 'PASS'}; both stages and independent release gates required")
    return int(failed)

if __name__ == "__main__":
    raise SystemExit(main())
