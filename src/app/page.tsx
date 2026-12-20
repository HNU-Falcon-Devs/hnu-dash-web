import { redirect } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { loadHomeIdentity } from "@/lib/account-identity";

export const dynamic = "force-dynamic";

export default async function Home() {
  const auth = await loadHomeIdentity(true);
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");

  if (auth.status !== "authenticated") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <section role="alert" className="w-full max-w-md rounded-xl border border-dash-border bg-dash-surface p-8">
          <h1 className="text-xl font-bold">HNU DASH is unavailable</h1>
          <p className="mt-3 text-sm text-dash-muted">
            {auth.status === "unconfigured"
              ? "Sign-in is unavailable for this site. Contact your DASH coordinator."
              : "We could not verify your access right now. Please try again."}
          </p>
          <Link className="dash-focus mt-5 inline-flex min-h-10 items-center rounded-md text-sm font-semibold text-dash-secondary underline" href="/">Try again</Link>
        </section>
      </main>
    );
  }

  return <AppShell userEmail={auth.email} identity={auth.identity} schedule={auth.schedule} />;
}
