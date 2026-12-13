import { uuid, student, obj, utc, instant, bool } from "@/features/offline-v2/contract";
import { exact, ordinaryToken, reviewToken, lockToken, revision } from "@/features/attendance-review/contract";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { referenceOk } from "@/features/clearance-settlement/contract";

type Guard<T>=(x:unknown)=>x is T;
type Schema=Record<string,Guard<unknown>>;
type Shape<S extends Schema>={ [K in keyof S]: S[K] extends Guard<infer T>?T:never };
function shape<S extends Schema>(v:unknown,s:S):v is Shape<S>{
  const r=obj(v);return !!r&&exact(r,Object.keys(s))&&Object.keys(s).every(k=>s[k](r[k]));
}
const nullable=<T>(g:Guard<T>)=>(v:unknown):v is T|null=>v===null||g(v);
const choice=<T extends string>(...options:T[])=>(v:unknown):v is T=>typeof v==="string"&&options.includes(v as T);
const int=(max:number)=>(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const money=int(64000000),rate=int(1000000),slots=int(64),rev=int(256);
const text=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&!v.includes("\0");
const total=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=BigInt("128000000000");
const status=choice("PRESENT","ABSENT","INCOMPLETE","NOT_REQUIRED");
const outcome=choice("APPROVED_EXCUSE","APPROVED_ATTENDANCE_CORRECTION","REJECTED");
const disputeStatus=choice("SUBMITTED","APPROVED_EXCUSE","APPROVED_ATTENDANCE_CORRECTION","REJECTED");
const settlementStatus=choice("NO_PAYMENT_REQUIRED","OUTSTANDING","PAID","EXCESS_REQUIRES_RECONCILIATION");
const disposition=choice("optional","scanned","missed","excused","reviewer-credited");
const positiveMoney=(v:unknown):v is number=>money(v)&&v>0;
const positiveSlotCount=(v:unknown):v is number=>slots(v)&&v>0;
const headToken=(v:unknown):v is string=>lockToken(v)&&v!=="admin";
export function date(v:unknown):v is string{
  if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<"1900-01-01"||v>"9999-12-31")return false;
  const ms=Date.parse(v+"T00:00:00Z");
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===v;
}
export type Scope={event_id:string|null;date_from:string|null;date_until:string|null};
export function scope(v:unknown):Scope|null{
  const r=obj(v);
  if(!r||!shape(r,{event_id:nullable(uuid),date_from:nullable(date),date_until:nullable(date)}))return null;
  if(r.event_id!==null)return r.date_from===null&&r.date_until===null?r:null;
  if(!r.date_from||!r.date_until)return null;
  const days=(Date.parse(r.date_until)-Date.parse(r.date_from))/86400000;
  return days>=1&&days<=366?r:null;
}
export type Binding={actor:string;linked:string;org:string;head:string};
export function binding(v:unknown):v is Binding{return shape(v,{actor:uuid,linked:student,org:uuid,head:isRevision});}
const eventSchema={event_id:uuid,title:text,starts_at:instant,ends_at:instant,local_start_date:date,published_at:instant,finalized_at:instant,dispute_deadline:instant,administrative_status:choice("LOCKED","UNLOCKED"),provisional:bool,locked_at:nullable(instant),lock_actor_id:nullable(uuid),lock_authority_token:nullable(lockToken),participant_count:int(2000),checkpoint_count:positiveSlotCount};
const effectiveSchema={status,required_checkpoint_count:slots,satisfied_checkpoint_count:slots,excused_checkpoint_count:slots,reviewer_credited_checkpoint_count:slots,assessed_centavos:money,revision:rev};
const slotSchema={checkpoint_id:uuid,label:text,direction:choice("IN","OUT"),sort_order:int(2147483647),required:bool,rate_centavos:rate,accepted_evidence:bool,original_missed_centavos:rate,disposition,revision:int(4),effective_missed_centavos:rate};
const effective=(v:unknown):v is Shape<typeof effectiveSchema>=>shape(v,effectiveSchema);
const checkpoints=(v:unknown):v is Shape<typeof slotSchema>[]=>Array.isArray(v)&&v.length>=1&&v.length<=64&&v.every(x=>shape(x,slotSchema));
const participantSchema={event_id:uuid,student_id:student,category:choice("regular","officer"),original_status:status,original_required_checkpoint_count:slots,original_accepted_checkpoint_count:slots,original_assessed_centavos:money,effective,reduction_centavos:money,settlement_revision:revision,active_record_revision:nullable(isRevision),recorded_centavos:money,outstanding_centavos:money,excess_centavos:money,settlement_status:settlementStatus,checkpoints};
const target={event_id:uuid,student_id:student,checkpoint_id:uuid};
const disputeSchema={...target,dispute_id:uuid,submitted_at:instant,actor_id:uuid,revision:int(3),status:disputeStatus};
const decisionSchema={...target,dispute_id:uuid,revision:int(3),actor_id:uuid,authority_token:reviewToken,outcome,decided_at:instant};
const correctionSchema={...target,actor_id:uuid,head_revision:isRevision,season_id:uuid,season_revision:isRevision,schedule_revision:isRevision,prior_disposition:choice("missed"),new_disposition:choice("excused","reviewer-credited"),rate_centavos:rate,before_assessed_centavos:money,after_assessed_centavos:money,before_revision:rev,after_revision:rev,corrected_at:instant};
const settlementSchema={event_id:uuid,student_id:student,revision:isRevision,action:choice("record","reverse"),reversed_revision:nullable(isRevision),amount_centavos:positiveMoney,assessment_revision:rev,external_reference:referenceOk,actor_id:uuid,authority_token:ordinaryToken,season_id:uuid,season_revision:isRevision,schedule_revision:isRevision,recorded_at:instant};
const countsSchema={events:int(20),participants:int(2000),checkpoint_rows:int(40000),history_rows:int(20000)};
const totalsSchema={original_assessed_centavos:total,effective_assessed_centavos:total,reduction_centavos:total,recorded_centavos:total,outstanding_centavos:total,excess_centavos:total};
export type AuditEvent=Shape<typeof eventSchema>;
export type Participant=Shape<typeof participantSchema>;
type Slot=Shape<typeof slotSchema>;
type Dispute=Shape<typeof disputeSchema>;
type Decision=Shape<typeof decisionSchema>;
type Correction=Shape<typeof correctionSchema>;
type Settlement=Shape<typeof settlementSchema>;
export type Report={report_id:string;organization_id:string;organization_name:string;actor_id:string;head_revision:string;as_of:string;date_timezone:"Asia/Manila";scope:Scope;counts:Shape<typeof countsSchema>;totals:Shape<typeof totalsSchema>;events:AuditEvent[];participants:Participant[];disputes:Dispute[];decisions:Decision[];corrections:Correction[];settlements:Settlement[]};
const array=<S extends Schema>(v:unknown,s:S,max:number):v is Shape<S>[]=>Array.isArray(v)&&v.length<=max&&v.every(x=>shape(x,s));
const attendanceStatus=(r:number,a:number)=>r===0?"NOT_REQUIRED":a===r?"PRESENT":a===0?"ABSENT":"INCOMPLETE";
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const timeCmp=(a:string,b:string)=>cmp(utc(a)!,utc(b)!);
const participantKey=(p:{event_id:string;student_id:string})=>p.event_id+":"+p.student_id;
const slotKey=(p:{event_id:string;student_id:string;checkpoint_id:string})=>participantKey(p)+":"+p.checkpoint_id;
const slotCompare=(a:{event_id:string;student_id:string;checkpoint_id:string},b:{event_id:string;student_id:string;checkpoint_id:string})=>cmp(participantKey(a),participantKey(b))||cmp(a.checkpoint_id,b.checkpoint_id);
const ordered=<T>(a:T[],compare:(a:T,b:T)=>number)=>a.every((v,i)=>i===0||compare(a[i-1],v)<0);
const sum=<T>(a:T[],get:(x:T)=>number)=>a.reduce((n,x)=>n+get(x),0);
const manilaDate=(s:string)=>new Date(Date.parse(s)+8*3600000).toISOString().slice(0,10);
const asStatus=(a:number,r:number)=>r>a?"EXCESS_REQUIRES_RECONCILIATION":r>0&&r===a?"PAID":a===0?"NO_PAYMENT_REQUIRED":"OUTSTANDING";
function validEvent(e:AuditEvent,s:Scope){
  return timeCmp(e.starts_at,e.ends_at)<0&&manilaDate(e.starts_at)===e.local_start_date&&timeCmp(e.published_at,e.finalized_at)===0&&timeCmp(e.published_at,e.dispute_deadline)<0&&
    (s.event_id!==null?e.event_id===s.event_id:e.local_start_date>=s.date_from!&&e.local_start_date<s.date_until!)&&
    (e.administrative_status==="UNLOCKED"?e.provisional&&e.locked_at===null&&e.lock_actor_id===null&&e.lock_authority_token===null:!e.provisional&&e.locked_at!==null&&e.lock_actor_id!==null&&e.lock_authority_token!==null&&timeCmp(e.locked_at,e.dispute_deadline)>=0);
}
function validParticipant(p:Participant,e:AuditEvent){
  const a=p.checkpoints,f=p.effective;
  if(a.length!==e.checkpoint_count||!ordered(a,(x,y)=>x.sort_order-y.sort_order||cmp(x.checkpoint_id,y.checkpoint_id))||new Set(a.map(x=>x.checkpoint_id)).size!==a.length)return false;
  if(a.some(x=>!x.required&&(x.rate_centavos!==0||x.disposition!=="optional"||x.revision!==0)||x.required&&x.accepted_evidence&&(x.disposition!=="scanned"||x.revision!==0)||x.required&&!x.accepted_evidence&&!["missed","excused","reviewer-credited"].includes(x.disposition)||x.original_missed_centavos!==(x.required&&!x.accepted_evidence?x.rate_centavos:0)||x.effective_missed_centavos!==(x.disposition==="missed"?x.rate_centavos:0)))return false;
  const required=a.filter(x=>x.required).length,accepted=a.filter(x=>x.required&&x.accepted_evidence).length,excused=a.filter(x=>x.disposition==="excused").length,credited=a.filter(x=>x.disposition==="reviewer-credited").length;
  return p.original_required_checkpoint_count===required&&p.original_accepted_checkpoint_count===accepted&&p.original_status===attendanceStatus(required,accepted)&&
    p.original_assessed_centavos===sum(a,x=>x.original_missed_centavos)&&f.required_checkpoint_count===required-excused&&f.satisfied_checkpoint_count===accepted+credited&&
    f.excused_checkpoint_count===excused&&f.reviewer_credited_checkpoint_count===credited&&f.status===attendanceStatus(required-excused,accepted+credited)&&
    f.assessed_centavos===sum(a,x=>x.effective_missed_centavos)&&f.revision===sum(a,x=>x.revision)&&p.reduction_centavos===p.original_assessed_centavos-f.assessed_centavos&&
    p.outstanding_centavos===Math.max(f.assessed_centavos-p.recorded_centavos,0)&&p.excess_centavos===Math.max(p.recorded_centavos-f.assessed_centavos,0)&&p.settlement_status===asStatus(f.assessed_centavos,p.recorded_centavos)&&
    (e.provisional?p.settlement_revision==="0":true);
}
export function parseReport(v:unknown,b:Binding,s:Scope):Report|null{
  const r=obj(v);
  if(!binding(b)||!scope(s)||!r||!exact(r,["report_id","organization_id","organization_name","actor_id","head_revision","as_of","date_timezone","scope","counts","totals","events","participants","disputes","decisions","corrections","settlements"])||
    !uuid(r.report_id)||r.organization_id!==b.org||!text(r.organization_name)||r.actor_id!==b.actor||r.head_revision!==b.head||
    !instant(r.as_of)||!/(?:Z|[+-]00:00)$/.test(r.as_of)||r.date_timezone!=="Asia/Manila")return null;
  const sc=scope(r.scope);
  if(!sc||sc.event_id!==s.event_id||sc.date_from!==s.date_from||sc.date_until!==s.date_until||
    !shape(r.counts,countsSchema)||!shape(r.totals,totalsSchema)||!array(r.events,eventSchema,20)||!array(r.participants,participantSchema,2000)||
    !array(r.disputes,disputeSchema,20000)||!array(r.decisions,decisionSchema,20000)||!array(r.corrections,correctionSchema,20000)||!array(r.settlements,settlementSchema,20000))return null;
  const {events,participants,disputes,decisions,corrections,settlements,counts,totals}=r;
  if(counts.events!==events.length||s.event_id!==null&&events.length!==1||counts.participants!==participants.length||counts.checkpoint_rows!==sum(participants,p=>p.checkpoints.length)||
    counts.history_rows!==disputes.length+decisions.length+corrections.length+settlements.length||!ordered(events,(a,z)=>timeCmp(a.starts_at,z.starts_at)||cmp(a.event_id,z.event_id))||
    !ordered(participants,(a,z)=>cmp(participantKey(a),participantKey(z)))||!ordered(disputes,(a,z)=>slotCompare(a,z))||
    !ordered(decisions,(a,z)=>slotCompare(a,z)||a.revision-z.revision)||!ordered(corrections,(a,z)=>cmp(participantKey(a),participantKey(z))||a.after_revision-z.after_revision||cmp(a.checkpoint_id,z.checkpoint_id))||
    !ordered(settlements,(a,z)=>cmp(participantKey(a),participantKey(z))||(BigInt(a.revision)<BigInt(z.revision)?-1:BigInt(a.revision)>BigInt(z.revision)?1:0)))return null;
  const ev=new Map(events.map(e=>[e.event_id,e])),ps=new Map(participants.map(p=>[participantKey(p),p])),ss=new Map<string,Slot>(),eventCounts=new Map<string,number>(),eventSlots=new Map<string,string>();
  if(ev.size!==events.length||events.some(e=>!validEvent(e,s)))return null;
  for(const p of participants){
    const e=ev.get(p.event_id);if(!e||!validParticipant(p,e))return null;
    eventCounts.set(e.event_id,(eventCounts.get(e.event_id)??0)+1);
    const signature=JSON.stringify(p.checkpoints.map(x=>[x.checkpoint_id,x.label,x.direction,x.sort_order]));
    if(eventSlots.has(e.event_id)&&eventSlots.get(e.event_id)!==signature)return null;
    eventSlots.set(e.event_id,signature);
    for(const x of p.checkpoints)ss.set(slotKey({...p,checkpoint_id:x.checkpoint_id}),x);
  }
  if(events.some(e=>(eventCounts.get(e.event_id)??0)!==e.participant_count))return null;
  const dm=new Map<string,Dispute>(),de=new Map<string,Decision[]>(),cm=new Map<string,Correction>(),pc=new Map<string,Correction[]>(),st=new Map<string,Settlement[]>();
  const push=<T>(map:Map<string,T[]>,key:string,item:T)=>{const a=map.get(key);if(a)a.push(item);else map.set(key,[item]);};
  for(const d of disputes){
    const key=slotKey(d),x=ss.get(key);if(!x||!x.required||x.accepted_evidence||d.revision<1||dm.has(d.dispute_id))return null;
    dm.set(d.dispute_id,d);
  }
  const bySlot=new Map(disputes.map(d=>[slotKey(d),d]));
  for(const d of decisions){
    const orig=dm.get(d.dispute_id);if(!orig||slotKey(orig)!==slotKey(d)||d.revision<2||timeCmp(d.decided_at,orig.submitted_at)<0)return null;
    push(de,d.dispute_id,d);
  }
  for(const d of disputes){
    const a=de.get(d.dispute_id)??[];
    if(a.length!==d.revision-1||a.some((x,i)=>x.revision!==i+2)||d.status!==(a.at(-1)?.outcome??"SUBMITTED")||
      a.length===2&&(a[0].outcome!=="REJECTED"||a[0].authority_token==="admin"||a[1].authority_token!=="admin"||timeCmp(a[0].decided_at,a[1].decided_at)>0))return null;
  }
  for(const c of corrections){
    const key=slotKey(c),x=ss.get(key),e=ev.get(c.event_id),d=bySlot.get(key);
    if(!x||!e||e.provisional||!x.required||x.accepted_evidence||cm.has(key)||c.rate_centavos!==x.rate_centavos||c.after_assessed_centavos!==c.before_assessed_centavos-c.rate_centavos||
      c.after_revision!==c.before_revision+1||d&&(d.status==="APPROVED_EXCUSE"||d.status==="APPROVED_ATTENDANCE_CORRECTION"))return null;
    cm.set(key,c);push(pc,participantKey(c),c);
  }
  for(const [key,x] of ss){
    const d=bySlot.get(key),c=cm.get(key);
    const expected=!x.required?"optional":x.accepted_evidence?"scanned":d?.status==="APPROVED_EXCUSE"?"excused":d?.status==="APPROVED_ATTENDANCE_CORRECTION"?"reviewer-credited":c?.new_disposition??"missed";
    if(x.disposition!==expected||x.revision!==(d?.revision??0)+(c?1:0))return null;
  }
  for(const h of settlements){
    const key=participantKey(h),p=ps.get(key),e=ev.get(h.event_id);
    if(!p||!e||e.provisional||h.assessment_revision>p.effective.revision)return null;
    push(st,key,h);
  }
  for(const [key,p] of ps){
    const cs=pc.get(key)??[],hs=st.get(key)??[],last=hs.at(-1);
    const baseRevision=p.effective.revision-cs.length,baseAmount=p.effective.assessed_centavos+sum(cs,c=>c.rate_centavos);
    let amount=baseAmount;
    for(let i=0;i<cs.length;i++){
      const c=cs[i];if(c.before_revision!==baseRevision+i||c.before_assessed_centavos!==amount)return null;
      amount=c.after_assessed_centavos;
    }
    for(let i=0;i<hs.length;i++){
      const h=hs[i],previous=hs[i-1];
      if(h.revision!==String(i+1)||h.action!==(i%2===0?"record":"reverse")||previous&&(h.assessment_revision<previous.assessment_revision))return null;
      if(h.action==="record"){
        const assessed=baseAmount-sum(cs.filter(c=>c.after_revision<=h.assessment_revision),c=>c.rate_centavos);
        if(h.reversed_revision!==null||h.assessment_revision<baseRevision||h.amount_centavos!==assessed)return null;
      }else if(!previous||h.reversed_revision!==previous.revision||h.amount_centavos!==previous.amount_centavos||h.external_reference!==null||!headToken(h.authority_token)||h.assessment_revision<baseRevision)return null;
    }
    if(p.settlement_revision!==(last?.revision??"0")||p.active_record_revision!==(last?.action==="record"?last.revision:null)||p.recorded_centavos!==(last?.action==="record"?last.amount_centavos:0))return null;
  }
  const checks={original_assessed_centavos:sum(participants,p=>p.original_assessed_centavos),effective_assessed_centavos:sum(participants,p=>p.effective.assessed_centavos),reduction_centavos:sum(participants,p=>p.reduction_centavos),recorded_centavos:sum(participants,p=>p.recorded_centavos),outstanding_centavos:sum(participants,p=>p.outstanding_centavos),excess_centavos:sum(participants,p=>p.excess_centavos)};
  if(Object.entries(checks).some(([k,n])=>totals[k as keyof typeof totals]!==String(n)))return null;
  return r as Report;
}
