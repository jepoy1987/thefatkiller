#!/usr/bin/env python3
"""Unit tests for chain continuity, signed witnesses and full relation gates."""
import datetime as dt
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid

import backup_recovery_evidence as e

SOURCE="https://authority.example.test"
CHALLENGE="a"*32
A,B=str(uuid.uuid4()),str(uuid.uuid4())


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime.now(dt.timezone.utc).isoformat()
        self.empty=e.ledger_empty(SOURCE)

    def requested(self):
        return e.append_event(self.empty,SOURCE,e.ZERO,A,"REQUESTED","a"*64,self.now)

    def test_request_complete_and_replay(self):
        log,head=self.requested()
        complete,next_head=e.append_event(log,SOURCE,head,A,"COMPLETED","b"*64,self.now)
        self.assertEqual(e.validate_ledger(complete,SOURCE,next_head),{e.rec.account_token(A):"COMPLETED"})
        with self.assertRaises(e.BackupError):
            e.append_event(complete,SOURCE,next_head,A,"REQUESTED","c"*64,self.now)

    def test_completed_without_request_rejected(self):
        with self.assertRaises(e.BackupError):
            e.append_event(self.empty,SOURCE,e.ZERO,A,"COMPLETED","a"*64,self.now)

    def test_rollback_and_chain_edit_rejected(self):
        log,head=self.requested()
        with self.assertRaises(e.BackupError):
            e.validate_ledger(self.empty,SOURCE,head)
        tampered={**log,"events":[{**log["events"][0],"previous":"f"*64}]}
        with self.assertRaises(e.BackupError):
            e.validate_ledger(tampered,SOURCE,head)

    def test_duplicate_evidence_rejected(self):
        log,head=self.requested()
        with self.assertRaises(e.BackupError):
            e.append_event(log,SOURCE,head,B,"REQUESTED","a"*64,self.now)

    def test_delete_hold_contradiction(self):
        log,head=self.requested()
        checkpoint={"accounts":[e.rec.account_token(B)]}
        self.assertEqual(e.deletion_holds(log,SOURCE,head,checkpoint,[A,B])["requested_holds"],1)
        with self.assertRaises(e.BackupError):
            e.deletion_holds(log,SOURCE,head,{"accounts":[e.rec.account_token(A)]},[])

    def rows(self):
        return {f"{schema}.fixture":{"count":1,"sha256":"1"*64,"columns_sha256":"2"*64}
                for schema in e.SCOPES}

    def db(self,rows):
        return e.db_record(rows,SOURCE,CHALLENGE,e.ZERO,self.now,"3"*64,"4"*64)

    def test_relation_count_value_schema_and_role_drift(self):
        a=self.db(self.rows())
        self.assertEqual(e.db_compare(a,a,SOURCE,CHALLENGE,e.ZERO)["status"],"MATCH_FOR_REVIEW")
        rows=self.rows();rows["public.fixture"]["sha256"]="5"*64
        result=e.db_compare(a,self.db(rows),SOURCE,CHALLENGE,e.ZERO)
        self.assertEqual(result["changed"],["public.fixture"])
        self.assertEqual(result["status"],"HOLD")
        for field in ("schema_sha256","roles_sha256"):
            self.assertEqual(e.db_compare(a,{**a,field:"6"*64},SOURCE,CHALLENGE,e.ZERO)["status"],"HOLD")

    def test_missing_scope_and_overbound_rejected(self):
        rows=self.rows();del rows["private.fixture"]
        with self.assertRaises(e.BackupError): self.db(rows)
        rows=self.rows();rows["auth.fixture"]["count"]=10001
        with self.assertRaises(e.BackupError): self.db(rows)

    def test_ledger_blocks_exact_database_match(self):
        log,head=self.requested()
        db=e.db_record(self.rows(),SOURCE,CHALLENGE,head,self.now,"3"*64,"4"*64)
        cp=e.rec.build_checkpoint({"observed_at":self.now,"active_accounts":[B],"media":[]},SOURCE,CHALLENGE)
        result=e.database_review(db,db,log,cp,[A,B],SOURCE,CHALLENGE,head)
        self.assertEqual(result["status"],"HOLD")
        self.assertEqual(result["requested_holds"],1)

    def test_signed_observation_and_tamper_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);key,pub=root/"private",root/"public"
            subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",key],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            key.chmod(0o600)
            subprocess.run(["openssl","pkey","-in",key,"-pubout","-out",pub],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            pin=e.custody.public_fingerprint(pub)
            observation={"schema":e.OBSERVATION,"source":e.rec.source_token(SOURCE),"subject":e.rec.account_token(A),
                         "status":"REQUESTED","observed_at":self.now,"auth_exists":True,"queued":True,"storage_count":0}
            path=root/"observation"
            e.signed_write(observation,path,key)
            ledger,head=e.append_verified_observation(self.empty,SOURCE,e.ZERO,A,path,pub,pin)
            self.assertEqual(e.validate_ledger(ledger,SOURCE,head)[e.rec.account_token(A)],"REQUESTED")
            with self.assertRaises(e.BackupError):
                e.append_verified_observation(self.empty,SOURCE,e.ZERO,B,path,pub,pin)
            envelope=json.loads(path.read_bytes());envelope["payload"]["storage_count"]=1
            path.write_text(json.dumps(envelope))
            with self.assertRaises(e.BackupError):
                e.signed_read(path,pub,pin,e.OBSERVATION)

    def test_signed_observation_without_completion_checks_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);key,pub=root/"private",root/"public"
            subprocess.run(["openssl","genpkey","-algorithm","ED25519","-out",key],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            key.chmod(0o600)
            subprocess.run(["openssl","pkey","-in",key,"-pubout","-out",pub],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            log,head=self.requested()
            path=root/"bad"
            e.signed_write({"schema":e.OBSERVATION,"source":e.rec.source_token(SOURCE),"subject":e.rec.account_token(A),
                "status":"COMPLETED","observed_at":self.now,"auth_exists":False,"queued":False,"storage_count":1},path,key)
            with self.assertRaises(e.BackupError):
                e.append_verified_observation(log,SOURCE,head,A,path,pub,e.custody.public_fingerprint(pub))


if __name__=="__main__":
    unittest.main(verbosity=2)
