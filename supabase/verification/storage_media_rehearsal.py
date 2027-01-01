#!/usr/bin/env python3
"""Isolated native Storage byte restore; reuse the actual exporter and DR helpers.

Only the RPC transport is replaced by role-scoped SQL (no local PostgREST).
All byte traffic is real Storage HTTP on a newly created loopback listener.
No hosted URL, credentials, real media, or application schema edits.
"""
import base64
import datetime as dt
import hashlib
import hmac
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request

import security_migration_rehearsal as dr
from PIL import Image

spec = importlib.util.spec_from_file_location("backup", dr.ROOT / "scripts/storage-backup.py")
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
q, req, passed = dr.q, dr.req, dr.passed
P = "progress-photos"
F = "food-analysis"
A, B, C, D = [dr.user(i) for i in range(1, 5)]
BACKEND = Path(os.environ["TFK_MEDIA_BACKEND"]).resolve()
assert BACKEND.parent == dr.SOURCE.parent and BACKEND.name == "storage-local"
assert not any(BACKEND.iterdir())
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
FINDINGS = []

def jwt(user=None, role="authenticated"):
    def b(value):
        return base64.urlsafe_b64encode(json.dumps(value,separators=(",",":")).encode()).rstrip(b"=")
    claims = {"role":role,"iss":"local","exp":int(time.time())+3600}
    if user: claims["sub"] = user
    data = b({"alg":"HS256","typ":"JWT"}) + b"." + b(claims)
    return (data+b"."+base64.urlsafe_b64encode(hmac.new(os.environ["JWT_SECRET"].encode(),data,hashlib.sha256).digest()).rstrip(b"=")).decode()

def jpeg(n):
    stream = io.BytesIO()
    Image.new("RGB",(8,8),(n*19%256,n*31%256,n*43%256)).save(stream,format="JPEG")
    return stream.getvalue()

def request(port, method, route, token, data=None, mime="image/jpeg", upsert=False):
    headers={"Authorization":"Bearer "+token,"Content-Type":mime}
    if upsert: headers["x-upsert"]="true"
    r=urllib.request.Request(f"http://127.0.0.1:{port}"+route,data=data,headers=headers,method=method)
    try:
        with OPENER.open(r,timeout=10) as response:
            req(response.geturl()==r.full_url,"unexpected redirect")
            return response.status,response.read()
    except urllib.error.HTTPError as e:
        return e.code,e.read()

class Storage:
    def __init__(self, dbport, backend, label):
        self.dbport=dbport
        self.backend=backend
        self.port=dr.free_port()
        self.token=jwt(role="service_role")
        self.log=dr.WORK/(label+"-storage.log")
        self.proc=None
    def __enter__(self):
        self.backend.mkdir(mode=0o700,exist_ok=True)
        password=os.environ["PGPASSWORD"]
        env={**os.environ,"DATABASE_URL":f"postgresql://supabase_admin:{password}@127.0.0.1:{self.dbport}/postgres",
             "AUTH_JWT_SECRET":os.environ["JWT_SECRET"],"NODE_ENV":"development","TENANT_ID":"stub",
             "SERVER_REGION":"local","STORAGE_S3_REGION":"local","STORAGE_S3_BUCKET":"stub",
             "STORAGE_BACKEND":"file","DB_HOST":"127.0.0.1","DB_PORT":str(self.dbport),
             "DB_USER":"supabase_admin","DB_PASSWORD":password,"DB_NAME":"postgres",
             "STORAGE_FILE_BACKEND_PATH":str(self.backend),"SERVER_HOST":"127.0.0.1",
             "SERVER_PORT":str(self.port),"SERVER_ADMIN_PORT":str(dr.free_port()),"IS_MULTITENANT":"false",
             "ENABLE_QUEUE":"false","ENABLE_IMAGE_TRANSFORMATION":"false"}
        with self.log.open("wb") as log:
            self.proc=subprocess.Popen([os.environ["TFK_LOCAL_STORAGE_BIN"]],env=env,stdout=log,stderr=log)
        try:
            for _ in range(150):
                req(self.proc.poll() is None,"Storage exited; see private log")
                try:
                    status,_=request(self.port,"GET","/status",self.token)
                    if status==200: return self
                except OSError: pass
                time.sleep(.2)
            raise RuntimeError("Storage readiness timed out")
        except BaseException:
            self.__exit__(None,None,None)
            raise
    def __exit__(self,*_):
        if self.proc is not None:
            self.proc.terminate()
            try: self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.proc.kill();self.proc.wait(timeout=5)
    def get(self,bucket,path,token=None,public=False):
        prefix="/object/public/" if public else "/object/authenticated/"
        return request(self.port,"GET",prefix+bucket+"/"+path,token or self.token)
    def put(self,bucket,path,content,upsert=False):
        status,body=request(self.port,"POST","/object/"+bucket+"/"+path,self.token,content,upsert=upsert)
        req(status in (200,201),"Storage upload failed: "+str(status)+" "+body.decode(errors="replace")[:250])
    def delete(self,bucket,path):
        status,body=request(self.port,"DELETE","/object/"+bucket+"/"+path,self.token)
        req(status in (200,204),"Storage delete failed: "+str(status)+" "+body.decode(errors="replace")[:250])

class ActualSource(backup.SupabaseSource):
    def __init__(self,storage):
        super().__init__(f"http://127.0.0.1:{storage.port}",storage.token,retries=1)
        self.storage=storage
    def _request(self,path,body=None):
        if path.endswith("/storage_backup_candidates"):
            sql=f"select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from public.storage_backup_candidates({q(body['p_after_bucket'])},{q(body['p_after_path'])},{int(body['p_limit'])}) r"
            return dr.service(self.storage.dbport,sql).encode()
        if path.endswith("/storage_backup_candidate_current"):
            args=[body[k] for k in ("p_bucket","p_path","p_source_id","p_storage_id","p_storage_updated_at")]
            return json.dumps(dr.service(self.storage.dbport,"select public.storage_backup_candidate_current("+",".join("null" if a is None else q(a) for a in args)+")")=="t").encode()
        req(path.startswith("/storage/v1/object/") and body is None,"unexpected exporter route")
        status,content=request(self.storage.port,"GET",path.removeprefix("/storage/v1"),self.key)
        if status!=200: raise backup.BackupError("Local Storage download failed")
        return content

def rejected(fn,label):
    try: fn()
    except backup.BackupError: passed(label);return
    raise AssertionError("Expected refusal: "+label)

def progress(port,i,user):
    path=f"{user}/{dr.obj(i)}.jpg"
    dr.psql(port,f"insert into public.progress_photos(id,user_id,storage_path) values ({q(dr.obj(i))},{q(user)},{q(path)})")
    return path

def food(port,i,user,status="pending",expired=False):
    path=f"{user}/{dr.obj(i)}-1.jpg"
    expiry="now()-interval '1 hour'" if expired else "now()+interval '12 hours'"
    dr.psql(port,f"insert into public.food_photo_analyses(id,user_id,status,storage_path,expires_at) values ({q(dr.obj(i))},{q(user)},{q(status)},{q(path)},{expiry})")
    return path

def seed(port):
    for i in range(1,5):
        dr.psql(port,f"insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values ({q(dr.user(i))},'authenticated','authenticated','media-{i}@example.test',now(),'{{}}','{{}}')")
    rows={
        (P,progress(port,1,A)):jpeg(1), (P,progress(port,2,B)):jpeg(2),
        (F,food(port,3,A)):jpeg(3), (F,food(port,4,B,"failed")):jpeg(4),
        (F,food(port,5,A,"completed")):jpeg(5), (F,food(port,6,B,"pending",True)):jpeg(6),
        (P,progress(port,7,C)):jpeg(7), (P,f"{A}/{dr.obj(8)}.jpg"):jpeg(8),
        (P,progress(port,9,D)):jpeg(9)}
    return rows

def identity(row): return row["bucket_id"],row["object_path"]

def main():
    port=dr.PORT
    dr.RUNNING[dr.SOURCE]=(port,dr.KEY)
    req(dr.scalar(port,"show data_directory","supabase_admin")==str(dr.SOURCE),"wrong DB")
    try:
        for m in dr.MIGRATIONS: dr.apply(port,m)
        print(f"Applied {len(dr.MIGRATIONS)} immutable migrations",flush=True)
        dr.psql(port,"create extension if not exists pgtap with schema extensions","supabase_admin")
        r=dr.run(["pg_prove","--host","127.0.0.1","--port",str(port),"--username","postgres","--dbname","postgres"]+[str(f) for f in sorted((dr.ROOT/"supabase/tests").glob("*.sql"))],dr.env(port),timeout=150)
        (dr.WORK/"pgtap.log").write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-4:]),flush=True)
        req(r.returncode==0,"pgTAP failure")
        rows=seed(port)
        keys=list(rows)
        eligible=set(keys[:4])
        # Snapshot application metadata BEFORE media uploads. Independent
        # destination restores this database, initially with zero Storage rows.
        baseline=dr.backup(dr.SOURCE,port,dr.KEY,"pre-media")
        dr.start(dr.SOURCE,port,dr.KEY)
        with Storage(port,BACKEND,"source") as src:
            for (bucket,path),content in rows.items(): src.put(bucket,path,content)
            passed("Nine synthetic JPEG files uploaded using real local Storage HTTP")
            pre_deletion_jwt=jwt(C)
            req(src.get(*keys[6],pre_deletion_jwt)==(200,rows[keys[6]]),"pre-deletion read failed")
            dr.psql(port,f"begin; set local role authenticated; set local request.jwt.claims={q(json.dumps({'sub':C,'role':'authenticated'}))}; select public.request_account_deletion('DELETE MY ACCOUNT'); commit;")
            dr.truth(port,f"select exists(select 1 from private.account_deletions where user_id={q(C)})")
            # Other-user/anon/public access must be denied; owners can read eligible files.
            for bucket,path in eligible:
                owner=path.split("/")[0]
                req(src.get(bucket,path,jwt(owner))==(200,rows[(bucket,path)]),"owner read failed")
                for token,public in [(jwt(B if owner==A else A),False),(jwt(role="anon"),False),(jwt(role="anon"),True)]:
                    status,_=src.get(bucket,path,token,public)
                    req(status in (400,401,403,404),"unexpected private access: "+str(status))
            passed("Four eligible files: owner reads exact bytes; cross-owner, anon and public reads denied")
            req(src.get(*keys[5],jwt(B))[0] in (400,401,403,404),"expired food exposed")
            passed("Expired food denied")
            deletion_status,_=src.get(*keys[6],pre_deletion_jwt)
            if deletion_status==200:
                FINDINGS.append("Pending-deletion progress photo readable with pre-existing member JWT")
                print("BLOCKER: "+FINDINGS[-1],flush=True)
            else:
                req(deletion_status in (400,401,403,404),"unexpected pending-deletion read result")
                passed("Pending-deletion owner read denied")
            source=ActualSource(src)
            listed=list(source.candidates(2))
            req(set(map(identity,listed))==eligible|{keys[8]} and len(listed)==5,"inventory selection or pagination")
            passed("Paginated inventory excludes completed, expired, deleting and orphan media")
            # Replace the exact same path after inventory, through the actual API.
            replaced=next(x for x in listed if identity(x)==keys[0])
            src.put(*keys[0],jpeg(11),upsert=True)
            rejected(lambda:backup._copy_one(source,dr.WORK/"replaced",replaced,100000),"Object replacement after inventory rejected")
            src.put(*keys[0],rows[keys[0]],upsert=True)
            listed=list(source.candidates(2))
            # Simulate deletion between inventory and download-current fence.
            race=next(x for x in listed if identity(x)==keys[8])
            dr.psql(port,f"insert into private.account_deletions(user_id) values ({q(D)})")
            rejected(lambda:backup._copy_one(source,dr.WORK/"race",race,100000),"Post-download account-deletion fence rejects stale candidate")
            # Missing Storage metadata, then real object with missing backend bytes.
            missing=(P,progress(port,10,A))
            missing_row=next(x for x in source.candidates(2) if identity(x)==missing)
            req(missing_row["storage_id"] is None,"missing metadata must be flagged")
            rejected(lambda:backup._copy_one(source,dr.WORK/"missing",missing_row,100000),"Dangling app reference fails closed")
            src.put(*missing,jpeg(10))
            missing_row=next(x for x in source.candidates(2) if identity(x)==missing)
            matches=[p for p in BACKEND.rglob("*") if p.is_file() and p.read_bytes()==jpeg(10)]
            req(len(matches)==1,"could not unambiguously locate synthetic bytes")
            matches[0].unlink()
            rejected(lambda:backup._copy_one(source,dr.WORK/"missing",missing_row,100000),"Existing Storage metadata with missing physical bytes fails closed")
            # No direct metadata deletes: remove reference only after fault test.
            src.delete(*missing)
            dr.truth(port,f"select not exists(select 1 from storage.objects where bucket_id={q(P)} and name={q(missing[1])})")
            dr.psql(port,f"delete from public.progress_photos where id={q(dr.obj(10))}")
            passed("Fault fixture removed through real Storage API; no direct metadata deletion")
            listed=list(source.candidates(2))
            req(set(map(identity,listed))==eligible,"unexpected export list")
            target=dr.WORK/"export";target.mkdir()
            entries=[backup._copy_one(source,target,row,100000) for row in listed]
            manifest={"schema":backup.MANIFEST_VERSION,"object_count":len(entries),"total_bytes":sum(e["bytes"] for e in entries),"objects":entries}
            (target/"manifest.json").write_text(json.dumps(manifest))
            req(backup.verify_directory(target)=={"object_count":4,"total_bytes":manifest["total_bytes"]},"manifest")
            passed("Actual exporter _copy_one and verifier validate four eligible JPEGs, exact size/SHA-256")
            # Verify archive extraction and corruption detection on independent copies.
            archive=dr.WORK/"synthetic-only.tar"
            with tarfile.open(archive,"w") as bundle:
                for name in ("manifest.json","objects"): bundle.add(target/name,arcname=name)
            extracted=dr.WORK/"extracted";extracted.mkdir()
            backup._safe_extract(archive,extracted)
            req(backup.verify_directory(extracted)["object_count"]==4,"extracted manifest")
            fixture=extracted/entries[0]["archive_path"]; original=fixture.read_bytes()
            fixture.write_bytes(bytes([original[0]^1])+original[1:])
            rejected(lambda:backup.verify_directory(extracted),"Same-size corrupt media rejected")
            fixture.unlink()
            rejected(lambda:backup.verify_directory(extracted),"Missing archived media rejected")
            fixture.write_bytes(original)
            req(backup.verify_directory(extracted)["object_count"]==4,"repaired synthetic archive")
            passed("Tar extraction and revalidation succeeded")
        dr.stop(dr.SOURCE)
        restored,rport,rkey=dr.restore(baseline,"media-restore-clone")
        dr.truth(rport,"select count(*)=0 from storage.objects")
        # Reconcile the deletion requests made after the DB snapshot, before uploading.
        dr.psql(rport,f"insert into private.account_deletions(user_id) values ({q(C)}),({q(D)})")
        with Storage(rport,dr.WORK/"restore-backend","restore") as dst:
            for entry in entries:
                bucket,path=entry["bucket"],entry["path"]
                content=(extracted/entry["archive_path"]).read_bytes()
                candidates=list(ActualSource(dst).candidates(2))
                req(any(identity(x)==(bucket,path) and x["source_id"]==entry["source_id"] for x in candidates),"destination eligibility changed; refuse restore")
                dst.put(bucket,path,content)
                req(dst.get(bucket,path)==(200,content),"destination bytes mismatch")
                req(dst.get(bucket,path,jwt(entry["application_owner_id"]))==(200,content),"destination owner denied")
                other=B if entry["application_owner_id"]==A else A
                req(dst.get(bucket,path,jwt(other))[0] in (400,401,403,404),"destination cross-owner exposure")
                req(dst.get(bucket,path,jwt(role="anon"),True)[0] in (400,401,403,404),"destination public exposure")
            for bucket,path in set(keys)-eligible:
                req(dst.get(bucket,path)[0] in (400,401,403,404),"excluded object resurrected")
            dr.truth(rport,"select count(*)=4 from storage.objects")
            req(set(map(identity,ActualSource(dst).candidates(2)))==eligible,"destination reference mismatch")
            passed("Independent DB and empty Storage backend restored 4 exact JPEGs; 5 excluded files absent; ACLs preserved")
        dr.stop(restored)
        print("MEDIA BYTE RESTORE PASS; age encryption, hosted/gateway and S3 not exercised",flush=True)
        if FINDINGS:
            print("SECURITY GATE NO-GO: "+str(len(FINDINGS))+" blocker(s)",flush=True)
            raise SystemExit(2)
    finally:
        for data in list(dr.RUNNING): dr.stop(data)

if __name__=="__main__":
    main()
