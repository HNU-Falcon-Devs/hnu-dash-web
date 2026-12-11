# Web Repository Architecture

## Purpose

This repository owns only the HNU DASH Next.js frontend. The frontend implements synthetic development workflows for Google OAuth, organization and membership management, events and checkpoints, roster import and freezing, Staff assignment, activation, organizer coverage, prototype finalization and offline reconciliation. W-I2.1 consumes A4.1 publication-grace configuration for enrolled A2 events. W-I2.2 adds caller-scoped student self-view and dispute submission, including original/effective results, administrative lock and external settlement reads. Officer adjudication, lock/clearance/settlement mutations and reporting remain deferred.

## Boundaries

```text
HNU DASH Web  -> consumes approved Backend contracts
HNU Backend  -> separate authoritative Supabase/PostgreSQL project
HNU Mobile   -> separate Flutter attendance-collection project
```

### Web

Web owns frontend pages, reusable components, responsive layout, theme and design tokens, and frontend tests and build configuration. UI navigation may reserve space for future areas, but must not simulate authority, persistence, reconciliation, or production data.

### Backend

The separate backend project owns PostgreSQL schemas, migrations, row-level security, authorization, validation, mutation logic, synchronization, reconciliation, and authoritative records. This repository must not invent that contract.

The backend repository owns the approved [Milestone 1 Web integration contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/main/docs/integration/milestone-1-web.md). Historical Backend PR #2 was closed and superseded; it is not an implementation or deployment contract. See the [canonical integration contracts](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/tree/main/docs/integration) for subsequent milestones. Web must not independently invent operations or authorization rules.

### Mobile

The separate Flutter project owns QR attendance collection and offline mobile behavior. The web application does not scan attendance.

## Authentication

**Approved:** Google OAuth for verified `@hnu.edu.ph` Workspace accounts through Supabase Auth, with Backend enforcement via `restrict_hnu_signup`, `hnu_verified_user`, and RLS. HNU MIS is independent. Roles/permissions and student-ID binding are Backend-controlled; no signup self-privilege or student-ID claims. See [authentication setup](authentication.md).


## M4.4 organizer offline reconciliation (synthetic only)

The existing Operations route consumes the pinned [M4.1](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/7475aa4e64be57f36399bbaa2166a00700f0abb5/docs/integration/milestone-4-part-1-offline-evidence.md) and [M4.2](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/7475aa4e64be57f36399bbaa2166a00700f0abb5/docs/integration/milestone-4-part-2-offline-reconciliation.md) contracts. Online-only remains the default. DRAFT opt-in is irreversible; no upload before approved Mobile preparation or after the server cutoff. Known preparations are not devices or proof of completeness. The manager explicitly seals, accounts for losses, adjudicates individual claims with exact reasons, confirms reconciliation and separately finalizes. Manager reads and writes use the verified cookie-bound session, organization association, live authorization and bounded RPC pages; no direct claim tables. Reload after unconfirmed writes; identical immutable requests are replay-safe at Backend, conflicting decisions are not. No hosted migration or institutional authorization is implied. [M4.5A acceptance](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/issues/19#issuecomment-7180150336) establishes bounded synthetic Web–authenticated Staff RPC–PostgreSQL integration across separate live pre-cutoff and historical post-cutoff fixtures. Physical offline Android QA remains outstanding ([Mobile #13](https://github.com/HNU-Falcon-Devs/hnu-dash-mobile/issues/13)); CSV browser acceptance passed [bounded synthetic integration](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/16#issuecomment-7197146159) (Web #16 closed 2026-11-27); remaining real OAuth acceptance is tracked in [Web #17](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/17).

## Verified membership onboarding (synthetic only)

Membership management consumes the [pinned Backend contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/07055c9ef6bdc531990b0ca403c061ee8aae27c6/docs/integration/verified-membership-onboarding.md). Administrators review exact organization/email/role before preparing a signed intent. Unknown assignment outcomes retain the exact intent only in component memory; retry is deliberate and uses the original payload. Lost or expired intents require authorized reconciliation before new confirmation. Historical receipts are not current entitlements. Membership edits use decimal-string revisions and explicit confirmation; refresh and review after conflict/unknown outcomes, never auto-retry with a newer revision. No legacy direct membership writes, directory or client authority. Coordinated Backend/Web integration and owner cutover approval are required; production identity, retention, secret/restore and side-channel gates remain open.

## A1a identity consumer (synthetic only)

Consumes the [accepted A1a contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/10fc0341d204b63030ac9cbed6668d5fc4cc7176/docs/integration/student-identity-a1a.md). The existing admin CSV flow now requires five exact fields including institutional_email and calls import_student_identities only. Existing student IDs and batch bounds are preserved; duplicate normalized emails and malformed batches are rejected before submission, Backend conflicts are atomic, and no legacy import fallback is attempted. Home reads my_account_identity with no arguments, validates caller and response, and uses existing scoped organizations reads only for affiliation display names. The verified OAuth callback calls onboard_student_identity once per successful exchange with no target, after comparing the exchanged and current account and rechecking the same cookie-backed client. The automatic attempt uses a five-second RPC abort signal and never publishes identity data from its response. Home remains read-only. A bounded deliberate recheck is available for unconfirmed links; its form actor is a stale-session fence, not authority. Identity mutations require TLS or an explicit synthetic loopback endpoint. Link errors are nonfatal to a still-verified session. An unlinked identity does not remove independently granted roles or access to existing routes. Identity details are not cached or persisted by Web. No direct profiles reads, rebind, delegated membership changes, new student attendance routes, hosted migration or real data. Coordinate Backend A1a migration before consumer rollout; old four-field Backend RPC remains for non-identity maintenance. Actual Auth uniqueness/OAuth and institutional qualification remain release gates.

## A1b delegated officer management (synthetic only)

Consumes the [accepted A1b contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/2d9703fd2d79f1e8e3a664b0075b16387c2f21f9/docs/integration/verified-membership-onboarding.md). Existing organization detail uses one verified cookie-backed actor and existing RLS reads. Admin controls retain v1; an active Head of an active organization may assign or toggle ordinary Staff only via the v2 Head RPCs. Actor, organization, authority mode and Head revision fence forms and dispatch; Backend remains sole authority. No cross-mode fallback or new target directory. Exact unknown signed intents remain in component memory only; loss of scope/tenure or reload requires authorized reconciliation before a new request. Staff transitions revoke scanner assignment periods; restoration requires fresh assignment and does not erase pending evidence. UUID-only member display remains a limitation pending a separate approved identity-display contract. A1c automatic onboarding, roster and event workflows unchanged; integrated synthetic acceptance and institutional qualification outstanding.

## A2 W1 setup (synthetic only)

Consumes the pinned [Backend A2 contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/293fa514b13a8a6ebb00dc8c5325d5c51a5b0b2d/docs/integration/attendance-obligations-a2.md). Registered policy 2 has independent obligation versions: historical routes retain policy=2; A2 uses policy=2&obligation=2. Explicit discriminator selects only matching RPCs, never fallback. Scoped organization population is read by managers and replaced only by administrators; nonempty population and canonical category audiences gate new setup. Checkpoint required/optional flags and integer centavo rates are configured separately for regular/officer categories. Server preview token binds paginated participant and unresolved officer reads and explicit freeze; no token or student roster is persisted locally. Stale preview requires reload and deliberate reconfirmation. Shared Staff, opening, closure, seal, loss accounting and reconciliation remain available; W2 consumes the version-specific A2 coverage, finalization and result RPCs with shared reconciliation gates. Frozen category rules and roster count validate returned evidence and page lengths. Backend original amounts are formatted as exact PHP centavos; no local assessment or settlement. A2 finalization retains the original validated receipt and exact pending intent for recovery. Separate calls remain non-atomic. Creation recovery shares the existing actor/org storage key across versions so unresolved requests cannot silently change payload or version. No activation, institutional policy, local assessment, conversion, deployment or real data.

## W-I2.1 operational integration (synthetic only)

Consumes the [pinned A4.1 contract](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/8f0d6a59ba8f69ed8e3155f34238dc4ff12580cd/docs/integration/attendance-publication-a4-1.md). Grace configuration is available only through scoped Backend reads and explicit revision-bound changes to editable, unfrozen A2 drafts. Preview and freeze require the reviewed grace and Backend preview token; no default is inferred from unavailable configuration. Finalization is not evidence of student publication or administrative lock, and original assessment is not settlement. The Events picker retains RLS-visible organizations and displays verified account affiliations without granting authority. Operations header and preparation accounting consume the registered organizer's validated refreshed evidence, matching exact event and preparation scope; unavailable or off-page evidence remains unknown. No local QA changes or institutional activation are implied.


## W-I2.2 student portal (synthetic only)

`/attendance` and `/attendance/[eventId]` use the existing verified account identity and Backend's A4.2 own effective projections (original A4.1 result preserved). List uses bounded stable offset pagination, detail reads administrative status and own A4.4 settlement only when locked; settlement history uses bounded exclusive revision cursors. Separate calls are not an atomic snapshot. No direct student/event table selector, aggregate, provisional result, payment processing or officer action. A4.3 clearance changes are reflected in effective slot disposition/revision. The Backend remains the sole authority for scope, admission and deadlines.

The explicit dispute form retains one exact request UUID and raw reason in same-tab sessionStorage scoped to actor, linked student, event and checkpoint. Do not include sensitive document/evidence content. It persists before dispatch; unknown results retain the original payload, never auto-retry or substitute a new UUID. Initial definitive rejection permits a new explicit intent only after reload; later rejection cannot establish the earlier outcome. Current identity and own projection are checked before and after mutation; confirmed receipt is matched with current own dispute history, not an optimistic verdict. Same-tab recovery is not durable across browser/tab storage loss or concurrent tabs; Backend slot uniqueness remains authoritative. No appeal endpoint.

Contracts pinned at Backend 8f0d6a59ba8f69ed8e3155f34238dc4ff12580cd: A4.1 publication, A4.2 disputes, A4.3 lock/clearance, A4.4 settlement integration docs and SQL. Registered browser QA guard retains its historical tuple; new W-I2.2 browser acceptance requires separately authorized synthetic fixture and tuple adaptation. No institutional release, A2-only creation cutover, provider, privacy or operational gate is waived.
