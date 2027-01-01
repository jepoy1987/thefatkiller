# Independent build determinism and trusted release toolchain verification

2027-01-01 Manila. Owner-directed isolated local rehearsal stacked on draft #70, commit `544cd1fc3fd2299e376cf7a132c77ad36cb04aa1`. Main baseline `e4d09b1187378b92263cf8b6fdc70ef1664fdab6`. **GO for draft review; strict independent-build gate NO-GO, no staging/production promotion or commercial release.**

## Changes and trust boundary

- Both Next config files gain an explicit opt-in local rehearsal helper; default config spreads an empty object. The helper requires a 64-hex input digest and exact synthetic loopback backend/app/site URLs plus synthetic anonymous key; rejects hosted Vercel and GitHub Actions flags and incomplete/invalid opt-in. It sets a stable app-specific public build ID derived from the source/toolchain/runner input digest and one Next build worker. No deterministic credentials, production config, auth, routes, dependency manifest/lock, mobile, DB, CI or hosted deployment changes. This is not a production build ID policy.
- New local runner, toolchain checker, aggregate baseline pin and tests. Exact Node 24.24.0 binary digest, pnpm 9.15.0 entry and core digests, Linux x64, and lock hash pinned against previous locally signed #68 build B. Independently reverified prior B's original Ed25519 proof and 31 previously acquired local dependency tarballs against existing lock integrity (no registry calls). The pin is local verified evidence, not an independent publisher signature, formal trusted builder attestation or production-approved runtime/toolchain trust root.
- Full virtual-store content/link/mode inventory per independent install, 23,536 regular files, 1,314 links, 3,428 directories. Initial strict prior-baseline comparison found 82 changed pnpm-generated shell launchers from the canonical checkout's different absolute path. All underlying file payloads/other links were unchanged. Compare prior relocated baseline using only the exact installation-root prefix in UTF-8 generated shebang files under `.bin`, including mode and all other bytes; no generic hash/whitespace/credential normalization. Aggregate portable tree and exact prior raw tree digests in pin; compare exact raw installed bytes between the two fresh installs at the same canonical path and before/after each build. This is not a full container or outer importer/shim attestation; #68's trace audit binds actual resolved runtime references, and #69/#70 address packaging and runtime.
- Two independent frozen web-filtered offline installs (`--ignore-scripts --verify-store-integrity --package-import-method=copy`) and four fresh builds; source inventory and toolchain pinned before execution and rechecked, no shared generated build output or HOME/tmp between installs. Use same canonical work path as an explicit experimental control; retain A selected artifact bytes and private evidence, remove only generated A work/HOME/tmp, install B from scratch. Same synthetic in-memory action key intentionally supplied for comparison; never derives it or preview credentials from source, never seeds/modifies Next's randomness or shares preview cache. Both builds use fresh Next preview secrets. No real accounts/data, graph upload, or external network/registry. Linux user/network namespace, loopback only, no non-loopback routes; initial Node interface enumeration was blocked by environment netlink, so runner reads kernel proc interfaces/routes as #70 did. No unsandboxed fallback. Same trusted host and cached store, not independent organizations/machines or reproducibility across toolchain/OS versions.
- Strict gate: exact artifact bytes, paths, mode, resolved trace map/targets/directory membership and exact installed raw tree must match; exit 2 otherwise. No normalizing of actual release artifacts. Diagnostic categorization of object serialization, exact known wrapper payload, leading HTML identifier and fresh preview credentials is non-authoritative; never a PASS override. Raw artifacts and inventories are private; logs/report use counts only. New runner's and pin's digest recorded; existing #68 proof format untouched, no new signing authority claimed.

## Verified isolated results

- Original prior #68 proof reverified; 31/31 local tarball integrity checks; two independent frozen installs 430 packages reused each, zero downloads. Node/pnpm/lock and portable full tree verified. Exact installed tree digest matched across both new installs and before/after every build. 345 source files exactly unchanged. Both build IDs match across runs for each app, distinct between apps. All four builds finished successfully.
- Exact artifact results (includes public assets; prior raw differences from #68 baseline, public assets unchanged):
  
  | App | #68 raw differences | #71 raw differences | Remaining classification |
  | --- | ---: | ---: | --- |
  | Member | 62 | 50 / 329 | 5 JSON object order; 43 client reference wrapper object order; 1 server reference wrapper object order; 1 fresh preview credentials only |
  | Marketing | 35 | 4 / 168 | 3 JSON object order; 1 fresh preview credentials only |
  
  Total raw difference 97 → 54; no unexplained exact difference in this pair, all HTML now exactly equal. Both prerender manifests differed only in all three fresh preview values; other data identical. No action key/ID changes concealed. Zero trace mapping or traced-directory differences; 43 member trace file differences correspond to client-reference wrappers, zero marketing trace file differences. **Strict gate exit 2, correctly NO-GO.** Object ordering diagnostics and cryptographic freshness are not equivalent to bit-for-bit reproducibility. Do not make preview secrets deterministic or silently exclude them to pass release.
- 23/23 targeted fixture checks: default behavior; stable per-app and input-varying ID, synthetic guard and hosted refusal; toolchain hash mismatch, generated-wrapper path comparison and code tamper, payload/mode tamper, outside link; JSON object/array distinction, strict client wrapper parsing, credential-only diagnostic, HTML identifier/body distinction and missing files. Prior archived advisories remain historical (no current registry-wide audit); no DB or mobile tests.
- Fresh web/shared tests 574/574 (453 member, 27 marketing, 94 shared), 9/9 lint and 9/9 typecheck. Initial member suite 452/453 solely because the build-only copy omitted a referenced SQL migration fixture; supplied unchanged prior local migration file in disposable test checkout, reran 453/453. No database connection/migration. Both built apps served from B working copy inside another loopback-only namespace, 54/54 HTTP, 17/17 security headers and 15/15 SSR DOM checks; one synthetic denial stub call. No actual browser/hydration/hosted HTTPS checks. B is a served/tested working copy, not a new pristine signed release; A/B retain selected pre-service artifact evidence independently of runtime additions. Post-test inspection: source and complete installed virtual-store raw digest unchanged; member only 5 new route-cache files; marketing had 2 added, 2 removed, 31 changed artifacts because its existing website-content regression suite explicitly invokes a fresh default Next build. This additional test build is not part of the controlled A/B comparison. Original prior #68 B and #69 package retained untouched.

## Repeat locally

Use trusted local Node and pnpm, existing store, new private output outside source. Linux user/network namespace isolation requires trusted compatible host. The example enables loopback only in a newly created network namespace; failure stops execution. The runner itself requires a distinct parent namespace ID and only loopback. No public provider calls.

```sh
node scripts/test-web-independent-build.mjs /absolute/pnpm.cjs
PARENT=$(readlink /proc/self/ns/net)
unshare --user --map-root-user --net python3 - /absolute/node "$PWD/scripts/web-independent-build.mjs" /absolute/pnpm.cjs /absolute/store /new/private/output "$PARENT" <<'PY'
import socket, fcntl, struct, os, sys
if os.readlink('/proc/self/ns/net') == sys.argv[-1]:
    raise RuntimeError('not isolated')
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
    d = fcntl.ioctl(s, 0x8913, struct.pack('16sh', b'lo', 0))
    fcntl.ioctl(s, 0x8914, struct.pack('16sh', b'lo', struct.unpack('16sh', d[:18])[1] | 1))
os.execv(sys.argv[1], sys.argv[1:])
PY
```

Exit 2 means strict mismatch; never translate it to green. Evidence stays local; no dependency graphs, traces, package bytes, keys or credentials uploaded. Local pins require a reviewed update whenever the approved build toolchain or lock changes.

## Remaining release gates

Continue investigating supported deterministic serialization in the framework/toolchain, and define a reviewed non-secret compilation vs. securely generated environment-specific release artifact boundary. Keep exact artifact verification mandatory and explicit where secret freshness prevents whole-build equality. Do not rewrite generated signed outputs or reuse production preview secrets. Need independently managed signing/toolchain custody, production-equivalent host/runtime identity and provider-specific egress, actual browser/hosted gates, and prior operational/commercial approvals. Johanna feedback and retention monitoring through Jan 4 09:00 Manila pending and not accessed or modified. No merge/deploy, all previous drafts unchanged.
