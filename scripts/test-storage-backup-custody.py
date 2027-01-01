#!/usr/bin/env python3
"""Offline receipt/retention contract regression tests (no live database)."""
import datetime as dt
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import storage_backup_custody as custody

RUN = "20270101T000000Z-" + "a"*32
NOW = dt.datetime(2027, 1, 1, tzinfo=dt.timezone.utc)


class CustodyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.copy = self.root/"copy"
        self.copy.mkdir(mode=0o700)
        self.rows = []
        for group, suffix, deadline in (
            ("progress-photos", "progress", None),
            ("food-analysis", "food-delete-by-20270101T000000Z", NOW.isoformat()),
        ):
            name = f"{RUN}-{suffix}.tar.age"
            data = group.encode()
            (self.copy/name).write_bytes(data)
            self.rows.append({"name": name, "bucket_group": group, "delete_by": deadline,
                              "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
        self.record = {"schema": custody.VERSION, "run_id": RUN, "recovery_key_sha256": "b"*64, "archives": self.rows}

    def test_dry_run_boundary_apply_and_replay(self):
        before = NOW-dt.timedelta(microseconds=1)
        self.assertEqual(custody.reconcile(self.copy, self.record, before)["expired_count"], 0)
        self.assertEqual(custody.reconcile(self.copy, self.record, NOW)["expired_count"], 1)
        self.assertEqual(len(list(self.copy.iterdir())), 2)
        self.assertEqual(custody.reconcile(self.copy, self.record, NOW, apply=True)["expired_count"], 1)
        self.assertEqual(len(list(self.copy.iterdir())), 1)
        self.assertEqual(custody.reconcile(self.copy, self.record, NOW)["expired_count"], 0)

    def test_missing_progress_blocks_expired_food_deletion(self):
        (self.copy/self.rows[0]["name"]).unlink()
        with self.assertRaises(custody.BackupError):
            custody.reconcile(self.copy, self.record, NOW, apply=True)
        self.assertTrue((self.copy/self.rows[1]["name"]).exists())

    def test_symlink_blocks_deletion(self):
        path = self.copy/self.rows[1]["name"]
        external = self.root/"other"
        external.write_bytes(path.read_bytes())
        path.unlink()
        path.symlink_to(external)
        with self.assertRaises(custody.BackupError):
            custody.reconcile(self.copy, self.record, NOW, apply=True)
        self.assertTrue(external.exists())

    def test_legacy_apply_refuses_even_when_expired(self):
        with self.assertRaises(custody.BackupError):
            custody.backup.prune_food_archives(self.copy, apply=True)
        self.assertEqual(len(list(self.copy.iterdir())), 2)

    def test_catalog_deadline_name_mismatch(self):
        self.rows[1]["delete_by"] = (NOW+dt.timedelta(days=1)).isoformat()
        with self.assertRaises(custody.BackupError):
            custody.validate_record(self.record, RUN)

    def test_duplicate_group_rejected(self):
        self.rows[1] = self.rows[0].copy()
        with self.assertRaises(custody.BackupError):
            custody.validate_record(self.record, RUN)

    def test_authentic_catalog_and_wrong_pin(self):
        key, pub = self.root/"private.pem", self.root/"public.pem"
        subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",key], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        key.chmod(0o600)
        subprocess.run(["openssl","pkey","-in",key,"-pubout","-out",pub], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        catalog, signature = self.root/"catalog.json", self.root/"signature"
        custody.sign_catalog(self.record, catalog, signature, key)
        fingerprint = custody.public_fingerprint(pub)
        self.assertEqual(custody.load_catalog(catalog, signature, pub, fingerprint, RUN), self.record)
        with self.assertRaises(custody.BackupError):
            custody.load_catalog(catalog, signature, pub, "f"*64, RUN)
        key.chmod(0o644)
        with self.assertRaises(custody.BackupError):
            custody.sign_catalog(self.record, self.root/"new.json", self.root/"new.sig", key)
        self.assertFalse((self.root/"new.json").exists())

    def test_archive_contract_earliest_and_group(self):
        early = NOW+dt.timedelta(hours=1)
        late = NOW+dt.timedelta(hours=2)
        manifest = {"run_id": RUN, "bucket_group": "food-analysis", "delete_by": early.isoformat(),
                    "objects": [{"bucket": "food-analysis", "food_expires_at": t.isoformat()}
                                for t in (late, early)]}
        self.assertEqual(custody.backup.archive_contract(manifest)["delete_by"], early.isoformat())
        manifest["delete_by"] = late.isoformat()
        with self.assertRaises(custody.BackupError):
            custody.backup.archive_contract(manifest)
        manifest["delete_by"] = early.isoformat()
        manifest["objects"][0]["bucket"] = "progress-photos"
        with self.assertRaises(custody.BackupError):
            custody.backup.archive_contract(manifest)


if __name__ == "__main__":
    unittest.main(verbosity=2)
