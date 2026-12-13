import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { studentAccess,readDetail,readLock,readSettlement,sameStudent,type Read } from "@/features/student-attendance/server";
import { settlementCursor,type Settlement } from "@/features/student-attendance/contract";
import { AccessNotice,AttendanceDetail } from "@/features/student-attendance/views";
import { correctionHistory,type Correction } from "@/features/clearance-settlement/contract";
import { Corrections } from "@/features/clearance-settlement/history";

export const dynamic="force-dynamic";
export default async function MyAttendanceDetail({params,searchParams}:{params:Promise<{eventId:string}>;searchParams:Promise<{before?:string|string[]}>}){
  const access=await studentAccess();
  if(access.status==="signed-out")redirect("/login");
  if(access.status==="denied")redirect("/login?error=access_denied");
  if(!("email" in access))return <main role="alert" className="p-8">Attendance unavailable. Verify your account and retry.</main>;
  const {eventId}=await params;
  const before=settlementCursor((await searchParams).before);
  const unavailable=<p role="alert">Published attendance unavailable for this account. <Link className="underline" href="/attendance">Back to my attendance</Link></p>;
  let content=access.status==="linked"?unavailable:<AccessNotice unlinked={access.status==="unlinked"}/>;
  if(access.status==="linked"&&before!==undefined){
    const {context}=access;
    const read=await readDetail(context,eventId);
    if(read.status==="available"){
      const lock=await readLock(context,read.value);
      const settlement:Read<Settlement>=lock.status==="available"&&lock.value.status==="LOCKED"?await readSettlement(context,read.value,lock.value,before):{status:"unavailable"};
      // No claim of atomic cross-RPC snapshot. Suppress content on changed identity.
      let corrections:Correction[]|null=null;
      const locked=lock.status==="available"&&lock.value.status==="LOCKED";
      if(locked){
        try{
          const result=await context.session.client.rpc("get_clearance_corrections_v1",{p_event_id:read.value.original.event_id,p_student_id:context.student});
          if(!result.error)corrections=correctionHistory(result.data,read.value.original.organization_id,read.value.original.event_id,context.student,read.value.effective.revision);
        }catch{/* Unavailable history is not empty history. */}
      }
      if(lock.status!=="scope-changed"&&settlement.status!=="scope-changed"&&await sameStudent(context))content=<><AttendanceDetail detail={read.value} lock={lock} settlement={settlement} actor={context.session.actor} student={context.student} before={before}/>{locked&&<Corrections history={corrections}/>}</>;;
    }
  }
  return <AppShell userEmail={access.email} activePath="/attendance"><div className="mx-auto max-w-4xl space-y-6">{content}</div></AppShell>;
}
