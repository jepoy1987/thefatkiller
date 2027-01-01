# TFK commercial launch — owner decision record

Target: Monday, January 4, 2027 (Manila). **Paid commercial launch: NO-GO
until the required gates below pass.** Do not interpret this checklist as
authorization to merge, deploy, accept payments, publish unreviewed health
content, or configure a production service.

## Candidate and evidence

Draft [PR #43](https://github.com/jepoy1987/thefatkiller/pull/43),
`owner/phase2-integrated-qa`. Latest independently reviewed application/
migration snapshot before this documentation-only update:
`50d921134b83dd3f10056e27e8572bed4861374a`,
tree `f14b71450046e6c478e7bf974b3fef3c71793bca`. Main release base at
readback: `e4d09b1187378b92263cf8b6fdc70ef1664fdab6`. Use the PR's
current exact head and combined statuses for the release decision.
Both Vercel Preview status contexts passed that application snapshot.
No GitHub Actions pull_request or push run was reported for that snapshot.
Direct Vercel deployment metadata access was forbidden; GitHub statuses
are not proof of runtime health, exact live alias, telemetry, or test execution.
No production or mobile changes.

| Evidence | Observed | Limit |
| --- | --- | --- |
| Integrated focused Node regression | 122/122 | Partially materialized exact source; not all workspace/dependency-based tests |
| Staging role/RLS checks | 27/27 rollback assertions | Scope of covered roles/queries only |
| Sandbox private store + service wrapper | 50/50 rollback assertions; empty tables after rollback | No real PostgREST service-auth, provider, concurrency/load, access grant or actual payment |
| Disconnected checkout/webhook HTTP boundary (follow-up) | 14/14 new mock tests; integrated focused regression 136/136 | No registered routes, real Auth adapter, portal HTTP boundary, webhook ingress or provider calls; check exact follow-up head in PR |
| Scoped photo retention | Rollback assertions passed; service-only/owner/fence/path/expiry checks | No real Storage deletion, external provider, recurring runner or notification |
| Backup utility | 8/8 isolated unit tests | No actual encrypted backup/restore or scheduled alert delivery |
| Hosted synthetic roles | Premium, Free, Coached and Coach checked across integrated candidates | Not all routes/mutations repeated on latest exact commit |
| Latest branch photo page | Upload/analyze disabled, manual logging available; one H1, no overflow at 1363 CSS px | Signed-in Coach, branch alias; full mobile/accessibility/provider not proven |
| Marketing | Earlier redesigned copy rendered on isolated preview; current build green | Repeat all public route/content/responsive checks on final candidate |
| Security metadata | Service wrappers restricted; scoped role/RLS checks passed | Existing advisor findings are not dismissed by this; independent security and operational review remains |

Only approved synthetic data was used for checks involving records.
The earlier Coach QA created one marked synthetic goal and one marked private
note; precise removal remains pending explicit scoped cleanup confirmation.
One eligible photo-removal record outside the authorized synthetic QA
accounts was counted in aggregate, not inspected, claimed or deleted. Escalate
to the owner for a separately authorized operational investigation.

## Repeatable acceptance sequence

### A. Exact source and builds — engineering owner / independent QA

- [ ] Read the latest draft head, diff, changed-file scope and both exact
  Vercel status contexts. All source changes must be under owner-authorized
  web, website and reviewed Supabase migration/QA/test scope. Preserve
  AGENTS.md, main protection, deployment protection and mobile freeze.
- [ ] From a trusted exact checkout, install the pinned dependencies using
  the lockfile; verify the staging-only configuration first. Run
  `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`.
  Save actual counts and outputs against the exact SHA. Do not use production
  credentials or deploy from these commands. Earlier focused tests and
  old candidate workspace results do not substitute for the final run.
- [ ] In an isolated local Supabase environment with no customer data, run
  the existing DB test suite and clean-from-migrations rehearsal. On TFH
  Staging only, verify history and repeat authorized rollback-only QA using
  synthetic IDs substituted privately. Never run a destructive reset on
  staging or production. Review all new migration dependencies and rollback/
  restore plan; no production migration without separate approval.
- [ ] Review the three existing security advisor categories explicitly:
  RLS without policy (private/deny-by-default can be intentional), anon
  SECURITY DEFINER executable (managed event-trigger-only finding), and
  authenticated SECURITY DEFINER executable (inspect least privilege,
  ownership and fixed search paths). Do not "fix" by opening RLS policy
  access. Run separate independent security testing. No claims of complete
  penetration testing from these metadata and rollback checks.
- [ ] Verify the exact branch Preview and staging endpoint before any
  interactive login. No production test accounts or customer records.

### B. Customer journey — independent QA, four approved synthetic accounts

- [ ] Invitation setup/recovery: valid and expired/reused invite, wrong token,
  invalid password followed by valid password, password creation and login,
  recovery, logout, session handling and direct access denial. Do not record
  passwords or tokens. See `invitation-qa.md`.
- [ ] Free: onboarding, Today, Progress, Nutrition/manual logging, Check-ins,
  notifications and profile/settings. Prove server-side Premium gating,
  no Coach access, photo upload disabled and no checkout while billing is off.
- [ ] Premium: all shared catalog/nutrition/fitness/wellness items, journeys
  LOSE/TRANSITION/THRIVE, progress mark/save/refresh/undo, training workout
  start/set/retry/completion, reporting and optional journal safety. Validate
  exact authorized scope and input semantics; no personal or clinical data.
- [ ] Coach and Coached: assigned relationship, scope-limited client summary
  and report, goal visibility, private notes, explicit sharing changes and
  reversal, unrelated customer and cross-role denial, no detailed medication/
  photo sharing. Separate prior rollback DB evidence from the hosted UI.
- [ ] Check account deletion request, blocked writes, cleanup, identity
  deletion and recovery/alerts only in a separately authorized disposable
  synthetic fixture. Never submit a deletion for an owner or real customer;
  registered QA accounts remain available unless separately approved.
- [ ] Confirm exact scoped synthetic fixture cleanup and baseline counts.

### C. Visual, accessibility and content — designer / Johanna / professional reviewers

- [ ] Both apps: 375/390 mobile, 768 tablet, 1280/1440 desktop. Navigation,
  overflow/clipping, touch targets, keyboard/focus, semantic headings, labels,
  contrast, validation and feedback, loading/empty/error states. Real iPhone
  standalone PWA install/open, rotation, safe areas and logout/session behavior
  on final approved staging build. Prior production or candidate iPhone
  approval is not final integrated coverage.
- [ ] Marketing: all current public routes and links, accurate Premium/Coach
  entitlement and product visuals, appropriate testimonial disclosures and
  no unsupported claims, no unapproved price/offer/guarantee.
- [ ] Johanna reviews starter content and all three journeys for completeness,
  appropriateness, plain language and commercial promise. Obtain appropriate
  professional review of nutrition/health content, target entry, optional
  medication journal and photo estimation limitations. Do not prescribe diets,
  treatments or dose changes; replace or withhold unapproved content.
- [ ] Owner signs off on services actually delivered, membership access,
  pricing and commercial terms, legal/privacy disclosures, refunds,
  cancellations, taxes where applicable, and customer support. Unapproved
  terms and pricing must not become a commercial offer.

### D. Photo / billing / operations — engineering owner

- [ ] Complete `staging-food-photo-qa.md`: secure dedicated Preview key,
  approved exact synthetic account, cleanup secret, verified runner/actual
  synthetic Storage deletion and alert delivery first. Keep feature disabled
  until scoped QA passes; temporary opt-in only after owner approval.
- [ ] Complete `stripe-sandbox-readiness.md`: Stripe sandbox account,
  dedicated test product and branch, secure credentials, independent reviewed
  routes and entitlement lifecycle, actual sandbox checkout/webhooks/portal
  and denial/replay/concurrency/operational tests. Both flags off until
  authorized; no live payments, prices or subscriptions.
- [ ] Rehearse encrypted backup and verified restore, storage deletion,
  retention/expiry, notifications/reminders, account deletion jobs, failure
  and incident alerting, ownership, support and escalation. Observe scheduler
  effectiveness rather than infer from config or empty queues.
- [ ] Conduct final go/no-go with the exact QA-approved head, explicit owner
  approval of all gates, separate production release authorization, migration/
  deploy order and contingency plan; owner merges through the approved
  protected workflow and verifies production. No bypass or production changes
  by this draft effort.

## Owner actions needed now

1. Replace the expired dedicated TFK OpenAI key and enter only the specified
   branch Preview credentials; keep food photo disabled and tell engineering
   when configuration is ready. No secret values in chat or Git.
2. Create/authorize the dedicated Stripe sandbox account and test product
   setup; keep existing production payments disabled.
3. Arrange professional and commercial sign-off with Johanna and the relevant
   qualified reviewers. Approve a safe test/ops environment for the full
   workspace and end-to-end restore checks, exact synthetic login sessions
   when needed, and the permitted narrowly scoped synthetic cleanup.
4. Decide the paid launch only after the required checklist passes. Monday
   is a target, not a reason to bypass payment, data, safety or release gates.

**This is a decision record, not a readiness certification or a release.**
