# Deterministic non-secret build boundary and release gate reconciliation

2027-01-01 Manila. Owner-directed isolated local rehearsal stacked on draft #71, commit `ff04a2ef3ed0edb16eb704e0e8cd63ec069c3b32`. Main baseline `e4d09b1187378b92263cf8b6fdc70ef1664fdab6`. **GO for local structural comparison and draft review; NO-GO for release/promotion.** No app, build config, dependency, lock, database, mobile, CI, schedule or hosted changes. Three additions: retained comparison script, adversarial fixtures and this report. No dependency graph upload, registry access or new dependency acquisition.

## Boundaries and policy

1. Reuse #71's two independent, private, **pre-service** retained snapshots, not its subsequently served/tested copy. No rebuild this phase. Require caller-supplied SHA-256 pins for both evidence documents and the independent-build report. For this rehearsal these pins were computed locally from the existing retained records, not independently signed or externally timestamped. Recheck pinned documents; reject duplicate JSON keys, mismatched report metrics, source/install/toolchain aggregate or reviewed pin mismatch, runner/pin digest mismatch and build identity mismatch. Check raw artifact paths, lengths, permission bits and SHA-256 against each pinned record, including actual BUILD_ID. Walk only exact retained roots; reject extra/missing/linked, shared-inode or nonregular entries or unexpected directories. Bind every retained traced file record to its same-snapshot raw artifact. Retained evidence records other trace targets, but complete unretained dependency/source bytes cannot be freshly verified from these snapshots; the prior independent build report is historical, not new full closure/signing evidence.
2. Exact gate remains mandatory: any raw artifact, traced target, mapping or directory difference blocks byte equality. Structural diagnostic permits only a fixed allowlist of specific Next manifests: app-build, app-path-routes, server/app-paths, server/functions-config and server/server-reference JSON; client-reference manifests in `server/app/` with exact known wrapper; server-reference JS with exact known wrapper and canonical outer JSON string. Use strict duplicate-detecting JSON parser without JS evaluation; preserve primitive token spelling (number precision, literal escapes), array order, wrapper route key and suffix, every field/value. Canonicalize object ordering/JSON whitespace in memory only. No broad JSON/HTML/JS normalization, no arbitrary hash/ID masking, no change to raw code or files. Object order can be observable in JS, so structural equality under this explicit policy is not universal program equivalence.
3. The single special credential boundary is `apps/{web,website}/.next/prerender-manifest.json`: exact three expected preview fields, canonical string tokens of expected lengths, reject constant placeholders, name/type/shape changes, other content changes, any repeated field across the pair or other app. Compare the other fields structurally with the exact preview subtree excluded **in memory only**; verify all raw data separately. All 12 values across four manifests must be distinct (transient digests used only for distinctness, not returned in CLI report). This is a freshness/shape check, not cryptographic entropy proof. No action encryption key exception; all action fields and all other credentials/IDs remain exact values in comparison. #71 used a common synthetic action key for the experiment; this phase does not generate or reuse any production secrets. No physical extraction of Next preview credentials, no runtime secret injection, no rewriting compiled manifests or changing framework internals.
4. Trace mapping and directory records must match exactly; each changed trace target must be a verified retained raw file in the same app, at the exact path, whose difference was accepted by the narrow structural policy. Any other trace change blocks structural gate. Verify counts against previously pinned #71 strict report. Output aggregate counts and booleans only, no dependency names, paths, credentials, individual secret hashes, artifact data or inventories.
5. Separate outcomes: structural comparison PASS is **not** strict byte PASS and never production release authorization. Exit 1 invalid input/evidence; exit 3 unexpected structural/freshness discrepancy; exit 2 structural result passes but strict bytes differ; exit 0 only if both local comparison gates pass (still not release approval). The current fresh embedded credentials necessarily differ, so exact whole-build equality remains incompatible with independently fresh preview fields until a supported secret-free compilation boundary exists. No bypass or changing previous #68–71 gates. `releaseReady` always false for this partial retained-evidence tool; a selected full artifact with independently pinned signed provenance/package, approved toolchain and production-equivalent trust/ops/customer gates requires a separate release workflow.

## Actual local results

Final script and fixtures executed in separate local Linux user/network namespace with no external network interface. Input pins from prior private retained run; confirmed no modified original artifact, proof or package. Both snapshots' 994/994 retained files hash/size/mode verified (497 per build). #71 prior raw installed tree, source, toolchain and build identity evidence reconciled; no new install, build or advisory audit.

| Gate | Member | Marketing |
| --- | ---: | ---: |
| Exact artifact files per build | 329 | 168 |
| Raw mismatches | 50 | 4 |
| Allowlisted JSON serialization order | 5 | 3 |
| Client-reference object ordering | 43 | 0 |
| Server-reference wrapper ordering | 1 | 0 |
| Preview fields fresh only | 1 | 1 |
| Trace target differences | 43 | 0 |
| Unaccounted trace target differences | 0 | 0 |
| Trace mapping / directory differences | 0 / 0 | 0 / 0 |

52 serialization-order differences and two preview-only manifests, no unexplained structural discrepancy. 12/12 preview values distinct and expected field shapes. **Structural gate PASS; strict byte gate FAIL; exit 2; release NO-GO.** No secret masking in exact evidence. Nothing exported except code/test/summary documentation.

- 49/49 new fixtures: strict parser duplicate decoded keys/nesting, token precision/escapes, array order, rejects arbitrary files/HTML/NFT, wrapper route/code/suffix/duplicates, action changes, invalid UTF-8/depth, preview field shape/reuse/other data, retained full integration with raw matching never greenlighting release, trace/metadata/pin and input/trust binding, unknown/changed/missing/extra/symlink/hardlink entries.
- Real copied #71 snapshot test (original read-only by procedure) inside isolated namespace: baseline reconciled exit 2; add whitespace to actual raw build manifest with pinned evidence unchanged → exit 1; restore exact copied bytes → exit 2; wrong evidence pin → exit 1. Deliberately repeat one synthetic preview field **only in disposable negative-test copy**, recompute that copy's test record/aggregate/pin (not a trusted release pin) → structural freshness rejected, exit 3. Delete temporary altered copy; originals untouched.
- Existing #71 targeted fixtures rerun 23/23. Reverified #68 prior exact full build provenance and #69 sealed package signature/digest independently using prior pinned keys. These are distinct older build artifacts, **not** the #71 retained pair or a new selected candidate. No new authoritative signature or production credential custody.
- Previous 574 web/shared tests, 9 lint, 9 typecheck, 54 HTTP, 17 headers, 15 SSR, runtime and DB checks are inherited historical evidence only; no app logic changes and no new application build, browser, hosted, mobile or database tests this phase.

## Local command

Run from trusted checkout with Node 24.24.0. Record evidence/report pins independently; do not infer trust from untrusted input or pass a freshly recomputed pin as an independent attestation. Only owner-controlled canonical private retained artifact directories. No network calls.

```sh
node --test scripts/test-web-nonsecret-boundary.mjs
node scripts/web-nonsecret-boundary.mjs ABS_RETAINED_RUN PIN_A_EVIDENCE PIN_B_EVIDENCE PIN_INDEPENDENT_REPORT
```

## Remaining gates

Strict byte mismatch is unresolved, not demoted. Need a framework-supported non-secret compilation/credential separation design or explicitly approved reproducibility policy that does not weaken exact verification of the actual signed release. A newly selected complete artifact must receive its own exact signed provenance, package verification and runtime isolation under independent owner-controlled signing/host trust; prior old package validation cannot authorize it. No application deploy, production/staging access or release action. Johanna feedback and retention monitoring through Jan 4 09:00 Manila remain pending and untouched. All earlier drafts must remain draft.
