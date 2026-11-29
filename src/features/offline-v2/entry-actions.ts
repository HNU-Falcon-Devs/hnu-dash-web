"use server";

import { revalidatePath } from "next/cache";
import { count, instant, obj, sameTime, uuid, type Row } from "./contract";
import { creationReceipt, parseIntent, parseManagedList, ENTRY_PAGE_SIZE, type CreationIntent } from "./entry-contract";
import { entryIdentity, managedEntry, entryStaff, canFreeze } from "./entry-server";
import { validateDraftEvent } from "@/app/organizations/[id]/events/validation";
import { validateCheckpoint } from "@/app/organizations/[id]/events/[eventId]/checkpoints/validation";

export type CreateResult =
  | { status:"confirmed"; eventId:string; createdAt:string; replayed:boolean }
  | { status:"rejected"|"unconfirmed"|"conflict"; message:string };
export type SetupState = { status:"idle"|"success"|"error"; message:string; reloadRequired?:boolean };
export type SetupKind = "edit"|"create-checkpoint"|"update-checkpoint"|"delete-checkpoint"|"freeze"|"assign"|"revoke"|"open";
const unavailable="Policy-2 scope or Backend capability is unavailable. Reload and verify your HNU account.";
const unresolved="Backend outcome is unconfirmed. Reload authoritative state and reconcile before another explicit action.";
const bad=(message:string):SetupState=>({status:"error",message,reloadRequired:true});
function refresh(org:string,event?:string) {
  const root="/organizations/"+org+"/events";
  revalidatePath(root);
  if(event) for(const section of ["checkpoints","roster","operations"]) revalidatePath(root+"/"+event+"/"+section);
}
export async function createRegisteredEvent(raw: CreationIntent, retry: boolean): Promise<CreateResult> {
  try {
    const auth=await entryIdentity();
    const intent=auth && parseIntent(raw,auth.actor,raw?.organizationId);
    if(!auth||!intent||typeof retry!=="boolean") return {status:"unconfirmed",message:unavailable};
    const { client, actor }=auth;
    const list=await client.rpc("list_managed_events_v2",{
      p_organization_id:intent.organizationId,p_limit:ENTRY_PAGE_SIZE,p_offset:0,
    });
    const gate=list.error?null:parseManagedList(list.data,intent.organizationId,0);
    if(!gate) return {status:"unconfirmed",message:unavailable};
    if(!gate.creation_enabled&&!retry) return {status:"rejected",message:"New policy-2 creation is disabled for this organization."};
    // The Backend's admission gate and actor/request receipt are authoritative,
    // including exact replay when creation has since been disabled.
    const result=await client.rpc("create_event_v2",{
      p_organization_id:intent.organizationId,p_request_id:intent.requestId,
      p_title:intent.title,p_starts_at:intent.startsAt,p_ends_at:intent.endsAt,p_target_year_levels:intent.yearLevels,
    });
    if(result.error) {
      if(result.error.code==="23505") return {status:"conflict",message:"Original request conflicts. Retain it and escalate; do not replace the request."};
      if(["42501","22023","55000"].includes(result.error.code)&&!retry)
        return {status:"rejected",message:"Backend rejected this initial creation request. No legacy creation was attempted."};
      return {status:"unconfirmed",message:"Creation is unconfirmed. Only the original request and payload may be retried."};
    }
    const receipt=creationReceipt(result.data,intent);
    if(!receipt||!await managedEntry(intent.organizationId,receipt.eventId,actor))
      return {status:"unconfirmed",message:"Original receipt or refreshed event could not be verified. Retain exact intent."};
    refresh(intent.organizationId,receipt.eventId);
    return {status:"confirmed",...receipt};
  } catch { return {status:"unconfirmed",message:"Creation outcome unconfirmed. Retain and retry the original request only."}; }
}

export async function mutateRegisteredEvent(kind:SetupKind, org:string, event:string, actor:string,
  form:FormData):Promise<SetupState> {
  try {
    if(!uuid(org)||!uuid(event)||!uuid(actor)||!(form instanceof FormData)) return bad(unavailable);
    const context=await managedEntry(org,event,actor);
    if(!context) return bad(unavailable);
    const {client,detail:d}=context;
    const base={p_event_id:event};
    let name:string, args:Row, verify:(r:Row)=>boolean;
    const checkpoint=form.get("checkpoint_id");
    const staff=form.get("staff_user_id");
    const assignment=form.get("assignment_id");
    const caps=d.capabilities;
    switch(kind) {
      case "edit": {
        const input=validateDraftEvent(form).input;
        if(!caps.can_edit||!input) return bad("Invalid or no longer editable draft. Reload to check the current setup.");
        name="update_draft_event_v2";args={...base,p_title:input.title,p_starts_at:input.startsAt,p_ends_at:input.endsAt,p_target_year_levels:input.yearLevels};
        verify=r=>r.state==="DRAFT";
        break;
      }
      case "create-checkpoint":
      case "update-checkpoint": {
        const input=validateCheckpoint(form,d).input;
        const existing=d.checkpoints.some(p=>p.checkpoint_id===checkpoint);
        if(!caps.can_edit||!uuid(checkpoint)||!input||input.sort_order<0||existing!==(kind==="update-checkpoint"))
          return bad("Invalid checkpoint or draft state. Reload before editing.");
        name="save_event_checkpoint_v2";args={...base,p_checkpoint_id:checkpoint,p_mode:kind==="create-checkpoint"?"create":"update",
          p_label:input.label,p_direction:input.direction,p_opens_at:input.opens_at,p_closes_at:input.closes_at,p_sort_order:input.sort_order};
        verify=r=>r.checkpoint_id===checkpoint&&r.label===input.label&&r.direction===input.direction&&
          sameTime(r.opens_at,input.opens_at)&&sameTime(r.closes_at,input.closes_at)&&r.sort_order===input.sort_order;
        break;
      }
      case "delete-checkpoint":
        if(!caps.can_edit||!uuid(checkpoint)||!d.checkpoints.some(p=>p.checkpoint_id===checkpoint)||form.get("confirm_delete")!=="yes")
          return bad("Confirm deletion of an editable checkpoint in this event.");
        name="delete_event_checkpoint_v2";args={...base,p_checkpoint_id:checkpoint};
        verify=r=>r.checkpoint_id===checkpoint&&r.deleted===true;
        break;
      case "freeze":
        if(!canFreeze(d)||form.get("confirm_freeze")!=="yes") return bad("Confirm freezing a draft with valid checkpoints.");
        name="freeze_event_roster_v2";args=base;
        verify=r=>instant(r.roster_frozen_at)&&count(r.roster_count)&&r.roster_count>0;
        break;
      case "assign":
        if(!caps.can_assign||!uuid(staff)) return bad("Assignment is unavailable in the current event state.");
        // Same scoped membership listing as v1; Backend also verifies identity and assignment uniqueness.
        { const member=await client.from("organization_memberships").select("user_id")
          .eq("organization_id",org).eq("user_id",staff).eq("role","staff").eq("active",true).maybeSingle();
          if(member.error||member.data?.user_id!==staff) return bad("Staff membership is unavailable or ineligible."); }
        name="assign_event_staff_v2";args={...base,p_staff_user_id:staff};
        verify=r=>r.staff_user_id===staff&&uuid(r.assignment_id)&&r.assigned_by===actor&&instant(r.assigned_at);
        break;
      case "revoke": {
        const rawOffset=form.get("staff_offset");
        const offset=typeof rawOffset==="string"&&/^\d+$/.test(rawOffset)?Number(rawOffset):NaN;
        if(!uuid(assignment)||!Number.isSafeInteger(offset)||offset<0||offset>2147483647||
          offset%ENTRY_PAGE_SIZE!==0||form.get("confirm_revoke")!=="yes") return bad("Confirm an exact scoped Staff assignment.");
        const page=await entryStaff(context,offset);
        if(!page?.some(p=>p.assignment_id===assignment&&p.revoked_at===null)) return bad("Assignment no longer available. Reload its history.");
        const result=await client.rpc("revoke_event_staff",{assignment_id:assignment});
        if(result.error||result.data!==assignment||!await managedEntry(org,event,actor)) return bad(unresolved);
        refresh(org,event);return {status:"success",message:"Backend confirmed revocation. Review current assignment history.",reloadRequired:true};
      }
      case "open": {
        const ack=form.get("ack_no_prepared")==="yes";
        if(!caps.can_open||form.get("confirm_open")!=="yes") return bad("Opening requires current readiness and explicit confirmation.");
        if(d.prepared_assignment_count===0&&!ack) return bad("No effective prepared Staff. Reload and explicitly acknowledge this warning before opening.");
        name="open_event_v2";args={...base,p_acknowledge_no_prepared_staff:ack};
        verify=r=>r.event_state==="OPEN"&&instant(r.opened_at)&&count(r.active_assignment_count)&&
          count(r.prepared_assignment_count)&&r.prepared_assignment_count<=r.active_assignment_count&&
          (r.prepared_assignment_count>0||ack);
        break;
      }
      default:return bad(unavailable);
    }
    const result=await client.rpc(name,args);
    if(result.error) {
      refresh(org,event);
      if(kind==="open"&&result.error.code==="22023")
        return bad("Backend rejected opening readiness or Staff acknowledgement. Reload; review current counts and confirm again. No automatic acknowledgement.");
      return bad(["42501","55000","22023","23505"].includes(result.error.code)
        ?"Backend rejected the request. Reload and review current setup before another action.":unresolved);
    }
    const receipt=obj(result.data);
    if(!receipt||receipt.policy_version!==2||receipt.event_id!==event||!verify(receipt)) return bad(unresolved);
    const latest=await managedEntry(org,event,actor);
    if(!latest) return bad(unresolved);
    // Immutable lifecycle receipts must agree with the authoritative current event.
    if(kind==="freeze"&&(!sameTime(latest.detail.roster_frozen_at,receipt.roster_frozen_at)||latest.detail.roster_count!==receipt.roster_count)||
       kind==="open"&&(!sameTime(latest.detail.opened_at,receipt.opened_at)||latest.detail.state==="DRAFT")) return bad(unresolved);
    refresh(org,event);
    return {status:"success",message:"Backend confirmed the operation. Review refreshed event state before another action.",reloadRequired:true};
  } catch { return bad(unresolved); }
}
