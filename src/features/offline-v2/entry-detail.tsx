import { shellIdentity } from "@/lib/account-identity";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { Icon } from "@/components/layout/icon";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { EventFields } from "@/app/organizations/[id]/events/event-form";
import { CheckpointFields } from "@/app/organizations/[id]/events/[eventId]/checkpoints/checkpoint-forms";
import { formatManila } from "@/app/organizations/[id]/events/validation";
import { STAFF_PAGE_SIZE } from "@/lib/pilot-scoped-reads";
import { managedEntry, entryRoster, entryStaff, entryStaffCandidates, canFreeze, scopedPopulation, sameEntryIdentity, readPublicationGrace } from "./entry-server";
import { entryOffset, ENTRY_PAGE_SIZE, organizerContext } from "./entry-contract";
import { RegisteredSetupForm, RegisteredOpenForm, RegisteredAssignForm, EntryPager, RegisteredSetupBoundary } from "./entry-forms";
import { RegisteredOrganizerMount } from "./registered-organizer";
import { OperationsEvidenceProvider, OperationsStateBadge, StaffAccounting, OperationsAssignmentGate, OpeningReadiness } from "./operations-evidence";
import { isObligationEvent, routeObligation, rules } from "./obligation-contract";
import { AudienceFields, AudienceSummary, ObligationRuleFields, RuleSummary } from "./obligation-fields";
import { ObligationPreview } from "./obligation-preview";
import { readPopulationSummary } from "@/lib/institutional-roster";

export type EntryQuery=Record<string,string|string[]|undefined>;
type Section="checkpoints"|"roster"|"operations";
const sectionAction="dash-focus inline-flex min-h-10 items-center justify-center rounded-lg border border-dash-control bg-dash-surface px-3.5 py-2 font-medium text-foreground no-underline hover:bg-dash-elevated";
const selectedSection="dash-focus inline-flex min-h-10 items-center justify-center rounded-lg bg-dash-primary px-3.5 py-2 font-medium text-dash-on-primary no-underline shadow-xs";

function LifecycleStepper({ state, hasCheckpoints, frozen }: { state: string; hasCheckpoints: boolean; frozen: boolean }) {
  const steps = [
    { label: "Draft & checkpoints", done: hasCheckpoints || frozen || state !== "DRAFT", current: state === "DRAFT" && !frozen && !hasCheckpoints },
    { label: "Roster frozen", done: frozen || state !== "DRAFT", current: state === "DRAFT" && hasCheckpoints && !frozen },
    { label: "Open collection", done: state === "SYNCING" || state === "FINALIZED", current: (state === "DRAFT" && frozen) || state === "OPEN" },
    { label: "Syncing", done: state === "FINALIZED", current: state === "SYNCING" },
    { label: "Finalized", done: state === "FINALIZED", current: state === "FINALIZED" },
  ];
  return (
    <ol aria-label="Event lifecycle progress" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {steps.map((step, idx) => (
        <li
          key={step.label}
          aria-current={step.current ? "step" : undefined}
          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
            step.current
              ? "border-2 border-dash-focus bg-dash-brand-soft font-semibold text-dash-brand-text"
              : step.done
                ? "border-dash-success-fg/25 bg-dash-success-bg/70 text-dash-success-fg"
                : "border-dashed border-dash-border bg-dash-surface text-dash-muted"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
              step.current
                ? "border-dash-focus bg-dash-primary text-dash-on-primary"
                : step.done
                  ? "border-dash-success-fg bg-dash-success-fg/15 text-dash-success-fg"
                  : "border-current"
            }`}
          >
            {step.done ? "✓" : idx + 1}
          </span>
          <span className="min-w-0 truncate">
            {step.label}
            <span className="sr-only">
              {step.current ? " (current step)" : step.done ? " (completed)" : " (upcoming)"}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export async function RegisteredEventPage({org,event,email,section,query}:{
  org:string;event:string;email:string;section:Section;query:EntryQuery;
}) {
  const version=routeObligation(query.obligation);
  const found=version===null?null:await managedEntry(org,event,undefined,version);
  const context=found&&(found.email===undefined||found.email===email)?found:null;
  const root="/organizations/"+org+"/events/"+event;
  const d=context?.detail;
  const a2=d&&isObligationEvent(d);
  const [population, orgSummaryResult] = context&&a2&&section==="checkpoints"&&d.capabilities.can_edit
    ? await Promise.all([
        scopedPopulation(context,org),
        readPopulationSummary(context.client, org),
      ])
    : [null, null];
  const orgSummary = orgSummaryResult && orgSummaryResult.status === "ok" ? orgSummaryResult.data : null;
  const publicationGrace=context&&a2&&section==="checkpoints"?await readPublicationGrace(context):null;
  const rosterOffset=entryOffset(query.page);
  const staffOffset=entryOffset(query.staff_page);
  const memberOffset=entryOffset(query.members_page);
  const roster=context&&section==="roster"&&d?.roster_frozen_at ? await entryRoster(context,rosterOffset):null;
  const staff=context&&section==="operations"?await entryStaff(context,staffOffset):null;
  const members=context&&section==="operations"&&d?.capabilities.can_assign&&staff!==null?await entryStaffCandidates(context,memberOffset):null;
  const organizer=d?organizerContext(d):null;
  const href=(part:Section)=>root+"/"+part+"?policy=2"+(version===2?"&obligation=2":"");
  if(context&&!await sameEntryIdentity(context))return <AppShell userEmail={email} activePath="/events"><p role="alert">Event scope changed. Reload and verify your account.</p></AppShell>;
  const scope=d?d.actor_id+":"+d.organization_id+":"+d.event_id+":"+d.role+":"+version:"unavailable";
  return <AppShell org={org} identity={await shellIdentity(email)} userEmail={email} activePath="/events">
    <OperationsEvidenceProvider key={scope+":"+section} eventId={d?.event_id??null} initialState={d?.state??null}>
    <div className="mx-auto max-w-6xl space-y-6" key={scope}>
      <Link className="dash-link -ml-2 text-sm" href={"/organizations/"+org+"/events"}><Icon name="back" />Back to organization events</Link>
      {!d?<p role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-4 py-3 text-sm text-dash-error-fg">Registered policy-2 event is unavailable or access is denied. <Link href={href(section)} className="font-semibold underline">Retry scoped read</Link></p>:<>
        <div className="space-y-3">
          <h2 className="dash-title">{d.title} — {section}</h2>
          <div className="flex flex-wrap gap-2"><Badge variant="outline">Policy 2</Badge><Badge variant="outline">Obligation version {version}</Badge>{section==="operations"&&organizer?<OperationsStateBadge initial={d.state} eventId={d.event_id}/>:<Badge variant={d.state==="DRAFT"?"warning":d.state==="OPEN"?"success":d.state==="SYNCING"?"info":"default"} dot>{d.state}</Badge>}
            <Badge variant={d.roster_frozen_at?"success":"outline"}>{d.roster_frozen_at?"Frozen roster":"Roster not frozen"}</Badge></div>
          <p className="text-sm text-dash-muted">{formatManila(d.starts_at)} – {formatManila(d.ends_at)} (Asia/Manila) {isObligationEvent(d)?" · Category-based audience":" · Years "+d.target_year_levels.join(", ")}</p>
          {isObligationEvent(d)&&<AudienceSummary value={d.audience}/>}
          <LifecycleStepper state={d.state} hasCheckpoints={d.checkpoints.length > 0} frozen={d.roster_frozen_at !== null} />
          <nav aria-label="Policy-2 event management" className="grid gap-2 pt-1 sm:flex sm:flex-wrap text-sm">
            <Link href={href("checkpoints")} className={section==="checkpoints"?selectedSection:sectionAction} aria-current={section==="checkpoints"?"page":undefined}>Event configuration &amp; checkpoints</Link>
            <Link href={href("roster")} className={section==="roster"?selectedSection:sectionAction} aria-current={section==="roster"?"page":undefined}>Manage roster</Link>
            <Link href={href("operations")} className={section==="operations"?selectedSection:sectionAction} aria-current={section==="operations"?"page":undefined}>Staff &amp; operations</Link>
          </nav>
          {d.state==="DRAFT"&&(d.roster_frozen_at||d.capabilities.can_edit)&&<div className="rounded-xl border border-dash-focus/30 bg-dash-brand-soft/45 p-4 text-sm">
            <p className="font-semibold text-foreground">Next step</p>
            {d.roster_frozen_at?<p className="mt-1 text-foreground">Roster frozen. <Link href={href("operations")} className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">Review Staff and opening readiness</Link>.</p>:
              d.checkpoints.length===0?<p className="mt-1 text-foreground"><Link href={href("checkpoints")+"#create-checkpoint"} className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">Configure the checkpoints</Link> before preparing the roster.</p>:
              <p className="mt-1 text-foreground"><Link href={href("roster")} className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">Review and prepare the event roster</Link> after checking the audience and checkpoint rules. Freezing is irreversible.</p>}
          </div>}
        </div>
        <RegisteredSetupBoundary key={scope+":"+section} event={d} publicationGrace={publicationGrace?.status==="available"?publicationGrace.config:null} reloadHref={section==="operations"?href("operations"):undefined}>
        {section==="checkpoints"&&<>
          {d.capabilities.can_edit&&<Card><CardHeader><CardTitle>Edit draft</CardTitle></CardHeader><CardContent>
            {isObligationEvent(d)&&(!population||population.length===0)?<p role="alert">Organization population unavailable or empty. Configure it before editing the A2 audience.</p>:<RegisteredSetupForm event={d} kind="edit" label="Save draft changes">
              <EventFields key={JSON.stringify([d.title,d.starts_at,d.ends_at,isObligationEvent(d)?d.audience:d.target_year_levels])} includeYears={!isObligationEvent(d)} event={{id:d.event_id,title:d.title,starts_at:d.starts_at,ends_at:d.ends_at,...(!isObligationEvent(d)?{target_year_levels:d.target_year_levels}:{})}}/>
              {isObligationEvent(d)&&population&&<AudienceFields key={JSON.stringify([population,d.audience])} population={population} value={d.audience} orgSummary={orgSummary}/>}
            </RegisteredSetupForm>}
          </CardContent></Card>}
          {a2&&<Card><CardHeader><CardTitle>Publication grace</CardTitle></CardHeader><CardContent className="space-y-3">
            <p>For enrolled A2 events, the Backend publishes original attendance at finalization. The dispute submission deadline uses this many elapsed 24-hour days. Finalization alone is not proof of publication or administrative lock.</p>
            {publicationGrace?.status==="available"?<>
              <p>Backend grace: {publicationGrace.config.grace_days} days · Revision {publicationGrace.config.revision}</p>
              {d.capabilities.can_edit&&d.state==="DRAFT"&&d.roster_frozen_at===null?<RegisteredSetupForm event={d} kind="publication-grace" label="Save publication grace">
                <label className="block text-sm">Grace days (7–30)<input type="number" key={publicationGrace.config.revision} name="grace_days" min={7} max={30} step={1} required defaultValue={publicationGrace.config.grace_days} className="block rounded-lg border border-dash-control bg-dash-surface px-3 py-2"/></label>
                <input type="hidden" name="grace_revision" value={publicationGrace.config.revision}/>
                <p>Changing grace invalidates previously reviewed obligation preview tokens. Refresh and review before freezing.</p>
              </RegisteredSetupForm>:<p>Publication configuration is read-only in the current event state.</p>}
            </>:<p role="status">Publication configuration is unavailable for this event or account. No configuration is assumed or editable.</p>}
          </CardContent></Card>}
          <Card><CardHeader><CardTitle>Event checkpoints</CardTitle>
            {d.capabilities.can_edit&&(!a2||d.checkpoints.length<64)&&<Link href="#create-checkpoint" className={sectionAction+" self-start"}>Add a checkpoint</Link>}
          </CardHeader><CardContent className="space-y-4">
            {d.checkpoints.length===0&&<p>No checkpoints configured yet.</p>}
            {!d.capabilities.can_edit&&<p>Checkpoint configuration is locked or unavailable.</p>}
            {d.checkpoints.map(point=>{
              const checkpoint={...point,id:point.checkpoint_id,event_id:d.event_id};
              return <article key={point.checkpoint_id} className="space-y-3 border-b border-slate-200 py-3 dark:border-slate-800">
                <h3 className="font-medium">{point.label} <Badge variant="outline">{point.direction}</Badge></h3>
                <p>{formatManila(point.opens_at)} – {formatManila(point.closes_at)} · Sort order {point.sort_order}</p>
                {a2&&rules(point)&&<RuleSummary point={rules(point)!}/> }
                {d.capabilities.can_edit&&<>
                  <details className="rounded-lg border border-dash-control p-3"><summary className="cursor-pointer min-h-11 py-3 text-sm font-semibold">Edit checkpoint {point.label}</summary>
                    <RegisteredSetupForm event={d} kind="update-checkpoint" checkpointId={point.checkpoint_id} label={"Save checkpoint "+point.label}>
                      <CheckpointFields key={JSON.stringify(point)} checkpoint={checkpoint} window={d} successor/>
                      {a2&&<ObligationRuleFields key={JSON.stringify(rules(point))} value={rules(point)??undefined}/> }
                    </RegisteredSetupForm>
                  </details>
                  <details className="rounded-lg border border-dash-control px-3">
                    <summary className="cursor-pointer min-h-11 py-3 text-sm text-dash-error-fg">Permanent deletion options</summary>
                  <RegisteredSetupForm event={d} kind="delete-checkpoint" checkpointId={point.checkpoint_id} label={"Delete checkpoint "+point.label} variant="danger">
                    <label className="flex gap-2"><input type="checkbox" name="confirm_delete" value="yes" required/> I confirm permanent deletion of this unfrozen checkpoint.</label>
                  </RegisteredSetupForm>
                  </details>
                </>}
              </article>;
            })}
            {d.capabilities.can_edit&&(!a2||d.checkpoints.length<64)&&<div id="create-checkpoint" className="scroll-mt-4 rounded-lg border border-dash-control p-4 space-y-3"><h3 className="font-semibold">Add a checkpoint</h3><RegisteredSetupForm event={d} kind="create-checkpoint" label="Create checkpoint">
              <CheckpointFields window={d} successor/>
              {a2&&<ObligationRuleFields/>}
            </RegisteredSetupForm></div>}
          </CardContent></Card>
        </>}
        {section==="roster"&&<Card><CardHeader><CardTitle>{d.roster_frozen_at?"Frozen event roster":"Roster setup"}</CardTitle></CardHeader><CardContent className="space-y-4">
          <p>Configured checkpoints: {d.checkpoints.length}. {isObligationEvent(d)?(d.roster_frozen_at?"Category-based frozen obligations.":"Category-based obligations; roster not frozen."):"Target years: "+d.target_year_levels.join(", ")+ "."}</p>
          {d.roster_frozen_at?<><p>Frozen at {formatManila(d.roster_frozen_at)} · {d.roster_count} entries.</p>
            {!roster?<p role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg">Frozen roster page unavailable. Reload to verify the scoped snapshot.</p>:<>
              {roster.items.length===0?<p className="text-sm text-dash-muted">No rows on this page.</p>:<div className="overflow-x-auto rounded-lg border border-dash-border">
                <table className="w-full min-w-[36rem] text-left text-sm"><caption className="sr-only">Frozen event roster page</caption>
                  <thead className="bg-dash-elevated text-xs uppercase tracking-wide text-dash-muted"><tr><th scope="col" className="px-3.5 py-2.5 font-semibold">Student ID</th><th scope="col" className="px-3.5 py-2.5 font-semibold">Name</th><th scope="col" className="px-3.5 py-2.5 font-semibold">Program</th><th scope="col" className="px-3.5 py-2.5 font-semibold">Year</th>{a2&&<th scope="col" className="px-3.5 py-2.5 font-semibold">Category</th>}</tr></thead>
                  <tbody className="divide-y divide-dash-border bg-dash-surface">{roster.items.map(row=><tr key={row.student_id}><td className="px-3.5 py-2.5 font-mono text-xs tabular-nums sm:text-sm">{row.student_id}</td><td className="px-3.5 py-2.5 font-medium">{row.student_name}</td><td className="px-3.5 py-2.5">{row.program_code}</td><td className="px-3.5 py-2.5 tabular-nums">{row.year_level}</td>{a2&&<td className="px-3.5 py-2.5 capitalize">{row.category}</td>}</tr>)}</tbody>
                </table>
              </div>}
              <EntryPager root={href("roster")+"&page="} offset={rosterOffset} hasNext={rosterOffset+ENTRY_PAGE_SIZE<roster.total} name="roster"/>
            </>}
          </>:isObligationEvent(d)?(d.capabilities.can_edit?<ObligationPreview key={scope} event={d}/>:<p role="status">Preview and freeze are unavailable.</p>):<>
            <p>Eligible students cannot be previewed. Backend verifies the active BSIT roster at freeze time.</p>
            {canFreeze(d)?<RegisteredSetupForm event={d} kind="freeze" label="Freeze roster permanently" variant="danger">
              <p>Freezing is irreversible, locks event configuration and checkpoints, and does not open the event.</p>
              <label className="flex gap-2"><input type="checkbox" name="confirm_freeze" value="yes" required/> I checked the event details and confirm freezing the roster.</label>
            </RegisteredSetupForm>:<p role="status">Freezing unavailable until this is an editable draft with valid checkpoints.</p>}
          </>}
        </CardContent></Card>}
        {section==="operations"&&<>
          <Card><CardHeader><CardTitle>Event opening readiness</CardTitle></CardHeader><CardContent className="space-y-3">
            <OpeningReadiness event={d} checkpointsHref={href("checkpoints")} rosterHref={href("roster")} organizerAvailable={!!organizer}/>
            {d.opened_at&&<p className="text-sm">Opened at: {formatManila(d.opened_at)}</p>}
            {d.capabilities.can_open&&<RegisteredOpenForm key={scope+":"+d.prepared_assignment_count} event={d}/>}
            <details className="text-sm"><summary className="cursor-pointer min-h-11 py-3 font-medium">Staff and Head workflow</summary>
              <p>Staff collect while OPEN. Head closes collection. Staff upload during SYNCING before the deadline and seal; eligible completion can still occur after the deadline or seal. Head seals, reconciles and finalizes when permitted{a2?"; enrolled A2 events publish at finalization":""}.</p>
              <p>Preparation is not proof of scanning, evidence completeness or synchronization.</p>
            </details>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Attendance Staff and preparation history</CardTitle></CardHeader><CardContent className="space-y-4">
            {!staff?<p role="alert">Scoped Staff assignment history unavailable. Reload before changing assignments.</p>:<>
              {staff.length===0?<p>No staff assignments on this page. Assign staff before they prepare their devices for this event.</p>:<ul aria-label="Staff assignment periods" className="space-y-4">
                {staff.map(row=><li key={row.assignment_id} className="space-y-2 border-b pb-3">
                  <p className="break-all font-mono">{row.staff_user_id}</p>
                  <p>Assignment {row.assignment_id} · {row.revoked_at?"Revoked "+formatManila(row.revoked_at):"Unrevoked period"} · Assigned {formatManila(row.assigned_at)}</p>
                  <p>{row.preparation_id?"Prepared at "+formatManila(row.issued_at!):"No preparation for this period"}. <StaffAccounting initial={row} eventId={d.event_id}/></p>
                  {!row.revoked_at&&<details className="rounded-lg border border-dash-control px-3"><summary className="cursor-pointer min-h-11 py-3 text-sm text-dash-error-fg">Revocation options</summary><RegisteredSetupForm event={d} kind="revoke" assignmentId={row.assignment_id} staffOffset={staffOffset}
                    label={"Revoke Staff assignment "+row.assignment_id} variant="danger">
                    <label className="flex gap-2"><input type="checkbox" name="confirm_revoke" value="yes" required/> Confirm revocation of this exact assignment. Unsynchronized evidence must be preserved and escalated, not reattributed.</label>
                  </RegisteredSetupForm></details>}
                </li>)}
              </ul>}
              <EntryPager root={href("operations")+"&members_page="+(memberOffset/ENTRY_PAGE_SIZE+1)+"&staff_page="} offset={staffOffset}
                hasNext={staff.length===ENTRY_PAGE_SIZE} name="Staff history"/>
            </>}
            {d.capabilities.can_assign&&staff!==null&&<OperationsAssignmentGate eventId={d.event_id} initial={d.state} canAssign={d.capabilities.can_assign} reloadHref={href("operations")}>
              {members===null?<p role="alert">Eligible membership listing unavailable.</p>:<>
                {members.length===0?<p>No eligible Staff candidates on this authorized page.</p>:<RegisteredAssignForm event={d} candidates={members} offset={memberOffset}/>}
                <EntryPager root={href("operations")+"&staff_page="+(staffOffset/ENTRY_PAGE_SIZE+1)+"&members_page="} offset={memberOffset}
                  hasNext={members.length===STAFF_PAGE_SIZE} name="Staff candidates"/>
                {memberOffset>0&&<Link className="underline" href={href("operations")}>Return to first Staff candidate page</Link>}
                <p className="text-sm">Eligibility can change between pages. Review current assignments before retrying an unconfirmed assignment.</p>
              </>}
            </OperationsAssignmentGate>}
          </CardContent></Card>
          {organizer?<div id="organizer" className="scroll-mt-4"><RegisteredOrganizerMount key={scope+":"+organizer.starts_at+":"+organizer.ends_at} context={organizer}/></div>:
            d.state!=="DRAFT"?<p role="alert">Organizer context unavailable. No successor operations are enabled.</p>:
            <p>Organizer closure and reconciliation become available after opening.</p>}
        </>}
        </RegisteredSetupBoundary>
      </>}
    </div>
    </OperationsEvidenceProvider>
  </AppShell>;
}
