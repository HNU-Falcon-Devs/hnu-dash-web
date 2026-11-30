"use client";

import { createContext, useContext, useState, useActionState, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { EventFields } from "@/app/organizations/[id]/events/event-form";
import { formatManila, validateDraftEvent } from "@/app/organizations/[id]/events/validation";
import { createRegisteredEvent, mutateRegisteredEvent, type SetupKind, type SetupState } from "./entry-actions";
import { uuid } from "./contract";
import { validateCheckpoint } from "@/app/organizations/[id]/events/[eventId]/checkpoints/validation";
import { ENTRY_PAGE_SIZE, parseIntent, type CreationIntent, type ManagedEvent } from "./entry-contract";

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
function restore(raw:string|null,actor:string,org:string):CreationIntent|null {
  if(!raw) return null;
  try { return parseIntent(JSON.parse(raw),actor,org); }
  catch { return null; }
}

export function RegisteredCreateForm({actor,organizationId,enabled}:{
  actor:string;organizationId:string;enabled:boolean;
}) {
  // Only normalized event setup and a random request UUID are retained; no student,
  // token, credential or evidence data. A new account has a separate storage key.
  const key="dash:entry:create:"+actor+":"+organizationId;
  const raw=useSyncExternalStore(subscribe,()=>readIntent(key),()=>initialStorage);
  const intent=restore(raw,actor,organizationId);
  const active=useRef(true);
  const locked=useRef(false);
  const feedback=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const [state,action,pending]=useActionState(async (_prior:SetupState, form:FormData):Promise<SetupState>=>{
    if(locked.current) return {status:"error",message:"Creation request already in flight."};
    locked.current=true;
    try {
      const stored=readIntent(key);
      const saved=restore(stored,actor,organizationId);
      const retry=saved!==null;
      let original=saved;
      if(stored!==null&&!saved) return {status:"error",message:"Stored creation intent is unavailable or invalid. Resolve it before another request."};
      if(retry) {
        if(form.get("retry_exact")!=="yes") return {status:"error",message:"An unresolved original request exists. Retry its exact payload explicitly."};
      } else {
        if(!enabled||form.get("retry_exact")==="yes") return {status:"error",message:"New creation is disabled or the original request is unavailable."};
        const parsed=validateDraftEvent(form);
        if(!parsed.input) return {status:"error",message:parsed.message};
        original=parseIntent({...parsed.input,actorId:actor,organizationId,requestId:crypto.randomUUID()},actor,organizationId);
        if(!original) return {status:"error",message:"Invalid creation intent."};
        // Persist before dispatch. A lost Server Action response cannot create a new request ID.
        writeIntent(key,JSON.stringify(original));
      }
      if(!original) return {status:"error",message:"Original request unavailable."};
      const result=await createRegisteredEvent(original,retry);
      if(!active.current) return {status:"error",message:"Scope changed. Restore the original account to reconcile its request."};
      const current=restore(readIntent(key),actor,organizationId);
      if(!current||JSON.stringify(current)!==JSON.stringify(original))
        return {status:"error",message:"Stored intent changed. Do not issue another request; reconcile with support."};
      if(result.status==="confirmed") {
        writeIntent(key,null);
        return {status:"success",message:"Backend confirmed the original draft receipt and refreshed event. "+(result.replayed?"Exact replay. ":"")+"Event ID: "+result.eventId};
      }
      // A definitive rejection of the first dispatch proves no creation;
      // after ambiguity even a later denial is not proof of the original outcome.
      if(result.status==="rejected"&&!retry) writeIntent(key,null);
      return {status:"error",message:result.message};
    } catch {
      return {status:"error",message:"Creation outcome unavailable. If an original intent exists, retry only that intent."};
    } finally {locked.current=false;}
  },initial);
  useEffect(()=>{if(state.message) feedback.current?.focus();},[state]);
  const ready=raw!==initialStorage&&raw!==storageFailure;
  return <section className="space-y-3">
    {!enabled&&<p role="status">New policy-2 creation is disabled by the Backend. Existing registered events and exact creation recovery remain available.</p>}
    {raw===storageFailure||ready&&raw!==null&&!intent
      ? <p role="alert">Creation intent storage is unavailable or invalid. No new request will be sent. Resolve the original workflow with support.</p>
      : <form action={action} aria-label="Create draft event" className="space-y-4" aria-busy={pending}>
        {intent ? <fieldset disabled={pending} className="space-y-3">
          <legend>Unresolved original creation request</legend>
          <p>{intent.title} · {formatManila(intent.startsAt)} – {formatManila(intent.endsAt)} · Years {intent.yearLevels.join(", ")}</p>
          <p>Request: {intent.requestId}. Only this original payload can be retried, even if creation is now disabled.</p>
          <label className="flex gap-2"><input type="checkbox" name="retry_exact" value="yes" required/> Retry this exact original request.</label>
          <Button type="submit" isLoading={pending}>Retry original creation</Button>
        </fieldset> : enabled&&<fieldset disabled={!ready||pending} className="space-y-4">
          <EventFields/>
          <Button type="submit" isLoading={pending}>Create draft event</Button>
        </fieldset>}
        {state.message&&<p ref={feedback} tabIndex={-1} role={state.status==="success"?"status":"alert"} aria-live="polite">{state.message}</p>}
      </form>}
  </section>;
}

const SetupBoundary=createContext<{begin:()=>boolean;finish:(reload:boolean)=>void}|null>(null);
export function RegisteredSetupBoundary({children}:{children:ReactNode}) {
  const lock=useRef(false);
  const [busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false);
  const begin=()=>{
    if(lock.current) return false;
    lock.current=true;setBusy(true);return true;
  };
  const finish=(reload:boolean)=>{
    lock.current=reload;setBusy(false);setBlocked(reload);
  };
  return <SetupBoundary.Provider value={{begin,finish}}>
    <fieldset disabled={busy||blocked} aria-busy={busy} className="min-w-0 space-y-6">{children}</fieldset>
    {blocked&&<p role="status">Review authoritative event state before another setup action. <Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload event</Button></p>}
  </SetupBoundary.Provider>;
}

export function RegisteredSetupForm({event,kind,label,children,checkpointId,assignmentId,staffOffset,variant="primary"}:{
  event:ManagedEvent;kind:SetupKind;label:string;children?:ReactNode;checkpointId?:string;
  assignmentId?:string;staffOffset?:number;variant?:"primary"|"danger";
}) {
  const lock=useRef(false);
  const feedback=useRef<HTMLParagraphElement>(null);
  const boundary=useContext(SetupBoundary);
  const isCreate=kind==="create-checkpoint";
  const key="dash:entry:checkpoint:"+event.actor_id+":"+event.organization_id+":"+event.event_id;
  const raw=useSyncExternalStore(subscribe,()=>isCreate?readIntent(key):null,()=>isCreate?initialStorage:null);
  const storedId=uuid(raw)?raw:null;
  const observed=event.checkpoints.find(p=>p.checkpoint_id===storedId);
  const storageBlocked=isCreate&&raw!==null&&!storedId;
  const [state,action,pending]=useActionState(async(prior:SetupState, form:FormData):Promise<SetupState>=>{
    if(lock.current||prior.reloadRequired||(boundary&&!boundary.begin())) return {status:"error",message:"Reload current event state before another action.",reloadRequired:true};
    lock.current=true;
    let reload=true;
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
        const id=saved??crypto.randomUUID();
        if(saved===null) writeIntent(key,id);
        form.set("checkpoint_id",id);
      } else if(checkpointId) form.set("checkpoint_id",checkpointId);
      if(assignmentId) form.set("assignment_id",assignmentId);
      if(staffOffset!==undefined) form.set("staff_offset",String(staffOffset));
      const result=await mutateRegisteredEvent(kind,event.organization_id,event.event_id,event.actor_id,form);
      if(isCreate&&result.status==="success"&&readIntent(key)===form.get("checkpoint_id")) writeIntent(key,null);
      reload=result.reloadRequired===true;
      return result;
    } catch { return {status:"error",message:"Outcome unconfirmed. Reload and reconcile authoritative state before acting again.",reloadRequired:true}; }
    finally {lock.current=false;boundary?.finish(reload);}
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
        <Button type="submit" variant={variant} isLoading={pending}>{label}</Button>
      </>}
    </fieldset>}
    {state.message&&<p ref={feedback} tabIndex={-1} role={state.status==="success"?"status":"alert"} aria-live="polite">{state.message}</p>}
    {state.reloadRequired&&<Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload authoritative event state</Button>}
  </form>;
}

export function RegisteredOpenForm({event}:{event:ManagedEvent}) {
  return <RegisteredSetupForm event={event} kind="open" label="Open policy-2 event" variant="danger">
    <p>Opening is irreversible and does not freeze the roster, create preparations, close the event or finalize attendance.</p>
    <label className="flex gap-2"><input type="checkbox" name="confirm_open" value="yes" required/> I confirm opening this event with the frozen roster and checkpoints.</label>
    {event.prepared_assignment_count===0&&<>
      <p role="alert">No effective prepared Staff. Opening is permitted only with separate explicit acknowledgement. This is not synchronization readiness.</p>
      <label className="flex gap-2"><input type="checkbox" name="ack_no_prepared" value="yes" required/> I acknowledge opening with zero effective prepared Staff.</label>
    </>}
  </RegisteredSetupForm>;
}
export function RegisteredAssignForm({event,candidates}:{event:ManagedEvent;candidates:{user_id:string}[]}) {
  return <RegisteredSetupForm event={event} kind="assign" label="Assign event Staff">
    <label className="block">Assign active organization Staff
      <select name="staff_user_id" required defaultValue="" className={field}>
        <option value="" disabled>Choose an Auth user UUID</option>
        {candidates.map(member=><option key={member.user_id} value={member.user_id}>{member.user_id}</option>)}
      </select>
    </label>
    <p>Membership is a candidate only; the Backend checks verified identity and active assignment uniqueness.</p>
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
