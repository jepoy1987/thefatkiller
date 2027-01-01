#!/usr/bin/env python3
"""Full-head local Storage HTTP byte recovery. Requires two independently
cloned, empty synthetic PR80-or-later databases, native local Storage and the
existing media rehearsal helpers. No hosted endpoints or provider credentials.
The exporter RPC transport is role-scoped local SQL; media I/O is real HTTP.
"""
import hashlib
import json
import os
from pathlib import Path
import tarfile
import tempfile

import storage_media_rehearsal as media

dr, backup = media.dr, media.backup
q, req, passed = dr.q, dr.req, dr.passed
DENIED = (400, 401, 403, 404)

def snapshot(port, table):
    return dr.scalar(port, f"select coalesce(jsonb_agg(to_jsonb(t) order by id),'[]')::text from {table} t")

def restore_rows(port, table, data):
    dr.psql(port, f"insert into {table} select * from jsonb_populate_recordset(null::{table},{q(data)}::jsonb)")

def assert_closed(storage, bucket, name, owner):
    for actor in (owner, media.B if owner == media.A else media.A):
        code = storage.get(bucket, name, media.jwt(actor))[0]
        req(code in DENIED, f"Legacy authenticated download did not fail cleanly: {code}")
    req(storage.get(bucket, name, media.jwt(role="anon"), True)[0] in DENIED, "Public download exposed media")

def main():
    port = dr.PORT
    dst_port = int(os.environ["TFK_RECOVERY_DEST_PORT"])
    req(1024 < dst_port < 65536 and dst_port != port, "Independent destination port required")
    for db in (port, dst_port):
        req(dr.scalar(db, "select inet_server_addr()::text").split("/")[0] == "127.0.0.1", "Not loopback")
        req(dr.scalar(db, "select count(*) from auth.users") == "0", "Nonempty Auth prohibited")
        req(dr.scalar(db, "select count(*) from storage.objects") == "0", "Nonempty Storage prohibited")
        req(dr.scalar(db, "select current_setting('cron.launch_active_jobs')") == "off", "Active cron prohibited")
        req(dr.scalar(db, "select to_regprocedure('public.tfk_member_reviewed_media(uuid)') is not null") == "t", "Full privacy stack required")
    req(dr.scalar(port,"show data_directory","supabase_admin") != dr.scalar(dst_port,"show data_directory","supabase_admin"),"Independent DB directories required")
    rows = media.seed(port)
    keys = list(rows)
    eligible = set(keys[:4])
    # Materialize application records in the independent destination using an
    # exact logical snapshot; no Storage metadata is copied or hand-inserted.
    tables = ("public.progress_photos", "public.food_photo_analyses")
    snapshots = {table:snapshot(port,table) for table in tables}
    for i in range(1,5):
        dr.psql(dst_port,f"insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values({q(dr.user(i))},'authenticated','authenticated','media-{i}@example.test',now(),'{{}}','{{}}')")
    for table, data in snapshots.items():
        restore_rows(dst_port,table,data)
        req(snapshot(dst_port,table)==data,"Application reference snapshot differs")
    passed("Independent clean full-head database restored exact application reference rows")
    for db in (port,dst_port):
        dr.psql(db,f"insert into private.account_deletions(user_id) values({q(media.C)})")
    with media.Storage(port,media.BACKEND,"source") as src:
        for (bucket,path),content in rows.items():
            src.put(bucket,path,content)
            req(src.get(bucket,path)==(200,content),"Source byte mismatch")
        passed("Real Storage HTTP uploaded and read nine synthetic JPEG objects")
        for bucket,path in keys:
            assert_closed(src,bucket,path,path.split("/")[0])
        passed("Own, cross-account and public legacy download denied on source")
        source=media.ActualSource(src)
        listed=list(source.candidates(2))
        req(set(map(media.identity,listed))==eligible|{keys[8]},"Unexpected pre-deletion inventory")
        # Concurrent replacement and deletion invalidate a stale candidate.
        changed=next(x for x in listed if media.identity(x)==keys[0])
        src.put(*keys[0],media.jpeg(11),upsert=True)
        media.rejected(lambda:backup._copy_one(source,dr.WORK/"changed",changed,100000),"Stale replaced object refused")
        src.put(*keys[0],rows[keys[0]],upsert=True)
        deleting=next(x for x in source.candidates(2) if media.identity(x)==keys[8])
        for db in (port,dst_port):
            dr.psql(db,f"insert into private.account_deletions(user_id) values({q(media.D)})")
        media.rejected(lambda:backup._copy_one(source,dr.WORK/"deleting",deleting,100000),"Stale deletion candidate refused")
        listed=list(source.candidates(2))
        req(set(map(media.identity,listed))==eligible,"Excluded expired/completed/orphan/deleting media in inventory")
        passed("Exporter inventory excludes five ineligible objects")
        export=dr.WORK/"export";export.mkdir(mode=0o700)
        entries=[backup._copy_one(source,export,row,100000) for row in listed]
        manifest={"schema":backup.MANIFEST_VERSION,"object_count":len(entries),"total_bytes":sum(e["bytes"] for e in entries),"objects":entries}
        (export/"manifest.json").write_text(json.dumps(manifest))
        req(backup.verify_directory(export)["object_count"]==4,"Manifest verification")
        passed("Actual exporter downloaded and hash-verified four eligible files")
        archive=dr.WORK/"media.tar"
        with tarfile.open(archive,"w") as f:
            for name in ("manifest.json","objects"):
                f.add(export/name,arcname=name)
        extract=dr.WORK/"extracted";extract.mkdir(mode=0o700)
        backup._safe_extract(archive,extract)
        req(backup.verify_directory(extract)["object_count"]==4,"Extracted verification")
        sample=extract/entries[0]["archive_path"]; original=sample.read_bytes()
        sample.write_bytes(bytes([original[0]^1])+original[1:])
        media.rejected(lambda:backup.verify_directory(extract),"Same-size corrupt archived media refused")
        sample.unlink()
        media.rejected(lambda:backup.verify_directory(extract),"Missing archived media refused")
        sample.write_bytes(original)
        req(backup.verify_directory(extract)["object_count"]==4,"Reverified corrected synthetic archive")
        with media.Storage(dst_port,dr.WORK/"destination-backend","destination") as dst:
            destination=media.ActualSource(dst)
            for entry in entries:
                bucket,path=entry["bucket"],entry["path"]
                content=(extract/entry["archive_path"]).read_bytes()
                req(any(media.identity(c)==(bucket,path) and c["source_id"]==entry["source_id"] for c in destination.candidates(2)),"Destination reference not eligible")
                dst.put(bucket,path,content)
                status,actual=dst.get(bucket,path)
                req(status==200 and actual==content and hashlib.sha256(actual).hexdigest()==entry["sha256"],"Recovered bytes differ")
                assert_closed(dst,bucket,path,entry["application_owner_id"])
            for key in set(keys)-eligible:
                req(dst.get(*key)[0] in DENIED,"Excluded media resurrected")
            req(dr.scalar(dst_port,"select count(*) from storage.objects")=="4","Unexpected restored Storage rows")
            req(set(map(media.identity,destination.candidates(2)))==eligible,"Recovered inventory differs")
            passed("Independent Storage HTTP recovery restored four exact files; five excluded files absent; legacy client ACLs closed")
            for bucket,path in eligible:
                dst.delete(bucket,path)
            req(dr.scalar(dst_port,"select count(*) from storage.objects")=="0","Destination metadata residue")
        for bucket,path in keys:
            src.delete(bucket,path)
        req(dr.scalar(port,"select count(*) from storage.objects")=="0","Source metadata residue")
        passed("Synthetic source and destination objects deleted through real Storage API")
    for db in (port,dst_port):
        dr.psql(db,"delete from auth.users where id::text like 'd9000000-0000-4000-8000-%'")
        req(dr.scalar(db,"select count(*) from auth.users")=="0","Synthetic Auth residue")
    print("FULL-HEAD LOCAL STORAGE HTTP RECOVERY PASS (native service, SQL RPC transport; no hosted/S3 or full Auth restore)",flush=True)

if __name__=="__main__":
    main()
