"use server";

import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { activatePendingStaff } from "@/lib/staff-invitation-activation";

/** Explicit caller-scoped online retry for restored authenticated accounts. */
export async function refreshStaffInvitations(expectedActor: string): Promise<"refreshed" | "retry"> {
  const session = await getVerifiedSession();
  if (session.status !== "authenticated" || session.actor !== expectedActor) return "retry";
  const outcome = await activatePendingStaff(session.client, session.actor, session.email);
  if (!await sameVerifiedSession(session)) return "retry";
  return outcome === "completed" ? "refreshed" : "retry";
}
