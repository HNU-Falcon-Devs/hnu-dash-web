import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import {AppShell} from "@/components/layout/app-shell";
import {reviewAccess,sameActor} from "@/features/attendance-review/server";
import {RecoveryForm} from "@/features/attendance-review/recovery-form";
export const dynamic="force-dynamic";
export default async function ReviewRecoveryPage(){
  const c=await reviewAccess();
  if(!c||!await sameActor(c,!!c.identity.student))return <main role="alert" className="p-6">Request recovery unavailable. Verify the original account. <Link href="/login">Sign in</Link></main>;
  const student=c.identity.student?.student_id??null;
  return <AppShell identity={await shellIdentity(c.session, c.identity)} userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-3xl space-y-5">
    <Link className="underline" href="/events">Back to events</Link>
    <h2 className="text-2xl font-bold">Recover review or lock request</h2>
    <p>Recovery uses the original request, not a fresh decision or lock. The Backend checks current identity and authority even if the original case is no longer visible.</p>
    <RecoveryForm key={c.session.actor+":"+student} actor={c.session.actor} student={student} recoveryOnly/>
  </div></AppShell>;
}
