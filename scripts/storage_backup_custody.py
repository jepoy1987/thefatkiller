#!/usr/bin/env python3
"""Offline, signed per-run archive inventory and bounded copy reconciliation.

Requires age and OpenSSL Ed25519 on a trusted, single-writer operations runner.
No network, cloud credentials, automatic scheduling, or automatic restore.
"""
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

spec = importlib.util.spec_from_file_location("storage_backup", Path(__file__).with_name("storage-backup.py"))
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
BackupError = backup.BackupError
VERSION = "tfk.storage-custody.v1"
UTC = dt.timezone.utc


def require(value, message):
    if not value:
        raise BackupError(message)


def regular(path, private=False):
    path = Path(path)
    mode = path.lstat().st_mode
    require(stat.S_ISREG(mode), "Expected regular non-symlink file")
    if private:
        require(mode & 0o077 == 0, "Private key permissions too broad")
    return path


def directory(path):
    path = Path(path)
    require(stat.S_ISDIR(path.lstat().st_mode), "Expected real run directory")
    require(path.stat().st_mode & 0o077 == 0, "Run directory must be private")
    return path.resolve()


def hash_file(path):
    with regular(path).open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def crypto(args):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, check=False)
    require(result.returncode == 0, "Custody signing or verification failed")
    return result.stdout


def public_fingerprint(public_key, openssl="openssl"):
    der = crypto([openssl, "pkey", "-pubin", "-in", regular(public_key), "-outform", "DER"])
    require(len(der) == 44 and der.startswith(bytes.fromhex("302a300506032b6570032100")),
            "Expected Ed25519 public key")
    return hashlib.sha256(der).hexdigest()


def recovery_fingerprint(identity, age_keygen="age-keygen"):
    recipient = crypto([age_keygen, "-y", regular(identity, private=True)]).strip()
    require(recipient.startswith(b"age1") and not any(c in recipient for c in (b"\n", b"\r", b" ")),
            "Expected a single native age recovery identity")
    return hashlib.sha256(recipient).hexdigest()


def signed_record(run_dir, work_dir, identity, run_id, expected_count, age_binary="age", age_keygen="age-keygen"):
    """Verify every encrypted archive before creating a minimal signable record."""
    run_dir = directory(run_dir)
    directory(work_dir)
    identity = regular(identity, private=True)
    require(run_dir not in identity.resolve().parents, "Recovery identity must be outside archive directory")
    rows = []
    for archive in sorted(run_dir.iterdir()):
        regular(archive)
        require(archive.name.endswith(".tar.age"), "Unexpected file in archive run directory")
        digest = hash_file(archive)
        metadata = backup.verified_archive_metadata(archive, work_dir, identity, age_binary)
        require(metadata["run_id"] == run_id and hash_file(archive) == digest,
                "Archive run mismatch or changed during inspection")
        rows.append({"name": archive.name, "bucket_group": metadata["bucket_group"],
                     "delete_by": metadata["delete_by"], "sha256": digest,
                     "bytes": archive.stat().st_size})
    require(expected_count in (1, 2) and len(rows) == expected_count,
            "Archive count differs from trusted exporter completion")
    record = {"schema": VERSION, "run_id": run_id, "recovery_key_sha256": recovery_fingerprint(identity, age_keygen),
              "archives": rows}
    validate_record(record, run_id)
    return record


def validate_record(record, run_id):
    require(isinstance(record, dict) and set(record) == {"schema", "run_id", "recovery_key_sha256", "archives"}
            and record["schema"] == VERSION and record["run_id"] == run_id and
            isinstance(run_id, str) and re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}", run_id),
            "Custody catalog schema or expected run mismatch")
    require(isinstance(record["recovery_key_sha256"], str) and
            re.fullmatch(r"[0-9a-f]{64}", record["recovery_key_sha256"]),
            "Invalid recovery identity fingerprint")
    rows = record["archives"]
    require(isinstance(rows, list) and 1 <= len(rows) <= 2, "Invalid catalog archive count")
    groups = set()
    for row in rows:
        require(isinstance(row, dict) and set(row) == {"name", "bucket_group", "delete_by", "sha256", "bytes"},
                "Invalid catalog record")
        group = row["bucket_group"]
        require(group in backup.BUCKETS and group not in groups, "Duplicate or invalid group")
        groups.add(group)
        if group == "food-analysis":
            try:
                deadline = dt.datetime.fromisoformat(row["delete_by"])
                require(deadline.utcoffset() == dt.timedelta(0), "UTC deadline required")
            except (TypeError, ValueError) as error:
                raise BackupError("Invalid signed expiry") from error
            suffix = "food-delete-by-" + deadline.strftime("%Y%m%dT%H%M%SZ")
        else:
            require(row["delete_by"] is None, "Progress cannot have food expiry")
            suffix = "progress"
        require(row["name"] == run_id + "-" + suffix + ".tar.age" and
                isinstance(row["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", row["sha256"]) and
                type(row["bytes"]) is int and row["bytes"] > 0,
                "Invalid signed archive identity")
    require("progress-photos" in groups, "Progress archive missing from catalog")


def sign_catalog(record, catalog, signature, signing_key, openssl="openssl"):
    """Sign an inspected record, under a separately controlled signer identity."""
    validate_record(record, record["run_id"])
    signing_key = regular(signing_key, private=True)
    catalog, signature = Path(catalog), Path(signature)
    require(catalog != signature and not catalog.exists() and not signature.exists(),
            "Refusing to overwrite custody evidence")
    for p in (catalog, signature):
        directory(p.parent)
    # Exclusive creation: partial evidence is removed if signing fails.
    created = []
    try:
        with os.fdopen(os.open(catalog, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as handle:
            created.append(catalog)
            handle.write(json.dumps(record, sort_keys=True, separators=(",", ":")).encode())
        with os.fdopen(os.open(signature, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as handle:
            created.append(signature)
            signed = crypto([openssl, "pkeyutl", "-sign", "-rawin", "-inkey", signing_key, "-in", catalog])
            require(len(signed) == 64, "Expected Ed25519 signature")
            handle.write(signed)
    except BaseException:
        for p in created:
            p.unlink(missing_ok=True)
        raise


def load_catalog(catalog, signature, public_key, expected_fingerprint, expected_run, openssl="openssl"):
    public_key = regular(public_key)
    require(public_key.stat().st_size <= 16384, "Invalid public key size")
    pub_bytes = public_key.read_bytes()
    catalog, signature = regular(catalog), regular(signature)
    require(catalog.stat().st_size <= 65536 and signature.stat().st_size == 64,
            "Invalid catalog or Ed25519 signature size")
    # Verify exactly the captured bytes, not a second read of a mutable catalog.
    raw, sig = catalog.read_bytes(), signature.read_bytes()
    with tempfile.TemporaryDirectory(prefix="tfk-custody-signature-") as tmp:
        data, signed, pinned = Path(tmp)/"catalog", Path(tmp)/"signature", Path(tmp)/"public.pem"
        data.write_bytes(raw)
        signed.write_bytes(sig)
        pinned.write_bytes(pub_bytes)
        require(public_fingerprint(pinned, openssl) == expected_fingerprint,
                "Custody public key pin mismatch")
        crypto([openssl, "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey",
                pinned, "-in", data, "-sigfile", signed])
    try:
        record = json.loads(raw)
    except (UnicodeError, ValueError) as error:
        raise BackupError("Unreadable signed catalog") from error
    validate_record(record, expected_run)
    return record


def reconcile(run_dir, record, now=None, apply=False):
    """Validate the entire copy before deleting anything. Only signed expiry is used.

    Operator must hold an exclusive run-directory lease throughout; this is not
    an atomic cross-store transaction. Missing current archives fail closed.
    """
    run_dir = directory(run_dir)
    validate_record(record, record["run_id"])
    now = now or dt.datetime.now(UTC)
    require(now.utcoffset() is not None, "Timezone required")
    expected = {r["name"]: r for r in record["archives"]}
    actual = {p.name: p for p in run_dir.iterdir()}
    require(set(actual) <= set(expected), "Unexpected/renamed archive; reconcile manually")
    expired = []
    for name, row in expected.items():
        past = row["delete_by"] is not None and dt.datetime.fromisoformat(row["delete_by"]) <= now
        if name not in actual:
            require(past, "Current archive missing")
            continue
        p = regular(actual[name])
        require(p.stat().st_size == row["bytes"] and hash_file(p) == row["sha256"],
                "Archive does not match authenticated receipt")
        if past:
            expired.append(p)
    if apply:
        # Recheck each candidate immediately before removing it.
        for p in expired:
            row = expected[p.name]
            require(regular(p).stat().st_size == row["bytes"] and hash_file(p) == row["sha256"],
                    "Archive changed before deletion")
            p.unlink()
    return {"status": "PRUNE_APPLIED" if apply else "RECONCILED",
            "expired_count": len(expired), "present_count": len(actual) - (len(expired) if apply else 0)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    seal = commands.add_parser("seal", help="inspect and sign a fresh export")
    check = commands.add_parser("reconcile", help="verify signed run inventory and inspect expiry")
    for command in (seal, check):
        command.add_argument("--run-dir", required=True)
        command.add_argument("--run-id", required=True)
        command.add_argument("--catalog", required=True)
        command.add_argument("--signature", required=True)
    seal.add_argument("--expected-archive-count", type=int, choices=(1, 2), required=True,
                      help="From trusted exporter completion; not a directory count")
    seal.add_argument("--work-dir", required=True)
    seal.add_argument("--identity", required=True)
    seal.add_argument("--signing-key", required=True)
    check.add_argument("--public-key", required=True)
    check.add_argument("--public-key-sha256", required=True)
    check.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.command == "seal":
            root = directory(args.run_dir)
            require(all(root not in Path(p).resolve().parents for p in
                        (args.catalog, args.signature, args.signing_key, args.work_dir)),
                    "Custody evidence, key and work directory must be independent of the archive directory")
            record = signed_record(root, args.work_dir, args.identity, args.run_id, args.expected_archive_count)
            sign_catalog(record, args.catalog, args.signature, args.signing_key)
            result = {"status": "SEALED", "archive_count": len(record["archives"])}
        else:
            record = load_catalog(args.catalog, args.signature, args.public_key,
                                  args.public_key_sha256, args.run_id)
            result = reconcile(args.run_dir, record, apply=args.apply)
        print(json.dumps(result, sort_keys=True))
        return 0
    except (BackupError, OSError, subprocess.SubprocessError, ValueError, TypeError) as error:
        print("CUSTODY_FAILED: " + (str(error) if isinstance(error, BackupError) else "invalid or unavailable local input"), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
