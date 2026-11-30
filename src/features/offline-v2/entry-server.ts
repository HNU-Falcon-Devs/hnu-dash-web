// Cookie-backed consumer only. No service role, privileged fixture or direct v2 table read.
import { createClient } from "@/lib/supabase/server";
import { uuid, parsePreparation, parsePage, compareTime, compareText } from "./contract";
import { parseManaged, parseManagedList, parseRoster, ENTRY_PAGE_SIZE, type ManagedEvent } from "./entry-contract";

export async function entryIdentity() {
  const client = await createClient();
  const user = await client.auth.getUser();
  const actor = user.data.user?.id;
  if (user.error || !uuid(actor)) return null;
  const verified = await client.rpc("hnu_verified_user");
  if (verified.error || verified.data !== true) return null;
  return { client, actor };
}
export async function entryList(org: string, offset: number) {
  try {
    if (!uuid(org)) return null;
    const auth = await entryIdentity();
    if (!auth) return null;
    const result = await auth.client.rpc("list_managed_events_v2", {
      p_organization_id:org,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    const list = result.error ? null : parseManagedList(result.data,org,offset);
    return list ? { ...list, actor:auth.actor } : null;
  } catch { return null; }
}
export async function managedEntry(org: string, event: string, expectedActor?: string) {
  try {
    if (!uuid(org) || !uuid(event)) return null;
    const auth = await entryIdentity();
    if (!auth || (expectedActor !== undefined && auth.actor !== expectedActor)) return null;
    const result = await auth.client.rpc("get_managed_event_v2",{p_event_id:event});
    const detail = result.error ? null : parseManaged(result.data,org,event,auth.actor);
    return detail ? { ...auth, detail } : null;
  } catch { return null; }
}
export async function entryRoster(context: NonNullable<Awaited<ReturnType<typeof managedEntry>>>, offset: number) {
  try {
    const result = await context.client.rpc("get_event_roster_v2",{
      p_event_id:context.detail.event_id,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    return result.error ? null : parseRoster(result.data,context.detail,offset);
  } catch { return null; }
}
export async function entryStaff(context: NonNullable<Awaited<ReturnType<typeof managedEntry>>>, offset: number) {
  const { detail, client } = context;
  try {
    const result = await client.rpc("get_event_offline_preparations_v2", {
      p_event_id: detail.event_id,p_limit:ENTRY_PAGE_SIZE,p_offset:offset,
    });
    const page = result.error ? null : parsePage(result.data,parsePreparation,r=>r.assignment_id,
      (a,b)=>compareTime(a.assigned_at,b.assigned_at)||compareText(a.assignment_id,b.assignment_id));
    return page && page.length <= ENTRY_PAGE_SIZE ? page : null;
  } catch { return null; }
}
export function canFreeze(e: ManagedEvent) {
  return e.capabilities.can_freeze && e.checkpoints.length > 0;
}
