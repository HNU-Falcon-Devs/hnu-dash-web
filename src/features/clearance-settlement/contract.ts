import { uuid, obj, student, count, instant, utc, sameTime, bool, type Row } from "@/features/offline-v2/contract";
import { exact, revision, ordinaryToken } from "@/features/attendance-review/contract";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { validReason, parseSettlement, type Settlement, type Effective } from "@/features/student-attendance/contract";

export const PAGE=20;
export const boundedInt=(v:unknown,max:number):v is number=>count(v)&&v<=max;
export const money=(v:unknown):v is number=>boundedInt(v,64000000);
export const offsetOk=(v:unknown):v is number=>boundedInt(v,2147483647);
export const reasonOk=(v:unknown):v is string=>validReason(v)&&!/[\uD800-\uDFFF]/u.test(v);
export const referenceOk=(v:unknown):v is string|null=>v===null||typeof v==="string"&&!v.includes("\0")&&!/[\uD800-\uDFFF]/u.test(v)&&new TextEncoder().encode(v).length<=640&&[...v.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"")].length>=1&&[...v.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"")].length<=160;
const label=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&[...v].length<=160;
const interval=(r:Row)=>instant(r.starts_at)&&instant(r.ends_at)&&utc(r.starts_at)!<utc(r.ends_at)!;
const attributed=(r:Row)=>uuid(r.actor_id)&&uuid(r.request_id)&&reasonOk(r.reason)&&instant(r.recorded_at);
export type Season={season_id:string;revision:string;starts_at:string;ends_at:string;action:"open"|"extend"|"close";closed:boolean;actor_id:string;request_id:string;reason:string;recorded_at:string};
export type Schedule={season_id:string;organization_id:string;revision:string;season_revision:string;starts_at:string;ends_at:string;head_revision:string;actor_id:string;request_id:string;reason:string;recorded_at:string};
export function season(v:unknown):Season|null{
  const r=obj(v);
  return r&&exact(r,["season_id","revision","starts_at","ends_at","action","closed","actor_id","request_id","reason","recorded_at"])&&uuid(r.season_id)&&isRevision(r.revision)&&interval(r)&&attributed(r)&&
    typeof r.action==="string"&&["open","extend","close"].includes(r.action)&&r.closed===(r.action==="close")?r as Season:null;
}
export function schedule(v:unknown,org:string,s:Season):Schedule|null{
  const r=obj(v);
  return r&&exact(r,["season_id","organization_id","revision","season_revision","starts_at","ends_at","head_revision","actor_id","request_id","reason","recorded_at"])&&
    r.organization_id===org&&r.season_id===s.season_id&&isRevision(r.revision)&&isRevision(r.season_revision)&&BigInt(r.season_revision)<=BigInt(s.revision)&&
    isRevision(r.head_revision)&&interval(r)&&utc(r.starts_at)!>=utc(s.starts_at)!&&utc(r.ends_at)!<=utc(s.ends_at)!&&attributed(r)?r as Schedule:null;
}
export function seasonRead(v:unknown){
  const r=obj(v),s=season(r?.season);
  return r&&exact(r,["season","revision"])&&(s?r.revision===s.revision:r.season===null&&r.revision==="0")?{season:s,revision:r.revision as string}:null;
}
export function scheduleRead(v:unknown,org:string){
  const r=obj(v),s=season(r?.season),p=s?schedule(r?.schedule,org,s):null;
  return r&&exact(r,["organization_id","head_revision","season","schedule","schedule_revision"])&&r.organization_id===org&&isRevision(r.head_revision)&&
    (s!==null||r.season===null)&&(p?r.schedule_revision===p.revision:r.schedule===null&&r.schedule_revision==="0")?
    {org,head:r.head_revision,season:s,schedule:p,revision:r.schedule_revision as string}:null;
}
export function period(s:Season|null,p:Schedule|null,now:string){
  if(!s)return "No season";
  if(s.closed)return "Season closed";
  if(utc(now)!<utc(s.starts_at)!)return "Season future";
  if(utc(now)!>=utc(s.ends_at)!)return "Season expired";
  if(!p)return "No organization schedule";
  if(utc(now)!<utc(p.starts_at)!)return "Schedule future";
  if(utc(now)!>=utc(p.ends_at)!)return "Schedule ended or revoked";
  return "Active";
}
export type Grant={organization_id:string;user_id:string;head_revision:string;membership_revision:string;revision:string;designated:boolean;active:boolean};
export function grant(v:unknown,org:string,user:string):Grant|null{
  const r=obj(v);
  return r&&exact(r,["organization_id","user_id","head_revision","membership_revision","revision","designated","active"])&&r.organization_id===org&&r.user_id===user&&
    isRevision(r.head_revision)&&isRevision(r.membership_revision)&&revision(r.revision)&&bool(r.designated)&&bool(r.active)&&(!r.active||r.designated)&&(r.revision!=="0"||!r.designated)?r as Grant:null;
}
export type EventChoice={organization_id:string;event_id:string;title:string;starts_at:string};
export function eventPage(v:unknown,org:string){
  const r=obj(v);
  if(!r||!exact(r,["organization_id","authority_token","items"])||r.organization_id!==org||!ordinaryToken(r.authority_token)||!Array.isArray(r.items)||r.items.length>PAGE+1)return null;
  const items:EventChoice[]=[];
  for(const raw of r.items){
    const x=obj(raw),p=items.at(-1);
    if(!x||!exact(x,["organization_id","event_id","title","starts_at"])||x.organization_id!==org||!uuid(x.event_id)||!label(x.title)||!instant(x.starts_at)||
      items.some(i=>i.event_id===x.event_id)||p&&(utc(p.starts_at)!<utc(x.starts_at)!||sameTime(p.starts_at,x.starts_at)&&p.event_id<=x.event_id))return null;
    items.push(x as EventChoice);
  }
  return {token:r.authority_token,items:items.slice(0,PAGE),more:items.length>PAGE};
}
export function participantPage(v:unknown,org:string,event:string,token:string,self:string){
  const r=obj(v);
  if(!r||!exact(r,["organization_id","event_id","authority_token","items"])||r.organization_id!==org||r.event_id!==event||r.authority_token!==token||!ordinaryToken(token)||!Array.isArray(r.items)||r.items.length>PAGE+1)return null;
  const items:string[]=[];
  for(const raw of r.items){
    const x=obj(raw);
    if(!x||!exact(x,["student_id"])||!student(x.student_id)||x.student_id===self||items.length&&items.at(-1)!>=x.student_id)return null;
    items.push(x.student_id);
  }
  return {items:items.slice(0,PAGE),more:items.length>PAGE};
}
export type Slot={checkpoint_id:string;checkpoint_label:string;required:boolean;accepted_evidence:boolean;disposition:string;rate_centavos:number;revision:number};
export const eligible=(s:Slot)=>s.required&&!s.accepted_evidence&&s.disposition==="missed";
export function effectiveRead(v:unknown,org:string,event:string,sid:string){
  const r=obj(v),e=obj(r?.effective);
  if(!r||!exact(r,["organization_id","event_id","student_id","effective","checkpoints"])||r.organization_id!==org||r.event_id!==event||r.student_id!==sid||!e||
    !exact(e,["status","required_checkpoint_count","satisfied_checkpoint_count","excused_checkpoint_count","reviewer_credited_checkpoint_count","assessed_centavos","revision"])||
    !Array.isArray(r.checkpoints)||r.checkpoints.length<1||r.checkpoints.length>64)return null;
  const slots:Slot[]=[];
  for(const raw of r.checkpoints){
    const x=obj(raw);
    if(!x||!exact(x,["checkpoint_id","checkpoint_label","required","accepted_evidence","disposition","rate_centavos","revision"])||
      !uuid(x.checkpoint_id)||slots.some(s=>s.checkpoint_id===x.checkpoint_id)||!label(x.checkpoint_label)||!bool(x.required)||!bool(x.accepted_evidence)||!boundedInt(x.rate_centavos,1000000)||!boundedInt(x.revision,4)||
      (!x.required?(x.disposition!=="optional"||x.rate_centavos!==0||x.revision!==0):x.accepted_evidence?(x.disposition!=="scanned"||x.revision!==0):!(typeof x.disposition==="string"&&["missed","excused","reviewer-credited"].includes(x.disposition)))||
      (x.disposition==="excused"||x.disposition==="reviewer-credited")&&x.revision===0)return null;
    slots.push(x as Slot);
  }
  const required=slots.filter(s=>s.required&&s.disposition!=="excused").length,satisfied=slots.filter(s=>s.required&&(s.disposition==="scanned"||s.disposition==="reviewer-credited")).length;
  if(e.required_checkpoint_count!==required||e.satisfied_checkpoint_count!==satisfied||e.excused_checkpoint_count!==slots.filter(s=>s.disposition==="excused").length||
    e.reviewer_credited_checkpoint_count!==slots.filter(s=>s.disposition==="reviewer-credited").length||e.assessed_centavos!==slots.filter(eligible).reduce((n,s)=>n+s.rate_centavos,0)||
    e.revision!==slots.reduce((n,s)=>n+s.revision,0)||e.status!==(required===0?"NOT_REQUIRED":satisfied===required?"PRESENT":satisfied===0?"ABSENT":"INCOMPLETE"))return null;
  return {effective:e as Effective,slots};
}
export type Correction={event_id:string;student_id:string;checkpoint_id:string;organization_id:string;season_id:string;season_revision:string;schedule_revision:string;head_revision:string;actor_id:string;request_id:string;reason:string;prior_disposition:"missed";new_disposition:"excused"|"reviewer-credited";rate_centavos:number;before_assessed_centavos:number;after_assessed_centavos:number;before_revision:number;after_revision:number;corrected_at:string};
export function correction(v:unknown,org:string,event:string,sid:string):Correction|null{
  const r=obj(v);
  return r&&exact(r,["event_id","student_id","checkpoint_id","organization_id","season_id","season_revision","schedule_revision","head_revision","actor_id","request_id","reason","prior_disposition","new_disposition","rate_centavos","before_assessed_centavos","after_assessed_centavos","before_revision","after_revision","corrected_at"])&&
    r.organization_id===org&&r.event_id===event&&r.student_id===sid&&uuid(r.checkpoint_id)&&uuid(r.season_id)&&isRevision(r.season_revision)&&isRevision(r.schedule_revision)&&isRevision(r.head_revision)&&uuid(r.actor_id)&&uuid(r.request_id)&&reasonOk(r.reason)&&
    r.prior_disposition==="missed"&&(r.new_disposition==="excused"||r.new_disposition==="reviewer-credited")&&boundedInt(r.rate_centavos,1000000)&&money(r.before_assessed_centavos)&&money(r.after_assessed_centavos)&&
    r.after_assessed_centavos===r.before_assessed_centavos-r.rate_centavos&&boundedInt(r.before_revision,255)&&r.after_revision===r.before_revision+1&&instant(r.corrected_at)?r as Correction:null;
}
export function correctionHistory(v:unknown,org:string,event:string,sid:string,effectiveRevision:number){
  if(!Array.isArray(v)||v.length>64)return null;
  const out:Correction[]=[];
  for(const raw of v){
    const x=correction(raw,org,event,sid);
    if(!x||x.after_revision>effectiveRevision||out.some(y=>y.checkpoint_id===x.checkpoint_id)||out.length&&out.at(-1)!.after_revision>=x.after_revision)return null;
    out.push(x);
  }
  return out;
}
export type OfficerSettlement=Omit<Settlement,"authority_token">&{authority_token:string};
export function officerSettlement(v:unknown,org:string,event:string,sid:string,token:string,before:string|null):OfficerSettlement|null{
  const r=obj(v);
  if(!r||!ordinaryToken(token)||r.authority_token!==token||!boundedInt(r.assessment_revision,256)||!money(r.assessed_centavos))return null;
  const parsed=parseSettlement({...r,authority_token:null},{original:{organization_id:org,event_id:event},effective:{revision:r.assessment_revision,assessed_centavos:r.assessed_centavos}},sid,before);
  return parsed&&parsed.history.every(h=>ordinaryToken(h.authority_token))&&(!parsed.active_receipt||ordinaryToken(parsed.active_receipt.authority_token))?{...parsed,authority_token:token}:null;
}
