"use server";

import { revalidatePath } from "next/cache";
import { count, instant, obj, sameTime, uuid, type Row } from "./contract";
import { creationReceipt, parseIntent, parseManagedList, ENTRY_PAGE_SIZE } from "./entry-contract";
import { entryIdentity, managedEntry, entryStaff, canFreeze, sameEntryIdentity, scopedPopulation, previewEntry, readPublicationGrace } from "./entry-server";
import { parsePublicationGrace, publicationGraceInput } from "./publication-grace";
import { audience, draftObligation, isObligationEvent, isObligationIntent, obligationReceipt, parseObligationIntent, parseObligationList,
  parsePopulation, pairs, populationText, previewToken, reviewedObligationSetup, ruleForm, rules, type Audience, type EntryIntent, type Pair, type Rules } from "./obligation-contract";
import { validateDraftEvent } from "@/app/organizations/[id]/events/validation";
import { validateCheckpoint } from "@/app/organizations/[id]/events/[eventId]/checkpoints/validation";

export type CreateResult =
  | { status:"confirmed"; eventId:string; createdAt:string; replayed:boolean; publicationGraceDays?:number|null }
  | { status:"rejected"|"unconfirmed"|"conflict"; message:string };
export type ConfirmedSetupRefresh=
  | {kind:"checkpoint";checkpointId:string}
  | {kind:"open";openedAt:string}
  | {kind:"freeze";frozenAt:string;rosterCount:number}
  | {kind:"draft";title:string;startsAt:string;endsAt:string;audience:Audience}
  | {kind:"checkpoint-update";checkpointId:string;label:string;direction:"IN"|"OUT";opensAt:string;closesAt:string;sortOrder:number;rules:Rules|null}
  | {kind:"checkpoint-delete";checkpointId:string}
  | {kind:"publication-grace";days:number;revision:string};
export type SetupState = { status:"idle"|"success"|"error"; message:string; reloadRequired?:boolean; confirmedRefresh?:ConfirmedSetupRefresh; confirmedPopulation?:Pair[] };
export type SetupKind = "edit"|"create-checkpoint"|"update-checkpoint"|"delete-checkpoint"|"freeze"|"assign"|"revoke"|"open"|"publication-grace";
const unavailable="Policy-2 scope or Backend capability is unavailable. Reload and verify your HNU account.";
const unresolved="Backend outcome is unconfirmed. Reload authoritative state and reconcile before another explicit action.";
const bad=(message:string):SetupState=>({status:"error",message,reloadRequired:true});
function refresh(org:string,event?:string) {
  const root="/organizations/"+org+"/events";
  revalidatePath(root);
  if(event) for(const section of ["checkpoints","roster","operations"]) revalidatePath(root+"/"+event+"/"+section);
}
export async function createRegisteredEvent(raw: EntryIntent, retry: boolean): Promise<CreateResult> {
  try {
    const auth=await entryIdentity();
    const intent=auth&&(raw&&"obligationVersion" in raw?parseObligationIntent(raw,auth.actor,raw.organizationId):parseIntent(raw,auth.actor,raw?.organizationId));
    if(!auth||!intent||typeof retry!=="boolean") return {status:"unconfirmed",message:unavailable};
    const { client, actor }=auth;
    const a2=isObligationIntent(intent);
    const list=await client.rpc(a2?"list_managed_events_obligations_v2":"list_managed_events_v2",{
      p_organization_id:intent.organizationId,p_limit:ENTRY_PAGE_SIZE,p_offset:0,
    });
    const gate=list.error?null:a2?parseObligationList(list.data,intent.organizationId,0):parseManagedList(list.data,intent.organizationId,0);
    if(!gate||!await sameEntryIdentity(auth)) return {status:"unconfirmed",message:unavailable};
    if(!gate.creation_enabled&&!retry) return {status:"rejected",message:"New policy-2 creation is disabled for this organization."};
    // The Backend's admission gate and actor/request receipt are authoritative,
    // including exact replay when creation has since been disabled.
    if(a2&&!retry) {
      const population=await scopedPopulation(auth,intent.organizationId);
      if(!population||!audience(intent.audience,population)) return {status:"rejected",message:"Audience is outside current organization population. Refresh and review before a new creation."};
    }
    if(!await sameEntryIdentity(auth)) return {status:"unconfirmed",message:unavailable};
    const args={p_organization_id:intent.organizationId,p_request_id:intent.requestId,
      p_title:intent.title,p_starts_at:intent.startsAt,p_ends_at:intent.endsAt};
    const result=a2?await client.rpc("create_event_obligations_v2",{...args,p_audience:intent.audience}):
      await client.rpc("create_event_v2",{...args,p_target_year_levels:intent.yearLevels});
    if(!await sameEntryIdentity(auth)) return {status:"unconfirmed",message:"Account changed; retain the original creation request."};
    if(result.error) {
      if(result.error.code==="23505") return {status:"conflict",message:"Original request conflicts. Retain it and escalate; do not replace the request."};
      if(result.error.code==="55000") {
        const retiredV1=!a2&&result.error.message?.includes("Policy-2 obligation-version-1 creation is retired");
        return {status:"rejected",message:retiredV1
          ?"This pending v1 request has no committed receipt. New v1 creation is retired; discard it and create a new A2 event."
          :"The organization or event state no longer permits this creation. Reload and review current state."};
      }
      if(["42501","22023"].includes(result.error.code)&&!retry)
        return {status:"rejected",message:"Backend rejected this initial creation request. No legacy creation was attempted."};
      return {status:"unconfirmed",message:"Creation is unconfirmed. Only the original request and payload may be retried."};
    }
    const receipt=a2?obligationReceipt(result.data,intent):creationReceipt(result.data,intent);
    const current=receipt&&await sameEntryIdentity(auth)?await managedEntry(intent.organizationId,receipt.eventId,actor,a2?2:1,auth):null;
    if(!receipt||!current)
      return {status:"unconfirmed",message:"Original receipt or refreshed event could not be verified. Retain exact intent."};
    // Never use the organization preflight to establish actual enrollment,
    // even on replay. A denied or failed grace read is not proof of non-enrollment.
    const grace=a2?await readPublicationGrace(current):null;
    if(a2&&!await sameEntryIdentity(auth))return {status:"unconfirmed",message:"Account changed; retain the original creation request."};
    refresh(intent.organizationId,receipt.eventId);
    return {status:"confirmed",...receipt,...(a2?{publicationGraceDays:grace?.status==="available"?grace.config.grace_days:null}:{})};
  } catch { return {status:"unconfirmed",message:"Creation outcome unconfirmed. Retain and retry the original request only."}; }
}

export async function mutateRegisteredEvent(kind:SetupKind, org:string, event:string, actor:string,
  form:FormData,version:1|2=1,expectedRole?:string):Promise<SetupState> {
  try {
    if(!uuid(org)||!uuid(event)||!uuid(actor)||!(form instanceof FormData)) return bad(unavailable);
    const context=await managedEntry(org,event,actor,version);
    if(!context) return bad(unavailable);
    const {client,detail:d}=context;
    const a2=isObligationEvent(d);
    if(a2&&d.role!==expectedRole) return bad("Confirm current scoped setup and reconcile any prior outcome before continuing.");
    if(a2&&(kind==="delete-checkpoint"||kind==="revoke")&&form.get("confirm_reconciled")!=="yes") return bad("Confirm current scoped setup and reconcile any prior outcome before continuing.");
    let previewCount:number|undefined;
    const base={p_event_id:event};
    let name:string, args:Row, verify:(r:Row)=>boolean;
    const checkpoint=form.get("checkpoint_id");
    const staff=form.get("staff_user_id");
    const assignment=form.get("assignment_id");
    const caps=d.capabilities;
    switch(kind) {
      case "publication-grace": {
        const desired=publicationGraceInput(form);
        if(!a2||!caps.can_edit||d.state!=="DRAFT"||d.roster_frozen_at!==null||!desired)
          return bad("Publication grace requires an authorized unfrozen A2 draft and an integer of 7–30 days.");
        const before=await readPublicationGrace(context);
        if(before.status!=="available")return bad("Publication grace is unavailable for this event or account. Reload scoped configuration.");
        if(before.config.revision!==desired.revision&&before.config.grace_days!==desired.days)
          return bad("Publication grace revision changed. Reload, review and explicitly confirm again.");
        if(!await sameEntryIdentity(context))return bad(unavailable);
        const result=await client.rpc("set_event_publication_grace_v1",{p_event_id:event,p_grace_days:desired.days,p_expected_revision:desired.revision});
        if(!await sameEntryIdentity(context))return bad(unresolved);
        if(result.error)return bad(["42501","55000","22023","55P03"].includes(result.error.code)
          ?"Backend rejected publication configuration. Reload current state and review before another action.":unresolved);
        const receipt=parsePublicationGrace(result.data,event);
        const expected=BigInt(before.config.revision)+(before.config.grace_days===desired.days?BigInt(0):BigInt(1));
        if(!receipt||receipt.grace_days!==desired.days||BigInt(receipt.revision)!==expected)return bad(unresolved);
        const latest=await managedEntry(org,event,actor,2,context);
        if(!latest||latest.detail.role!==d.role)return bad(unresolved);
        const confirmed=await readPublicationGrace(latest);
        if(confirmed.status!=="available"||JSON.stringify(confirmed.config)!==JSON.stringify(receipt))return bad(unresolved);
        const root="/organizations/"+org+"/events/"+event;
        try{revalidatePath(root+"/checkpoints");revalidatePath(root+"/roster");}catch{/* client retains confirmed fallback */}
        return {status:"success",message:"Backend confirmed publication grace. Refresh and review the obligation preview before freezing.",reloadRequired:true,confirmedRefresh:{kind:"publication-grace",days:receipt.grace_days,revision:receipt.revision}};
      }
      case "edit": {
        if(!caps.can_edit) return bad("Invalid or no longer editable draft. Reload to check the current setup.");
        if(a2) {
          const population=await scopedPopulation(context,org);
          const input=population?draftObligation(form,population):null;
          if(!input) return bad("Invalid audience or schedule. Reload and review organization population.");
          name="update_draft_event_obligations_v2";args={...base,p_title:input.title,p_starts_at:input.startsAt,p_ends_at:input.endsAt,p_audience:input.audience};
        } else {
          const input=validateDraftEvent(form).input;
          if(!input) return bad("Invalid draft. Reload to check the current setup.");
          name="update_draft_event_v2";args={...base,p_title:input.title,p_starts_at:input.startsAt,p_ends_at:input.endsAt,p_target_year_levels:input.yearLevels};
        }
        verify=r=>r.state==="DRAFT";
        break;
      }
      case "create-checkpoint":
      case "update-checkpoint": {
        const input=validateCheckpoint(form,d).input;
        const existing=d.checkpoints.some(p=>p.checkpoint_id===checkpoint);
        if(!caps.can_edit||!uuid(checkpoint)||!input||input.sort_order<0||existing!==(kind==="update-checkpoint"))
          return bad("Invalid checkpoint or draft state. Reload before editing.");
        name=a2?"save_event_checkpoint_obligations_v2":"save_event_checkpoint_v2";args={...base,p_checkpoint_id:checkpoint,p_mode:kind==="create-checkpoint"?"create":"update",
          p_label:input.label,p_direction:input.direction,p_opens_at:input.opens_at,p_closes_at:input.closes_at,p_sort_order:input.sort_order};
        const rule=a2?ruleForm(form):null;
        if(a2&&(!rule||kind==="create-checkpoint"&&d.checkpoints.length>=64)) return bad("Invalid checkpoint category rules or checkpoint limit. Optional rates must be zero.");
        if(rule) args={...args,p_regular_required:rule.regular_required,p_regular_rate_centavos:rule.regular_rate_centavos,
          p_officer_required:rule.officer_required,p_officer_rate_centavos:rule.officer_rate_centavos};
        verify=r=>r.checkpoint_id===checkpoint&&r.label===input.label&&r.direction===input.direction&&
          sameTime(r.opens_at,input.opens_at)&&sameTime(r.closes_at,input.closes_at)&&r.sort_order===input.sort_order&&
          (!rule||JSON.stringify(rules(r))===JSON.stringify(rule));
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
        if(a2) {
          const token=form.get("preview_token");
          if(!previewToken(token)) return bad("Refresh the obligation preview and explicitly reconfirm the exact token.");
          const reviewedSetup=form.get("reviewed_setup");
          if(typeof reviewedSetup!=="string"||!isObligationEvent(d)||reviewedObligationSetup(d)!==reviewedSetup)
            return bad("Reviewed event setup changed or is unavailable. Reload the event, review setup and refresh the preview.");
          const current=await previewEntry(context,0,0,token,reviewedSetup);
          if(!current?.preview.can_freeze||form.get("reviewed_grace")!==JSON.stringify(current.publicationGrace)) return bad("Preview, publication grace or reviewed setup is stale, unavailable or blocked by unresolved officers. Reload, review and reconfirm.");
          previewCount=current.preview.total;
          name="freeze_event_obligations_v2";args={...base,p_expected_token:token};
        } else {name="freeze_event_roster_v2";args=base;}
        verify=r=>instant(r.roster_frozen_at)&&count(r.roster_count)&&r.roster_count>0&&(previewCount===undefined||r.roster_count===previewCount);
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
        if(!await sameEntryIdentity(context)) return bad(unavailable);
        const result=await client.rpc("revoke_event_staff",{assignment_id:assignment});
        const current=await managedEntry(org,event,actor,version,context);
        if(result.error||result.data!==assignment||!current||current.detail.role!==d.role) return bad(unresolved);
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
    if(!await sameEntryIdentity(context)) return bad(unavailable);
    const result=await client.rpc(name,args);
    if(!await sameEntryIdentity(context))return bad(unresolved);
    if(result.error) {
      refresh(org,event);
      if(kind==="open"&&result.error.code==="22023")
        return bad("Backend rejected opening readiness or Staff acknowledgement. Reload; review current counts and confirm again. No automatic acknowledgement.");
      return bad(["42501","55000","22023","23505"].includes(result.error.code)
        ?"Backend rejected the request. Reload and review current setup before another action.":unresolved);
    }
    const receipt=obj(result.data);
    const versioned=["update_draft_event_obligations_v2","save_event_checkpoint_obligations_v2","freeze_event_obligations_v2"].includes(name);
    if(!receipt||receipt.policy_version!==2||receipt.event_id!==event||
      (versioned?receipt.obligation_version!==2:receipt.obligation_version!==undefined)||!verify(receipt)) return bad(unresolved);
    const latest=await managedEntry(org,event,actor,version,context);
    if(!latest||latest.detail.role!==d.role) return bad(unresolved);
    if(a2&&kind==="edit"&&(!isObligationEvent(latest.detail)||latest.detail.title!==args.p_title||
      !sameTime(latest.detail.starts_at,args.p_starts_at)||!sameTime(latest.detail.ends_at,args.p_ends_at)||
      JSON.stringify(latest.detail.audience)!==JSON.stringify(args.p_audience)))return bad(unresolved);
    if((kind==="create-checkpoint"||a2&&kind==="update-checkpoint")&&!latest.detail.checkpoints.some(p=>verify(p)))return bad(unresolved);
    const checkpointId=uuid(checkpoint)?checkpoint:null;
    if(kind==="delete-checkpoint"&&(!checkpointId||latest.detail.checkpoints.some(p=>p.checkpoint_id===checkpointId)))return bad(unresolved);
    // Immutable lifecycle receipts must agree with the authoritative current event.
    if(kind==="freeze"&&(!sameTime(latest.detail.roster_frozen_at,receipt.roster_frozen_at)||latest.detail.roster_count!==receipt.roster_count)||
       kind==="open"&&(!sameTime(latest.detail.opened_at,receipt.opened_at)||latest.detail.state==="DRAFT")) return bad(unresolved);
    // The mutation receipt and scoped reread have both been verified. Keep
    // confirmation separate from whether the route refresh reaches the client.
    const {detail:confirmedDetail}=latest;
    const point=checkpointId?confirmedDetail.checkpoints.find(p=>p.checkpoint_id===checkpointId):undefined;
    const confirmedRefresh:ConfirmedSetupRefresh|null=
      kind==="create-checkpoint"&&checkpointId?{kind:"checkpoint",checkpointId}:
      kind==="open"&&instant(receipt.opened_at)?{kind:"open",openedAt:receipt.opened_at}:
      kind==="freeze"&&instant(receipt.roster_frozen_at)&&count(receipt.roster_count)?{kind:"freeze",frozenAt:receipt.roster_frozen_at,rosterCount:receipt.roster_count}:
      a2&&kind==="edit"&&isObligationEvent(confirmedDetail)?{kind:"draft",title:confirmedDetail.title,startsAt:confirmedDetail.starts_at,endsAt:confirmedDetail.ends_at,audience:confirmedDetail.audience}:
      a2&&kind==="update-checkpoint"&&point?{kind:"checkpoint-update",checkpointId:point.checkpoint_id,label:point.label,direction:point.direction,opensAt:point.opens_at,closesAt:point.closes_at,sortOrder:point.sort_order,rules:rules(point)}:
      a2&&kind==="delete-checkpoint"&&checkpointId?{kind:"checkpoint-delete",checkpointId}:null;
    if(confirmedRefresh){
      try{refresh(org,event);}catch{/* client retains a read-only refresh fallback */}
      return {status:"success",message:"Backend confirmed the operation.",reloadRequired:true,confirmedRefresh};
    }
    if(kind==="assign"){
      refresh(org,event);
      return {status:"success",message:"Backend confirmed the Staff assignment.",reloadRequired:false};
    }
    refresh(org,event);
    return {status:"success",message:"Backend confirmed the operation. Review refreshed event state before another action.",reloadRequired:true};
  } catch { return bad(unresolved); }
}

export async function loadObligationPreview(org:string,event:string,actor:string,role:string,offset:number,diagnosticOffset:number,token:string|null,reviewedSetup:string) {
  const scope=await managedEntry(org,event,actor,2);
  return scope&&scope.detail.role===role?previewEntry(scope,offset,diagnosticOffset,token,reviewedSetup):null;
}
export async function savePopulation(org:string,actor:string,expected:Pair[],_prior:SetupState,form:FormData):Promise<SetupState> {
  try {
    if(!uuid(org)||!uuid(actor)||!(form instanceof FormData)||form.get("confirm_population")!=="yes") return bad("Review and confirm the replacement population.");
    const desired=populationText(form.get("population")),before=pairs(expected);
    if(!desired||!before) return bad("Enter distinct canonical PROGRAM,YEAR pairs (maximum 64 programs and 384 pairs).");
    const auth=await entryIdentity();
    if(!auth||auth.actor!==actor) return bad(unavailable);
    const admin=await auth.client.rpc("is_platform_admin");
    if(admin.error||admin.data!==true) return bad(unavailable);
    const current=await scopedPopulation(auth,org);
    if(current===null||JSON.stringify(current)!==JSON.stringify(before)||!await sameEntryIdentity(auth)) return bad("Population changed or is unavailable. Reload and review before replacing it.");
    const response=await auth.client.rpc("set_organization_population_v2",{p_organization_id:org,p_pairs:desired});
    const receipt=response.error?null:parsePopulation(response.data,org);
    const latest=await scopedPopulation(auth,org);
    const stillAdmin=await auth.client.rpc("is_platform_admin");
    if(!receipt||!latest||JSON.stringify(receipt)!==JSON.stringify(desired)||JSON.stringify(latest)!==JSON.stringify(desired)||
      stillAdmin.error||stillAdmin.data!==true||!await sameEntryIdentity(auth)) return bad(unresolved);
    revalidatePath("/organizations/"+org);refresh(org);
    return {status:"success",message:"Academic population saved.",confirmedPopulation:latest};
  } catch {return bad(unresolved);}
}
