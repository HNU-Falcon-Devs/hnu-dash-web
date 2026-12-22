import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { RosterImportForm } from "./roster-import-form";

export const dynamic = "force-dynamic";

export default async function RosterImportPage() {
  const auth = await getVerifiedSession();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") {
    return <main role="alert" className="p-8 text-center">Roster import unavailable. We could not verify your HNU account.</main>;
  }

  let authorized = false;
  let roleError = false;
  try {
    const client = auth.client;
    const { data, error } = await client.rpc("is_platform_admin");
    roleError = Boolean(error) || !await sameVerifiedSession(auth);
    authorized = !roleError && data === true;
  } catch {
    roleError = true;
  }

  return (
    <AppShell identity={await shellIdentity(auth)} userEmail={auth.email} activePath="/roster/import">
      <div className="mx-auto max-w-5xl space-y-6">
        <Link href="/organizations" className="text-sm font-medium text-emerald-700 underline dark:text-emerald-400">
          Back to organizations
        </Link>
        <div>
          <h2 className="dash-title">Student roster import</h2>
          <p className="mt-1 text-sm font-medium text-dash-muted">Institutional roster · Administration</p>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Import students once for all organizations. Upload another batch only to add or update records.
          </p>
        </div>
        {!authorized ? (
          <Card>
            <CardContent className="pt-6">
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {roleError ? "Could not verify administrator access. Please retry." :
                  "Only platform administrators can import student records."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader><CardTitle>Import or update student records</CardTitle></CardHeader>
              <CardContent><RosterImportForm key={auth.actor} expectedActor={auth.actor} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Continue to organization setup</CardTitle></CardHeader>
              <CardContent>
                <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
                  For A2 events, set programs and year levels under Academic population in each organization.
                  Event managers choose an audience within those groups and review the event roster before freezing it.
                  This import does not assign officer roles or change frozen rosters.
                  Legacy BSIT events still use their selected year levels.
                </p>
                <Link href="/organizations" className="dash-focus mt-3 inline-flex min-h-11 items-center rounded-lg border border-dash-control px-4 text-sm font-semibold hover:bg-dash-elevated">Manage organization populations</Link>
                <p className="mt-3 text-xs text-dash-muted">The current roster service confirms imports but does not provide a searchable institutional directory or population totals.</p>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
