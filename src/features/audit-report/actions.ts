"use server";
import { reviewAccess,readMember,sameActor,managerEvent,type Context } from "@/features/attendance-review/server";
import { obligationList } from "@/features/offline-v2/entry-server";
import { isIdentityTransportSafe } from "@/lib/supabase/env";
import { uuid,student } from "@/features/offline-v2/contract";
import { binding,scope,parseReport,type Binding,type Report } from "./contract";

type Actor={actor:string;linked:string};
async function context(a:Actor,org:string){
  if(!a||!uuid(a.actor)||!student(a.linked)||!uuid(org))return null;
  const c=await reviewAccess();
  return c&&c.session.actor===a.actor&&c.identity.student?.student_id===a.linked&&c.identity.organization_roles.some(r=>r.organization_id===org&&r.role==="leader")?c:null;
}
async function tenure(c:Context,org:string,expected?:string){
  const m=await readMember(c,org,c.session.actor);
  return m?.active&&m.role==="leader"&&(expected===undefined||m.revision===expected)&&await sameActor(c,true)?m.revision:null;
}
export async function selectHead(a:Actor,org:string):Promise<Binding|null>{
  try{
    const c=await context(a,org);if(!c)return null;
    const head=await tenure(c,org);
    return head?{actor:a.actor,linked:a.linked,org,head}:null;
  }catch{return null;}
}
export async function checkReportScope(b:Binding):Promise<boolean>{
  try{
    if(!binding(b))return false;
    const c=await context(b,b.org);
    return !!c&&!!await tenure(c,b.org,b.head);
  }catch{return false;}
}
export async function reportEvents(b:Binding,offset:number){
  try{
    if(!binding(b)||!Number.isSafeInteger(offset)||offset<0||offset>2147483647||offset%100!==0)return null;
    const c=await context(b,b.org);
    if(!c||!await tenure(c,b.org,b.head))return null;
    const p=await obligationList(b.org,offset,c.session);
    if(!p||!await tenure(c,b.org,b.head))return null;
    return {items:p.items.filter(e=>e.state==="FINALIZED"&&e.roster_frozen_at!==null).map(e=>({id:e.event_id,title:e.title,starts:e.starts_at})),more:offset+100<p.total};
  }catch{return null;}
}
export type Outcome={status:"available";report:Report}|{status:"denied"|"invalid"|"stale"|"oversize"|"busy"|"unknown";message:string};
const fail=(status:Exclude<Outcome["status"],"available">,message:string):Outcome=>({status,message});
const unknown=()=>fail("unknown","Report outcome unavailable. A generation may have been audited; a new explicit generation creates a new snapshot and attribution, not a replay.");
export async function generateReport(b:Binding,raw:unknown):Promise<Outcome>{
  try{
    const s=scope(raw);
    if(!binding(b)||!s)return fail("invalid","Select exactly one event or a valid 1–366 day range.");
    const c=await context(b,b.org);
    if(!c||!isIdentityTransportSafe())return fail("denied","Report scope unavailable.");
    if(!await tenure(c,b.org,b.head))return fail("stale","Current Head authority unavailable or changed. Reselect the organization.");
    if(s.event_id!==null&&!await managerEvent(c,b.org,s.event_id))return fail("denied","Selected published event unavailable.");
    if(!await tenure(c,b.org,b.head))return fail("stale","Current Head authority changed. Reselect the organization.");
    // Exactly one attributed generation. No retry, fallback or client-side stitching.
    const result=await c.session.client.rpc("generate_organization_audit_report_v1",{p_organization_id:b.org,p_expected_head_revision:b.head,p_event_id:s.event_id,p_date_from:s.date_from,p_date_until:s.date_until});
    if(!await tenure(c,b.org,b.head))return unknown();
    if(result.error){
      switch(result.error.code){
        case "42501":return fail("denied","Report unavailable for this scope.");
        case "22023":return fail("invalid","Invalid report scope.");
        case "55000":return fail("stale","Report authority changed or source incomplete. Reselect scope; no partial report is available.");
        case "54000":return fail("oversize","Report exceeds the allowed size. Narrow the date range or select one event. If that event is too large, seek an approved capacity decision.");
        case "55P03":return fail("busy","Report source busy. No report returned; explicitly confirm any new generation.");
        default:return unknown();
      }
    }
    const report=parseReport(result.data,b,s);
    return report?{status:"available",report}:unknown();
  }catch{return unknown();}
}
