import { displayAccount } from "@/lib/account-identity";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { reviewAccess,sameActor } from "@/features/attendance-review/server";
import { ClearanceDesk } from "@/features/clearance-settlement/desk";

export const dynamic="force-dynamic";
export default async function ClearancePage(){
  const c=await reviewAccess();
  if(!c)return <main role="alert" className="p-8">Clearance and settlement unavailable. <Link className="underline" href="/events">Back to events</Link></main>;
  const names=new Map<string,string>();
  const roles=c.identity.organization_roles;
  try{
    if(roles.length){
      const r=await c.session.client.from("organizations").select("id,name").in("id",roles.map(x=>x.organization_id));
      if(!r.error&&Array.isArray(r.data))for(const raw of r.data){
        if(raw&&typeof raw==="object"&&!Array.isArray(raw)&&typeof raw.id==="string"&&typeof raw.name==="string"&&roles.some(y=>y.organization_id===raw.id))names.set(raw.id,raw.name);
      }
    }
  }catch{/* Verified role scope remains; names are presentation only. */}
  if(!await sameActor(c,!!c.identity.student))return <main role="alert" className="p-8">Account scope changed. Reload clearance and settlement.</main>;
  return <AppShell identity={displayAccount(c.identity, names)} userEmail={c.session.email} activePath="/events"><div className="mx-auto max-w-4xl space-y-5">
    <Link className="underline text-dash-secondary" href="/events">Back to events</Link>
    <h2 className="text-2xl font-bold">Clearance and external settlement</h2>
    <ClearanceDesk key={c.session.actor+":"+(c.identity.student?.student_id??"")} actor={c.session.actor} linked={c.identity.student?.student_id??null} admin={c.identity.platform_admin}
      organizations={roles.map(r=>({id:r.organization_id,name:names.get(r.organization_id)??r.organization_id,role:r.role}))}/>
  </div></AppShell>;
}
