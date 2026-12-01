import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { ThemeToggle } from "@/components/ui/theme-toggle";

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
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-md space-y-5">
        <div className="flex justify-end"><ThemeToggle /></div>
        <section className="rounded-xl border border-dash-border bg-dash-surface p-6 sm:p-8">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-dash-primary">HNU DASH</h1>
            <span aria-hidden="true" className="my-2 block h-1 w-6 rounded bg-dash-accent"/>
            <p className="text-sm text-dash-muted">Holy Name University</p>
          </div>
          <h2 className="mt-8 text-xl font-semibold">Sign in to HNU DASH</h2>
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
