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
    <main className="flex min-h-dvh flex-col items-center bg-dash-surface p-4 text-foreground min-[360px]:p-6 sm:bg-background sm:p-8">
      <section aria-labelledby="sign-in-title" className="my-auto w-full max-w-[29.5rem] sm:rounded-[14px] sm:border sm:border-dash-border sm:bg-dash-surface sm:p-9">
        <div className="flex flex-wrap items-center gap-3 border-b border-dash-border pb-6">
          <BrandMarks compact />
          <div className="min-w-0">
            <p className="text-[1.375rem] font-bold leading-7 tracking-tight text-dash-brand-text">HNU DASH</p>
            <p className="text-xs leading-5 text-dash-muted">Holy Name University</p>
          </div>
        </div>
        <h1 id="sign-in-title" className="mt-6 text-[2.125rem] font-bold leading-tight tracking-tight sm:mt-8 sm:text-4xl">Sign in</h1>
        <p className="mt-3 max-w-[32ch] text-base leading-6 text-dash-muted">
          Use your verified @hnu.edu.ph Google Workspace account.
        </p>
        {message && <p role="alert" className="mt-5 rounded-lg border border-dash-border bg-dash-error-bg p-3 text-sm text-dash-error-fg">{message}</p>}
        <div className="mt-6">
          <GoogleSignInButton />
        </div>
        <p className="mt-4 text-center text-sm leading-5 text-dash-muted">
          Application permissions are assigned separately.
        </p>
        <div className="mt-6 border-t border-dash-border pt-4">
          <p className="flex items-start gap-3 rounded-lg bg-dash-warning-bg p-4 text-sm leading-5 text-dash-warning-fg">
            <svg className="mt-0.5 size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z M12 9v5 M12 17h.01" /></svg>
            <span><strong className="block font-semibold">Use synthetic data unless approved for closed alpha.</strong> Not approved for institutional attendance.</span>
          </p>
        </div>
      </section>
    </main>
  );
}
