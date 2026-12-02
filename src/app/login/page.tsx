import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { BrandMarks } from "@/components/brand-marks";

export const dynamic = "force-dynamic";
const errors: Record<string, string> = {
  access_denied: "Access requires a verified @hnu.edu.ph Google Workspace account.",
  oauth_failed: "Google sign-in was cancelled or could not be completed.",
  missing_code: "The sign-in response was incomplete. Please try again.",
  auth_unavailable: "The authentication service is temporarily unavailable.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error ? errors[error] : undefined;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground sm:p-8">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-xl border border-dash-border bg-dash-surface md:grid-cols-2">
        <section aria-label="HNU DASH identity" className="flex flex-col justify-between gap-8 border-b border-dash-border bg-dash-brand-soft p-6 md:border-b-0 md:border-r md:p-10">
          <div className="space-y-4">
            <BrandMarks />
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-dash-brand-text sm:text-4xl">HNU DASH</h1>
              <p className="mt-2 text-sm text-foreground">Holy Name University</p>
            </div>
            <p className="max-w-xs text-sm leading-6 text-foreground">A workspace for event attendance management and reconciliation.</p>
          </div>
          <p className="text-xs leading-5 text-foreground">Synthetic evaluation only. Not approved for institutional attendance.</p>
        </section>
        <section className="flex flex-col justify-center p-6 sm:p-8 md:p-10">
          <h2 className="text-2xl font-semibold tracking-tight">Sign in to HNU DASH</h2>
          <p className="mt-2 mb-6 text-sm leading-6 text-dash-muted">
            Use your verified institutional Google Workspace account to continue.
          </p>
          {message && <p role="alert" className="mb-5 rounded-lg border border-dash-border bg-dash-error-bg p-3 text-sm text-dash-error-fg">{message}</p>}
          <GoogleSignInButton />
          <p className="mt-5 text-xs leading-5 text-dash-muted">
            Only verified @hnu.edu.ph accounts are permitted. Application permissions are assigned separately.
          </p>
        </section>
      </div>
    </main>
  );
}
