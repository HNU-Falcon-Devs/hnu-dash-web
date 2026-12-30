"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { loadObligationPreview } from "./entry-actions";
import { RegisteredSetupForm } from "./entry-forms";
import { ENTRY_PAGE_SIZE } from "./entry-contract";
import { reviewedObligationSetup, type ObligationEvent } from "./obligation-contract";
import { RuleSummary } from "./obligation-fields";

type PreviewPage=NonNullable<Awaited<ReturnType<typeof loadObligationPreview>>>;
export function ObligationPreview({event}:{event:ObligationEvent}) {
  const reviewedSetup=reviewedObligationSetup(event);
  // A meaningfully changed displayed setup discards all previous page state,
  // confirmations and late asynchronous responses from the old mount.
  return <ReviewedPreview key={reviewedSetup} event={event} reviewedSetup={reviewedSetup}/>;
}
function ReviewedPreview({event,reviewedSetup}:{event:ObligationEvent;reviewedSetup:string}) {
  const [page,setPage]=useState<PreviewPage|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState("");
  const live=useRef(false),lock=useRef(false),requestSeq=useRef(0),graceRef=useRef<PreviewPage["publicationGrace"]|undefined>(undefined);
  useLayoutEffect(()=>{
    live.current=true;
    return()=>{live.current=false;requestSeq.current+=1;lock.current=false;};
  },[]);
  useEffect(()=>{graceRef.current=page?.publicationGrace;},[page]);
  const load=useCallback(async(offset:number,diagnosticOffset:number,token:string|null)=> {
    if(lock.current)return;
    const seq=++requestSeq.current;
    lock.current=true;setBusy(true);setError("");
    try {
      const next=await loadObligationPreview(event.organization_id,event.event_id,event.actor_id,event.role,offset,diagnosticOffset,token,reviewedSetup);
      if(!live.current||seq!==requestSeq.current)return;
      const matching=next?.reviewedSetup===reviewedSetup&&
        (token===null||next.preview.preview_token===token&&JSON.stringify(next.publicationGrace)===JSON.stringify(graceRef.current))&&next.offset===offset&&next.diagnosticOffset===diagnosticOffset?next:null;
      setPage(matching);
      if(!matching)setError("Preview is stale or unavailable. Reload the event, review setup, refresh preview and explicitly reconfirm.");
    } catch {if(live.current&&seq===requestSeq.current){setPage(null);setError("Preview unavailable. Reload and refresh before freezing.");}}
    finally {if(seq===requestSeq.current){lock.current=false;if(live.current)setBusy(false);}}
  },[event.actor_id,event.event_id,event.organization_id,event.role,reviewedSetup]);
  useEffect(()=>{
    let cancelled=false;
    const seq=++requestSeq.current;
    lock.current=true;
    Promise.resolve()
      .then(()=>loadObligationPreview(event.organization_id,event.event_id,event.actor_id,event.role,0,0,null,reviewedSetup))
      .then(next=>{
        if(cancelled||!live.current||seq!==requestSeq.current)return;
        const matching=next?.reviewedSetup===reviewedSetup&&next.offset===0&&next.diagnosticOffset===0?next:null;
        setPage(matching);
        setError(matching?"":"Preview is stale or unavailable. Reload the event, review setup, refresh preview and explicitly reconfirm.");
      })
      .catch(()=>{
        if(!cancelled&&live.current&&seq===requestSeq.current){
          setPage(null);
          setError("Preview unavailable. Reload and refresh before freezing.");
        }
      })
      .finally(()=>{
        if(seq===requestSeq.current){
          lock.current=false;
          if(!cancelled&&live.current)setBusy(false);
        }
      });
    return()=>{cancelled=true;requestSeq.current+=1;lock.current=false;};
  },[event.actor_id,event.event_id,event.organization_id,event.role,reviewedSetup]);
  const p=page?.preview;
  return <section className="space-y-4" aria-busy={busy}>
    <p>Backend preview is advisory. Freeze persists the exact current candidate only if the token still matches. Unresolved officers block freeze.</p>
    <Button type="button" variant="outline" isLoading={busy} onClick={()=>void load(0,0,null)}>Refresh obligation preview</Button>
    {error&&<p role="alert">{error}</p>}
    {page&&p&&<fieldset disabled={busy} className="space-y-4">
      <p role="status" className="rounded-lg border border-dash-border bg-dash-elevated/50 px-3.5 py-2.5 text-sm font-medium text-foreground tabular-nums">{p.total} eligible participants · {p.regular_count} regular · {p.officer_count} officers · {p.unresolved_officer_count} unresolved officers.</p>
      <p className="text-sm text-dash-muted">{page.publicationGrace?`Publication grace: ${page.publicationGrace.grace_days} elapsed days · Revision ${page.publicationGrace.revision}`:"Publication configuration unavailable for this event or account. Finalization does not by itself establish publication."}</p>
      <div className="overflow-x-auto rounded-lg border border-dash-border"><table className="w-full min-w-[36rem] text-left text-sm">
        <caption className="bg-dash-elevated/40 px-3.5 py-2 text-left text-xs font-semibold uppercase tracking-wide text-dash-muted">Advisory participant preview</caption>
        <thead className="bg-dash-elevated text-xs uppercase tracking-wide text-dash-muted"><tr>{["Student ID","Name","Program","Year","Category"].map(x=><th key={x} scope="col" className="px-3.5 py-2.5 font-semibold">{x}</th>)}</tr></thead>
        <tbody className="divide-y divide-dash-border bg-dash-surface">{p.items.map(row=><tr key={row.student_id}><td className="px-3.5 py-2.5 font-mono text-xs tabular-nums sm:text-sm">{row.student_id}</td><td className="px-3.5 py-2.5 font-medium">{row.student_name}</td><td className="px-3.5 py-2.5">{row.program_code}</td><td className="px-3.5 py-2.5 tabular-nums">{row.year_level}</td><td className="px-3.5 py-2.5 capitalize">{row.category}</td></tr>)}</tbody>
      </table></div>
      <nav aria-label="Preview participant pages" className="flex flex-wrap gap-2 items-center">
        <span>Page {page.offset/ENTRY_PAGE_SIZE+1}</span>
        <Button type="button" variant="outline" disabled={page.offset===0} onClick={()=>void load(page.offset-ENTRY_PAGE_SIZE,page.diagnosticOffset,p.preview_token)}>Previous participants</Button>
        <Button type="button" variant="outline" disabled={page.offset+ENTRY_PAGE_SIZE>=p.total} onClick={()=>void load(page.offset+ENTRY_PAGE_SIZE,page.diagnosticOffset,p.preview_token)}>Next participants</Button>
      </nav>
      <h3 className="font-medium">Checkpoint rules in preview</h3>
      {p.checkpoints.map(x=><div key={x.checkpoint_id}><p>{x.label} · {x.direction}</p><RuleSummary point={x}/></div>)}
      {p.unresolved_officer_count>0&&<><h3 className="font-medium">Unresolved officer identities</h3>
        <p>Resolve with the authorized operator and refresh. No fallback classification is available.</p>
        <ul>{page.diagnostics.map(x=><li key={x.user_id} className="break-all">{x.user_id} · {x.reason.replaceAll("_"," ")}</li>)}</ul>
        <nav aria-label="Unresolved officer pages" className="flex flex-wrap gap-2 items-center">
          <span>Page {page.diagnosticOffset/ENTRY_PAGE_SIZE+1}</span>
          <Button type="button" variant="outline" disabled={page.diagnosticOffset===0} onClick={()=>void load(page.offset,page.diagnosticOffset-ENTRY_PAGE_SIZE,p.preview_token)}>Previous officers</Button>
          <Button type="button" variant="outline" disabled={page.diagnosticOffset+ENTRY_PAGE_SIZE>=p.unresolved_officer_count} onClick={()=>void load(page.offset,page.diagnosticOffset+ENTRY_PAGE_SIZE,p.preview_token)}>Next officers</Button>
        </nav>
      </>}
      {p.can_freeze?<RegisteredSetupForm key={p.preview_token} event={event} kind="freeze" label="Freeze obligations permanently" variant="danger">
        <input type="hidden" name="preview_token" value={p.preview_token}/>
        <input type="hidden" name="reviewed_setup" value={page.reviewedSetup}/>
        <input type="hidden" name="reviewed_grace" value={JSON.stringify(page.publicationGrace)}/>
        <label className="flex gap-2"><input type="checkbox" name="confirm_freeze" value="yes" required/> I reviewed this preview and confirm the irreversible roster and checkpoint obligation freeze. This does not open the event.</label>
      </RegisteredSetupForm>:<p role="status">Freeze blocked by Backend readiness. Resolve outstanding setup and refresh preview.</p>}
    </fieldset>}
  </section>;
}
