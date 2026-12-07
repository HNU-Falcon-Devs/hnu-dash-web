# On-demand Web acceptance (synthetic)

Refs #39. The workflow is separate from mandatory Web validation; neither replaces the other.
Run **Web acceptance** from Actions on main after the workflow is registered on the default branch.
Use the full Web and Backend SHA inputs (defaults below); only this reviewed pair is accepted.
`gh workflow run web-acceptance.yml --ref main -f web_sha=0c140553550a03661f891e0c3044f3bd94a8dd28 -f backend_sha=293fa514b13a8a6ebb00dc8c5325d5c51a5b0b2d`
Before registration, a push restricted to `qa/web-cloud-acceptance` and workflow/harness paths bootstraps the exact same job. This branch-only trigger remains in the reviewed candidate to preserve exact final execution evidence; coordinator must decide whether to retain or remove it before merge (if removed, final dispatch proof is pending registration). No pull_request_target or fork event.

| Identity | Commit | Tree |
|---|---|---|
| Web #36 tested revision | `0c140553550a03661f891e0c3044f3bd94a8dd28` | `b30b57fd808d735d91bb5aa86373cd284fa8dfdb` |
| Backend main tested revision | `293fa514b13a8a6ebb00dc8c5325d5c51a5b0b2d` | `9fc356b6e324b0209bc0d8cf199762661efcb755` |

The harness is independently checked out at the workflow SHA; all three revisions/trees are recorded in revision.txt. Future tuples require a reviewed edit to the approved SHA/tree pair and fixture compatibility checks. This deliberately does not run arbitrary ref inputs or merge #36/#38 into main.

One disposable GitHub-hosted Ubuntu 24.04 job (25-minute bound), pinned Node 24.22.3, lockfile-installed Supabase CLI 2.122.0, and Playwright 1.59.0. The historical 1.58.0 browser (145.0.7632.6) predates [the CVE-2026-2441 fix](https://chromereleases.googleblog.com/2026/02/stable-channel-update-for-desktop_13.html); 1.59.0 is a targeted QA-tool update ([upstream tracking](https://github.com/microsoft/playwright/issues/39574)), not a claim of current vulnerability freedom. Review tool advisories and requalify pins before expanding trust or changing tuple. Existing Web dev-tool advisory remediation is separate #38, not a dependency for executing this isolated fixture; do not use this harness with untrusted pages or arbitrary commits. OS images, pip transitives and Docker images are not fully content-addressed; versions are recorded where available.

The synthetic local Backend has 17 migrations and zero initial Auth users. Two independent actor pairs use local Auth-issued SSR cookies, with one Head membership and one unaffiliated user per pair. A2 enablement and population are fixture-only. One configured production Web build is reused across probes; signed-out layout checks run with no session and browser routes restricted to the local Web origin, rather than the historical empty-config build. Authenticated probes allow only the local Web/API origins and block service workers. No real OAuth, institutional accounts, hosted Supabase, secrets input, freeze/open/finalize, or deployment.

- Signed-out: four viewport/theme combinations, error alert, keyboard focus, no horizontal overflow, no page exception; successful synthetic login screenshots only.
- Authenticated: anonymous redirect, Head versus ordinary workspace/directory, Settings theme persistence, sign-out and protected-route denial.
- Operational: initial empty event fixture, actual A2 creation, exact persisted audience/Manila schedule, actual checkpoint mutation and exact persisted rule/rate, reload, ordinary route denial, final unfrozen DRAFT. SQL readback is independent from the browser UI. Six receipts; no broader attendance acceptance.

Raw logs, cookies and credentials remain in a mode-restricted runner temp directory, not artifacts; scripts emit only structured receipts, stage names and fixed signed-out screenshots. No traces or authenticated screenshots. Cleanup stops the isolated server and local Supabase without backup, checks remaining project containers, removes private files, and reports failure without hiding original failure. Forced runner termination can prevent traps; runner disposal is the final isolation boundary. Artifact retention 7 days; record the GitHub artifact digest and exact run/job when reviewing. Failure stage alone is not a diagnosis; an incomplete run is not acceptance. No visual owner approval, physical device, real OAuth or production readiness implied.

Historical experiments: [signed-out R3](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47775144609), [authenticated](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47783968943), [operational R2](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47787889931). Initial checkpoint failure cause was not conclusively established. Inspect new execution separately.
