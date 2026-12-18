import Link from 'next/link';
import type { AccountIdentity } from '@/lib/account-identity';
import { IdentityLinkForm } from './identity-link-form';
import { StaffInvitationRefresh } from '@/features/officer-invitations/activation-refresh';

export function WorkspaceView({ identity }: { identity?: AccountIdentity | null }) {
  return (
    <div id="dashboard" className="mx-auto max-w-[55rem] space-y-6 lg:py-6">
      <div>
        <h2 className="text-[1.75rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem]">Attendance workspace</h2>
        <p className="mt-2 text-sm leading-6 text-dash-muted sm:text-base">View your own attendance or work within your organization&apos;s permitted scope.</p>
      </div>
      <p className="flex items-start gap-3 rounded-lg bg-dash-warning-bg p-4 text-sm leading-5 text-dash-warning-fg">
        <svg className="size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z M12 9v5 M12 17h.01" /></svg>
        <span>Closed alpha. Simulated attendance only. Not approved for institutional attendance.</span>
      </p>
      {identity !== undefined && (
        <section aria-labelledby="account-identity" className="space-y-3 rounded-lg border border-dash-border bg-dash-surface p-4 sm:p-6">
          <h3 id="account-identity" className="text-lg font-semibold">Your account</h3>
          {identity === null ? (
            <p role="alert" className="text-sm text-dash-muted">Account details unavailable. <Link href="/" className="underline dash-focus">Retry</Link>. Existing scoped routes remain available.</p>
          ) : (
            <>
              {identity.student ? (
                <div className="space-y-1 break-words">
                  <p className="font-medium">{identity.student.full_name}</p>
                  <p className="text-sm text-dash-muted">Student ID: {identity.student.student_id} · {identity.student.program_code} · Year {identity.student.year_level}</p>
                  <Link className="dash-focus inline-flex min-h-10 items-center text-sm font-semibold text-dash-secondary underline" href="/attendance">View my published attendance</Link>
                </div>
              ) : (
                <div>
                  <p className="text-sm text-dash-muted">Student identity not linked. Linking is checked automatically at sign-in. If your roster record was added later or the check could not complete, you can recheck here. Your verified HNU account and any separately assigned organization permissions remain available.</p>
                  <IdentityLinkForm key={identity.actor} actor={identity.actor} />
                </div>
              )}
              <StaffInvitationRefresh key={identity.actor} actor={identity.actor} />
              {identity.platformAdmin && <p className="text-sm font-medium">Platform administrator</p>}
              <h4 className="text-sm font-semibold">Organization affiliations</h4>
              {identity.affiliations.length ? (
                <ul className="space-y-2 text-sm">
                  {identity.affiliations.map(affiliation => (
                    <li key={affiliation.organization_id} className="flex flex-wrap items-baseline gap-x-2 break-words">
                      {affiliation.name ? <Link className="dash-focus underline text-dash-secondary" href={`/organizations/${affiliation.organization_id}`}>{affiliation.name}</Link> : <span>Organization name unavailable</span>}
                      <span className="text-dash-muted">— {affiliation.role === "leader" ? "Organization Head" : "Officer (Staff)"}</span>
                      {affiliation.name&&<Link className="dash-focus underline text-dash-secondary" href={`/organizations/${affiliation.organization_id}/events`}>Events for {affiliation.name}</Link>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-dash-muted">No active organization affiliations.</p>}
            </>
          )}
        </section>
      )}
      <div className="divide-y divide-dash-border rounded-[10px] border border-dash-border bg-dash-surface px-4 sm:px-6">
        <section aria-labelledby="workspace-events" className="flex flex-col gap-4 py-6 min-[72rem]:flex-row min-[72rem]:items-center min-[72rem]:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-dash-brand-soft text-dash-brand-text sm:flex" aria-hidden="true">
              <svg className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18 M8 3v4 M16 3v4" /></svg>
            </span>
            <div className="min-w-0">
              <h3 id="workspace-events" className="text-xl font-semibold leading-7">Events</h3>
              <p className="mt-2 max-w-[46ch] text-sm leading-6 text-dash-muted">Choose an organization to view its events and available management actions.</p>
            </div>
          </div>
          <Link href="/events" className="dash-focus inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-dash-control bg-dash-primary px-4 py-2 text-sm font-semibold text-dash-on-primary hover:underline underline-offset-4 min-[72rem]:self-center">
            Open events <span aria-hidden="true">→</span>
          </Link>
        </section>
        <section aria-labelledby="workspace-organizations" className="flex flex-col gap-4 py-6 min-[72rem]:flex-row min-[72rem]:items-center min-[72rem]:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-dash-elevated text-dash-muted sm:flex" aria-hidden="true">
              <svg className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 7h.01 M15 7h.01 M9 11h.01 M15 11h.01 M10 21v-5h4v5" /></svg>
            </span>
            <div className="min-w-0">
              <h3 id="workspace-organizations" className="text-lg font-semibold leading-7">Organizations</h3>
              <p className="mt-2 text-sm leading-6 text-dash-muted">Browse organizations visible to your account and available membership details.</p>
            </div>
          </div>
          <Link href="/organizations" className="dash-focus inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-lg py-2 text-sm font-semibold text-dash-secondary underline underline-offset-4 min-[72rem]:self-center">
            Open organizations <span aria-hidden="true">→</span>
          </Link>
        </section>
      </div>
    </div>
  );
}
