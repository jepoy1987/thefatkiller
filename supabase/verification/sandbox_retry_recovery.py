#!/usr/bin/env python3
"""Strict local-only retry/recovery regression using synthetic provider failures."""
import json
from sandbox_provider_event_reconciliation import Customer, USERS, SCHEMA, token, count, service, call
from admin_case_billing_concurrency import sql, istrue, safety, race, provider

TABLES=("allowed_users","bindings","event_receipts","event_identities","recovery_jobs","recovery_replay_audit")


def job(e):
    return json.loads(sql(f"select to_jsonb(j) from {SCHEMA}recovery_jobs j where event_id='{e}'"))


def due():
    return json.loads(service(call("claim_due_event","")))


def due_now(e):
    # Advance only synthetic fixture retry time, never production clock.
    sql(f"update {SCHEMA}recovery_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where event_id='{e}'")


def health():
    h=json.loads(service(call("recovery_health","")))
    safety(set(h)=={"pending","retry","running","dead","completed","due","blocked"},"count-only health fields")
    safety(all(type(v)==int and v>=0 for v in h.values()),"bounded numeric health")
    return h


def fail_query(a,c,e,reason="provider_unavailable"):
    return call("fail_event",f"{a.args(c)},'{e}','{reason}'")


def fail(a,c,e,reason="provider_unavailable"):
    return service(fail_query(a,c,e,reason))


def replay_query(a,e,reason="provider_recovered"):
    return f"select {SCHEMA}owner_replay_dead_event('{e}','{a.binding}','{reason}')"


def exhaust(a,e):
    c=a.claim(e)
    for n,delay in enumerate((60,300,900,3600,3600),1):
        safety(c["state"]=="claimed" and job(e)["attempts"]==n,"one attempt per claim")
        safety(fail(a,c,e)=="t","current failure accepts")
        j=job(e)
        safety(j["state"]==("dead" if n==5 else "retry"),"bounded state")
        safety(a.receipt(e)==0 and a.snapshot()=="none","failure never commits snapshot")
        safety(fail(a,c,e)=="f","duplicate failure cannot increment/release")
        if n<5:
            safety(istrue(f"select extract(epoch from next_attempt_at-clock_timestamp()) between {delay-5} and {delay} from {SCHEMA}recovery_jobs where event_id='{e}'"),"bounded delay")
            safety(a.claim(e)["state"]=="busy" and due()["state"]=="idle","cooldown applies to provider and worker")
            safety(job(e)["attempts"]==n,"busy does not consume budget")
            due_now(e)
            c=due()
            safety(c["eventId"]==e and c["eventSubscriptionId"]==a.sub,"due claim exact identity")
    safety(health()["dead"]==1 and due()["state"]=="idle","count-only dead alert")
    safety(a.claim(e)["state"]=="denied" and job(e)["attempts"]==5,"automatic attempt cap")


def backoff_cap():
    a=Customer()
    e=token("evt_")
    exhaust(a,e)
    safety(sql(replay_query(a,e,"arbitrary raw error"))=="f","invalid replay reason refused")
    safety(sql(replay_query(a,e))=="t","owner targeted replay")
    safety(count("recovery_replay_audit",f"event_id='{e}' and binding_id='{a.binding}'")==1,"atomic replay audit")
    safety(sql(replay_query(a,e))=="f","second replay rejected")
    c=due()
    safety(c["state"]=="claimed" and job(e)["attempts"]==6,"one extra owner attempt")
    safety(fail(a,c,e,"canonical_mismatch")=="t" and job(e)["state"]=="dead","failed replay dead letters")
    safety(sql(replay_query(a,e))=="f" and a.claim(e)["state"]=="denied","absolute cap six")
    safety(a.receipt(e)==0,"no false ack")


def crash_cap():
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    for n in range(1,6):
        safety(job(e)["attempts"]==n,"crash counted")
        a.expire()
        old=c
        c=due()
        safety(fail(a,old,e)=="f" and a.record(old,e)=="f","expired fence cannot mutate")
        if n<5:
            safety(c["state"]=="claimed" and c["fence"]!=old["fence"],"fresh crash recovery fence")
        else:
            safety(c["state"]=="idle" and job(e)["state"]=="dead","expired final attempt dead")
    safety(health()["dead"]==1 and a.receipt(e)==0,"crash dead-letter visible")


def recover_success():
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    safety(fail(a,c,e,"sensitive payload")=="f" and job(e)["state"]=="running","unrecognized diagnostic denied")
    safety(fail(a,{**c,"fence":"00000000-0000-4000-8000-000000000000"},e)=="f","wrong fence")
    safety(fail(a,c,e)=="t","temporary failed")
    due_now(e)
    d=due()
    safety(d["fence"]!=c["fence"] and a.record(d,e)=="t","canonical retry succeeds")
    safety(job(e)["state"]=="completed" and a.receipt(e)==1,"job+receipt atomic")
    safety(a.claim(e)["state"]=="duplicate" and due()["state"]=="idle","no duplicate work")
    safety(fail(a,d,e)=="f","late failure cannot overwrite success")


def worker_race():
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    safety(fail(a,c,e)=="t","schedule retry")
    due_now(e)
    out=race(provider(),call("claim_due_event",""),provider(),call("claim_due_event",""))
    safety(out.code=="00000" and json.loads(out.result)["state"]=="idle","second worker cannot claim")
    safety(job(e)["attempts"]==2 and job(e)["state"]=="running","one claim")
    safety(a.receipt(e)==0,"no receipt before record")


def fail_record_race(rollback=False):
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    out=race(provider(),fail_query(a,c,e),provider(),a.record_query(c,e),commit=not rollback)
    safety(out.code=="00000" and out.result==("t" if rollback else "f"),"failure/record serialization")
    safety(a.receipt(e)==(1 if rollback else 0),"receipt only if committed success")
    safety(job(e)["state"]==("completed" if rollback else "retry"),"atomic outcome")


def replay_race():
    a=Customer()
    e=token("evt_")
    exhaust(a,e)
    out=race("",replay_query(a,e),"",replay_query(a,e))
    safety(out.code=="00000" and out.result=="f","one concurrent owner replay")
    safety(count("recovery_replay_audit")==1,"one audit")
    c=due()
    safety(c["state"]=="claimed" and a.record(c,e)=="t","owner replay canonical success")
    safety(a.claim(e)["state"]=="duplicate" and sql(replay_query(a,e))=="f","cannot replay completed")


def blocked():
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    safety(fail(a,c,e)=="t","schedule retry")
    due_now(e)
    sql(f"update {SCHEMA}allowed_users set enabled=false where user_id='{a.user}'")
    safety(due()["state"]=="idle" and health()["blocked"]==1,"blocked job not selected")
    safety(a.claim(e)["state"]=="denied" and job(e)["attempts"]==1,"no denied attempt")
    sql(f"update {SCHEMA}allowed_users set enabled=true where user_id='{a.user}'")
    safety(health()["due"]==1 and due()["state"]=="claimed","eligible again")


def prune():
    a=Customer()
    e=token("evt_")
    safety(a.record(a.claim(e),e)=="t","completed event")
    safety(sql(f"select {SCHEMA}owner_prune_completed_jobs()")=="0","fresh completion retained")
    # 101 synthetic old completed diagnostics, with genuine identity/receipt FK.
    prefix=token("evt_")
    sql(f"""insert into {SCHEMA}event_identities(event_id,binding_id,customer_id,subscription_id,event_created)
      select '{prefix}'||x,'{a.binding}','{a.customer}','{a.sub}',1798790400 from generate_series(1,101)x;
      insert into {SCHEMA}event_receipts(event_id,binding_id,customer_id,subscription_id,event_created)
      select event_id,binding_id,customer_id,subscription_id,event_created from {SCHEMA}event_identities where event_id like '{prefix}%';
      insert into {SCHEMA}recovery_jobs(event_id,state,attempts,finished_at)
      select event_id,'completed',1,clock_timestamp()-interval '31 days' from {SCHEMA}event_identities where event_id like '{prefix}%';""")
    pending=token("evt_")
    c=a.claim(pending)
    safety(fail(a,c,pending)=="t","pending retry")
    sql(f"update {SCHEMA}recovery_jobs set updated_at=clock_timestamp()-interval '90 days' where event_id='{pending}'")
    safety(sql(f"select {SCHEMA}owner_prune_completed_jobs()")=="100","hard batch cap")
    safety(sql(f"select {SCHEMA}owner_prune_completed_jobs()")=="1","remaining old completion")
    safety(count("event_receipts")==102 and count("event_identities")==103,"dedupe metadata retained")
    safety(job(pending)["state"]=="retry" and job(e)["state"]=="completed","pending/fresh retained")
    safety(a.claim(prefix+"1")["state"]=="duplicate","pruned job still deduped")


def cleanup():
    if USERS:
        ids=",".join(f"'{u}'" for u in USERS)
        sql(f"delete from auth.users where id in ({ids});")
        USERS.clear()
    safety(all(count(t)==0 for t in TABLES),"sandbox fixture cleanup")
    safety(istrue("select count(*)=0 from auth.users"),"Auth cleanup")


def main():
    safety(istrue("select count(*)=0 from auth.users"),"empty disposable Auth database")
    safety(all(count(t)==0 for t in TABLES),"empty sandbox")
    scenarios=[("Q01 bounded retries, cooldown, dead letter, audited one-shot replay and cap",backoff_cap),
               ("Q02 crashed worker lease recovery exhausts budget",crash_cap),
               ("Q03 retry records atomic success; stale failure denied",recover_success),
               ("Q04 two worker claims serialize",worker_race),
               ("Q05 failure wins record race",fail_record_race),
               ("Q06 rolled-back failure allows record",lambda:fail_record_race(True)),
               ("Q07 concurrent owner replay and canonical success",replay_race),
               ("Q08 ineligible job blocked without attempts",blocked),
               ("Q09 bounded retention preserves receipts/pins/pending",prune)]
    for name,test in scenarios:
        try:
            test()
            print("PASS:",name,flush=True)
        finally:
            cleanup()
    print(f"Retry/dead-letter recovery: {len(scenarios)}/{len(scenarios)} groups passed; all six sandbox tables and Auth fixtures cleaned")


if __name__=="__main__":
    main()
