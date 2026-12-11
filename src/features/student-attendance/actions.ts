"use server";

import { isIdentityTransportSafe } from "@/lib/supabase/env";
import { parseIntent,parseReceipt,eligible } from "./contract";
import { studentAccess,sameStudent,readDetail,readLock } from "./server";

export type Outcome={status:"confirmed";replayed:boolean}|{status:"invalid"|"denied"|"deadline"|"locked"|"stale"|"busy"|"conflict"|"unknown";message:string;definitive:boolean};
const unavailable="Your own attendance or current linked identity could not be verified. Reload the original account before proceeding.";
const unknown="Submission outcome is unconfirmed. Retain the exact original request; do not create a replacement.";
function failure(status:Exclude<Outcome["status"],"confirmed">,message:string,definitive=false):Outcome {
  return {status,message,definitive};
}
export async function submitDispute(raw:unknown,retry:boolean):Promise<Outcome> {
  const intent=parseIntent(raw);
  if(!intent||typeof retry!=="boolean")return failure("invalid","Invalid original request.",true);
  try {
    const auth=await studentAccess();
    if(auth.status!=="linked"||auth.context.session.actor!==intent.actor||auth.context.student!==intent.student||!isIdentityTransportSafe())
      return failure("denied",unavailable,true);
    const context=auth.context;
    const read=await readDetail(context,intent.event);
    if(read.status!=="available")return failure(read.status==="denied"||read.status==="scope-changed"?"denied":"stale",unavailable,true);
    const detail=read.value,slot=detail.checkpoints.find(p=>p.checkpoint_id===intent.checkpoint);
    // Exact recovery may replay the original admitted receipt even after adjudication/lock.
    // It may never target an originally optional or accepted slot.
    if(!slot||!slot.required||slot.accepted_evidence)return failure("denied","This original slot is unavailable for submission.",true);
    if(!retry){
      if(slot.dispute)return failure("conflict","A dispute already exists for this checkpoint. Review the existing history.",true);
      if(!eligible(slot)||detail.effective.revision!==intent.reviewedRevision)return failure("stale","Attendance changed. Reload and review the current record before a new request.",true);
      const lock=await readLock(context,detail);
      if(lock.status!=="available")return failure("stale","Administrative status is unavailable. Reload before submission.",true);
      if(lock.value.status==="LOCKED")return failure("locked","Attendance is administratively locked.",true);
    }
    if(!await sameStudent(context))return failure("denied",unavailable,true);
    // No local clock admission, no fallback RPC, no student/actor selector.
    const result=await context.session.client.rpc("submit_attendance_dispute_v1",{p_event_id:intent.event,p_checkpoint_id:intent.checkpoint,p_request_id:intent.request,p_reason:intent.reason});
    if(!await sameStudent(context))return failure("unknown",unknown);
    if(result.error){
      const code=result.error.code,message=result.error.message;
      if(code==="23505")return failure("conflict","Request or checkpoint already conflicts with a stored dispute. Review current history; do not replace the original request.",true);
      if(code==="42501")return failure("denied","The Backend denied this request or its current scope.",true);
      if(code==="22023")return failure("invalid","The Backend rejected the request payload.",true);
      if(code==="55P03")return failure("busy","The Backend is busy. Review authoritative state before any further explicit action.",true);
      if(code==="55000"){
        if(message==="Dispute deadline elapsed")return failure("deadline","The Backend's dispute deadline has elapsed.",true);
        if(message==="Event administratively locked")return failure("locked","The Backend reports an administrative lock.",true);
        return failure("stale","The Backend rejected the current state or admission conditions. Reload and review.",true);
      }
      return failure("unknown",unknown);
    }
    const receipt=parseReceipt(result.data,intent);
    if(!receipt)return failure("unknown",unknown);
    // Re-read current own history; a historical receipt is not a current verdict.
    const current=await readDetail(context,intent.event);
    if(current.status!=="available")return failure("unknown",unknown);
    const dispute=current.value.checkpoints.find(p=>p.checkpoint_id===intent.checkpoint)?.dispute;
    if(!dispute||dispute.dispute_id!==receipt.disputeId||dispute.request_id!==intent.request||dispute.reason!==intent.reason)
      return failure("unknown",unknown);
    return {status:"confirmed",replayed:receipt.replayed};
  }catch{return failure("unknown",unknown);}
}
