import { getVerifiedSession,sameVerifiedSession,type VerifiedSession } from "@/lib/auth";
import { parseIdentity } from "@/lib/account-identity";
import { managedEntry } from "@/features/offline-v2/entry-server";
import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { uuid,obj } from "@/features/offline-v2/contract";
import { reviewEvent,reviewEvents,reviewList,reviewDetail,grant,escalation,administrativeLock,PAGE } from "./contract";
import type { Intent } from "./intent";
type Session=Extract<VerifiedSession,{status:"authenticated"}>;
export type Context={session:Session;identity:NonNullable<ReturnType<typeof parseIdentity>>};
async function identity(s:Session){
  const r=await s.client.rpc("my_account_identity");
  return r.error?null:parseIdentity(r.data,s.actor,s.email);
}
export async function reviewAccess():Promise<Context|null>{
  try{
    const session=await getVerifiedSession();if(session.status!=="authenticated")return null;
    const value=await identity(session);
    return value&&await sameVerifiedSession(session)?{session,identity:value}:null;
  }catch{return null;}
}
export async function sameActor(c:Context,linked=false){
  try{
    const value=await identity(c.session);
    return !!value&&(!linked||!!c.identity.student&&value.student?.student_id===c.identity.student.student_id)&&await sameVerifiedSession(c.session);
  }catch{return false;}
}
/** A linked Staff membership alone says nothing about delegated review access. */
export async function hasReviewTab(session: Session, org: string, role: "leader" | "staff", linked: boolean) {
  if (!linked) return false;
  if (role === "leader") return true;
  try {
    const result = await session.client.rpc("list_review_events_v1", {
      p_organization_id: org, p_limit: 1, p_offset: 0,
    });
    return !result.error && reviewEvents(result.data, org)?.token.startsWith("delegate:") === true;
  } catch {
    return false;
  }
}

export async function readEvents(c:Context,org:string,offset:number){
  try{
    if(!uuid(org)||!c.identity.student||!Number.isSafeInteger(offset)||offset<0||offset>2147483647||offset%PAGE!==0)return null;
    const r=await c.session.client.rpc("list_review_events_v1",{p_organization_id:org,p_limit:PAGE+1,p_offset:offset});
    return !r.error&&await sameActor(c,true)?reviewEvents(r.data,org):null;
  }catch{return null;}
}
export async function ordinaryEvent(c:Context,org:string,event:string){
  try{
    if(!uuid(org)||!uuid(event)||!c.identity.student)return null;
    const r=await c.session.client.rpc("get_review_event_v1",{p_organization_id:org,p_event_id:event});
    return !r.error&&await sameActor(c,true)?reviewEvent(r.data,org,event):null;
  }catch{return null;}
}
export async function managerEvent(c:Context,org:string,event:string){
  try{
    if(!uuid(org)||!uuid(event))return null;
    const m=await managedEntry(org,event,c.session.actor,2,c.session);
    return m?.detail.state==="FINALIZED"&&await sameActor(c)?m.detail:null;
  }catch{return null;}
}
export async function readMember(c:Context,org:string,user:string):Promise<{role:"leader"|"staff";active:boolean;revision:string}|null>{
  try{
    if(!uuid(org)||!uuid(user))return null;
    const r=await c.session.client.from("organization_memberships").select("organization_id,user_id,role,active,revision::text").eq("organization_id",org).eq("user_id",user).maybeSingle();
    const v=obj(r.data);
    if(r.error||!v||v.organization_id!==org||v.user_id!==user||!isRevision(v.revision)||
      (v.role!=="leader"&&v.role!=="staff")||typeof v.active!=="boolean"||!await sameActor(c))return null;
    return {role:v.role,active:v.active,revision:v.revision};
  }catch{return null;}
}
export async function readGrant(c:Context,org:string,user:string){
  try{
    if(!uuid(org)||!uuid(user)||user===c.session.actor)return null;
    const r=await c.session.client.rpc("get_dispute_review_grant_v2",{p_organization_id:org,p_user_id:user});
    return !r.error&&await sameActor(c)?grant(r.data,org,user):null;
  }catch{return null;}
}
export async function lockAuthority(c:Context,org:string,event:string){
  const m=await managerEvent(c,org,event);
  if(!m)return null;
  if(m.role==="admin"||m.role==="head_admin")return c.identity.platform_admin?"admin":null;
  const head=await readMember(c,org,c.session.actor);
  return head?.role==="leader"&&head.active?"head:"+head.revision:null;
}
export async function reviewBinding(c:Context,org:string,event:string){
  const ordinary=await ordinaryEvent(c,org,event);
  if(ordinary)return {title:ordinary.title,ordinary,token:ordinary.authority_token};
  if(!c.identity.student||!c.identity.platform_admin)return null;
  const m=await managerEvent(c,org,event);
  return m&&(m.role==="admin"||m.role==="head_admin")?{title:m.title,ordinary:null,token:"admin"}:null;
}
export async function readCases(c:Context,org:string,event:string,offset:number){
  try{
    const binding=await reviewBinding(c,org,event),sid=c.identity.student?.student_id;
    if(!binding||!sid||!Number.isSafeInteger(offset)||offset<0||offset>2147483647||offset%PAGE!==0)return null;
    const r=await c.session.client.rpc("list_event_disputes_v1",{p_event_id:event,p_limit:PAGE+1,p_offset:offset});
    const parsed=r.error?null:reviewList(r.data,org,event,sid);
    return parsed&&parsed.token===binding.token&&await sameActor(c,true)?{...parsed,binding}:null;
  }catch{return null;}
}
export async function readCase(c:Context,org:string,event:string,dispute:string){
  try{
    if(!uuid(dispute))return null;
    const binding=await reviewBinding(c,org,event),sid=c.identity.student?.student_id;
    if(!binding||!sid)return null;
    const r=await c.session.client.rpc("get_event_dispute_v1",{p_event_id:event,p_dispute_id:dispute});
    const parsed=r.error?null:reviewDetail(r.data,org,event,dispute,sid);
    return parsed&&parsed.token===binding.token&&await sameActor(c,true)?{...parsed,binding}:null;
  }catch{return null;}
}
export async function readEscalation(c:Context,org:string,event:string,dispute:string){
  try{
    if(!uuid(org)||!uuid(event)||!uuid(dispute)||!c.identity.student)return null;
    const r=await c.session.client.rpc("get_event_dispute_escalation_v1",{p_organization_id:org,p_event_id:event,p_dispute_id:dispute});
    return !r.error&&await sameActor(c,true)?escalation(r.data,org,event,dispute):null;
  }catch{return null;}
}
export async function readAdministrativeLock(c:Context,event:string,deadline?:string){
  try{
    if(!uuid(event))return null;
    const r=await c.session.client.rpc("get_event_administrative_lock_v1",{p_event_id:event});
    return !r.error&&await sameActor(c)?administrativeLock(r.data,event,deadline):null;
  }catch{return null;}
}
// Existing event scope and live authority remain required for replay. Current
// dispute visibility, escalation eligibility, stage and lock are NOT replay gates.
export async function permit(c:Context,i:Intent,retry:boolean):Promise<boolean>{
  if(c.session.actor!==i.actor)return false;
  if(i.kind==="grant"){
    const g=await readGrant(c,i.org,i.user);
    if(!g||g.head_revision!==i.head||g.membership_revision!==i.member)return false;
    if(retry)return true;
    if(g.revision!==i.revision)return false;
    if(!i.active)return g.recorded_active===true;
    const member=await readMember(c,i.org,i.user);
    return !!member&&member.active&&member.role==="staff"&&member.revision===i.member&&
      !(g.recorded_active===true&&g.recorded_membership_revision===i.member);
  }
  if(i.kind==="lock"){
    if(await lockAuthority(c,i.org,i.event)!==i.token)return false;
    return retry||(await readAdministrativeLock(c,i.event))?.status==="UNLOCKED";
  }
  if(c.identity.student?.student_id!==i.student)return false;
  if(retry){
    if(i.token==="admin"){
      const m=await managerEvent(c,i.org,i.event);
      return !!m&&c.identity.platform_admin&&(m.role==="admin"||m.role==="head_admin");
    }
    return (await ordinaryEvent(c,i.org,i.event))?.authority_token===i.token;
  }
  const d=await readCase(c,i.org,i.event,i.dispute);
  if(!d||d.item.dispute.revision!==i.revision||
    (await readAdministrativeLock(c,i.event,d.item.attendance.original.dispute_deadline))?.status!=="UNLOCKED")return false;
  if(i.escalation){
    const fence=await readEscalation(c,i.org,i.event,i.dispute);
    return fence?.eligible===true&&fence.revision===i.revision&&fence.escalation_authority_token===i.token;
  }
  return d.item.dispute.status==="SUBMITTED"&&d.token===i.token;
}
