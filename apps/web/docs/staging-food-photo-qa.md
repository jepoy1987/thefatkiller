# Staging food-photo QA — owner maintenance, not production approval

This draft separates photo retention cleanup from the existing combined
photo/account-deletion route. It does **not** change the production route or
retention schema, enable a scheduler, charge an account, or claim live QA.

## Activation order

1. Build the exact draft preview. Confirm that `VERCEL_ENV=preview` and
   `NEXT_PUBLIC_SUPABASE_URL=https://nxppfepdgvevlmthzacc.supabase.co`.
   If `SUPABASE_URL` is supplied, it must match exactly. Do not use any other
   project, account or environment.
2. Owner sets the **exact branch's Preview-only, server-side** credentials:
   staging `SUPABASE_SERVICE_ROLE_KEY`, dedicated `OPENAI_API_KEY`,
   `AI_FOOD_MODEL` (verified supported vision + structured-output model),
   and a distinct random `TFK_STAGING_FOOD_PHOTO_CLEANUP_SECRET` of at least
   32 characters. Use a secure settings form/secret store; never paste keys
   in chat, logs, source, PRs, browser-side variables or curl command history.
   Do not enable `TFK_STAGING_FOOD_PHOTO_ENABLED` yet. If a new preview is needed,
   the owner must authorize the exact non-production preview.
3. From an approved secure runner, POST to the branch preview's
   `/api/internal/staging-food-photo-cleanup` with bearer authorization using
   the dedicated cleanup secret. Honor normal Vercel deployment protection
   with separately approved credentials; do not remove protection. Do not
   call the existing `/api/internal/food-photo-cleanup` route for this QA;
   it also processes account deletions. Request body is not interpreted.
   Unauthorized requests must return 401; missing isolation/config must
   return 404; authenticated success returns only examined/cleared/failed
   counts. On 503, pause and investigate; never log rows or payloads.
4. Verify expired synthetic rows only, no retained object, no account deletion,
   no invalid path removal, idempotent empty rerun, alert on nonzero failed
   count; verify a secure recurring **photo-only** runner before enabling AI.
   Existing worker claims at most 20 expired rows, uses 5-minute leases and
   acknowledges retention only after object deletion. No new scheduler is
   configured by this PR. Confirm cleanup due/backlog over multiple intervals.
5. Set `TFK_STAGING_FOOD_PHOTO_ENABLED=true` only on this verified branch
   preview, rebuild preview, and test using a dedicated non-admin Premium
   synthetic test account and non-personal meal images. Limit the pilot to
   the owner-approved number of real provider calls. No live customer data.
6. Verify request admission/entitlements, quota and retry behavior, invalid
   image rejection, approximate editable results, explicit save, manual
   fallback, provider failure/timeout, no persisted image after processing,
   and actual expired metadata cleanup. Verify Free cannot use gated
   features. No real production invocation or automatic publication.

Cleanup operates through the pre-existing private bucket and service-only
claim/complete RPCs; no direct storage metadata deletion. The service is
disabled by default in preview unless exact stage and opt-in config are
present. Config presence is not proof of a functioning scheduler. The owner
must verify it separately. Revoke test access/rotate secrets after the audit.
