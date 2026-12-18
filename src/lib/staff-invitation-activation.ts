import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Best effort: never infer access from activation results or fail a verified session. */
export async function activatePendingStaff(client: Client, actor: string, email: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await client.rpc("activate_staff_invitations", {})
        .abortSignal(AbortSignal.timeout(3000));
      if (result.error || !record(result.data)) return;
      if (result.data.status === "busy") {
        if (attempt === 2) return;
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
        continue;
      }
      if (result.data.status !== "ok" || typeof result.data.more !== "boolean" ||
        !["activated", "failed", "expired"].every(key =>
          Number.isSafeInteger(result.data[key]) && (result.data[key] as number) >= 0)) return;
      if (!result.data.more) return;

      // A later page may have different cookies. Never continue a prior actor's batch.
      const { data, error } = await client.auth.getUser();
      if (error || data.user?.id !== actor || data.user.email !== email) return;
    } catch {
      // Network, unsupported pre-migration RPC, timeout and bad responses do not sign out.
      return;
    }
  }
}
