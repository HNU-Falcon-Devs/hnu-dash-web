import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { activatePendingStaff } from "@/lib/staff-invitation-activation";

export type AuthState =
  | { status: "unconfigured" | "signed-out" | "denied" | "error" }
  | { status: "authenticated"; email: string };

export type VerifiedSession =
  | Exclude<AuthState, { status: "authenticated" }>
  | { status: "authenticated"; actor: string; email: string; client: Awaited<ReturnType<typeof createClient>> };

type AuthenticatedSession = Extract<VerifiedSession, { status: "authenticated" }>;

/** Database verification uses auth.users, not user-controlled metadata. */
export async function getVerifiedSession(): Promise<VerifiedSession> {
  if (!isSupabaseConfigured()) return { status: "unconfigured" };
  try {
    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return { status: "signed-out" };
    if (!user.id) return { status: "error" };
    const { data: verified, error: verificationError } = await supabase.rpc("hnu_verified_user");
    if (verificationError) return { status: "error" };
    if (verified !== true) return { status: "denied" };
    // Caller-only activation precedes organization reads. Failed invites never invalidate authentication.
    await activatePendingStaff(supabase, user.id, user.email ?? "");
    return { status: "authenticated", actor: user.id, email: user.email ?? "", client: supabase };
  } catch {
    return { status: "error" };
  }
}

export async function getAuthState(): Promise<AuthState> {
  const session = await getVerifiedSession();
  return session.status === "authenticated"
    ? { status: "authenticated", email: session.email }
    : session;
}

/** Recheck the same cookie-backed client before publishing or mutating scoped data. */
export async function sameVerifiedSession(session: AuthenticatedSession): Promise<boolean> {
  try {
    const { client, actor, email } = session;
    const current = await client.auth.getUser();
    if (current.error || current.data.user?.id !== actor || current.data.user.email !== email) return false;
    const verified = await client.rpc("hnu_verified_user");
    return !verified.error && verified.data === true;
  } catch {
    return false;
  }
}
