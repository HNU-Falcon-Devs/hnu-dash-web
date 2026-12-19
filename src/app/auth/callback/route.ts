import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isIdentityTransportSafe, isSupabaseConfigured } from "@/lib/supabase/env";
import { sameVerifiedSession } from "@/lib/auth";
import { activatePendingStaff } from "@/lib/staff-invitation-activation";

function redirectTo(request: Request, path: string) {
  const response = NextResponse.redirect(new URL(path, request.url));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.has("error")) return redirectTo(request, "/login?error=oauth_failed");
  const code = params.get("code");
  if (!code) return redirectTo(request, "/login?error=missing_code");
  if (!isSupabaseConfigured()) return redirectTo(request, "/login?error=auth_unavailable");

  try {
    const supabase = await createClient();
    const { data: exchanged, error: codeError } = await supabase.auth.exchangeCodeForSession(code);
    if (codeError) return redirectTo(request, "/login?error=oauth_failed");
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return redirectTo(request, "/login?error=oauth_failed");
    // Never link a pre-existing or substituted cookie account.
    if (!exchanged?.session || !exchanged.user?.id || user.id !== exchanged.user.id ||
        user.id !== exchanged.session.user.id || user.email !== exchanged.user.email || !user.email) {
      return redirectTo(request, "/login?error=auth_unavailable");
    }
    const { data: verified, error: verificationError } = await supabase.rpc("hnu_verified_user");
    if (verificationError) return redirectTo(request, "/login?error=auth_unavailable");
    if (verified !== true) {
      await supabase.auth.signOut();
      return redirectTo(request, "/login?error=access_denied");
    }
    const session = { status: "authenticated" as const, actor: user.id, email: user.email, client: supabase };
    if (!await sameVerifiedSession(session)) return redirectTo(request, "/login?error=auth_unavailable");
    // Best-effort post-exchange activation. The account must remain verified before any subsequent reads.
    await activatePendingStaff(supabase, user.id, user.email);
    if (!await sameVerifiedSession(session)) return redirectTo(request, "/login?error=auth_unavailable");
    if (isIdentityTransportSafe()) {
      try {
        // One best-effort caller-only attempt per successful exchange.
        // Home reads the authoritative projection; never trust this response as identity.
        await supabase.rpc("onboard_student_identity").abortSignal(AbortSignal.timeout(5000));
      } catch {
        // An unconfirmed link must not invalidate a still-verified sign-in.
      }
      if (!await sameVerifiedSession(session)) return redirectTo(request, "/login?error=auth_unavailable");
    }
    return redirectTo(request, "/");
  } catch {
    return redirectTo(request, "/login?error=auth_unavailable");
  }
}
