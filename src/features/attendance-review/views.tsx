import Link from "next/link";
import {Card,CardHeader,CardTitle,CardContent} from "@/components/ui/card";
import {formatManila} from "@/app/organizations/[id]/events/validation";
import {RecoveryForm,type Choice} from "./recovery-form";
import {PAGE,type Grant,type ReviewItem,type ReviewEvent,type Escalation,type Lock} from "./contract";
import type {Context} from "./server";

export const reviewRoot=(org:string)=>"/organizations/"+org+"/reviews";
export const reviewEventRoot=(org:string,event:string)=>reviewRoot(org)+"/"+event;
const hrefClass="underline text-dash-secondary dash-focus";
const money=(n:number)=>new Intl.NumberFormat("en-PH",{style:"currency",currency:"PHP"}).format(n/100);
export function Pager({root,offset,more}:{root:string;offset:number;more:boolean}){
  return <nav aria-label="Review pagination" className="flex flex-wrap gap-4">
    {offset>0&&<Link className={hrefClass} href={root+"?offset="+(offset-PAGE)}>Previous page</Link>}
    {more&&offset+PAGE<=2147483647&&<Link className={hrefClass} href={root+"?offset="+(offset+PAGE)}>Next page</Link>}
  </nav>;
}
export function RecoveryLink(){return <Link className={hrefClass} href="/events/recovery">Recover an unresolved review or lock request</Link>;}
export function ReviewEvents({org,items,offset}:{org:string;items:ReviewEvent[]|null;offset:number}){
  return <Card><CardHeader><CardTitle>Ordinary review events</CardTitle></CardHeader><CardContent className="space-y-3">
    {!items?<p role="status">Ordinary review discovery is unavailable for this account or organization. Managers may use existing A2 event management links for separate Admin or lock authority.</p>:
      items.length===0?<p>No published events on this authorized page.</p>:<ul className="divide-y divide-dash-control">
        {items.slice(0,PAGE).map(e=><li className="py-3" key={e.event_id}><Link className={hrefClass} href={reviewEventRoot(org,e.event_id)}>{e.title}</Link>
          <p>Capture: FINALIZED · Administrative status: {e.administrative_state}</p><p>Published {formatManila(e.published_at)} · Dispute deadline {formatManila(e.dispute_deadline)}</p></li>)}
      </ul>}
    {items&&<Pager root={reviewRoot(org)} offset={offset} more={items.length>PAGE}/>}
    <p className="text-sm text-dash-muted">Review delegation is independent of event scanning assignments. Pages are separate Backend snapshots.</p>
  </CardContent></Card>;
}
export function Cases({org,event,items,offset}:{org:string;event:string;items:ReviewItem[]|null;offset:number}){
  const root=reviewEventRoot(org,event);
  return <Card><CardHeader><CardTitle>Disputes visible to your current authority</CardTitle></CardHeader><CardContent className="space-y-3">
    {!items?<p role="alert">Disputes are unavailable. No case count or absence is assumed.</p>:items.length===0?<p>No visible disputes on this authorized page.</p>:
      <ul className="divide-y divide-dash-control">{items.slice(0,PAGE).map(x=><li key={x.dispute.dispute_id} className="py-3">
        <Link className={hrefClass} href={root+"?case="+x.dispute.dispute_id}>Student {x.student} · {x.slot.checkpoint_label}</Link>
        <p>{x.dispute.status.replaceAll("_"," ")} · Revision {x.dispute.revision} · {formatManila(x.dispute.submitted_at)}</p>
      </li>)}</ul>}
    {items&&<Pager root={root} offset={offset} more={items.length>PAGE}/>}
    <p className="text-sm text-dash-muted">This is a scoped non-self page, not the count of all unresolved disputes. Administrative lock is evaluated independently by the Backend.</p>
  </CardContent></Card>;
}
export function CaseDetail({org,event,actor,student,item,token,lock,fence}:{org:string;event:string;actor:string;student:string;item:ReviewItem;token:string;lock:Lock|null;fence:Escalation|null}){
  const d=item.dispute,o=item.attendance.original,e=item.attendance.effective;
  const choices:Choice[]=[];
  if(lock?.status==="UNLOCKED"){
    const base={kind:"decision" as const,actor,student,org,event,dispute:d.dispute_id,outcome:"REJECTED" as const,evidence:false};
    if(d.revision===1&&d.status==="SUBMITTED")choices.push({label:token==="admin"?"Exceptional Admin first-instance decision":"Ordinary dispute decision",draft:{...base,token,revision:1,escalation:false}});
    if(d.revision===2&&d.status==="REJECTED"&&d.decisions[0]?.authority!=="admin"&&fence?.eligible&&fence.revision===2&&fence.escalation_authority_token==="admin")
      choices.push({label:"Administrative escalation of ordinary rejection",draft:{...base,token:fence.escalation_authority_token,revision:2,escalation:true}});
  }
  return <div className="space-y-4">
    <Card><CardHeader><CardTitle>Dispute · Student {item.student}</CardTitle></CardHeader><CardContent className="space-y-3">
      <p>Checkpoint: {item.slot.checkpoint_label} ({item.slot.checkpoint_direction}) · Original missed assessment {money(item.slot.missed_centavos)}</p>
      <p>Original published status: {o.status} · {money(o.assessed_centavos)} original assessment</p>
      <p>Current effective status: {e.status} · {money(e.assessed_centavos)} effective assessment</p>
      <p>Current checkpoint disposition: {item.slot.disposition} · Dispute revision {d.revision}</p>
      <h3 className="font-semibold">Student submission · {formatManila(d.submitted_at)}</h3><p className="whitespace-pre-wrap break-words">{d.reason}</p>
      <h3 className="font-semibold">Decision history</h3>
      {d.decisions.length===0?<p>No decision recorded.</p>:d.decisions.map(x=><section key={x.revision} className="border-t border-dash-control pt-3 space-y-1">
        <p>{x.escalation?"Administrative escalation":"Decision"} · {x.status.replaceAll("_"," ")} · {formatManila(x.decided_at)}</p>
        <p>Authority: {x.authority} · Reviewer <span className="break-all">{x.reviewer_id}</span></p>
        <p className="whitespace-pre-wrap break-words">{x.reason}</p><p>Physical evidence examined: {x.physical_evidence_examined?"Recorded as yes":"Recorded as no"}</p>
      </section>)}
      <p>Capture: FINALIZED · Administrative status: {lock?.status??"Unavailable"}</p>
      {!choices.length&&<p>No new decision is currently available. Historical receipt recovery is separate.</p>}
    </CardContent></Card>
    <RecoveryForm key={[actor,student,org,event,d.dispute_id,d.revision,token,lock?.status,fence?.eligible].join(":")} actor={actor} student={student} choices={choices}/>
  </div>;
}
export function GrantPanel({context,org,user,member,grant}:{context:Context;org:string;user:string;member:{role:"leader"|"staff";active:boolean;revision:string};grant:Grant}){
  const choices:Choice[]=[];
  const base={kind:"grant" as const,actor:context.session.actor,org,user,head:grant.head_revision,member:grant.membership_revision,revision:grant.revision};
  if(member.revision===grant.membership_revision&&grant.revision!=="9223372036854775807"){
    if(member.active&&member.role==="staff"&&!(grant.recorded_active&&grant.recorded_membership_revision===grant.membership_revision))
      choices.push({label:"Grant review authority for current Staff tenure",draft:{...base,active:true}});
    if(grant.recorded_active===true)choices.push({label:"Revoke recorded review designation",draft:{...base,active:false}});
  }
  return <Card><CardHeader><CardTitle>Review delegation</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="break-all">Member: {user} · {member.role} · {member.active?"Active":"Inactive"}</p>
    <p>Grant state: {grant.recorded_active===null?"No grant history":!grant.recorded_active?"Recorded revoked":grant.active?"Recorded active and effective":"Recorded active but ineffective"}</p>
    <p>Current Head revision {grant.head_revision} · Member revision {grant.membership_revision} · Grant revision {grant.revision}</p>
    {grant.recorded_membership_revision&&<p>Recorded membership revision: {grant.recorded_membership_revision}</p>}
    <p className="text-sm">Only the owning verified Head manages grants. Delegation does not assign capture Staff or confer onward delegation, settlement or lock authority. The Backend verifies the target&apos;s live linked identity.</p>
    <RecoveryForm key={[context.session.actor,org,user,grant.head_revision,grant.membership_revision,grant.revision,grant.active,grant.recorded_active,member.role,member.active].join(":")} actor={context.session.actor} student={context.identity.student?.student_id??null} choices={choices}/>
  </CardContent></Card>;
}
