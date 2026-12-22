import { bool, count, instant, obj, oneOf, sameTime, student, text, utc, uuid, type PlannedWindow } from "./contract";
import { ENTRY_PAGE_SIZE, parseEventBase, parseManagedBase, type EventBase, type ManagedBase, type ManagedEvent, type CreationIntent, type RosterRow } from "./entry-contract";
import { manilaLocalToOffset } from "@/app/organizations/[id]/events/validation";

export type Pair = { program_code: string; year_level: number };
type Mode = "disabled" | "selected" | "all_eligible";
export type Audience = { regular: { mode: Exclude<Mode,"all_eligible">; pairs: Pair[] }; officer: { mode: Mode; pairs: Pair[] } };
export type Rules = { regular_required: boolean; regular_rate_centavos: number; officer_required: boolean; officer_rate_centavos: number };
export type ObligationPoint = PlannedWindow & Rules;
export type ObligationItem = EventBase & { obligation_version: 2; audience: Audience };
export type ObligationEvent = ManagedBase & ObligationItem & { checkpoints: ObligationPoint[] };
export type EntryEvent = ManagedEvent | ObligationEvent;
export type ObligationIntent = { obligationVersion: 2; actorId: string; organizationId: string; requestId: string; title: string; startsAt: string; endsAt: string; audience: Audience };
export type EntryIntent = CreationIntent | ObligationIntent;
export type Participant = Omit<RosterRow,"frozen_at"|"category"> & { category: "regular"|"officer" };
export type Preview = { preview_token: string; total: number; items: Participant[]; checkpoints: ObligationPoint[]; regular_count: number; officer_count: number; unresolved_officer_count: number; can_freeze: boolean };
export type Diagnostic = { user_id: string; reason: "unverified"|"ambiguous_auth"|"no_active_roster_match"|"unlinked_or_conflicting_profile" };
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const program=(v:unknown):v is string=>typeof v==="string"&&/^[A-Z0-9-]{2,32}$/.test(v);
const year=(v:unknown):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=6;
const pairKey=(v:Pair)=>v.program_code+":"+v.year_level;
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function routeObligation(v:unknown):1|2|null { return v===undefined||v==="1"?1:v==="2"?2:null; }
export function isObligationEvent(e:EntryEvent):e is ObligationEvent { return e.obligation_version===2; }
export function isObligationIntent(i:EntryIntent):i is ObligationIntent { return "obligationVersion" in i && i.obligationVersion===2; }
export const MAX_POPULATION_PAIRS = 384;
export const MAX_POPULATION_PROGRAMS = 64;

export function pairs(v:unknown,canonical=true):Pair[]|null {
  if(!Array.isArray(v)||v.length>MAX_POPULATION_PAIRS) return null;
  const out:Pair[]=[];
  for(const x of v) {
    const r=obj(x);
    if(!r||!exact(r,["program_code","year_level"])||!program(r.program_code)||!year(r.year_level)) return null;
    out.push({program_code:r.program_code,year_level:r.year_level});
  }
  if(new Set(out.map(pairKey)).size!==out.length||new Set(out.map(x=>x.program_code)).size>MAX_POPULATION_PROGRAMS) return null;
  const sorted=out.slice().sort((a,b)=>a.program_code<b.program_code?-1:a.program_code>b.program_code?1:a.year_level-b.year_level);
  return canonical&&!equal(out,sorted)?null:sorted;
}
export function audience(v:unknown,population?:Pair[]):Audience|null {
  const r=obj(v),reg=obj(r?.regular),off=obj(r?.officer);
  if(!r||!exact(r,["regular","officer"])||!reg||!off||![reg,off].every(x=>exact(x,["mode","pairs"]))||
    !oneOf(reg.mode,["disabled","selected"])||!oneOf(off.mode,["disabled","selected","all_eligible"])) return null;
  const rp=pairs(reg.pairs),op=pairs(off.pairs);
  if(!rp||!op||(reg.mode==="selected")!==(rp.length>0)||(off.mode==="selected")!==(op.length>0)||
    reg.mode==="disabled"&&off.mode==="disabled"||
    population!==undefined&&(!population.length||[...rp,...op].some(x=>!population.some(y=>pairKey(y)===pairKey(x))))) return null;
  return {regular:{mode:reg.mode as Audience["regular"]["mode"],pairs:rp},officer:{mode:off.mode as Mode,pairs:op}};
}
export function parsePopulation(v:unknown,org:string):Pair[]|null {
  const r=obj(v);
  return r&&exact(r,["obligation_version","organization_id","pairs"])&&r.obligation_version===2&&r.organization_id===org?pairs(r.pairs):null;
}
export function populationText(v:unknown):Pair[]|null {
  if(typeof v!=="string"||v.length>16000) return null;
  const out:Pair[]=[];
  for(const line of v.split(/\r?\n/)) {
    if(!line.trim()) continue;
    const m=/^([A-Z0-9-]{2,32}),([1-6])$/.exec(line.trim());
    if(!m) return null;
    out.push({program_code:m[1],year_level:Number(m[2])});
  }
  return pairs(out,false);
}
export const formatPairs=(v:Pair[])=>v.map(x=>x.program_code+","+x.year_level).join("\n");
export function audienceForm(form:FormData,population?:Pair[]):Audience|null {
  const read=(key:string)=>{
    const mode=form.get(key+"_mode"),raw=form.getAll(key+"_pairs");
    const selected=raw.map(x=>typeof x==="string"?populationText(x):null);
    if(selected.some(x=>!x||x.length!==1)) return null;
    return {mode,pairs:pairs(selected.flat(),false)};
  };
  return audience({regular:read("regular"),officer:read("officer")},population);
}
export function draftObligation(form:FormData,population?:Pair[]) {
  const titleRaw=form.get("title"),title=typeof titleRaw==="string"?titleRaw.trim():"";
  const startsAt=manilaLocalToOffset(form.get("starts_at")),endsAt=manilaLocalToOffset(form.get("ends_at"));
  const a=audienceForm(form,population);
  return title.length>=2&&title.length<=160&&startsAt&&endsAt&&utc(startsAt)!<utc(endsAt)!&&a?
    {title,startsAt,endsAt,audience:a}:null;
}
export function parseObligationIntent(v:unknown,actor:string,org:string):ObligationIntent|null {
  const r=obj(v),a=audience(r?.audience);
  if(!r||!exact(r,["obligationVersion","actorId","organizationId","requestId","title","startsAt","endsAt","audience"])||
    r.obligationVersion!==2||!uuid(actor)||!uuid(org)||r.actorId!==actor||r.organizationId!==org||!uuid(r.requestId)||
    typeof r.title!=="string"||r.title.trim()!==r.title||r.title.length<2||r.title.length>160||
    !instant(r.startsAt)||!instant(r.endsAt)||utc(r.startsAt)!>=utc(r.endsAt)!||!a) return null;
  return {obligationVersion:2,actorId:actor,organizationId:org,requestId:r.requestId,title:r.title,startsAt:r.startsAt,endsAt:r.endsAt,audience:a};
}
export function obligationReceipt(v:unknown,i:ObligationIntent) {
  const r=obj(v);
  return r&&r.policy_version===2&&r.obligation_version===2&&r.organization_id===i.organizationId&&r.request_id===i.requestId&&
    r.created_by===i.actorId&&r.state==="DRAFT"&&uuid(r.event_id)&&instant(r.created_at)&&bool(r.replayed)?
    {eventId:r.event_id,createdAt:r.created_at,replayed:r.replayed}:null;
}
export function rules(v:unknown):Rules|null {
  const r=obj(v);
  if(!r||typeof r.regular_required!=="boolean"||typeof r.officer_required!=="boolean"||
    !count(r.regular_rate_centavos)||r.regular_rate_centavos>1000000||!count(r.officer_rate_centavos)||r.officer_rate_centavos>1000000||
    (!r.regular_required&&r.regular_rate_centavos!==0)||(!r.officer_required&&r.officer_rate_centavos!==0)) return null;
  return {regular_required:r.regular_required,regular_rate_centavos:r.regular_rate_centavos,officer_required:r.officer_required,officer_rate_centavos:r.officer_rate_centavos};
}
export function ruleForm(f:FormData):Rules|null {
  const read=(k:string)=>{const v=f.get(k);return typeof v==="string"&&/^(0|[1-9][0-9]{0,6})$/.test(v)?Number(v):null;};
  const reg=f.get("regular_required"),off=f.get("officer_required");
  if(!oneOf(reg,["true","false"])||!oneOf(off,["true","false"])) return null;
  return rules({regular_required:reg==="true",officer_required:off==="true",regular_rate_centavos:read("regular_rate_centavos"),officer_rate_centavos:read("officer_rate_centavos")});
}
export function parseObligationItem(v:unknown,org:string):ObligationItem|null {
  const r=obj(v),base=parseEventBase(v,org),a=audience(r?.audience);
  return r&&base&&r.obligation_version===2&&!Object.hasOwn(r,"target_year_levels")&&a?{...base,obligation_version:2,audience:a}:null;
}
export function parseObligationEvent(v:unknown,org:string,event:string,actor:string):ObligationEvent|null {
  const item=parseObligationItem(v,org),base=parseManagedBase(v,org,event,actor);
  if(!item||!base||base.checkpoints.length>64||(base.roster_count!==null&&base.roster_count>10000)) return null;
  const points:ObligationPoint[]=[];
  for(const p of base.checkpoints) {
    const rule=rules(p);if(!rule) return null;points.push({...p,...rule});
  }
  return {...base,...item,checkpoints:points};
}
export function parseObligationList(v:unknown,org:string,offset:number) {
  const r=obj(v);
  if(!r||r.policy_version!==2||r.obligation_version!==2||r.organization_id!==org||!bool(r.creation_enabled)||
    !count(r.total)||!Array.isArray(r.items)||r.items.length!==Math.max(0,Math.min(ENTRY_PAGE_SIZE,r.total-offset))) return null;
  const items:ObligationItem[]=[];
  for(const x of r.items) {
    const item=parseObligationItem(x,org),prev=items.at(-1);
    if(!item||items.some(e=>e.event_id===item.event_id)||prev&&(utc(prev.starts_at)!<utc(item.starts_at)!||sameTime(prev.starts_at,item.starts_at)&&prev.event_id>=item.event_id)) return null;
    items.push(item);
  }
  return {items,total:r.total,creation_enabled:r.creation_enabled};
}
// Canonical reviewed configuration, not a credential or Backend snapshot token.
// Explicit fields avoid unrelated lifecycle data and JSON property-order differences.
export function reviewedObligationSetup(e:ObligationEvent):string {
  return JSON.stringify({
    policy_version:e.policy_version,obligation_version:e.obligation_version,
    actor_id:e.actor_id,organization_id:e.organization_id,event_id:e.event_id,role:e.role,
    title:e.title,starts_at:utc(e.starts_at),ends_at:utc(e.ends_at),audience:audience(e.audience),
    checkpoints:e.checkpoints.map(p=>({checkpoint_id:p.checkpoint_id,label:p.label,direction:p.direction,
      sort_order:p.sort_order,opens_at:utc(p.opens_at),closes_at:utc(p.closes_at),...rules(p)})),
  });
}
export const previewToken=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
function pageRows(v:unknown,total:number,offset:number,frozen?:string):Participant[]|null {
  if(!Array.isArray(v)||v.length!==Math.max(0,Math.min(ENTRY_PAGE_SIZE,total-offset))) return null;
  const out:Participant[]=[];
  for(const x of v) {
    const r=obj(x);
    if(!r||!exact(r,["student_id","student_name","program_code","year_level","category",...(frozen?["frozen_at"]:[])])||
      !student(r.student_id)||!text(r.student_name)||!program(r.program_code)||!year(r.year_level)||
      !oneOf(r.category,["regular","officer"])||(frozen&&!sameTime(r.frozen_at,frozen))||
      out.length>0&&out.at(-1)!.student_id>=r.student_id) return null;
    out.push(r as Participant);
  }
  return out;
}
export function parseObligationRoster(v:unknown,e:ObligationEvent,offset:number) {
  const r=obj(v);
  if(!r||r.policy_version!==2||r.obligation_version!==2||r.event_id!==e.event_id||!e.roster_frozen_at||
    !count(r.total)||r.total!==e.roster_count||r.total>10000) return null;
  const items=pageRows(r.items,r.total,offset,e.roster_frozen_at);
  return items?{items:items as unknown as RosterRow[],total:r.total}:null;
}
export function parsePreview(v:unknown,e:ObligationEvent,offset:number,expected:string|null):Preview|null {
  const r=obj(v);
  if(!r||r.policy_version!==2||r.obligation_version!==2||r.event_id!==e.event_id||!previewToken(r.preview_token)||
    expected!==null&&r.preview_token!==expected||!count(r.total)||r.total>10000||!count(r.regular_count)||
    !count(r.officer_count)||r.regular_count+r.officer_count!==r.total||!count(r.unresolved_officer_count)||r.unresolved_officer_count>10000||
    typeof r.can_freeze!=="boolean"||!Array.isArray(r.checkpoints)||r.checkpoints.length!==e.checkpoints.length||
    r.can_freeze&&(r.total===0||r.unresolved_officer_count!==0||r.checkpoints.length===0||!e.capabilities.can_freeze)) return null;
  const points:ObligationPoint[]=[];
  for(const [i,x] of r.checkpoints.entries()) {
    const p=obj(x),q=e.checkpoints[i],rule=rules(x);
    if(!p||!rule||p.checkpoint_id!==q.checkpoint_id||p.label!==q.label||p.direction!==q.direction||
      p.sort_order!==q.sort_order||!sameTime(p.opens_at,q.opens_at)||!sameTime(p.closes_at,q.closes_at)||!equal(rule,rules(q))) return null;
    points.push({...q,...rule});
  }
  const items=pageRows(r.items,r.total,offset);
  if(!items||items.filter(x=>x.category==="regular").length>r.regular_count||items.filter(x=>x.category==="officer").length>r.officer_count) return null;
  return {preview_token:r.preview_token,total:r.total,items,checkpoints:points,regular_count:r.regular_count,officer_count:r.officer_count,
    unresolved_officer_count:r.unresolved_officer_count,can_freeze:r.can_freeze};
}
export function parseDiagnostics(v:unknown,event:string,token:string,total:number,offset:number):Diagnostic[]|null {
  const r=obj(v);
  if(!r||r.policy_version!==2||r.obligation_version!==2||r.event_id!==event||r.preview_token!==token||
    r.total!==total||!Array.isArray(r.items)||r.items.length!==Math.max(0,Math.min(ENTRY_PAGE_SIZE,total-offset))) return null;
  const rows:Diagnostic[]=[];
  for(const x of r.items) {
    const p=obj(x);
    if(!p||!exact(p,["user_id","reason"])||!uuid(p.user_id)||!oneOf(p.reason,["unverified","ambiguous_auth","no_active_roster_match","unlinked_or_conflicting_profile"])||
      rows.length>0&&rows.at(-1)!.user_id>=p.user_id) return null;
    rows.push(p as Diagnostic);
  }
  return rows;
}
