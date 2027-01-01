#!/usr/bin/env python3
"""Local-only legacy capability and orphan recovery rehearsal.

Single-tenant native Storage restarts with freshly generated local signing keys.
Never use on real data or with a hosted endpoint. No migration/worker changes.
"""
import base64
import contextlib
import json
import os
import re
import secrets
import time
from urllib.parse import parse_qs, urlsplit

import storage_media_rehearsal as media
import storage_privacy_local as privacy
import security_migration_rehearsal as dr

P,F=media.P,media.F
port=dr.PORT
q,req,check=dr.q,dr.req,privacy.check
DENIED=privacy.DENIED
call_json=privacy.call_json
UUID=r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
CANONICAL={P:re.compile(rf"({UUID})/{UUID}\.(?:jpg|jpeg|png|webp)"),F:re.compile(rf"({UUID})/{UUID}-[1-3]\.jpg")}

def ephemeral_key():
    return {"kty":"oct","alg":"HS512","kid":"local-media-"+secrets.token_hex(12),
            "k":base64.urlsafe_b64encode(secrets.token_bytes(64)).rstrip(b"=").decode()}

@contextlib.contextmanager
def local_config(secret,key):
    # The clean-environment wrapper generated the original Auth secret.
    # All replacement material is ephemeral and private to this process.
    old={k:os.environ.get(k) for k in ("JWT_SECRET","JWT_JWKS")}
    os.environ["JWT_SECRET"]=secret
    if key is None:
        os.environ.pop("JWT_JWKS",None)
    else:
        os.environ["JWT_JWKS"]=json.dumps({"keys":[],"urlSigningKey":key})
    try: yield
    finally:
        for k,v in old.items():
            if v is None: os.environ.pop(k,None)
            else: os.environ[k]=v

@contextlib.contextmanager
def storage(label,listener):
    src=media.Storage(port,media.BACKEND,label)
    src.port=listener
    with src: yield src

def signed_download(src,bucket,path,token):
    status,body=privacy.sign(src,bucket,path,token)
    req(status==200,"signed download issuance failed")
    return privacy.signed_path(body)

def signed_upload(src,uid,token,n):
    path=f"{uid}/{dr.obj(n)}.jpg"
    req(privacy.user_sql(uid,f"select public.reserve_progress_upload({q(path)})")=="t","legacy reservation failed")
    status,body=call_json(src.port,"POST",f"/object/upload/sign/{P}/{path}",token,{})
    req(status==200,"signed upload issuance failed")
    route=body.get("url") or body.get("signedURL") or body.get("signedUrl")
    req(isinstance(route,str) and route.startswith("/object/upload/sign/"),"unexpected upload origin")
    return path,route

def trusted_food_upload(src,uid,n):
    # Food uploads are trusted-service only, unlike historical member progress uploads.
    path=f"{uid}/{dr.obj(n)}-1.jpg"
    status,body=call_json(src.port,"POST",f"/object/upload/sign/{F}/{path}",media.jwt(uid,role="service_role"),{})
    req(status==200,"trusted food signed upload issuance failed")
    route=body.get("url") or body.get("signedURL") or body.get("signedUrl")
    req(isinstance(route,str) and route.startswith("/object/upload/sign/"),"unexpected food upload origin")
    return path,route

def header(route):
    token=parse_qs(urlsplit(route).query)["token"][0]
    def decode(part):
        return json.loads(base64.urlsafe_b64decode(part+"="*(-len(part)%4)))
    h,p=map(decode,token.split(".")[:2])
    req(p["exp"]>time.time()+5,"capability unexpectedly expired")
    return h

def get_link(src,route):
    return media.request(src.port,"GET",route,media.jwt(role="anon"))

def put_link(src,route,n):
    return media.request(src.port,"PUT",route,media.jwt(role="anon"),media.jpeg(n))

def denied_link(response,label):
    status,body=response
    # A conflict/missing object can hide a still-valid signature. Require the
    # actual verifier's denial rather than an arbitrary non-success response.
    req(status in DENIED,"signature not denied: "+label)
    try: result=json.loads(body)
    except (ValueError,TypeError): result={}
    fields=" ".join(str(result.get(k,"")) for k in ("code","error","message")).lower()
    check("jwt" in fields or "signature" in fields,label+" (signature denial)")

def remove_account(src,ap,uid,token):
    req(privacy.user_sql(uid,"select public.request_account_deletion('DELETE MY ACCOUNT')")=="t","queue deletion")
    dr.psql(port,f"update private.account_deletions set ready_at=now()-interval '1 second' where user_id={q(uid)}")
    claim=json.loads(dr.service(port,"select to_jsonb(c) from public.claim_account_deletions(1) c"))
    req(claim["user_id"]==uid,"wrong worker claim")
    args=q(uid)+","+q(claim["lease"])
    targets=json.loads(dr.service(port,f"select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.account_deletion_objects({args}) t"))
    for t in targets:
        req(t["bucket_id"] in (P,F) and t["name"].startswith(uid+"/"),"unsafe deletion target")
        req(privacy.delete_batch(src,t["bucket_id"],t["name"],src.token)[0]==200,"worker delete failed")
    check(dr.service(port,f"select public.account_deletion_ready({args})")=="t","Worker confirms all target media absent")
    req(dr.service(port,f"select public.prepare_account_deletion({args})")=="t","worker prepare")
    req(call_json(ap,"DELETE",f"/admin/users/{uid}",src.token)[0] in (200,204),"Auth admin delete failed")
    check(dr.scalar(port,f"select count(*) from auth.users where id={q(uid)}")=="0","Synthetic account removed by real Auth")

def rows():
    # Read-only inventory including exact storage identity, owner match,
    # app references and reservation. Never scan or mutate filesystem paths.
    return json.loads(dr.scalar(port,"""
      select coalesce(jsonb_agg(to_jsonb(x) order by bucket_id,name),'[]') from (
        select o.bucket_id,o.name,o.id::text,o.version::text,o.updated_at::text,
          o.owner_id::text, exists(select 1 from auth.users u where u.id::text=split_part(o.name,'/',1)) as live_owner,
          exists(select 1 from private.account_deletions d where d.user_id::text=split_part(o.name,'/',1)) as queued,
          exists(select 1 from public.progress_photos p where o.bucket_id='progress-photos' and p.storage_path=o.name)
          or exists(select 1 from public.food_photo_analyses f where o.bucket_id='food-analysis' and f.storage_path=o.name) as referenced,
          exists(select 1 from private.storage_reservations r where r.bucket_id=o.bucket_id and r.path=o.name and r.expires_at>clock_timestamp()) as reserved
        from storage.objects o where o.bucket_id in ('progress-photos','food-analysis')
      ) x
    """))

def classify(row):
    match=CANONICAL[row["bucket_id"]].fullmatch(row["name"])
    if not match or (row["owner_id"] and row["owner_id"]!=match[1]): return "review"
    if row["queued"]: return "worker"
    if row["referenced"] or row["reserved"] or row["live_owner"]: return "retain"
    return "missing-owner"

def identity(row): return row["bucket_id"],row["name"]

def fingerprint(row): return row["id"],row["version"],row["updated_at"],row["owner_id"]

def inventory(): return {identity(r):r for r in rows()}

def main():
    dr.RUNNING[dr.SOURCE]=(port,dr.KEY)
    req(dr.scalar(port,"show data_directory","supabase_admin")==str(dr.SOURCE),"wrong local database")
    old_secret=os.environ["JWT_SECRET"]
    new_secret=secrets.token_hex(32)
    key1,key2=ephemeral_key(),ephemeral_key()
    listener=dr.free_port()
    try:
        migrations=dr.MIGRATIONS
        req(migrations[-1].name.endswith("_storage_privacy_post_deletion.sql"),"unexpected migration tip")
        for m in migrations[:-1]: dr.apply(port,m)
        with privacy.auth_service() as ap:
            with local_config(old_secret,None),storage("fallback",listener) as src:
                dead,dead_token,_=privacy.signup(ap)
                live,live_token,live_refresh=privacy.signup(ap)
                queued,queued_token,_=privacy.signup(ap)
                deadp=media.progress(port,201,dead);deadf=media.food(port,202,dead)
                livep=media.progress(port,203,live);livef=media.food(port,204,live)
                queuedp=media.progress(port,205,queued)
                for b,p,n in [(P,deadp,1),(F,deadf,2),(P,livep,3),(F,livef,4),(P,queuedp,5)]: src.put(b,p,media.jpeg(n))
                legacy_downloads={P:signed_download(src,P,livep,live_token),F:signed_download(src,F,livef,live_token)}
                legacy_dead_read=signed_download(src,P,deadp,dead_token)
                fallback_up=[signed_upload(src,dead,dead_token,n) for n in (206,207,208)]
                fallback_food=[trusted_food_upload(src,dead,n) for n in (215,216)]
                check(all("kid" not in header(r) for r in list(legacy_downloads.values())+[x[1] for x in fallback_up+fallback_food]),"Legacy links are genuine unkeyed fallback signatures")
                check(get_link(src,legacy_dead_read)==(200,media.jpeg(1)),"Legacy read works before deletion")
            with local_config(old_secret,key1),storage("dedicated-k1",listener) as src:
                for b,r in legacy_downloads.items(): check(get_link(src,r)[0]==200,"Fallback download survives dedicated key introduction "+b)
                k1_downloads={P:signed_download(src,P,livep,live_token),F:signed_download(src,F,livef,live_token)}
                k1_upload=[signed_upload(src,dead,dead_token,n) for n in (209,210)]
                k1_food=trusted_food_upload(src,dead,217)
                check(all(header(r).get("kid")==key1["kid"] for r in list(k1_downloads.values())+[x[1] for x in k1_upload+[k1_food]]),"Dedicated K1 issued genuine keyed capabilities")
                check(get_link(src,k1_downloads[P])==(200,media.jpeg(3)),"K1 keyed download works")
                dr.apply(port,migrations[-1])
                check(privacy.sign(src,P,livep,live_token)[0] in DENIED,"Privacy migration blocks new member signing")
                check(privacy.user_sql(dead,"select public.request_account_deletion('DELETE MY ACCOUNT')")=="t","Deletion requested")
                check(src.get(P,deadp,dead_token)[0] in DENIED,"Old JWT read denied before worker")
                check(get_link(src,legacy_dead_read)==(200,media.jpeg(1)),"Historical bearer download remains until removal")
                remove_account(src,ap,dead,dead_token)
                check(get_link(src,legacy_dead_read)[0] in DENIED,"Deleted original bytes no longer readable")
                for path,route,n in [(*fallback_up[0],6),(*k1_upload[0],7)]:
                    check(put_link(src,route,n)[0] in (200,201),"Historical signed upload recreated synthetic orphan")
                    check(src.get(P,path)==(200,media.jpeg(n)),"Orphan actual bytes present")
            with local_config(old_secret,key2),storage("dedicated-k2",listener) as src:
                for r in list(k1_downloads.values())+[k1_upload[1][1],k1_food[1]]: header(r)
                for b,r in k1_downloads.items(): denied_link(get_link(src,r),"K1 signed download revoked "+b)
                denied_link(put_link(src,k1_upload[1][1],8),"K1 unused signed upload revoked")
                check(src.get(P,k1_upload[1][0])[0] in DENIED,"Revoked K1 upload created no object")
                denied_link(put_link(src,k1_food[1],18),"K1 trusted food upload revoked")
                check(src.get(F,k1_food[0])[0] in DENIED,"Revoked K1 food upload created no object")
                for b,r in legacy_downloads.items(): check(get_link(src,r)[0]==200,"KNOWN LIMIT: unkeyed fallback download survives dedicated rotation "+b)
                check(put_link(src,fallback_up[1][1],9)[0] in (200,201),"KNOWN LIMIT: unkeyed legacy upload still usable after K2 rotation")
                check(src.get(P,fallback_up[1][0])==(200,media.jpeg(9)),"Post-rotation orphan actual bytes present")
                check(put_link(src,fallback_food[0][1],19)[0] in (200,201),"KNOWN LIMIT: old trusted food upload also survives dedicated rotation")
                check(src.get(F,fallback_food[0][0])==(200,media.jpeg(19)),"Food orphan actual bytes present")
                # Trusted signed control verifies rotation does not merely disable the endpoint.
                new_links={P:signed_download(src,P,livep,src.token),F:signed_download(src,F,livef,src.token)}
                check(all(header(r).get("kid")==key2["kid"] and get_link(src,r)[0]==200 for r in new_links.values()),"Fresh K2 trusted download controls work")
                check(src.get(P,livep,live_token)==(200,media.jpeg(3)),"Dedicated rotation preserves existing genuine Auth JWT")
                control_path=f"{live}/{dr.obj(214)}.jpg"
                status,body=call_json(src.port,"POST",f"/object/upload/sign/{P}/{control_path}",src.token,{})
                req(status==200,"K2 trusted upload issuance failed")
                control_upload=body.get("url") or body.get("signedURL") or body.get("signedUrl")
                req(isinstance(control_upload,str) and control_upload.startswith("/object/upload/sign/"),"unexpected upload origin")
                check(header(control_upload).get("kid")==key2["kid"],"Fresh K2 trusted upload control issued")
            # Stop all original Auth and Storage processes before changing fallback.
        with local_config(new_secret,key2),privacy.auth_service() as ap,storage("fallback-replaced",listener) as src:
            for r in list(legacy_downloads.values())+[fallback_up[2][1],fallback_food[1][1]]: header(r)
            for b,r in legacy_downloads.items(): denied_link(get_link(src,r),"Unkeyed fallback download revoked after local fallback replacement "+b)
            denied_link(put_link(src,fallback_up[2][1],10),"Unused unkeyed upload rejected after fallback replacement")
            check(src.get(P,fallback_up[2][0])[0] in DENIED,"Revoked fallback upload created no object")
            denied_link(put_link(src,fallback_food[1][1],20),"Unused unkeyed trusted food upload revoked")
            check(src.get(F,fallback_food[1][0])[0] in DENIED,"Revoked fallback food upload created no object")
            check(all(get_link(src,r)[0]==200 for r in new_links.values()),"K2 capabilities survive fallback replacement")
            check(put_link(src,control_upload,16)[0] in (200,201),"New K2 trusted upload capability works after fallback replacement")
            check(src.get(P,control_path)==(200,media.jpeg(16)),"K2 upload control verified real bytes")
            src.delete(P,control_path)
            check(src.get(P,livep,live_token)[0] in DENIED,"Old Auth JWT rejected following local fallback replacement")
            status,body=call_json(ap,"POST","/token?grant_type=refresh_token",body={"refresh_token":live_refresh})
            check(status==200 and bool(body.get("access_token")),"Active member obtains fresh real Auth JWT")
            fresh=body["access_token"]
            check(src.get(P,livep,fresh)==(200,media.jpeg(3)) and src.get(F,livef,fresh)==(200,media.jpeg(4)),"Legitimate authenticated media survives rotation")
            check(privacy.sign(src,P,livep,fresh)[0] in DENIED,"New member signing still blocked")
            # Preserve live owner even if no reference, reservation in progress,
            # pending-deletion worker-owned objects and noncanonical paths.
            orphan_live=f"{live}/{dr.obj(211)}.jpg"
            reserved=f"{live}/{dr.obj(212)}.jpg"
            req(privacy.user_sql(live,f"select public.reserve_progress_upload({q(reserved)})")=="t","active reservation")
            weird=f"{dead}/manual-review.jpg"
            mismatch=f"{dead}/{dr.obj(213)}.jpg"
            status,_=media.request(src.port,"POST",f"/object/{P}/{mismatch}",media.jwt(live,role="service_role"),media.jpeg(17))
            req(status in (200,201),"mismatched-owner control upload failed")
            for p,n in [(orphan_live,11),(reserved,12),(weird,13)]: src.put(P,p,media.jpeg(n))
            req(privacy.user_sql(queued,"select public.request_account_deletion('DELETE MY ACCOUNT')")=="t","queued control")
            initial=inventory()
            expected={(P,fallback_up[0][0]),(P,k1_upload[0][0]),(P,fallback_up[1][0]),(F,fallback_food[0][0])}
            check({k for k,r in initial.items() if classify(r)=="missing-owner"}==expected,"Dry-run finds exactly four real deleted-owner orphans")
            check(all(classify(initial[(P,p)])=="retain" for p in (livep,orphan_live,reserved)) and classify(initial[(F,livef)])=="retain","Live owner and reference/reservation controls retained")
            check(classify(initial[(P,queuedp)])=="worker" and classify(initial[(P,weird)])=="review","Queued and noncanonical controls held")
            check(initial[(P,mismatch)]["owner_id"]==live and classify(initial[(P,mismatch)])=="review","Conflicting Storage owner metadata held for review")
            check(inventory()==initial,"Dry run has not changed object inventory")
            check(set(media.identity(x) for x in media.ActualSource(src).candidates(2))=={(P,livep),(F,livef)},"Only eligible referenced live media included in backup inventory")
            # Change one object through real API after dry run. Fresh inventory
            # detects different version/updated_at; do not execute stale plan.
            stale=(P,fallback_up[0][0])
            src.put(*stale,media.jpeg(14),upsert=True)
            fresh_inventory=inventory()
            check(fingerprint(initial[stale])!=fingerprint(fresh_inventory[stale]),"Changed object invalidates dry-run receipt")
            for item in sorted(expected-{stale}):
                current=inventory().get(item)
                req(current and classify(current)=="missing-owner" and fingerprint(current)==fingerprint(initial[item]),"candidate no longer safe")
                src.delete(*item)
                check(src.get(*item)[0] in DENIED and item not in inventory(),"Trusted API removed exact unchanged orphan")
            check(src.get(*stale)==(200,media.jpeg(14)),"Changed orphan intentionally not removed under stale receipt")
            # Explicit fresh local-only approval by known synthetic fixture list;
            # require two identical observations in this quiesced rehearsal.
            retry=inventory()[stale]
            req(classify(retry)=="missing-owner" and fingerprint(retry)==fingerprint(inventory()[stale]),"fresh candidate changed")
            src.delete(*stale)
            check(src.get(*stale)[0] in DENIED and stale not in inventory(),"Freshly reviewed synthetic orphan removed")
            check(not any(classify(r)=="missing-owner" for r in inventory().values()),"Second dry-run finds no eligible deleted-owner orphans")
            for b,p,n in [(P,livep,3),(F,livef,4),(P,queuedp,5),(P,orphan_live,11),(P,reserved,12),(P,weird,13),(P,mismatch,17)]:
                check(src.get(b,p)==(200,media.jpeg(n)),"Protected/held fixture bytes unchanged")
            check(all(fingerprint(inventory()[key])==fingerprint(initial[key]) for key in set(initial)-expected),"All protected/held metadata fingerprints unchanged")
            denied_link(put_link(src,fallback_up[0][1],15),"Revoked historical link cannot re-create cleaned orphan")
            denied_link(put_link(src,fallback_food[0][1],21),"Revoked historical food link cannot re-create cleaned orphan")
            check(not any(k in inventory() for k in expected),"No cleaned object resurrected")
            # Clean exact synthetic controls only after verification.
            for b,p in [(P,livep),(F,livef),(P,queuedp),(P,orphan_live),(P,reserved),(P,weird),(P,mismatch)]:
                src.delete(b,p)
            for uid in (live,queued): req(call_json(ap,"DELETE",f"/admin/users/{uid}",src.token)[0] in (200,204),"fixture cleanup")
        dr.truth(port,"select count(*)=0 from auth.users")
        dr.truth(port,"select count(*)=0 from storage.objects")
        dr.psql(port,"create extension if not exists pgtap with schema extensions","supabase_admin")
        r=dr.run(["pg_prove","--host","127.0.0.1","--port",str(port),"--username","postgres","--dbname","postgres"]+[str(f) for f in sorted((dr.ROOT/"supabase/tests").glob("*.sql"))],dr.env(port),timeout=150)
        (dr.WORK/"legacy-revocation-pgtap.log").write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-5:]),flush=True)
        req(r.returncode==0,"pgTAP failed")
        print(f"Legacy capability/orphan checks: {privacy.checks}/{privacy.checks}; native-only; hosted key control plane unverified.",flush=True)
    finally:
        for data in list(dr.RUNNING): dr.stop(data)

if __name__=="__main__":
    main()
