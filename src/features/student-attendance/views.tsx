import Link from "next/link";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/card";
import { formatManila } from "@/app/organizations/[id]/events/validation";
import { centavos,eligible,disputeDeadlineState,PAGE_SIZE,SETTLEMENT_PAGE_SIZE,type Attendance,type Detail,type Lock,type Settlement } from "./contract";
import type { Read } from "./server";
import { DisputeForm } from "./dispute-form";

const link="dash-focus inline-flex min-h-10 items-center rounded-lg text-sm font-semibold text-dash-secondary underline underline-offset-4";
const statusText=(s:string)=>({PRESENT:"Present",ABSENT:"Absent",INCOMPLETE:"Incomplete",NOT_REQUIRED:"Not required",SUBMITTED:"Submitted",APPROVED_EXCUSE:"Approved excuse",APPROVED_ATTENDANCE_CORRECTION:"Approved attendance correction",REJECTED:"Rejected"} as Record<string,string>)[s]??s;
const date=(v:string)=>formatManila(v)+" (Asia/Manila)";
export function AccessNotice({unlinked}:{unlinked:boolean}){
  return <Card><CardHeader><CardTitle>{unlinked?"Student identity not linked":"Student attendance unavailable"}</CardTitle></CardHeader><CardContent className="space-y-3">
    <p role={unlinked?"status":"alert"}>{unlinked?"Link your authoritative student identity from Your account on Home before viewing your own attendance. This does not mean you have no attendance records.":"We could not verify the current student attendance scope. No attendance result is assumed."}</p>
    <Link className={link} href="/">Return to your account</Link>
  </CardContent></Card>;
}
function Summary({item}:{item:Attendance}){
  const {original:o,effective:e}=item;
  return <div className="grid gap-3 sm:grid-cols-2">
    <section aria-label="Original published result" className="space-y-1 rounded-lg border border-dash-border p-3">
      <h3 className="text-sm font-semibold text-dash-muted">Original published result</h3><p className="font-semibold">{statusText(o.status)}</p>
      <p className="text-sm">{o.accepted_checkpoint_count} / {o.required_checkpoint_count} required checkpoints accepted</p>
      <p className="font-medium">{centavos(o.assessed_centavos)} original assessment</p>
    </section>
    <section aria-label="Current effective result" className="space-y-1 rounded-lg border border-dash-border p-3">
      <h3 className="text-sm font-semibold text-dash-muted">Current effective result</h3><p className="font-semibold">{statusText(e.status)}</p>
      <p className="text-sm">{e.satisfied_checkpoint_count} / {e.required_checkpoint_count} effective required checkpoints satisfied</p>
      <p className="text-sm">{e.excused_checkpoint_count} excused · {e.reviewer_credited_checkpoint_count} reviewer credited</p>
      <p className="font-medium">{centavos(e.assessed_centavos)} effective assessment</p>
      <p className="text-xs text-dash-muted">Revision {e.revision}</p>
    </section>
  </div>;
}
export function AttendanceList({read,offset}:{read:Read<Attendance[]>;offset:number}){
  if(read.status!=="available")return <p role="alert">Your published attendance is unavailable. No empty result or amount is assumed. <Link className={link} href="/attendance">Retry attendance</Link></p>;
  const items=read.value.slice(0,PAGE_SIZE);
  return <div className="space-y-4">
    {items.length===0?<p role="status" className="rounded-lg border border-dash-border bg-dash-surface p-4">{offset===0?"No published attendance records for your linked account.":"No records on this page. Return to the first page to check current results."}</p>:
      <ul aria-label="Your published attendance" className="space-y-4">{items.map(item=><li key={item.original.event_id}>
        <Card><CardHeader><CardTitle><Link className="dash-focus break-words text-dash-secondary underline" href={"/attendance/"+item.original.event_id}>{item.original.title}</Link></CardTitle></CardHeader>
          <CardContent className="space-y-3"><p className="break-words text-sm text-dash-muted">{item.original.organization_name} · {item.original.category==="regular"?"Regular participant":"Officer participant"}</p>
            <p className="text-sm">Published {date(item.original.published_at)}. Dispute deadline {date(item.original.dispute_deadline)}.</p>
            <Summary item={item}/><Link className={link} href={"/attendance/"+item.original.event_id}>View checkpoint and dispute details</Link>
          </CardContent></Card>
      </li>)}</ul>}
    <nav aria-label="Attendance pages" className="flex flex-wrap items-center gap-4">
      {offset>0&&<Link className={link} href={"/attendance?offset="+(offset-PAGE_SIZE)}>Previous page</Link>}
      <span className="text-sm">Page {offset/PAGE_SIZE+1}</span>
      {read.value.length>PAGE_SIZE&&offset+PAGE_SIZE<=2147483647&&<Link className={link} href={"/attendance?offset="+(offset+PAGE_SIZE)}>Next page</Link>}
      {offset>0&&<Link className={link} href="/attendance">First page</Link>}
    </nav>
    <p className="text-xs text-dash-muted">Newest publication first. Separate page reads may see newly published or updated records.</p>
  </div>;
}
function SettlementView({read,lock,root,before}:{read:Read<Settlement>;lock:Read<Lock>;root:string;before:string|null}){
  return <Card><CardHeader><CardTitle>External settlement records</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-dash-muted">Assessment is not payment. Records are external settlement evidence, not verified money movement, official receipt authentication or refunds.</p>
    {lock.status==="available"&&lock.value.status==="UNLOCKED"?<p role="status">Settlement is not available before administrative lock.</p>:
      read.status!=="available"?<p role="alert">Settlement unavailable or changed since the attendance read. No paid, unpaid or zero balance is assumed. <Link className={link} href={root}>Reload attendance</Link></p>:<>
      <p className="font-semibold">{read.value.status==="NO_PAYMENT_REQUIRED"?"No payment required":read.value.status==="OUTSTANDING"?"Outstanding assessment":read.value.status==="PAID"?"Full settlement recorded":"Excess requires reconciliation"}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt>Effective assessment</dt><dd>{centavos(read.value.assessed_centavos)}</dd></div>
        <div><dt>Active recorded amount</dt><dd>{centavos(read.value.recorded_centavos)}</dd></div>
        <div><dt>Outstanding</dt><dd>{centavos(read.value.outstanding_centavos)}</dd></div>
        <div><dt>Excess</dt><dd>{centavos(read.value.excess_centavos)}</dd></div>
      </dl>
      <p className="text-sm">Assessment revision {read.value.assessment_revision} · Settlement revision {read.value.settlement_revision}</p>
      {read.value.active_receipt&&<p className="text-sm">Active record: {centavos(read.value.active_receipt.amount_centavos)} · {date(read.value.active_receipt.recorded_at)}</p>}
      <h3 className="font-semibold">Settlement history</h3>
      {read.value.history.length===0?<p className="text-sm">{before===null?"No settlement history recorded.":"No history on this page."}</p>:
        <ol className="space-y-3">{read.value.history.slice(0,SETTLEMENT_PAGE_SIZE).map(r=><li key={r.revision} className="space-y-1 rounded-lg border border-dash-border p-3 text-sm break-words">
          <p className="font-medium">Revision {r.revision} · {r.action==="record"?"Recorded":"Reversed (not a refund)"} · {centavos(r.amount_centavos)}</p><p>{date(r.recorded_at)} · Assessment revision {r.assessment_revision}</p>
          {r.reversed_revision&&<p>Reverses record revision {r.reversed_revision}</p>}
          {r.external_reference&&<p>External reference: {r.external_reference}</p>}{r.reason&&<p className="whitespace-pre-wrap">Reason: {r.reason}</p>}
        </li>)}</ol>}
      <nav aria-label="Settlement history pages" className="flex flex-wrap gap-3">
        {before!==null&&<Link className={link} href={root}>Newest history</Link>}
        {read.value.history.length>SETTLEMENT_PAGE_SIZE&&<Link className={link} href={root+"?before="+read.value.history[SETTLEMENT_PAGE_SIZE-1].revision}>Older history</Link>}
      </nav>
      <p className="text-xs text-dash-muted">History and assessment may change between separate page reads.</p>
      </>}
  </CardContent></Card>;
}
export function AttendanceDetail({detail,lock,settlement,actor,student,before,readAt}:{detail:Detail;lock:Read<Lock>;settlement:Read<Settlement>;actor:string;student:string;before:string|null;readAt:string|null}){
  const o=detail.original,root="/attendance/"+o.event_id;
  const deadlineState=disputeDeadlineState(o,readAt);
  return <div className="space-y-5">
    <Link className={link} href="/attendance">Back to my attendance</Link>
    <header className="space-y-2 break-words"><h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{o.title}</h2><p className="text-dash-muted">{o.organization_name} · {o.category==="regular"?"Regular participant":"Officer participant"}</p></header>
    <Card><CardHeader><CardTitle>Published attendance</CardTitle></CardHeader><CardContent className="space-y-3">
      <p>Capture state: FINALIZED</p><p>Published {date(o.published_at)}.</p><p>Dispute deadline: {date(o.dispute_deadline)}.</p>
      <p role="status">{deadlineState==="elapsed"?"Dispute deadline elapsed at the page read. New dispute submission is unavailable; exact original request recovery remains available.":deadlineState==="before"?"Dispute deadline had not elapsed at the page read; this information may become stale.":"Dispute deadline status is unknown. New dispute submission is unavailable until checked."} Reload this page to check current attendance and deadline. The Backend determines actual admission.</p>
      {lock.status==="available"?<p>Administrative status: {lock.value.status==="LOCKED"?"Locked":"Not locked"}{lock.value.locked_at&&" · "+date(lock.value.locked_at)}.</p>:<p role="alert">Administrative status unavailable. New dispute submission is disabled until verified.</p>}
      <p className="text-sm text-dash-muted">Capture finalization and administrative lock are separate. Current results can reflect adjudication or clearance corrections; original results remain unchanged. The Backend determines admission using its own clock.</p>
      <Summary item={detail}/>
    </CardContent></Card>
    <section aria-labelledby="checkpoints" className="space-y-4"><h3 id="checkpoints" className="text-xl font-semibold">Checkpoint obligations and disputes</h3>
      {detail.checkpoints.map(p=><Card key={p.checkpoint_id}><CardHeader><CardTitle>{p.checkpoint_label} · {p.checkpoint_direction}</CardTitle></CardHeader><CardContent className="space-y-3 break-words">
        <p>Original: {p.required?"Required":"Optional"} · {p.accepted_evidence?"Accepted evidence":"No accepted evidence"} · Rate {centavos(p.rate_centavos)} · Missed {centavos(p.missed_centavos)}</p>
        <p>Effective: {p.disposition} · {p.effective_required?"Required":"Not required"} · {p.effective_satisfied?"Satisfied":"Not satisfied"} · Missed {centavos(p.effective_missed_centavos)}</p>
        {p.revision>(p.dispute?.revision??0)&&<p className="text-sm">A clearance correction is reflected in the effective result.</p>}
        {p.dispute&&<section aria-label="Dispute history" className="space-y-2 rounded-lg border border-dash-border p-3 text-sm">
          <h4 className="font-semibold">Dispute: {statusText(p.dispute.status)}</h4>
          <p>Submitted {date(p.dispute.submitted_at)}</p><p className="whitespace-pre-wrap">Reason: {p.dispute.reason}</p>
          {p.dispute.decisions.map(d=><div key={d.revision} className="space-y-1 border-t border-dash-border pt-2"><p className="font-semibold">{d.escalation?"Administrative escalation":"Decision"} · {statusText(d.status)}</p><p>{date(d.decided_at)}</p><p className="whitespace-pre-wrap">Reason: {d.reason}</p><p>Physical evidence examined: {d.physical_evidence_examined?"Recorded as yes":"Recorded as no"}</p></div>)}
        </section>}
        {p.required&&!p.accepted_evidence&&<DisputeForm key={[actor,student,o.event_id,p.checkpoint_id].join(":")} scope={{actor,student,event:o.event_id,checkpoint:p.checkpoint_id}} revision={detail.effective.revision} enabled={eligible(p)&&deadlineState==="before"&&lock.status==="available"&&lock.value.status==="UNLOCKED"} label={p.checkpoint_label}/>}
      </CardContent></Card>)}
    </section>
    <SettlementView read={settlement} lock={lock} root={root} before={before}/>
  </div>;
}
