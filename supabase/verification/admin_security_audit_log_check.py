"""Verify bounded security-event records from a disposable local PostgreSQL log."""
import datetime
import json
import pathlib
import sys
import uuid

records = []
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    marker = "LOG:  TFK_ADMIN_SECURITY "
    if marker in line:
        records.append(json.loads(line.split(marker, 1)[1]))
assert records, "No security denial events found"
keys = {"version", "event", "operation", "reason", "actor_id", "occurred_at"}
operations = {"support_lookup", "grant_coach_role", "assign_coach", "grant_internal_plan"}
reasons = {"mfa_required", "role_required", "authorization_denied", "invalid_operation", "conflict", "operation_failed"}
for event in records:
    assert set(event) == keys
    assert event["version"] == 1 and event["event"] == "admin_operation_failure"
    assert event["operation"] in operations and event["reason"] in reasons
    if event["actor_id"] is not None:
        uuid.UUID(event["actor_id"])
    datetime.datetime.fromisoformat(event["occurred_at"])
assert {(event["operation"], event["reason"]) for event in records}.issuperset(
    {(action, "mfa_required") for action in operations})
assert {"authorization_denied", "role_required", "mfa_required"}.issubset({e["reason"] for e in records})
print(f"PASS: {len(records)} bounded server-log denial events; all four privileged operations, required denial categories, exact allowlisted keys")
