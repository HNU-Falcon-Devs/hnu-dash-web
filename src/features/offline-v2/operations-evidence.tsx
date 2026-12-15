"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import type { EntryEvent } from "./obligation-contract";
import type { Preparation, Summary } from "./contract";
import type { Snapshot } from "./manager";

type Evidence = Pick<Snapshot,"summary"|"preparations">;
type EvidenceState = Evidence|null|undefined;
type EvidenceRead={evidence:EvidenceState;assignmentClosed:boolean};
const closed=(state:Summary["event_state"])=>state==="SYNCING"||state==="FINALIZED";
const OperationsEvidence = createContext<(EvidenceRead&{
  eventId:string|null;publish:(snapshot:Snapshot|null)=>void;
})|null>(null);

// Only the registered organizer's validated readback feeds these display slots.
// Undefined means no refresh yet; null means pending or unavailable, never success.
export function OperationsEvidenceProvider({children,eventId,initialState=null}:{children:ReactNode;eventId:string|null;initialState?:Summary["event_state"]|null}) {
  // The parent keys this provider by actor, organization, event, role,
  // obligation version and section. A closure observed in that scope cannot
  // be undone by a failed refresh or an older OPEN snapshot.
  const initialClosed=initialState!==null&&closed(initialState);
  const [read,setRead]=useState<EvidenceRead>({evidence:undefined,assignmentClosed:initialClosed});
  // A same-scope server refresh may establish closure before the organizer
  // publishes. Remember that restriction too, even if later props regress.
  if(initialClosed&&!read.assignmentClosed)setRead({...read,assignmentClosed:true});
  return <OperationsEvidence.Provider value={{...read,assignmentClosed:read.assignmentClosed||initialClosed,eventId,publish:snapshot=>setRead(previous=>{
    const evidence=snapshot&&snapshot.summary.event_id===eventId?{
      summary:snapshot.summary,preparations:snapshot.preparations,
    }:null;
    return {evidence,assignmentClosed:previous.assignmentClosed||!!evidence&&closed(evidence.summary.event_state)};
  })}}>{children}</OperationsEvidence.Provider>;
}
export function useOperationsEvidence() {
  return useContext(OperationsEvidence);
}

// Display restriction only: the initial server capability and Backend
// mutation checks remain necessary; organizer evidence cannot grant authority.
export function useAssignmentAvailability(eventId:string,initial:Summary["event_state"],canAssign:boolean){
  const read=useOperationsEvidence();
  if(closed(initial)||read?.eventId===eventId&&read.assignmentClosed)return "closed";
  if(!canAssign||read&&read.eventId!==eventId)return "unavailable";
  if(read?.evidence===undefined)return "available";
  return read.evidence?.summary.event_id===eventId&&!closed(read.evidence.summary.event_state)
    ?"available":"unavailable";
}

export function OperationsAssignmentGate({eventId,initial,canAssign,reloadHref,children}:{
  eventId:string;initial:Summary["event_state"];canAssign:boolean;reloadHref:string;children:ReactNode;
}){
  const state=useAssignmentAvailability(eventId,initial,canAssign);
  if(state==="available")return <>{children}</>;
  return <div className="space-y-2">
    <p role="status">{state==="closed"
      ?"New Staff assignments are unavailable after collection closes. Review existing assignment history."
      :"New Staff assignment is unavailable while current lifecycle evidence is unverified. Refresh authoritative evidence or reload the event before selecting Staff."}</p>
    {state==="unavailable"&&<Button type="button" variant="outline" onClick={()=>window.location.assign(reloadHref)}>Reload event for Staff candidates</Button>}
  </div>;
}

export function OperationsStateBadge({initial,eventId}:{initial:Summary["event_state"];eventId:string}) {
  const evidence=useOperationsEvidence()?.evidence;
  const state=evidence===undefined?initial:evidence?.summary.event_id===eventId?evidence.summary.event_state:null;
  return <Badge aria-label="Event lifecycle" variant={state==="DRAFT"?"warning":"default"}>
    {evidence===undefined?"At page load: ":state?"":""}{state??"Current state unavailable"}
  </Badge>;
}

export function StaffAccounting({initial,eventId}:{initial:Preparation;eventId:string}) {
  const evidence=useOperationsEvidence()?.evidence;
  const matching=evidence?.summary.event_id===eventId?evidence.preparations.find(row=>
    row.assignment_id===initial.assignment_id&&row.staff_user_id===initial.staff_user_id&&
    row.preparation_id===initial.preparation_id):undefined;
  const row=evidence===undefined?initial:matching;
  return <span aria-label={"Preparation accounting for "+initial.assignment_id}>
    {evidence===undefined?"At page load: ":""}{row
      ? row.preparation_id===null?"No preparation":row.accounting?"Accounting: "+row.accounting.disposition:"Not accounted"
      : evidence===null?"Current accounting unavailable":"Accounting not on refreshed evidence page"}
  </span>;
}

export function OpeningReadiness({event,checkpointsHref,rosterHref,organizerAvailable}:{
  event:EntryEvent;checkpointsHref:string;rosterHref:string;organizerAvailable:boolean;
}){
  const read=useOperationsEvidence();
  const evidence=read?.evidence;
  const state=read&&read.eventId!==event.event_id?null:evidence===undefined?event.state:evidence?.summary.event_id===event.event_id?evidence.summary.event_state:null;
  const assignmentClosed=read?.eventId===event.event_id&&read.assignmentClosed;
  const frozen=event.roster_frozen_at!==null;
  const actionClass="dash-focus inline-flex min-h-11 items-center rounded-lg border border-dash-control bg-dash-primary px-3 py-2 text-sm font-medium text-dash-on-primary";
  return <section aria-label="Opening prerequisites" className="space-y-3">
    <div role="status" className="space-y-2 rounded-lg border border-dash-control bg-dash-elevated p-3">
      <h3 className="font-semibold">Next step</h3>
      {state===null?<p>Current lifecycle evidence is unavailable. Refresh organizer evidence or reload the event before acting.</p>:
        state!=="DRAFT"||assignmentClosed?<><p>{state==="OPEN"&&!assignmentClosed?"Collection is open. Continue Staff collection, then explicitly close when finished.":"Opening is no longer applicable. Review organizer evidence and reconciliation."}</p>
          {organizerAvailable?<Link className={actionClass} href="#organizer">Go to organizer</Link>:<p>Organizer evidence is unavailable. Reload before taking successor actions.</p>}</>:
        event.capabilities.can_open?<p>{event.prepared_assignment_count===0?"Ready for explicit opening with the required zero-prepared-Staff acknowledgement.":"Ready for explicit opening. Review the current roster and checkpoints."}</p>:
        event.checkpoints.length===0?<><p>No checkpoints are configured.{event.capabilities.can_edit?" Add a checkpoint first.":" Editing is unavailable; verify current access and setup."}</p>
          <Link className={actionClass} href={checkpointsHref}>Go to checkpoints</Link></>:
        !frozen?<><p>The roster is not frozen. {event.capabilities.can_freeze?"Review the roster and freeze when the Backend permits.":"Freezing is unavailable; verify current access and setup."}</p>
          <Link className={actionClass} href={rosterHref}>Go to roster</Link></>:
        <p>Opening readiness is not available from the current Backend capabilities. Reload and review setup; no additional prerequisite is assumed.</p>}
    </div>

    <dl className="grid gap-2 sm:grid-cols-2">
      <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Checkpoints</dt><dd className="font-semibold">{event.checkpoints.length} configured</dd></div>
      <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Roster</dt><dd className="font-semibold">{frozen?"Frozen · "+event.roster_count+" entries":"Not frozen"}</dd></div>
      <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Active Staff assignments</dt><dd className="font-semibold">{event.active_assignment_count}</dd></div>
      <div className="rounded-lg border border-dash-control p-3"><dt className="text-sm">Prepared Staff</dt><dd className="font-semibold">{event.prepared_assignment_count}</dd></div>
    </dl>
    {organizerAvailable&&<p className="text-sm">Setup counts are from page load. Current lifecycle comes from refreshed organizer evidence.</p>}
  </section>;
}
