# PR #81 reproducibility follow-up

Base commit `7c56ef37a64863a3e1f310b17217a984dcb4c85b`. The changes affect the synthetic local build experiment only. Default Next.js and Vercel builds are unchanged.

## Findings and changes

- Fresh Next preview inputs change the prerender manifest and compiled output. Issue a separate action key and three independent preview values per app for each run. Supply identical inputs to both clean installs within that run. Fail if any output binding differs, is missing, or is reused across apps or fields. Never derive these inputs from public source or use production credentials.
- Parallel work changes the insertion order of Next lookup maps. A Node load hook checks the hashes of five Next 15.5.31 compiler files and sorts specific maps in memory before serialization. It leaves arrays, dynamic route priority, installed bytes and emitted files alone. The runner pins the hook itself. Review these pins and selectors on any framework update.
- A second clean build varied Webpack module IDs and four chunk names. The synthetic config uses a wider deterministic ID range and fails on collisions.
- The existing raw comparison remains mandatory. Nothing is excluded, rewritten after emission, or accepted on structural equivalence.

## Local diagnostic on January 2, 2027

A separate macOS arm64 harness used official Node 24.24.0, pnpm 9.15.0 and the repository lock. Two fresh installations at the same path each reused 426 packages offline with no downloads and disabled install scripts. The harness checked source and installed-tree equality, verified action and preview inputs, and compared raw outputs using the repository evidence collector and cached artifact comparator. The comparator label describes its scope. Install independence was checked separately. This diagnostic used the source digest for the local build ID, not the Linux runner identity.

| Raw output | Files per build | Different files | Trace mapping / file / directory differences |
| --- | ---: | ---: | ---: |
| Member | 434 | 0 | 0 / 0 / 0 |
| Marketing | 168 | 0 | 0 / 0 / 0 |

All 131 focused checks passed across independent build, selected candidate, cached comparison, nonsecret boundary and release provenance. Production-mode compilation, lint/type checks and static generation passed for both apps. The full product suite was not rerun.

Anonymous smoke checks on ports 3001 and 3002 had the same 24 passes and 30 failures on the original PR build and the changed build. Of these, 25 involved localhost versus numeric loopback redirects. Other failures involved billing, two curriculum paths, progress media and food analysis. The local Supabase service was absent. Keep these checks open for separate release QA.

## Release verification still required

Use the existing pinned Linux x64 environment with a private loopback-only network namespace and an offline verified store. Run the following from the checkout, passing the parent network namespace identifier captured before isolation. Use a new private output path outside the checkout.

```sh
node scripts/web-independent-build.mjs "$PNPM_CJS" "$STORE" "$NEW_OUTPUT" "$PARENT_NET_NS"
```

Check both credential reports, exact installed equality, all trace counts and the strict byte gate. Hosts where Next ignores its preview cache will fail the binding check. The separate cross-build freshness audit intentionally expects distinct preview credentials and cannot certify a same-input pair. Keep its policy intact. This result grants no signing, staging promotion, deployment or commercial release approval.
