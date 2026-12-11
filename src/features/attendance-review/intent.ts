import { uuid,obj,student,bool,instant } from "@/features/offline-v2/contract";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { validReason } from "@/features/student-attendance/contract";
import { exact,revision,reviewToken,lockToken } from "./contract";

export const OUTCOMES=["APPROVED_EXCUSE","APPROVED_ATTENDANCE_CORRECTION","REJECTED"] as const;
export type Verdict=typeof OUTCOMES[number];
type Base={version:1;actor:string;org:string;request:string};
export type GrantIntent=Base&{kind:"grant";user:string;head:string;member:string;revision:string;active:boolean};
export type DecisionIntent=Base&{kind:"decision";student:string;event:string;dispute:string;token:string;revision:1|2;outcome:Verdict;evidence:boolean;escalation:boolean};
export type LockIntent=Base&{kind:"lock";event:string;token:string};
export type Intent=GrantIntent|DecisionIntent|LockIntent;
type WithoutRequest<T>=T extends Intent?Omit<T,"version"|"request">:never;
export type Draft=WithoutRequest<Intent>;
export type Saved={intent:Intent;digest:string};
const base=["version","actor","org","request","kind"];
export const keyFor=(actor:string)=>"dash:review-intent:v1:"+actor;
export function parseIntent(v:unknown):Intent|null {
  const r=obj(v);
  if(!r||r.version!==1||!uuid(r.actor)||!uuid(r.org)||!uuid(r.request))return null;
  if(r.kind==="grant"&&exact(r,[...base,"user","head","member","revision","active"])&&uuid(r.user)&&r.user!==r.actor&&
    isRevision(r.head)&&isRevision(r.member)&&revision(r.revision)&&r.revision!=="9223372036854775807"&&bool(r.active))return r as GrantIntent;
  if(r.kind==="decision"&&exact(r,[...base,"student","event","dispute","token","revision","outcome","evidence","escalation"])&&student(r.student)&&
    uuid(r.event)&&uuid(r.dispute)&&reviewToken(r.token)&&(r.revision===1||r.revision===2)&&OUTCOMES.some(o=>o===r.outcome)&&
    bool(r.evidence)&&r.escalation===(r.revision===2)&&(!r.escalation||r.token==="admin"))return r as DecisionIntent;
  if(r.kind==="lock"&&exact(r,[...base,"event","token"])&&uuid(r.event)&&lockToken(r.token))return r as LockIntent;
  return null;
}
export function parseSaved(v:unknown):Saved|null {
  const r=obj(v),i=parseIntent(r?.intent);
  return r&&exact(r,["intent","digest"])&&i&&typeof r.digest==="string"&&/^[a-f0-9]{64}$/.test(r.digest)?{intent:i,digest:r.digest}:null;
}
export const reasonOk=(i:Intent,r:unknown):r is string=>i.kind==="grant"?r==="":validReason(r)&&!/[\uD800-\uDFFF]/u.test(r);
// Stable field order; reason is exact, never trimmed/normalized. UUID is part of digest,
// not a secret salt. SHA-256 detects mismatch; neither encryption nor authentication.
export async function digest(i:Intent,reason:string):Promise<string> {
  const prefix=[i.version,i.kind,i.actor,i.org,i.request];
  const fields=i.kind==="grant"?[i.user,i.head,i.member,i.revision,i.active]:
    i.kind==="decision"?[i.student,i.event,i.dispute,i.token,i.revision,i.outcome,i.evidence,i.escalation]:[i.event,i.token];
  const data=new TextEncoder().encode(JSON.stringify([...prefix,...fields,reason]));
  const hash=await crypto.subtle.digest("SHA-256",data);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
}
export function rpcIntent(i:Intent,reason:string){
  if(i.kind==="grant")return {name:"set_dispute_review_grant_v1",args:{p_organization_id:i.org,p_user_id:i.user,p_active:i.active,p_expected_head_revision:i.head,p_expected_membership_revision:i.member,p_expected_revision:i.revision,p_request_id:i.request}};
  if(i.kind==="lock")return {name:"lock_event_attendance_v1",args:{p_event_id:i.event,p_request_id:i.request,p_reason:reason}};
  return {name:"decide_attendance_dispute_v1",args:{p_event_id:i.event,p_dispute_id:i.dispute,p_request_id:i.request,p_expected_revision:i.revision,p_authority_token:i.token,p_outcome:i.outcome,p_reason:reason,p_physical_evidence_examined:i.evidence,p_escalation:i.escalation}};
}
export function receipt(v:unknown,i:Intent,reason:string):{replayed:boolean}|null {
  const r=obj(v);
  if(!r||r.request_id!==i.request||!bool(r.replayed))return null;
  if(i.kind==="grant"){
    if(!exact(r,["organization_id","user_id","revision","membership_revision","head_revision","active","actor_id","request_id","recorded_at","replayed"])||
      r.organization_id!==i.org||r.user_id!==i.user||r.actor_id!==i.actor||r.active!==i.active||r.head_revision!==i.head||r.membership_revision!==i.member||
      r.revision!==(BigInt(i.revision)+BigInt(1)).toString()||!instant(r.recorded_at))return null;
  }else if(i.kind==="lock"){
    if(!exact(r,["event_id","actor_id","authority_token","request_id","reason","locked_at","replayed"])||r.event_id!==i.event||
      r.actor_id!==i.actor||r.authority_token!==i.token||r.reason!==reason||!instant(r.locked_at))return null;
  }else if(!exact(r,["dispute_id","request_id","revision","status","reason","physical_evidence_examined","decided_at","reviewer_id","authority","escalation","replayed"])||
    r.dispute_id!==i.dispute||r.revision!==i.revision+1||r.status!==i.outcome||r.reason!==reason||r.physical_evidence_examined!==i.evidence||
    r.reviewer_id!==i.actor||r.authority!==i.token.split(":")[0]||r.escalation!==i.escalation||!instant(r.decided_at))return null;
  return {replayed:r.replayed};
}
