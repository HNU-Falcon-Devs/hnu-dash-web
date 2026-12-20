import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import {notFound} from "next/navigation";
import {AppShell} from "@/components/layout/app-shell";
import {isUuid as uuid} from "@/app/organizations/[id]/validation";
import {reviewAccess,sameActor} from "@/features/attendance-review/server";
import {RecoveryLink} from "@/features/attendance-review/views";
export const dynamic="force-dynamic";
import {lockAuthority,readAdministrativeLock} from "@/features/attendance-review/server";
import {RecoveryForm,type Choice} from "@/features/attendance-review/recovery-form";
import {formatManila} from "@/app/organizations/[id]/events/validation";
export default async function LockPage({params}:{params:Promise<{id:string;eventId:string}>}){
  const p=await params,org=p.id.toLowerCase(),event=p.eventId.toLowerCase();
  if(!uuid(org)||!uuid(event))notFound();
  const c=await reviewAccess();
  if(!c)return <main role="alert" className="p-6">Administrative lock unavailable. <Link href="/events/recovery">Request recovery</Link></main>;
  const token=await lockAuthority(c,org,event),lock=token?await readAdministrativeLock(c,event):null;
  if(!await sameActor(c))return <main role="alert" className="p-6">Administrative lock unavailable. Account scope changed.</main>;
  const choices:Choice[]=token&&lock?.status==="UNLOCKED"?[{label:"Permanently lock this event",draft:{kind:"lock",actor:c.session.actor,org,event,token}}]:[];
  return <AppShell org={org} identity={await shellIdentity(c.session, c.identity)} userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-3xl space-y-5">
    <Link className="underline" href={"/organizations/"+org+"/events"}>Back to organization events</Link>
    <h2 className="text-2xl font-bold">Administrative lock</h2><RecoveryLink/>
    {!lock?<p role="alert">Administrative lock unavailable for this account or event. No lock state is assumed.</p>:<>
      <p className="break-all">Event: {event}</p><p>Capture state: FINALIZED</p><p>Administrative status: {lock.status}</p>
      <p>Dispute deadline: {formatManila(lock.dispute_deadline)}</p>
      {lock.locked_at&&<p>Locked at: {formatManila(lock.locked_at)}</p>}
      <p>Only the current owning Head or platform administrator may lock. The Backend checks its own clock and all unresolved disputes; a scoped review page is not evidence of zero unresolved cases. Unused escalation opportunities close at lock.</p>
      <RecoveryForm key={[c.session.actor,org,event,token,lock.status].join(":")} actor={c.session.actor} student={c.identity.student?.student_id??null} choices={choices}/>
    </>}
  </div></AppShell>;
}
