import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { uuid, obj, instant, utc, addHours, student, count, bool, oneOf } from "@/features/offline-v2/contract";
import { parseDispute, parseSlot, parseList, type Dispute, type Slot, type Attendance } from "@/features/student-attendance/contract";

type Row=Record<string,unknown>;
export const exact=(r:Row,keys:string[])=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));
const bounded=(v:unknown,max:number):v is string=>typeof v==="string"&&v.length>0&&[...v].length<=max;
export const revision=(v:unknown):v is string=>v==="0"||isRevision(v);
export function ordinaryToken(v:unknown):v is string {
  if(typeof v!=="string")return false;
  const p=v.split(":");
  return p[0]==="head"&&p.length===2&&isRevision(p[1])||p[0]==="delegate"&&p.length===3&&isRevision(p[1])&&isRevision(p[2]);
}
export const reviewToken=(v:unknown):v is string=>v==="admin"||ordinaryToken(v);
export const lockToken=(v:unknown):v is string=>v==="admin"||ordinaryToken(v)&&v.startsWith("head:");
export const PAGE=20;
export function offset(v:unknown):number|null {
  if(v===undefined)return 0;
  if(typeof v!=="string"||!/^(0|[1-9]\d{0,9})$/.test(v))return null;
  const n=Number(v);return n<=2147483647&&n%PAGE===0?n:null;
}
export type ReviewEvent={event_id:string;organization_id:string;organization_name:string;title:string;published_at:string;grace_days:number;dispute_deadline:string;capture_state:"FINALIZED";administrative_state:"UNLOCKED"|"LOCKED";authority_token:string};
export function reviewEvent(v:unknown,org:string,event?:string):ReviewEvent|null {
  const r=obj(v);
  if(!r||!exact(r,["event_id","organization_id","organization_name","title","published_at","grace_days","dispute_deadline","capture_state","administrative_state","authority_token"])||
    !uuid(r.event_id)||r.organization_id!==org||event!==undefined&&r.event_id!==event||!bounded(r.organization_name,160)||!bounded(r.title,160)||
    !instant(r.published_at)||!instant(r.dispute_deadline)||!count(r.grace_days)||r.grace_days<7||r.grace_days>30||
    utc(r.dispute_deadline)!==addHours(r.published_at,r.grace_days*24)||
    r.capture_state!=="FINALIZED"||!oneOf(r.administrative_state,["UNLOCKED","LOCKED"])||!ordinaryToken(r.authority_token))return null;
  return r as ReviewEvent;
}
function descending(at:string,id:string,prevAt:string,prevId:string){
  return utc(at)!<utc(prevAt)!||utc(at)===utc(prevAt)&&id<prevId;
}
export function reviewEvents(v:unknown,org:string){
  const r=obj(v);
  if(!r||!exact(r,["organization_id","authority_token","items"])||r.organization_id!==org||!ordinaryToken(r.authority_token)||!Array.isArray(r.items)||r.items.length>PAGE+1)return null;
  const items:ReviewEvent[]=[];
  for(const raw of r.items){
    const x=reviewEvent(raw,org),prev=items.at(-1);
    if(!x||x.authority_token!==r.authority_token||items.some(e=>e.event_id===x.event_id)||prev&&!descending(x.published_at,x.event_id,prev.published_at,prev.event_id))return null;
    items.push(x);
  }
  return {items,token:r.authority_token};
}
export type Grant={organization_id:string;user_id:string;head_revision:string;membership_revision:string;revision:string;active:boolean;recorded_active:boolean|null;recorded_membership_revision:string|null};
export function grant(v:unknown,org:string,user:string):Grant|null {
  const r=obj(v);
  if(!r||!exact(r,["organization_id","user_id","head_revision","membership_revision","revision","active","recorded_active","recorded_membership_revision"])||
    r.organization_id!==org||r.user_id!==user||!isRevision(r.head_revision)||!isRevision(r.membership_revision)||!revision(r.revision)||!bool(r.active))return null;
  if(r.revision==="0"?r.recorded_active!==null||r.recorded_membership_revision!==null||r.active:
    !bool(r.recorded_active)||!isRevision(r.recorded_membership_revision)||BigInt(r.recorded_membership_revision)>BigInt(r.membership_revision)||r.active&&(!r.recorded_active||r.recorded_membership_revision!==r.membership_revision))return null;
  return r as Grant;
}
export type Escalation={organization_id:string;event_id:string;dispute_id:string;revision:number;eligible:boolean;escalation_authority_token:"admin"|null};
export function escalation(v:unknown,org:string,event:string,dispute:string):Escalation|null {
  const r=obj(v);
  return r&&exact(r,["organization_id","event_id","dispute_id","revision","eligible","escalation_authority_token"])&&
    r.organization_id===org&&r.event_id===event&&r.dispute_id===dispute&&count(r.revision)&&r.revision>=1&&r.revision<=3&&bool(r.eligible)&&
    (r.eligible?r.revision===2&&r.escalation_authority_token==="admin":r.escalation_authority_token===null)?r as Escalation:null;
}
export type ReviewItem={dispute:Dispute;student:string;slot:Slot;attendance:Attendance};
const disputeKeys=["dispute_id","event_id","checkpoint_id","request_id","reason","submitted_at","revision","status","decisions"];
const checkpointKeys=["checkpoint_id","checkpoint_label","checkpoint_direction","checkpoint_sort_order","required","rate_centavos","accepted_evidence","missed_centavos","revision","disposition"];
export function reviewItem(v:unknown,org:string,event:string,reviewer:string):ReviewItem|null {
  const r=obj(v);
  if(!r||!exact(r,[...disputeKeys,"student_id","checkpoint","attendance"])||!student(r.student_id)||r.student_id===reviewer||!uuid(r.checkpoint_id))return null;
  const d=parseDispute(Object.fromEntries(disputeKeys.map(k=>[k,r[k]])),event,r.checkpoint_id),c=obj(r.checkpoint);
  const a=parseList([r.attendance])?.[0];
  if(!d||!c||!a||!exact(c,checkpointKeys)||c.checkpoint_id!==d.checkpoint_id||c.required!==true||c.accepted_evidence!==false||
    a.original.event_id!==event||a.original.organization_id!==org||a.effective.revision<d.revision)return null;
  const slot=parseSlot({...c,dispute:d,effective_required:c.disposition!=="excused",effective_satisfied:c.disposition==="reviewer-credited",
    effective_missed_centavos:c.disposition==="missed"?c.rate_centavos:0},event);
  if(!slot||slot.revision>a.effective.revision||slot.rate_centavos>a.original.assessed_centavos||
    slot.effective_missed_centavos>a.effective.assessed_centavos)return null;
  return {dispute:d,student:r.student_id,slot,attendance:a};
}
export function reviewList(v:unknown,org:string,event:string,reviewer:string){
  const r=obj(v);
  if(!r||!exact(r,["event_id","authority_token","items"])||r.event_id!==event||!reviewToken(r.authority_token)||!Array.isArray(r.items)||r.items.length>PAGE+1)return null;
  const items:ReviewItem[]=[];
  for(const raw of r.items){
    const x=reviewItem(raw,org,event,reviewer),prev=items.at(-1)?.dispute;
    if(!x||items.some(i=>i.dispute.dispute_id===x.dispute.dispute_id)||prev&&!descending(x.dispute.submitted_at,x.dispute.dispute_id,prev.submitted_at,prev.dispute_id))return null;
    items.push(x);
  }
  return {items,token:r.authority_token};
}
export function reviewDetail(v:unknown,org:string,event:string,dispute:string,reviewer:string){
  const r=obj(v);
  if(!r||!reviewToken(r.authority_token))return null;
  const {authority_token,...item}=r;
  const x=reviewItem(item,org,event,reviewer);
  return x&&x.dispute.dispute_id===dispute?{item:x,token:authority_token}:null;
}
export type Lock={event_id:string;dispute_deadline:string;locked_at:string|null;status:"UNLOCKED"|"LOCKED"};
export function administrativeLock(v:unknown,event:string,deadline?:string):Lock|null {
  const r=obj(v);
  return r&&exact(r,["event_id","dispute_deadline","locked_at","status"])&&r.event_id===event&&instant(r.dispute_deadline)&&
    (deadline===undefined||utc(deadline)===utc(r.dispute_deadline))&&
    (r.status==="UNLOCKED"&&r.locked_at===null||r.status==="LOCKED"&&instant(r.locked_at)&&utc(r.locked_at)!>=utc(r.dispute_deadline)!)?r as Lock:null;
}
