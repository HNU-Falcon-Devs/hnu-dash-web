import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Icon } from "@/components/layout/icon";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getAuthState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { OrganizationForm } from "./organization-form";

export const dynamic = "force-dynamic";

type Organization = {
  id: string;
  name: string;
  slug: string;
  active: boolean;
};

export default async function OrganizationsPage() {
  const auth = await getAuthState();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");

  if (auth.status !== "authenticated") {
    return (
      <main role="alert" className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <section className="max-w-md rounded-xl border border-dash-border bg-dash-surface p-6">
          <h1 className="text-xl font-semibold">Organizations unavailable</h1>
          <p className="mt-2 text-sm text-dash-muted">We could not verify your account. Please try again.</p>
          <Link className="dash-focus mt-4 inline-block text-sm font-medium text-dash-brand-text underline underline-offset-2" href="/organizations">Retry</Link>
        </section>
      </main>
    );
  }

  let organizations: Organization[] = [];
  let listError = false;
  let isAdmin = false;
  let roleError = false;

  try {
    const supabase = await createClient();
    const [orgResult, adminResult] = await Promise.all([
      supabase.from("organizations").select("id,name,slug,active").order("name", { ascending: true }),
      supabase.rpc("is_platform_admin"),
    ]);

    listError = Boolean(orgResult.error);
    if (!listError) organizations = (orgResult.data ?? []) as Organization[];
    roleError = Boolean(adminResult.error);
    isAdmin = !roleError && adminResult.data === true;
  } catch {
    listError = true;
    roleError = true;
  }

  return (
    <AppShell identity={await shellIdentity(auth.email)} userEmail={auth.email} activePath="/organizations">
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="dash-title">Organizations</h1>
            <p className="mt-1 text-sm text-dash-muted">
              Organizations visible to your account. Access is controlled by HNU DASH.
            </p>
          </div>
          {isAdmin && (
            <Link
              href="/roster/import"
              className="dash-focus inline-flex min-h-10 items-center gap-2 rounded-lg border border-dash-control bg-dash-surface px-4 py-2 text-sm font-medium text-foreground no-underline hover:bg-dash-elevated"
            >
              <Icon name="people" />
              Import student roster (admin only)
            </Link>
          )}
        </div>

        {isAdmin && (
          <div className="rounded-xl border border-dash-border bg-dash-elevated/40 px-4 py-3 text-sm text-dash-muted">
            One shared student roster serves all organizations. Open an organization to select its authoritative programs and year levels under <strong className="text-foreground">Academic population</strong>.
          </div>
        )}

        <div className={isAdmin ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(19rem,0.85fr)]" : "space-y-6"}>
          <Card>
            <CardHeader>
              <CardTitle>Organization directory</CardTitle>
              <CardDescription>Manage memberships, academic populations, and organization events.</CardDescription>
            </CardHeader>
            <CardContent>
              {listError ? (
                <div role="alert" className="space-y-2 rounded-lg border border-dash-error-fg/25 bg-dash-error-bg p-4 text-sm text-dash-error-fg">
                  <p>Could not load organizations. Please retry.</p>
                  <Link href="/organizations" className="font-semibold underline underline-offset-2">Retry</Link>
                </div>
              ) : organizations.length === 0 ? (
                <p className="text-sm text-dash-muted">No organizations are available to your account. If you expect access, check with your DASH coordinator.</p>
              ) : (
                <ul className="divide-y divide-dash-border" aria-label="Organizations">
                  {organizations.map((organization) => (
                    <li key={organization.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/organizations/${organization.id}`} className="dash-focus font-semibold break-words text-dash-brand-text hover:underline underline-offset-2">
                            {organization.name}
                          </Link>
                          <Badge variant={organization.active ? "success" : "default"} dot>
                            {organization.active ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                        <p className="text-xs text-dash-muted break-all">{organization.slug}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin && organization.active && (
                          <Link
                            className="dash-focus inline-flex min-h-10 items-center rounded-lg border border-dash-control bg-dash-surface px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:bg-dash-elevated"
                            href={`/organizations/${organization.id}#academic-population`}
                          >
                            Configure academic population
                          </Link>
                        )}
                        <Link
                          className="dash-focus inline-flex min-h-10 items-center gap-1 rounded-lg bg-dash-elevated px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:bg-dash-brand-soft hover:text-dash-brand-text"
                          href={`/organizations/${organization.id}`}
                        >
                          Open
                          <Icon name="chevronRight" />
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {isAdmin && (
            <Card>
              <CardHeader>
                <CardTitle>Create organization</CardTitle>
                <CardDescription>Add a new student organization workspace.</CardDescription>
              </CardHeader>
              <CardContent><OrganizationForm /></CardContent>
            </Card>
          )}
        </div>
        {roleError && (
          <p role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg">
            Administrator permissions could not be checked. Organization creation is unavailable.
          </p>
        )}
      </div>
    </AppShell>
  );
}
