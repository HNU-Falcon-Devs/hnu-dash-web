import Link from "next/link";
import {notFound} from "next/navigation";
import {AppShell} from "@/components/layout/app-shell";
import {isUuid as uuid} from "@/app/organizations/[id]/validation";
import {reviewAccess,sameActor} from "@/features/attendance-review/server";
import {RecoveryLink} from "@/features/attendance-review/views";
export const dynamic="force-dynamic";
import {readEvents} from "@/features/attendance-review/server";
import {ReviewEvents} from "@/features/attendance-review/views";
import {offset} from "@/features/attendance-review/contract";
export default async function ReviewPage({params,searchParams}:{params:Promise<{id:string}>;searchParams?:Promise<Record<string,string|string[]|undefined>>}){
  const org=(await params).id.toLowerCase(),page=offset((await searchParams??{}).offset);
  if(!uuid(org)||page===null)notFound();
  const c=await reviewAccess();
  if(!c)return <main role="alert" className="p-6">Review workspace unavailable. Verify your account. <Link href="/login">Sign in</Link></main>;
  const list=await readEvents(c,org,page);
  if(!await sameActor(c,!!c.identity.student))return <main role="alert" className="p-6">Review scope changed.</main>;
  return <AppShell userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-5xl space-y-5">
    <Link className="underline" href={"/organizations/"+org+"/events"}>Back to organization events</Link>
    <h2 className="text-2xl font-bold">Attendance review</h2>
    <RecoveryLink/>
    <ReviewEvents org={org} items={list?.items??null} offset={page}/>
  </div></AppShell>;
}
