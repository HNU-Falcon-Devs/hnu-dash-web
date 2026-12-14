// Cookie-backed consumer only. No service role, privileged fixture or direct v2 table read.
import { createClient } from "@/lib/supabase/server";
import { parseStaffCandidates,parsePublicationEligibility,STAFF_PAGE_SIZE,staffOffsetOk } from "@/lib/pilot-scoped-reads";
import { parsePublicationGrace, type GraceRead } from "./publication-grace";
import { uuid, parsePreparation, parsePage, compareTime, compareText } from "./contract";
import { parseManaged, parseManagedList, parseRoster, ENTRY_PAGE_SIZE, type ManagedBase } from "./entry-contract";
import { parseObligationEvent, parseObligationList, parseObligationRoster, parsePopulation, parsePreview, parseDiagnostics, previewToken,
  isObligationEvent, reviewedObligationSetup, type EntryEvent } from "./obligation-contract";

export async function entryIdentity() {
  const client = await createClient();
  const user = await client.auth.getUser();
  const actor = user.data.user?.id;
  if (user.error || !uuid(actor)) return null;
  const verified = await client.rpc("hnu_verified_user");
  if (verified.error || verified.data !== true) return null;
  return { client, actor, email:user.data.user?.email };
}
type EntryIdentity = NonNullable<Awaited<ReturnType<typeof entryIdentity>>>;
export async function sameEntryIdentity(auth: EntryIdentity) {
  try {
    const user=await auth.client.auth.getUser();
    if(user.error||user.data.user?.id!==auth.actor||user.data.user?.email!==auth.email) return false;
    const verified=await auth.client.rpc("hnu_verified_user");
    return !verified.error&&verified.data===true;
  } catch { return false; }
}
export const validEntryOffset=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=2147483647&&n%ENTRY_PAGE_SIZE===0;
export async function scopedPopulation(auth:EntryIdentity,org:string) {
  try {
    if(!uuid(org)) return null;
    const result=await auth.client.rpc("get_organization_population_v2",{p_organization_id:org});
    const population=result.error?null:parsePopulation(result.data,org);
    return population!==null&&await sameEntryIdentity(auth)?population:null;
  } catch {return null;}
}
export async function obligationList(org:string,offset:number,existing?:EntryIdentity) {
  try {
    if(!uuid(org)||!validEntryOffset(offset)) return null;
    const auth=existing??await entryIdentity();if(!auth) return null;
    const result=await auth.client.rpc("list_managed_events_obligations_v2",{p_organization_id:org,p_limit:ENTRY_PAGE_SIZE,p_offset:offset});
    const list=result.error?null:parseObligationList(result.data,org,offset);
    if(!list||!await sameEntryIdentity(auth)) return null;
    const population=await scopedPopulation(auth,org);
    return await sameEntryIdentity(auth)?{...list,actor:auth.actor,email:auth.email,population}:null;
  } catch {return null;}
}
export async function entryList(org: string, offset: number, existing?:EntryIdentity) {
  try {
    if (!uuid(org)||!validEntryOffset(offset)) return null;
    const auth = existing??await entryIdentity();
    if (!auth) return null;
    const result = await auth.client.rpc("list_managed_events_v2", {
      p_organization_id:org,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    const list = result.error ? null : parseManagedList(result.data,org,offset);
    return list && await sameEntryIdentity(auth) ? { ...list, actor:auth.actor } : null;
  } catch { return null; }
}
export async function managedEntry(org: string, event: string, expectedActor?: string, version:1|2=1, existing?:EntryIdentity) {
  try {
    if (!uuid(org) || !uuid(event) || (version!==1&&version!==2)) return null;
    const auth = existing??await entryIdentity();
    if (!auth || (expectedActor !== undefined && auth.actor !== expectedActor)) return null;
    const result = await auth.client.rpc(version===2?"get_managed_event_obligations_v2":"get_managed_event_v2",{p_event_id:event});
    const detail:EntryEvent|null = result.error ? null : version===2?parseObligationEvent(result.data,org,event,auth.actor):parseManaged(result.data,org,event,auth.actor);
    return detail && await sameEntryIdentity(auth) ? { ...auth, detail } : null;
  } catch { return null; }
}
export async function entryRoster(context: NonNullable<Awaited<ReturnType<typeof managedEntry>>>, offset: number) {
  try {
    if(!validEntryOffset(offset)) return null;
    const result = await context.client.rpc(isObligationEvent(context.detail)?"get_event_roster_obligations_v2":"get_event_roster_v2",{
      p_event_id:context.detail.event_id,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    return result.error||!await sameEntryIdentity(context)?null:isObligationEvent(context.detail)?parseObligationRoster(result.data,context.detail,offset):parseRoster(result.data,context.detail,offset);
  } catch { return null; }
}
export async function entryStaff(context: NonNullable<Awaited<ReturnType<typeof managedEntry>>>, offset: number) {
  const { detail, client } = context;
  try {
    if(!validEntryOffset(offset)) return null;
    const result = await client.rpc("get_event_offline_preparations_v2", {
      p_event_id: detail.event_id,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    const page = result.error ? null : parsePage(result.data,parsePreparation,r=>r.assignment_id,
      (a,b)=>compareTime(a.assigned_at,b.assigned_at)||compareText(a.assignment_id,b.assignment_id));
    return page && page.length <= ENTRY_PAGE_SIZE && await sameEntryIdentity(context) ? page : null;
  } catch { return null; }
}
export async function entryStaffCandidates(context:NonNullable<Awaited<ReturnType<typeof managedEntry>>>,offset:number){
  try{
    const d=context.detail;
    if(!staffOffsetOk(offset)||!d.capabilities.can_assign||!uuid(d.organization_id)||!uuid(d.event_id)||!await sameEntryIdentity(context))return null;
    const r=await context.client.rpc("list_staff_candidates_v1",{p_organization_id:d.organization_id,p_purpose:"event",p_event_id:d.event_id,p_limit:STAFF_PAGE_SIZE,p_offset:offset});
    return r.error||!await sameEntryIdentity(context)?null:parseStaffCandidates(r.data);
  }catch{return null;}
}
export async function readPublicationEligibility(auth:EntryIdentity,org:string){
  try{
    if(!uuid(org)||!await sameEntryIdentity(auth))return null;
    const r=await auth.client.rpc("get_publication_eligibility_v1",{p_organization_id:org});
    return r.error||!await sameEntryIdentity(auth)?null:parsePublicationEligibility(r.data);
  }catch{return null;}
}
export async function readPublicationGrace(context:NonNullable<Awaited<ReturnType<typeof managedEntry>>>):Promise<GraceRead> {
  try {
    if(!isObligationEvent(context.detail)||!await sameEntryIdentity(context))return {status:"error"};
    const result=await context.client.rpc("get_event_publication_grace_v1",{p_event_id:context.detail.event_id});
    if(!await sameEntryIdentity(context))return {status:"error"};
    // 42501 is deliberately generic: it can mean unavailable enrollment or authority.
    if(result.error)return {status:result.error.code==="42501"?"unavailable":"error"};
    const config=parsePublicationGrace(result.data,context.detail.event_id);
    return config?{status:"available",config}:{status:"error"};
  } catch {return {status:"error"};}
}
export function canFreeze(e: ManagedBase) {
  return e.capabilities.can_freeze && e.checkpoints.length > 0;
}

export async function previewEntry(context:NonNullable<Awaited<ReturnType<typeof managedEntry>>>,offset:number,diagnosticOffset:number,token:string|null,reviewedSetup:string) {
  try {
    const {detail:d,client}=context;
    if(!isObligationEvent(d)||!d.capabilities.can_edit||reviewedObligationSetup(d)!==reviewedSetup||!validEntryOffset(offset)||!validEntryOffset(diagnosticOffset)||
      (token!==null&&!previewToken(token))||((offset>0||diagnosticOffset>0)&&token===null)) return null;
    const grace=await readPublicationGrace(context);
    if(grace.status==="error")return null;
    const response=await client.rpc("preview_event_obligations_v2",{p_event_id:d.event_id,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,p_expected_token:token});
    const preview=response.error?null:parsePreview(response.data,d,offset,token);
    if(!preview||!await sameEntryIdentity(context)) return null;
    const diagnosticResponse=await client.rpc("get_event_unresolved_officers_v2",{p_event_id:d.event_id,p_expected_token:preview.preview_token,p_limit:ENTRY_PAGE_SIZE,p_offset:diagnosticOffset});
    const diagnostics=diagnosticResponse.error?null:parseDiagnostics(diagnosticResponse.data,d.event_id,preview.preview_token,preview.unresolved_officer_count,diagnosticOffset);
    if(!diagnostics||!await sameEntryIdentity(context))return null;
    // Observe drift across the preview and diagnostic calls. These separate
    // reads cannot establish an atomic snapshot or rule out ABA.
    const latest=await managedEntry(d.organization_id,d.event_id,d.actor_id,2,context);
    if(!latest||!isObligationEvent(latest.detail)||!latest.detail.capabilities.can_edit||
      reviewedObligationSetup(latest.detail)!==reviewedSetup)return null;
    const currentGrace=await readPublicationGrace(latest);
    if(currentGrace.status==="error"||JSON.stringify(grace)!==JSON.stringify(currentGrace))return null;
    return {preview,diagnostics,offset,diagnosticOffset,reviewedSetup,publicationGrace:grace.status==="available"?grace.config:null};
  } catch {return null;}
}
