import { redirect } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  return <AppShell userEmail={auth.email} activePath="/settings">
    <div className="mx-auto max-w-3xl space-y-6">
      <section>
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Settings</h2>
        <p className="mt-2 text-sm text-dash-muted">Manage appearance for this browser.</p>
      </section>
      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle><CardDescription>Choose System, Light or Dark for your authenticated workspace.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <ThemeToggle />
          <p className="max-w-lg text-sm leading-6 text-dash-muted">Your choice is stored on this browser, not in your HNU account. Sign-in and unavailable pages follow your system appearance.</p>
        </CardContent>
      </Card>
    </div>
  </AppShell>;
}
