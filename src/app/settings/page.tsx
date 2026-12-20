import { shellIdentity } from "@/lib/account-identity";
import { redirect } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { getAuthState } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const auth = await getAuthState();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") {
    return <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <section role="alert" className="w-full max-w-md rounded-xl border border-dash-border bg-dash-surface p-6">
        <h1 className="text-xl font-semibold">Settings unavailable</h1>
        <p className="mt-2 text-sm text-dash-muted">We could not verify your access right now.</p>
        <Link href="/settings" className="dash-focus mt-4 inline-flex min-h-10 items-center text-sm font-semibold text-dash-secondary underline">Try again</Link>
      </section>
    </main>;
  }
  return <AppShell identity={await shellIdentity(auth.email)} userEmail={auth.email} activePath="/settings">
    <div className="mx-auto max-w-[43rem] space-y-4">
      <h1 className="dash-title">Settings</h1>
      <section className="dash-panel space-y-3 p-4 sm:p-6">
        <h2 className="text-lg font-bold">Appearance</h2>
        <p className="text-sm text-dash-muted">Saved in this browser. System follows your device’s appearance. Sign-in and unavailable pages always use System.</p>
        <ThemeToggle />
      </section>
    </div>
  </AppShell>;
}
