#!/usr/bin/env python3
"""Regression tests for signed current-state recovery controls."""
import datetime as dt
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid

import storage_backup_reconciliation as rec

A, B, PHOTO, STORAGE = [str(uuid.uuid4()) for _ in range(4)]
SOURCE = "https://authoritative.example.test"
CHALLENGE = "a"*32


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime.now(dt.timezone.utc)
        self.entry = {
            "bucket":"progress-photos","path":A+"/photo.jpg","application_owner_id":A,
            "source_table":"progress_photos","source_id":PHOTO,"source_created_at":self.now.isoformat(),
            "food_status":None,"food_expires_at":None,"storage_id":STORAGE,"storage_updated_at":self.now.isoformat(),
        }
        self.snapshot = {"observed_at":self.now.isoformat(),"active_accounts":[A],"media":[self.entry]}
        self.record = rec.build_checkpoint(self.snapshot,SOURCE,CHALLENGE)

    def test_roster_holds_unknown_accounts(self):
        self.assertEqual(rec.compare_accounts([A,B],self.record),{"restored_accounts":2,"hold_accounts":1})

    def test_generation_change_rejected(self):
        changed = {**self.entry,"storage_updated_at":(self.now+dt.timedelta(seconds=1)).isoformat()}
        self.assertNotIn(rec.object_token(changed),self.record["objects"])

    def test_owner_path_mismatch(self):
        with self.assertRaises(rec.BackupError):
            rec.object_token({**self.entry,"application_owner_id":B})

    def test_media_owner_not_positive(self):
        self.snapshot["active_accounts"] = [B]
        with self.assertRaises(rec.BackupError):
            rec.build_checkpoint(self.snapshot,SOURCE,CHALLENGE)

    def test_duplicate_and_overbound_snapshot(self):
        self.snapshot["active_accounts"]=[A,A]
        with self.assertRaises(rec.BackupError):
            rec.build_checkpoint(self.snapshot,SOURCE,CHALLENGE)
        self.snapshot["active_accounts"]=[A]*(rec.LIMIT+1)
        with self.assertRaises(rec.BackupError):
            rec.build_checkpoint(self.snapshot,SOURCE,CHALLENGE)

    def test_future_and_stale(self):
        for now in (self.now-dt.timedelta(seconds=1),self.now+rec.MAX_AGE+dt.timedelta(seconds=1)):
            with self.assertRaises(rec.BackupError):
                rec.validate(self.record,SOURCE,CHALLENGE,now)

    def test_checkpoint_source_and_challenge(self):
        for source,challenge in (("https://other.example.test",CHALLENGE),(SOURCE,"b"*32)):
            with self.assertRaises(rec.BackupError):
                rec.validate(self.record,source,challenge)

    def test_expired_food_cannot_enter_checkpoint(self):
        self.entry.update(bucket="food-analysis",source_table="food_photo_analyses",food_status="pending",
                          food_expires_at=(self.now-dt.timedelta(seconds=1)).isoformat())
        with self.assertRaises(rec.BackupError):
            rec.build_checkpoint(self.snapshot,SOURCE,CHALLENGE)

    def test_signed_checkpoint_tamper_and_wrong_pin(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            key,pub=root/"private",root/"public"
            subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",key],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            key.chmod(0o600)
            subprocess.run(["openssl","pkey","-in",key,"-pubout","-out",pub],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            cp,sig=root/"checkpoint",root/"signature"
            rec.seal(self.snapshot,SOURCE,CHALLENGE,cp,sig,key)
            fingerprint=rec.custody.public_fingerprint(pub)
            self.assertEqual(rec.load(cp,sig,pub,fingerprint,SOURCE,CHALLENGE),self.record)
            with self.assertRaises(rec.BackupError):
                rec.load(cp,sig,pub,"f"*64,SOURCE,CHALLENGE)
            cp.write_bytes(cp.read_bytes()+b" ")
            with self.assertRaises(rec.BackupError):
                rec.load(cp,sig,pub,fingerprint,SOURCE,CHALLENGE)

    def test_checkpoint_does_not_contain_raw_identifiers(self):
        serialized=json.dumps(self.record)
        for value in (A,PHOTO,STORAGE,SOURCE,self.entry["path"]):
            self.assertNotIn(value,serialized)


if __name__=="__main__":
    unittest.main(verbosity=2)
