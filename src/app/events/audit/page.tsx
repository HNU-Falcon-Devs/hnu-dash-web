import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { reviewAccess,sameActor } from "@/features/attendance-review/server";
import { AuditDesk } from "@/features/audit-report/desk";
import "./print.css";

export const dynamic="force-dynamic";
export default async function AuditPage(){
  const c=await reviewAccess();
  const linked=c?.identity.student?.student_id;
  const roles=c?.identity.organization_roles.filter(r=>r.role==="leader")??[];
  if(!c||!linked||!roles.length)return <main role="alert" className="p-8">Audit reporting unavailable. Current verified linked owning Head authority required. <Link className="underline" href="/events">Back to events</Link></main>;
  const names=new Map<string,string>();
  try{
    const r=await c.session.client.from("organizations").select("id,name").in("id",roles.map(x=>x.organization_id));
    if(!r.error&&Array.isArray(r.data))for(const row of r.data){
      if(row&&typeof row.id==="string"&&typeof row.name==="string"&&roles.some(x=>x.organization_id===row.id))names.set(row.id,row.name);
    }
  }catch{/* Scope is independently verified; names are display only. */}
  if(!await sameActor(c,true))return <main role="alert" className="p-8">Account scope changed. Reload audit reporting.</main>;
  return <AppShell identity={await shellIdentity(c.session, c.identity)} userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-6xl space-y-4">
    <Link className="underline text-dash-secondary" href="/events">Back to events</Link>
    <AuditDesk key={c.session.actor+":"+linked+":"+roles.map(r=>r.organization_id).sort().join(",")} actor={c.session.actor} linked={linked} organizations={roles.map(x=>({id:x.organization_id,name:names.get(x.organization_id)??x.organization_id}))}/>
  </div></AppShell>;
}
