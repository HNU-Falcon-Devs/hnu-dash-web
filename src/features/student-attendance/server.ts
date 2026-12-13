import { getVerifiedSession,sameVerifiedSession,type VerifiedSession } from "@/lib/auth";
import { parseIdentity } from "@/lib/account-identity";
import { isUuid } from "@/app/organizations/[id]/validation";
import { correctionHistory,type Correction } from "@/features/clearance-settlement/contract";
import { parseList,parseDetail,parseLock,parseSettlement,PAGE_SIZE,SETTLEMENT_PAGE_SIZE,type Attendance,type Detail,type Lock,type Settlement } from "./contract";

type Session=Extract<VerifiedSession,{status:"authenticated"}>;
export type StudentContext={session:Session;student:string};
type Access={status:"signed-out"|"denied"|"unconfigured"|"error"}|{status:"unlinked"|"unavailable";email:string}|{status:"linked";email:string;context:StudentContext};

async function identity(session:Session) {
  try {
    const result=await session.client.rpc("my_account_identity");
    return result.error?null:parseIdentity(result.data,session.actor,session.email);
  } catch {return null;}
}
export async function studentAccess():Promise<Access> {
  const session=await getVerifiedSession();
  if(session.status!=="authenticated")return session;
  const projection=await identity(session);
  if(!await sameVerifiedSession(session))return {status:"error"};
  if(!projection)return {status:"unavailable",email:session.email};
  if(!projection.student)return {status:"unlinked",email:session.email};
  return {status:"linked",email:session.email,context:{session,student:projection.student.student_id}};
}
export async function sameStudent(context:StudentContext):Promise<boolean> {
  const projection=await identity(context.session);
  return projection?.student?.student_id===context.student&&await sameVerifiedSession(context.session);
}
export type Read<T>={status:"available";value:T}|{status:"unavailable"|"denied"|"stale"|"scope-changed"};
const failed=(code:unknown):Read<never>=>({status:code==="42501"?"denied":code==="55000"||code==="55P03"?"stale":"unavailable"});
export async function readAttendance(context:StudentContext,offset:number):Promise<Read<Attendance[]>> {
  try {
    if(!Number.isSafeInteger(offset)||offset<0||offset>2147483647||offset%PAGE_SIZE!==0)return {status:"unavailable"};
    const result=await context.session.client.rpc("list_my_effective_attendance_v1",{p_limit:PAGE_SIZE+1,p_offset:offset});
    if(!await sameStudent(context))return {status:"scope-changed"};
    if(result.error)return failed(result.error.code);
    const parsed=parseList(result.data);
    return parsed?{status:"available",value:parsed}:{status:"unavailable"};
  }catch{return {status:"unavailable"};}
}
export async function readDetail(context:StudentContext,event:string):Promise<Read<Detail>> {
  if(!isUuid(event))return {status:"denied"};
  try {
    const result=await context.session.client.rpc("get_my_effective_attendance_v1",{p_event_id:event});
    if(!await sameStudent(context))return {status:"scope-changed"};
    if(result.error)return failed(result.error.code);
    const parsed=parseDetail(result.data,event);
    return parsed?{status:"available",value:parsed}:{status:"unavailable"};
  }catch{return {status:"unavailable"};}
}
export async function readLock(context:StudentContext,detail:Detail):Promise<Read<Lock>> {
  try {
    const result=await context.session.client.rpc("get_event_administrative_lock_v1",{p_event_id:detail.original.event_id});
    if(!await sameStudent(context))return {status:"scope-changed"};
    if(result.error)return failed(result.error.code);
    const parsed=parseLock(result.data,detail.original);
    return parsed?{status:"available",value:parsed}:{status:"unavailable"};
  }catch{return {status:"unavailable"};}
}
export async function readSettlement(context:StudentContext,detail:Detail,lock:Lock,before:string|null):Promise<Read<Settlement>> {
  if(lock.status!=="LOCKED"||lock.event_id!==detail.original.event_id)return {status:"unavailable"};
  try {
    const result=await context.session.client.rpc("get_attendance_settlement_v1",{p_event_id:detail.original.event_id,p_student_id:null,p_limit:SETTLEMENT_PAGE_SIZE+1,p_before_revision:before});
    if(!await sameStudent(context))return {status:"scope-changed"};
    if(result.error)return failed(result.error.code);
    const parsed=parseSettlement(result.data,detail,context.student,before);
    return parsed?{status:"available",value:parsed}:{status:"unavailable"};
  }catch{return {status:"unavailable"};}
}

export async function readOwnCorrections(context:StudentContext,detail:Detail,lock:Lock):Promise<Read<Correction[]>> {
  if(lock.status!=="LOCKED"||lock.event_id!==detail.original.event_id)return {status:"unavailable"};
  try {
    const result=await context.session.client.rpc("get_clearance_corrections_v1",{p_event_id:detail.original.event_id,p_student_id:context.student});
    if(!await sameStudent(context))return {status:"scope-changed"};
    if(result.error)return failed(result.error.code);
    const parsed=correctionHistory(result.data,detail.original.organization_id,detail.original.event_id,context.student,detail.effective.revision);
    return parsed?{status:"available",value:parsed}:{status:"unavailable"};
  }catch{return {status:"unavailable"};}
}
