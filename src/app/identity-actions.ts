"use server";

import { revalidatePath } from "next/cache";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { isIdentityTransportSafe } from "@/lib/supabase/env";

export type LinkState = "idle" | "checked" | "not_linked" | "unavailable";

export async function onboardIdentity(expectedActor: string, _previous: LinkState, form: FormData): Promise<LinkState> {
  const session = await getVerifiedSession();
  if (session.status !== "authenticated" || session.actor !== expectedActor ||
      form.get("confirm_identity") !== "yes" || !isIdentityTransportSafe() || !await sameVerifiedSession(session)) return "unavailable";
  try {
    const result = await session.client.rpc("onboard_student_identity");
    if (!await sameVerifiedSession(session) || result.error || !result.data ||
        typeof result.data !== "object" || Array.isArray(result.data) ||
        Object.keys(result.data).length !== 1) return "unavailable";
    if (result.data.status === "linked") {
      revalidatePath("/");
      return "checked";
    }
    if (result.data.status === "not_linked") {
      revalidatePath("/");
      return "not_linked";
    }
  } catch { /* No private Backend errors or foreign identity details. */ }
  return "unavailable";
}
