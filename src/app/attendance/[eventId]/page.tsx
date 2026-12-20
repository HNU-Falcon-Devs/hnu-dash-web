import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { studentAccess,readDetail,readLock,readSettlement,readOwnCorrections,sameStudent,type Read } from "@/features/student-attendance/server";
import { settlementCursor,type Settlement } from "@/features/student-attendance/contract";
import { AccessNotice,AttendanceDetail } from "@/features/student-attendance/views";
import type { Correction } from "@/features/clearance-settlement/contract";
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
      const locked=lock.status==="available"&&lock.value.status==="LOCKED";
      const corrections:Read<Correction[]>=locked?await readOwnCorrections(context,read.value,lock.value):{status:"unavailable"};
      if(lock.status!=="scope-changed"&&settlement.status!=="scope-changed"&&corrections.status!=="scope-changed"&&await sameStudent(context))content=<><AttendanceDetail detail={read.value} lock={lock} settlement={settlement} actor={context.session.actor} student={context.student} before={before} readAt={new Date().toISOString()}/>{locked&&<Corrections history={corrections.status==="available"?corrections.value:null}/>}</>;
    }
  }
  return <AppShell identity={await shellIdentity(access.status === "linked" ? access.context.session : access.email)} userEmail={access.email} activePath="/attendance"><div className="mx-auto max-w-4xl space-y-6">{content}</div></AppShell>;
}
