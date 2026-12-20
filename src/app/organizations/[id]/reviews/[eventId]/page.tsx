import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import {notFound} from "next/navigation";
import {AppShell} from "@/components/layout/app-shell";
import {isUuid as uuid} from "@/app/organizations/[id]/validation";
import {reviewAccess,sameActor} from "@/features/attendance-review/server";
import {RecoveryLink} from "@/features/attendance-review/views";
import {DecisionRefreshBoundary} from "@/features/attendance-review/recovery-form";
export const dynamic="force-dynamic";
import {readCases,readCase,readAdministrativeLock,readEscalation} from "@/features/attendance-review/server";
import {Cases,CaseDetail,reviewRoot,reviewEventRoot} from "@/features/attendance-review/views";
import {offset} from "@/features/attendance-review/contract";
export default async function EventReviewPage({params,searchParams}:{params:Promise<{id:string;eventId:string}>;searchParams?:Promise<Record<string,string|string[]|undefined>>}){
  const p=await params,org=p.id.toLowerCase(),event=p.eventId.toLowerCase(),q=await searchParams??{},page=offset(q.offset);
  if(!uuid(org)||!uuid(event)||page===null||q.case!==undefined&&!uuid(q.case))notFound();
  const c=await reviewAccess(),student=c?.identity.student?.student_id;
  if(!c||!student)return <main role="alert" className="p-6">Dispute review unavailable for this account. <Link href="/events/recovery">Request recovery</Link></main>;
  const detail=typeof q.case==="string"?await readCase(c,org,event,q.case.toLowerCase()):null;
  const list=q.case===undefined?await readCases(c,org,event,page):null;
  const lock=detail?await readAdministrativeLock(c,event,detail.item.attendance.original.dispute_deadline):null;
  const fence=detail&&detail.item.dispute.revision===2?await readEscalation(c,org,event,detail.item.dispute.dispute_id):null;
  if(!await sameActor(c,true))return <main role="alert" className="p-6">Dispute review unavailable. Account scope changed.</main>;
  return <AppShell org={org} identity={await shellIdentity(c.session, c.identity)} userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-5xl space-y-5">
    <nav className="flex flex-wrap gap-4"><Link className="underline" href={reviewRoot(org)}>Ordinary review events</Link><Link className="underline" href={"/organizations/"+org+"/events"}>Organization events</Link><RecoveryLink/></nav>
    <h2 className="text-2xl font-bold">{detail?.binding.title??list?.binding.title??"Attendance dispute review"}</h2>
    {q.case!==undefined?<><Link className="underline" href={reviewEventRoot(org,event)}>Back to visible disputes</Link>
      <DecisionRefreshBoundary key={[c.session.actor,student,org,event,q.case].join(":")} decisions={detail?.item.dispute.decisions??null}>
        {detail?<CaseDetail org={org} event={event} actor={c.session.actor} student={student} item={detail.item} token={detail.token} lock={lock} fence={fence}/>:<p role="alert">Dispute unavailable. If recovering an earlier request, use request recovery; current visibility is not a receipt.</p>}
      </DecisionRefreshBoundary></>:
      <Cases org={org} event={event} items={list?.items??null} offset={page}/>}
  </div></AppShell>;
}
