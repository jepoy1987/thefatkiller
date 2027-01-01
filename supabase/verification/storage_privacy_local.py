#!/usr/bin/env python3
"""Native real Auth/Storage before/after privacy regression; synthetic only."""
import contextlib
import json
import os
import secrets
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit

import storage_media_rehearsal as media
import security_migration_rehearsal as dr

P,F=media.P,media.F
req,passed,q=dr.req,dr.passed,dr.q
port=dr.PORT
DENIED=(400,401,403,404)
checks=0

def check(condition,label):
    global checks
    req(condition,label)
    checks+=1
    passed(label)

def user_sql(uid,statement):
    return dr.scalar(port,"begin; set local role authenticated; set local request.jwt.claims="+q(json.dumps({"sub":uid,"role":"authenticated"}))+"; "+statement+"; commit;")

def call_json(service,method,route,token=None,body=None):
    status,raw=media.request(service,method,route,token or "",None if body is None else json.dumps(body).encode(),"application/json")
    return status,json.loads(raw) if raw else None

@contextlib.contextmanager
def auth_service():
    ap=dr.free_port()
    db=f"postgresql://supabase_auth_admin:{os.environ['PGPASSWORD']}@127.0.0.1:{port}/postgres"
    env={**dr.env(port),"GOTRUE_DB_DATABASE_URL":db,"DATABASE_URL":db,
         "GOTRUE_DB_DRIVER":"postgres","GOTRUE_SITE_URL":"http://127.0.0.1:3000",
         "API_EXTERNAL_URL":f"http://127.0.0.1:{ap}","GOTRUE_JWT_SECRET":os.environ["JWT_SECRET"],
         "GOTRUE_JWT_ADMIN_ROLES":"service_role","GOTRUE_JWT_AUD":"authenticated",
         "GOTRUE_JWT_DEFAULT_GROUP_NAME":"authenticated","GOTRUE_JWT_EXP":"3600",
         "GOTRUE_API_HOST":"127.0.0.1","GOTRUE_API_PORT":str(ap),
         "GOTRUE_EXTERNAL_EMAIL_ENABLED":"true","GOTRUE_MAILER_AUTOCONFIRM":"true"}
    with (dr.WORK/"privacy-auth.log").open("wb") as log:
        proc=subprocess.Popen([os.environ["TFK_LOCAL_AUTH_BIN"]],env=env,stdout=log,stderr=log)
        try:
            for _ in range(100):
                req(proc.poll() is None,"Auth exited")
                try:
                    if call_json(ap,"GET","/health")[0]==200: break
                except OSError: pass
                time.sleep(.2)
            else: raise RuntimeError("Auth not ready")
            yield ap
        finally:
            proc.terminate()
            try: proc.wait(timeout=15)
            except subprocess.TimeoutExpired: proc.kill();proc.wait(timeout=5)

def signup(ap):
    status,body=call_json(ap,"POST","/signup",body={"email":f"media-{secrets.token_hex(8)}@example.test","password":secrets.token_urlsafe(24)})
    req(status in (200,201) and body.get("access_token"),"real Auth sign-up failed")
    return body["user"]["id"],body["access_token"],body["refresh_token"]

def sign(src,bucket,path,token):
    return call_json(src.port,"POST",f"/object/sign/{bucket}/{path}",token,{"expiresIn":3600})

def batch_sign(src,bucket,path,token):
    return call_json(src.port,"POST",f"/object/sign/{bucket}",token,{"paths":[path],"expiresIn":3600})

def denied_batch(result):
    status,body=result
    return status in DENIED or (status==200 and isinstance(body,list) and len(body)==1 and not body[0].get("signedURL") and not body[0].get("signedUrl") and bool(body[0].get("error")))

def signed_path(body):
    value=body.get("signedURL") or body.get("signedUrl")
    req(isinstance(value,str) and value.startswith("/object/sign/"),"invalid native signed URL")
    parts=urlsplit(value)
    req(not parts.netloc and not parts.scheme,"unexpected signed origin")
    return value

def list_objects(src,bucket,uid,token):
    status,body=call_json(src.port,"POST",f"/object/list/{bucket}",token,{"prefix":uid+"/","limit":100,"offset":0})
    req(status==200 and isinstance(body,list),"list failure")
    return body

def delete_batch(src,bucket,path,token):
    return call_json(src.port,"DELETE",f"/object/{bucket}",token,{"prefixes":[path]})

def advisory_snapshot(label):
    binary=os.environ.get("TFK_LOCAL_ADVISOR_BIN")
    if not binary:
        return
    req(Path(binary).is_file(),"verified local CLI binary missing")
    uri=f"postgresql://supabase_admin:{os.environ['PGPASSWORD']}@127.0.0.1:{port}/postgres?sslmode=disable"
    r=dr.run([binary,"db","advisors","--db-url",uri,"--type","security","--level","info","--output-format","json","--fail-on","none"],dr.env(port),timeout=90)
    (dr.WORK/(label+"-advisor.log")).write_text(r.stdout+r.stderr)
    print("Local security advisor "+label+" exit "+str(r.returncode),flush=True)
    req(r.returncode==0,"local advisor failed")

def main():
    dr.RUNNING[dr.SOURCE]=(port,dr.KEY)
    req(dr.scalar(port,"show data_directory","supabase_admin")==str(dr.SOURCE),"wrong database")
    try:
        migrations=dr.MIGRATIONS
        req(migrations[-1].name.endswith("_storage_privacy_post_deletion.sql"),"privacy migration must be last")
        for m in migrations[:-1]: dr.apply(port,m)
        print("Applied original migrations:",len(migrations)-1,flush=True)
        advisory_snapshot("before")
        with auth_service() as ap, media.Storage(port,media.BACKEND,"privacy") as src:
            owner,token,refresh=signup(ap)
            other,other_token,_=signup(ap)
            progress=media.progress(port,101,owner); food=media.food(port,102,owner)
            otherpath=media.progress(port,103,other)
            for b,path,n in [(P,progress,1),(F,food,2),(P,otherpath,3)]: src.put(b,path,media.jpeg(n))
            check(src.get(P,progress,token)==(200,media.jpeg(1)),"Original genuine JWT reads progress")
            check(src.get(F,food,token)==(200,media.jpeg(2)),"Original genuine JWT reads food")
            status,body=sign(src,P,progress,token)
            check(status==200,"Legacy signed URL minted before migration")
            legacy=signed_path(body)
            legacy_upload_path=f"{owner}/{dr.obj(105)}.jpg"
            check(user_sql(owner,f"select public.reserve_progress_upload({q(legacy_upload_path)})")=="t","Pre-migration legacy reservation")
            legacy_status,legacy_body=call_json(src.port,"POST",f"/object/upload/sign/{P}/{legacy_upload_path}",token,{})
            check(legacy_status==200,"Legacy signed upload minted before migration")
            legacy_upload=legacy_body.get("url") or legacy_body.get("signedURL") or legacy_body.get("signedUrl")
            req(isinstance(legacy_upload,str) and legacy_upload.startswith("/object/upload/sign/"),"unexpected legacy upload path")
            check(media.request(src.port,"GET",legacy,media.jwt(role="anon"))==(200,media.jpeg(1)),"Legacy signed URL reads bytes before migration")
            dr.apply(port,migrations[-1])
            passed("Applied additive privacy migration to populated database")
            advisory_snapshot("after")
            for b,path,n in [(P,progress,1),(F,food,2)]:
                check(src.get(b,path,token)==(200,media.jpeg(n)),"Active owner real JWT read "+b)
                check(src.get(b,path,other_token)[0] in DENIED,"Other member denied "+b)
                check(src.get(b,path,media.jwt(role="anon"),True)[0] in DENIED,"Public URL denied "+b)
                check(sign(src,b,path,token)[0] in DENIED,"Active member single signing denied "+b)
                check(denied_batch(batch_sign(src,b,path,token)),"Active member batch signing denied "+b)
            check(len(list_objects(src,P,owner,token))==1,"Active owner list works")
            reserved=f"{owner}/{dr.obj(104)}.jpg"
            check(user_sql(owner,f"select public.reserve_progress_upload({q(reserved)})")=="t","Active progress reservation allowed")
            check(call_json(src.port,"POST",f"/object/upload/sign/{P}/{reserved}",token,{})[0] in DENIED,"Active signed upload issuance denied despite reservation")
            status,_=media.request(src.port,"POST",f"/object/{P}/{reserved}",token,media.jpeg(4))
            check(status in (200,201),"Active direct upload allowed")
            check(delete_batch(src,P,reserved,token)[0]==200,"Active direct batch cleanup allowed")
            check(src.get(P,reserved)[0] in DENIED,"Active cleanup removed bytes")
            check(user_sql(owner,"select public.request_account_deletion('DELETE MY ACCOUNT')")=="t","Actual deletion request committed")
            check(call_json(ap,"POST","/token?grant_type=refresh_token",body={"refresh_token":refresh})[0] in DENIED,"Real Auth refresh revoked")
            for b,path in [(P,progress),(F,food)]:
                check(src.get(b,path,token)[0] in DENIED,"Existing real JWT cannot read "+b+" after deletion")
                check(sign(src,b,path,token)[0] in DENIED,"Deleting owner signing denied "+b)
                check(denied_batch(batch_sign(src,b,path,token)),"Deleting owner batch signing denied "+b)
                check(list_objects(src,b,owner,token)==[],"Deleting owner list empty "+b)
                check(src.get(b,path)[0]==200,"Service-role byte access retained "+b)
            check(user_sql(owner,"select count(*) from public.progress_photos")=="0","Deleting member progress reference hidden")
            check(user_sql(owner,"select count(*) from public.food_photo_analyses")=="0","Deleting member food analysis hidden")
            check(src.get(P,otherpath,other_token)==(200,media.jpeg(3)),"Other active account unaffected")
            check(delete_batch(src,P,progress,token)[0] in DENIED+(200,) and src.get(P,progress)[0]==200,"Deleting member cannot delete worker-owned cleanup target")
            check(media.request(src.port,"POST",f"/object/{P}/{reserved}",token,media.jpeg(4))[0] in DENIED,"Deleting member upload denied")
            inventory=list(media.ActualSource(src).candidates(1))
            check({(r["bucket_id"],r["object_path"]) for r in inventory}=={(P,otherpath)},"Backup excludes deleting account")
            # Explicitly characterize existing bearer link, not a claim of revocation.
            check(media.request(src.port,"GET",legacy,media.jwt(role="anon"))==(200,media.jpeg(1)),"KNOWN LIMIT: pre-migration signed URL remains valid while bytes remain")
            dr.psql(port,f"update private.account_deletions set ready_at=now()-interval '1 second' where user_id={q(owner)}")
            claim=json.loads(dr.service(port,"select to_jsonb(c) from public.claim_account_deletions(1) c"))
            check(claim["user_id"]==owner,"Trusted worker claims correct deletion")
            args=q(owner)+","+q(claim["lease"])
            targets=json.loads(dr.service(port,f"select jsonb_agg(to_jsonb(t)) from public.account_deletion_objects({args}) t"))
            check({(t["bucket_id"],t["name"]) for t in targets}=={(P,progress),(F,food)},"Trusted worker sees exact private objects")
            check(dr.service(port,f"select public.account_deletion_ready({args})")=="f","Worker cannot finish before bytes removed")
            for b,path in [(P,progress),(F,food)]:
                check(delete_batch(src,b,path,src.token)[0]==200,"Trusted worker removes "+b)
                check(src.get(b,path)[0] in DENIED,"Trusted worker removed bytes "+b)
            check(media.request(src.port,"GET",legacy,media.jwt(role="anon"))[0] in DENIED,"Legacy signed URL denied after physical removal")
            check(dr.service(port,f"select public.account_deletion_ready({args})")=="t","Worker ready after exact byte cleanup")
            check(dr.service(port,f"select public.prepare_account_deletion({args})")=="t","Trusted worker preparation succeeds")
            check(call_json(ap,"DELETE",f"/admin/users/{owner}",src.token)[0] in (200,204),"Real Auth admin removes only synthetic owner")
            check(src.get(P,progress,token)[0] in DENIED,"Old JWT after Auth deletion denied")
            legacy_upload_status,_=media.request(src.port,"PUT",legacy_upload,media.jwt(role="anon"),media.jpeg(5))
            if legacy_upload_status in (200,201):
                req(src.get(P,legacy_upload_path)==(200,media.jpeg(5)),"legacy signed upload inconsistent")
                print("KNOWN LIMIT: pre-migration signed upload can recreate bytes after Auth deletion",flush=True)
                src.delete(P,legacy_upload_path)
                check(src.get(P,legacy_upload_path)[0] in DENIED,"Service removed legacy-upload probe bytes")
            else:
                check(legacy_upload_status in DENIED,"Legacy signed upload denied after Auth deletion")
            check(src.get(P,otherpath,other_token)==(200,media.jpeg(3)),"Other member remains available after cleanup")
            src.delete(P,otherpath)
            req(call_json(ap,"DELETE",f"/admin/users/{other}",src.token)[0] in (200,204),"synthetic other cleanup")
        dr.truth(port,"select count(*)=0 from auth.users")
        dr.truth(port,"select count(*)=0 from storage.objects")
        dr.psql(port,"create extension if not exists pgtap with schema extensions","supabase_admin")
        r=dr.run(["pg_prove","--host","127.0.0.1","--port",str(port),"--username","postgres","--dbname","postgres"]+[str(f) for f in sorted((dr.ROOT/"supabase/tests").glob("*.sql"))],dr.env(port),timeout=150)
        (dr.WORK/"privacy-pgtap.log").write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-5:]),flush=True)
        req(r.returncode==0,"pgTAP failed")
        print(f"Privacy HTTP/SQL checks: {checks}/{checks}; existing bearer URL limitation documented.",flush=True)
    finally:
        for data in list(dr.RUNNING): dr.stop(data)

if __name__=="__main__":
    main()
