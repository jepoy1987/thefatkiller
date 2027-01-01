#!/usr/bin/env python3
"""Populated, native PostgreSQL/Supabase DR rehearsal, disposable loopback only.

Requires a fresh, already initialized local platform/Auth/Storage cluster
without application migrations, controlled by the caller. Stops/restarts only
the exact verified PGDATA, makes owner-only cold archives and independent
restores on new loopback ports. Never run on imported or hosted data.
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import time

ROOT=Path(__file__).resolve().parents[2]
MIGRATIONS=sorted((ROOT/"supabase/migrations").glob("*.sql"))
BASE_CUTOFF="20261224160217"
SCHEMAS=("public","private","auth","storage","tfk_stripe_sandbox")
assert os.environ.get("TFK_DISPOSABLE_LOCAL")=="1" and os.environ.get("PGHOST")=="127.0.0.1"
assert os.environ.get("PGDATABASE")=="postgres" and os.environ.get("PGPASSWORD")
PORT=int(os.environ["PGPORT"])
assert 1024<PORT<65536
SOURCE=Path(os.environ["PGDATA"]).resolve()
WORK=Path(os.environ["TFK_DR_WORKDIR"]).resolve()
assert SOURCE.name.startswith("isolated-pgdata-") and SOURCE.is_dir() and not WORK.exists()
assert (SOURCE/".tfk-disposable-dr").read_text().strip()=="synthetic-only"
KEY=Path(os.environ["PGSODIUM_KEY_FILE"]).resolve()
assert KEY.is_file()
os.umask(0o077)
WORK.mkdir(mode=0o700)
RUNNING={}
TABLES=["public.profiles","public.user_roles","auth.users","public.user_subscriptions","public.foods",
        "public.food_logs","public.saved_meals","public.saved_meal_items","public.glp1_medication_profiles",
        "public.glp1_dose_logs","public.glp1_symptom_logs","public.coach_client_relationships",
        "public.coaching_privacy_settings","public.progress_photos","public.food_photo_analyses",
        "storage.objects","private.account_deletions"]

def user(i): return f"d9000000-0000-4000-8000-{i:012d}"
def obj(i): return f"d9100000-0000-4000-8000-{i:012d}"
def q(v): return "'"+str(v).replace("'","''")+"'"
def req(v,label):
    if not v: raise AssertionError(label)
def passed(label): print("PASS:",label,flush=True)
def run(cmd,env=None,inp=None,timeout=120):
    return subprocess.run(cmd,input=inp,text=True,capture_output=True,env=env,timeout=timeout)
def env(port,key=KEY):
    return {**os.environ,"PGHOST":"127.0.0.1","PGPORT":str(port),"PGDATABASE":"postgres","PGSODIUM_KEY_FILE":str(key)}
def psql(port,statement,role="postgres",atomic=False,expect=None):
    cmd=["psql","-X","-qAt","-h","127.0.0.1","-p",str(port),"-U",role,"-d","postgres","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
    if atomic: cmd+=["-1","-f","-"]
    r=run(cmd,env(port),statement)
    if expect:
        req(r.returncode!=0 and re.search("ERROR:  "+expect,r.stderr) is not None,"expected migration/authorization error "+expect)
        return ""
    if r.returncode: raise RuntimeError("SQL failed: "+(re.search(r"ERROR:  ([0-9A-Z]{5})",r.stderr) or ["","unknown"])[1]+" "+r.stderr[-400:])
    return r.stdout.strip()
def scalar(port,statement,role="postgres"):
    return psql(port,statement,role).splitlines()[-1]
def truth(port,statement): req(scalar(port,statement)=="t","assertion failed: "+statement[:100])
def service(port,s): return scalar(port,"begin; set local role service_role; "+s+"; commit;")
def call(port,name,args): return service(port,f"select public.tfk_sandbox_{name}({args})")
def table_columns(port,tables):
    vals=",".join(q(t) for t in tables)
    return json.loads(scalar(port,f"""select coalesce(jsonb_object_agg(tbl,cols),'{{}}'::jsonb) from (
      select table_schema||'.'||table_name tbl,jsonb_agg(column_name order by ordinal_position) cols
      from information_schema.columns where table_schema||'.'||table_name in ({vals})
      group by 1) s""","supabase_admin"))
def all_tables(port):
    vals=",".join(q(s) for s in SCHEMAS)
    return psql(port,f"select n.nspname||'.'||c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ({vals}) order by 1","supabase_admin").splitlines()
def digest_tables(port,cols,fixture_only=False):
    statements=[]
    for t,columns in sorted(cols.items()):
        table=".".join('"'+x.replace('"','""')+'"' for x in t.split("."))
        fields=",".join('"'+x.replace('"','""')+'"' for x in columns)
        where=" where owner_user_id is not null" if fixture_only and t=="public.foods" else ""
        statements.append(f"""select {q(t)}||'|'||count(*)||'|'||encode(sha256(convert_to(coalesce(
          string_agg(to_jsonb(x)::text,E'\\n' order by to_jsonb(x)::text collate "C"),''),'UTF8')),'hex')
          from (select {fields} from {table}{where}) x;""")
    return {line.split("|")[0]:line.split("|")[1:] for line in psql(port,"\n".join(statements),"supabase_admin").splitlines()}
def full_manifest(port):
    tables=all_tables(port)
    data=digest_tables(port,table_columns(port,tables))
    cmd=["pg_dump","-h","127.0.0.1","-p",str(port),"-U","supabase_admin","-d","postgres","--schema-only"]
    r=run(cmd,env(port))
    req(r.returncode==0,"schema dump failed")
    normalized="\n".join(l for l in r.stdout.splitlines() if not l.startswith(("\\restrict","\\unrestrict")))
    roles=psql(port,"select rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls from pg_roles order by rolname; select roleid,member,grantor,admin_option from pg_auth_members order by 1,2,3;","supabase_admin")
    return {"data":data,"schema":hashlib.sha256(normalized.encode()).hexdigest(),"roles":hashlib.sha256(roles.encode()).hexdigest()}
def equal(a,b,label):
    if a!=b:
        changed=[k for k in set(a.get("data",{}))|set(b.get("data",{})) if a.get("data",{}).get(k)!=b.get("data",{}).get(k)]
        raise AssertionError(label+" differing tables="+",".join(sorted(changed))+" schema="+str(a.get("schema")==b.get("schema"))+" roles="+str(a.get("roles")==b.get("roles")))
def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1",0));return s.getsockname()[1]
def start(data,port,key):
    req((data/".tfk-disposable-dr").read_text().strip()=="synthetic-only","missing local marker")
    r=run(["pg_ctl","-D",str(data),"-l",str(WORK/(data.name+".log")),"-o",f"-c listen_addresses=127.0.0.1 -c unix_socket_directories= -c port={port}","-w","start"],env(port,key))
    req(r.returncode==0,"local server start failed")
    RUNNING[data]=(port,key)
    req(scalar(port,"show data_directory","supabase_admin")==str(data),"wrong data directory")
def stop(data):
    port,key=RUNNING[data]
    r=run(["pg_ctl","-D",str(data),"-m","fast","-w","stop"],env(port,key))
    req(r.returncode==0,"local stop failed")
    RUNNING.pop(data)
def filehash(p):
    h=hashlib.sha256()
    with p.open("rb") as f:
        for block in iter(lambda:f.read(1024*1024),b""):h.update(block)
    return h.hexdigest()
def backup(data,port,key,name):
    # Quiesce the server first; verify no external tablespaces are omitted.
    req(not any((data/"pg_tblspc").iterdir()),"external tablespaces forbidden")
    manifest=full_manifest(port)
    stop(data)
    archive=WORK/(name+".tar")
    keycopy=WORK/(name+".key")
    r=run(["tar","-cf",str(archive),"-C",str(data),"."],timeout=180)
    req(r.returncode==0,"cold archive failed")
    shutil.copy2(key,keycopy)
    hashes=(filehash(archive),filehash(keycopy))
    (WORK/(name+".manifest.json")).write_text(json.dumps({"manifest":manifest,"sha256":hashes},sort_keys=True))
    print(f"BACKUP: {name}; {len(manifest['data'])} relation fingerprints, archive {archive.stat().st_size} bytes; SHA-256 verified on restore",flush=True)
    return manifest,archive,keycopy,hashes
def restore(bundle,name):
    started=time.monotonic()
    manifest,archive,keycopy,hashes=bundle
    req((filehash(archive),filehash(keycopy))==hashes,"backup hash mismatch")
    target=WORK/name
    target.mkdir(mode=0o700)
    r=run(["tar","-xf",str(archive),"-C",str(target)],timeout=180)
    req(r.returncode==0,"restore extraction failed")
    targetkey=WORK/(name+".key");shutil.copy2(keycopy,targetkey)
    port=free_port()
    start(target,port,targetkey)
    actual=full_manifest(port);equal(manifest,actual,"restored content/schema/roles differ")
    passed(name+" exact content, schema and role fingerprint restore; local elapsed %.2fs"%(time.monotonic()-started))
    return target,port,targetkey
def apply(port,m,expect=None,extra=""):
    psql(port,m.read_text()+"\n"+extra,atomic=True,expect=expect)
def lookup(name): return next(m for m in MIGRATIONS if name in m.name)

def populate(port):
    users=",".join(f"('{user(i)}','authenticated','authenticated','dr-{i}@example.test',now(),'{{}}','{{}}')" for i in range(1,13))
    psql(port,f"""insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values {users};
      update public.profiles set onboarding_completed=true,display_name='Synthetic DR fixture';
      update public.user_roles set role='coach' where user_id='{user(3)}';
      update public.user_roles set role='admin' where user_id='{user(4)}';
      insert into public.user_subscriptions(user_id,plan_id,status,provider,provider_customer_id,provider_subscription_id,current_period_start,current_period_end)
       select '{user(1)}',id,'active','stripe','cus_DRlegacy','sub_DRlegacy',now()-interval '1 day',now()+interval '30 days' from public.plans where code='premium';
      insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
       select '{user(2)}',id,'active','internal',now()+interval '30 days' from public.plans where code='premium';
      insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
       select '{user(3)}',id,'active','internal',now()+interval '30 days' from public.plans where code='coach';
      insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
       select '{user(1)}',id,'canceled','manual',now()-interval '20 days' from public.plans where code='premium';
      insert into public.foods(id,owner_user_id,name,source,serving_size,serving_unit,calories,protein_g,carbs_g,fat_g) values
       ('{obj(1)}','{user(1)}','Synthetic item A','manual',1,'serving',1,0,0,0),
       ('{obj(2)}','{user(2)}','Synthetic item B','manual',1,'serving',1,0,0,0);
      insert into public.food_logs(user_id,food_id,meal_type,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g,logged_at)
       select '{user(1)}','{obj(1)}','breakfast','Synthetic snapshot',1,1,'serving',1,0,0,0,now()-x*interval '1 hour' from generate_series(1,120)x;
      insert into public.saved_meals(id,user_id,name) values('{obj(3)}','{user(1)}','Synthetic saved meal');
      insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g)
       values('{obj(4)}','{obj(3)}','{obj(1)}','Synthetic snapshot',1,1,'serving',1,0,0,0);
      insert into public.glp1_medication_profiles(id,user_id,medication_name) values('{obj(5)}','{user(1)}','semaglutide'),('{obj(6)}','{user(1)}','tirzepatide');
      insert into public.glp1_dose_logs(id,user_id,medication_profile_id,event_type,taken_at) values('{obj(7)}','{user(1)}','{obj(5)}','missed',now());
      insert into public.glp1_symptom_logs(id,user_id,medication_profile_id,dose_log_id,logged_at) values('{obj(8)}','{user(1)}','{obj(5)}','{obj(7)}',now());
      insert into public.coach_client_relationships(id,coach_user_id,client_user_id,status,started_at) values('{obj(9)}','{user(3)}','{user(1)}','active',now());
      insert into public.coaching_privacy_settings(user_id,share_progress,share_nutrition,share_accountability,share_glp1_summary)
       values('{user(1)}',true,true,true,true) on conflict(user_id) do update set share_progress=true,share_nutrition=true,share_accountability=true,share_glp1_summary=true;
      insert into public.progress_photos(id,user_id,storage_path) values('{obj(10)}','{user(1)}','{user(1)}/dr-test.jpg');
      insert into storage.objects(bucket_id,name) values('progress-photos','{user(1)}/dr-test.jpg');
      insert into public.food_photo_analyses(id,user_id,status,expires_at,storage_path) values('{obj(11)}','{user(1)}','failed',now()+interval '1 hour','{user(1)}/{obj(11)}-1.jpg');
      insert into storage.objects(bucket_id,name) values('food-analysis','{user(1)}/{obj(11)}-1.jpg');
      insert into private.account_deletions(user_id) values('{user(10)}');
      """,atomic=True)

def auth_claim(port,who,expr):
    return scalar(port,f"begin; set local role authenticated; select set_config('request.jwt.claim.sub','{user(who)}',true); select {expr}; rollback;")
def checkout(port,i):
    psql(port,f"insert into tfk_stripe_sandbox.allowed_users(user_id,enabled,expires_at) values('{user(i)}',true,clock_timestamp()+interval '1 hour')")
    c=json.loads(call(port,"claim_checkout",q(user(i))))
    req(c["state"]=="claimed","sandbox checkout claim")
    args=",".join(q(c[k]) for k in ("bindingId","reservationId","fence"))
    req(call(port,"attach_customer",args+f",'cus_DR{i}'")=="t","customer attach")
    req(call(port,"attach_session",args+f",'cs_test_DR{i}'")=="t","session attach")
    req(call(port,"record_checkout",args+f",'cs_test_DR{i}','open',now()+interval '1 hour',null")=="t","checkout record")
    return c
def claim(port,i,event):
    return json.loads(call(port,"claim_event",f"'{event}',1798790400,'cus_DR{i}','sub_DR{i}'"))
def record(port,i,event,c,status="active"):
    args=",".join(q(c[k]) for k in ("bindingId","reservationId","fence"))
    return call(port,"record_subscription",args+f",'{event}',1798790400,'cus_DR{i}','cs_test_DR{i}','sub_DR{i}','{status}',now()-interval '1 day',now()+interval '30 days',null,false")
def rollback_probe(port):
    m=lookup("security_phase2a")
    # A real historical inconsistency, not a fabricated migration error.
    psql(port,f"""insert into public.saved_meal_items(id,saved_meal_id,food_id,food_name_snapshot,servings,serving_size_snapshot,serving_unit_snapshot,calories,protein_g,carbs_g,fat_g)
      values('{obj(99)}','{obj(3)}','{obj(2)}','Synthetic invalid cross-owner link',1,1,'serving',1,0,0,0)""")
    before=full_manifest(port);apply(port,m,expect="23514");equal(before,full_manifest(port),"failed preflight mutated data/schema")
    passed("Phase 2A detects populated legacy inconsistency; failed transaction changes nothing")
    psql(port,f"delete from public.saved_meal_items where id='{obj(99)}'")
def upgrade(port,inject=True):
    if inject:rollback_probe(port)
    c7=None
    for m in MIGRATIONS:
        if m.name<BASE_CUTOFF:continue
        if "sandbox_billing_retry_recovery" in m.name and inject:
            before=full_manifest(port)
            apply(port,m,expect="P0001",extra="do $$ begin raise exception 'Synthetic rollback injection after migration DDL'; end $$;")
            equal(before,full_manifest(port),"injected late failure mutated database")
            passed("Final retry migration rolls back all DDL/backfill after deliberately injected late failure")
        apply(port,m)
        print("APPLIED:",m.name,flush=True)
        if "service_stripe_sandbox_bridge" in m.name:
            for i in (6,7,8,9):checkout(port,i)
            c=claim(port,6,"evt_DRlegacyComplete");req(record(port,6,"evt_DRlegacyComplete",c)=="t","legacy receipt")
            c7=claim(port,7,"evt_DRlegacyInflight");req(c7["state"]=="claimed","legacy inflight")
        elif "phase3_administrator_access" in m.name:
            truth(port,f"select share_progress and share_nutrition and share_accountability and share_glp1_summary and confirmed_at is null from public.coaching_privacy_settings where user_id='{user(1)}'")
            req(auth_claim(port,3,f"public.get_coach_client_summary('{user(1)}')->'nutrition'='null'::jsonb")=="t","legacy consent leaked")
            truth(port,"select not exists(select 1 from private.admin_case_grants) and not (select internal_grants_enabled from private.admin_operations_config where singleton)")
            passed("Legacy sharing choices preserved but unconfirmed; no inherited administrator case/billing access")
            psql(port,f"insert into private.admin_case_grants(id,operator_id,target_id,approved_by,action,expires_at) values('{obj(12)}','{user(4)}','{user(1)}','{user(5)}','support_lookup',now()+interval '1 hour')")
        elif "administrator_mfa_security_audit" in m.name:
            psql(port,f"""insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values('{obj(13)}','{user(4)}','totp','verified',now(),now());
             insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at) values('{obj(14)}','{user(4)}','{obj(13)}','aal2',now(),now());
             insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values('{obj(15)}','{obj(14)}','totp',now(),now());
             insert into private.admin_mfa_approved_factors(factor_id,operator_id,approved_by) values('{obj(13)}','{user(4)}','{user(5)}')""")
        elif "sandbox_provider_event_reconciliation" in m.name:
            truth(port,"select count(*)=1 from tfk_stripe_sandbox.event_identities where event_id='evt_DRlegacyComplete'")
            req(claim(port,6,"evt_DRlegacyComplete")["state"]=="duplicate","legacy receipt dedupe")
            req(c7 is not None and record(port,7,"evt_DRlegacyInflight",c7)=="f","pre-pin lease must fail closed")
            psql(port,f"update tfk_stripe_sandbox.bindings set lease_until=now()-interval '1 second' where user_id='{user(7)}'")
            c=claim(port,7,"evt_DRlegacyInflight");req(c["state"]=="claimed" and record(port,7,"evt_DRlegacyInflight",c)=="t","pre-pin retry")
            c=claim(port,8,"evt_DRpendingBeforeRetry");req(c["state"]=="claimed","pending pinned event")
            c=claim(port,9,"evt_DRcompletedBeforeRetry");req(record(port,9,"evt_DRcompletedBeforeRetry",c)=="t","completed pinned event")
            passed("Existing receipt backfill and legacy in-flight fail-closed/retry verified")
        elif "sandbox_billing_retry_recovery" in m.name:
            truth(port,"select count(*)=1 from tfk_stripe_sandbox.recovery_jobs")
            truth(port,"""select j.state='running' and j.attempts=1 and j.attempt_fence=b.fence
               from tfk_stripe_sandbox.recovery_jobs j join tfk_stripe_sandbox.event_identities i using(event_id)
               join tfk_stripe_sandbox.bindings b on b.binding_id=i.binding_id where j.event_id='evt_DRpendingBeforeRetry'""")
            req(claim(port,9,"evt_DRcompletedBeforeRetry")["state"]=="duplicate","completed before queue remains duplicate")
            passed("Existing pending identity maps to original fenced running attempt; completed receipts not requeued")
    psql(port,(ROOT/"supabase/seed.sql").read_text(),atomic=True)
def check_security(port):
    truth(port,"select count(*)=12 from auth.users")
    truth(port,"select count(*)=4 from public.user_subscriptions")
    truth(port,"select count(*)=120 from public.food_logs")
    truth(port,"select count(*)=2 from storage.objects where name like 'd9000000-%'")
    truth(port,"select count(*)=1 from private.account_deletions")
    req(auth_claim(port,3,f"public.get_coach_client_summary('{user(1)}')->'nutrition'='null'::jsonb")=="t","restored legacy consent")
    req(auth_claim(port,4,f"(select count(*) from public.profiles where id='{user(1)}')=0")=="t","restored admin privacy")
    req(auth_claim(port,4,"not public.admin_mfa_ready()")=="t","no MFA claim denies")
    truth(port,"select not (select internal_grants_enabled from private.admin_operations_config where singleton)")
    req(claim(port,6,"evt_DRlegacyComplete")["state"]=="duplicate","restored receipt dedupe")
    truth(port,"select count(*)=3 from tfk_stripe_sandbox.event_receipts")
    truth(port,"select count(*)=1 from tfk_stripe_sandbox.recovery_jobs where state='running' and attempts=1")
    # Use the preserved exact MFA approval/session/case, but rollback the
    # scoped support lookup so preservation checks remain read-only.
    scoped=scalar(port,f"""begin; set local role authenticated;
      select set_config('request.jwt.claim.sub','{user(4)}',true);
      select set_config('request.jwt.claims',jsonb_build_object('sub','{user(4)}','aal','aal2',
       'session_id','{obj(14)}','amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
      select public.admin_mfa_ready() and public.admin_support_lookup('{user(1)}','{obj(12)}')->>'member_id'='{user(1)}';
      rollback;""")
    req(scoped=="t","preserved scoped MFA case not usable")
    truth(port,f"select uses=0 from private.admin_case_grants where id='{obj(12)}'")
    passed("Populated security: accounts/subscriptions/health fixtures, metadata, deletion, consent, scoped MFA case, receipts and running queue")
def clean_fixture(port):
    # Only exact synthetic fixture rows; no real account or storage bytes.
    # The official Storage guard denies direct DELETE. These exact dummy
    # metadata-only fixtures have no Storage object bytes. Scope the official
    # storage deletion session flag to this disposable owner transaction;
    # never modify the trigger or use this on actual storage objects.
    psql(port,f"delete from storage.objects where name='{user(1)}/dr-test.jpg'",expect="42501")
    passed("Restored Storage direct-delete guard rejects ordinary SQL")
    psql(port,f"""set local storage.allow_delete_query='true';
     delete from private.account_deletions where user_id='{user(10)}';
     delete from storage.objects where name in ('{user(1)}/dr-test.jpg','{user(1)}/{obj(11)}-1.jpg');
     delete from private.admin_case_audit where operator_id='{user(4)}';
     delete from auth.users where id in ({','.join(q(user(i)) for i in range(1,13))});""",atomic=True)
    truth(port,"select count(*)=0 from auth.users")
    truth(port,"select count(*)=0 from tfk_stripe_sandbox.event_identities")
    truth(port,"select count(*)=0 from tfk_stripe_sandbox.recovery_jobs")
    truth(port,"select count(*)=0 from storage.objects where name like 'd9000000-%'")
def resume_queue(port):
    psql(port,f"update tfk_stripe_sandbox.bindings set lease_until=clock_timestamp()-interval '1 second' where user_id='{user(8)}'")
    c=json.loads(call(port,"claim_due_event",""))
    req(c["state"]=="claimed" and c["eventId"]=="evt_DRpendingBeforeRetry","restored queue not reclaimable")
    req(record(port,8,"evt_DRpendingBeforeRetry",c)=="t","restored worker record failed")
    truth(port,"select state='completed' and attempts=2 from tfk_stripe_sandbox.recovery_jobs where event_id='evt_DRpendingBeforeRetry'")
    req(claim(port,8,"evt_DRpendingBeforeRetry")["state"]=="duplicate","recovered event not deduped")
    passed("Restored in-flight queue recovers with fresh lease, commits once, duplicate stays idempotent")
def regression(port,key):
    e=env(port,key)
    psql(port,"create extension if not exists pgtap with schema extensions","supabase_admin")
    scope=[t for t in all_tables(port) if t.startswith(("public.","private.","tfk_stripe_sandbox.")) or t in ("auth.users","storage.objects")]
    columns=table_columns(port,scope)
    before={t:v[0] for t,v in digest_tables(port,columns).items()}
    r=run(["pg_prove","--host","127.0.0.1","--port",str(port),"--username","postgres","--dbname","postgres"]+[str(f) for f in sorted((ROOT/"supabase/tests").glob("*.sql"))],e,timeout=120)
    (WORK/"restored-pgtap.log").write_text(r.stdout+r.stderr)
    print("\n".join(r.stdout.splitlines()[-4:]),flush=True)
    req(r.returncode==0,"restored pgTAP failed")
    # Same messaging assertions, only the local native TCP transport replaces
    # the original Docker exec command. Never use a linked CLI project.
    m=(ROOT/"supabase/tests/messaging_concurrency.py").read_text()
    docker='PSQL = ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]'
    native='PSQL = ["psql", "-h", "127.0.0.1", "-p", os.environ["PGPORT"], "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]'
    req(m.count(docker)==1,"unexpected messaging transport")
    mp=WORK/"messaging-local.py";mp.write_text(m.replace(docker,native))
    r=run([sys.executable,str(mp)],e,timeout=90)
    print(r.stdout.strip(),flush=True);req(r.returncode==0,"restored messaging failed")
    # Genuine Auth/TOTP on the recovered instance. The caller supplies the
    # previously integrity-verified local Auth binary and ephemeral JWT key.
    authbin=Path(os.environ["TFK_LOCAL_AUTH_BIN"]).resolve()
    req(authbin.is_file() and os.environ.get("JWT_SECRET"),"local Auth runtime required")
    authport=free_port()
    authdb=f"postgresql://supabase_auth_admin:{os.environ['PGPASSWORD']}@127.0.0.1:{port}/postgres"
    ae={**e,"AUTH_PORT":str(authport),"GOTRUE_DB_DATABASE_URL":authdb,"DATABASE_URL":authdb,
        "GOTRUE_DB_DRIVER":"postgres","GOTRUE_SITE_URL":"http://127.0.0.1:3000","API_EXTERNAL_URL":f"http://127.0.0.1:{authport}",
        "GOTRUE_JWT_SECRET":os.environ["JWT_SECRET"],"GOTRUE_JWT_ADMIN_ROLES":"service_role",
        "GOTRUE_JWT_AUD":"authenticated","GOTRUE_JWT_DEFAULT_GROUP_NAME":"authenticated","GOTRUE_JWT_EXP":"3600",
        "GOTRUE_API_HOST":"127.0.0.1","GOTRUE_API_PORT":str(authport),"GOTRUE_EXTERNAL_EMAIL_ENABLED":"true",
        "GOTRUE_MAILER_AUTOCONFIRM":"true","GOTRUE_MFA_TOTP_ENROLL_ENABLED":"true","GOTRUE_MFA_TOTP_VERIFY_ENABLED":"true"}
    with (WORK/"restored-auth-server.log").open("w") as log:
        auth=subprocess.Popen([str(authbin)],env=ae,stdout=log,stderr=subprocess.STDOUT)
        try:
            r=run([sys.executable,str(ROOT/"supabase/verification/admin_mfa_local.py")],ae,timeout=90)
            (WORK/"restored-auth-test.log").write_text(r.stdout+r.stderr)
            print(r.stdout.strip(),flush=True);req(r.returncode==0,"restored genuine Auth failed")
        finally:
            auth.terminate()
            try: auth.wait(timeout=15)
            except subprocess.TimeoutExpired:
                auth.kill();auth.wait(timeout=5)
    for script in ("admin_case_billing_concurrency.py","admin_post_lock_revalidation.py","sandbox_provider_event_reconciliation.py","sandbox_retry_recovery.py","sandbox_signed_event_local.mjs","sandbox_retry_worker_local.mjs"):
        cmd=["node" if script.endswith(".mjs") else sys.executable,str(ROOT/"supabase/verification"/script)]
        r=run(cmd,e,timeout=150)
        (WORK/(script+".log")).write_text(r.stdout+r.stderr)
        print("\n".join(r.stdout.splitlines()[-2:]),flush=True)
        req(r.returncode==0,"restored regression failed: "+script)
    truth(port,"select count(*)=0 from auth.users")
    truth(port,"select count(*)=0 from tfk_stripe_sandbox.event_identities")
    r=run([sys.executable,str(ROOT/"supabase/verification/admin_security_audit_log_check.py"),str(WORK/"recovery-clone.log")],e,timeout=60)
    print(r.stdout.strip(),flush=True);req(r.returncode==0,"restored denial-log check failed")
    after={t:v[0] for t,v in digest_tables(port,columns).items()}
    req(before==after,"restored regression relation counts changed")
    passed(f"Restored regression fixtures cleaned; {len(before)} application/Auth/Storage counts unchanged")
def main():
    RUNNING[SOURCE]=(PORT,KEY)
    req(scalar(PORT,"show data_directory","supabase_admin")==str(SOURCE),"not the marked local cluster")
    truth(PORT,"select count(*)=0 from auth.users")
    truth(PORT,"select to_regclass('public.profiles') is null")
    try:
        for m in MIGRATIONS:
            if m.name<BASE_CUTOFF:apply(PORT,m)
        populate(PORT)
        cols=table_columns(PORT,TABLES);req(len(cols)==len(TABLES),"fixture table list")
        original=digest_tables(PORT,cols,True)
        print("Populated pre-security database: 12 synthetic accounts, 4 subscriptions, 120 food logs; "+str(len(cols))+" projected fixture tables",flush=True)
        pre=backup(SOURCE,PORT,KEY,"pre-upgrade")
        start(SOURCE,PORT,KEY)
        upgrade(PORT)
        req(digest_tables(PORT,cols,True)==original,"legacy data changed")
        passed("All 17 original fixture table projections preserved through ordered security upgrade")
        check_security(PORT)
        post=backup(SOURCE,PORT,KEY,"post-upgrade")
        rollback_data,rollback_port,rollback_key=restore(pre,"rollback-clone")
        truth(rollback_port,"select to_regclass('private.admin_case_grants') is null and to_regclass('tfk_stripe_sandbox.recovery_jobs') is null")
        req(digest_tables(rollback_port,cols,True)==original,"rollback legacy contents")
        passed("Pre-upgrade rollback restores old schema and data")
        upgrade(rollback_port,inject=False)
        req(digest_tables(rollback_port,cols,True)==original,"retry upgrade data preservation")
        check_security(rollback_port)
        passed("Reapply complete upgrade to independent rollback clone")
        stop(rollback_data)
        restored,restored_port,restored_key=restore(post,"recovery-clone")
        check_security(restored_port)
        resume_queue(restored_port)
        clean_fixture(restored_port)
        regression(restored_port,restored_key)
        stop(restored)
        passed("Post-upgrade recovery clone security regressions complete")
    finally:
        failures=[]
        for data in list(RUNNING):
            try: stop(data)
            except Exception: failures.append(data.name)
        req(not failures,"local database shutdown failed: "+",".join(failures))
        print("All rehearsal databases stopped; local-only archives retained outside repository",flush=True)

if __name__=="__main__":
    main()
