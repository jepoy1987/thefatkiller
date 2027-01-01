#!/usr/bin/env python3
"""Synthetic Stripe notification/receipt races; never calls a provider or grants access."""
import json
from admin_case_billing_concurrency import (
    sql, istrue, safety, uid, race, provider, wait_until,
)

SCHEMA = "tfk_stripe_sandbox."
USERS = []
CREATED = 1798790400  # fixed synthetic event timestamp; arrival order is not authority


def call(name, args):
    return f"select public.tfk_sandbox_{name}({args})"


def service(query):
    return sql("begin; set local role service_role; " + query + "; commit;")


def state(query):
    return json.loads(service(query))["state"]


def count(table, predicate="true"):
    return int(sql(f"select count(*) from {SCHEMA}{table} where {predicate}"))


def token(prefix):
    return prefix + uid().replace("-", "")


class Customer:
    def __init__(self):
        self.user = uid()
        USERS.append(self.user)
        self.customer, self.session, self.sub = token("cus_"), token("cs_test_"), token("sub_")
        sql(f"""insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
          values('{self.user}','authenticated','authenticated','{self.user}@sandbox.example.test',now(),'{{}}','{{}}');
          update public.profiles set onboarding_completed=true where id='{self.user}';
          insert into {SCHEMA}allowed_users(user_id,enabled,expires_at)
          values('{self.user}',true,clock_timestamp()+interval '1 hour');""")
        c = json.loads(service(call("claim_checkout", f"'{self.user}'")))
        safety(c["state"] == "claimed", "checkout claim")
        self.binding, self.reservation = c["bindingId"], c["reservationId"]
        args = self.args(c)
        safety(service(call("attach_customer", f"{args},'{self.customer}'")) == "t", "customer attach")
        safety(service(call("attach_session", f"{args},'{self.session}'")) == "t", "session attach")
        safety(service(call("record_checkout", f"{args},'{self.session}','open',clock_timestamp()+interval '1 hour',null")) == "t", "open checkout")

    def args(self, c):
        return f"'{self.binding}','{self.reservation}','{c['fence']}'"

    def claim_query(self, event, created=CREATED, sub=None):
        return call("claim_event", f"'{event}',{created},'{self.customer}','{sub or self.sub}'")

    def claim(self, event, created=CREATED, sub=None):
        return json.loads(service(self.claim_query(event, created, sub)))

    def record_query(self, claim, event, status="active", created=CREATED, sub=None):
        return call("record_subscription", f"{self.args(claim)},'{event}',{created},'{self.customer}',"
                    f"'{self.session}','{sub or self.sub}','{status}',"
                    "'2026-12-01'::timestamptz,'2027-02-01'::timestamptz,null,false")

    def record(self, claim, event, **kwargs):
        return service(self.record_query(claim, event, **kwargs))

    def expire(self, seconds=-1):
        sql(f"update {SCHEMA}bindings set lease_until=clock_timestamp()+interval '{seconds} seconds' where binding_id='{self.binding}'")

    def snapshot(self):
        return sql(f"select coalesce(subscription_status,'none') from {SCHEMA}bindings where binding_id='{self.binding}'")

    def pin(self, event):
        return count("event_identities", f"event_id='{event}' and binding_id='{self.binding}'")

    def receipt(self, event):
        return count("event_receipts", f"event_id='{event}' and binding_id='{self.binding}'")


def check_outcome(out, expected):
    safety(out.code == "00000" and out.result == expected, "unexpected concurrent result")


def sequential():
    a, b = Customer(), Customer()
    e = token("evt_")
    c = a.claim(e)
    safety(c["state"] == "claimed" and a.pin(e) == 1 and a.receipt(e) == 0, "pin before receipt")
    safety(a.claim(e)["state"] == "busy", "in-flight duplicate must retry")
    safety(b.claim(e)["state"] == "denied", "cross-binding pin collision")
    a.expire()
    safety(a.claim(e, CREATED + 1)["state"] == "denied", "timestamp identity substitution")
    d = a.claim(e)
    safety(d["state"] == "claimed" and d["fence"] != c["fence"], "expired claim takeover")
    safety(a.record(c, e) == "f" and a.receipt(e) == 0, "old fence rejected")
    safety(a.record(d, e, status="trialing") == "f" and a.receipt(e) == 0, "invalid snapshot not acknowledged")
    safety(a.record(d, e) == "t" and a.receipt(e) == 1 and a.snapshot() == "active", "receipt and state atomic")
    safety(a.claim(e)["state"] == "duplicate" and a.claim(e, CREATED+1)["state"] == "denied", "exact completed duplicate only")
    safety(a.record(d, e) == "f", "record replay rejected; claim handles duplicate")
    # Two distinct notifications can have the same second; older event refreshes
    # the canonical provider state rather than sorting by event timestamp.
    f = token("evt_")
    safety(a.record(a.claim(f), f, status="past_due") == "t", "same-second distinct event")
    g = token("evt_")
    safety(a.record(a.claim(g, CREATED-5), g, status="active", created=CREATED-5) == "t", "older canonical recovery")
    h = token("evt_")
    safety(a.record(a.claim(h), h, status="canceled") == "t", "canonical cancellation")
    i = token("evt_")
    safety(a.record(a.claim(i), i) == "f" and a.snapshot() == "canceled" and a.receipt(i) == 0, "canceled cannot resurrect")
    safety(a.claim(token("evt_"), sub=token("sub_"))["state"] == "denied", "wrong subscription")
    safety(state(call("claim_event", "'evt_unbound',1798790400,'cus_unbound','sub_unbound'")) == "unbound", "unknown customer")
    safety(sql(f"begin isolation level repeatable read; set local role service_role; {a.claim_query(token('evt_'))}; commit;").find('"denied"') >= 0, "repeatable read denied")


def same_event():
    a = Customer()
    e = token("evt_")
    q = a.claim_query(e)
    out = race(provider(), q, provider(), q)
    safety(json.loads(out.result)["state"] == "busy" and out.code == "00000", "concurrent duplicate busy")
    safety(a.pin(e) == 1 and a.receipt(e) == 0, "single pending identity")


def cross_event():
    a, b = Customer(), Customer()
    e = token("evt_")
    out = race(provider(), a.claim_query(e), provider(), b.claim_query(e))
    safety(out.code == "00000" and json.loads(out.result)["state"] == "denied", "cross-binding race denied")
    safety(a.pin(e) == 1 and b.pin(e) == 0, "one global identity")


def rollback_claim():
    a = Customer()
    e = token("evt_")
    out = race(provider(), a.claim_query(e), provider(), a.claim_query(e), commit=False)
    safety(out.code == "00000" and json.loads(out.result)["state"] == "claimed" and a.pin(e) == 1, "rollback then retry")


def receipt_race():
    a = Customer()
    e = token("evt_")
    c = a.claim(e)
    out = race(provider(), a.record_query(c,e), provider(), a.claim_query(e))
    safety(out.code == "00000" and json.loads(out.result)["state"] == "duplicate", "after commit duplicate")
    safety(a.receipt(e) == 1 and a.snapshot() == "active", "exact committed receipt")


def record_rollback():
    a = Customer()
    e = token("evt_")
    c = a.claim(e)
    out = race(provider(), a.record_query(c,e), provider(), a.record_query(c,e), commit=False)
    check_outcome(out,"t")
    safety(a.receipt(e)==1 and a.snapshot()=="active", "retry after rolled-back receipt")


def subscription_collision(commit, expire=False, allowlist_expire=False):
    a, b = Customer(), Customer()
    e, other = token("evt_"), token("evt_")
    # Two bound checkout IDs claim the same synthetic subscription; only one
    # can own it. This models corrupted/conflicting canonical identities.
    b.sub = a.sub
    ca, cb = a.claim(e), b.claim(other)
    if expire:
        b.expire(3)
    if allowlist_expire:
        sql(f"update {SCHEMA}allowed_users set expires_at=clock_timestamp()+interval '3 seconds' where user_id='{b.user}'")
    def wait_expiry():
        wait_until(lambda: istrue(f"select lease_until<=clock_timestamp() from {SCHEMA}bindings where binding_id='{b.binding}'"), "lease not expired", 8)
    def wait_allowlist_expiry():
        wait_until(lambda: istrue(f"select expires_at<=clock_timestamp() from {SCHEMA}allowed_users where user_id='{b.user}'"), "allowlist not expired", 8)
    out = race(provider(),a.record_query(ca,e),provider(),b.record_query(cb,other),
               commit=commit,while_blocked=wait_expiry if expire else wait_allowlist_expiry if allowlist_expire else None)
    denied = commit or expire or allowlist_expire
    check_outcome(out,"f" if denied else "t")
    safety(b.receipt(other)==(0 if denied else 1),"no orphan receipt")
    safety(b.snapshot()==("none" if denied else "active"),"no orphan snapshot")
    safety(b.pin(other)==1,"pending identity retained for retry")


def eligibility_expiry():
    a = Customer()
    e = token("evt_")
    # Pure binding row lock is after allowlist check; expiry cannot be
    # extended by the stale authorization snapshot.
    sql(f"update {SCHEMA}allowed_users set expires_at=clock_timestamp()+interval '3 seconds' where user_id='{a.user}'")
    def expired():
        wait_until(lambda: istrue(f"select expires_at<=clock_timestamp() from {SCHEMA}allowed_users where user_id='{a.user}'"), "allowlist not expired", 8)
    out = race("",f"select 1 from {SCHEMA}bindings where binding_id='{a.binding}' for update",
               provider(),a.claim_query(e),while_blocked=expired)
    safety(out.code=="00000" and json.loads(out.result)["state"]=="denied" and a.pin(e)==0,"expired queued claim")


def disable_wait():
    a = Customer()
    e = token("evt_")
    out = race("",f"update {SCHEMA}allowed_users set enabled=false where user_id='{a.user}'",provider(),a.claim_query(e))
    safety(out.code=="00000" and json.loads(out.result)["state"]=="denied" and a.pin(e)==0,"disabled queued claim")


def billing_wait():
    a = Customer()
    e = token("evt_")
    holder = f"""select pg_advisory_xact_lock(hashtextextended('{a.user}',0));
      insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
      select '{a.user}',id,'active','internal',now()+interval '1 day' from public.plans where code='premium'"""
    out = race("",holder,provider(),a.claim_query(e))
    safety(out.code=="00000" and json.loads(out.result)["state"]=="denied" and a.pin(e)==0,"paid member wins billing lock")


def checkout_race():
    a = Customer()
    e = token("evt_")
    out = race(provider(),call("claim_checkout",f"'{a.user}'"),provider(),a.claim_query(e))
    safety(out.code=="00000" and json.loads(out.result)["state"]=="busy" and a.pin(e)==0,"checkout and notification share claim")


def provider_billing_wait():
    a = Customer()
    e = token("evt_")
    holder = f"""select pg_advisory_xact_lock(hashtextextended('{a.user}',0));
      insert into public.user_subscriptions(user_id,plan_id,status,provider,current_period_end)
      select '{a.user}',id,'active','stripe',now()+interval '1 day' from public.plans where code='premium'"""
    out = race("",holder,provider(),a.claim_query(e))
    safety(out.code=="00000" and json.loads(out.result)["state"]=="denied" and a.pin(e)==0,"external member wins billing lock")


def disabled_after_claim():
    a=Customer()
    e=token("evt_")
    c=a.claim(e)
    sql(f"update {SCHEMA}allowed_users set enabled=false where user_id='{a.user}'")
    safety(a.record(c,e)=="f" and a.receipt(e)==0 and a.snapshot()=="none","revoked claim not acknowledged")
    safety(a.pin(e)==1,"incomplete claim remains pinned")


def main():
    safety(istrue("select count(*)=0 from auth.users"),"requires empty disposable Auth fixture database")
    safety(all(count(t)==0 for t in ("allowed_users","bindings","event_receipts","event_identities")),"requires empty sandbox store")
    tests = [("S01 sequential lifecycle, retry, conflict, ordering and terminal state",sequential),
             ("S02 same event concurrent claim",same_event),("S03 cross-binding event ID contention",cross_event),
             ("S04 claim rollback and retry",rollback_claim),("S05 committed receipt vs late duplicate",receipt_race),
             ("S06 receipt rollback and retry",record_rollback),
             ("S07 duplicate subscription unique-index winner",lambda: subscription_collision(True)),
             ("S08 subscription conflict rolls back; waiter succeeds",lambda: subscription_collision(False)),
             ("S09 lease expires during unique-index wait; provisional state rolls back",lambda: subscription_collision(False,True)),
             ("S10 allowlist expires during binding lock wait",eligibility_expiry),
             ("S11 owner disables allowlist during wait",disable_wait),
             ("S12 internal paid grant wins billing-lock race",billing_wait),
             ("S13 allowlist expires during unique-index wait",lambda: subscription_collision(False,allowlist_expire=True)),
             ("S14 checkout and notification share binding fence",checkout_race),
             ("S15 existing provider billing wins billing-lock race",provider_billing_wait),
             ("S16 owner disables account after claim before record",disabled_after_claim)]
    passed=0
    try:
        for label, test in tests:
            test()
            print("PASS:",label,flush=True)
            passed+=1
    finally:
        if USERS:
            ids=",".join(f"'{u}'" for u in USERS)
            sql(f"delete from auth.users where id in ({ids});")
        safety(all(count(t)==0 for t in ("allowed_users","bindings","event_receipts","event_identities")),"sandbox fixture cleanup incomplete")
        safety(istrue("select count(*)=0 from auth.users"),"Auth fixture cleanup incomplete")
    print(f"Results: {passed}/{len(tests)} scenario groups passed; sandbox and Auth fixtures removed",flush=True)


if __name__=="__main__":
    main()
