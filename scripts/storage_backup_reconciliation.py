#!/usr/bin/env python3
"""Offline recovery hold planner. Never writes to a database or archive copy."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import uuid
from urllib.parse import urlsplit

import storage_backup_custody as custody

backup = custody.backup
require, BackupError = custody.require, custody.BackupError
UTC = dt.timezone.utc
VERSION = "tfk.recovery-checkpoint.v1"
LIMIT = 10000
MAX_AGE = dt.timedelta(minutes=5)


def timestamp(value):
    try:
        t = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        require(t.utcoffset() is not None, "Timestamp must have timezone")
        return t.astimezone(UTC)
    except (TypeError, AttributeError, ValueError) as error:
        raise BackupError("Invalid checkpoint timestamp") from error


def identity(value):
    try:
        result = str(uuid.UUID(value))
        require(result == value, "Noncanonical account/object identity")
        return result
    except (ValueError, TypeError, AttributeError) as error:
        raise BackupError("Invalid UUID") from error


def digest(domain, value):
    return hashlib.sha256((domain+"\x00"+json.dumps(value, sort_keys=True, separators=(",", ":"))).encode()).hexdigest()


def source_token(value):
    require(isinstance(value, str) and len(value) <= 250, "Invalid authoritative source URL")
    parsed = urlsplit(value)
    require(parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and
            not parsed.password and not parsed.query and not parsed.fragment and parsed.path in ("", "/"),
            "Invalid authoritative source URL")
    return digest("tfk-recovery-source-v1", value.rstrip("/"))


def account_token(value):
    return digest("tfk-recovery-account-v1", identity(value))


def object_token(row):
    """Bind source reference, owner, media path and Storage generation metadata."""
    bucket, path, owner = row["bucket"], row["path"], identity(row["application_owner_id"])
    backup.safe_object_path(bucket, path, owner)
    require(row["source_table"] == {"progress-photos":"progress_photos", "food-analysis":"food_photo_analyses"}[bucket],
            "Invalid source table")
    if bucket == "food-analysis":
        require(row["food_status"] in ("pending", "failed"), "Invalid food status")
        expiry = timestamp(row["food_expires_at"]).isoformat()
    else:
        require(row["food_status"] is None and row["food_expires_at"] is None, "Invalid progress status")
        expiry = None
    return digest("tfk-recovery-object-v1", [
        bucket, path, owner, row["source_table"], identity(row["source_id"]),
        timestamp(row["source_created_at"]).isoformat(), row["food_status"], expiry,
        identity(row["storage_id"]), timestamp(row["storage_updated_at"]).isoformat(),
    ])


def build_checkpoint(snapshot, source, challenge):
    require(isinstance(snapshot, dict) and set(snapshot) == {"observed_at", "active_accounts", "media"},
            "Invalid authoritative snapshot")
    accounts, media = snapshot["active_accounts"], snapshot["media"]
    require(isinstance(accounts, list) and isinstance(media, list) and
            len(accounts) <= LIMIT and len(media) <= LIMIT, "Snapshot exceeds bound; no partial checkpoint")
    ids = set(accounts)
    require(len(ids) == len(accounts), "Duplicate active account")
    objects = []
    for row in media:
        require(row["application_owner_id"] in ids, "Media owner absent from authoritative roster")
        if row["bucket"] == "food-analysis":
            require(timestamp(row["food_expires_at"]) > timestamp(snapshot["observed_at"]), "Expired snapshot media")
        objects.append(object_token(row))
    result = {"schema": VERSION, "source": source_token(source), "challenge": challenge,
              "observed_at": timestamp(snapshot["observed_at"]).isoformat(),
              "accounts": sorted(account_token(a) for a in accounts),
              "objects": sorted(objects)}
    validate(result, source, challenge)
    return result


def validate(record, source, challenge, now=None):
    require(isinstance(record, dict) and set(record) ==
            {"schema", "source", "challenge", "observed_at", "accounts", "objects"} and
            record["schema"] == VERSION and record["source"] == source_token(source) and record["challenge"] == challenge and
            isinstance(challenge, str) and re.fullmatch(r"[0-9a-f]{32}", challenge),
            "Unexpected source or recovery challenge")
    now = now or dt.datetime.now(UTC)
    observed = timestamp(record["observed_at"])
    require(now-MAX_AGE <= observed <= now, "Stale or future authoritative checkpoint")
    for values in (record["accounts"], record["objects"]):
        require(isinstance(values, list) and len(values) <= LIMIT and
                all(isinstance(v, str) and re.fullmatch(r"[0-9a-f]{64}", v) for v in values) and
                values == sorted(set(values)), "Invalid or duplicate checkpoint commitments")


def seal(snapshot, source, challenge, record_path, signature_path, private_key):
    record = build_checkpoint(snapshot, source, challenge)
    private_key = custody.regular(private_key, private=True)
    record_path, signature_path = Path(record_path), Path(signature_path)
    require(record_path != signature_path, "Distinct receipt paths required")
    for p in (record_path, signature_path):
        custody.directory(p.parent)
    created = []
    try:
        with os.fdopen(os.open(record_path, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600), "wb") as handle:
            created.append(record_path)
            handle.write(json.dumps(record, sort_keys=True, separators=(",", ":")).encode())
        sig = custody.crypto(["openssl", "pkeyutl", "-sign", "-rawin", "-inkey", private_key, "-in", record_path])
        require(len(sig) == 64, "Expected Ed25519 checkpoint signature")
        with os.fdopen(os.open(signature_path, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600), "wb") as handle:
            created.append(signature_path)
            handle.write(sig)
    except BaseException:
        for p in created:
            p.unlink(missing_ok=True)
        raise
    return record


def load(record_path, signature_path, public_key, pin, source, challenge):
    paths = [custody.regular(p) for p in (record_path, signature_path, public_key)]
    require(paths[0].stat().st_size <= 2_000_000 and paths[1].stat().st_size == 64 and
            paths[2].stat().st_size <= 16384, "Invalid checkpoint file size")
    with tempfile.TemporaryDirectory(prefix="tfk-checkpoint-") as tmp:
        files = [Path(tmp)/n for n in ("record", "sig", "pub")]
        for dst, src in zip(files, paths):
            dst.write_bytes(src.read_bytes())
        require(custody.public_fingerprint(files[2]) == pin, "Checkpoint signing key pin mismatch")
        custody.crypto(["openssl","pkeyutl","-verify","-rawin","-pubin","-inkey",files[2],"-in",files[0],"-sigfile",files[1]])
        record = json.loads(files[0].read_bytes())
    validate(record, source, challenge)
    return record


def compare_accounts(restored_ids, checkpoint):
    """Every historical Auth user not positively active is a recovery blocker."""
    require(isinstance(restored_ids, list) and len(restored_ids) <= LIMIT, "Invalid/bounded clone roster required")
    tokens = [account_token(a) for a in restored_ids]
    require(len(set(tokens)) == len(tokens), "Duplicate restored account")
    active = set(checkpoint["accounts"])
    return {"restored_accounts": len(tokens), "hold_accounts": sum(t not in active for t in tokens)}


def plan(run_dir, catalog, checkpoint, work_dir, recovery_identity, source, challenge,
         age_binary="age", age_keygen="age-keygen"):
    """Classify complete archives, never decrypt already-expired food archives.

    Must receive independently authenticated catalog/checkpoint. A mixed archive
    is held as a whole, even if it contains otherwise eligible data.
    """
    validate(checkpoint, source, challenge)
    custody.reconcile(run_dir, catalog)
    require(custody.recovery_fingerprint(recovery_identity, age_keygen) == catalog["recovery_key_sha256"],
            "Recovery identity does not match signed archive catalog")
    directory = custody.directory(run_dir)
    work_dir = custody.directory(work_dir)
    active, current = set(checkpoint["accounts"]), set(checkpoint["objects"])
    items = []
    for row in catalog["archives"]:
        archive = directory/row["name"]
        if row["delete_by"] is not None and timestamp(row["delete_by"]) <= dt.datetime.now(UTC):
            items.append({"name": row["name"], "status": "HOLD_EXPIRED" if archive.exists() else "EXPIRED_ABSENT"})
            continue
        # verify exact captured signed bytes again after extraction; no export
        # of plaintext, no restored file operation, no retention deletion.
        with tempfile.TemporaryDirectory(prefix="tfk-recovery-plan-", dir=work_dir) as tmp:
            root = Path(tmp)
            tar, extracted = root/"backup.tar", root/"content"
            extracted.mkdir(mode=0o700)
            custody.crypto([age_binary,"--decrypt","--identity",recovery_identity,"--output",tar,archive])
            backup._safe_extract(tar, extracted)
            backup.verify_directory(extracted)
            manifest = json.loads((extracted/"manifest.json").read_text())
            contract = backup.archive_contract(manifest)
            require(all(contract[k] == row[k] for k in ("name", "bucket_group", "delete_by")) and
                    contract["run_id"] == catalog["run_id"] and source_token(manifest["source_project_url"]) == checkpoint["source"] and
                    custody.hash_file(archive) == row["sha256"], "Archive contract/digest mismatch")
            denied = sum(account_token(e["application_owner_id"]) not in active or object_token(e) not in current
                         for e in manifest["objects"])
            items.append({"name": row["name"], "status": "HOLD_RECONCILIATION" if denied else "ELIGIBLE_FOR_REVIEW",
                          "object_count": len(manifest["objects"]), "hold_objects": denied})
    validate(checkpoint, source, challenge)
    return items


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    sign = sub.add_parser("seal-checkpoint")
    review = sub.add_parser("plan")
    for s in (sign, review):
        s.add_argument("--source", required=True)
        s.add_argument("--challenge", required=True)
        s.add_argument("--checkpoint", required=True)
        s.add_argument("--checkpoint-signature", required=True)
    sign.add_argument("--snapshot", required=True)
    sign.add_argument("--checkpoint-signing-key", required=True)
    for flag in ("checkpoint-public-key", "checkpoint-public-key-sha256", "archive-public-key",
                 "archive-public-key-sha256", "run-dir", "run-id", "catalog", "signature",
                 "work-dir", "identity", "restored-roster"):
        review.add_argument("--"+flag, required=True)
    args = p.parse_args()
    os.umask(0o077)
    try:
        if args.command == "seal-checkpoint":
            snapshot = custody.regular(args.snapshot, private=True)
            require(snapshot.stat().st_size <= 16_000_000, "Snapshot too large")
            r = seal(json.loads(snapshot.read_bytes()), args.source, args.challenge,
                     args.checkpoint, args.checkpoint_signature, args.checkpoint_signing_key)
            out = {"status":"SEALED", "accounts":len(r["accounts"]), "objects":len(r["objects"])}
        else:
            require(args.checkpoint_public_key_sha256 != args.archive_public_key_sha256,
                    "Checkpoint and archive provenance must have independent trust pins")
            checkpoint = load(args.checkpoint, args.checkpoint_signature, args.checkpoint_public_key,
                              args.checkpoint_public_key_sha256, args.source, args.challenge)
            records = custody.load_catalog(args.catalog, args.signature, args.archive_public_key,
                                           args.archive_public_key_sha256, args.run_id)
            roster = custody.regular(args.restored_roster, private=True)
            require(roster.stat().st_size <= 1_000_000, "Clone roster too large")
            out = {**compare_accounts(json.loads(roster.read_bytes()), checkpoint),
                   "archives":plan(args.run_dir, records, checkpoint, args.work_dir, args.identity, args.source, args.challenge)}
            out["status"] = "REVIEW_REQUIRED"  # never an automatic restore or release authorization
        print(json.dumps(out, sort_keys=True))
        return 0
    except (BackupError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        print("RECONCILIATION_FAILED: " + (str(error) if isinstance(error, BackupError) else "invalid or unavailable input"))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
