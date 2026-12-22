import { hasReviewTab } from "@/features/attendance-review/server";
import { OrganizationHeader } from "@/components/layout/organization";
import { readAccount } from "@/lib/account-identity";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { AssignMembershipForm, MembershipEditor } from "./membership-forms";
import { InvitationManager } from "@/features/officer-invitations/manager";
import { isUuid } from "./validation";
import { isRevision, authorityKey, type Authority } from "./membership-contract";
import type { Pair } from "@/features/offline-v2/obligation-contract";
import { scopedPopulation } from "@/features/offline-v2/entry-server";
import { PopulationPanel } from "@/features/offline-v2/obligation-fields";
import { readPopulationSummary, type PopulationSummary } from "@/lib/institutional-roster";

export const dynamic = "force-dynamic";

type Organization = { id: string; name: string; slug: string; active: boolean };
type Membership = {
  organization_id: string;
  user_id: string;
  role: "leader" | "staff";
  active: boolean;
  revision: unknown;
};

export default async function OrganizationDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await params;
  if (!isUuid(rawId)) notFound();
  const id = rawId.toLowerCase();

  const auth = await getVerifiedSession();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") {
    return (
      <main role="alert" className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <p>Organization details are unavailable. Please try again.</p>
      </main>
    );
  }

  let organization: Organization | null = null;
  let memberships: Membership[] = [];
  let organizationError = false;
  let membershipError = false;
  let permissionError = false;
  let authority: Authority | null = null;
  let population: Pair[] | null = null;
  let orgSummary: PopulationSummary | null = null;
  let institutionalSummary: PopulationSummary | null = null;

  try {
    const supabase = auth.client;
    const org = await supabase.from("organizations")
      .select("id,name,slug,active")
      .eq("id", id)
      .maybeSingle();

    organizationError = Boolean(org.error);
    if (!organizationError && org.data) {
      organization = org.data as Organization;
      if (organization.id !== id) throw new Error("Organization scope mismatch");

      const [members, admin] = await Promise.all([
        supabase.from("organization_memberships")
          .select("organization_id,user_id,role,active,revision::text")
          .eq("organization_id", id)
          .order("user_id", { ascending: true }),
        supabase.rpc("is_platform_admin"),
      ]);
      membershipError = Boolean(members.error);
      if (!membershipError) memberships = ((members.data ?? []) as Membership[]).filter(row => row.organization_id === id && isUuid(row.user_id));
      permissionError = Boolean(admin.error) || typeof admin.data !== "boolean";
      if (!permissionError && admin.data === true) authority = { actorId: auth.actor, mode: "admin" };
      else if (!permissionError && !membershipError && organization.active === true) {
        const own = memberships.filter(m => m.user_id === auth.actor);
        if (own.length === 1 && own[0].role === "leader" && own[0].active === true && isRevision(own[0].revision)) {
          authority = { actorId: auth.actor, mode: "head", headRevision: own[0].revision };
        }
      }
    }
  } catch {
    organizationError = true;
  }

  if (authority && !organizationError) {
    const [popResult, orgSummaryResult, instSummaryResult] = await Promise.all([
      scopedPopulation({ client: auth.client, actor: auth.actor, email: auth.email }, id),
      readPopulationSummary(auth.client, id),
      authority.mode === "admin" ? readPopulationSummary(auth.client, null) : Promise.resolve(null),
    ]);
    population = popResult;
    orgSummary = orgSummaryResult.status === "ok" ? orgSummaryResult.data : null;
    institutionalSummary = instSummaryResult && instSummaryResult.status === "ok" ? instSummaryResult.data : null;
  }
  const account = await readAccount(auth);
  const affiliation = account?.affiliations.find(a => a.organization_id === id);
  const canReview = affiliation ? await hasReviewTab(auth, id, affiliation.role, !!account?.student) : false;
  if (!await sameVerifiedSession(auth)) return (
    <main role="alert" className="p-6">Organization details are unavailable. Please try again.</main>
  );
  if (organizationError) authority = null;
  if (!organizationError && !organization) notFound();

  return (
    <AppShell org={id} identity={account} userEmail={auth.email} activePath="/organizations">
      <div className="mx-auto max-w-6xl space-y-6">
        {affiliation ? <OrganizationHeader affiliation={affiliation} current="People" canReview={canReview} /> :
        <Link href="/organizations" className="text-sm font-medium text-dash-secondary underline dash-focus">
          All organizations
        </Link>}
        {organizationError || !organization ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-700 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-400">
            Could not load organization details. <Link href={`/organizations/${id}`} className="underline">Retry</Link>
          </div>
        ) : (
          <>
            {!affiliation && <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="dash-title">{organization.name}</h2>
                <Badge variant={organization.active ? "success" : "default"}>
                  {organization.active ? "Active" : "Inactive"}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 break-all">{organization.slug}</p>
              <Link href={`/organizations/${id}/events`}
                className="mt-3 inline-block text-sm font-semibold text-dash-secondary underline dash-focus">
                View organization events
              </Link>
            </div>}
            {authority && (
              <Card id="academic-population">
                <CardHeader><CardTitle>Academic population</CardTitle></CardHeader>
                <CardContent>
                  <PopulationPanel
                    key={authorityKey(id, authority)}
                    org={id}
                    actor={auth.actor}
                    population={population}
                    orgSummary={orgSummary}
                    institutionalSummary={institutionalSummary}
                    editable={authority.mode === "admin" && organization.active}
                  />
                </CardContent>
              </Card>
            )}
            <div className={authority ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,0.85fr)]" : "space-y-6"}>
              <Card>
                <CardHeader><CardTitle>Members</CardTitle></CardHeader>
                <CardContent>
                  {membershipError ? (
                    <div role="alert" className="space-y-2 text-sm text-rose-700 dark:text-rose-400">
                      Could not load memberships. <Link href={`/organizations/${id}`} className="underline">Retry</Link>
                    </div>
                  ) : memberships.length === 0 ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">No memberships are visible to your account.</p>
                  ) : (
                    <ul aria-label="Organization memberships" className="divide-y divide-slate-200 dark:divide-slate-800">
                      {memberships.map((membership) => (
                        <li key={membership.user_id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Auth user UUID</p>
                              <p className="break-all font-mono text-sm">{membership.user_id}</p>
                              <p className="text-sm capitalize">{membership.role === "leader" ? "Head" : "Staff"}</p>
                            </div>
                            <Badge variant={membership.active ? "success" : "default"}>
                              {membership.active ? "Active" : "Inactive"}
                            </Badge>
                          </div>
                          {organization.active&&membership.user_id!==auth.actor&&!membershipError&&memberships.some(m=>m.user_id===auth.actor&&m.active&&m.role==="leader"&&isRevision(m.revision))&&
                            <Link className="inline-block underline text-dash-secondary" href={`/organizations/${id}/reviews/grants/${membership.user_id}`}>Manage review delegation</Link>}
                          {authority && (authority.mode === "admin" || (membership.role === "staff" && membership.user_id !== auth.actor)) && (isRevision(membership.revision) ? <MembershipEditor key={authorityKey(id, authority) + ":" + membership.user_id} authority={authority} organizationId={id} userId={membership.user_id}
                            role={membership.role} active={membership.active} revision={membership.revision} /> : <p role="alert">Membership revision unavailable. Editing is disabled.</p>)}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
              {authority && (
                <Card>
                  <CardHeader><CardTitle>{authority.mode === "head" ? "Assign officer" : "Assign member"}</CardTitle></CardHeader>
                  <CardContent><AssignMembershipForm key={authorityKey(id, authority)} authority={authority} organizationId={id} organizationName={organization.name} /></CardContent>
                </Card>
              )}
            </div>
            {authority && organization.active && <Card><CardHeader><CardTitle>Staff invitations</CardTitle></CardHeader><CardContent><InvitationManager key={authorityKey(id, authority)} organizationId={id} organizationName={organization.name} /></CardContent></Card>}
            {permissionError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
              Could not verify administrator permissions or delegated authority. Membership changes are unavailable.
            </p>}
          </>
        )}
      </div>
    </AppShell>
  );
}
