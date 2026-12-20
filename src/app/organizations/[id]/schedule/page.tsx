import { hasReviewTab } from "@/features/attendance-review/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { OrganizationHeader } from "@/components/layout/organization";
import { EventRows } from "@/components/layout/workspace-view";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { readAccount } from "@/lib/account-identity";
import { readSchedule, type Summary } from "@/lib/event-summaries";
import { isUuid } from "../validation";

export const dynamic = "force-dynamic";

function groups(events: Summary[]) {
  const now = Date.now();
  const months = new Map<string, Summary[]>();
  const past: Summary[] = [];
  const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
  for (const event of events) {
    if (Date.parse(event.ends_at) < now || event.state === "FINALIZED" || event.state === "LOCKED") {
      past.push(event);
      continue;
    }
    const key = month.format(new Date(event.starts_at));
    if (!months.has(key)) months.set(key, []);
    months.get(key)!.push(event);
  }
  if (past.length) months.set("Past events", past.reverse());
  return Array.from(months);
}

export default async function SchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.toLowerCase();
  if (!isUuid(id)) notFound();
  const auth = await getVerifiedSession();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") return <main role="alert">Could not verify your account.</main>;
  const identity = await readAccount(auth);
  const affiliation = identity?.affiliations.find(a => a.organization_id === id);
  const [canReview, schedule, manager] = await Promise.all([
    affiliation ? hasReviewTab(auth, id, affiliation.role, !!identity?.student) : false,
    affiliation ? readSchedule(auth.client, [affiliation]) : null,
    auth.client.rpc("can_manage_org", { org_id: id }).then(({ data, error }) => !error && data === true, () => false),
  ]);
  if (!await sameVerifiedSession(auth)) return <main role="alert">Account scope changed. Return to <Link href="/">Home</Link>.</main>;
  const root = "/organizations/" + id;
  const sections = groups(schedule?.events ?? []);
  return <AppShell userEmail={auth.email} identity={identity} org={id} activePath="/events">
    {affiliation && <OrganizationHeader affiliation={affiliation} canReview={canReview} current="Events" />}
    <div className="dash-heading mt-5">
      <h2>{sections[0]?.[0] ?? "Events"}</h2>
      <Link className={manager ? "dash-action" : "dash-link"} href={root + "/events"}>
        {manager ? "Manage events" : "Event access"}
      </Link>
    </div>
    {!schedule || schedule.unavailable.length > 0 ?
      <p role="alert">Schedule unavailable. Check your membership or <a className="underline" href={root + "/schedule"}>retry</a>.</p> :
      sections.length === 0 ? <p>No events in this organization.</p> :
      sections.map(([label, events], index) => <section key={label}>
        {index > 0 && <div className="dash-heading mt-6"><h2>{label}</h2></div>}
        <div className="dash-panel"><EventRows events={events} /></div>
      </section>)}
  </AppShell>;
}
