import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { AccountIdentity } from "@/lib/account-identity";
import type { Summary, Schedule } from "@/lib/event-summaries";
import { Icon } from "./icon";
import { Banner } from "./organization";

const timeZone = "Asia/Manila";
const date = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });

export function EventRows({ events, affiliations }: { events: Summary[]; affiliations?: AccountIdentity["affiliations"] }) {
  const names = new Map(affiliations?.map(a => [a.organization_id, a.name]));
  return <ul className="dash-rows">{events.map(e => {
    const start = new Date(e.starts_at), end = new Date(e.ends_at);
    const [month, day, year] = date.format(start).replace(",", "").split(" ");
    const content = <>
      <time className="dash-date" dateTime={e.starts_at}>{month}<b>{day}</b><span className="dash-year">{year}</span></time>
      <span className="dash-event-name">{e.title}
        {affiliations && <small>{names.get(e.organization_id) ?? "Organization name unavailable"}</small>}
        {!affiliations && e.assigned && (
          <small className="mt-1 flex flex-wrap items-center gap-2">
            <Badge variant="info">Assigned to scan</Badge>
            <span>Scanning is done in the HNU DASH Mobile app.</span>
          </small>
        )}
      </span>
      <span className="dash-clock"><Icon name="clock" />{clock.format(start)} – {date.format(start) !== date.format(end) && date.format(end) + " "}{clock.format(end)} PHT</span>
      <span className="dash-pill" data-state={e.state}>{e.state[0] + e.state.slice(1).toLowerCase()}</span>
    </>;
    return <li key={e.event_id} id={affiliations ? undefined : "event-" + e.event_id} tabIndex={affiliations ? undefined : -1}>
      {affiliations ? <a href={`/organizations/${e.organization_id}/schedule#event-${e.event_id}`} className="dash-event">
        {content}<Icon name="chevronRight" />
      </a> : <div className="dash-event">{content}</div>}
    </li>;
  })}</ul>;
}

export function Upcoming({ identity, schedule, home = false }: {
  identity: AccountIdentity; schedule?: Schedule; home?: boolean;
}) {
  const events = schedule?.events ?? [];
  return <section className="dash-panel">
    <div className="dash-heading">
      {home ? <h1>Upcoming events</h1> : <h2>Upcoming events</h2>}
      {home && <Link className="dash-link" href="/events">View all <Icon name="chevronRight" /></Link>}
    </div>
    {(!schedule || schedule.unavailable.length > 0) && <p role="alert" className="px-5 pb-4">
      Some schedules are unavailable. <a className="underline" href={home ? "/" : "/events"}>Retry</a>
    </p>}
    {events.length > 0 ? <EventRows events={home ? events.slice(0, 3) : events} affiliations={identity.affiliations} /> :
      schedule?.unavailable.length === 0 && <p className="px-5 pb-5 text-dash-muted">No upcoming organization events.</p>}
  </section>;
}

export function WorkspaceView({ identity, schedule }: { identity?: AccountIdentity | null; schedule?: Schedule }) {
  if (!identity) return <p role="alert">Account details unavailable. <Link className="underline" href="/">Retry</Link></p>;
  return <>
    {identity.platformAdmin && <section aria-labelledby="admin-workspace" className="mb-8 space-y-4">
      <div>
        <h2 id="admin-workspace" className="dash-title">Administration</h2>
        <p className="text-sm text-dash-muted">Manage the shared institutional roster and organization setup.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Link href="/roster/import" className="dash-panel dash-focus block p-5 hover:bg-dash-elevated">
          <span className="flex items-center gap-2 font-semibold"><Icon name="people"/> Institutional roster <Icon name="chevronRight"/></span>
          <p className="mt-2 text-sm text-dash-muted">Import or update student records once for all organizations.</p>
        </Link>
        <Link href="/organizations" className="dash-panel dash-focus block p-5 hover:bg-dash-elevated">
          <span className="flex items-center gap-2 font-semibold"><Icon name="building"/> Manage organizations <Icon name="chevronRight"/></span>
          <p className="mt-2 text-sm text-dash-muted">Create organizations, configure academic populations and appoint officers.</p>
        </Link>
      </div>
    </section>}
    <Upcoming identity={identity} schedule={schedule} home />
    <div className="dash-heading mt-8"><h2>Organizations</h2><span>{identity.affiliations.length} joined</span></div>
    {identity.affiliations.length === 0 && <p>No active organization affiliations. Check pending Staff invitations in your account.</p>}
    <div className="dash-grid">
      {identity.affiliations.map(a => {
        const count = schedule?.events.filter(e => e.organization_id === a.organization_id).length;
        return <Link className="dash-panel" key={a.organization_id} href={`/organizations/${a.organization_id}/schedule`}>
          <Banner affiliation={a} />
          <span className="dash-footer"><Icon name="calendar" />
            {count === undefined || schedule?.unavailable.includes(a.organization_id) ? "Schedule unavailable" :
              count + " upcoming " + (count === 1 ? "event" : "events")}
            <Icon name="chevronRight" /></span>
        </Link>;
      })}
    </div>
  </>;
}
