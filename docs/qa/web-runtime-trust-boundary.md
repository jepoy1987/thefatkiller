# Release runtime trust boundary and read-only artifact enforcement

2027-01-01 Manila. Owner-directed isolated local rehearsal stacked on draft #69, commit `d44732ebba80a3066418a1a6de7d9f900c61e18d`. Main baseline `e4d09b1187378b92263cf8b6fdc70ef1664fdab6`. **GO for isolated draft review; NO-GO for staging/production promotion or commercial release.**

## Scope

Four additions: Linux-only rehearsal launcher, live runtime enforcement and web smoke probe, fail-closed fixture tests and this QA report. No application, package manifest, lockfile, DB, mobile, hosting, CI configuration or schedule changes. No external registry, graph upload, real provider credentials, hosted target or dependency acquisition. Reused PR #69's exact private signed archive (300,134,568 bytes, 29,548 entries) and original independently pinned PR #68 build evidence. Restored a fresh copy using the prior package verifier. Package, proofs, inventories, raw keys and local logs stay private. Source/test/summary files only in this draft.

## Enforcement contract

- Trusted host launches only a pristine restored checkout: original pinned build evidence plus complete pinned package audit before any runtime state creation; no runtime-visible signing material. Reject invalid proof/pin, prior generated cache files, noncanonical paths, overlapping package/source/state, existing state, nonempty or linked cache mountpoints. Required tools must exist; failures propagate without unsandboxed fallback. After execution (including failure), repeat both original build proof and full package audit; no release additions tolerated. Local package key and build key pins remain independent.
- New unprivileged user and private network namespaces via Linux `unshare`. Check network namespace differs from parent and has only loopback, then enable loopback via ioctl inside that namespace; verify actual loopback TCP connectivity. No attached external network interface, no host route, no host DNS config. No public services or live provider calls, only synthetic denial stub in the namespace.
- Bubblewrap creates separate user, mount, PID, IPC and UTS namespaces; sets namespace UID/GID 1000, drops all capabilities, disables further user namespaces, clears environment, requires no-new-privileges, uses private proc/dev and closes inherited descriptors except standard streams. Runtime is not given host root, home, workspace, run directories, package or proof. Bind only explicit local release tree, Node executable, system libraries and three previously reviewed/new rehearsal scripts read-only; remount sandbox root read-only. Explicit writable scope: four empty separate cache mounts (`.next/cache` and `.next/server/route-cache` per app) and private tmpfs scratch/home. Standard output/error allowed for local evidence.
- Actual live probe reads mount flags, confirms nonroot/capability-free runtime, denies direct overwrite, create, rename, removal, chmod of signed artifacts, source and dependencies, outside-root writes, cache symlink/hardlink writes to signed artifact. Checks each cache mount writable and private ephemeral scratch; verifies only loopback interface and no non-loopback IPv4 route, attempts reserved TEST-NET connection only after checking route absence; explicit kernel rejection required. Then starts both real Next apps on internal loopback, runs prior HTTP/header suites and SSR DOM checks against synthetic denial stub. No host listener or live database/provider.
- After process exit, inspect all cache entries (reject nonregular entries), recheck exact build proof, sealed archive and full pristine release tree (zero runtime file additions). Discard cache state with local experiment; no cache reuse or authentication claim.

## Actual local results

Linux 6.18.64 x86_64, Bubblewrap 0.12.0, util-linux 2.41.5, Python 3.12.16, Node 24.24.0, trusted pnpm 9.15.0. Native local namespace and mount enforcement, **not mock permissions**. Initial `bwrap --unshare-net` convenience path could not enable loopback due to blocked netlink; separate unshare+loopback ioctl worked. First complete probe found writable temporary sandbox root although release itself was read-only. Failed closed before application startup; original build and package verified unchanged afterward. Added explicit `--remount-ro /`, then independently reran the corrected enforcement and smoke suite. Mount flags explicitly checked on root/release/node/harness and writable cache/tmp filesystems.

- Fixture orchestration: 13/13 (private owner-only/root-link and package/state overlap, parent/extra-interface rejection, proof or package failure, stale runtime files, existing state, nonempty cache, namespace failure and post-failure verification, required sandbox flags and exact cache binding count).
- Real incorrect package pin rejected before creation of runtime state or application launch. All 26/26 live namespace, mount, privilege, filesystem, cache and network boundary probes passed on final run. No actual host network request.
- HTTP 54/54; security headers 17/17; SSR DOM 15/15 (no browser JS/hydration/HTTPS/viewport/device test), one synthetic stub call. No live payments, accounts or database.
- Both original pinned exact build evidence and original package independently verified before and after serving. All 29,548 sealed archive entries exact; **zero runtime files added to release tree**. Cache writes confined to external mounts: member build cache 0, member route-cache 5, marketing build cache 0, marketing route-cache 33. No nonregular cache files. This resolves the local writable-boundary issue from #69 without changing strict artifact evidence.
- Prior app unit/typecheck/lint, database and #68/#69 fixture results are inherited historical evidence, not rerun in this phase. No new build or fresh advisory scan. Independent cross-build byte equality still fails as documented in #68; repeatable packaging of an exact build does not imply reproducible independent builds.

## Rehearsal

Requires Linux with trusted compatible kernel namespaces and Bubblewrap/unshare, Node and the original trusted pnpm executable; no package download. Private canonical paths only. Restore PR #69 package first using its original verifier and independent key pins. Use an unserved restored root and new state directory (parent mode 0700).

```sh
PYTHONDONTWRITEBYTECODE=1 python3 scripts/test-web-runtime-boundary.py
python3 scripts/web-runtime-boundary.py run RESTORED_ROOT NEW_STATE_DIR NODE PNPM PACKAGE_DIR BUILD_PROOF BUILD_PUB BUILD_PIN PACKAGE_PIN
```

The `inside` subcommand is an internal trusted launcher stage; use only the verified outer `run` workflow. Keep proof and pins independent, and discard synthetic caches and private runtime directories after rehearsal.

## Remaining release gates

Local mount isolation prevents writes **from the sandboxed workload**, not a malicious host/privileged actor. Namespace UID/GID 1000 maps to the local owner's host identity; a separate host service account is not provisioned. The host orchestrator/kernel/Bubblewrap/system libraries are trusted, not independently attested, and same-account host processes can still modify source between point-in-time checks. This is not atomic production launch, container image signing, OS sandbox certification or proof against kernel compromise. No external provider egress policy is claimed; local network is deliberately loopback-only and not representative of legitimate production Supabase/billing dependencies. Production-equivalent rehearsal requires separate host workload identity, immutable verified mounted artifact, independently controlled signing trust, verified host/runtime toolchain and least-privilege egress rules, plus resource limits/operational monitoring. No staging/production access or release promotion; all prior drafts remain draft. Johanna's feedback and retention monitoring through Jan 4 09:00 Manila remain pending and untouched.
