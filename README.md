# HNU DASH Web

HNU DASH Web is the Next.js workspace for Holy Name University event attendance. Authorized organizers configure events, assign Staff and review evidence. Linked students can view their own published results and submit eligible disputes. The Android app collects scans, and the Backend determines permissions, reconciliation and results.

**Hosted closed alpha (2026-12-15):** [Activation accepted](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/issues/24#issuecomment-7731517065) with Google-only admission for five consenting verified HNU accounts. Organization roles and student bindings are assigned separately. The stable Web deployment is at `https://hnu-dash-dev.vercel.app`. Protected previews omit the hosted Supabase configuration, and reviewed main merges deploy automatically. [Participant testing is paused](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/issues/24#issuecomment-7731581718). Use simulated attendance and financial amounts only. Institutional release remains separately gated.

**Historical status (2026-11-26):** Synthetic event management, online collection, prototype finalization and offline capture/reconciliation are implemented across the three repositories. Web M4.4 is merged and [post-merge CI](https://github.com/HNU-Falcon-Devs/hnu-dash-web/actions/runs/45547176906) passed 360 tests. [M4.5A acceptance](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/issues/19#issuecomment-7180150336) passed bounded synthetic browser/RPC/database offline integration across separate live and historical fixtures. Physical-device QA and institutional approval for official attendance remain open.

## What this app is for

Web provides role-scoped workspaces for administrators, organizers, authorized reviewers and linked students.

- [HNU DASH Backend](https://github.com/HNU-Falcon-Devs/hnu-dash-backend) manages the trusted records, permissions, and attendance results.
- [HNU DASH Mobile](https://github.com/HNU-Falcon-Devs/hnu-dash-mobile) implements synthetic online and offline QR capture, encrypted queued evidence, explicit upload and Staff preparation completion. The current offline device workflow has not been physically accepted.

## Current status

- Google OAuth with Supabase SSR sessions, verified identity onboarding, and scoped organization and delegated Staff management.
- Event and checkpoint setup, CSV identity import, frozen rosters, event Staff assignment, activation and coverage. Registered A2 events include obligation rules, preview and freeze, offline reconciliation, finalization and publication grace.
- Caller-scoped student attendance, eligible disputes and own settlement history. Authorized operations desks support dispute review, lock, clearance, recording external settlement and scoped audit reporting.

The hosted workflow is limited to the accepted closed alpha. Institutional approval, real attendance and financial policy, privacy and retention, operational recovery and physical Android qualification remain open. See the [Web architecture](docs/architecture.md).

**Historical bounded QA:** M2.6 Part B validated actual synthetic Web Server Actions and Backend authorization. [Mobile #7](https://github.com/HNU-Falcon-Devs/hnu-dash-mobile/issues/7#issuecomment-7110814051) subsequently accepted bounded synthetic online Android integration on its recorded revision; [Web #24](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/24#issuecomment-7135489451) accepted the online browser/RPC lifecycle. The actual CSV picker/preview passed [bounded synthetic browser integration](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/16#issuecomment-7197146159) ([Web #16](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/16), closed 2026-11-27); real Google OAuth has an owner-observed HNU happy path but remaining provider/negative-path acceptance ([Web #17](https://github.com/HNU-Falcon-Devs/hnu-dash-web/issues/17)). Device security gaps remain [Mobile #13](https://github.com/HNU-Falcon-Devs/hnu-dash-mobile/issues/13). None of these historical results establish current offline integration or pilot readiness.

Read the [historical M2.6 QA status](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/blob/main/docs/qa/m2-6-integration-status.md) and linked issue adjudications for boundaries. The organizer Operations route consumes Backend-owned finalization and offline reconciliation contracts; see [Web architecture](docs/architecture.md). [M4.5A acceptance](https://github.com/HNU-Falcon-Devs/hnu-dash-backend/issues/19#issuecomment-7180150336) records the bounded offline integration evidence; no real data, hosted deployment or institutional acceptance is implied.

## Developer setup

Requires Node.js 24 and npm compatible with the committed lockfile. Run from the repository root:

```bash
npm ci
npm run dev
```

Open <http://localhost:3000>.

## Validation

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Authentication requires public Supabase project configuration in a local ignored `.env.local` file. See [Google OAuth setup](docs/authentication.md). No service-role keys or Google client secrets belong in browser variables.
