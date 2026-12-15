"use server";
import { reviewAccess,sameActor,readMember,readAdministrativeLock,type Context } from "@/features/attendance-review/server";
import { isIdentityTransportSafe } from "@/lib/supabase/env";
import { parseStaffCandidates,STAFF_PAGE_SIZE,staffOffsetOk } from "@/lib/pilot-scoped-reads";
import { managedEntry,entryRoster,obligationList } from "@/features/offline-v2/entry-server";
import { uuid,student,utc,sameTime,obj } from "@/features/offline-v2/contract";
import { ordinaryToken } from "@/features/attendance-review/contract";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { PAGE,offsetOk,seasonRead,scheduleRead,grant,eventPage,participantPage,effectiveRead,correctionHistory,officerSettlement,eligible } from "./contract";
import { parseSaved,parseValues,digest,wire,receipt,linkedRequired,grantKind,correctionKind,type Meta,type Values } from "./intent";

type Binding={actor:string;linked:string|null};
async function context(b:Binding){
  if(!uuid(b.actor)||!(b.linked===null||student(b.linked)))return null;
  const c=await reviewAccess();
  return c&&c.session.actor===b.actor&&(c.identity.student?.student_id??null)===b.linked?c:null;
}
const head=(c:Context,org:string)=>c.identity.organization_roles.some(r=>r.organization_id===org&&r.role==="leader");
const affiliated=(c:Context,org:string)=>c.identity.organization_roles.some(r=>r.organization_id===org);
const linked=(c:Context)=>c.identity.student?.student_id??null;
async function seasonFor(c:Context){
  if(!c.identity.platform_admin)return null;
  const r=await c.session.client.rpc("get_clearance_season_v1");
  return r.error?null:seasonRead(r.data);
}
async function scheduleFor(c:Context,org:string){
  if(!head(c,org))return null;
  const r=await c.session.client.rpc("get_clearance_schedule_v1",{p_organization_id:org});
  return r.error?null:scheduleRead(r.data,org);
}
async function grantFor(c:Context,org:string,user:string){
  if(!linked(c)||!head(c,org)||!uuid(user)||user===c.session.actor)return null;
  const r=await c.session.client.rpc("get_settlement_grant_v1",{p_organization_id:org,p_user_id:user});
  return r.error?null:grant(r.data,org,user);
}
async function effectiveFor(c:Context,org:string,event:string,sid:string){
  if(!linked(c)||!head(c,org)||sid===linked(c)||!student(sid)||!uuid(event))return null;
  const r=await c.session.client.rpc("get_locked_attendance_effective_v1",{p_organization_id:org,p_event_id:event,p_student_id:sid});
  return r.error?null:effectiveRead(r.data,org,event,sid);
}
async function settlementFor(c:Context,org:string,event:string,sid:string,token:string,before:string|null){
  if(!linked(c)||!affiliated(c,org)||sid===linked(c)||!student(sid)||!uuid(event)||!ordinaryToken(token)||!(before===null||isRevision(before)))return null;
  const r=await c.session.client.rpc("get_attendance_settlement_v1",{p_event_id:event,p_student_id:sid,p_limit:PAGE+1,p_before_revision:before});
  return r.error?null:officerSettlement(r.data,org,event,sid,token,before);
}
async function settledEvents(c:Context,org:string,offset:number,expected:string|null){
  if(!linked(c)||!affiliated(c,org)||!offsetOk(offset)||offset%PAGE!==0)return null;
  const r=await c.session.client.rpc("list_settlement_events_v1",{p_organization_id:org,p_limit:PAGE+1,p_offset:offset});
  const p=r.error?null:eventPage(r.data,org);
  return p&&(expected===null||expected===p.token)?p:null;
}
async function settledParticipants(c:Context,org:string,event:string,offset:number,token:string){
  const sid=linked(c);
  if(!sid||!affiliated(c,org)||!uuid(event)||!offsetOk(offset)||offset%PAGE!==0||!ordinaryToken(token))return null;
  const r=await c.session.client.rpc("list_settlement_participants_v1",{p_organization_id:org,p_event_id:event,p_limit:PAGE+1,p_offset:offset});
  return r.error?null:participantPage(r.data,org,event,token,sid);
}
async function managedEvents(c:Context,org:string,offset:number){
  if(!linked(c)||!head(c,org)||!offsetOk(offset)||offset%100!==0)return null;
  const p=await obligationList(org,offset,c.session);
  return p?{items:p.items.filter(x=>x.state==="FINALIZED"&&x.roster_frozen_at!==null).map(x=>({event_id:x.event_id,organization_id:x.organization_id,title:x.title,starts_at:x.starts_at})),more:offset+100<p.total}:null;
}
async function managedParticipants(c:Context,org:string,event:string,offset:number){
  if(!linked(c)||!head(c,org)||!uuid(event)||!offsetOk(offset)||offset%100!==0)return null;
  const m=await managedEntry(org,event,c.session.actor,2,c.session);
  if(!m||m.detail.state!=="FINALIZED"||!m.detail.roster_frozen_at||!await sameActor(c,true))return null;
  const lock=await readAdministrativeLock(c,event);
  if(lock?.status!=="LOCKED")return null;
  const p=await entryRoster(m,offset);
  return p?{items:p.items.filter(x=>x.student_id!==linked(c)).map(x=>x.student_id),more:offset+100<p.total}:null;
}
export async function loadSeason(b:Binding){
  try{const c=await context(b);if(!c)return null;const data=await seasonFor(c);return data&&await sameActor(c,!!b.linked)?{...data,asOf:new Date().toISOString()}:null;}catch{return null;}
}
export async function loadSchedule(b:Binding,org:string){
  try{const c=await context(b);if(!c||!uuid(org))return null;const data=await scheduleFor(c,org);return data&&await sameActor(c,!!b.linked)?{...data,asOf:new Date().toISOString()}:null;}catch{return null;}
}
export async function loadDesignationCandidates(b:Binding,org:string,offset:number){
  try{
    const ctx=await context(b);
    if(!ctx||!uuid(org)||!staffOffsetOk(offset)||!b.linked||!head(ctx,org)||!await sameActor(ctx,true))return null;
    const r=await ctx.session.client.rpc("list_staff_candidates_v1",{p_organization_id:org,p_purpose:"settlement",p_event_id:null,p_limit:STAFF_PAGE_SIZE,p_offset:offset});
    const items=r.error?null:parseStaffCandidates(r.data);
    return items&&items.every(x=>x.user_id!==b.actor)&&await sameActor(ctx,true)?items:null;
  }catch{return null;}
}
// Preserve the existing membership-only discovery for stale revocations;
// it must not be used to offer new designations.
export async function loadMembers(b:Binding,org:string){
  try{
    const c=await context(b);if(!c||!uuid(org)||!b.linked||!head(c,org))return null;
    const r=await c.session.client.from("organization_memberships").select("organization_id,user_id,role,active,revision::text").eq("organization_id",org).order("user_id",{ascending:true});
    if(r.error||!Array.isArray(r.data)||!await sameActor(c,true))return null;
    const items:{user:string;role:string;active:boolean;revision:string}[]=[];
    for(const raw of r.data){
      const x=obj(raw);
      if(!x||x.organization_id!==org||!uuid(x.user_id)||!["staff","leader"].includes(String(x.role))||typeof x.active!=="boolean"||!isRevision(x.revision)||items.some(y=>y.user===x.user_id))return null;
      if(x.user_id!==b.actor)items.push({user:x.user_id,role:String(x.role),active:x.active,revision:x.revision});
    }
    return items;
  }catch{return null;}
}
export async function loadGrant(b:Binding,org:string,user:string){
  try{
    const c=await context(b);if(!c||!uuid(org)||!uuid(user))return null;
    const g=await grantFor(c,org,user),m=await readMember(c,org,user);
    return g&&m&&g.membership_revision===m.revision&&await sameActor(c,true)?{grant:g,member:m}:null;
  }catch{return null;}
}
export async function loadEvents(b:Binding,org:string,mode:"clearance"|"settlement",offset:number,token:string|null){
  try{
    const c=await context(b);if(!c||!uuid(org))return null;
    const data=mode==="clearance"?await managedEvents(c,org,offset):mode==="settlement"?await settledEvents(c,org,offset,token):null;
    return data&&await sameActor(c,true)?{...data,token:"token" in data?data.token as string:null}:null;
  }catch{return null;}
}
export async function loadParticipants(b:Binding,org:string,event:string,mode:"clearance"|"settlement",eventOffset:number,offset:number,token:string|null){
  try{
    const c=await context(b);if(!c||!uuid(org)||!uuid(event))return null;
    const events=mode==="clearance"?await managedEvents(c,org,eventOffset):mode==="settlement"&&token?await settledEvents(c,org,eventOffset,token):null;
    if(!events?.items.some(x=>x.event_id===event))return null;
    const p=mode==="clearance"?await managedParticipants(c,org,event,offset):token?await settledParticipants(c,org,event,offset,token):null;
    return p&&await sameActor(c,true)?p:null;
  }catch{return null;}
}
export async function loadClearance(b:Binding,org:string,event:string,sid:string,offset:number){
  try{
    const c=await context(b);if(!c||!uuid(org)||!uuid(event)||!student(sid))return null;
    const p=await managedParticipants(c,org,event,offset);
    if(!p?.items.includes(sid))return null;
    const current=await effectiveFor(c,org,event,sid),scope=await scheduleFor(c,org);
    if(!current||!scope)return null;
    const r=await c.session.client.rpc("get_clearance_corrections_v1",{p_event_id:event,p_student_id:sid});
    const history=r.error?null:correctionHistory(r.data,org,event,sid,current.effective.revision);
    return await sameActor(c,true)?{...current,scope,history,asOf:new Date().toISOString()}:null;
  }catch{return null;}
}
export async function loadSettlement(b:Binding,org:string,event:string,sid:string,offset:number,token:string,before:string|null){
  try{
    const c=await context(b);if(!c||!uuid(org)||!uuid(event)||!student(sid))return null;
    const p=await settledParticipants(c,org,event,offset,token);
    if(!p?.items.includes(sid))return null;
    const data=await settlementFor(c,org,event,sid,token,before);
    return data&&await sameActor(c,true)?data:null;
  }catch{return null;}
}

async function permit(c:Context,m:Meta,v:Values,retry:boolean){
  const f=m.f,k=m.kind,org=String(f.org);
  if(k==="open"||k==="extend"||k==="close"){
    if(!c.identity.platform_admin)return false;
    if(retry)return true;
    const s=await seasonFor(c),now=utc(new Date().toISOString())!;
    if(!s||s.revision!==f.rev)return false;
    if(k==="open")return (!s.season||s.season.closed||utc(s.season.ends_at)!<=now)&&utc(v.ends)!>now;
    return !!s.season&&!s.season.closed&&utc(s.season.ends_at)!>now&&s.season.season_id===f.season&&sameTime(s.season.starts_at,v.starts)&&
      (k==="extend"?utc(v.ends)!>utc(s.season.ends_at)!:sameTime(s.season.ends_at,v.ends));
  }
  if(k==="schedule"){
    const s=await scheduleFor(c,org);
    return !!s&&s.head===f.head&&(retry||!!s.season&&!s.season.closed&&s.season.season_id===f.season&&s.season.revision===f.seasonRev&&s.revision===f.scheduleRev&&
      utc(v.starts)!>=utc(s.season.starts_at)!&&utc(v.ends)!<=utc(s.season.ends_at)!);
  }
  if(grantKind(k)){
    const g=await grantFor(c,org,String(f.user));
    if(!g||g.head_revision!==f.head||g.membership_revision!==f.member)return false;
    if(retry)return true;
    if(g.revision!==f.rev)return false;
    if(k==="revoke")return g.designated;
    const member=await readMember(c,org,String(f.user));
    return !!member&&member.active&&member.role==="staff"&&member.revision===f.member&&!g.active;
  }
  if(correctionKind(k)){
    const current=await effectiveFor(c,org,String(f.event),String(v.student));
    if(!current)return false;
    const member=await readMember(c,org,c.session.actor);
    if(!member||member.role!=="leader"||!member.active||member.revision!==f.head)return false;
    if(retry)return true;
    const s=await scheduleFor(c,org),slot=current.slots.find(x=>x.checkpoint_id===f.checkpoint);
    return !!s?.season&&s.season.season_id===f.season&&s.season.revision===f.seasonRev&&s.revision===f.scheduleRev&&s.head===f.head&&
      current.effective.revision===f.effective&&current.effective.assessed_centavos===v.before&&!!slot&&eligible(slot)&&slot.rate_centavos===v.rate;
  }
  const s=await settlementFor(c,org,String(f.event),String(v.student),String(f.token),null);
  if(!s)return false;
  if(retry)return true;
  return s.clearance_active&&s.season_id===f.season&&s.season_revision===f.seasonRev&&s.schedule_revision===f.scheduleRev&&s.assessment_revision===f.effective&&s.settlement_revision===f.rev&&
    (k==="record"?s.active_receipt===null&&s.assessed_centavos>0&&s.assessed_centavos===v.amount:
      s.authority_token.startsWith("head:")&&s.active_receipt?.revision===f.original&&s.active_receipt?.amount_centavos===v.amount);
}
export type Outcome={status:"confirmed";replayed:boolean}|{status:"rejected"|"unknown";message:string};
const unknown:Outcome={status:"unknown",message:"Outcome unconfirmed. Retain original request; do not create a replacement."};
const reject=(message:string):Outcome=>({status:"rejected",message});
export async function sendClearance(raw:unknown,values:unknown,b:Binding,retry:boolean):Promise<Outcome>{
  try{
    const s=parseSaved(raw),v=s?parseValues(s.meta,values,b.linked):null;
    if(!s||!v||typeof retry!=="boolean"||s.meta.actor!==b.actor||await digest(s.meta,v,b.linked)!==s.digest)return reject("Original payload does not match. No request sent.");
    const c=await context(b);
    if(!c||!isIdentityTransportSafe()||!await permit(c,s.meta,v,retry)||!await sameActor(c,linkedRequired(s.meta.kind)))return reject("Current identity, original scope or authority unavailable. No request sent.");
    const rpc=wire(s.meta,v),r=await c.session.client.rpc(rpc.name,rpc.args);
    if(!await sameActor(c,linkedRequired(s.meta.kind)))return unknown;
    if(r.error){
      if(["22023","42501","55000","55P03"].includes(r.error.code))return reject("Backend rejected this attempt. Refresh before any new confirmed intent; a previous ambiguous attempt is still unresolved.");
      return unknown;
    }
    const ok=receipt(r.data,s.meta,v);
    return ok?{status:"confirmed",replayed:ok.replayed}:unknown;
  }catch{return unknown;}
}
