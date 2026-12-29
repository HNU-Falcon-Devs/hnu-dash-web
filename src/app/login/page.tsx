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
        <div className="flex justify-center pb-6">
          <BrandMarks size={96} />
        </div>
        <h1 id="sign-in-title" className="sr-only">Sign in</h1>
        <p className="mx-auto max-w-[32ch] text-center text-base leading-6 text-dash-muted">
          Use your verified @hnu.edu.ph Google Workspace account.
        </p>
        {message && <p role="alert" className="mt-5 rounded-lg border border-dash-border bg-dash-error-bg p-3 text-sm text-dash-error-fg">{message}</p>}
        <div className="mt-6">
          <GoogleSignInButton />
        </div>
      </section>
    </main>
  );
}
