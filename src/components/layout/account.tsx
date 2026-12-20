import Link from "next/link";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { StaffInvitationRefresh } from "@/features/officer-invitations/activation-refresh";
import type { AccountIdentity } from "@/lib/account-identity";
import { IdentityLinkForm } from "./identity-link-form";
import { Icon } from "./icon";

export function Account({ identity, email, initials }: {
  identity?: AccountIdentity | null; email: string; initials: string;
}) {
  const student = identity?.student;
  return <div className="dash-account space-y-4">
    <div className="flex items-center gap-3"><span className="dash-avatar">{initials}</span>
      <div>{student && <strong>{student.full_name}</strong>}<p className="text-sm text-dash-muted">{email}</p></div>
    </div>
    <div className="flex flex-wrap gap-2">
      <span className="dash-pill bg-dash-success-bg text-dash-success-fg"><Icon name="shield" />Verified HNU account</span>
      {student && <span className="dash-pill"><Icon name="checkCircle" />Student ID linked</span>}
    </div>
    {!identity ? <p role="alert">Account details unavailable. <Link className="underline" href="/">Retry on Home</Link></p> :
      <>
        {student ? <p className="text-sm">Student ID: {student.student_id} · {student.program_code} · Year {student.year_level}</p> :
          <div className="text-sm">Student identity not linked. Linking is checked automatically at sign-in.
            <IdentityLinkForm key={identity.actor} actor={identity.actor} />
          </div>}
        {identity.platformAdmin && <p>Platform administrator</p>}
        <div><h3 className="dash-label">Organizations ({identity.affiliations.length})</h3>
          {identity.affiliations.length === 0 && <p className="text-sm">No active organization affiliations.</p>}
          {identity.affiliations.map(a => <div key={a.organization_id} className="flex items-center justify-between gap-2 border-b border-dash-border py-3 text-sm font-medium">
            <span>{a.name ?? "Organization name unavailable"}</span><span className="dash-pill">{a.role === "leader" ? "Head" : "Staff"}</span>
          </div>)}
        </div>
        <StaffInvitationRefresh key={identity.actor} actor={identity.actor} />
      </>}
    <SignOutButton />
  </div>;
}
