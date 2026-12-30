"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { count, obj, parseSummary, sameTime, type FixtureContext } from "./contract";
import { createManager, fixtureSession, validReceipt, type Manager, type SessionState, type Transport } from "./manager";
import { RegisteredOrganizer } from "./organizer";
import { useOperationsEvidence } from "./operations-evidence";
import { registeredOrganizerContext, registeredOrganizerRpc } from "./registered-transport";
import { isOrganizerWrite, scopedOrganizerArgs } from "./organizer-rpc-contract";

export function recover(context:FixtureContext) {
  const key="dash:entry:organizer:"+context.actor_id+":"+context.organization_id+":"+context.event_id+(context.obligation_version===2?":obligations-2":"");
  const session=fixtureSession(context,"new-fixture");
  let prior:string|null=null;
  try {
    prior=window.sessionStorage.getItem(key);
    if(prior!==null) {
      const saved=obj(JSON.parse(prior)), request=obj(saved?.pending);
      const name=request?.name, before=parseSummary(request?.before,context.event_id);
      const args=typeof name==="string"&&isOrganizerWrite(name)?scopedOrganizerArgs(name,request?.args,context.event_id,context.obligation_version):null;
      const outcome=saved?.outcome;
      if(saved&&saved.pending===null&&context.obligation_version===2&&saved.outcome===null&&saved.finalization) {
        // A confirmed immutable finalization receipt may survive reload.
      } else if(!saved||!request||!before||!args||typeof name!=="string"||
        (request.expectedUploaded!==undefined&&!count(request.expectedUploaded))||
        (outcome!=="ambiguous"&&outcome!=="denied"&&outcome!=="conflict")) session.lost=true;
      else {
        session.pending={name,args,before,expectedUploaded:request.expectedUploaded as number|undefined};
        session.pendingOutcome=outcome;
      }
      if(saved?.finalization!==undefined) {
        const final=obj(saved.finalization), original=obj(final?.request);
        const priorSummary=parseSummary(original?.before,context.event_id);
        const finalArgs=scopedOrganizerArgs(original?.name,original?.args,context.event_id,context.obligation_version);
        if(context.obligation_version!==2||original?.name!=="finalize_event_obligations_v2"||!priorSummary?.can_finalize||!finalArgs)session.lost=true;
        else {
          const req={name:original.name,args:finalArgs,before:priorSummary};
          const receipt=validReceipt(context,req,final?.receipt);
          if(!receipt||session.pending&&JSON.stringify(session.pending)!==JSON.stringify(req))session.lost=true;
          else session.finalization={request:req,receipt};
        }
      }
    }
  } catch { session.lost=true; }
  function persist(state:SessionState) {
    if(state.lost) return;
    // Compare the stored intent before replacing/clearing it. An old mount
    // cannot erase a newer mount's unresolved request.
    if(window.sessionStorage.getItem(key)!==prior) throw new Error("Organizer intent changed");
    const next=state.pending||state.finalization?JSON.stringify({pending:state.pending,outcome:state.pending?state.pendingOutcome??"ambiguous":null,
      ...(state.finalization?{finalization:state.finalization}:{})}):null;
    if(next===prior) return;
    if(next===null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key,next);
    prior=next;
  }
  return {session,persist};
}
export function RegisteredOrganizerMount({context}:{context:FixtureContext}) {
  const [manager,setManager]=useState<Manager|null>(null);
  const publish=useOperationsEvidence()?.publish;
  const publishRef=useRef(publish);
  useEffect(()=>{publishRef.current=publish;},[publish]);
  const [loading,setLoading]=useState(false);
  const active=useRef(true), lock=useRef(false), requestSeq=useRef(0);
  useLayoutEffect(()=>{
    active.current=true;
    return()=>{active.current=false;requestSeq.current+=1;lock.current=false;};
  },[]);
  const load=useCallback(async()=>{
    if(lock.current) return;
    const seq=++requestSeq.current;
    lock.current=true;setLoading(true);publishRef.current?.(null);
    try {
      const {session,persist}=recover(context);
      const transport:Transport={
        async verify(expected) {
          if(!active.current||seq!==requestSeq.current) return false;
          const actual=await registeredOrganizerContext(expected);
          if(!active.current||seq!==requestSeq.current||!actual||
            (session.closedAt!==null&&!sameTime(actual.closed_at,session.closedAt))) return false;
          // Closure can be established by another authorized manager while
          // this view is mounted. Use only the authoritative actual timestamp.
          session.closedAt=actual.closed_at;
          return true;
        },
        async rpc(name,args) {
          if(!active.current||seq!==requestSeq.current) return {data:null,error:{code:"42501"}};
          return registeredOrganizerRpc(context,name,args);
        },
      };
      const next=createManager(context,transport,session,persist);
      await next.refresh();
      if(active.current&&seq===requestSeq.current) {setManager(next);publishRef.current?.(next.current());}
    } finally {
      if(seq===requestSeq.current) {
        lock.current=false;
        if(active.current) setLoading(false);
      }
    }
  },[context]);
  useEffect(()=>{
    void load();
    return()=>{requestSeq.current+=1;lock.current=false;};
  },[load]);
  return manager?<RegisteredOrganizer manager={manager}/>:
    <div className="space-y-3">
      <p>Load authenticated, scoped organizer evidence. No mutation occurs on loading.</p>
      <Button type="button" onClick={()=>void load()} isLoading={loading}>Reload organizer</Button>
    </div>;
}
