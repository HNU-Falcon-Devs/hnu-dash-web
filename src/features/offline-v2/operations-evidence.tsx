"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { Preparation, Summary } from "./contract";
import type { Snapshot } from "./manager";

type Evidence = Pick<Snapshot,"summary"|"preparations">;
type EvidenceState = Evidence|null|undefined;
const OperationsEvidence = createContext<{
  evidence:EvidenceState; publish:(snapshot:Snapshot|null)=>void;
}|null>(null);

// Only the registered organizer's validated readback feeds these display slots.
// Undefined means no refresh yet; null means pending or unavailable, never success.
export function OperationsEvidenceProvider({children}:{children:ReactNode}) {
  const [evidence,setEvidence]=useState<EvidenceState>(undefined);
  return <OperationsEvidence.Provider value={{evidence,publish:snapshot=>setEvidence(snapshot?{
    summary:snapshot.summary,preparations:snapshot.preparations,
  }:null)}}>{children}</OperationsEvidence.Provider>;
}
export function useOperationsEvidence() {
  return useContext(OperationsEvidence);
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
