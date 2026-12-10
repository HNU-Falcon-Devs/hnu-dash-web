"use client";

import { useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { parseIntent,validReason,type Intent } from "./contract";
import { submitDispute,type Outcome } from "./actions";

type Scope={actor:string;student:string;event:string;checkpoint:string};
const changed="dash:student-dispute-intent-changed";
const initial="!hydrating",unavailable="!storage-unavailable";
function subscribe(listener:()=>void){
  window.addEventListener("storage",listener);window.addEventListener(changed,listener);
  return ()=>{window.removeEventListener("storage",listener);window.removeEventListener(changed,listener);};
}
function read(key:string){try{return window.sessionStorage.getItem(key);}catch{return unavailable;}}
function write(key:string,value:string|null){
  if(value===null)window.sessionStorage.removeItem(key);
  else window.sessionStorage.setItem(key,value);
  window.dispatchEvent(new Event(changed));
}
function restore(raw:string|null,scope:Scope):Intent|null{
  if(!raw)return null;
  try{
    const i=parseIntent(JSON.parse(raw));
    return i&&i.actor===scope.actor&&i.student===scope.student&&i.event===scope.event&&i.checkpoint===scope.checkpoint?i:null;
  }catch{return null;}
}
export function DisputeForm({scope,revision,enabled,label}:{scope:Scope;revision:number;enabled:boolean;label:string}){
  const key="dash:student-dispute:"+[scope.actor,scope.student,scope.event,scope.checkpoint].join(":");
  const raw=useSyncExternalStore(subscribe,()=>read(key),()=>initial);
  const saved=restore(raw,scope);
  const ready=raw!==initial&&raw!==unavailable;
  const blockedStorage=raw===unavailable||ready&&raw!==null&&!saved;
  const [pending,setPending]=useState(false),[blocked,setBlocked]=useState(false);
  const [feedback,setFeedback]=useState<{success:boolean;text:string}|null>(null);
  const active=useRef(false),lock=useRef(false),message=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  useEffect(()=>{if(feedback)message.current?.focus();},[feedback]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(lock.current||blocked||!active.current)return;
    lock.current=true;setPending(true);setFeedback(null);
    const f=new FormData(e.currentTarget);
    let original:Intent|null=null;
    try{
      const current=read(key);
      original=restore(current,scope);
      const retry=original!==null;
      if(current!==null&&!original){setFeedback({success:false,text:"Original intent storage is unavailable or invalid. No request sent."});setBlocked(true);return;}
      if(retry){
        if(f.get("retry_exact")!=="yes"){setFeedback({success:false,text:"Explicitly confirm recovery of the exact original request."});return;}
      }else{
        const reason=f.get("reason");
        if(!enabled||f.get("confirm_submit")!=="yes"||f.get("retry_exact")==="yes"||!validReason(reason)){
          setFeedback({success:false,text:"Review the current checkpoint, enter a valid reason and confirm submission."});return;
        }
        original=parseIntent({...scope,request:crypto.randomUUID(),reason,reviewedRevision:revision});
        if(!original){setFeedback({success:false,text:"Request could not be prepared."});return;}
        // Same-tab recovery only. Raw reason is necessary for exact replay;
        // never store evidence, credentials or a second replacement UUID.
        write(key,JSON.stringify(original));
      }
      if(!original||!active.current)return;
      const result:Outcome=await submitDispute(original,retry);
      if(!active.current)return;
      const stored=restore(read(key),scope);
      if(!stored||JSON.stringify(stored)!==JSON.stringify(original)){
        setFeedback({success:false,text:"Stored request changed. Do not submit a replacement; reconcile with support."});setBlocked(true);return;
      }
      if(result.status==="confirmed"){
        write(key,null);
        setFeedback({success:true,text:result.replayed?"Backend confirmed the original submission receipt (exact replay). Reload to review its current history.":"Backend confirmed your submission. Reload to review its current history; this is not a decision."});
      }else{
        // A later rejection cannot establish the outcome of an earlier ambiguous attempt.
        if(result.definitive&&!retry)write(key,null);
        setFeedback({success:false,text:result.message+(retry&&result.definitive?" The original intent remains retained.":"")});
      }
      setBlocked(true);
    }catch{
      if(active.current){setFeedback({success:false,text:"Outcome unavailable. If an original request was stored, recover only that exact request after reviewing current attendance."});setBlocked(true);}
    }finally{lock.current=false;if(active.current)setPending(false);}
  }
  return <section className="space-y-3">
    {blockedStorage?<p role="alert">Original request storage is unavailable or invalid. No new request will be sent.</p>:
      <form onSubmit={submit} aria-label={"Dispute "+label} aria-busy={pending} className="space-y-3">
        {saved?<fieldset disabled={pending||blocked} className="min-w-0 space-y-3">
          <legend className="font-semibold">Recover original request</legend>
          <p className="text-sm text-dash-muted">An unresolved request is retained in this browser tab. Review the current attendance above. Only the exact original payload can be retried, including after a deadline or lock; the Backend decides whether it was already admitted.</p>
          <p className="whitespace-pre-wrap break-words rounded-lg border border-dash-border p-3 text-sm">{saved.reason}</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="retry_exact" value="yes" required/> Recover this exact original request.</label>
          <Button type="submit" isLoading={pending}>Recover original dispute</Button>
        </fieldset>:enabled&&!blocked?<fieldset disabled={!ready||pending} className="min-w-0 space-y-3">
          <legend className="font-semibold">Submit a dispute</legend>
          <label className="block space-y-1 text-sm"><span>Reason</span><textarea name="reason" required rows={3} className="dash-focus block w-full rounded-lg border border-dash-control bg-dash-surface p-3" /></label>
          <p className="text-sm text-dash-muted">Up to 1,000 characters after trimming and 4,000 UTF-8 bytes. Do not include sensitive documents or evidence content. The exact reason is retained in this tab until the request is resolved.</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm_submit" value="yes" required/> I reviewed this original missed checkpoint and confirm this dispute.</label>
          <Button type="submit" isLoading={pending}>Submit dispute</Button>
          <p className="text-sm text-dash-muted">Admission depends on the Backend deadline, lock and current identity. A submitted dispute is not an approval.</p>
        </fieldset>:null}
      </form>}
    {feedback&&<p ref={message} tabIndex={-1} role={feedback.success?"status":"alert"} aria-live="polite">{feedback.text}</p>}
    {blocked&&<Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload current attendance</Button>}
  </section>;
}
