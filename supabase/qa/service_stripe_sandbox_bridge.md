# Staging-only Stripe service bridge QA

No checkout or webhook route, live provider call, pricing approval, subscription
entitlement grant, seed allowlist, or customer access is included. The private
store remains outside the exposed schema. Six narrowly typed public RPC
wrappers are **SECURITY INVOKER**, with fixed empty search paths, explicit
service-role-only execution grants and an internal role check. Existing private
store authorization and fencing apply to every call. No table privileges or
ordinary role privileges are added.

Migration `20270101042524_service_stripe_sandbox_bridge.sql` was applied
only to TFH Staging. Do not migrate production without separate owner review.

## Repeatable isolated database verification

Use TFH Staging only. Do not use customer identities. Confirm the private
allowlist, bindings and receipts are empty. Generate a rollback-only test from
the existing 50-assertion suite, keeping its alias verification and all three
placeholder UUIDs:

```python
from pathlib import Path
root = Path("supabase/qa")
s = (root / "private_stripe_sandbox_reservations.sql").read_text()
p = (root / "service_stripe_sandbox_bridge.sql").read_text()
for n in ("claim_checkout", "attach_customer", "attach_session",
          "record_checkout", "claim_event", "record_subscription"):
    s = s.replace("tfk_stripe_sandbox." + n + "(", "public.tfk_sandbox_" + n + "(")
s = s.replace("do $$", p + "\n" + "do $$", 1)
assert s.strip().endswith("rollback;")
print(s)
```

Replace the placeholder UUIDs privately with the three already authorized
synthetic Free/Premium/Coach identities. Run the entire resulting transaction
with its original BEGIN and ROLLBACK. It must pass the bridge grants, invoker
mode and actual denied anonymous/authenticated call preflight before the
existing 50 assertions. Verify the membership checksum is unchanged and
all three private table counts are zero after rollback. No real provider or
customer data is used.

## Web repository

Run `node --test apps/web/tests/stripe-sandbox-repository.test.js`.
The repository permits only six fixed RPC names and normalized parameters.
It decodes and bounds claims, checks identifiers and canonical bindings,
rejects invalid acknowledgement values, and strips extra payload fields.
The server-only factory uses the existing Supabase client without auth
persistence or redirects and an eight-second RPC abort signal. No call site
uses the factory; it cannot be activated by a browser. All network tests are
mocked; real PostgREST service-auth checkout is not yet verified.

The provider's pre-existing branch guard remains exact:
`owner/phase3-stripe-sandbox`, Preview only and TFH Staging only. Even the
integrated branch cannot enable it. Both `TFK_STRIPE_SANDBOX_ENABLED` and
`TFK_STRIPE_SANDBOX_DB_ENABLED` default to off; a separate server-only
`TFK_STRIPE_SANDBOX_DB_SERVICE_KEY` must be configured securely for the
dedicated sandbox branch if a future owner-approved sandbox flow needs it.
Never use production keys or public-prefix variables. No values in Git or chat.

## Remaining gates

Owner-approved dedicated Sandbox branch, credentials and test product/portal,
secure authenticated POST checkout/webhook/portal routes with bounded raw
webhook body, actual signed sandbox end-to-end testing, replay/concurrency and
recovery operations, commercial plan/terms and separate production approval.
The bridge records canonical sandbox state only, not actual access grants.
