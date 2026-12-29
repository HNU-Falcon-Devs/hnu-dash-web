import { hasReviewTab } from "@/features/attendance-review/server";
import { OrganizationHeader } from "@/components/layout/organization";
import { readAccount } from "@/lib/account-identity";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { isUuid, formatManila } from "./validation";
import { EditDraftEventForm } from "./event-form";
import { entryList, obligationList, readPublicationEligibility } from "@/features/offline-v2/entry-server";
import { ENTRY_PAGE_SIZE, entryOffset } from "@/features/offline-v2/entry-contract";
import { EntryPager, RegisteredCreateForm } from "@/features/offline-v2/entry-forms";
import { readPopulationSummary } from "@/lib/institutional-roster";

export const dynamic = "force-dynamic";

const eventAction = "dash-focus inline-flex min-h-11 items-center justify-center rounded-lg border border-dash-control bg-dash-surface px-3.5 py-2 text-sm font-medium text-foreground no-underline hover:bg-dash-elevated";
const primaryAction = "dash-focus inline-flex min-h-11 items-center justify-center rounded-lg bg-dash-primary px-3.5 py-2 text-sm font-medium text-dash-on-primary no-underline shadow-xs hover:brightness-95 dark:hover:brightness-110";

function stateBadgeVariant(state: string): "warning" | "success" | "info" | "default" {
  if (state === "DRAFT") return "warning";
  if (state === "OPEN") return "success";
  if (state === "SYNCING") return "info";
  return "default";
}

function eventNextStep(state: string, frozen: boolean): string {
  if (state === "DRAFT" && !frozen) return "Next: Configure checkpoints, then preview & freeze the roster.";
  if (state === "DRAFT" && frozen) return "Next: Assign Staff and open collection in Staff & operations.";
  if (state === "OPEN") return "Collection is open. Close collection when scanning ends.";
  if (state === "SYNCING") return "Syncing window active. Seal, reconcile, and finalize when ready.";
  if (state === "FINALIZED") return "Finalized. Review disputes or administrative lock if needed.";
  return "";
}

type Org = { id: string; name: string; slug: string };
type Event = {
  policy_version: 1; id: string; organization_id: string; title: string; starts_at: string;
  ends_at: string; target_year_levels: number[]; state: string; roster_frozen_at: string | null;
};

type Search = Record<string,string|string[]|undefined>;
export default async function OrganizationEventsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams?: Promise<Search>;
}) {
  const { id } = await params;
  const query = await searchParams ?? {};
  const legacyOffset = entryOffset(query.legacy_page);
  const successorOffset = entryOffset(query.entry_page);
  const obligationOffset = entryOffset(query.obligation_page);
  if (!isUuid(id)) notFound();

  const auth = await getVerifiedSession();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") {
    return <main role="alert" className="p-8 text-center">Events are unavailable. We could not verify your account.</main>;
  }

  let organization: Org | null = null;
  let events: Event[] = [];
  let organizationError = false;
  let eventError = false;
  let legacyTotal = 0;
  let permissionError = false;
  let canManage = false;

  try {
    const supabase = auth.client;
    const org = await supabase.from("organizations").select("id,name,slug")
      .eq("id", id).maybeSingle();
    organizationError = Boolean(org.error);
    if (!organizationError && org.data) {
      organization = org.data as Org;
      const [list, manager] = await Promise.all([
        supabase.from("events").select("id,organization_id,title,starts_at,ends_at,target_year_levels,state,roster_frozen_at,policy_version", { count: "exact" })
          .eq("organization_id", id).eq("policy_version",1).order("starts_at", { ascending: true }).order("id", { ascending: true })
          .range(legacyOffset,legacyOffset+ENTRY_PAGE_SIZE-1),
        supabase.rpc("can_manage_org", { org_id: id }),
      ]);
      eventError = Boolean(list.error) || !Array.isArray(list.data) || typeof list.count !== "number" ||
        !Number.isSafeInteger(list.count) || list.count < 0 ||
        list.data.some(e=>e.policy_version!==1||e.organization_id!==id) ||
        list.data.length!==Math.max(0,Math.min(ENTRY_PAGE_SIZE,list.count-legacyOffset));
      if (!eventError) { events = list.data as Event[]; legacyTotal = list.count!; }
      permissionError = Boolean(manager.error);
      canManage = !permissionError && manager.data === true;
    }
  } catch {
    organizationError = true;
  }
  if (!organizationError && !organization) notFound();
  const identity={client:auth.client,actor:auth.actor,email:auth.email};
  const historical = !organizationError && organization && canManage ? await entryList(id,successorOffset,identity) : null;
  const successor=historical?.actor===auth.actor?historical:null;
  const a2 = !organizationError && organization && canManage ? await obligationList(id,obligationOffset,identity) : null;
  const scopedA2=a2?.actor===auth.actor&&a2.email===auth.email?a2:null;
  const [publicationEligibility, orgSummaryResult] = scopedA2
    ? await Promise.all([
        readPublicationEligibility(identity, id),
        readPopulationSummary(auth.client, id),
      ])
    : [null, null];
  const orgSummary = orgSummaryResult && orgSummaryResult.status === "ok" ? orgSummaryResult.data : null;
  const account = await readAccount(auth);
  const affiliation = account?.affiliations.find(a => a.organization_id === id);
  const canReview = affiliation ? await hasReviewTab(auth, id, affiliation.role, !!account?.student) : false;
  if(!await sameVerifiedSession(auth))return <main role="alert" className="p-8 text-center">Events are unavailable. Account scope changed.</main>;
  const root = `/organizations/${id}/events`;
  const legacyHref = root+`?obligation_page=${obligationOffset/ENTRY_PAGE_SIZE+1}&entry_page=${successorOffset/ENTRY_PAGE_SIZE+1}&legacy_page=`;
  const successorHref = root+`?obligation_page=${obligationOffset/ENTRY_PAGE_SIZE+1}&legacy_page=${legacyOffset/ENTRY_PAGE_SIZE+1}&entry_page=`;
  const obligationHref=root+`?legacy_page=${legacyOffset/ENTRY_PAGE_SIZE+1}&entry_page=${successorOffset/ENTRY_PAGE_SIZE+1}&obligation_page=`;

  return (
    <AppShell org={id} identity={account} userEmail={auth.email} activePath="/events">
      <div className="mx-auto max-w-6xl space-y-6">
        {affiliation ? <OrganizationHeader affiliation={affiliation} current="Events" canReview={canReview} /> :
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href="/events" className="font-medium text-emerald-700 underline dark:text-emerald-400">All event organizations</Link>
          <Link href={`/organizations/${id}`} className="font-medium text-emerald-700 underline dark:text-emerald-400">Organization details</Link>
          <Link href={`/organizations/${id}/reviews`} className="font-medium underline text-dash-secondary">Attendance review</Link>
        </div>}
        {organizationError || !organization ? (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
            Could not load this organization. <Link href={`/organizations/${id}/events`} className="underline">Retry</Link>
          </p>
        ) : (
          <>
            <div>
              <h2 className="dash-title">{affiliation ? "Event management and access" : organization.name + " — Events"}</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                {organization.slug} · Dates and times shown in Philippine time (Asia/Manila).
              </p>
            </div>
            <div className="space-y-6">
              {canManage&&<>
                    <RegisteredCreateForm key={auth.actor+":"+id+":legacy-recovery"} actor={auth.actor}
                      organizationId={id} enabled={false} version={1} recoveryOnly/>

                <Card><CardHeader><CardTitle>Organization events</CardTitle></CardHeader><CardContent className="space-y-4">
                  {scopedA2&&<div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm">Current events appear first. Finalized events remain available below.</p>
                    <Link href="#create-a2" className={primaryAction}>{scopedA2.creation_enabled&&!!scopedA2.population?.length?"Create or recover A2 draft":"Creation status and recovery"}</Link>
                  </div>}
                  {!scopedA2?<p role="status">Events are currently unavailable. Reload to try again.</p>:<>
                    {scopedA2.items.length===0?<p className="text-sm text-dash-muted">No events on this page yet.</p>:<ul aria-label="A2 obligation events" className="divide-y divide-dash-border">
                      {[...scopedA2.items.filter(event=>event.state!=="FINALIZED"),...scopedA2.items.filter(event=>event.state==="FINALIZED")].map(event=>{
                        const frozen = event.roster_frozen_at !== null;
                        const hint = eventNextStep(event.state, frozen);
                        return <li key={event.event_id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-semibold text-foreground">{event.title}</h3>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={stateBadgeVariant(event.state)} dot>{event.state}</Badge>
                            <Badge variant={frozen ? "success" : "outline"}>{frozen ? "Roster frozen" : "Draft roster"}</Badge>
                          </div>
                        </div>
                        <p className="text-sm text-dash-muted">{formatManila(event.starts_at)} – {formatManila(event.ends_at)}</p>
                        {hint && <p className="text-xs font-medium text-dash-muted">{hint}</p>}
                        <nav aria-label={event.title+" management"} className="grid gap-2 sm:flex sm:flex-wrap text-sm">
                          <Link className={event.state==="DRAFT"&&!frozen?primaryAction:eventAction} href={root+"/"+event.event_id+"/checkpoints?policy=2&obligation=2"}>{event.state==="DRAFT"&&!frozen?"View checkpoints and edit draft":"View checkpoints"}</Link>
                          <Link className={eventAction} href={root+"/"+event.event_id+"/roster?policy=2&obligation=2"}>{frozen?"View frozen roster":"Manage roster"}</Link>
                          <Link className={event.state==="OPEN"||event.state==="SYNCING"||event.state==="DRAFT"&&frozen?primaryAction:eventAction} href={root+"/"+event.event_id+"/operations?policy=2&obligation=2"}>Manage Staff &amp; operations</Link>
                        </nav>
                        {event.state==="FINALIZED"&&<nav aria-label={event.title+" administrative actions"} className="grid gap-2 border-t border-dash-border pt-2.5 sm:flex sm:flex-wrap">
                          <Link className={eventAction} href={`/organizations/${id}/reviews/${event.event_id}`}>Review disputes</Link>
                          <Link className={eventAction} href={`/organizations/${id}/reviews/${event.event_id}/lock`}>Administrative lock</Link>
                        </nav>}
                      </li>;})}
                    </ul>}
                    <EntryPager root={obligationHref} offset={obligationOffset} hasNext={obligationOffset+ENTRY_PAGE_SIZE<scopedA2.total} name="A2 events"/>
                    <div id="create-a2" className="scroll-mt-4 border-t border-dash-control pt-4 space-y-3">
                    <h3 className="font-semibold">Create draft event</h3>
                    {(!scopedA2.population||scopedA2.population.length===0)&&<p className="text-sm text-dash-muted">Configure the organization&apos;s roster population before creating a new event.</p>}
                    <RegisteredCreateForm key={scopedA2.actor+":"+id+":a2"} actor={scopedA2.actor} organizationId={id} version={2}
                      population={scopedA2.population} orgSummary={orgSummary} publicationEligibility={publicationEligibility} enabled={scopedA2.creation_enabled&&!!scopedA2.population?.length}/>
                    </div>
                  </>}
                </CardContent></Card>

                <section aria-label="Historical event management" className="space-y-4">
                  <h3 className="text-lg font-semibold">Historical event management</h3>
                <Card>
                  <CardHeader><CardTitle>Registered policy-2 events</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    {!successor ? <p role="alert">Policy-2 event discovery is unavailable. Legacy events remain separate; no fallback creation is available.</p> : <>
                      {successor.items.length===0 ? <p>No registered policy-2 events on this page.</p> :
                        <ul aria-label="Registered policy-2 events" className="divide-y divide-slate-200 dark:divide-slate-800">
                          {successor.items.map(event=><li key={event.event_id} className="space-y-2 py-4">
                            <h3 className="font-semibold">{event.title} <Badge variant="outline">{event.state}</Badge></h3>
                            <p className="text-sm">{formatManila(event.starts_at)} – {formatManila(event.ends_at)} · Years {event.target_year_levels.join(", ")}</p>
                            <nav aria-label={event.title+" management"} className="grid gap-2 sm:flex sm:flex-wrap text-sm">
                              <Link className={event.state==="DRAFT"&&event.roster_frozen_at===null?primaryAction:eventAction} href={root+"/"+event.event_id+"/checkpoints?policy=2"}>{event.state==="DRAFT"&&event.roster_frozen_at===null?"View checkpoints and edit draft":"View checkpoints"}</Link>
                              <Link className={eventAction} href={root+"/"+event.event_id+"/roster?policy=2"}>{event.roster_frozen_at?"View frozen roster":"Manage roster"}</Link>
                              <Link className={event.state==="OPEN"||event.state==="SYNCING"||event.state==="DRAFT"&&event.roster_frozen_at!==null?primaryAction:eventAction} href={root+"/"+event.event_id+"/operations?policy=2"}>Manage Staff &amp; operations</Link>
                            </nav>
                          </li>)}
                        </ul>}
                      <EntryPager root={successorHref} offset={successorOffset} hasNext={successorOffset+ENTRY_PAGE_SIZE<successor.total} name="policy-2 events"/>
                    </>}
                  </CardContent>
                </Card>

                </section>
              </>}
              <Card>
                <CardHeader><CardTitle>Legacy policy-1 events</CardTitle></CardHeader>
                <CardContent>
                  {eventError ? (
                    <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
                      Could not load events. <Link href={`/organizations/${id}/events`} className="underline">Retry</Link>
                    </p>
                  ) : events.length === 0 ? (
                    <p className="text-sm text-slate-600 dark:text-slate-400">No events are visible in this organization. Check with your organization Head about upcoming events.</p>
                  ) : (
                    <ul aria-label="Organization events" className="divide-y divide-slate-200 dark:divide-slate-800">
                      {events.map(event => (
                        <li key={event.id} className="space-y-3 py-5 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-semibold break-words">{event.title}</h3>
                            <Badge variant={event.state === "DRAFT" ? "warning" : "default"}>{event.state}</Badge>
                          </div>
                          <dl className="grid gap-2 text-sm text-slate-600 dark:text-slate-300">
                            <div><dt className="inline font-medium">Starts: </dt><dd className="inline">{formatManila(event.starts_at)}</dd></div>
                            <div><dt className="inline font-medium">Ends: </dt><dd className="inline">{formatManila(event.ends_at)}</dd></div>
                            <div><dt className="inline font-medium">Target years: </dt><dd className="inline">{event.target_year_levels.join(", ")}</dd></div>
                          </dl>
                          <nav aria-label={event.title+" management"} className="grid gap-2 sm:flex sm:flex-wrap">
                          <Link href={`/organizations/${id}/events/${event.id}/checkpoints`}
                            className={eventAction}>
                            View checkpoints
                          </Link>
                          {canManage && (
                            <Link href={`/organizations/${id}/events/${event.id}/roster`}
                              className={eventAction}>
                              Manage roster
                            </Link>
                          )}
                          {canManage && (
                            <Link href={`/organizations/${id}/events/${event.id}/operations`}
                              className={eventAction}>
                              Manage Staff &amp; activation
                            </Link>
                          )}
                          </nav>
                          {canManage && event.state === "DRAFT" && event.roster_frozen_at === null && (
                            <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                              <summary className="cursor-pointer text-sm font-medium text-emerald-700 dark:text-emerald-400">
                                Edit draft
                              </summary>
                              <div className="mt-4"><EditDraftEventForm organizationId={id} event={event} /></div>
                            </details>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!eventError&&<EntryPager root={legacyHref} offset={legacyOffset} hasNext={legacyOffset+ENTRY_PAGE_SIZE<legacyTotal} name="legacy events"/>}
                </CardContent>
              </Card>

            </div>
            {permissionError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
              Could not verify event-management permissions. Create and edit controls are unavailable.
            </p>}
          </>
        )}
      </div>
    </AppShell>
  );
}
