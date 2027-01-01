#!/usr/bin/env python3
"""Real age export/verification + independent local media recovery; synthetic only."""
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

import storage_media_rehearsal as media

dr, backup = media.dr, media.backup
q, req, passed = dr.q, dr.req, dr.passed
DENIED = (400, 401, 403, 404)
spec = importlib.util.spec_from_file_location("custody", dr.ROOT / "scripts/storage_backup_custody.py")
custody = importlib.util.module_from_spec(spec)
spec.loader.exec_module(custody)


def custody_rejected(fn, label):
    try:
        fn()
    except (custody.BackupError, backup.BackupError, OSError):
        passed(label)
        return
    raise AssertionError("Expected refusal: " + label)


def custody_checks(root, dest, work, secret, identity, wrong, result, age):
    # Use separate directories for archive copies, trust evidence and signer.
    signer, trust, offsite, rotated = [root/x for x in ("signer", "trust", "offsite", "rotated")]
    for d in (signer, trust, offsite, rotated):
        d.mkdir(mode=0o700)
    key, pub = signer/"signing.pem", trust/"public.pem"
    cli("openssl", "genpkey", "-algorithm", "ED25519", "-out", key)
    key.chmod(0o600)
    cli("openssl", "pkey", "-in", key, "-pubout", "-out", pub)
    pin = custody.public_fingerprint(pub)
    catalog, signature = trust/"catalog.json", trust/"catalog.sig"
    keygen = Path(os.environ["TFK_AGE_KEYGEN"])
    record = custody.signed_record(dest, work, identity, result["run_id"], len(result["archives"]), age, keygen)
    custody_rejected(lambda: custody.signed_record(dest, work, identity, result["run_id"], 1, age, keygen),
                     "Catalog sealing rejects archive count inconsistent with export completion")
    custody.sign_catalog(record, catalog, signature, key)
    verified = custody.load_catalog(catalog, signature, pub, pin, result["run_id"])
    req(verified == record, "catalog readback")
    req(set(verified) == {"schema", "run_id", "recovery_key_sha256", "archives"} and
        all(set(x) == {"name", "bucket_group", "delete_by", "sha256", "bytes"}
            for x in verified["archives"]), "catalog contains excess data")
    req(verified["recovery_key_sha256"] == custody.recovery_fingerprint(identity, keygen) and
        verified["recovery_key_sha256"] != custody.recovery_fingerprint(wrong, keygen),
        "recovery key fingerprint")
    passed("Separate Ed25519 signing identity authenticates minimal archive inventory and recovery key fingerprint")
    custody_rejected(lambda: custody.load_catalog(catalog, signature, pub, "0"*64, result["run_id"]),
                     "Untrusted signing-key pin rejected")
    custody_rejected(lambda: custody.load_catalog(catalog, signature, pub, pin, result["run_id"][:-1]+"x"),
                     "Unexpected run ID rejected")
    altered = trust/"altered.json"
    altered.write_bytes(catalog.read_bytes()+b" ")
    custody_rejected(lambda: custody.load_catalog(altered, signature, pub, pin, result["run_id"]),
                     "Edited catalog rejected")
    bad_sig = trust/"altered.sig"
    signature_bytes = signature.read_bytes()
    bad_sig.write_bytes(bytes([signature_bytes[0]^1])+signature_bytes[1:])
    custody_rejected(lambda: custody.load_catalog(catalog, bad_sig, pub, pin, result["run_id"]),
                     "Invalid catalog signature rejected")
    identity.chmod(0o644)
    try:
        custody_rejected(lambda: custody.signed_record(dest, work, identity, result["run_id"], len(result["archives"]), age, keygen),
                         "Over-permissive recovery identity rejected")
    finally:
        identity.chmod(0o600)
    custody_rejected(lambda: custody.signed_record(dest, work, secret/"missing.agekey", result["run_id"], len(result["archives"]), age, keygen),
                     "Missing recovery identity fails closed")
    custody_rejected(lambda: custody.signed_record(dest, work, wrong, result["run_id"], len(result["archives"]), age, keygen),
                     "Wrong recovery identity cannot seal catalog")
    # Independent byte copies; no key or catalog rides with the archives.
    for p in dest.iterdir():
        shutil.copyfile(p, offsite/p.name)
        (offsite/p.name).chmod(0o600)
    req(custody.reconcile(offsite, verified)["present_count"] == 2, "offsite copy")
    passed("Independent synthetic offsite directory reconciled against trusted external catalog")
    food = next(x for x in verified["archives"] if x["bucket_group"] == media.F)
    food_copy = offsite/food["name"]
    renamed = food_copy.with_name("renamed.tar.age")
    food_copy.rename(renamed)
    try:
        custody_rejected(lambda: custody.reconcile(offsite, verified, apply=True),
                         "Renamed encrypted archive blocks destructive reconciliation")
        media.rejected(lambda: backup.verify_archive(renamed, work, identity, age),
                       "Encrypted archive filename mismatch rejected")
    finally:
        renamed.rename(food_copy)
    data = food_copy.read_bytes()
    food_copy.write_bytes(data[:-1]+bytes([data[-1]^1]))
    try:
        custody_rejected(lambda: custody.reconcile(offsite, verified, apply=True),
                         "Altered ciphertext blocks entire copy reconciliation")
    finally:
        food_copy.write_bytes(data)
    food_copy.unlink()
    try:
        custody_rejected(lambda: custody.reconcile(offsite, verified), "Missing current archive rejected")
    finally:
        shutil.copyfile(dest/food["name"], food_copy)
    # Recovery key rotation: re-encrypt one synthetic archive under second age
    # recipient; old identity cannot decrypt new bytes, new cannot decrypt old.
    progress = next(x for x in verified["archives"] if x["bucket_group"] == media.P)
    original = dest/progress["name"]
    plain = root/"rotate.tar"
    extraction = root/"rotate-extracted"
    extraction.mkdir(mode=0o700)
    cli(age, "--decrypt", "--identity", identity, "--output", plain, original)
    backup._safe_extract(plain, extraction)
    plain.unlink()
    target = rotated/original.name
    backup.encrypt_directory(extraction, target, cli(Path(os.environ["TFK_AGE_KEYGEN"]), "-y", wrong), age)
    req(backup.verify_archive(target, work, wrong, age)["object_count"] == 2, "new key")
    media.rejected(lambda: backup.verify_archive(target, work, identity, age), "Old key cannot open newly encrypted archive")
    media.rejected(lambda: backup.verify_archive(original, work, wrong, age), "New key cannot open historical archive")
    req(backup.verify_archive(original, work, identity, age)["object_count"] == 2, "historical recovery")
    shutil.rmtree(extraction)
    passed("Rotation rehearsal preserves historical recovery with old separately held identity")
    # Simulate loss of source archive location: only the offsite path is used
    # for independent recovery below; keep the original for later prune test.
    unavailable = root/"primary-unavailable"
    dest.rename(unavailable)
    req(not dest.exists() and custody.reconcile(offsite, verified)["present_count"] == 2, "offsite recovery")
    passed("Primary archive location unavailable; verified offsite copy remains")
    escrow = root/"escrow"
    escrow.mkdir(mode=0o700)
    recovered_identity = escrow/"recovery.agekey"
    shutil.copyfile(identity, recovered_identity)
    recovered_identity.chmod(0o600)
    # Simulate loss of active identity and signer; recovery needs only escrowed
    # decryption identity, independently pinned public key and signed evidence.
    identity.unlink()
    key.unlink()
    req(not identity.exists() and not key.exists() and
        custody.load_catalog(catalog, signature, pub, pin, result["run_id"]) == verified,
        "independent recovery custody")
    req(custody.recovery_fingerprint(recovered_identity, keygen) == verified["recovery_key_sha256"] and
        backup.verify_archive(offsite/progress["name"], work, recovered_identity, age)["object_count"] == 2,
        "escrow recovery failed")
    passed("Escrowed identity enables recovery after active identity and signing key are removed")
    return offsite, unavailable, verified, recovered_identity


def cli(*args):
    return subprocess.run([str(x) for x in args], check=True, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout.decode().strip()


def main():
    age, keygen = [Path(os.environ[k]).resolve(strict=True)
                   for k in ("TFK_AGE_BIN", "TFK_AGE_KEYGEN")]
    req(cli(age, "--version") == "v1.4.0", "expected preverified age v1.4.0")
    port = dr.PORT
    dr.RUNNING[dr.SOURCE] = (port, dr.KEY)
    req(dr.scalar(port, "show data_directory", "supabase_admin") == str(dr.SOURCE), "wrong DB")
    try:
        for migration in dr.MIGRATIONS:
            dr.apply(port, migration)
        print(f"Applied {len(dr.MIGRATIONS)} immutable migrations", flush=True)
        dr.psql(port, "create extension if not exists pgtap with schema extensions", "supabase_admin")
        r = dr.run(["pg_prove", "--host", "127.0.0.1", "--port", str(port),
                    "--username", "postgres", "--dbname", "postgres"] +
                   [str(f) for f in sorted((dr.ROOT/"supabase/tests").glob("*.sql"))],
                   dr.env(port), timeout=150)
        (dr.WORK/"pgtap.log").write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-4:]), flush=True)
        req(r.returncode == 0, "pgTAP failed")
        rows = media.seed(port)
        keys = list(rows)
        eligible = set(keys[:4])
        dr.psql(port, f"update public.food_photo_analyses set expires_at=now()+interval '2 hours' where id={q(dr.obj(3))}")
        baseline = dr.backup(dr.SOURCE, port, dr.KEY, "encrypted-pre-media")
        dr.start(dr.SOURCE, port, dr.KEY)
        with tempfile.TemporaryDirectory(prefix="encrypted-synthetic-", dir=dr.WORK) as temporary:
            root = Path(temporary)
            work, dest, secret, tests = [root/x for x in ("work", "archives", "keys", "negative")]
            for d in (work, dest, secret, tests):
                d.mkdir(mode=0o700)
            identity, wrong = secret/"recovery.agekey", secret/"wrong.agekey"
            for key in (identity, wrong):
                cli(keygen, "-o", key)
                req(key.stat().st_mode & 0o777 == 0o600, "private identity permissions")
            recipient = cli(keygen, "-y", identity)
            req(recipient != cli(keygen, "-y", wrong), "independent identities")
            with media.Storage(port, media.BACKEND, "encrypted-source") as src:
                for obj, content in rows.items():
                    src.put(*obj, content)
                dr.psql(port, f"insert into private.account_deletions(user_id) values ({q(media.C)}),({q(media.D)})")
                source = media.ActualSource(src)
                req(set(map(media.identity, source.candidates(2))) == eligible, "eligibility/pagination")
                args = SimpleNamespace(url=f"http://127.0.0.1:{src.port}", key=src.token,
                    timeout=10, retries=1, work_dir=work, destination=dest, recipient=recipient,
                    verify_identity=identity, age_binary=age, page_size=2, concurrency=2,
                    max_objects=10, max_object_bytes=100000, max_total_bytes=100000)
                # Only RPC transport is adapted to local SQL by ActualSource;
                # exporter, Storage HTTP, age encryption and verifier are real.
                with patch.object(backup, "SupabaseSource", return_value=source):
                    result = backup.export_backup(args)
                    req(result["status"] == "BACKUP_COMPLETE" and result["object_count"] == 4,
                        "export result")
                    req(result["total_bytes"] == sum(len(rows[k]) for k in eligible), "export total")
                    archives = [Path(a) for a in result["archives"]]
                    req(len(archives) == 2 and set(dest.iterdir()) == set(archives), "archive split")
                    req(not list(work.iterdir()), "plaintext work residue")
                    passed("Full exporter encrypts four eligible files into two separate age archives")
                    failed = root/"failed"
                    failed.mkdir(mode=0o700)
                    for params, label in [
                        ({"verify_identity": wrong}, "Wrong verification identity aborts export"),
                        ({"max_objects": 1}, "Candidate count bound aborts export"),
                        ({"max_object_bytes": 1}, "Single object bound aborts export"),
                        ({"max_total_bytes": 1}, "Total bytes bound aborts export"),
                    ]:
                        attempt = SimpleNamespace(**{**vars(args), "destination": failed, **params})
                        media.rejected(lambda: backup.export_backup(attempt), label)
                        req(not list(failed.iterdir()) and not list(work.iterdir()), "failed export residue")
                for k in rows:
                    req(src.get(*k) == (200, rows[k]), "source byte mutation")
                passed("All nine source media unchanged; failed exports leave no archives or work files")
            offsite, primary, verified, identity = custody_checks(root, dest, work, secret, identity, wrong, result, age)
            archives = [offsite/a.name for a in archives]
            entries = []
            food_archive = None
            for idx, archive in enumerate(archives):
                ciphertext = archive.read_bytes()
                req(ciphertext.startswith(b"age-encryption.org/v1\n"), "age format")
                req(archive.stat().st_mode & 0o777 == 0o600, "archive permissions")
                req(b"manifest.json" not in ciphertext and all(rows[k] not in ciphertext for k in rows)
                    and all(k[1].encode() not in ciphertext for k in rows), "visible plaintext")
                req(backup.verify_archive(archive, work, identity, age)["object_count"] == 2, "verify")
                media.rejected(lambda: backup.verify_archive(archive, work, wrong, age), "Wrong key rejected")
                for name, damaged in (("modified", ciphertext[:-1] + bytes([ciphertext[-1]^1])),
                                      ("truncated", ciphertext[:-32])):
                    bad = tests/f"{idx}-{name}.tar.age"
                    bad.write_bytes(damaged)
                    media.rejected(lambda: backup.verify_archive(bad, work, identity, age),
                                   f"{name} ciphertext rejected")
                req(not list(work.iterdir()), "verification work residue")
                extracted = root/f"extracted-{idx}"
                extracted.mkdir(mode=0o700)
                tar = root/f"restore-{idx}.tar"
                cli(age, "--decrypt", "--identity", identity, "--output", tar, archive)
                backup._safe_extract(tar, extracted)
                tar.unlink()
                req(backup.verify_directory(extracted)["object_count"] == 2, "independent verification")
                manifest = json.loads((extracted/"manifest.json").read_text())
                group = manifest["bucket_group"]
                req(manifest["run_id"] == result["run_id"], "run id")
                for entry in manifest["objects"]:
                    k = entry["bucket"], entry["path"]
                    data = (extracted/entry["archive_path"]).read_bytes()
                    req(k in eligible and k[0] == group and data == rows[k] and
                        entry["sha256"] == hashlib.sha256(data).hexdigest() and
                        entry["bytes"] == len(data), "restored manifest/bytes")
                    entries.append((entry, data))
                if group == media.F:
                    food_archive = archive
                    earliest = min(dt.datetime.fromisoformat(e["food_expires_at"])
                                   for e in manifest["objects"])
                    req(dt.datetime.fromisoformat(manifest["delete_by"]) == earliest and
                        archive.name.endswith(earliest.strftime("-food-delete-by-%Y%m%dT%H%M%SZ.tar.age")),
                        "earliest food retention")
                    # Validly encrypted but inconsistent retention metadata must fail.
                    original_manifest = json.dumps(manifest)
                    bad_root = tests/"bad-retention"
                    bad_root.mkdir(mode=0o700)
                    manifest["delete_by"] = (earliest + dt.timedelta(hours=4)).isoformat()
                    (extracted/"manifest.json").write_text(json.dumps(manifest))
                    bad_archive = bad_root/archive.name
                    backup.encrypt_directory(extracted, bad_archive, recipient, age)
                    media.rejected(lambda: backup.verify_archive(bad_archive, work, identity, age),
                                   "Validly encrypted inconsistent retention metadata rejected")
                    manifest = json.loads(original_manifest)
                    manifest["bucket_group"] = media.P
                    (extracted/"manifest.json").write_text(json.dumps(manifest))
                    bad_group = tests/"bad-group"
                    bad_group.mkdir(mode=0o700)
                    bad_archive = bad_group/archive.name
                    backup.encrypt_directory(extracted, bad_archive, recipient, age)
                    media.rejected(lambda: backup.verify_archive(bad_archive, work, identity, age),
                                   "Validly encrypted wrong bucket group rejected")
                    manifest = json.loads(original_manifest)
                    # Expired synthetic manifest, correctly encrypted, must fail semantic verification.
                    manifest["objects"][0]["food_expires_at"] = "2000-01-01T00:00:00+00:00"
                    manifest["delete_by"] = "2000-01-01T00:00:00+00:00"
                    (extracted/"manifest.json").write_text(json.dumps(manifest))
                    expired = tests/"expired-food-delete-by-20000101T000000Z.tar.age"
                    backup.encrypt_directory(extracted, expired, recipient, age)
                    media.rejected(lambda: backup.verify_archive(expired, work, identity, age),
                                   "Expired food manifest refused even with valid encryption")
                else:
                    req(group == media.P and manifest["delete_by"] is None and
                        archive.name.endswith("-progress.tar.age"), "progress retention")
                shutil.rmtree(extracted)
            req({(e["bucket"], e["path"]) for e, _ in entries} == eligible and len(entries) == 4,
                "recovery inventory")
            passed("Authenticated ciphertext, independent recovery key, exact original SHA-256 and retention grouping")
            req(food_archive is not None, "food archive missing")
            dr.stop(dr.SOURCE)
            restored, rport, _ = dr.restore(baseline, "encrypted-media-restore")
            dr.truth(rport, "select count(*)=0 from storage.objects")
            dr.psql(rport, f"insert into private.account_deletions(user_id) values ({q(media.C)}),({q(media.D)})")
            with media.Storage(rport, dr.WORK/"encrypted-restore-backend", "encrypted-restored") as dst:
                for entry, content in entries:
                    k = entry["bucket"], entry["path"]
                    req(any(media.identity(x) == k and x["source_id"] == entry["source_id"]
                            for x in media.ActualSource(dst).candidates(2)), "restore eligibility")
                    dst.put(*k, content)
                    owner = entry["application_owner_id"]
                    req(dst.get(*k) == (200, content) and dst.get(*k, media.jwt(owner)) == (200, content),
                        "restored bytes/owner")
                    other = media.B if owner == media.A else media.A
                    for token, public in ((media.jwt(other), False), (media.jwt(role="anon"), False),
                                          (media.jwt(role="anon"), True)):
                        req(dst.get(*k, token, public)[0] in DENIED, "restored ACL")
                for k in set(keys)-eligible:
                    req(dst.get(*k)[0] in DENIED, "excluded media resurrected")
                dr.truth(rport, "select count(*)=4 from storage.objects")
                req(set(map(media.identity, media.ActualSource(dst).candidates(2))) == eligible,
                    "restored eligibility")
            dr.stop(restored)
            passed("Independent DB and empty backend recovered four JPEGs; five exclusions and privacy preserved")
            custody_rejected(lambda: backup.prune_food_archives(offsite, apply=True),
                             "Legacy filename-only destructive pruning disabled")
            deadline = dt.datetime.fromisoformat(next(x["delete_by"] for x in verified["archives"]
                                                      if x["bucket_group"] == media.F))
            # Use a synthetic future clock only for test; CLI uses wall clock.
            for copy in (primary, offsite):
                req(custody.reconcile(copy, verified, now=deadline-dt.timedelta(microseconds=1))["expired_count"] == 0,
                    "premature prune")
                req(custody.reconcile(copy, verified, now=deadline)["expired_count"] == 1 and
                    len(list(copy.iterdir())) == 2, "retention dry run")
                req(custody.reconcile(copy, verified, now=deadline, apply=True)["expired_count"] == 1 and
                    len(list(copy.iterdir())) == 1, "retention apply")
                req(custody.reconcile(copy, verified, now=deadline)["expired_count"] == 0, "prune replay")
            passed("Exact signed food deadline enforced independently on both copies; progress preserved")
            req(not list(work.iterdir()), "temporary work residue")
        req(not root.exists(), "synthetic archive/key temporary residue")
        passed("Ephemeral identities, decrypted copies and synthetic archives removed")
        print("CUSTODY AND OFFSITE SIMULATION PASS; hosted/gateway, encrypted work volume and independent physical site NOT exercised", flush=True)
    finally:
        for data in list(dr.RUNNING):
            dr.stop(data)


if __name__ == "__main__":
    main()
