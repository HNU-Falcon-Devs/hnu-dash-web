"use server";

import { sameTime, validContext, validCategoryRules, type FixtureContext, type Row } from "./contract";
import { organizerContext } from "./entry-contract";
import { managedEntry, sameEntryIdentity } from "./entry-server";
import { scopedOrganizerArgs } from "./organizer-rpc-contract";

async function verifiedOrganizer(expected:FixtureContext) {
  if(!validContext(expected)) return null;
  const scope=await managedEntry(expected.organization_id,expected.event_id,expected.actor_id,expected.obligation_version===2?2:1);
  if(!scope) return null;
  const actual=organizerContext(scope.detail);
  if(!actual||actual.obligation_version!==expected.obligation_version||actual.role!==expected.role||actual.title!==expected.title||
    !sameTime(actual.starts_at,expected.starts_at)||!sameTime(actual.ends_at,expected.ends_at)||
    (expected.closed_at!==null&&!sameTime(expected.closed_at,actual.closed_at))||
    actual.roster_count!==expected.roster_count||actual.checkpoints.length!==expected.checkpoints.length||
    !actual.checkpoints.every((p,i)=>{
      const q=expected.checkpoints[i];
      return p.checkpoint_id===q.checkpoint_id&&p.label===q.label&&p.direction===q.direction&&
        p.sort_order===q.sort_order&&sameTime(p.opens_at,q.opens_at)&&sameTime(p.closes_at,q.closes_at)&&
        (expected.obligation_version!==2||validCategoryRules(p)&&validCategoryRules(q)&&p.regular_required===q.regular_required&&
          p.regular_rate_centavos===q.regular_rate_centavos&&p.officer_required===q.officer_required&&p.officer_rate_centavos===q.officer_rate_centavos);
    })) return null;
  return {...scope,actual};
}
export async function registeredOrganizerContext(expected:FixtureContext):Promise<FixtureContext|null> {
  try { return (await verifiedOrganizer(expected))?.actual??null; }
  catch { return null; }
}
export async function registeredOrganizerRpc(expected:FixtureContext,name:string,args:Row) {
  try {
    const scoped=await verifiedOrganizer(expected);
    if(!scoped) return {data:null,error:{code:"42501"}};
    const input=scopedOrganizerArgs(name,args,scoped.actual.event_id,scoped.actual.obligation_version);
    if(!input||name==="extend_event_sync_deadline_v2"&&scoped.actual.role==="admin")
      return {data:null,error:{code:"42501"}};
    // All lifecycle authorization, current readiness, write parameters and
    // transaction semantics remain independently enforced by Backend RPCs.
    if(!await sameEntryIdentity(scoped))return {data:null,error:{code:"42501"}};
    const result=await scoped.client.rpc(name,input);
    if(!await sameEntryIdentity(scoped))return {data:null,error:{code:"UNCONFIRMED"}};
    return {data:result.data,error:result.error?{code:result.error.code}:null};
  } catch { return {data:null,error:{code:"UNCONFIRMED"}}; }
}
