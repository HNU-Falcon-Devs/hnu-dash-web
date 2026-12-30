"use client";

import { createContext, useContext, useState, useActionState, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { EventFields } from "@/app/organizations/[id]/events/event-form";
import { formatManila, manilaLocalToOffset, validateDraftEvent } from "@/app/organizations/[id]/events/validation";
import { createRegisteredEvent, mutateRegisteredEvent, type SetupKind, type SetupState, type ConfirmedSetupRefresh } from "./entry-actions";
import { uuid, sameTime, utc } from "./contract";
import { useAssignmentAvailability } from "./operations-evidence";
import { staffLabel,type StaffCandidate,type PublicationEligibility } from "@/lib/pilot-scoped-reads";
import { validateCheckpoint } from "@/app/organizations/[id]/events/[eventId]/checkpoints/validation";
import { ENTRY_PAGE_SIZE, parseIntent } from "./entry-contract";
import { audience, draftObligation, formatPairs, parseObligationIntent, isObligationIntent, isObligationEvent, ruleForm, rules, type Audience, type EntryIntent, type EntryEvent, type Pair, type Rules } from "./obligation-contract";
import { AudienceFields, AudienceSummary, type AudienceSelectionSummary } from "./obligation-fields";
import type { PopulationSummary } from "@/lib/institutional-roster";

const initial:SetupState={status:"idle",message:""};
const field="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950";
const storageFailure="!storage-unavailable";
const initialStorage="!initial";
const intentChanged="dash-entry-intent-changed";
function subscribe(listener:()=>void) {
  window.addEventListener("storage",listener);
  window.addEventListener(intentChanged,listener);
  return ()=>{
    window.removeEventListener("storage",listener);
    window.removeEventListener(intentChanged,listener);
  };
}
function readIntent(key:string) {
  try { return window.sessionStorage.getItem(key); }
  catch { return storageFailure; }
}
function writeIntent(key:string,value:string|null) {
  if(value===null) window.sessionStorage.removeItem(key);
  else window.sessionStorage.setItem(key,value);
  window.dispatchEvent(new Event(intentChanged));
}
function restore(raw:string|null,actor:string,org:string):EntryIntent|null {
  if(!raw) return null;
  try { const value=JSON.parse(raw);return value?.obligationVersion===2?parseObligationIntent(value,actor,org):parseIntent(value,actor,org); }
  catch { return null; }
}

export function RegisteredCreateForm({actor,organizationId,enabled,version=1,population=null,orgSummary=null,recoveryOnly=false,publicationEligibility=null}:{
  actor:string;organizationId:string;enabled:boolean;version?:1|2;population?:Pair[]|null;orgSummary?:PopulationSummary|null;recoveryOnly?:boolean;publicationEligibility?:PublicationEligibility|null;
}) {
  // Only normalized event setup and a random request UUID are retained; no student,
  // token, credential or evidence data. A new account has a separate storage key.
  const key="dash:entry:create:"+actor+":"+organizationId;
  const raw=useSyncExternalStore(subscribe,()=>readIntent(key),()=>initialStorage);
  const storedIntent=restore(raw,actor,organizationId);
  const intent=storedIntent&&(isObligationIntent(storedIntent)?2:1)===version?storedIntent:null;
  const foreignIntent=storedIntent!==null&&intent===null;
  const active=useRef(true);
  const locked=useRef(false);
  const feedback=useRef<HTMLParagraphElement>(null);
  const [draftMeta,setDraftMeta]=useState({title:"",startsAt:"",endsAt:""});
  const [formResetKey,setFormResetKey]=useState(0);
  const [dismissedEventId,setDismissedEventId]=useState<string|null>(null);
  const [audienceSummary,setAudienceSummary]=useState<AudienceSelectionSummary>({
    regularMode:"selected",
    officerMode:"disabled",
    regularPairs:[],
    officerPairs:[],
    regularActiveCount:orgSummary?0:null,
    officerActiveCount:null,
  });
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  type SavedDraft={title:string;startsAt:string;endsAt:string;audience:Audience|null;yearLevels:number[]|null};
  const [state,action,pending]=useActionState<SetupState & {createdEventId?:string;savedDraft?:SavedDraft},FormData>(async (_prior, form)=>{
    if(locked.current) return {status:"error",message:"Creation request already in flight."};
    locked.current=true;
    try {
      const stored=readIntent(key);
      const saved=restore(stored,actor,organizationId);
      if(saved&&(isObligationIntent(saved)?2:1)!==version)return {status:"error",message:"Reconcile the original request in its own obligation version."};
      const retry=saved!==null;
      let original=saved;
      if(stored!==null&&!saved) return {status:"error",message:"Stored creation intent is unavailable or invalid. Resolve it before another request."};
      if(retry) {
        if(form.get("retry_exact")!=="yes") return {status:"error",message:"An unresolved original request exists. Retry its exact payload explicitly."};
      } else {
        if(!enabled||!active.current||form.get("retry_exact")==="yes") return {status:"error",message:"New creation is disabled or the original request is unavailable."};
        const scope={actorId:actor,organizationId,requestId:crypto.randomUUID()};
        if(version===2) {
          const parsed=population?draftObligation(form,population):null;
          if(!parsed){
            const rawTitle=String(form.get("title")??"").trim();
            const parsedFormStart=manilaLocalToOffset(form.get("starts_at"));
            const parsedFormEnd=manilaLocalToOffset(form.get("ends_at"));
            if(rawTitle.length<2||rawTitle.length>160||!parsedFormStart||!parsedFormEnd||utc(parsedFormStart)!>=utc(parsedFormEnd)!) {
              return {status:"error",message:"Enter an event title and a valid schedule (end time must be after start time)."};
            }
            return {status:"error",message:"Select at least one audience group (or enable officer attendance) from the organization's roster."};
          }
          original=parseObligationIntent({...parsed,...scope,obligationVersion:2},actor,organizationId);
        } else {
          const parsed=validateDraftEvent(form);
          if(!parsed.input) return {status:"error",message:parsed.message};
          original=parseIntent({...parsed.input,...scope},actor,organizationId);
        }
        if(!original) return {status:"error",message:"Invalid creation intent."};
        // Persist before dispatch. A lost Server Action response cannot create a new request ID.
        writeIntent(key,JSON.stringify(original));
      }
      if(!original) return {status:"error",message:"Original request unavailable."};
      if(!active.current)return {status:"error",message:"Scope changed; retain original request for reconciliation."};
      const result=await createRegisteredEvent(original,retry);
      if(!active.current) return {status:"error",message:"Scope changed. Restore the original account to reconcile its request."};
      const current=restore(readIntent(key),actor,organizationId);
      if(!current||JSON.stringify(current)!==JSON.stringify(original))
        return {status:"error",message:"Stored intent changed. Do not issue another request; reconcile with support."};
      if(result.status==="confirmed") {
        writeIntent(key,null);
        const savedDraft:SavedDraft={
          title:original.title,
          startsAt:original.startsAt,
          endsAt:original.endsAt,
          audience:isObligationIntent(original)?original.audience:null,
          yearLevels:isObligationIntent(original)?null:original.yearLevels,
        };
        const message=version===2
          ?"Draft event saved."+(result.replayed?" Matched existing draft.":"")+(typeof result.publicationGraceDays==="number"
            ?" Attendance publication enabled ("+result.publicationGraceDays+"-day dispute window)."
            :" Check publication settings on the next screen.")
          :"Backend confirmed the original draft receipt and refreshed event. "+(result.replayed?"Exact replay. ":"")+"Event ID: "+result.eventId;
        return {status:"success",createdEventId:result.eventId,savedDraft,message};
      }
      // A definitive Backend rejection proves no creation, including on retry.
      // Ambiguous transport and inaccessible-authority outcomes remain stored.
      if(result.status==="rejected") writeIntent(key,null);
      return {status:"error",message:result.message};
    } catch {
      return {status:"error",message:"Creation outcome unavailable. If an original intent exists, retry only that intent."};
    } finally {locked.current=false;}
  },initial);
  useEffect(()=>{if(state.message) feedback.current?.focus();},[state]);
  const ready=raw!==initialStorage&&raw!==storageFailure;
  const hideRecoveryForm=recoveryOnly&&(raw===initialStorage||ready&&raw===null);
  if(hideRecoveryForm&&!state.message)return null;

  const trimmedTitle=draftMeta.title.trim();
  const parsedStart=manilaLocalToOffset(draftMeta.startsAt);
  const parsedEnd=manilaLocalToOffset(draftMeta.endsAt);
  const scheduleInverted=parsedStart!==null&&parsedEnd!==null&&utc(parsedStart)!>=utc(parsedEnd)!;
  const hasDetails=trimmedTitle.length>=2&&trimmedTitle.length<=160&&parsedStart!==null&&parsedEnd!==null&&utc(parsedStart)!<utc(parsedEnd)!;
  const hasAudience=audience(
    {
      regular:{mode:audienceSummary.regularMode,pairs:audienceSummary.regularPairs},
      officer:{mode:audienceSummary.officerMode,pairs:audienceSummary.officerPairs},
    },
    population??undefined,
  )!==null;
  const draftSaved=state.status==="success"&&Boolean(state.createdEventId)&&dismissedEventId!==state.createdEventId;
  const startAnotherDraft=()=>{
    setDismissedEventId(state.createdEventId??null);
    setDraftMeta({title:"",startsAt:"",endsAt:""});
    setAudienceSummary({
      regularMode:"selected",
      officerMode:"disabled",
      regularPairs:[],
      officerPairs:[],
      regularActiveCount:orgSummary?0:null,
      officerActiveCount:null,
    });
    setFormResetKey(k=>k+1);
  };
  const guidedSteps=[
    {label:"Event details",done:draftSaved||hasDetails,current:!draftSaved&&!hasDetails},
    {label:"Audience",done:draftSaved||hasAudience,current:!draftSaved&&hasDetails&&!hasAudience},
    {label:"Review & save draft",done:draftSaved,current:!draftSaved&&hasDetails&&hasAudience},
    {label:"Checkpoints & attendance",done:false,current:draftSaved},
  ];
  const syncMeta=(formEl:HTMLFormElement)=>{
    const fd=new FormData(formEl);
    setDraftMeta({
      title:String(fd.get("title")??""),
      startsAt:String(fd.get("starts_at")??""),
      endsAt:String(fd.get("ends_at")??""),
    });
  };
  const formatPreviewSchedule=()=>{
    if(!draftMeta.startsAt||!draftMeta.endsAt) return "Choose start and end times (Asia/Manila)";
    if(!parsedStart||!parsedEnd) return `${draftMeta.startsAt} – ${draftMeta.endsAt}`;
    return `${formatManila(parsedStart)} – ${formatManila(parsedEnd)} (Asia/Manila)`;
  };

  return <section className="space-y-4">
    {version===2&&!recoveryOnly&&(
      <ol aria-label="Event creation steps" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {guidedSteps.map((step,idx)=>(
          <li
            key={step.label}
            aria-current={step.current?"step":undefined}
            className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
              step.current
                ?"border-2 border-dash-focus bg-dash-brand-soft font-semibold text-dash-brand-text"
                :step.done
                  ?"border-dash-success-fg/25 bg-dash-success-bg/70 text-dash-success-fg"
                  :"border-dashed border-dash-border bg-dash-surface text-dash-muted"
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                step.current
                  ?"border-dash-focus bg-dash-primary text-dash-on-primary"
                  :step.done
                    ?"border-dash-success-fg bg-dash-success-fg/15 text-dash-success-fg"
                    :"border-current"
              }`}
            >
              {step.done?"✓":idx+1}
            </span>
            <span className="min-w-0 leading-snug">
              {step.label}
              <span className="sr-only">
                {step.current?" (current step)":step.done?" (completed)":" (upcoming)"}
              </span>
            </span>
          </li>
        ))}
      </ol>
    )}
    {!enabled&&!recoveryOnly&&<p role="status" className="rounded-lg border border-dash-warning-fg/25 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg">New event creation is currently disabled for this organization. Existing events and pending draft recovery remain available.</p>}
    {version===2&&!recoveryOnly&&ready&&raw===null&&!draftSaved&&<p role="status" className="rounded-lg border border-dash-border bg-dash-elevated/40 px-3.5 py-2.5 text-sm text-dash-muted">
      {publicationEligibility==="enabled"?"Publication is enabled at this read: a new event would enroll for original attendance publication."
        :publicationEligibility==="disabled"?"Warning: publication is disabled at this read. A new event would not enroll for original attendance publication."
        :publicationEligibility==="unavailable"?"Creation gates were closed at the publication check. Publication eligibility is unavailable."
        :"Publication eligibility could not be verified."} Settings can change before saving; the saved event confirms final publication details.
    </p>}
    {version===2&&!recoveryOnly&&!draftSaved&&(
      <details className="rounded-lg border border-dash-border bg-dash-surface px-3.5 py-2.5 text-sm">
        <summary className="dash-focus min-h-9 cursor-pointer py-1 font-medium text-foreground">
          Advanced setup &amp; draft recovery notes
        </summary>
        <div className="mt-2 space-y-2 border-t border-dash-border pt-2.5 text-xs text-dash-muted">
          <p>
            <strong className="font-semibold text-foreground">Draft first, checkpoints next:</strong> Saving creates an unfrozen DRAFT event. Nothing is published or frozen until you add checkpoints, preview the roster, and explicitly freeze it.
          </p>
          <p>
            <strong className="font-semibold text-foreground">How draft recovery works:</strong> If saving is interrupted by a network error or timeout, DASH keeps your exact creation request in this browser tab so you can safely retry it without creating duplicate drafts.
          </p>
        </div>
      </details>
    )}
    {!hideRecoveryForm&&!draftSaved&&(foreignIntent?<p role="status" className="rounded-lg border border-dash-warning-fg/25 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg">An unresolved request belongs to the other obligation version. Reconcile it there before creating any new event.</p>:raw===storageFailure||ready&&raw!==null&&!intent
      ? <p role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg">Creation intent storage is unavailable or invalid. No new request will be sent. Resolve the original workflow with support.</p>
      : <form
          key={formResetKey}
          action={action}
          aria-label={recoveryOnly?"Recover pending historical event creation":version===2?"Create A2 draft event":"Create draft event"}
          className="space-y-5"
          aria-busy={pending}
          onChange={e=>syncMeta(e.currentTarget)}
          onInput={e=>syncMeta(e.currentTarget)}
        >
        {intent ? <fieldset disabled={pending} className="space-y-3 rounded-xl border border-dash-warning-fg/30 bg-dash-warning-bg/50 p-4">
          <legend className="px-1 text-sm font-semibold text-foreground">Unresolved original creation request</legend>
          <p className="text-sm text-foreground">
            An earlier draft save did not receive a final confirmation. To prevent duplicate drafts, DASH saved your exact original request below. Retry it to confirm whether the draft was already created or submit it now.
          </p>
          <p className="text-sm font-medium text-foreground">{intent.title} · {formatManila(intent.startsAt)} – {formatManila(intent.endsAt)}</p>
          {isObligationIntent(intent)?<AudienceSummary value={intent.audience}/>:<p className="text-sm text-dash-muted">Years {intent.yearLevels.join(", ")}</p>}
          <p className="text-xs text-dash-muted">Request: {intent.requestId}. Only this original payload can be retried, even if creation is now disabled.</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="retry_exact" value="yes" required className="mt-0.5 accent-dash-primary"/> Retry this exact original request.</label>
          <Button type="submit" isLoading={pending}>Retry original creation</Button>
        </fieldset> : enabled&&<fieldset disabled={!ready||pending} className="space-y-5">
          <div className="space-y-4">
            {version===2&&<h4 className="text-sm font-semibold text-foreground">1. Event details &amp; schedule</h4>}
            <EventFields includeYears={version===1} idPrefix={version===2?"create-a2":undefined}/>
          </div>
          {version===2&&population&&(
            <div className="space-y-3 border-t border-dash-border pt-4">
              <h4 className="text-sm font-semibold text-foreground">2. Audience from authorized roster</h4>
              <AudienceFields population={population} orgSummary={orgSummary} onSelectionChange={setAudienceSummary}/>
            </div>
          )}
          {version===2&&(
            <section aria-label="Review draft event" className="space-y-3 rounded-xl border border-dash-border bg-dash-elevated/40 p-4">
              <h4 className="text-sm font-semibold text-foreground">3. Review &amp; save draft</h4>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-dash-muted">Event title</dt>
                  <dd className="mt-0.5 font-medium text-foreground">{draftMeta.title.trim()||"Not entered yet"}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-dash-muted">Schedule</dt>
                  <dd className="mt-0.5 text-foreground">
                    {formatPreviewSchedule()}
                    {scheduleInverted&&<span className="mt-1 block text-xs font-medium text-dash-error-fg">End time must be after start time.</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-dash-muted">Regular student audience</dt>
                  <dd className="mt-0.5 text-foreground">
                    {audienceSummary.regularMode==="disabled"
                      ?"Disabled"
                      :audienceSummary.regularPairs.length===0
                        ?"None selected yet"
                        :audienceSummary.regularPairs.map(p=>`${p.program_code} Year ${p.year_level}`).join("; ")}
                    {audienceSummary.regularMode==="selected"&&audienceSummary.regularActiveCount!==null&&audienceSummary.regularPairs.length>0&&(
                      <span className="ml-1.5 text-xs tabular-nums text-dash-muted">
                        ({audienceSummary.regularActiveCount.toLocaleString()} active {audienceSummary.regularActiveCount===1?"student":"students"})
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-dash-muted">Officer audience</dt>
                  <dd className="mt-0.5 text-foreground">
                    {audienceSummary.officerMode==="disabled"
                      ?"Disabled"
                      :audienceSummary.officerMode==="all_eligible"
                        ?"All eligible officers within population"
                        :audienceSummary.officerPairs.length===0
                          ?"None selected yet"
                          :audienceSummary.officerPairs.map(p=>`${p.program_code} Year ${p.year_level}`).join("; ")}
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-dash-muted">
                Save this draft first. On the next screen, configure checkpoints and attendance rules before previewing and freezing the roster.
              </p>
            </section>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" isLoading={pending}>{version===2?"Create A2 draft event":"Create draft event"}</Button>
          </div>
        </fieldset>}
      </form>)}
    {state.message&&(draftSaved||state.status!=="success")&&<p ref={feedback} tabIndex={-1} role={state.status==="success"?"status":"alert"} aria-live="polite"
      className={state.status==="success"
        ?"rounded-lg border border-dash-success-fg/25 bg-dash-success-bg px-3.5 py-2.5 text-sm text-dash-success-fg"
        :"rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg"}>
      {state.message}
    </p>}
    {draftSaved&&state.createdEventId&&(
      <section aria-label="Saved draft summary" className="space-y-4 rounded-xl border border-dash-focus/30 bg-dash-brand-soft/45 p-4">
        {state.savedDraft&&(
          <dl className="grid gap-2.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-dash-muted">Saved event</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{state.savedDraft.title}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-dash-muted">Schedule</dt>
              <dd className="mt-0.5 text-foreground">{formatManila(state.savedDraft.startsAt)} – {formatManila(state.savedDraft.endsAt)} (Asia/Manila)</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-dash-muted">Saved audience</dt>
              <dd className="mt-0.5 text-foreground">
                {state.savedDraft.audience
                  ?<AudienceSummary value={state.savedDraft.audience}/>
                  :<span>Years {state.savedDraft.yearLevels?.join(", ")}</span>}
              </dd>
            </div>
          </dl>
        )}
        <div className="flex flex-col gap-3 border-t border-dash-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-foreground">
            <strong className="font-semibold">Draft saved.</strong> Next: configure checkpoints and attendance rules before previewing and freezing the roster.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="dash-focus inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-dash-primary px-4 text-sm font-semibold text-dash-on-primary no-underline shadow-xs hover:brightness-95 dark:hover:brightness-110" href={`/organizations/${organizationId}/events/${state.createdEventId}/checkpoints?policy=2${version===2?"&obligation=2":""}`}>Continue to checkpoints</Link>
            {!recoveryOnly&&enabled&&<Button type="button" variant="outline" onClick={startAnotherDraft}>Create another draft event</Button>}
          </div>
        </div>
      </section>
    )}
  </section>;
}

type GraceProjection={grace_days:number;revision:string}|null|undefined;
function sameAudience(a:Audience,b:Audience):boolean {
  return a.regular.mode===b.regular.mode&&a.officer.mode===b.officer.mode&&
    formatPairs(a.regular.pairs)===formatPairs(b.regular.pairs)&&
    formatPairs(a.officer.pairs)===formatPairs(b.officer.pairs);
}
function sameRules(a:Rules|null,b:Rules|null):boolean {
  if(a===null||b===null)return a===b;
  return a.regular_required===b.regular_required&&a.regular_rate_centavos===b.regular_rate_centavos&&
    a.officer_required===b.officer_required&&a.officer_rate_centavos===b.officer_rate_centavos;
}
function includesConfirmed(event:EntryEvent|undefined,expected:ConfirmedSetupRefresh,grace:GraceProjection):boolean {
  if(!event)return false;
  switch(expected.kind){
    case "checkpoint":return event.checkpoints.some(p=>p.checkpoint_id===expected.checkpointId);
    case "open":return event.state!=="DRAFT"&&sameTime(event.opened_at,expected.openedAt);
    case "freeze":return sameTime(event.roster_frozen_at,expected.frozenAt)&&event.roster_count===expected.rosterCount;
    case "draft":return isObligationEvent(event)&&event.title===expected.title&&sameTime(event.starts_at,expected.startsAt)&&sameTime(event.ends_at,expected.endsAt)&&sameAudience(event.audience,expected.audience);
    case "checkpoint-update":return event.checkpoints.some(p=>p.checkpoint_id===expected.checkpointId&&p.label===expected.label&&p.direction===expected.direction&&sameTime(p.opens_at,expected.opensAt)&&sameTime(p.closes_at,expected.closesAt)&&p.sort_order===expected.sortOrder&&sameRules(rules(p),expected.rules));
    case "checkpoint-delete":return !event.checkpoints.some(p=>p.checkpoint_id===expected.checkpointId);
    case "publication-grace":return grace?.grace_days===expected.days&&grace.revision===expected.revision;
  }
}
const requiresRefreshLock=(expected:ConfirmedSetupRefresh)=>
  expected.kind==="open"||expected.kind==="freeze"||expected.kind==="checkpoint-delete";
const SetupBoundary=createContext<{begin:()=>boolean;finish:(reload:boolean,confirmed?:SetupState)=>void;active:()=>boolean;reload:()=>void}|null>(null);
export function RegisteredSetupBoundary({children,event,reloadHref,publicationGrace}:{children:ReactNode;event?:EntryEvent;reloadHref?:string;publicationGrace?:GraceProjection}) {
  const router=useRouter();
  const scopeKey=event?`${event.actor_id}:${event.organization_id}:${event.event_id}`:"";
  const lock=useRef(false),live=useRef(false),currentEvent=useRef(event),currentGrace=useRef(publicationGrace),currentScope=useRef(scopeKey);
  const feedback=useRef<HTMLParagraphElement>(null);
  const [busy,setBusy]=useState(false),[blockedScope,setBlockedScope]=useState<string|null>(null);
  const [confirmedEntry,setConfirmedEntry]=useState<{state:SetupState;scope:string}|null>(null);
  const [settled,setSettled]=useState<SetupState|null>(null);
  const blocked=blockedScope!==null&&blockedScope===scopeKey;
  const confirmed=confirmedEntry&&confirmedEntry.scope===scopeKey?confirmedEntry.state:null;
  const matchesConfirmed=confirmed?.confirmedRefresh?includesConfirmed(event,confirmed.confirmedRefresh,publicationGrace):false;
  if(confirmed&&matchesConfirmed&&settled!==confirmed)setSettled(confirmed);
  const refreshed=confirmed!==null&&(settled===confirmed||matchesConfirmed);
  const awaiting=confirmed!==null&&!refreshed;
  const awaitingLock=awaiting&&confirmed?.confirmedRefresh!==undefined&&requiresRefreshLock(confirmed.confirmedRefresh);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useLayoutEffect(()=>{
    currentEvent.current=event;currentGrace.current=publicationGrace;currentScope.current=scopeKey;
    lock.current=busy||blocked||awaitingLock;
  },[event,publicationGrace,scopeKey,busy,blocked,awaitingLock]);
  useEffect(()=>{if(confirmed)feedback.current?.focus();},[confirmed]);
  const begin=()=>{
    if(lock.current||!live.current) return false;
    lock.current=true;
    // Action-state transitions may defer parent updates until the action
    // resolves. Lock the visible sibling controls before dispatch as well.
    flushSync(()=>{setBusy(true);setConfirmedEntry(null);setSettled(null);setBlockedScope(null);});
    return true;
  };
  const finish=(reload:boolean,result?:SetupState)=>{
    if(!live.current)return;
    const confirmedLock=!!result?.confirmedRefresh&&requiresRefreshLock(result.confirmedRefresh);
    lock.current=(reload&&!result)||confirmedLock;
    setBusy(false);
    setBlockedScope(reload&&!result?currentScope.current:null);
    if(result?.confirmedRefresh){
      const alreadyRefreshed=includesConfirmed(currentEvent.current,result.confirmedRefresh,currentGrace.current);
      setConfirmedEntry({state:result,scope:currentScope.current});
      if(alreadyRefreshed)setSettled(result);
      // A Server Action revalidation may already have delivered fresh props.
      // Otherwise request one read-only refresh; irreversible transitions stay locked until confirmed.
      else{
        try{router.refresh();}catch{/* keep confirmed feedback and reload fallback */}
      }
    }
  };
  const reload=()=>reloadHref?window.location.assign(reloadHref):window.location.reload();
  return <SetupBoundary.Provider value={{begin,finish,active:()=>live.current,reload}}>
    <fieldset disabled={busy||blocked||awaitingLock} aria-busy={busy} className="min-w-0 space-y-6">{children}</fieldset>
    {confirmed&&<p ref={feedback} tabIndex={-1} role="status" aria-live="polite">{confirmed.message} {refreshed?"Authoritative event state refreshed.":"Refreshed event state has not been verified. Reload if it remains unavailable."}</p>}
    {(blocked||awaiting)&&<p role="status">{blocked||awaitingLock?"Review authoritative event state before another setup action. ":"Refreshing authoritative event state in the background. "}<Button type="button" variant="outline" onClick={reload}>Reload event</Button></p>}
  </SetupBoundary.Provider>;
}

export function RegisteredSetupForm({event,kind,label,children,checkpointId,assignmentId,staffOffset,variant="primary"}:{
  event:EntryEvent;kind:SetupKind;label:string;children?:ReactNode;checkpointId?:string;
  assignmentId?:string;staffOffset?:number;variant?:"primary"|"danger";
}) {
  const lock=useRef(false);
  const feedback=useRef<HTMLParagraphElement>(null);
  const boundary=useContext(SetupBoundary);
  const assignmentAvailability=useAssignmentAvailability(event.event_id,event.state,event.capabilities.can_assign);
  const isCreate=kind==="create-checkpoint";
  const a2=isObligationEvent(event);
  const live=useRef(false);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const key="dash:entry:checkpoint:"+event.actor_id+":"+event.organization_id+":"+event.event_id+(a2?":obligations-2":"");
  const raw=useSyncExternalStore(subscribe,()=>isCreate?readIntent(key):null,()=>isCreate?initialStorage:null);
  const storedId=uuid(raw)?raw:null;
  const observed=event.checkpoints.find(p=>p.checkpoint_id===storedId);
  const storageBlocked=isCreate&&raw!==null&&!storedId;
  const [state,action,pending]=useActionState(async(prior:SetupState, form:FormData):Promise<SetupState>=>{
    if(kind==="assign"&&(!live.current||assignmentAvailability!=="available"))
      return {status:"error",message:"Current Staff assignment lifecycle is unavailable. Refresh before selecting Staff."};
    if(lock.current||prior.reloadRequired) return {status:"error",message:"Reload current event state before another action.",reloadRequired:true};
    if(boundary&&!boundary.begin())return prior;
    lock.current=true;
    let reload=true;
    let confirmed:SetupState|undefined;
    try {
      if(isCreate) {
        const saved=readIntent(key);
        if(saved!==null&&!uuid(saved)) return {status:"error",message:"Checkpoint intent storage unavailable. Reconcile before retrying.",reloadRequired:true};
        if(saved!==null&&(event.checkpoints.some(p=>p.checkpoint_id===saved)||form.get("retry_checkpoint")!=="yes"))
          return {status:"error",message:"Review the authoritative checkpoint and reconcile its original identifier.",reloadRequired:true};
        const parsed=validateCheckpoint(form,event);
        if(!parsed.input||parsed.input.sort_order<0) {
          reload=false;
          return {status:"error",message:parsed.message??"Sort order must be nonnegative."};
        }
        if(a2&&!ruleForm(form)) {
          reload=false;
          return {status:"error",message:"Invalid checkpoint category rules. Optional rates must be zero and rates must be integer centavos from 0 to 1,000,000."};
        }
        const id=saved??crypto.randomUUID();
        if(saved===null) writeIntent(key,id);
        form.set("checkpoint_id",id);
      } else if(checkpointId) form.set("checkpoint_id",checkpointId);
      if(assignmentId) form.set("assignment_id",assignmentId);
      if(staffOffset!==undefined) form.set("staff_offset",String(staffOffset));
      const result=a2?await mutateRegisteredEvent(kind,event.organization_id,event.event_id,event.actor_id,form,2,event.role):await mutateRegisteredEvent(kind,event.organization_id,event.event_id,event.actor_id,form);
      const refreshable=result.status==="success"&&result.confirmedRefresh&&boundary?.active();
      // Opening can remove this form during the action's route revalidation.
      // The scope-keyed boundary survives that expected removal.
      if(!live.current&&!refreshable)return {status:"error",message:"Scope changed. Reload and reconcile original outcome.",reloadRequired:true};
      if(isCreate&&result.status==="success"){
        if(readIntent(key)!==form.get("checkpoint_id"))return {status:"error",message:"Stored checkpoint intent changed. Reload and reconcile before acting again.",reloadRequired:true};
        writeIntent(key,null);
      }
      reload=result.reloadRequired===true;
      if(refreshable){
        confirmed=result;
        return {status:"success",message:""};
      }
      return result;
    } catch { return {status:"error",message:"Outcome unconfirmed. Reload and reconcile authoritative state before acting again.",reloadRequired:true}; }
    finally {lock.current=false;boundary?.finish(reload,confirmed);}
  },initial);
  useEffect(()=>{if(state.message) feedback.current?.focus();},[state]);
  return <form action={action} aria-label={label} aria-busy={pending} className="space-y-3">
    {!state.reloadRequired&&<fieldset disabled={pending||storageBlocked} className="space-y-3">
      {isCreate&&storageBlocked&&raw!==initialStorage&&<p role="alert">Checkpoint intent storage unavailable. Reconcile before creating another checkpoint.</p>}
      {isCreate&&observed?<div>
        <p role="status">The original checkpoint {observed.label} is present in the refreshed event. Review its configuration before clearing the creation intent.</p>
        <Button type="button" variant="outline" onClick={()=>{try{if(readIntent(key)===storedId)writeIntent(key,null);}catch{/* fail closed */}}}>Acknowledge existing checkpoint</Button>
      </div>:<>
        {isCreate&&storedId&&<><p role="alert">Original checkpoint {storedId} was not found in the refreshed event. Reconcile the outcome before explicitly submitting this same identifier.</p>
          <label className="flex gap-2"><input type="checkbox" name="retry_checkpoint" value="yes" required/> I reviewed current checkpoints and confirm creating with the original identifier.</label></>}
        {children}
        {a2&&(kind==="delete-checkpoint"||kind==="revoke")&&<label className="flex gap-2"><input type="checkbox" name="confirm_reconciled" value="yes" required/> I reviewed current setup and reconciled any earlier unconfirmed operation.</label>}
        <Button type="submit" variant={variant} className="min-h-11 w-full sm:w-auto" isLoading={pending}>{label}</Button>
      </>}
    </fieldset>}
    {state.message&&<p ref={feedback} tabIndex={-1} role={state.status==="success"?"status":"alert"} aria-live="polite">{state.message}</p>}
    {state.reloadRequired&&<Button type="button" variant="outline" onClick={()=>boundary?boundary.reload():window.location.reload()}>Reload authoritative event state</Button>}
  </form>;
}

export function RegisteredOpenForm({event}:{event:EntryEvent}) {
  return <RegisteredSetupForm event={event} kind="open" label="Open event" variant="danger">
    <p>Opening is irreversible and does not freeze the roster, create preparations, close the event or finalize attendance.</p>
    <label className="flex gap-2"><input type="checkbox" name="confirm_open" value="yes" required/> I confirm opening this event with the frozen roster and checkpoints.</label>
    {event.prepared_assignment_count===0&&<>
      <p role="alert">No effective prepared Staff. Opening is permitted only with separate explicit acknowledgement. This is not synchronization readiness.</p>
      <label className="flex gap-2"><input type="checkbox" name="ack_no_prepared" value="yes" required/> I acknowledge opening with zero effective prepared Staff.</label>
    </>}
  </RegisteredSetupForm>;
}
export function RegisteredAssignForm({event,candidates,offset=0}:{event:EntryEvent;candidates:StaffCandidate[];offset?:number}) {
  return <RegisteredSetupForm event={event} kind="assign" label="Assign event Staff">
    <label className="block">Assign active organization Staff
      <select key={offset+":"+candidates.map(x=>x.user_id).join(",")} name="staff_user_id" required defaultValue="" className={field}>
        <option value="" disabled>Choose Staff by name or Auth user UUID</option>
        {candidates.map(member=><option key={member.user_id} value={member.user_id}>{staffLabel(member)}</option>)}
      </select>
    </label>
    <p>Names are verified institutional labels when available. The exact UUID identifies the account; the Backend rechecks assignment eligibility.</p>
  </RegisteredSetupForm>;
}
export function EntryPager({root,offset,hasNext,name="results"}:{
  root:string;offset:number;hasNext:boolean;name?:string;
}) {
  return <nav aria-label={name+" pagination"} className="flex flex-wrap gap-4 text-sm">
    <span>Page {offset/ENTRY_PAGE_SIZE+1}</span>
    {offset>0&&<Link href={root+(offset/ENTRY_PAGE_SIZE)} className="underline">Previous {name}</Link>}
    {hasNext&&offset+ENTRY_PAGE_SIZE<=2147483647&&<Link href={root+(offset/ENTRY_PAGE_SIZE+2)} className="underline">Next {name}</Link>}
  </nav>;
}
