import { obj,uuid,student,instant,sameTime,utc } from "@/features/offline-v2/contract";
import { exact,revision,ordinaryToken } from "@/features/attendance-review/contract";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { boundedInt,money,reasonOk,referenceOk,season,correction } from "./contract";
import { settlementReceipt } from "@/features/student-attendance/contract";

export const kinds=["open","extend","close","schedule","grant","revoke","excused","reviewer-credited","record","reverse"] as const;
export type Kind=typeof kinds[number];
export type Fences=Record<string,string|number>;
export type Values=Record<string,string|number|null>;
export type Draft={kind:Kind;f:Fences};
export type Meta=Draft&{version:1;actor:string;request:string};
export type Saved={meta:Meta;digest:string};
export type Choice={label:string;draft:Draft;values:Values};
const incrementable=(v:unknown):v is string=>revision(v)&&v!=="9223372036854775807";
const periodFields=["org","season","seasonRev","scheduleRev"];
const targetFields=[...periodFields,"event","effective"];
const fields:Record<Kind,string[]>={
  open:["rev"],extend:["rev","season"],close:["rev","season"],
  schedule:[...periodFields,"head"],grant:["org","user","head","member","rev"],revoke:["org","user","head","member","rev"],
  excused:[...targetFields,"head","checkpoint"],"reviewer-credited":[...targetFields,"head","checkpoint"],
  record:[...targetFields,"token","rev"],reverse:[...targetFields,"token","rev","original"],
};
export const valueFields:Record<Kind,string[]>={
  open:["starts","ends","reason"],extend:["starts","ends","reason"],close:["starts","ends","reason"],schedule:["starts","ends","reason"],
  grant:[],revoke:[],excused:["student","rate","before","reason"],"reviewer-credited":["student","rate","before","reason"],
  record:["student","amount","reference"],reverse:["student","amount","reason"],
};
export const linkedRequired=(k:Kind)=>!["open","extend","close","schedule"].includes(k);
export const correctionKind=(k:Kind)=>k==="excused"||k==="reviewer-credited";
export const settlementKind=(k:Kind)=>k==="record"||k==="reverse";
export const grantKind=(k:Kind)=>k==="grant"||k==="revoke";
export const keyFor=(actor:string)=>"dash:clearance-settlement-intent:v1:"+actor;
export function parseMeta(v:unknown):Meta|null{
  const r=obj(v),f=obj(r?.f);
  if(!r||!f||!exact(r,["version","actor","request","kind","f"])||r.version!==1||!uuid(r.actor)||!uuid(r.request)||!kinds.includes(r.kind as Kind))return null;
  const k=r.kind as Kind;
  if(!exact(f,fields[k]))return null;
  for(const name of fields[k]){
    const value=f[name];
    if(["org","season","user","event","checkpoint"].includes(name)?!uuid(value):name==="effective"?!boundedInt(value,correctionKind(k)?255:256):name==="token"?!ordinaryToken(value):name==="rev"||name==="scheduleRev"&&k==="schedule"?!incrementable(value):!isRevision(value))return null;
  }
  if(grantKind(k)&&f.user===r.actor||k==="record"&&BigInt(String(f.rev))%BigInt(2)!==BigInt(0)||
    k==="reverse"&&(f.original!==f.rev||BigInt(String(f.rev))%BigInt(2)!==BigInt(1)||!String(f.token).startsWith("head:")))return null;
  return r as Meta;
}
export function parseSaved(v:unknown):Saved|null{
  const r=obj(v),m=parseMeta(r?.meta);
  return r&&exact(r,["meta","digest"])&&m&&typeof r.digest==="string"&&/^[a-f0-9]{64}$/.test(r.digest)?{meta:m,digest:r.digest}:null;
}
export function parseValues(m:Meta,v:unknown,linked:string|null):Values|null{
  const r=obj(v),k=m.kind;
  if(!r||!exact(r,valueFields[k])||linkedRequired(k)&&!student(linked))return null;
  for(const name of valueFields[k]){
    const val=r[name];
    if(name==="student"?(!student(val)||val===linked):name==="amount"?(!money(val)||val===0):name==="rate"?!boundedInt(val,1000000):name==="before"?!money(val):
      name==="reference"?!referenceOk(val):name==="reason"?!reasonOk(val):!instant(val))return null;
  }
  if("starts" in r&&utc(r.starts)!>=utc(r.ends)!||correctionKind(k)&&Number(r.rate)>Number(r.before))return null;
  return r as Values;
}
export async function digest(m:Meta,v:Values,linked:string|null){
  // Fixed order, including all original omitted values and linked actor binding.
  // Hash detects mismatch; not encryption, a MAC or evidence of authorization.
  const data=JSON.stringify([m.version,m.actor,m.request,m.kind,fields[m.kind].map(k=>m.f[k]),valueFields[m.kind].map(k=>v[k]),linkedRequired(m.kind)?linked:null]);
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(data));
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
}
export function wire(m:Meta,v:Values){
  const f=m.f,k=m.kind,base={p_request_id:m.request};
  if(k==="open"||k==="extend"||k==="close")return {name:"set_clearance_season_v1",args:{...base,p_action:k,p_starts_at:k==="close"?null:v.starts,p_ends_at:k==="close"?null:v.ends,p_expected_revision:f.rev,p_reason:v.reason}};
  if(k==="schedule")return {name:"set_clearance_schedule_v1",args:{...base,p_organization_id:f.org,p_season_id:f.season,p_starts_at:v.starts,p_ends_at:v.ends,p_expected_season_revision:f.seasonRev,p_expected_schedule_revision:f.scheduleRev,p_expected_head_revision:f.head,p_reason:v.reason}};
  if(grantKind(k))return {name:"set_settlement_grant_v1",args:{...base,p_organization_id:f.org,p_user_id:f.user,p_active:k==="grant",p_expected_head_revision:f.head,p_expected_membership_revision:f.member,p_expected_revision:f.rev}};
  const target={...base,p_event_id:f.event,p_student_id:v.student,p_season_id:f.season,p_expected_season_revision:f.seasonRev,p_expected_schedule_revision:f.scheduleRev};
  if(correctionKind(k))return {name:"correct_locked_attendance_v1",args:{...target,p_checkpoint_id:f.checkpoint,p_disposition:k,p_expected_head_revision:f.head,p_expected_effective_revision:f.effective,p_reason:v.reason}};
  return {name:"write_attendance_settlement_v1",args:{...target,p_action:k,p_amount_centavos:k==="record"?v.amount:null,p_external_reference:k==="record"?v.reference:null,p_reversed_revision:k==="reverse"?f.original:null,p_reason:k==="reverse"?v.reason:null,p_expected_assessment_revision:f.effective,p_expected_settlement_revision:f.rev,p_authority_token:f.token}};
}
const next=(v:string|number)=>String(BigInt(v)+BigInt(1));
export function receipt(raw:unknown,m:Meta,v:Values):{replayed:boolean}|null{
  const r=obj(raw),f=m.f,k=m.kind;
  if(!r||typeof r.replayed!=="boolean"||r.actor_id!==m.actor||r.request_id!==m.request)return null;
  const {replayed,...body}=r;
  if(k==="open"||k==="extend"||k==="close"){
    const s=season(body);
    if(!s||s.action!==k||s.revision!==next(f.rev)||k!=="open"&&s.season_id!==f.season||!sameTime(s.starts_at,v.starts)||!sameTime(s.ends_at,v.ends)||s.reason!==v.reason)return null;
  }else if(k==="schedule"){
    if(!exact(body,["season_id","organization_id","revision","season_revision","starts_at","ends_at","head_revision","actor_id","request_id","reason","recorded_at"])||
      r.organization_id!==f.org||r.season_id!==f.season||r.revision!==next(f.scheduleRev)||r.season_revision!==f.seasonRev||r.head_revision!==f.head||!sameTime(r.starts_at,v.starts)||!sameTime(r.ends_at,v.ends)||r.reason!==v.reason||!instant(r.recorded_at))return null;
  }else if(grantKind(k)){
    if(!exact(body,["organization_id","user_id","revision","membership_revision","head_revision","active","actor_id","request_id","recorded_at"])||
      r.organization_id!==f.org||r.user_id!==f.user||r.revision!==next(f.rev)||r.membership_revision!==f.member||r.head_revision!==f.head||r.active!==(k==="grant")||!instant(r.recorded_at))return null;
  }else if(correctionKind(k)){
    const c=correction(body,String(f.org),String(f.event),String(v.student));
    if(!c||c.checkpoint_id!==f.checkpoint||c.season_id!==f.season||c.season_revision!==f.seasonRev||c.schedule_revision!==f.scheduleRev||c.head_revision!==f.head||
      c.before_revision!==f.effective||c.new_disposition!==k||c.reason!==v.reason||c.rate_centavos!==v.rate||c.before_assessed_centavos!==v.before)return null;
  }else{
    const s=settlementReceipt(body,{original:{event_id:String(f.event),organization_id:String(f.org)},effective:{revision:Number(f.effective),assessed_centavos:0}},String(v.student));
    if(!s||s.revision!==next(f.rev)||s.action!==k||s.amount_centavos!==v.amount||s.assessment_revision!==f.effective||s.authority_token!==f.token||
      s.season_id!==f.season||s.season_revision!==f.seasonRev||s.schedule_revision!==f.scheduleRev||
      s.external_reference!==(k==="record"?v.reference:null)||s.reason!==(k==="reverse"?v.reason:null)||s.reversed_revision!==(k==="reverse"?f.original:null))return null;
  }
  return {replayed};
}
