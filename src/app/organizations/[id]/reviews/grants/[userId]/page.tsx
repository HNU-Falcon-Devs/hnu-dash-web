import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import {notFound} from "next/navigation";
import {AppShell} from "@/components/layout/app-shell";
import {isUuid as uuid} from "@/app/organizations/[id]/validation";
import {reviewAccess,sameActor} from "@/features/attendance-review/server";
import {RecoveryLink} from "@/features/attendance-review/views";
export const dynamic="force-dynamic";
import {readMember,readGrant} from "@/features/attendance-review/server";
import {GrantPanel} from "@/features/attendance-review/views";
export default async function ReviewGrantPage({params}:{params:Promise<{id:string;userId:string}>}){
  const p=await params,org=p.id.toLowerCase(),user=p.userId.toLowerCase();
  if(!uuid(org)||!uuid(user))notFound();
  const c=await reviewAccess();
  if(!c)return <main role="alert" className="p-6">Review delegation unavailable. <Link href="/events/recovery">Request recovery</Link></main>;
  const g=await readGrant(c,org,user),member=g?await readMember(c,org,user):null;
  if(!await sameActor(c))return <main role="alert" className="p-6">Review delegation unavailable. Account scope changed.</main>;
  return <AppShell org={org} identity={await shellIdentity(c.session, c.identity)} userEmail={c.session.email} activePath="/organizations"><div className="mx-auto max-w-3xl space-y-5">
    <Link className="underline" href={"/organizations/"+org}>Back to organization members</Link>
    <h2 className="text-2xl font-bold">Review grant management</h2><RecoveryLink/>
    {g&&member&&g.membership_revision===member.revision?<GrantPanel context={c} org={org} user={user} member={member} grant={g}/>:<p role="alert">Review delegation unavailable for this account or member. Reload authoritative state.</p>}
  </div></AppShell>;
}
