import { isUuid } from "@/app/organizations/[id]/validation";
import { isRevision } from "@/app/organizations/[id]/membership-contract";

type Row=Record<string,unknown>;
const row=(v:unknown):v is Row=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Row,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const integer=(v:unknown,max:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const string=(v:unknown,max:number):v is string=>typeof v==="string"&&v.length>0&&[...v].length<=max;
const instant=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const status=(required:number,satisfied:number)=>required===0?"NOT_REQUIRED":satisfied===required?"PRESENT":satisfied===0?"ABSENT":"INCOMPLETE";
const studentId=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9-]{1,64}$/.test(v);
const nullableRevision=(v:unknown)=>v===null||isRevision(v);
const amount=(v:unknown):v is number=>integer(v,64000000);
const slotAmount=(v:unknown):v is number=>integer(v,1000000);
const decisionStatuses=["APPROVED_EXCUSE","APPROVED_ATTENDANCE_CORRECTION","REJECTED"];
export function validReason(v:unknown):v is string {
  if(typeof v!=="string"||v.includes("\0")||new TextEncoder().encode(v).length>4000)return false;
  const trimmed=v.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"");
  return [...trimmed].length>0&&[...trimmed].length<=1000;
}

export type Original={event_id:string;title:string;organization_id:string;organization_name:string;published_at:string;finalized_at:string;dispute_deadline:string;status:string;category:"regular"|"officer";required_checkpoint_count:number;accepted_checkpoint_count:number;assessed_centavos:number};
export type Effective={status:string;required_checkpoint_count:number;satisfied_checkpoint_count:number;excused_checkpoint_count:number;reviewer_credited_checkpoint_count:number;assessed_centavos:number;revision:number};
export type Attendance={original:Original;effective:Effective};
type Submission={dispute_id:string;event_id:string;checkpoint_id:string;request_id:string;reason:string;submitted_at:string;revision:number;status:string};
type Decision={dispute_id:string;request_id:string;revision:number;status:string;reason:string;physical_evidence_examined:boolean;decided_at:string;reviewer_id:string;authority:string;escalation:boolean};
export type Dispute=Submission&{decisions:Decision[]};
export type Slot={checkpoint_id:string;checkpoint_label:string;checkpoint_direction:"IN"|"OUT";checkpoint_sort_order:number;required:boolean;rate_centavos:number;accepted_evidence:boolean;missed_centavos:number;revision:number;disposition:"optional"|"scanned"|"missed"|"excused"|"reviewer-credited";effective_required:boolean;effective_satisfied:boolean;effective_missed_centavos:number;dispute:Dispute|null};
export type Detail=Attendance&{checkpoints:Slot[]};
export type Lock={event_id:string;dispute_deadline:string;locked_at:string|null;status:"LOCKED"|"UNLOCKED"};
export type SettlementReceipt={event_id:string;student_id:string;organization_id:string;revision:string;action:"record"|"reverse";reversed_revision:string|null;amount_centavos:number;assessment_revision:number;external_reference:string|null;reason:string|null;season_id:string;season_revision:string;schedule_revision:string;actor_id:string;authority_token:string;request_id:string;recorded_at:string};
export type Settlement={event_id:string;student_id:string;organization_id:string;assessment_revision:number;settlement_revision:string;assessed_centavos:number;recorded_centavos:number;outstanding_centavos:number;excess_centavos:number;status:string;active_receipt:SettlementReceipt|null;authority_token:null;clearance_active:boolean;season_id:string|null;season_revision:string|null;schedule_revision:string|null;history:SettlementReceipt[]};

function original(v:unknown):v is Original {
  if(!row(v)||!exact(v,["event_id","title","organization_id","organization_name","published_at","finalized_at","dispute_deadline","status","category","required_checkpoint_count","accepted_checkpoint_count","assessed_centavos"])||
    !isUuid(v.event_id)||!isUuid(v.organization_id)||!string(v.title,160)||!string(v.organization_name,160)||
    !instant(v.published_at)||!instant(v.finalized_at)||v.published_at!==v.finalized_at||!instant(v.dispute_deadline)||
    !integer(v.required_checkpoint_count,64)||!integer(v.accepted_checkpoint_count,v.required_checkpoint_count)||!amount(v.assessed_centavos)||
    (v.category!=="regular"&&v.category!=="officer"))return false;
  const elapsed=(Date.parse(v.dispute_deadline)-Date.parse(v.published_at))/86400000;
  return Number.isInteger(elapsed)&&elapsed>=7&&elapsed<=30&&v.status===status(v.required_checkpoint_count,v.accepted_checkpoint_count)&&v.assessed_centavos<=(v.required_checkpoint_count-v.accepted_checkpoint_count)*1000000;
}
function effective(v:unknown,o:Original):v is Effective {
  return row(v)&&exact(v,["status","required_checkpoint_count","satisfied_checkpoint_count","excused_checkpoint_count","reviewer_credited_checkpoint_count","assessed_centavos","revision"])&&
    integer(v.required_checkpoint_count,o.required_checkpoint_count)&&integer(v.satisfied_checkpoint_count,v.required_checkpoint_count)&&
    integer(v.excused_checkpoint_count,o.required_checkpoint_count)&&v.required_checkpoint_count+v.excused_checkpoint_count===o.required_checkpoint_count&&
    integer(v.reviewer_credited_checkpoint_count,v.satisfied_checkpoint_count)&&v.satisfied_checkpoint_count===o.accepted_checkpoint_count+v.reviewer_credited_checkpoint_count&&
    amount(v.assessed_centavos)&&v.assessed_centavos<=o.assessed_centavos&&v.assessed_centavos<=(v.required_checkpoint_count-v.satisfied_checkpoint_count)*1000000&&
    integer(v.revision,256)&&v.status===status(v.required_checkpoint_count,v.satisfied_checkpoint_count)&&
    (v.revision!==0||v.excused_checkpoint_count===0&&v.reviewer_credited_checkpoint_count===0&&v.assessed_centavos===o.assessed_centavos);
}
export const PAGE_SIZE=20;
export function pageOffset(v:unknown):number|null {
  if(v===undefined)return 0;
  if(typeof v!=="string"||! /^(0|[1-9]\d{0,9})$/.test(v))return null;
  const n=Number(v);return integer(n,2147483647)&&n%PAGE_SIZE===0?n:null;
}
export function parseList(v:unknown):Attendance[]|null {
  if(!Array.isArray(v)||v.length>PAGE_SIZE+1)return null;
  const seen=new Set<string>();const result:Attendance[]=[];
  for(const a of v){
    if(!row(a)||!exact(a,["original","effective"])||!original(a.original)||!effective(a.effective,a.original)||seen.has(a.original.event_id))return null;
    const prev=result.at(-1)?.original;
    // PostgreSQL UTC timestamps retain microseconds; normalize fraction for stable ordering.
    if(prev&&(instantKey(prev.published_at)<instantKey(a.original.published_at)||
      instantKey(prev.published_at)===instantKey(a.original.published_at)&&prev.event_id<=a.original.event_id))return null;
    seen.add(a.original.event_id);result.push({original:a.original,effective:a.effective});
  }
  return result;
}
function instantKey(v:string):string {
  const micros=(v.match(/\.(\d+)/)?.[1]??"").padEnd(6,"0");
  return new Date(Date.parse(v)).toISOString().slice(0,23)+micros.slice(3);
}
// Read-time UX preflight only; the Backend still decides actual admission.
export function disputeDeadlineState(original:Original,readAt:string|null):"elapsed"|"before"|"unknown" {
  if(!instant(readAt)||!instant(original.published_at)||!instant(original.dispute_deadline))return "unknown";
  const now=instantKey(readAt);
  if(now<instantKey(original.published_at))return "unknown";
  return now>=instantKey(original.dispute_deadline)?"elapsed":"before";
}
function submission(v:Row,event:string,checkpoint:string):boolean {
  return isUuid(v.dispute_id)&&v.event_id===event&&v.checkpoint_id===checkpoint&&isUuid(v.request_id)&&validReason(v.reason)&&instant(v.submitted_at);
}
export function parseDispute(v:unknown,event:string,checkpoint:string):Dispute|null {
  if(!row(v)||!exact(v,["dispute_id","event_id","checkpoint_id","request_id","reason","submitted_at","revision","status","decisions"])||
    !submission(v,event,checkpoint)||!integer(v.revision,3)||v.revision<1||!Array.isArray(v.decisions)||v.decisions.length!==v.revision-1)return null;
  const seen=new Set<string>();
  for(let i=0;i<v.decisions.length;i++){
    const d=v.decisions[i];
    if(!row(d)||!exact(d,["dispute_id","request_id","revision","status","reason","physical_evidence_examined","decided_at","reviewer_id","authority","escalation"])||
      d.dispute_id!==v.dispute_id||!isUuid(d.request_id)||seen.has(String(d.reviewer_id)+":"+d.request_id)||d.revision!==i+2||
      typeof d.status!=="string"||!decisionStatuses.includes(d.status)||!validReason(d.reason)||typeof d.physical_evidence_examined!=="boolean"||
      !instant(d.decided_at)||!isUuid(d.reviewer_id)||!["head","delegate","admin"].includes(d.authority as string)||d.escalation!==(i===1))return null;
    if(i===1&&(v.decisions[0].status!=="REJECTED"||v.decisions[0].authority==="admin"||d.authority!=="admin"))return null;
    seen.add(d.reviewer_id+":"+d.request_id);
  }
  if(v.status!==(v.decisions.at(-1)?.status??"SUBMITTED"))return null;
  return v as unknown as Dispute;
}
export function parseSlot(v:unknown,event:string):Slot|null {
  if(!row(v)||!exact(v,["checkpoint_id","checkpoint_label","checkpoint_direction","checkpoint_sort_order","required","rate_centavos","accepted_evidence","missed_centavos","revision","disposition","effective_required","effective_satisfied","effective_missed_centavos","dispute"])||
    !isUuid(v.checkpoint_id)||!string(v.checkpoint_label,160)||!["IN","OUT"].includes(v.checkpoint_direction as string)||!integer(v.checkpoint_sort_order,2147483647)||
    typeof v.required!=="boolean"||typeof v.accepted_evidence!=="boolean"||!slotAmount(v.rate_centavos)||!slotAmount(v.missed_centavos)||!integer(v.revision,4)||
    (!v.required&&v.rate_centavos!==0)||v.missed_centavos!==(v.required&&!v.accepted_evidence?v.rate_centavos:0))return null;
  const dispute=v.dispute===null?null:parseDispute(v.dispute,event,v.checkpoint_id);
  if(v.dispute!==null&&!dispute||dispute&&(!v.required||v.accepted_evidence))return null;
  const baseRevision=dispute?.revision??0;
  const baseDisposition=!v.required?"optional":v.accepted_evidence?"scanned":dispute?.status==="APPROVED_EXCUSE"?"excused":dispute?.status==="APPROVED_ATTENDANCE_CORRECTION"?"reviewer-credited":"missed";
  // A4.3 adds exactly one revision to a still-missed original slot.
  if(!(v.revision===baseRevision&&v.disposition===baseDisposition||
    v.revision===baseRevision+1&&baseDisposition==="missed"&&(v.disposition==="excused"||v.disposition==="reviewer-credited")))return null;
  if(v.effective_required!==(v.required&&v.disposition!=="excused")||
    v.effective_satisfied!==(v.required&&(v.disposition==="scanned"||v.disposition==="reviewer-credited"))||
    v.effective_missed_centavos!==(v.disposition==="missed"?v.rate_centavos:0))return null;
  return v as unknown as Slot;
}
export function parseDetail(v:unknown,event:string):Detail|null {
  if(!row(v)||!exact(v,["original","effective","checkpoints"])||!original(v.original)||v.original.event_id!==event||
    !effective(v.effective,v.original)||!Array.isArray(v.checkpoints)||v.checkpoints.length<1||v.checkpoints.length>64)return null;
  const slots:Slot[]=[];const seen=new Set<string>();
  for(const raw of v.checkpoints){
    const p=parseSlot(raw,event),prev=slots.at(-1);
    if(!p||seen.has(p.checkpoint_id)||prev&&(prev.checkpoint_sort_order>p.checkpoint_sort_order||
      prev.checkpoint_sort_order===p.checkpoint_sort_order&&prev.checkpoint_id>=p.checkpoint_id))return null;
    slots.push(p);seen.add(p.checkpoint_id);
  }
  const n=(f:(p:Slot)=>boolean)=>slots.filter(f).length;
  const sum=(f:(p:Slot)=>number)=>slots.reduce((a,p)=>a+f(p),0);
  const o=v.original,e=v.effective;
  if(n(p=>p.required)!==o.required_checkpoint_count||n(p=>p.required&&p.accepted_evidence)!==o.accepted_checkpoint_count||sum(p=>p.missed_centavos)!==o.assessed_centavos||
    n(p=>p.effective_required)!==e.required_checkpoint_count||n(p=>p.effective_satisfied)!==e.satisfied_checkpoint_count||n(p=>p.disposition==="excused")!==e.excused_checkpoint_count||
    n(p=>p.disposition==="reviewer-credited")!==e.reviewer_credited_checkpoint_count||sum(p=>p.effective_missed_centavos)!==e.assessed_centavos||sum(p=>p.revision)!==e.revision)return null;
  return {original:o,effective:e,checkpoints:slots};
}
export function parseLock(v:unknown,o:Original):Lock|null {
  return row(v)&&exact(v,["event_id","dispute_deadline","locked_at","status"])&&v.event_id===o.event_id&&v.dispute_deadline===o.dispute_deadline&&
    (v.status==="UNLOCKED"&&v.locked_at===null||v.status==="LOCKED"&&instant(v.locked_at)&&instantKey(v.locked_at)>=instantKey(o.dispute_deadline))?v as unknown as Lock:null;
}
export function settlementCursor(v:unknown):string|null|undefined {
  return v===undefined?null:isRevision(v)?v:undefined;
}
export const SETTLEMENT_PAGE_SIZE=20;
export type SettlementScope={original:Pick<Original,"event_id"|"organization_id">;effective:Pick<Effective,"revision"|"assessed_centavos">};
export function settlementReceipt(v:unknown,d:SettlementScope,sid:string):SettlementReceipt|null {
  if(!row(v)||!exact(v,["event_id","student_id","organization_id","revision","action","reversed_revision","amount_centavos","assessment_revision","external_reference","reason","season_id","season_revision","schedule_revision","actor_id","authority_token","request_id","recorded_at"])||
    v.event_id!==d.original.event_id||v.organization_id!==d.original.organization_id||v.student_id!==sid||
    !isRevision(v.revision)||!amount(v.amount_centavos)||v.amount_centavos===0||!integer(v.assessment_revision,d.effective.revision)||
    !isUuid(v.season_id)||!isRevision(v.season_revision)||!isRevision(v.schedule_revision)||!isUuid(v.actor_id)||!isUuid(v.request_id)||!instant(v.recorded_at)||
    typeof v.authority_token!=="string"||!/^(head:[1-9]\d*|delegate:[1-9]\d*:[1-9]\d*)$/.test(v.authority_token))return null;
  const rev=BigInt(v.revision);
  if(v.action==="record"){
    if(rev%BigInt(2)!==BigInt(1)||v.reversed_revision!==null||v.reason!==null||
      !(v.external_reference===null||typeof v.external_reference==="string"&&[...v.external_reference.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"")].length>=1&&[...v.external_reference.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"")].length<=160&&new TextEncoder().encode(v.external_reference).length<=640))return null;
  } else if(v.action!=="reverse"||rev%BigInt(2)!==BigInt(0)||!isRevision(v.reversed_revision)||BigInt(v.reversed_revision)!==rev-BigInt(1)||v.external_reference!==null||!validReason(v.reason)||!v.authority_token.startsWith("head:"))return null;
  return v as unknown as SettlementReceipt;
}
export function parseSettlement(v:unknown,d:SettlementScope,sid:string,before:string|null):Settlement|null {
  if(!row(v)||!exact(v,["event_id","student_id","organization_id","assessment_revision","settlement_revision","assessed_centavos","recorded_centavos","outstanding_centavos","excess_centavos","status","active_receipt","authority_token","clearance_active","season_id","season_revision","schedule_revision","history"])||
    v.event_id!==d.original.event_id||v.organization_id!==d.original.organization_id||v.student_id!==sid||v.authority_token!==null||
    v.assessment_revision!==d.effective.revision||v.assessed_centavos!==d.effective.assessed_centavos||!amount(v.assessed_centavos)||!amount(v.recorded_centavos)||
    !(v.settlement_revision==="0"||isRevision(v.settlement_revision))||typeof v.clearance_active!=="boolean"||
    !(v.season_id===null||isUuid(v.season_id))||!nullableRevision(v.season_revision)||!nullableRevision(v.schedule_revision)||
    (v.season_id===null)!==(v.season_revision===null)||v.schedule_revision!==null&&v.season_id===null||
    v.clearance_active&&(v.season_id===null||v.schedule_revision===null)||!Array.isArray(v.history)||v.history.length>SETTLEMENT_PAGE_SIZE+1)return null;
  const revision=BigInt(v.settlement_revision);
  const active=v.active_receipt===null?null:settlementReceipt(v.active_receipt,d,sid);
  if(revision%BigInt(2)===BigInt(1)?(!active||active.action!=="record"||active.revision!==v.settlement_revision||active.amount_centavos!==v.recorded_centavos):v.active_receipt!==null||v.recorded_centavos!==0)return null;
  if(v.outstanding_centavos!==Math.max(v.assessed_centavos-v.recorded_centavos,0)||v.excess_centavos!==Math.max(v.recorded_centavos-v.assessed_centavos,0)||
    v.status!==(v.recorded_centavos>v.assessed_centavos?"EXCESS_REQUIRES_RECONCILIATION":v.recorded_centavos>0&&v.recorded_centavos===v.assessed_centavos?"PAID":v.assessed_centavos===0?"NO_PAYMENT_REQUIRED":"OUTSTANDING"))return null;
  const start=before===null?revision:BigInt(before)-BigInt(1)<revision?BigInt(before)-BigInt(1):revision;
  const expectedLength=Number(start<BigInt(SETTLEMENT_PAGE_SIZE+1)?start:BigInt(SETTLEMENT_PAGE_SIZE+1));
  if(v.history.length!==expectedLength)return null;
  const history:SettlementReceipt[]=[];
  for(const raw of v.history){
    const r=settlementReceipt(raw,d,sid);
    if(!r||BigInt(r.revision)!==start-BigInt(history.length))return null;
    const prev=history.at(-1);
    if(prev?.action==="reverse"&&(r.action!=="record"||prev.reversed_revision!==r.revision||prev.amount_centavos!==r.amount_centavos))return null;
    if(active&&r.revision===active.revision&&Object.keys(active).some(k=>active[k as keyof SettlementReceipt]!==r[k as keyof SettlementReceipt]))return null;
    history.push(r);
  }
  return v as unknown as Settlement;
}

export type Intent={actor:string;student:string;event:string;checkpoint:string;request:string;reason:string;reviewedRevision:number};
export function parseIntent(v:unknown):Intent|null {
  return row(v)&&exact(v,["actor","student","event","checkpoint","request","reason","reviewedRevision"])&&
    isUuid(v.actor)&&studentId(v.student)&&isUuid(v.event)&&isUuid(v.checkpoint)&&isUuid(v.request)&&validReason(v.reason)&&integer(v.reviewedRevision,256)?v as unknown as Intent:null;
}
export function parseReceipt(v:unknown,i:Intent):{replayed:boolean;disputeId:string}|null {
  return row(v)&&exact(v,["dispute_id","event_id","checkpoint_id","request_id","reason","submitted_at","revision","status","replayed"])&&submission(v,i.event,i.checkpoint)&&
    v.request_id===i.request&&v.reason===i.reason&&v.revision===1&&v.status==="SUBMITTED"&&typeof v.replayed==="boolean"?{replayed:v.replayed,disputeId:v.dispute_id as string}:null;
}
export function eligible(slot:Slot):boolean {return slot.required&&!slot.accepted_evidence&&slot.dispute===null&&slot.disposition==="missed";}
export function centavos(v:number):string {return "₱"+Math.floor(v/100).toLocaleString("en-PH")+"."+String(v%100).padStart(2,"0");}
