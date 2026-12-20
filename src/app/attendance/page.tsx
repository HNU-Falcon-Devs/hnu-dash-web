import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { studentAccess,readAttendance } from "@/features/student-attendance/server";
import { pageOffset } from "@/features/student-attendance/contract";
import { AccessNotice,AttendanceList } from "@/features/student-attendance/views";

export const dynamic="force-dynamic";
export default async function MyAttendance({searchParams}:{searchParams:Promise<{offset?:string|string[]}>}){
  const access=await studentAccess();
  if(access.status==="signed-out")redirect("/login");
  if(access.status==="denied")redirect("/login?error=access_denied");
  if(!("email" in access))return <main role="alert" className="p-8">Attendance unavailable. Verify your account and retry.</main>;
  const offset=pageOffset((await searchParams).offset);
  return <AppShell identity={await shellIdentity(access.status === "linked" ? access.context.session : access.email)} userEmail={access.email} activePath="/attendance">
    <div className="mx-auto max-w-4xl space-y-6">
      <header><h2 className="dash-title">My attendance</h2><p className="mt-2 text-sm text-dash-muted">Your own published attendance only. Organization management remains separate.</p></header>
      {access.status!=="linked"?<AccessNotice unlinked={access.status==="unlinked"}/>:offset===null?<p role="alert">Invalid attendance page. <Link href="/attendance" className="underline">Return to first page</Link>.</p>:<AttendanceList read={await readAttendance(access.context,offset)} offset={offset}/>}
    </div>
  </AppShell>;
}
