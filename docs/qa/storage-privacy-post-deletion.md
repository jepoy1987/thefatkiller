# Storage privacy and post-deletion access hardening

Owner-authorized draft stacked on PR #55 (21f769761d971241a8880a1a5f9448d086ab02eb). Local/draft-only. No hosted access, credentials, real media, live deletion, key rotation, schedule change, staging/production migration or deployment.

## Finding and implementation

PR #55 reproduced a valid member JWT reading the member's own private progress photo after account deletion committed. The old policies restricted writes but not reads; the web gallery also issued one-hour bearer signed links.

- One additive migration. Private, no-argument, stable security-definer boolean checks only the authenticated actor against Auth users and private deletion queue; empty search path, explicit EXECUTE grant (authenticated only), no row/target disclosure. Reads do not acquire the write-fence lock; fresh requests after commit fail closed if actor absent or queued for deletion.
- Restrictive SELECT on progress-photos and food-analysis preserves existing ownership/folder/food-expiry predicates. Restrictive DELETE blocks deleting members while preserving service access. Restrictive SELECT on progress-photo references and food-photo analyses blocks stale-token metadata/analysis disclosure. No mutation-fence, quota, worker, backup RPC, bucket visibility, role or prior migration changed.
- Member API SELECT limited to standard authenticated download/info/list/upload/delete operations using official transaction-local Storage helpers. Unknown/missing operation on an API request denied. Ordinary role-scoped SQL with neither request method nor operation retains existing owner-only visibility for internal SQL tests. Deny new member single/batch signed downloads and signed-upload issuance (including a valid reservation). Normal reservation+upload and batch delete work. Other buckets unaffected. Trusted server role retains capabilities; never expose it or mint member bearer media URLs with it.
- Web gallery uses same-origin /api/progress-photo/[id]. Dynamic GET authenticates with normal cookie-scoped client; looks up UUID and explicit owner via RLS; rejects unsafe paths; downloads using same user-scoped client; allows nonempty JPEG/PNG/WebP up to existing 10 MiB limit; rechecks the reference/live-account RLS after download. Uniform empty 404, private no-store, nosniff, same-origin resource policy, no-referrer, restrictive CSP. No service-role fallback, caller-supplied bucket/path, raw upstream error, bearer link or redirect.
- No mobile/shared packages/dependencies changed. Historical signed_url type remains for compatibility; gallery uses media_url. Intentionally no member signed upload/download or transformed-image API in these buckets. No product flow uses those after this change. Already delivered bytes and requests in flight before deletion commit cannot be recalled.

## Local evidence

Native preverified PostgreSQL 15.20, Auth v2.200.0-r0, actual Storage v1.112.34-r0; ephemeral loopback JWT/password/ports and synthetic JPEG bytes. Apply original 44 migrations; create two genuine Auth users, obtain real JWT/refresh tokens, upload synthetic progress and food JPEGs, mint legacy signed links, verify pre-migration reads, then apply privacy migration on populated data. Exercise real Storage HTTP, role-scoped SQL RPCs, Auth worker admin endpoint. Rerun all pgTAP suites after cleaning synthetic records. No actual gateway/PostgREST or hosted access; the new web route was unit-tested with mocked user-scoped SDK and its underlying authorization tested via native Storage HTTP.

| Check | Result |
| --- | --- |
| Database regression | 1,002/1,002 (985 original + 17 new; 38 pgTAP files) |
| Genuine Auth/Storage HTTP + SQL | 55/55 (includes deliberate historical bearer-capability limitation observations) |
| Existing JWT after committed deletion | Both progress and food denied |
| Existing Auth refresh token | Denied |
| New member single/batch signed downloads and signed upload with valid reservation | Denied |
| Active owner read/list/reserve/upload/delete | Pass |
| Missing API operation, unknown operation, missing Auth user | Denied |
| Cross-member/public reads, deletion-owner list/reference/analysis access | Denied |
| Other active account | Unchanged |
| Backup eligibility | Deleting owner excluded |
| Trusted worker actual inventory, batch delete, ready/prepare, real Auth delete | Pass; exact two objects removed, unrelated member retained |
| PR #55 actual byte backup/restore | Pass after new migration; 4/4 eligible restored, 5/5 excluded absent; original pending-deletion read failure now passes |
| Local security advisor (explicit 127.0.0.1 DB URL, CLI 2.117.0) | 21 existing items before and after; no new/removed findings |
| Entire web Node suite | 441/441 |
| Targeted web route + progress regression | 28/28 (16 new route tests) |
| Web TypeScript / ESLint | Pass / pass |
| Frontend build or hosted web browser | Not run; no complete isolated HTTP gateway or approved hosted deployment |

Initial advisor invocation failed because native DB did not support SSL; specifying sslmode=disable on disposable loopback DB resolved it. No hosted transport security change. Initial TypeScript identified implicit-any on path segment; corrected with explicit runtime string guard and reran typecheck, lint and targeted/full unit tests. Parent #55 media suite reran before adding the 17 new pgTAP cases (985 assertions in that run); final privacy suite ran all 1,002. The existing 21 advisor items are unchanged, not a claim that they are all resolved.

## Remaining release gate — previously issued capability URLs

**NO-GO for hosted rollout until historical signing capabilities are invalidated.** Native probe verifies both limitations:
1. A pre-migration signed download returned bytes after deletion was queued. It stopped working after trusted worker removed the object.
2. A signed upload link minted before migration with a valid reservation was usable **after the synthetic Auth user was removed** and recreated an orphan object. Rehearsal immediately removed that exact fault fixture via trusted Storage API. This is not evidence of a hosted incident. New member signed URLs are blocked, but historical bearer links bypass these RLS policies.

Supabase documents that signing-key rotation plus revocation invalidates existing signed URLs and that signed upload consumption skips RLS. See https://supabase.com/docs/guides/storage/security/signing-keys and https://supabase.com/docs/guides/storage/security/permissions. Do not alter managed Storage tables/triggers or rotate hosted credentials in this draft. No global key rotation performed.

Before any future owner-authorized rollout:
- Check exact hosted Storage operation helpers/version and enumerate signed-link consumers, uploads, CDN behavior, non-web clients and server-issued links. Verify in approved staging before rollout.
- Deploy authenticated web reader first (compatible with old policy), verify gallery/upload/delete, apply restrictive migration, then rotate the **Storage URL signing key** and revoke prior signing keys with explicit owner approval. Project-wide impact: plan for legitimate existing signed links. Ordinary Auth JWT rotation is insufficient. Verify known historical read AND upload links are denied before considering privacy gate closed; if the platform/version cannot revoke old upload capabilities, require verified maximum lifetime drain plus orphan reconciliation. Do not assume the app's one-hour link TTL is the maximum.
- Verify hosted buckets private, no-store/CDN behavior, no stale signing/legacy upload/orphan resurrection, worker and restore behavior. Reconcile existing backups/removal requests; encrypted age archive, offsite recovery, hosted S3/signing-key operations are separate owner-authorized gates.
- Never promise recall of in-flight or previously downloaded bytes. Fresh-request access is the tested boundary.

## Reproduce

Use only integrity-verified native bundles and new private scratch directory outside repo. Python/Pillow, pg_prove, Node and shell dependencies already installed. No linked project/imported data. Optionally provide the preverified local CLI path for explicit loopback advisor before/after.

    env -i HOME="$HOME" PATH="$PATH" \
      TFK_POSTGRES_BUNDLE="/path/to/verified/postgres" \
      TFK_AUTH_BUNDLE="/path/to/verified/auth" \
      TFK_STORAGE_BUNDLE="/path/to/verified/storage" \
      TFK_LOCAL_ADVISOR_BIN="/path/to/verified/supabase" \
      bash supabase/verification/storage_media_rehearsal.sh "/new/private/privacy-scratch" --privacy

Run the same wrapper without --privacy in a separate fresh scratch directory for PR #55 media backup/restore. Run pnpm --filter @tfk/web test, typecheck, lint for web tests. Private logs/keys/files remain outside repo; all local services stopped. No synthetic media or credentials committed. PRs #47–55 remain draft; no merge/deployment authorized.
