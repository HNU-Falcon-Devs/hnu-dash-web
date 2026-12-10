# On-demand Web acceptance (synthetic)

Refs #39 and #35 (DASH-W-I2.1-QA-001). The workflow is separate from mandatory Web validation; neither replaces the other.

**Candidate only:** do not dispatch the adapted workflow until independent review, separate owner merge approval and separately authorized dispatch. Current main remains the historical wrapper. Once registered, run **Web acceptance** on main, with only the fixed W-I2.1 SHA pair accepted.
`gh workflow run web-acceptance.yml --ref main -f web_sha=d47e4bedafeb189c376e566e29c188eea4b7e180 -f backend_sha=8f0d6a59ba8f69ed8e3155f34238dc4ff12580cd`
Manual dispatch is the sole permanent trigger, restricted to `main`; no push, pull_request_target or fork trigger. The final dispatch-only wrapper is NOT_RUN until a separately authorized post-merge dispatch.

| Identity | Commit | Tree |
|---|---|---|
| Web #36 W-I2.1 | `d47e4bedafeb189c376e566e29c188eea4b7e180` | `4e8a49e6ce390aaa0d367c211e503896648c3cb4` |
| Backend qualified main | `8f0d6a59ba8f69ed8e3155f34238dc4ff12580cd` | `f3d90e2a8a0b4a98c131df6fe0d387b5977b579f` |

The bounded candidate-only push bootstrap used preparation `11cd6f69c6f33bd810da60f3dbadca7bca887a4d` and workflow-only child `616a0c56a298da0d9ead33a449441df5b02e501e` (tree `a81b512a56693d05799682c1216f6feddc539c04`), [run 48530956211/job 149097937011](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/48530956211/job/149097937011). Consult the terminal run and issue/PR receipt for actual outcomes; a triggered workflow is not browser acceptance. The temporary trigger is removed in this candidate's final wrapper. All executed QA scripts are retained unchanged.

### Historical R1 qualification (retained, not current acceptance)

The old main-only wrapper accepted this historical tuple only. The temporary candidate-branch push trigger was removed after [R1 execution proof](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47794011770) at `a111147fa4bfd038e71b72f9b1b70b88de849125`. The historical corrected scripts and job body were unchanged at that handoff; the final dispatch-only wrapper had not been exercised before default-branch registration.

| Identity | Commit | Tree |
|---|---|---|
| Historical Web #36 tested revision | `0c140553550a03661f891e0c3044f3bd94a8dd28` | `b30b57fd808d735d91bb5aa86373cd284fa8dfdb` |
| Historical Backend main tested revision | `293fa514b13a8a6ebb00dc8c5325d5c51a5b0b2d` | `9fc356b6e324b0209bc0d8cf199762661efcb755` |

Historical run: 13/13 browser checks, 4/4 cleanup regressions, artifact 16047088569, SHA-256 `146d4cf3464ea19bab31a1c201b8c5031c4426776d16d86864a60fa74740df08` (upload/API agreement, ZIP not independently rehashed). This does not qualify the W-I2.1 tuple.

### Shared runner and evidence boundaries

The harness is independently checked out at the workflow SHA; all three revisions/trees are recorded in revision.txt. Future tuples require a reviewed edit to the approved SHA/tree pair and fixture compatibility checks. This deliberately does not run arbitrary ref inputs or merge #36/#38 into main.

One disposable GitHub-hosted Ubuntu 24.04 job (25-minute bound), pinned Node 24.22.3, lockfile-installed Supabase CLI 2.122.0, and Playwright 1.59.0. The historical 1.58.0 browser (145.0.7632.6) predates [the CVE-2026-2441 fix](https://chromereleases.googleblog.com/2026/02/stable-channel-update-for-desktop_13.html); 1.59.0 is a targeted QA-tool update ([upstream tracking](https://github.com/microsoft/playwright/issues/39574)), not a claim of current vulnerability freedom. Review tool advisories and requalify pins before expanding trust or changing tuple. Existing Web dev-tool advisory remediation is separate #38, not a dependency for executing this isolated fixture; do not use this harness with untrusted pages or arbitrary commits. OS images, pip transitives and Docker images are not fully content-addressed; versions are recorded where available. The pinned upload-artifact v4 action emits a Node 20 deprecation warning under the runner's forced Node 24 runtime; the observed upload succeeded. Reassess the pin when runner compatibility changes.

The historical fixture used 17 migrations and zero initial Auth users; the W-I2.1 fixture requires the exact 22-version inventory and zero initial users. Two independent actor pairs use local Auth-issued SSR cookies, with one Head membership and one unaffiliated user per pair. A2 enablement and population are fixture-only. One configured production Web build is reused across probes; signed-out layout checks run with no session and browser routes restricted to the local Web origin, rather than the historical empty-config build. Authenticated probes allow only the local Web/API origins and block service workers. No real OAuth, institutional accounts, hosted Supabase, secrets input or deployment. Historical R1 did not freeze/open/finalize; W-I2.1 lifecycle actions are authorized solely in the disposable synthetic fixture.

- Signed-out: four viewport/theme combinations, error alert, keyboard focus, no horizontal overflow, no page exception; successful synthetic login screenshots only.
- Authenticated: anonymous redirect, Head versus ordinary workspace/directory, Settings theme persistence, sign-out and protected-route denial.
- Operational: initial empty event fixture, actual A2 creation, exact persisted audience/Manila schedule, actual checkpoint mutation and exact persisted rule/rate, reload, ordinary route denial, final unfrozen DRAFT. SQL readback is independent from the browser UI. Six retained baseline receipts; additional W-I2.1 lifecycle checks are described below. No broader attendance acceptance.

Raw logs, cookies and credentials remain in a mode-restricted runner temp directory, not artifacts; scripts emit only structured receipts, stage names and fixed signed-out screenshots. No traces or authenticated screenshots. Cleanup bounds termination of the owned Web process group, observes no live process in that group, reaps the direct child and checks TCP port 3100 is no longer listening. It stops local Supabase without backup and checks remaining project containers (volume deletion is not independently verified). It verifies the private directory and temporary fixture are absent and preserves the original nonzero exit when cleanup also fails. A focused runner-local regression exercises an already-exited child, forced termination of a TERM-resistant child, and injected private-directory removal failure with both successful and failing primary operations. Forced runner termination can prevent traps; runner disposal is the final isolation boundary. Artifact retention 7 days; record the GitHub artifact digest and exact run/job when reviewing. Failure stage alone is not a diagnosis; an incomplete run is not acceptance. No visual owner approval, physical device, real OAuth or production readiness implied.

Historical experiments: [signed-out R3](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47775144609), [authenticated](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47783968943), [operational R2](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/47787889931). Initial checkpoint failure cause was not conclusively established. Inspect new execution separately.


## W-I2.1 candidate continuation (DASH-W-I2.1-QA-001)

Binding [owner authorization](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7583252055) and [S00 execution authorization](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7583545316). Historical tuple, run and limitations above are retained as historical evidence, not current qualification.

Fixed candidate tuple: Web `d47e4bedafeb189c376e566e29c188eea4b7e180` / tree `4e8a49e6ce390aaa0d367c211e503896648c3cb4`; Backend `8f0d6a59ba8f69ed8e3155f34238dc4ff12580cd` / tree `f3d90e2a8a0b4a98c131df6fe0d387b5977b579f`. Exact 22 migration versions and zero initial users required. Existing 13 checks plus 12 named W-I2.1 checks (18 operational total). Separate enrolled lifecycle and unenrolled draft, genuine Auth sessions, scoped and revoked actor denials, actual grace UI update/readback, stale token denial and renewed freeze, same-preparation zero completion only when durable count zero, organizer closure/seal/confirmation/finalization, no-reload accounting/header verification, persisted A2 results and 14 elapsed-day publication. Synthetic-only activation; no direct lifecycle DML. No physical camera/OAuth or student portal qualification. Historical symptom reproduction not attempted on old tuple in this mission. See the exact candidate run and separate execution receipt above; no PASS inferred from source.


### W-I2.1 R1 targeted authenticated-probe correction

Binding [S00 authorization](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7584016075). Original candidate run 48530956211/job 149097937011 failed at the authenticated Head identity/affiliation stage (6 PASS, 1 FAIL, 18 NOT_RUN); teardown PASS, original exit 1 preserved. [Original execution receipt](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7583892322). Original artifact 16399216759 digest `a594b06634f9016dbdfc3a92b6b4f7f328214f2ed7c323ca21042a9dcd3921e9` (upload/API agreement, not independently rehashed). The suspected substring-locator ambiguity was source-supported, not a confirmed exact runtime exception or product defect.

The sixth authorized path, `qa/web-acceptance/authenticated.py`, retains original checks, uses exact scoped accessible names and compares both organization and Events hrefs against the existing independent synthetic fixture organization ID. It checks both links are absent for ordinary accounts and emits fixed diagnostic stages, allowlisted exception classes and boolean observations only. No fixture, operational or cleanup changes.

R1 preparation `4a9db41172934f7f5d10f34cdb27e0dfeb844aeb`, workflow-only execution child `6b977e03c989b4eb93c698bc60795bed7fad4aee` / tree `ae8fb01e6ecbfb8803b02d5893f2ef5f012a3cce`; [fresh run 48533430758/job 149106464097](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/48533430758/job/149106464097). Exact application tuple unchanged. The final wrapper restores the identical fixed-tuple main-only dispatch guard; no permanent dispatch execution or merge authority is implied. Consult the terminal run and R1 issue/PR receipt for actual outcomes. No blind retries.


### W-I2.1 R2 — single-submission G06 diagnosis

Binding [S00 authorization](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7584445261). Prior R1 run 48533430758/job 149106464097: QA-F01 corrected, 18 PASS/1 FAIL/6 NOT_RUN; G06 browser AssertionError with unknown exact assertion and durable outcome. Cleanup PASS; artifact 16400865385 digest `306b2fd1117019d26278b282c0c8001cade406a585e5a34ee70c62a9dc1cdfac` (upload/API agreement, not independently rehashed). [Prior receipt](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7584239025).

R2 changes only operational.py plus bootstrap/receipt documentation. Fresh preview and token are compared against independent scoped RPC and known fixture oracle (one regular participant, one required 5000-centavo checkpoint); explicit confirmations retained, one browser click, submit-event observation, no duplicate G06 mutation. Bounded post-attempt DB snapshot readback is independent of UI feedback; validates event/organization scope, finite freeze timestamp and roster timestamps, exact participant/obligation/count/rules/audience, grace 14/revision 2, DRAFT and unopened. Current-page truthful success feedback or matching frozen roster without stale submit/contradictory alert, then persisted UI and identical durable snapshot after reload. Fixed substage and boolean/count receipt only; no raw IDs, timestamps, rows, tokens or DOM. Missing transient feedback is explicitly recorded. G06 failure stops the matrix, no retry; all other named checks unchanged.

R2 preparation `7abf3196dd4981988d9e7f9f02a83ea77e9547fc`, execution C `193ddc1248354f5c18cf11a0926fd979ebd1aae7` / tree `35ebeb3bbdb911aea3ca891bb192ff719509a974`; [run 48536518076/job 149117181393](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/48536518076/job/149117181393). Exact application tuple unchanged. Permanent wrapper restored byte-for-byte, dispatch NOT_RUN. Consult terminal run and issue/PR receipt for actual results; no implied acceptance or merge authority.

### W-I2.2 — Student Portal qualification

[Approved plan](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7600280116) and [execution release](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/35#issuecomment-7600402850). Exact Web 50447bb68c168c5c0fda30d03b732010d53e2fea / tree c3d3a72c78cd93ee0eb00cae02b7786f31d36f5c; Backend unchanged. Retain all 25 previous checks and four cleanup regressions, then independent student fixture mode and 22 named S01–S22 checks. D-QA-01 is an explicitly artificial projection clock on one disposable event only; genuine initial publication verified before alteration, named guards restored before RPC, exact original rows restored in finally, no claim of coherent historical chronology or natural elapsed time. No raw student IDs, reason, tokens, cookies, private logs/screenshots or traces in artifacts. Single C attempt, no retry, final main-only fixed tuple guard. See execution receipt for actual outcomes.

S22 list/detail/eligible-form responsive and keyboard observations are collected before mutation/aging, then finalized with the full browser exception boundary. S08 no server-side fan-out claim beyond source inspection and bounded own RPC/list rendering. A stale client submission in S13 must be distinguished by actual action POST observation and unchanged rows; no inference from hidden UI alone. Retain original failure status on invalid receipt and quarantine malformed output. Tool review: upstream Playwright and Supabase CLI security pages and release notes inspected; pinned browser is older than current and no vulnerability-free claim is made. Restrict to trusted fixed source and loopback synthetic accounts, no untrusted web content or secrets; no tool pin expansion.
