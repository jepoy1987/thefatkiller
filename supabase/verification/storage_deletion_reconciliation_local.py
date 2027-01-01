#!/usr/bin/env python3
"""Rehearse historical account/media reconciliation against independent current truth."""
import datetime as dt
import json
import os
from pathlib import Path
import secrets
import shutil
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

import storage_media_rehearsal as media
import storage_privacy_local as privacy
from storage_encrypted_recovery_local import cli

dr, backup = media.dr, media.backup
q, req, passed = dr.q, dr.req, dr.passed
sys.path.insert(0, str(dr.ROOT/"scripts"))
import storage_backup_reconciliation as rec

custody = rec.custody
DENIED = (400,401,403,404)


def reject(fn, label):
    try:
        fn()
    except (rec.BackupError, backup.BackupError, OSError):
        passed(label)
        return
    raise AssertionError("Expected refusal: "+label)


def snapshot(port):
    return json.loads(dr.scalar(port, (dr.ROOT/"scripts/backup-recovery-checkpoint.sql").read_text()))


def roster(port):
    return json.loads(dr.scalar(port, "select coalesce(jsonb_agg(id order by id),'[]') from auth.users"))


def signer(root, name):
    d = root/name
    d.mkdir(mode=0o700)
    private, public = d/"private.pem", d/"public.pem"
    cli("openssl", "genpkey", "-algorithm", "ED25519", "-out", private)
    private.chmod(0o600)
    cli("openssl", "pkey", "-in", private, "-pubout", "-out", public)
    return private, public, custody.public_fingerprint(public)


def queue(port, uid):
    req(dr.scalar(port, "begin; set local role authenticated; set local request.jwt.claims="+
                  q(json.dumps({"sub":uid,"role":"authenticated"}))+
                  "; select public.request_account_deletion('DELETE MY ACCOUNT'); commit;")=="t", "deletion request")


def finish(port, storage, uid):
    # Synthetic actor only. Use native worker lease, supported Storage delete,
    # and real Auth admin delete rather than SQL deleting storage metadata.
    dr.psql(port, f"update private.account_deletions set ready_at=now()-interval '1 second' where user_id={q(uid)}")
    claim=json.loads(dr.service(port,"select to_jsonb(c) from public.claim_account_deletions(1) c"))
    req(claim["user_id"]==uid,"unexpected deletion claim")
    args=q(uid)+","+q(claim["lease"])
    targets=json.loads(dr.service(port,f"select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.account_deletion_objects({args}) t"))
    for target in targets:
        req(target["bucket_id"] in (media.P,media.F) and target["name"].startswith(uid+"/"),"unexpected deletion target")
        storage.delete(target["bucket_id"],target["name"])
    req(dr.service(port,f"select public.account_deletion_ready({args})")=="t","worker readiness")
    req(dr.service(port,f"select public.prepare_account_deletion({args})")=="t","worker preparation")
    old=privacy.port
    privacy.port=port
    try:
        with privacy.auth_service() as ap:
            req(privacy.call_json(ap,"DELETE",f"/admin/users/{uid}",storage.token)[0] in (200,204),"Auth delete")
    finally:
        privacy.port=old
    dr.truth(port,f"select not exists(select 1 from auth.users where id={q(uid)})")
    dr.truth(port,f"select not exists(select 1 from private.account_deletions where user_id={q(uid)})")


def main():
    port=dr.PORT
    dr.RUNNING[dr.SOURCE]=(port,dr.KEY)
    age,keygen=[Path(os.environ[k]).resolve(strict=True) for k in ("TFK_AGE_BIN","TFK_AGE_KEYGEN")]
    req(cli(age,"--version")=="v1.4.0","age runtime")
    req(dr.scalar(port,"show data_directory","supabase_admin")==str(dr.SOURCE),"wrong DB")
    try:
        for m in dr.MIGRATIONS: dr.apply(port,m)
        print(f"Applied {len(dr.MIGRATIONS)} immutable migrations",flush=True)
        dr.psql(port,"create extension if not exists pgtap with schema extensions","supabase_admin")
        r=dr.run(["pg_prove","--host","127.0.0.1","--port",str(port),"--username","postgres","--dbname","postgres"]+
                 [str(f) for f in sorted((dr.ROOT/"supabase/tests").glob("*.sql"))],dr.env(port),timeout=150)
        (dr.WORK/"pgtap.log").write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-4:]),flush=True)
        req(r.returncode==0,"pgTAP failure")
        # Real native Auth signups ensure identities have the correct
        # instance/identity metadata for subsequent supported Auth deletion.
        with privacy.auth_service() as ap:
            users=[privacy.signup(ap)[0] for _ in range(4)]
            media.A,media.B,media.C,media.D=users
            for uid in users:
                req(privacy.call_json(ap,"GET",f"/admin/users/{uid}",media.jwt(role="service_role"))[0]==200,
                    "native Auth cannot read generated user")
        passed("Four synthetic accounts created and read through real native Auth")
        A,B,C,D=users
        rows={
            (media.P,media.progress(port,1,A)):media.jpeg(1),
            (media.P,media.progress(port,2,B)):media.jpeg(2),
            (media.F,media.food(port,3,A)):media.jpeg(3),
            (media.F,media.food(port,4,B,"failed")):media.jpeg(4),
            (media.F,media.food(port,5,A,"completed")):media.jpeg(5),
            (media.F,media.food(port,6,B,"pending",True)):media.jpeg(6),
            (media.P,media.progress(port,7,C)):media.jpeg(7),
            (media.P,f"{A}/{dr.obj(8)}.jpg"):media.jpeg(8),
            (media.P,media.progress(port,9,D)):media.jpeg(9),
        }
        keys=list(rows)
        baseline=dr.backup(dr.SOURCE,port,dr.KEY,"pre-deletion")
        dr.start(dr.SOURCE,port,dr.KEY)
        with tempfile.TemporaryDirectory(prefix="reconciliation-",dir=dr.WORK) as temporary:
            root=Path(temporary)
            work,primary,offsite,trust,new=[root/x for x in ("work","primary","offsite","trust","new")]
            for d in (work,primary,offsite,trust,new): d.mkdir(mode=0o700)
            identity=root/"recovery.agekey"
            cli(keygen,"-o",identity)
            archive_key,archive_pub,archive_pin=signer(root,"archive-signing")
            checkpoint_key,checkpoint_pub,checkpoint_pin=signer(root,"checkpoint-signing")
            req(archive_pin!=checkpoint_pin,"independent trust")
            challenge=secrets.token_hex(16)
            with media.Storage(port,media.BACKEND,"authoritative-source") as src:
                for k,data in rows.items(): src.put(*k,data)
                source_url=f"http://127.0.0.1:{src.port}"
                source=media.ActualSource(src)
                args=SimpleNamespace(url=source_url,key=src.token,timeout=10,retries=1,work_dir=work,
                    destination=primary,recipient=cli(keygen,"-y",identity),verify_identity=identity,
                    age_binary=age,page_size=2,concurrency=2,max_objects=20,max_object_bytes=100000,max_total_bytes=100000)
                with patch.object(backup,"SupabaseSource",return_value=source):
                    result=backup.export_backup(args)
                req(result["object_count"]==6,"historical eligible objects")
                rec0=custody.signed_record(primary,work,identity,result["run_id"],2,age,keygen)
                cpath,spath=trust/"historical.json",trust/"historical.sig"
                custody.sign_catalog(rec0,cpath,spath,archive_key)
                cat=custody.load_catalog(cpath,spath,archive_pub,archive_pin,result["run_id"])
                for a in primary.iterdir(): shutil.copyfile(a,offsite/a.name)
                pre=rec.build_checkpoint(snapshot(port),source_url,challenge)
                req(all(a["status"]=="ELIGIBLE_FOR_REVIEW" for a in rec.plan(primary,cat,pre,work,identity,source_url,challenge,age,keygen)),
                    "positive initial plan")
                passed("Historical export is eligible before subsequent deletion or completion")
                # Real deletion of C and queued D after the backup; queue for C
                # disappears via Auth cascade. A food completes, B is expired;
                # one active progress photo replaced (generation change).
                queue(port,media.C)
                finish(port,src,media.C)
                queue(port,media.D)
                dr.psql(port,f"update public.food_photo_analyses set status='completed' where id={q(dr.obj(3))}")
                dr.psql(port,f"update public.food_photo_analyses set expires_at=now()-interval '1 second' where id={q(dr.obj(4))}")
                src.put(*keys[1],media.jpeg(21),upsert=True)
                req(src.get(*keys[6])[0] in DENIED,"deleted bytes remain")
                passed("Real deletion worker and Auth removal erase C; pending D, completed/expired food and replaced object simulated")
                current=snapshot(port)
                req(set(current["active_accounts"])=={media.A,media.B},"current roster")
                req(len(current["media"])==2,"current eligibility")
                checkpoint,signature=trust/"current.json",trust/"current.sig"
                rec.seal(current,source_url,challenge,checkpoint,signature,checkpoint_key)
                verified=rec.load(checkpoint,signature,checkpoint_pub,checkpoint_pin,source_url,challenge)
                req(verified["accounts"]==sorted([rec.account_token(media.A),rec.account_token(media.B)]),"account commitments")
                req(not any(uid.encode() in checkpoint.read_bytes() for uid in (media.A,media.B,media.C,media.D)),"raw roster leaked")
                passed("Fresh independent signed checkpoint excludes completed and queued deletion identities without raw IDs")
                reject(lambda:rec.load(checkpoint,signature,archive_pub,archive_pin,source_url,challenge),"Wrong checkpoint signer rejected")
                reject(lambda:rec.load(checkpoint,signature,checkpoint_pub,checkpoint_pin,source_url,secrets.token_hex(16)),"Wrong recovery challenge rejected")
                reject(lambda:rec.load(checkpoint,signature,checkpoint_pub,checkpoint_pin,"https://different.example.test",challenge),"Wrong source rejected")
                altered=trust/"altered.json"
                altered.write_bytes(checkpoint.read_bytes()+b" ")
                reject(lambda:rec.load(altered,signature,checkpoint_pub,checkpoint_pin,source_url,challenge),"Altered checkpoint rejected")
                reject(lambda:rec.validate(verified,source_url,challenge,rec.timestamp(verified["observed_at"])+dt.timedelta(minutes=5,seconds=1)),"Expired checkpoint rejected")
                reject(lambda:rec.validate(verified,source_url,challenge,rec.timestamp(verified["observed_at"])-dt.timedelta(seconds=1)),"Future checkpoint rejected")
                for copy in (primary,offsite):
                    before={a.name:custody.hash_file(a) for a in copy.iterdir()}
                    items=rec.plan(copy,cat,verified,work,identity,source_url,challenge,age,keygen)
                    req(all(x["status"]=="HOLD_RECONCILIATION" for x in items),"mixed archive not held")
                    req(sum(x["hold_objects"] for x in items)==5 and sum(x["object_count"] for x in items)==6,"hold counts")
                    req(before=={a.name:custody.hash_file(a) for a in copy.iterdir()},"planner changed archive")
                passed("Five stale media objects identified; both mixed historical archives held on both copies, bytes unchanged")
                # Re-export from current source, not rewrite old ciphertext.
                args.destination=new
                with patch.object(backup,"SupabaseSource",return_value=source):
                    fresh=backup.export_backup(args)
                req(fresh["object_count"]==2,"new eligible export")
                ncat=custody.signed_record(new,work,identity,fresh["run_id"],1,age,keygen)
                npath,nsig=trust/"new.json",trust/"new.sig"
                custody.sign_catalog(ncat,npath,nsig,archive_key)
                ncat=custody.load_catalog(npath,nsig,archive_pub,archive_pin,fresh["run_id"])
                req(rec.plan(new,ncat,verified,work,identity,source_url,challenge,age,keygen)[0]["status"]=="ELIGIBLE_FOR_REVIEW","fresh archive blocked")
                passed("Fresh independently verified export contains only the two currently eligible media objects")
            dr.stop(dr.SOURCE)
            restored,rport,_=dr.restore(baseline,"historical-clone")
            req(rec.compare_accounts(roster(rport),verified)=={"restored_accounts":4,"hold_accounts":2},"historical auth resurrection not detected")
            restored_roster=trust/"clone-roster.json"
            restored_roster.write_text(json.dumps(roster(rport)))
            restored_roster.chmod(0o600)
            cli_env={**os.environ,"PATH":str(age.parent)+":"+os.environ["PATH"]}
            result_cli=dr.run([sys.executable,str(dr.ROOT/"scripts/storage_backup_reconciliation.py"),"plan",
                "--source",source_url,"--challenge",challenge,"--checkpoint",str(checkpoint),
                "--checkpoint-signature",str(signature),"--checkpoint-public-key",str(checkpoint_pub),
                "--checkpoint-public-key-sha256",checkpoint_pin,"--archive-public-key",str(archive_pub),
                "--archive-public-key-sha256",archive_pin,"--run-dir",str(offsite),"--run-id",cat["run_id"],
                "--catalog",str(cpath),"--signature",str(spath),"--work-dir",str(work),"--identity",str(identity),
                "--restored-roster",str(restored_roster)],cli_env)
            req(result_cli.returncode==0,"CLI planner failed")
            cli_result=json.loads(result_cli.stdout)
            req(cli_result["status"]=="REVIEW_REQUIRED" and cli_result["hold_accounts"]==2 and
                all(a["status"]=="HOLD_RECONCILIATION" for a in cli_result["archives"]),"CLI plan wrong")
            passed("Historical database restores deleted and queued identities; actual CLI reports two activation blockers")
            with media.Storage(rport,dr.WORK/"reconciled-backend","historical-clone") as dst:
                # Replay exact synthetic deletion evidence; C complete, D still
                # queued. Keep clone offline while removing C, blocking D reads.
                queue(rport,media.C)
                finish(rport,dst,media.C)
                queue(rport,media.D)
                req(rec.compare_accounts(roster(rport),verified)["hold_accounts"]==1,"queued hold vanished")
                req(dst.get(*keys[8],media.jwt(media.D))[0] in DENIED,"queued media access")
                passed("Replay completed deletion using supported worker/Auth; queued account remains a release blocker")
                dr.truth(rport,"select count(*)=0 from storage.objects")
                # No restored stale food or replaced historical bytes. Use only
                # freshly exported authoritative progress archive after review.
                archive=next(new.iterdir())
                with tempfile.TemporaryDirectory(dir=work) as tmp:
                    p=Path(tmp)
                    extracted=p/"content";extracted.mkdir(mode=0o700)
                    cli(age,"--decrypt","--identity",identity,"--output",p/"archive.tar",archive)
                    backup._safe_extract(p/"archive.tar",extracted)
                    backup.verify_directory(extracted)
                    entries=json.loads((extracted/"manifest.json").read_text())["objects"]
                    req(all(rec.object_token(e) in verified["objects"] for e in entries),"current evidence mismatch")
                    for e in entries:
                        k=e["bucket"],e["path"]
                        req(any(media.identity(c)==k and c["source_id"]==e["source_id"] for c in media.ActualSource(dst).candidates(2)),"clone reference absent")
                        data=(extracted/e["archive_path"]).read_bytes()
                        dst.put(*k,data)
                        req(dst.get(*k,media.jwt(e["application_owner_id"]))==(200,data),"owner read")
                        req(dst.get(*k,media.jwt(role="anon"),True)[0] in DENIED,"public read")
                    req(dst.get(*keys[1])==(200,media.jpeg(21)),"historical replaced bytes restored")
                    for k in set(keys)-{keys[0],keys[1]}:
                        req(dst.get(*k)[0] in DENIED,"held historical media restored")
                passed("Only fresh authoritative media restored in offline clone; seven stale/excluded paths absent")
                # Verify current roster clearance only after D actually completes.
                finish(rport,dst,media.D)
                req(rec.compare_accounts(roster(rport),verified)["hold_accounts"]==0,"account hold not cleared")
                passed("Remaining account hold clears only after supported completion; clone remains offline")
            dr.stop(restored)
            req(not list(work.iterdir()),"plaintext residue")
        req(not root.exists(),"temporary residue")
        passed("Synthetic checkpoint, keys, archive copies and decrypted files removed")
        print("DELETION RECONCILIATION PASS; real provider retention and full database row reconciliation not exercised",flush=True)
    finally:
        for data in list(dr.RUNNING): dr.stop(data)


if __name__=="__main__":
    main()
