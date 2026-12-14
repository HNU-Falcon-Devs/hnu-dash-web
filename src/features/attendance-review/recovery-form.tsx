"use client";
import Link from "next/link";
import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type FormEvent,type ReactNode} from "react";
import {useRouter} from "next/navigation";
import type {Dispute} from "@/features/student-attendance/contract";
import {Button} from "@/components/ui/button";
import {digest,keyFor,parseSaved,parseIntent,reasonOk,OUTCOMES,type Draft,type Saved,type Intent,type Verdict} from "./intent";
import {sendReview,type Outcome} from "./actions";

const changed="dash:review-intent-changed",hydrating="!hydrating",unavailable="!unavailable";
// Shared across mounts in this document; not a cross-tab lock.
const inFlight=new Set<string>();
// One exact observed unresolved entry per actor, for this document only.
// A missing/replaced entry is not a disposition. No additional durable storage.
const observed=new Map<string,string>();
const changedIntent="!changed-intent";
function subscribe(fn:()=>void){
  window.addEventListener(changed,fn);window.addEventListener("storage",fn);
  return ()=>{window.removeEventListener(changed,fn);window.removeEventListener("storage",fn);};
}
function read(key:string){
  try{return window.sessionStorage.getItem(key);}catch{return unavailable;}
}
function trackedRead(key:string){
  const raw=read(key),known=observed.get(key);
  if(known!==undefined)return raw===known?raw:changedIntent;
  const saved=decode(raw);
  if(raw!==null&&saved&&keyFor(saved.intent.actor)===key)observed.set(key,raw);
  return raw;
}
function write(key:string,expected:string|null,value:string|null){
  if(trackedRead(key)!==expected)throw Error("Intent changed");
  if(value===null)window.sessionStorage.removeItem(key);
  else window.sessionStorage.setItem(key,value);
  if(read(key)!==value)throw Error("Intent not confirmed");
  // Only a matched, verified disposition calls the clear path. Publish the
  // memory transition before notifying other mounted forms of the new slot.
  if(value===null){
    if(observed.get(key)===expected)observed.delete(key);
  }else observed.set(key,value);
  window.dispatchEvent(new Event(changed));
}
function decode(raw:string|null):Saved|null{
  try{return raw===null?null:parseSaved(JSON.parse(raw));}catch{return null;}
}
export type Choice={label:string;draft:Draft};
function label(i:Intent){
  return i.kind==="grant"?(i.active?"Grant review delegation":"Revoke review delegation"):
    i.kind==="lock"?"Permanently lock attendance":i.escalation?"Escalate rejected dispute":"Decide dispute";
}
type DecisionIntent=Extract<Intent,{kind:"decision"}>;
const DecisionRefresh=createContext<{blocked:boolean;confirm:(intent:DecisionIntent,text:string)=>void}|null>(null);
// Stay mounted across case revisions (and an unavailable reread), but not
// across actor/student/organization/event/case changes. The revision-keyed
// recovery form below still resets all reviewed inputs on a new case view.
export function DecisionRefreshBoundary({decisions,children}:{decisions:Dispute["decisions"]|null;children:ReactNode}){
  const router=useRouter();
  const [confirmed,setConfirmed]=useState<{intent:DecisionIntent;text:string}|null>(null);
  const feedback=useRef<HTMLParagraphElement>(null);
  const i=confirmed?.intent;
  const refreshed=!!i&&!!decisions?.some(d=>d.request_id===i.request&&d.revision===i.revision+1&&d.status===i.outcome&&
    d.reviewer_id===i.actor&&d.authority===i.token.split(":")[0]&&d.escalation===i.escalation&&d.physical_evidence_examined===i.evidence);
  const blocked=confirmed!==null&&!refreshed;
  useEffect(()=>{if(confirmed)feedback.current?.focus();},[confirmed]);
  function confirm(intent:DecisionIntent,text:string){
    setConfirmed({intent,text});
    try{router.refresh();}catch{/* keep confirmation and the safe reload fallback */}
  }
  return <DecisionRefresh.Provider value={{blocked,confirm}}>
    <fieldset disabled={blocked} className="min-w-0 space-y-4">{children}</fieldset>
    {confirmed&&<p ref={feedback} tabIndex={-1} role="status" aria-live="polite">{confirmed.text} {refreshed?"Authoritative decision history refreshed.":"Refreshed decision history has not been verified. Reload if it remains unavailable."}</p>}
    {blocked&&<Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload authoritative state</Button>}
  </DecisionRefresh.Provider>;
}
export function RecoveryForm({actor,student,choices=[],recoveryOnly=false}:{actor:string;student:string|null;choices?:Choice[];recoveryOnly?:boolean}){
  const refresh=useContext(DecisionRefresh);
  const key=keyFor(actor);
  const raw=useSyncExternalStore(subscribe,()=>trackedRead(key),()=>hydrating);
  const saved=decode(raw),ready=raw!==hydrating;
  const matched=saved?.intent.actor===actor&&(saved.intent.kind!=="decision"||saved.intent.student===student);
  const invalid=ready&&raw!==null&&(!saved||!matched);
  const [reason,setReason]=useState(""),[choice,setChoice]=useState("0"),[verdict,setVerdict]=useState<Verdict|"">(""),
    [evidence,setEvidence]=useState<""|"yes"|"no">(""),[confirmed,setConfirmed]=useState(false),
    [pending,setPending]=useState(false),[done,setDone]=useState(false),[feedback,setFeedback]=useState<{ok:boolean;text:string}|null>(null);
  const [initiated,setInitiated]=useState<string|null>(null);
  const mounted=useRef(false),message=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{if(feedback)message.current?.focus();},[feedback]);
  const chosen=choices[Number(choice)];
  const activeIntent=saved&&matched?saved.intent:null;
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!mounted.current||pending||done||refresh?.blocked||inFlight.has(key)||!confirmed||!ready||invalid)return;
    inFlight.add(key);setPending(true);setFeedback(null);
    let original:Saved|null=null,stored:string|null=null;
    const current=trackedRead(key);
    const retry=current!==null;
    try{
      if(current!==raw)throw Error("Intent changed");
      if(retry){
        if(!recoveryOnly&&(!saved||!matched||initiated!==saved.intent.request))throw Error("Original scope unavailable");
        original=decode(current);
        if(!original||original.intent.actor!==actor||original.intent.kind==="decision"&&original.intent.student!==student)throw Error("Original scope unavailable");
        if(!reasonOk(original.intent,reason)||await digest(original.intent,reason)!==original.digest){
          setFeedback({ok:false,text:"Reason or original payload does not match. No request sent; retain the original intent."});return;
        }
        stored=current;
      }else{
        if(recoveryOnly||!chosen)return;
        const d=chosen.draft;
        if(d.actor!==actor||d.kind==="decision"&&(d.student!==student||!verdict||!evidence))return;
        const i=parseIntent({...d,...(d.kind==="decision"?{outcome:verdict,evidence:evidence==="yes"}:{}),version:1,request:crypto.randomUUID()});
        if(!i||!reasonOk(i,reason)){
          setFeedback({ok:false,text:"Enter a valid reason and confirm the original operation."});return;
        }
        original={intent:i,digest:await digest(i,reason)};
        stored=JSON.stringify(original);
        if(!mounted.current||trackedRead(key)!==null)throw Error("Intent changed");
        write(key,null,stored);setInitiated(i.request);
      }
      if(!mounted.current||!original||trackedRead(key)!==stored)throw Error("Intent changed");
      const result:Outcome=await sendReview(original,reason,retry);
      if(!mounted.current)return;
      if(trackedRead(key)!==stored){
        setFeedback({ok:false,text:"Stored intent changed. Do not send a replacement; seek authorized reconciliation."});setDone(true);return;
      }
      if(result.status==="confirmed"){
        write(key,stored,null);setReason("");setDone(true);
        const text=result.replayed?"Backend confirmed the exact original receipt (historical replay).":"Backend confirmed the original request receipt.";
        if(refresh&&original.intent.kind==="decision"&&!recoveryOnly)refresh.confirm(original.intent,text);
        else setFeedback({ok:true,text:text+" Reload to see current state."});
      }else{
        if(result.status==="rejected"&&!retry){write(key,stored,null);setReason("");setDone(true);}
        setFeedback({ok:false,text:result.message+(retry?" The original intent remains retained.":"")});
      }
    }catch{
      if(mounted.current)setFeedback({ok:false,text:"Recovery or storage unavailable. Do not replace an unresolved request; seek authorized reconciliation."});
    }finally{
      inFlight.delete(key);
      if(mounted.current){setPending(false);setConfirmed(false);}
    }
  }
  const original=activeIntent&&recoveryOnly?activeIntent:null;
  // Only the form that originated the request retains the reason in memory.
  // After navigation/reload, the dedicated recovery page asks for exact re-entry.
  const sameMount=activeIntent&&initiated===activeIntent.request;
  const recover=!!activeIntent&&(recoveryOnly||!!sameMount);
  const hasForm=ready&&!invalid&&!done&&(recover||raw===null&&!recoveryOnly&&!!chosen);
  const kind=activeIntent?.kind??chosen?.draft.kind;
  return <section aria-label="Request recovery" className="space-y-3 rounded-lg border border-dash-control p-4">
    {raw===changedIntent?<p role="alert">Stored intent changed or disappeared without a verified disposition. No new request will be sent. Seek authorized reconciliation.</p>:
      invalid&&<p role="alert">Original intent is unavailable, corrupted or belongs to a different linked identity. No new request will be sent. Seek authorized reconciliation.</p>}
    {ready&&!invalid&&activeIntent&&!recover&&<p role="status">An unresolved request exists in this tab. <Link className="underline" href="/events/recovery">Recover the exact original request</Link>. No replacement is permitted.</p>}
    {ready&&raw===null&&recoveryOnly&&!done&&<p>No retained request is available in this tab. This does not prove that no earlier request committed. If an outcome was lost, seek authorized reconciliation before acting again.</p>}
    {original&&<div className="text-sm space-y-1">
      <p className="font-semibold">{label(original)}</p>
      <p className="break-all">Organization: {original.org}</p>
      {"event" in original&&<p className="break-all">Event: {original.event}</p>}
      {original.kind==="decision"&&<p className="break-all">Dispute: {original.dispute} · Revision {original.revision} · {original.outcome} · Physical evidence examined: {original.evidence?"Yes":"No"}</p>}
      {original.kind==="grant"&&<p className="break-all">Member: {original.user} · Grant revision {original.revision}</p>}
      <p className="break-all">Request: {original.request}</p>
    </div>}
    {hasForm&&<form onSubmit={submit} autoComplete="off" aria-label={recover?"Recover original request":"Confirm review operation"} className="space-y-3" aria-busy={pending}>
      <fieldset disabled={pending} className="space-y-3 min-w-0">
        {!recover&&<>
          <label className="block">Operation<select className="block w-full dash-focus border rounded p-2 bg-dash-surface" value={choice} onChange={e=>{setChoice(e.target.value);setConfirmed(false);setReason("");setVerdict("");setEvidence("");}}>
            {choices.map((x,i)=><option key={i} value={String(i)}>{x.label}</option>)}</select></label>
          {chosen?.draft.kind==="decision"&&<>
            <label className="block">Outcome<select className="block w-full dash-focus border rounded p-2 bg-dash-surface" required value={verdict} onChange={e=>{setVerdict(e.target.value as Verdict);setConfirmed(false);}}>
              <option value="">Choose outcome</option>{OUTCOMES.map(x=><option key={x} value={x}>{x.replaceAll("_"," ")}</option>)}</select></label>
            <label className="block">Physical evidence examined<select className="block w-full dash-focus border rounded p-2 bg-dash-surface" required value={evidence} onChange={e=>{setEvidence(e.target.value as ""|"yes"|"no");setConfirmed(false);}}>
              <option value="">Choose yes or no</option><option value="no">No</option><option value="yes">Yes</option></select></label>
            <p className="text-sm">Physical evidence stays external. This indicator does not establish custody or independent validation.</p>
          </>}
        </>}
        {kind!=="grant"&&<><label className="block">{recover?"Exact original reason":"Reason"}<textarea autoComplete="off" rows={4} required className="block w-full dash-focus border rounded p-2 bg-dash-surface" value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
          <p className="text-sm">1–1,000 characters after outer ASCII whitespace trimming; up to 4,000 UTF-8 bytes. Do not include sensitive documents or evidence content. The exact reason stays in memory only; after reload, re-enter it exactly or seek authorized reconciliation.</p></>}
        {kind==="lock"&&<p className="text-sm font-semibold">Administrative lock is permanent. It does not change FINALIZED capture state. The Backend verifies the deadline and all unresolved cases.</p>}
        <label className="flex gap-2 items-start"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{recover?"I explicitly confirm recovery of the exact original request.":"I reviewed this operation and explicitly confirm submission."}</label>
        <Button type="submit" variant={kind==="lock"?"danger":"primary"} isLoading={pending}>{recover?"Recover exact request":"Submit confirmed operation"}</Button>
      </fieldset>
    </form>}
    {feedback&&raw!==changedIntent&&<p ref={message} tabIndex={-1} role={feedback.ok?"status":"alert"}>{feedback.text}</p>}
    {done&&(!refresh||feedback)&&<Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload authoritative state</Button>}
    {ready&&raw!==null&&<p className="text-sm text-dash-muted">If exact recovery is unavailable, stop and contact an authorized organization Head or platform administrator through the approved support process. A current list or lock status cannot establish the original outcome. Do not open a replacement request.</p>}
  </section>;
}
