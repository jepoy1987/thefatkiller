# Private Stripe sandbox reservation QA

Staging-only owner maintenance. Migration was applied only to TFH Staging and must not be applied to production without a separate release decision. The new schema is private, not exposed through PostgREST, and no account is enabled or seeded. It does not update application subscription/entitlement tables, make Stripe calls, or install a webhook/checkout route.

## Repeatable rollback verification

Use only TFH Staging and the explicitly approved synthetic `+tfk-free`, `+tfk-premium`, and `+tfk-coach` identities. Confirm the store is empty. Substitute those UUIDs for the three placeholders in `private_stripe_sandbox_reservations.sql` in a private execution copy; do not commit real IDs, emails or credentials. Execute the entire file as one transaction, retaining its final ROLLBACK. Expected: 50 assertions passed, unchanged synthetic application membership checksums, and zero rows in all three private tables after rollback. The fixture check refuses nonmatching aliases. This is sequential SQL coverage, not concurrent-connection load testing or real-provider QA.

## Service contract (not wired)

Only the six named service-only routines may be called; no direct table access or ordinary-role grants. A future server repository needs a verified staging-only DB connection, fixed parameterized statements, explicit test-mode configuration and an owner-approved synthetic allowlist. Do not expose this private schema or a general SQL interface to users.

| Repository operation | Private routine |
| --- | --- |
| claimForVerifiedSyntheticUser | claim_checkout |
| attachCustomer | attach_customer |
| attachSession | attach_session |
| recordCanonicalState | record_checkout |
| claimVerifiedEvent | claim_event |
| recordCanonicalSubscription | record_subscription |

The checkout and reconciliation modules must derive authorized identity independently, validate provider responses, and use the current claim fence. Reconciliation requires a bound completed checkout and freshly fetched canonical subscription; checkout state and event receipt do not grant app membership. The store only allows an existing, confirmed, onboarded synthetic Free user with no external billing binding, valid owner allowlist and no account deletion. If eligibility is revoked, holds expire or provider data is ambiguous, stop and reconcile rather than creating another reservation. Expired/completed checkout is not reset into a new purchase. The service-only bridge, secure HTTP routes, periodic recovery, concurrent transaction QA, operational retention/deletion handling, actual Stripe sandbox lifecycle, and any future entitlement writer require review and testing before activation. No live billing or production migration is approved by this file.
