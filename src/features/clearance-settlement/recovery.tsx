"use client";
import { useState,useRef,useLayoutEffect,useSyncExternalStore,type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { parseMeta,parseSaved,parseValues,digest,keyFor,valueFields,type Choice,type Values,type Saved } from "./intent";
import { sendClearance } from "./actions";

const changed="dash:clearance-settlement-intent-changed",hydrating="!hydrating",unavailable="!unavailable",changedIntent="!changed";
const observed=new Map<string,string>(),inFlight=new Set<string>();
function decode(raw:string|null):Saved|null{
  try{return raw===null?null:parseSaved(JSON.parse(raw));}catch{return null;}
}
function read(key:string){
  try{return window.sessionStorage.getItem(key);}catch{return unavailable;}
}
export function trackedRead(key:string){
  const raw=read(key),known=observed.get(key);
  if(known!==undefined)return raw===known?raw:changedIntent;
  const parsed=decode(raw);
  if(raw!==null&&parsed&&keyFor(parsed.meta.actor)===key)observed.set(key,raw);
  return raw;
}
export function write(key:string,expected:string|null,value:string|null){
  if(trackedRead(key)!==expected)throw Error("Intent changed");
  if(value===null)window.sessionStorage.removeItem(key);
  else window.sessionStorage.setItem(key,value);
  if(read(key)!==value)throw Error("Intent not confirmed");
  if(value===null){if(observed.get(key)===expected)observed.delete(key);}
  else observed.set(key,value);
  window.dispatchEvent(new Event(changed));
}
function subscribe(fn:()=>void){
  window.addEventListener(changed,fn);window.addEventListener("storage",fn);
  return ()=>{window.removeEventListener(changed,fn);window.removeEventListener("storage",fn);};
}
const input="block w-full rounded border border-dash-control bg-dash-surface p-2 dash-focus";
const labels:Record<string,string>={student:"Original target student ID",amount:"Original amount (integer centavos)",rate:"Original slot rate (integer centavos)",before:"Original assessment before correction (integer centavos)",reason:"Reason",reference:"External reference (optional)",starts:"Start (exact offset-aware timestamp)",ends:"End (exact offset-aware timestamp)"};
const numberFields=["amount","rate","before"];
function formValues(values:Values):Record<string,string>{
  return Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v===null?"":String(v)]));
}
function toValues(kind:keyof typeof valueFields,strings:Record<string,string>):Values|null{
  const v:Values={};
  for(const name of valueFields[kind]){
    const raw=strings[name]??"";
    if(numberFields.includes(name)){
      if(!/^(0|[1-9][0-9]{0,7})$/.test(raw))return null;
      v[name]=Number(raw);
    }else v[name]=name==="reference"&&raw===""?null:raw;
  }
  return v;
}
export function ClearanceRecovery({actor,linked,choice,onDisposition,onSettled}:{actor:string;linked:string|null;choice:Choice|null;onDisposition:()=>void;onSettled?:()=>void}){
  const key=keyFor(actor);
  const raw=useSyncExternalStore(subscribe,()=>trackedRead(key),()=>hydrating);
  const saved=decode(raw),meta=saved&&saved.meta.actor===actor?saved.meta:null;
  const ready=raw!==hydrating,invalid=ready&&raw!==null&&!meta;
  const [values,setValues]=useState<Record<string,string>>(()=>choice?formValues(choice.values):{});
  const [confirmed,setConfirmed]=useState(false),[pending,setPending]=useState(false),[done,setDone]=useState(false);
  const [notice,setNotice]=useState<{ok:boolean;text:string}|null>(null);
  const [original,setOriginal]=useState<{request:string;values:Values}|null>(null);
  const mounted=useRef(false),message=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useLayoutEffect(()=>{if(notice)message.current?.focus();},[notice]);
  const kind=meta?.kind??choice?.draft.kind, retry=!!meta, sameMount=!!meta&&original?.request===meta.request;
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!ready||invalid||!kind||!confirmed||pending||done||inFlight.has(key)||!mounted.current)return;
    inFlight.add(key);setPending(true);setNotice(null);
    try{
      const current=trackedRead(key);
      if(current!==raw)throw Error("Intent changed");
      const recovering=current!==null;
      const m=recovering?decode(current)?.meta:choice?parseMeta({...choice.draft,version:1,actor,request:crypto.randomUUID()}):null;
      if(!m||m.actor!==actor)throw Error("Intent unavailable");
      const candidate=recovering&&original?.request===m.request?original.values:toValues(m.kind,values);
      const v=parseValues(m,candidate,linked);
      if(!v){setNotice({ok:false,text:"Enter valid original values and confirm. No request sent."});return;}
      const d=await digest(m,v,linked);
      let stored=current;
      if(recovering){
        if(decode(current)?.digest!==d){setNotice({ok:false,text:"Original payload or identity does not match. No request sent; retain the original intent."});return;}
      }else{
        stored=JSON.stringify({meta:m,digest:d});
        if(!mounted.current||trackedRead(key)!==null)throw Error("Intent changed");
        write(key,null,stored);
      }
      setOriginal({request:m.request,values:v});
      if(!mounted.current||trackedRead(key)!==stored)throw Error("Intent changed");
      const result=await sendClearance({meta:m,digest:d},v,{actor,linked},recovering);
      if(!mounted.current)return;
      if(trackedRead(key)!==stored)throw Error("Intent changed");
      if(result.status==="confirmed"||result.status==="rejected"&&!recovering){
        write(key,stored,null);setOriginal(null);setValues({});setDone(true);onSettled?.();
        setNotice({ok:result.status==="confirmed",text:result.status==="confirmed"?(result.replayed?"Exact historical receipt confirmed. Refresh current state.":"Original request receipt confirmed. Refresh current state."):result.message});
      }else setNotice({ok:false,text:result.message+" Original intent retained. Do not submit a replacement."});
    }catch{
      if(mounted.current)setNotice({ok:false,text:"Recovery or storage unavailable. Do not replace an unresolved request; seek authorized reconciliation."});
    }finally{
      inFlight.delete(key);
      if(mounted.current){setPending(false);setConfirmed(false);}
    }
  }
  return <section aria-label="Clearance and settlement request recovery" className="space-y-3 rounded-lg border border-dash-control p-4">
    <h3 className="font-semibold">Confirm or recover a request</h3>
    {!ready?<p role="status">Checking retained request…</p>:invalid?<p role="alert">Stored request changed, is corrupted or unavailable. No replacement is permitted. Seek authorized reconciliation.</p>:retry?<div className="space-y-1 break-all">
      <p role="status">An unresolved request exists. Recover only this exact original request, even if the period has ended.</p>
      <p>Operation: {meta.kind} · Request: {meta.request}</p>
      {Object.entries(meta.f).map(([k,v])=><p className="text-sm" key={k}>{k}: {v}</p>)}
      {!sameMount&&<p>Re-enter the original omitted values exactly, not values from a refreshed record.</p>}
    </div>:!choice&&!done?<p>No retained request in this tab. This does not establish that a lost request did not commit. Select an operation below, or seek authorized reconciliation if an outcome was lost.</p>:null}
    {ready&&!invalid&&!done&&kind&&(retry||choice)&&<form onSubmit={submit} autoComplete="off" aria-label={retry?"Recover original clearance or settlement request":"Confirm clearance or settlement operation"} className="space-y-3" aria-busy={pending}>
      <fieldset disabled={pending} className="space-y-3 min-w-0">
        {!retry&&choice&&<div className="space-y-1 break-all"><p className="font-semibold">{choice.label}</p>{Object.entries(choice.draft.f).map(([k,v])=><p className="text-sm" key={k}>{k}: {v}</p>)}</div>}
        {valueFields[kind].map(name=>{
          const readOnly=sameMount||(!retry&&((["student","amount","rate","before"].includes(name))||(kind==="extend"&&name==="starts")||(kind==="close"&&(name==="starts"||name==="ends"))));
          const value=sameMount?String(original?.values[name]??""):values[name]??"";
          return <label key={name} className="block">{labels[name]}
            {name==="reason"?<textarea className={input} rows={3} autoComplete="off" required readOnly={readOnly} value={value} onChange={e=>{setValues(p=>({...p,[name]:e.target.value}));setConfirmed(false);}}/>:
              <input className={input} autoComplete="off" inputMode={numberFields.includes(name)?"numeric":"text"} required={name!=="reference"} readOnly={readOnly} value={value}
                placeholder={name==="starts"||name==="ends"?"2026-12-13T08:00:00+08:00":undefined} onChange={e=>{setValues(p=>({...p,[name]:e.target.value}));setConfirmed(false);}}/>}
          </label>;
        })}
        {["open","extend","close","schedule"].includes(kind)&&<p className="text-sm">Use explicit offset-aware times (Philippine time is +08:00). End is exclusive. Backend clock controls admission.</p>}
        {kind==="record"&&<p>Record the full current positive assessment externally settled. This is not payment processing or an official receipt.</p>}
        {kind==="reverse"&&<p>Reverse the original active record only. This does not refund or move money.</p>}
        <label className="flex gap-2 items-start"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} required/>I confirm {retry?"exact replay of the original request":"this new operation and the displayed scope"}.</label>
        <Button type="submit" isLoading={pending}>{retry?"Recover exact request":"Submit confirmed operation"}</Button>
      </fieldset>
    </form>}
    {notice&&<p ref={message} tabIndex={-1} role={notice.ok?"status":"alert"}>{notice.text}</p>}
    {done&&<Button type="button" variant="outline" onClick={onDisposition}>Refresh authoritative state</Button>}
    {retry&&<p className="text-sm text-dash-muted">If exact recovery is unavailable, seek authorized institutional reconciliation. Current history is not universal proof of noncommit. Do not open a replacement.</p>}
  </section>;
}
