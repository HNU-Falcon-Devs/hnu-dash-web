"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useOperationsEvidence } from "./operations-evidence";
import type { Snapshot } from "./manager";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { BASIS, LOSS, PAGE_SIZE, addHours, changedWindows, isSyntheticBasis, normalizeWindows, overlaps, utc, withinBounds, formatCentavos, sameTime,
  type Claim, type FixtureContext, type Preparation, type Window } from "./contract";
import { firstPage, type Manager, type Operation, type PageOffsets } from "./manager";

const field="w-full rounded border border-slate-400 bg-transparent p-2";
const value=(data:FormData,key:string)=>String(data.get(key)??"");
const checked=(data:FormData,key:string)=>data.get(key)==="on";
// Presentation only: addHours preserves the normalized six-digit fraction.
// Inputs, receipt comparisons and RPC payloads still use exact instants.
function manila(instant:string|null|undefined):string {
  const shifted=instant?addHours(instant,8):null;
  return shifted?shifted.slice(0,-1).replace("T"," ")+" (UTC+08:00)":"Unavailable";
}

function ExplicitForm({label,children,onSubmit,disabled=false,invalid=false,variant="primary"}:{
  label:string;children?:ReactNode;onSubmit:(data:FormData)=>void;disabled?:boolean;invalid?:boolean;variant?:"primary"|"danger"|"outline"
}) {
  const [confirmed,setConfirmed]=useState(false);
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(disabled||invalid||!confirmed) return;
    const data=new FormData(e.currentTarget);
    setConfirmed(false);onSubmit(data);
  }
  return <form aria-label={label} onSubmit={submit} onChange={e=>{
    if(!(e.target instanceof HTMLInputElement)||e.target.name!=="explicit") setConfirmed(false);
  }} className="space-y-3 rounded border p-3">
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="font-medium">{label}</legend>
      {children}
      <label className="flex gap-2"><input name="explicit" type="checkbox" required checked={confirmed}
        onChange={e=>setConfirmed(e.target.checked)}/> I explicitly confirm this action.</label>
      <Button type="submit" className="min-h-11 w-full sm:w-auto" variant={variant} disabled={!confirmed||disabled||invalid}>{label}</Button>
    </fieldset>
  </form>;
}
function Reason({required=true}:{required?:boolean}) {
  return <label className="block">Reason<textarea name="why" required={required} maxLength={500} className={field}/></label>;
}
function Acknowledge() {
  return <label className="flex gap-2"><input type="checkbox" name="acknowledge"/> I acknowledge unused assignments or no preparations; this is not proof of synchronization.</label>;
}
type LocalInstant={local:string;fraction:string};
function manilaWindowInput(value:string):LocalInstant {
  const shifted=addHours(value,8);
  return shifted?{local:shifted.slice(0,19),fraction:shifted.slice(20,26)}:{local:"",fraction:""};
}
function offsetWindowInput({local,fraction}:LocalInstant):string {
  // datetime-local may omit zero seconds. Fractional seconds are separate
  // because native controls cannot reliably preserve six decimal digits.
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(local)||!/^\d{0,6}$/.test(fraction))return "";
  const offset=(local.length===16?local+":00":local)+"."+fraction.padEnd(6,"0")+"+08:00";
  return utc(offset)?offset:"";
}
function CloseForm({context,submit,disabled}:{context:FixtureContext;submit:(o:Operation)=>void;disabled:boolean}) {
  const [localWindows,setLocalWindows]=useState(()=>context.checkpoints.map(w=>({
    checkpoint_id:w.checkpoint_id,opens_at:manilaWindowInput(w.opens_at),closes_at:manilaWindowInput(w.closes_at)
  })));
  const windows:Window[]=localWindows.map(w=>({checkpoint_id:w.checkpoint_id,opens_at:offsetWindowInput(w.opens_at),closes_at:offsetWindowInput(w.closes_at)}));
  const normalized=normalizeWindows(context,windows);
  const overlap=normalized!==null&&overlaps(normalized);
  const changed=normalized!==null&&changedWindows(context,normalized);
  const early=utc(new Date().toISOString())!<utc(context.ends_at)!;
  function update(i:number,key:"opens_at"|"closes_at",part:keyof LocalInstant,v:string) {
    setLocalWindows(old=>old.map((w,j)=>i===j?{...w,[key]:{...w[key],[part]:v}}:w));
  }
  return <ExplicitForm variant="danger" label="Close event manually" disabled={disabled} invalid={!normalized} onSubmit={data=>{
    submit({kind:"close",windows,overlap:checked(data,"overlap"),earlyAcknowledged:checked(data,"early"),why:value(data,"why")});
  }}>
    <p>Original windows are immutable. Independently extend the start earlier or the end later. Each interval is half-open [start, end). Backend closure uses server time.</p>
    <p>All dates and times below are Philippine time (Asia/Manila, UTC+08:00), regardless of your device timezone.</p>
    {context.checkpoints.map((p,i)=><fieldset key={p.checkpoint_id} className="space-y-2">
      <legend>{p.label} ({p.direction})</legend>
      <p>Planned: {manila(p.opens_at)} — {manila(p.closes_at)}</p>
      {(["opens_at","closes_at"] as const).map(key=>{
        const label="Effective "+(key==="opens_at"?"start ":"end ")+p.label;
        return <div key={key} className="space-y-1">
          <label className="block">{label}<input type="datetime-local" step={1} className={field} required value={localWindows[i][key].local}
            onChange={e=>update(i,key,"local",e.target.value)}/></label>
          <details className="rounded border border-dash-border px-2.5 py-1.5 text-sm">
            <summary className="cursor-pointer font-medium text-dash-muted">Advanced precision (microseconds)</summary>
            <div className="mt-2 space-y-1">
              <label className="block text-sm">Fractional seconds for {label}<input type="text" inputMode="numeric" pattern="[0-9]{0,6}" className={field}
                value={localWindows[i][key].fraction} onChange={e=>update(i,key,"fraction",e.target.value)}/></label>
              <p className="break-all text-xs text-dash-muted">Manila offset: {windows[i][key]||"Invalid"} · UTC: {utc(windows[i][key])??"Invalid"}</p>
            </div>
          </details>
        </div>;
      })}
    </fieldset>)}
    {!normalized&&<p role="alert">Invalid schedule: do not shorten, shift or omit any planned window.</p>}
    {overlap&&<label className="flex gap-2"><input name="overlap" type="checkbox" required/> I acknowledge overlapping effective windows.</label>}
    <label className="flex gap-2"><input name="early" type="checkbox" required={early}/> I acknowledge closure may occur before the planned event end ({manila(context.ends_at)}).</label>
    <Reason required={early||changed}/>
  </ExplicitForm>;
}
function LossForm({row,submit,disabled}:{row:Preparation;submit:(o:Operation)=>void;disabled:boolean}) {
  return <ExplicitForm label={"Account loss "+row.preparation_id} disabled={disabled} onSubmit={data=>submit({
    kind:"loss",preparation:row,disposition:value(data,"disposition"),why:value(data,"why")
  })}>
    <p>Immutable loss disposition. Actual received count: {row.uploaded_count}. Declared count remains null. Not successful synchronization.</p>
    <label className="block">Loss category<select name="disposition" required defaultValue="" className={field}>
      <option value="">Select category</option>{LOSS.map(x=><option key={x}>{x}</option>)}
    </select></label><Reason/>
  </ExplicitForm>;
}
function ReviewForm({row,submit,disabled}:{row:Claim;submit:(o:Operation)=>void;disabled:boolean}) {
  const [decision,setDecision]=useState("");
  const [category,setCategory]=useState("");
  const [captureAt,setCaptureAt]=useState("");
  const synthetic=isSyntheticBasis(category);
  const referencePattern=synthetic?"synthetic:[A-Za-z0-9_-]{1,128}":"[A-Za-z0-9][A-Za-z0-9:._/-]{1,127}";
  const allowed=decision==="reject"||decision==="approve"&&withinBounds(row,captureAt);
  return <ExplicitForm label={"Review exception "+row.capture_id} disabled={disabled} invalid={!allowed} onSubmit={data=>{
    if(allowed) submit({kind:"review",claim:row,decision,why:value(data,"why"),category:value(data,"category"),
      reference:value(data,"reference"),captureAt});
  }}>
    <p>Hard bounds: [{manila(row.hard_start)}, {manila(row.hard_end)}); receipt upper bound: {manila(row.received_at)}.</p>
    <p>Reliable partial interval: {row.plausible_start===null?"Unavailable":manila(row.plausible_start)+" — "+manila(row.plausible_end)}. Timing basis: {row.timing_basis}.</p>
    <details className="text-sm"><summary className="cursor-pointer min-h-11 py-3">Exact UTC verification bounds</summary><p>Hard bounds: [{row.hard_start}, {row.hard_end}); received {row.received_at}; partial interval: {row.plausible_start??"Unavailable"} — {row.plausible_end??"Unavailable"}.</p></details>
    <label className="block">Individual decision<select required value={decision} onChange={e=>setDecision(e.target.value)} className={field}>
      <option value="">Choose explicitly</option><option value="approve">Approve</option><option value="reject">Reject</option>
    </select></label>
    {decision==="approve"&&<>
      <p>Record corroborating evidence for this individual exception decision. This assertion is audited alongside the review reason.</p>
      <label className="block">Corroboration category<select name="category" required value={category} onChange={e=>setCategory(e.target.value)} className={field}>
        <option value="">Choose category</option>{BASIS.map(x=><option key={x} value={x}>{x}</option>)}
      </select></label>
      <label className="block">{synthetic?"Synthetic reference":"Corroboration reference"}<input name="reference" required pattern={referencePattern} placeholder={synthetic?"synthetic:record_id":"e.g. sign-in-sheet/row-12"} className={field}/></label>
      <label className="block">Validated capture instant<input required value={captureAt} onChange={e=>setCaptureAt(e.target.value)} className={field}/></label>
      {!allowed&&<p role="alert">Enter an explicit offset instant within all available bounds.</p>}
      <p>UTC: {utc(captureAt)??"Invalid"}</p>
    </>}
    <Reason/>
  </ExplicitForm>;
}
function Pager({name,offset,length,disabled,go}:{name:string;offset:number;length:number;disabled:boolean;go:(n:number)=>void}) {
  return <nav aria-label={name+" pagination"} className="flex flex-wrap gap-2">
    <span>Page {offset/PAGE_SIZE+1}; {length} rows on this page</span>
    <Button type="button" size="sm" disabled={disabled||offset===0} onClick={()=>go(offset-PAGE_SIZE)}>Previous {name}</Button>
    <Button type="button" size="sm" disabled={disabled||length<PAGE_SIZE||offset+PAGE_SIZE>2147483647} onClick={()=>go(offset+PAGE_SIZE)}>Next {name}</Button>
  </nav>;
}

// No ordinary route, navigation, runtime URL, environment flag or server action
// imports this component. Only explicit synthetic test harnesses mount it.
export function FixtureOrganizer({manager}:{manager:Manager}) {
  return <Organizer key={manager.context.organization_id+":"+manager.context.event_id+":"+manager.context.actor_id} manager={manager}/>;
}
export function RegisteredOrganizer({manager}:{manager:Manager}) {
  const publish=useOperationsEvidence()?.publish;
  return <Organizer manager={manager} registered onEvidence={publish}/>;
}
function Organizer({manager,registered=false,onEvidence}:{manager:Manager;registered?:boolean;onEvidence?:(snapshot:Snapshot|null)=>void}) {
  const live=useRef(false);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const [view,setView]=useState(()=>manager.current());
  const [offsets,setOffsets]=useState<PageOffsets>(()=>manager.current()?.offsets??firstPage);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [closureOpen,setClosureOpen]=useState(false);
  const closeDialog=useCallback(()=>setClosureOpen(false),[]);
  const statusRef=useRef<HTMLParagraphElement>(null);
  const locked=useRef(false);
  // The active form is removed while loading. Keep a stable focus destination
  // for both the pending and result states, rather than losing focus to body.
  useEffect(()=>{if(busy||message) statusRef.current?.focus();},[busy,message]);
  const c=manager.context;
  async function run(action:()=>Promise<string>) {
    if(locked.current) return;
    locked.current=true;setBusy(true);setMessage("");setView(null);onEvidence?.(null);
    try {
      setMessage(await action());
      const next=manager.current();
      if(next) setOffsets(next.offsets);
      setView(next);
      if(live.current)onEvidence?.(next);
    }
    catch {setMessage("Unconfirmed operation. Reload scoped evidence.");}
    finally {locked.current=false;setBusy(false);}
  }
  function refresh(next:PageOffsets) {
    setOffsets(next);
    void run(async()=>await manager.refresh(next)?"Authoritative scoped evidence refreshed.":"Evidence unavailable, denied or changed. No actions available.");
  }
  function submit(operation:Operation) {
    closeDialog();
    void run(()=>manager.submit(operation,true));
  }
  const s=view?.summary;
  const blocked=busy||manager.session.pending!==null||manager.session.lost||manager.session.finalization!==undefined;
  return <section aria-label={registered?"Registered policy-2 organizer":"Synthetic successor organizer"} className="space-y-4">
    <Card><CardHeader><CardTitle>{c.title} — {registered?"Policy 2 organizer":"Policy 2 fixture"}</CardTitle></CardHeader><CardContent className="space-y-3">
      <p>{registered?"Operational event management. Every lifecycle transition and exception decision is audited by the Backend.":"Fixture-only. Not an operational event route or institutional attendance."}</p>
      <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={()=>refresh(offsets)}>Refresh authoritative evidence</Button>
      <p ref={statusRef} tabIndex={-1} role="status" aria-live="polite">{busy?"Loading scoped evidence…":message}</p>
      {!view&&!busy&&<p role="alert">Scoped evidence unavailable. Refresh before any new action; no results are inferred.</p>}
      {manager.session.lost&&<p role="alert">Session state lost. Reconcile with support before any new action.</p>}
      {manager.session.pending&&<div>
        <p role="alert">{manager.session.pendingOutcome==="conflict"
          ?"Immutable conflict. Original request retained; reconcile with support. No replacement allowed."
          :manager.session.pendingOutcome==="denied"
            ?"Authorization denied; prior outcome unconfirmed. Restore scope or escalate. No replacement allowed."
            :"Unconfirmed request retained. No replacement request or new operation is allowed."}</p>
        {manager.session.pendingOutcome!=="conflict"&&<ExplicitForm label="Retry exact request" disabled={busy||manager.session.lost}
          onSubmit={()=>{void run(()=>manager.retry(true));}}/>}
      </div>}
      {manager.session.closureReceipt&&manager.session.closureReceipt.closed_at!==undefined&&
        <details className="text-sm"><summary className="cursor-pointer min-h-11 py-3 font-medium">Historical closure receipt (exact timestamps)</summary><p>Historical closure receipt: {String(manager.session.closureReceipt.closed_at)}; initial deadline: {String(manager.session.closureReceipt.initial_sync_deadline)}. Current state comes from refreshed summary.</p></details>}
    </CardContent></Card>
    {s&&view&&<>
      <Card><CardHeader><CardTitle>Organizer lifecycle</CardTitle></CardHeader><CardContent className="space-y-3">
        <p className="text-sm">All displayed times are Philippine time (Asia/Manila); exact timestamps remain available for verification.</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Current state</dt><dd className="font-semibold">{s.event_state}</dd></div>
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Uploads</dt><dd className="font-semibold">{s.sealed?"Sealed":s.event_state==="SYNCING"?"Unsealed":"Not admitting new uploads"}</dd></div>
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Upload deadline</dt><dd className="break-words">{s.sync_deadline?manila(s.sync_deadline):"Not set"}</dd></div>
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Preparation accounting</dt><dd className="font-semibold">{s.accounted_preparations} / {s.known_preparations} accounted</dd><dd className="text-sm">{s.completed_preparations} completed · {s.loss_accounted_preparations} loss-accounted</dd></div>
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Pending exceptions</dt><dd className="font-semibold">{s.pending_exceptions}</dd></div>
          <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Reconciliation</dt><dd>Evidence ready: {s.evidence_ready?"Yes":"No"}; reconciliation confirmed: {s.reconciliation_confirmed?"Yes":"No"}.</dd></div>
        </dl>
        <p>Authoritative closure: {manager.session.closedAt?manila(manager.session.closedAt):"Unavailable in current scoped summary"}.</p>
        <p>Unused assignments: {s.unused_assignments}. Submitted claims: {s.submitted_claims}; eligible: {s.eligible_claims}; rejected: {s.rejected_claims}; provisional winners: {s.provisional_winners}.</p>
        <p>Known preparations are not all devices; received claims are not official attendance. No timer closes, seals or finalizes.</p>
        {registered&&<div className="space-y-2 rounded-lg border p-3">
          <h3 className="font-semibold">Staff and Head handoff</h3>
          {s.event_state==="DRAFT"?<p>Prepare assigned Staff and freeze the roster before opening collection.</p>:
            s.event_state==="OPEN"?<p>OPEN is collection only, not upload admission. Staff collect on prepared devices; when collection is finished, the Head explicitly closes the event to begin synchronization.</p>:
            s.event_state==="SYNCING"&&!s.sealed?<>
              <p>SYNCING is the upload and completion stage. Staff stop collection and upload saved evidence before the upload deadline and seal, subject to Backend admission.</p>
              <p>Preparation completion is separate: Staff declare their durable acknowledged count during SYNCING, even after the deadline or seal, until terminal accounting, subject to Backend authorization and count validation.</p>
              <p>The Head refreshes evidence and seals only when permitted: before the deadline every known preparation must be completed; at or after the deadline unresolved preparations still need accounting.</p>
            </>:
            s.event_state==="SYNCING"?<>
              <p>Uploads are sealed; no new uploads are admitted. Eligible Staff may still complete their preparation during SYNCING if it has not been terminally accounted for and the acknowledged count matches.</p>
              <p>The Head checks remaining accounting (completion or permitted loss accounting), reviews individual exceptions, confirms reconciliation when evidence is ready, then finalizes only when the Backend permits it.</p>
            </>:
            <p>Capture is finalized; no new collection or uploads are admitted. {c.obligation_version===2?"Original attendance is published at finalization only for enrolled A2 events; check publication separately.":"Finalization does not establish student publication."}</p>}
          <p className="text-sm">A completed preparation accounts for the declared and received evidence; it does not prove every student attended. The Backend controls deadlines, admission and readiness. Exact authorized replays return existing receipts; they do not admit new uploads.</p>
        </div>}
        {s.event_state==="OPEN"&&<>
          <Button type="button" variant="danger" className="min-h-11 w-full sm:w-auto" disabled={blocked} onClick={()=>setClosureOpen(true)}>Open closure dialog</Button>
          <Modal isOpen={closureOpen&&!blocked} onClose={closeDialog} title="Confirm event closure"
            description="Review all frozen windows before explicitly closing this event." maxWidth="xl"
            className="max-h-[90vh] overflow-y-auto">
            <CloseForm context={c} submit={submit} disabled={blocked}/>
            <Button type="button" variant="outline" size="sm" onClick={closeDialog}>Cancel closure</Button>
          </Modal>
        </>}
        {s.event_state==="SYNCING"&&!s.sealed&&<>
          {c.role!=="admin"&&<ExplicitForm variant="outline" label="Extend synchronization deadline" disabled={blocked} onSubmit={data=>submit({
            kind:"extend",deadline:value(data,"deadline"),why:value(data,"why")
          })}>
            <p>Only extend, including after expiry while unsealed. Maximum: {manager.session.closedAt?manila(addHours(manager.session.closedAt,168)):"Closure + 168 elapsed hours (closure unknown; Backend validates)"}.</p>
            <label className="block">New deadline with explicit offset<input name="deadline" required className={field}/></label><Reason/>
          </ExplicitForm>}
          <ExplicitForm variant="danger" label="Seal uploads manually" disabled={blocked} onSubmit={data=>submit({
            kind:"seal",acknowledge:checked(data,"acknowledge"),why:value(data,"why")
          })}>
            <p>Before deadline every known preparation must be completed. At or after deadline loss accounting may follow. Backend decides server time. Sealing is irreversible.</p>
            <Acknowledge/><Reason/>
          </ExplicitForm>
        </>}
        {s.event_state==="SYNCING"&&s.sealed&&s.evidence_ready&&!s.reconciliation_confirmed&&
          <ExplicitForm label="Confirm reconciliation" disabled={blocked} onSubmit={data=>submit({
            kind:"confirm",acknowledge:checked(data,"acknowledge"),why:value(data,"why")
          })}><p>Confirmation is separate from finalization. Accounted losses are not completed synchronization.</p><Acknowledge/>
            <Reason required={s.unused_assignments>0||s.known_preparations===0}/></ExplicitForm>}
        {s.event_state==="SYNCING"&&s.can_finalize&&<ExplicitForm variant="danger" label="Finalize event manually" disabled={blocked}
          onSubmit={()=>submit({kind:"finalize"})}><p>{registered?"Irreversible finalization. Backend rechecks readiness and confirmation.":"Irreversible synthetic prototype results. Backend rechecks readiness and confirmation."} {c.obligation_version===2&&"All eligible winners, including optional evidence, materialize; only required checkpoints determine attendance and original assessment."}</p></ExplicitForm>}
        <details className="text-sm"><summary className="cursor-pointer min-h-11 py-3">Exact lifecycle timestamps</summary><p>Closure: {manager.session.closedAt??"Unavailable"} · Upload deadline: {s.sync_deadline??"Not set"}</p></details>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Preparation accounting</CardTitle></CardHeader><CardContent className="space-y-3">
        {!view.preparations.length&&<p role="status">No preparation/assignment rows on this page.</p>}
        {view.preparations.map(row=><article key={row.assignment_id} className="space-y-2 border-b pb-2">
          <p>Assignment {row.assignment_id} · Staff {row.staff_user_id} · {row.revoked_at?"Revoked":"Active period"}</p>
          <p>{row.preparation_id??"Unused assignment"} · Received {row.uploaded_count??"Not applicable"} · {row.accounting?.disposition??"Unaccounted / unused"} · Declared {row.accounting?.declared_count??"Not declared"}</p>
          {row.accounting&&<p>Audit: {manila(row.accounting.accounted_at)} · {row.accounting.accounted_by} · {row.accounting.reason??"Completion"}</p>}
          {s.event_state==="SYNCING"&&s.sealed&&row.preparation_id&&row.accounting===null&&
            <LossForm row={row} submit={submit} disabled={blocked}/>}
        </article>)}
        <Pager name="preparations" offset={offsets.preparations} length={view.preparations.length} disabled={busy}
          go={preparations=>refresh({...offsets,preparations})}/>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Claims and individual exceptions</CardTitle></CardHeader><CardContent className="space-y-3">
        <label className="flex gap-2"><input type="checkbox" checked={offsets.exceptionsOnly} disabled={busy}
          onChange={e=>refresh({...offsets,claims:0,exceptionsOnly:e.target.checked})}/> Original exceptions only</label>
        {!view.claims.length&&<p role="status">No claims on this page.</p>}
        {view.claims.map(row=><article key={row.capture_id} className="space-y-2 border-b pb-2">
          <p>{row.capture_id} · Student {row.student_id} · Checkpoint {row.checkpoint_id}</p>
          <p>Initial {row.initial_disposition}; resolved {row.disposition}; received {manila(row.received_at)}; normalized {row.normalized_at?manila(row.normalized_at):"Not established"}; {row.provisional_winner?"Provisional winner":"Not a provisional winner"}.</p>
          {row.decision&&<p>Decision: {row.decision}; {row.review_reason}; {row.basis_reference??"No corroboration reference"}; {manila(row.reviewed_at)} · {row.reviewed_by}</p>}
          {s.event_state==="SYNCING"&&s.sealed&&row.initial_disposition==="exception"&&row.decision===null&&
            <ReviewForm row={row} submit={submit} disabled={blocked}/>}
        </article>)}
        <Pager name="claims" offset={offsets.claims} length={view.claims.length} disabled={busy}
          go={claims=>refresh({...offsets,claims})}/>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>{s.event_state==="FINALIZED"?"Materialized checkpoint evidence":"Provisional checkpoint coverage"}</CardTitle></CardHeader><CardContent className="space-y-3">
        <p>Pages are independent reads and may change before confirmation. Missing provisional evidence is not finalized absence.</p>
        {!view.coverage.length&&<p role="status">No coverage rows on this page.</p>}
        {view.coverage.map(row=><div key={row.student_id+":"+row.checkpoint_id}><p>{row.student_id} · {row.checkpoint_label} ·
          {row.provisional_capture_id?manila(row.validated_capture_at):"No winner"} · {row.final_receipt_id??"No final receipt"}</p>
          {row.obligation_version===2&&<p>{row.category} · {row.required?"Required":"Optional"} · Frozen rate {formatCentavos(row.rate_centavos!)} · {row.finalized?
            (row.required&&!row.final_receipt_id?"Missed required checkpoint":"No required miss")+" · Original missed amount "+formatCentavos(row.missed_centavos!):"Missed amount pending finalization"}</p>}
        </div>)}
        <Pager name="coverage" offset={offsets.coverage} length={view.coverage.length} disabled={busy}
          go={coverage=>refresh({...offsets,coverage})}/>
      </CardContent></Card>
      {s.event_state==="FINALIZED"&&<Card><CardHeader><CardTitle>Finalized synthetic results</CardTitle></CardHeader><CardContent className="space-y-3">
        <p>Backend finalized {s.finalized_records} records at {manila(s.finalized_at)} by {s.finalized_by}.</p>
        {!view.results.length&&<p role="status">No results on this page.</p>}
        {c.obligation_version===2&&<p>Original Backend assessment, not a balance or settlement status. FINALIZED describes the capture lifecycle; this view does not establish student publication or administrative lock. Required counts exclude optional winners. Checkpoint breakdown is paginated above.</p>}
        {manager.session.finalization&&sameTime(manager.session.finalization.receipt.finalized_at,s.finalized_at)&&manager.session.finalization.receipt.finalized_by===s.finalized_by&&manager.session.finalization.receipt.record_count===s.finalized_records&&manager.session.finalization.receipt.winner_count===s.provisional_winners&&<details className="text-sm"><summary className="cursor-pointer min-h-11 py-3 font-medium">Original finalization receipt (exact timestamp)</summary><p>Original finalization receipt: {String(manager.session.finalization.receipt.finalized_at)} · {String(manager.session.finalization.receipt.finalized_by)} · {String(manager.session.finalization.receipt.winner_count)} winners · {String(manager.session.finalization.receipt.record_count)} records.</p></details>}
        {view.results.map(row=><p key={row.student_id}>{row.student_id} · {row.status} · {row.accepted_checkpoint_count}/{row.required_checkpoint_count}{row.obligation_version===2&&" required · "+row.category+" · Original assessment "+formatCentavos(row.assessed_centavos!)}</p>)}
        <Pager name="results" offset={offsets.results} length={view.results.length} disabled={busy}
          go={results=>refresh({...offsets,results})}/>
      </CardContent></Card>}
    </>}
  </section>;
}
