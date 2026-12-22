import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Icon } from "@/components/layout/icon";
import { Card, CardContent } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import {
  readInstitutionalStudents,
  readPopulationSummary,
  ROSTER_PAGE_SIZE,
  type InstitutionalStudentPage,
  type PopulationSummary,
  type RosterReadResult,
} from "@/lib/institutional-roster";
import { InstitutionalRosterWorkspace } from "./roster-directory";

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
  let initialStudents: RosterReadResult<InstitutionalStudentPage> = {
    status: "unavailable",
    message: "Institutional student directory is currently unavailable. Please retry.",
  };
  let initialSummary: RosterReadResult<PopulationSummary> = {
    status: "unavailable",
    message: "Population summary is currently unavailable. Please retry.",
  };

  try {
    const client = auth.client;
    const { data, error } = await client.rpc("is_platform_admin");
    roleError = Boolean(error) || !await sameVerifiedSession(auth);
    authorized = !roleError && data === true;

    if (authorized) {
      const [studentsRes, summaryRes] = await Promise.all([
        readInstitutionalStudents(client, { limit: ROSTER_PAGE_SIZE, offset: 0 }),
        readPopulationSummary(client, null),
      ]);
      if (await sameVerifiedSession(auth)) {
        initialStudents = studentsRes;
        initialSummary = summaryRes;
      } else {
        authorized = false;
        roleError = true;
      }
    }
  } catch {
    roleError = true;
    authorized = false;
  }

  return (
    <AppShell identity={await shellIdentity(auth)} userEmail={auth.email} activePath="/roster/import">
      <div className="space-y-6">
        <div className="space-y-2">
          <Link href="/organizations" className="dash-link -ml-2 text-sm">
            <Icon name="back" />
            Back to organizations
          </Link>
          <div>
            <h1 className="dash-title">Student roster import</h1>
            <p className="mt-1 text-sm text-dash-muted">
              Institutional roster · Administration — Browse students and import or update records once for all organizations.
            </p>
          </div>
        </div>
        {!authorized ? (
          <Card>
            <CardContent className="pt-6">
              <p role="alert" className="text-sm text-dash-error-fg">
                {roleError ? "Could not verify administrator access. Please retry." :
                  "Only platform administrators can import student records."}
              </p>
            </CardContent>
          </Card>
        ) : (
          <InstitutionalRosterWorkspace
            key={auth.actor}
            expectedActor={auth.actor}
            initialStudents={initialStudents}
            initialSummary={initialSummary}
          />
        )}
      </div>
    </AppShell>
  );
}
