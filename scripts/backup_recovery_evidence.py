#!/usr/bin/env python3
"""Offline recovery evidence; no automatic provider/database changes.

Signed records remain private. Independent trusted anchors and operator review
are essential. Retirement execution exposed only to the synthetic rehearsal.
"""
import argparse
import base64
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

import storage_backup_reconciliation as rec

custody, backup = rec.custody, rec.backup
require, BackupError = rec.require, rec.BackupError
UTC = dt.timezone.utc
ZERO = "0"*64
SCOPES = {"public", "private", "auth", "storage", "tfk_stripe_sandbox"}
MAX_EVENTS = 10000


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def hex64(value):
    return isinstance(value,str) and bool(re.fullmatch(r"[0-9a-f]{64}",value))


def signed_write(payload, path, key):
    """Create a single signed envelope exclusively; no historical overwrite."""
    path = Path(path)
    custody.directory(path.parent)
    key = custody.regular(key, private=True)
    raw = canonical(payload)
    require(len(raw)<=8_000_000,"Evidence exceeds bound")
    with tempfile.TemporaryDirectory(prefix="tfk-evidence-sign-") as temp:
        data=Path(temp)/"payload"
        data.write_bytes(raw)
        sig=custody.crypto(["openssl","pkeyutl","-sign","-rawin","-inkey",key,"-in",data])
    require(len(sig)==64,"Expected Ed25519 signature")
    envelope=canonical({"payload":payload,"signature":base64.b64encode(sig).decode("ascii")})
    created=False
    try:
        with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as f:
            created=True
            f.write(envelope)
            f.flush()
            os.fsync(f.fileno())
        fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    except BaseException:
        if created: path.unlink(missing_ok=True)
        raise
    return digest(payload)


def signed_read(path, public, pin, purpose):
    path,public=custody.regular(path,private=True),custody.regular(public)
    require(path.stat().st_size<=8_100_000 and public.stat().st_size<=16384,"Invalid evidence size")
    envelope=json.loads(path.read_bytes())
    require(isinstance(envelope,dict) and set(envelope)=={"payload","signature"},"Invalid envelope")
    payload=envelope["payload"]
    require(isinstance(payload,dict) and payload.get("schema")==purpose,"Wrong evidence purpose")
    sig=base64.b64decode(envelope["signature"],validate=True)
    require(len(sig)==64,"Invalid signature size")
    with tempfile.TemporaryDirectory(prefix="tfk-evidence-verify-") as temp:
        data,signature,key=[Path(temp)/n for n in ("payload","signature","public")]
        data.write_bytes(canonical(payload));signature.write_bytes(sig);key.write_bytes(public.read_bytes())
        require(custody.public_fingerprint(key)==pin,"Evidence signer pin mismatch")
        custody.crypto(["openssl","pkeyutl","-verify","-rawin","-pubin","-inkey",key,"-in",data,"-sigfile",signature])
    return payload


LEDGER="tfk.deletion-ledger.v1"
OBSERVATION="tfk.deletion-observation.v1"
ANCHOR="tfk.deletion-ledger-anchor.v1"
DB="tfk.database-reconciliation.v1"
RETIRE="tfk.backup-retirement-approval.v1"
RECEIPT="tfk.backup-retirement-receipt.v1"


def ledger_empty(source):
    return {"schema":LEDGER,"source":rec.source_token(source),"events":[]}


def validate_ledger(record, source, expected_head):
    require(set(record)=={"schema","source","events"} and record["schema"]==LEDGER and
            record["source"]==rec.source_token(source),"Ledger source mismatch")
    require(isinstance(record["events"],list) and len(record["events"])<=MAX_EVENTS,"Invalid ledger length")
    states={}
    previous=ZERO
    prior_time=dt.datetime.min.replace(tzinfo=UTC)
    used=set()
    for i,event in enumerate(record["events"],1):
        require(isinstance(event,dict) and set(event)=={"sequence","previous","subject","status","observed_at","evidence_sha256"} and
                event["sequence"]==i and event["previous"]==previous and hex64(event["subject"]) and
                hex64(event["evidence_sha256"]) and event["evidence_sha256"] not in used,"Invalid event/chain")
        when=rec.timestamp(event["observed_at"])
        require(prior_time<=when<=dt.datetime.now(UTC),"Invalid deletion observation order")
        existing=states.get(event["subject"])
        require((existing is None and event["status"]=="REQUESTED") or
                (existing=="REQUESTED" and event["status"]=="COMPLETED"),"Invalid deletion transition/replay")
        states[event["subject"]]=event["status"]
        used.add(event["evidence_sha256"])
        prior_time=when
        previous=digest(event)
    require(expected_head==previous,"Deletion ledger head does not match independent anchor")
    return states


def append_event(record, source, expected_head, uid, status, evidence_sha256, observed_at):
    validate_ledger(record,source,expected_head)
    event={"sequence":len(record["events"])+1,"previous":expected_head,
           "subject":rec.account_token(uid),"status":status,"observed_at":rec.timestamp(observed_at).isoformat(),
           "evidence_sha256":evidence_sha256}
    result={**record,"events":[*record["events"],event]}
    head=digest(event)
    validate_ledger(result,source,head)
    return result,head


def append_verified_observation(record,source,head,uid,observation_path,observer_public,observer_pin):
    observed=signed_read(observation_path,observer_public,observer_pin,OBSERVATION)
    require(set(observed)=={"schema","source","subject","status","auth_exists","queued","storage_count","observed_at"} and
            observed["source"]==rec.source_token(source) and observed["subject"]==rec.account_token(uid) and
            type(observed["auth_exists"]) is bool and type(observed["queued"]) is bool and
            type(observed["storage_count"]) is int and observed["storage_count"]>=0,
            "Invalid deletion observation")
    status=observed["status"]
    require((status=="REQUESTED" and observed["auth_exists"] and observed["queued"]) or
            (status=="COMPLETED" and not observed["auth_exists"] and not observed["queued"] and observed["storage_count"]==0),
            "Observation does not substantiate deletion state")
    now=dt.datetime.now(UTC)
    require(now-rec.MAX_AGE<=rec.timestamp(observed["observed_at"])<=now,"Stale/future deletion observation")
    return append_event(record,source,head,uid,status,digest(observed),observed["observed_at"])


def ledger_read(path, public, pin, source, head):
    record=signed_read(path,public,pin,LEDGER)
    validate_ledger(record,source,head)
    return record


def anchor_record(ledger,source,head):
    validate_ledger(ledger,source,head)
    return {"schema":ANCHOR,"source":rec.source_token(source),"head":head,
            "sequence":len(ledger["events"]),"ledger_sha256":digest(ledger)}


def anchored_ledger(ledger_path,ledger_public,ledger_pin,anchor_path,anchor_public,anchor_pin,source,expected_head):
    require(ledger_pin!=anchor_pin,"Ledger and anchor require independent signers")
    anchor=signed_read(anchor_path,anchor_public,anchor_pin,ANCHOR)
    ledger=ledger_read(ledger_path,ledger_public,ledger_pin,source,expected_head)
    require(anchor==anchor_record(ledger,source,expected_head),"Signed ledger anchor mismatch")
    return ledger


def deletion_holds(record, source, head, checkpoint, restored_roster):
    states=validate_ledger(record,source,head)
    require(not set(states).intersection(checkpoint["accounts"]),"Deletion ledger contradicts current active checkpoint")
    require(len(restored_roster)<=rec.LIMIT,"Roster exceeds bound")
    tokens=[rec.account_token(uid) for uid in restored_roster]
    require(len(tokens)==len(set(tokens)),"Duplicate restored identity")
    return {"requested_holds":sum(states.get(t)=="REQUESTED" for t in tokens),
            "completed_holds":sum(states.get(t)=="COMPLETED" for t in tokens)}


def inventory(lines):
    rows={}
    for line in lines:
        if not line.strip(): continue
        item=json.loads(line)
        require(isinstance(item,dict) and set(item)=={"relation","count","sha256","columns_sha256"},"Invalid relation evidence")
        name=item["relation"]
        require(isinstance(name,str) and name.split(".",1)[0] in SCOPES and
                name not in rows and type(item["count"]) is int and 0<=item["count"]<=10000 and
                hex64(item["sha256"]) and hex64(item["columns_sha256"]),"Duplicate, out-of-scope or overbound relation")
        rows[name]={k:item[k] for k in ("count","sha256","columns_sha256")}
    require(0<len(rows)<=1000 and {n.split(".",1)[0] for n in rows}==SCOPES,"Incomplete relation scope")
    return rows


def db_record(rows, source, challenge, head, observed_at, schema_sha256, roles_sha256):
    require(hex64(head) and hex64(schema_sha256) and hex64(roles_sha256),"Invalid database evidence")
    require(isinstance(challenge,str) and re.fullmatch(r"[0-9a-f]{32}",challenge),"Invalid recovery challenge")
    # Revalidate raw relation dictionary and bounds.
    checked=inventory([json.dumps({"relation":n,**v}) for n,v in rows.items()])
    return {"schema":DB,"source":rec.source_token(source),"challenge":challenge,"deletion_head":head,
            "observed_at":rec.timestamp(observed_at).isoformat(),"schema_sha256":schema_sha256,
            "roles_sha256":roles_sha256,"relations":checked}


def db_compare(authoritative, candidate, source, challenge, head):
    for r in (authoritative,candidate):
        rebuilt=db_record(r["relations"],source,challenge,head,r["observed_at"],r["schema_sha256"],r["roles_sha256"])
        require(r==rebuilt,"Database inventory binding mismatch")
        now=dt.datetime.now(UTC)
        require(now-rec.MAX_AGE<=rec.timestamp(r["observed_at"])<=now,"Stale/future database inventory")
    left,right=authoritative["relations"],candidate["relations"]
    missing=sorted(set(left)-set(right));unexpected=sorted(set(right)-set(left))
    changed=sorted(k for k in set(left)&set(right) if left[k]!=right[k])
    schema=authoritative["schema_sha256"]==candidate["schema_sha256"]
    roles=authoritative["roles_sha256"]==candidate["roles_sha256"]
    return {"status":"MATCH_FOR_REVIEW" if not (missing or unexpected or changed) and schema and roles else "HOLD",
            "relations":len(left),"missing":missing,"unexpected":unexpected,"changed":changed,
            "schema_match":schema,"roles_match":roles}


def database_review(authoritative,candidate,ledger,checkpoint,roster,source,challenge,head):
    rec.validate(checkpoint,source,challenge)
    relation=db_compare(authoritative,candidate,source,challenge,head)
    holds=deletion_holds(ledger,source,head,checkpoint,roster)
    account=rec.compare_accounts(roster,checkpoint)
    return {**relation,**holds,**account,
            "status":"HOLD" if relation["status"]=="HOLD" or account["hold_accounts"] or
            holds["requested_holds"] or holds["completed_holds"] else "MATCH_FOR_REVIEW"}


def copy_id(path):
    return digest(str(custody.directory(path)))


def replacement_coverage(path, catalog, checkpoint, source, challenge, work, identity, age, keygen):
    items=rec.plan(path,catalog,checkpoint,work,identity,source,challenge,age,keygen)
    require(all(x["status"]=="ELIGIBLE_FOR_REVIEW" for x in items),"Replacement includes ineligible/expired archive")
    tokens=[]
    for row in catalog["archives"]:
        archive=Path(path)/row["name"]
        with tempfile.TemporaryDirectory(dir=work) as tmp:
            root=Path(tmp); extracted=root/"contents";extracted.mkdir(mode=0o700)
            custody.crypto([age,"--decrypt","--identity",identity,"--output",root/"archive.tar",archive])
            backup._safe_extract(root/"archive.tar",extracted)
            backup.verify_directory(extracted)
            manifest=json.loads((extracted/"manifest.json").read_text())
            require(custody.hash_file(archive)==row["sha256"] and
                    backup.archive_contract(manifest)["name"]==row["name"],"Replacement generation changed")
            tokens.extend(rec.object_token(e) for e in manifest["objects"])
    require(sorted(tokens)==checkpoint["objects"],"Incomplete or duplicate replacement coverage")


def retirement_plan(old_copies, replacement_copies, old_catalog, new_catalog, checkpoint, ledger, head,
                    source, challenge, work, identity, age, keygen):
    """Pure preflight; all old copies explicitly listed, all replacement bytes verified."""
    rec.validate(checkpoint,source,challenge)
    deletion_holds(ledger,source,head,checkpoint,[])
    require(old_catalog["run_id"]!=new_catalog["run_id"],"Replacement must be independent run")
    require(len(old_copies)>=2 and len(replacement_copies)>=2 and
            len(old_copies)+len(replacement_copies)<=10,"Expected separately inventoried copies")
    paths=[custody.directory(p) for p in [*old_copies,*replacement_copies]]
    require(len(set(paths))==len(paths) and not any(a in b.parents for a in paths for b in paths if a!=b),
            "Copy directories overlap")
    for path in old_copies:
        items=rec.plan(path,old_catalog,checkpoint,work,identity,source,challenge,age,keygen)
        require(all(x["status"]=="HOLD_RECONCILIATION" for x in items),"Only fully held current mixed runs eligible for this rehearsal")
    for path in replacement_copies:
        replacement_coverage(path,new_catalog,checkpoint,source,challenge,work,identity,age,keygen)
    rec.validate(checkpoint,source,challenge)
    return {"schema":RETIRE,"source":rec.source_token(source),"challenge":challenge,
            "checkpoint_sha256":digest(checkpoint),"deletion_head":head,
            "old_catalog_sha256":digest(old_catalog),"new_catalog_sha256":digest(new_catalog),
            "old_copies":sorted(copy_id(p) for p in old_copies),
            "replacement_copies":sorted(copy_id(p) for p in replacement_copies),
            "old_archives":old_catalog["archives"],"replacement_archives":new_catalog["archives"]}


def retire_synthetic(approval_path, approval_public, approval_pin, expected_approval_digest,
                     old_copies, replacement_copies, old_catalog, new_catalog, checkpoint, ledger, head,
                     source, challenge, work, identity, age, keygen, receipt_path, receipt_key, synthetic_root):
    """Deliberately restricted to the disposable native synthetic harness.

    No production apply CLI. Explicit signed approval + full re-preflight,
    exact paths, no symlinks, and a signed completion receipt outside copies.
    """
    root=custody.directory(synthetic_root)
    require(os.environ.get("TFK_DISPOSABLE_LOCAL")=="1" and os.environ.get("PGHOST")=="127.0.0.1" and
            (Path(os.environ["PGDATA"])/".tfk-disposable-dr").read_text().strip()=="synthetic-only",
            "Synthetic retirement requires disposable local marker")
    require(all(root in custody.directory(p).parents for p in [*old_copies,*replacement_copies]) and
            root in Path(receipt_path).resolve().parents and not Path(receipt_path).exists(),
            "Invalid rehearsal boundaries or receipt already exists")
    copies=[custody.directory(p) for p in [*old_copies,*replacement_copies]]
    receipt_parent=custody.directory(Path(receipt_path).parent)
    require(all(p!=receipt_parent and p not in receipt_parent.parents for p in copies),
            "Receipt must be independent of copy directories")
    receipt_key=custody.regular(receipt_key,private=True)
    # Verify signer usability before any removal (receipt publication may still
    # fail later; the signed intent is then the basis for operator reconciliation).
    with tempfile.TemporaryDirectory(prefix="tfk-receipt-preflight-",dir=work) as tmp:
        probe=Path(tmp)/"probe"
        probe.write_bytes(b"synthetic retirement receipt preflight")
        require(len(custody.crypto(["openssl","pkeyutl","-sign","-rawin","-inkey",receipt_key,"-in",probe]))==64,
                "Receipt signer unavailable")
    approved=signed_read(approval_path,approval_public,approval_pin,RETIRE)
    require(digest(approved)==expected_approval_digest,"Unexpected retirement approval")
    actual=retirement_plan(old_copies,replacement_copies,old_catalog,new_catalog,checkpoint,ledger,head,
                           source,challenge,work,identity,age,keygen)
    require(approved==actual,"Retirement approval does not match verified plan")
    # No provider APIs; exclusive test directories. If interrupted, no success
    # receipt is produced and incomplete deletion requires operator review.
    for directory in old_copies:
        for row in old_catalog["archives"]:
            path=Path(directory)/row["name"]
            require(custody.regular(path).stat().st_size==row["bytes"] and
                    custody.hash_file(path)==row["sha256"],"Archive changed after approval")
            path.unlink()
        require(not list(Path(directory).iterdir()),"Old copy not empty")
        fd=os.open(directory,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    for directory in replacement_copies:
        custody.reconcile(directory,new_catalog)
    receipt={"schema":RECEIPT,"approval_sha256":expected_approval_digest,
             "source":rec.source_token(source),"deletion_head":head,
             "retired_copies":actual["old_copies"],"retained_copies":actual["replacement_copies"],
             "completed_at":dt.datetime.now(UTC).isoformat()}
    signed_write(receipt,receipt_path,receipt_key)
    return receipt


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="command",required=True)
    ledger=sub.add_parser("verify-ledger")
    for name in ("ledger","public-key","public-key-sha256","source","head","anchor","anchor-public-key","anchor-public-key-sha256"):
        ledger.add_argument("--"+name,required=True)
    db=sub.add_parser("compare-db")
    for name in ("authoritative","candidate","public-key","public-key-sha256","source","challenge","head",
                 "ledger","ledger-public-key","ledger-public-key-sha256","anchor","anchor-public-key","anchor-public-key-sha256",
                 "checkpoint","checkpoint-signature",
                 "checkpoint-public-key","checkpoint-public-key-sha256","restored-roster"):
        db.add_argument("--"+name,required=True)
    args=parser.parse_args()
    os.umask(0o077)
    try:
        if args.command=="verify-ledger":
            record=anchored_ledger(args.ledger,args.public_key,args.public_key_sha256,args.anchor,
                                   args.anchor_public_key,args.anchor_public_key_sha256,args.source,args.head)
            result={"status":"VERIFIED","events":len(record["events"]),"head":args.head}
        else:
            authoritative=signed_read(args.authoritative,args.public_key,args.public_key_sha256,DB)
            require(len({args.public_key_sha256,args.ledger_public_key_sha256,args.anchor_public_key_sha256,args.checkpoint_public_key_sha256})==4,
                    "Independent trust pins required")
            candidate_path=custody.regular(args.candidate,private=True)
            roster_path=custody.regular(args.restored_roster,private=True)
            require(candidate_path.stat().st_size<=8_000_000 and roster_path.stat().st_size<=1_000_000,"Input too large")
            candidate=json.loads(candidate_path.read_bytes())
            ledger_record=anchored_ledger(args.ledger,args.ledger_public_key,args.ledger_public_key_sha256,
                args.anchor,args.anchor_public_key,args.anchor_public_key_sha256,args.source,args.head)
            checkpoint=rec.load(args.checkpoint,args.checkpoint_signature,args.checkpoint_public_key,
                                args.checkpoint_public_key_sha256,args.source,args.challenge)
            result=database_review(authoritative,candidate,ledger_record,checkpoint,
                                   json.loads(roster_path.read_bytes()),args.source,args.challenge,args.head)
        print(json.dumps(result,sort_keys=True))
        return 0
    except (BackupError,OSError,ValueError,TypeError,KeyError):
        print("RECOVERY_EVIDENCE_FAILED: invalid, stale or unavailable evidence")
        return 1


if __name__=="__main__":
    raise SystemExit(main())
