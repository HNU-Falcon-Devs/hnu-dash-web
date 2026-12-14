import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { EventFields } from "@/app/organizations/[id]/events/event-form";
import { CheckpointFields } from "@/app/organizations/[id]/events/[eventId]/checkpoints/checkpoint-forms";
import { formatManila } from "@/app/organizations/[id]/events/validation";
import { uuid } from "./contract";
import { managedEntry, entryRoster, entryStaff, canFreeze, scopedPopulation, sameEntryIdentity, readPublicationGrace } from "./entry-server";
import { entryOffset, ENTRY_PAGE_SIZE, organizerContext } from "./entry-contract";
import { RegisteredSetupForm, RegisteredOpenForm, RegisteredAssignForm, EntryPager, RegisteredSetupBoundary } from "./entry-forms";
import { RegisteredOrganizerMount } from "./registered-organizer";
import { OperationsEvidenceProvider, OperationsStateBadge, StaffAccounting } from "./operations-evidence";
import { isObligationEvent, routeObligation, rules } from "./obligation-contract";
import { AudienceFields, AudienceSummary, ObligationRuleFields, RuleSummary } from "./obligation-fields";
import { ObligationPreview } from "./obligation-preview";

export type EntryQuery=Record<string,string|string[]|undefined>;
type Section="checkpoints"|"roster"|"operations";

export async function RegisteredEventPage({org,event,email,section,query}:{
  org:string;event:string;email:string;section:Section;query:EntryQuery;
}) {
  const version=routeObligation(query.obligation);
  const found=version===null?null:await managedEntry(org,event,undefined,version);
  const context=found&&(found.email===undefined||found.email===email)?found:null;
  const root="/organizations/"+org+"/events/"+event;
  const d=context?.detail;
  const a2=d&&isObligationEvent(d);
  const population=context&&a2&&section==="checkpoints"&&d.capabilities.can_edit?await scopedPopulation(context,org):null;
  const publicationGrace=context&&a2&&section==="checkpoints"?await readPublicationGrace(context):null;
  const rosterOffset=entryOffset(query.page);
  const staffOffset=entryOffset(query.staff_page);
  const memberOffset=entryOffset(query.members_page);
  const roster=context&&section==="roster"&&d?.roster_frozen_at ? await entryRoster(context,rosterOffset):null;
  const staff=context&&section==="operations"?await entryStaff(context,staffOffset):null;
  let members:{user_id:string}[]|null=null, memberTotal=0;
  if(context&&section==="operations"&&d?.capabilities.can_assign) {
    try {
      const response=await context.client.from("organization_memberships").select("user_id",{count:"exact"})
        .eq("organization_id",org).eq("role","staff").eq("active",true)
        .order("user_id",{ascending:true}).range(memberOffset,memberOffset+ENTRY_PAGE_SIZE-1);
      if(!response.error&&Array.isArray(response.data)&&typeof response.count==="number"&&
        Number.isSafeInteger(response.count)&&response.count>=0&&
        response.data.length===Math.max(0,Math.min(ENTRY_PAGE_SIZE,response.count-memberOffset))&&
        response.data.every(x=>uuid(x.user_id))) {
        members=response.data as {user_id:string}[];memberTotal=response.count;
      }
    } catch { /* unavailable, never an empty successful list */ }
  }
  const organizer=d?organizerContext(d):null;
  const href=(part:Section)=>root+"/"+part+"?policy=2"+(version===2?"&obligation=2":"");
  if(context&&!await sameEntryIdentity(context))return <AppShell userEmail={email} activePath="/events"><p role="alert">Event scope changed. Reload and verify your account.</p></AppShell>;
  const scope=d?d.actor_id+":"+d.organization_id+":"+d.event_id+":"+d.role+":"+version:"unavailable";
  return <AppShell userEmail={email} activePath="/events">
    <OperationsEvidenceProvider key={scope+":"+section}>
    <div className="mx-auto max-w-6xl space-y-6" key={scope}>
      <Link className="text-sm font-medium text-emerald-700 underline dark:text-emerald-400" href={"/organizations/"+org+"/events"}>Back to organization events</Link>
      {!d?<p role="alert">Registered policy-2 event is unavailable or access is denied. <Link href={href(section)} className="underline">Retry scoped read</Link></p>:<>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{d.title} — {section}</h2>
          <div className="flex flex-wrap gap-2"><Badge variant="outline">Policy 2</Badge><Badge variant="outline">Obligation version {version}</Badge>{section==="operations"&&organizer?<OperationsStateBadge initial={d.state} eventId={d.event_id}/>:<Badge variant={d.state==="DRAFT"?"warning":"default"}>{d.state}</Badge>}
            <Badge variant={d.roster_frozen_at?"success":"outline"}>{d.roster_frozen_at?"Frozen roster":"Roster not frozen"}</Badge></div>
          <p>{formatManila(d.starts_at)} – {formatManila(d.ends_at)} (Asia/Manila) {isObligationEvent(d)?" · Category-based audience":" · Years "+d.target_year_levels.join(", ")}</p>
          {isObligationEvent(d)&&<AudienceSummary value={d.audience}/>}
          <nav aria-label="Policy-2 event management" className="flex flex-wrap gap-4 text-sm">
            <Link href={href("checkpoints")} className="underline" aria-current={section==="checkpoints"?"page":undefined}>Event configuration &amp; checkpoints</Link>
            <Link href={href("roster")} className="underline" aria-current={section==="roster"?"page":undefined}>Manage roster</Link>
            <Link href={href("operations")} className="underline" aria-current={section==="operations"?"page":undefined}>Staff &amp; operations</Link>
          </nav>
        </div>
        <RegisteredSetupBoundary key={scope+":"+section} event={d}>
        {section==="checkpoints"&&<>
          {d.capabilities.can_edit&&<Card><CardHeader><CardTitle>Edit draft</CardTitle></CardHeader><CardContent>
            {isObligationEvent(d)&&(!population||population.length===0)?<p role="alert">Organization population unavailable or empty. Configure it before editing the A2 audience.</p>:<RegisteredSetupForm event={d} kind="edit" label="Save draft changes">
              <EventFields includeYears={!isObligationEvent(d)} event={{id:d.event_id,title:d.title,starts_at:d.starts_at,ends_at:d.ends_at,...(!isObligationEvent(d)?{target_year_levels:d.target_year_levels}:{})}}/>
              {isObligationEvent(d)&&population&&<AudienceFields population={population} value={d.audience}/>}
            </RegisteredSetupForm>}
          </CardContent></Card>}
          {a2&&<Card><CardHeader><CardTitle>Publication grace</CardTitle></CardHeader><CardContent className="space-y-3">
            <p>For enrolled A2 events, the Backend publishes original attendance at finalization. The dispute submission deadline uses this many elapsed 24-hour days. Finalization alone is not proof of publication or administrative lock.</p>
            {publicationGrace?.status==="available"?<>
              <p>Backend grace: {publicationGrace.config.grace_days} days · Revision {publicationGrace.config.revision}</p>
              {d.capabilities.can_edit&&d.state==="DRAFT"&&d.roster_frozen_at===null?<RegisteredSetupForm event={d} kind="publication-grace" label="Save publication grace">
                <label className="block text-sm">Grace days (7–30)<input type="number" name="grace_days" min={7} max={30} step={1} required defaultValue={publicationGrace.config.grace_days} className="block rounded-lg border border-dash-control bg-dash-surface px-3 py-2"/></label>
                <input type="hidden" name="grace_revision" value={publicationGrace.config.revision}/>
                <p>Changing grace invalidates previously reviewed obligation preview tokens. Refresh and review before freezing.</p>
              </RegisteredSetupForm>:<p>Publication configuration is read-only in the current event state.</p>}
            </>:<p role="status">Publication configuration is unavailable for this event or account. No configuration is assumed or editable.</p>}
          </CardContent></Card>}
          <Card><CardHeader><CardTitle>Event checkpoints</CardTitle></CardHeader><CardContent className="space-y-4">
            {d.checkpoints.length===0&&<p>No checkpoints configured yet.</p>}
            {!d.capabilities.can_edit&&<p>Checkpoint configuration is locked or unavailable.</p>}
            {d.checkpoints.map(point=>{
              const checkpoint={...point,id:point.checkpoint_id,event_id:d.event_id};
              return <article key={point.checkpoint_id} className="space-y-3 border-b border-slate-200 py-3 dark:border-slate-800">
                <h3 className="font-medium">{point.label} <Badge variant="outline">{point.direction}</Badge></h3>
                <p>{formatManila(point.opens_at)} – {formatManila(point.closes_at)} · Sort order {point.sort_order}</p>
                {a2&&rules(point)&&<RuleSummary point={rules(point)!}/> }
                {d.capabilities.can_edit&&<>
                  <details><summary className="cursor-pointer text-sm underline">Edit checkpoint {point.label}</summary>
                    <RegisteredSetupForm event={d} kind="update-checkpoint" checkpointId={point.checkpoint_id} label={"Save checkpoint "+point.label}>
                      <CheckpointFields checkpoint={checkpoint} window={d} successor/>
                      {a2&&<ObligationRuleFields value={rules(point)??undefined}/> }
                    </RegisteredSetupForm>
                  </details>
                  <RegisteredSetupForm event={d} kind="delete-checkpoint" checkpointId={point.checkpoint_id} label={"Delete checkpoint "+point.label} variant="danger">
                    <label className="flex gap-2"><input type="checkbox" name="confirm_delete" value="yes" required/> I confirm permanent deletion of this unfrozen checkpoint.</label>
                  </RegisteredSetupForm>
                </>}
              </article>;
            })}
            {d.capabilities.can_edit&&(!a2||d.checkpoints.length<64)&&<RegisteredSetupForm event={d} kind="create-checkpoint" label="Create checkpoint">
              <CheckpointFields window={d} successor/>
              {a2&&<ObligationRuleFields/>}
            </RegisteredSetupForm>}
          </CardContent></Card>
        </>}
        {section==="roster"&&<Card><CardHeader><CardTitle>Frozen event roster</CardTitle></CardHeader><CardContent className="space-y-4">
          <p>Configured checkpoints: {d.checkpoints.length}. {isObligationEvent(d)?"Category-based frozen obligations.":"Target years: "+d.target_year_levels.join(", ")+ "."}</p>
          {d.roster_frozen_at?<><p>Frozen at {formatManila(d.roster_frozen_at)} · {d.roster_count} entries.</p>
            {!roster?<p role="alert">Frozen roster page unavailable. Reload to verify the scoped snapshot.</p>:<>
              {roster.items.length===0?<p>No rows on this page.</p>:<div className="overflow-x-auto">
                <table className="w-full text-left text-sm"><caption className="sr-only">Frozen event roster page</caption>
                  <thead><tr><th scope="col">Student ID</th><th scope="col">Name</th><th scope="col">Program</th><th scope="col">Year</th>{a2&&<th scope="col">Category</th>}</tr></thead>
                  <tbody>{roster.items.map(row=><tr key={row.student_id}><td>{row.student_id}</td><td>{row.student_name}</td><td>{row.program_code}</td><td>{row.year_level}</td>{a2&&<td>{row.category}</td>}</tr>)}</tbody>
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
            {organizer&&<p>Setup counts below are from page load. Current lifecycle and reconciliation are in organizer evidence.</p>}
            <p>Frozen roster entries: {d.roster_count??"Not frozen"}. Configured checkpoints: {d.checkpoints.length}.</p>
            <p>Effective active Staff assignments: {d.active_assignment_count}; effective prepared Staff assignments: {d.prepared_assignment_count}.</p>
            <p>Preparation is not proof of scanning, evidence completeness or synchronization. Frozen DRAFT events may be prepared before opening.</p>
            <p>Workflow: Staff collect while OPEN → Head closes collection → Staff upload during SYNCING before the deadline and seal → Staff complete when eligible (completion can still occur after the deadline or seal during SYNCING) → Head seals, reconciles and finalizes when permitted{a2?"; enrolled A2 events publish at finalization":""}. Load current organizer evidence below before taking action.</p>
            {d.opened_at&&<p>Opened at: {formatManila(d.opened_at)}</p>}
            {d.capabilities.can_open?<RegisteredOpenForm key={scope+":"+d.prepared_assignment_count} event={d}/>:<p>Opening is unavailable in the current state or setup.</p>}
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Attendance Staff and preparation history</CardTitle></CardHeader><CardContent className="space-y-4">
            {!staff?<p role="alert">Scoped Staff assignment history unavailable. Reload before changing assignments.</p>:<>
              {staff.length===0?<p>No assignment periods on this page.</p>:<ul aria-label="Staff assignment periods" className="space-y-4">
                {staff.map(row=><li key={row.assignment_id} className="space-y-2 border-b pb-3">
                  <p className="break-all font-mono">{row.staff_user_id}</p>
                  <p>Assignment {row.assignment_id} · {row.revoked_at?"Revoked "+formatManila(row.revoked_at):"Unrevoked period"} · Assigned {formatManila(row.assigned_at)}</p>
                  <p>{row.preparation_id?"Prepared at "+formatManila(row.issued_at!):"No preparation for this period"}. <StaffAccounting initial={row} eventId={d.event_id}/></p>
                  {!row.revoked_at&&<RegisteredSetupForm event={d} kind="revoke" assignmentId={row.assignment_id} staffOffset={staffOffset}
                    label={"Revoke Staff assignment "+row.assignment_id} variant="danger">
                    <label className="flex gap-2"><input type="checkbox" name="confirm_revoke" value="yes" required/> Confirm revocation of this exact assignment. Unsynchronized evidence must be preserved and escalated, not reattributed.</label>
                  </RegisteredSetupForm>}
                </li>)}
              </ul>}
              <EntryPager root={href("operations")+"&members_page="+(memberOffset/ENTRY_PAGE_SIZE+1)+"&staff_page="} offset={staffOffset}
                hasNext={staff.length===ENTRY_PAGE_SIZE} name="Staff history"/>
            </>}
            {d.capabilities.can_assign&&staff!==null&&<>
              {members===null?<p role="alert">Eligible membership listing unavailable.</p>:<>
                {members.length===0?<p>No active Staff membership candidates on this page.</p>:<RegisteredAssignForm event={d} candidates={members}/>}
                <EntryPager root={href("operations")+"&staff_page="+(staffOffset/ENTRY_PAGE_SIZE+1)+"&members_page="} offset={memberOffset}
                  hasNext={memberOffset+ENTRY_PAGE_SIZE<memberTotal} name="Staff candidates"/>
              </>}
            </>}
          </CardContent></Card>
          {organizer?<RegisteredOrganizerMount key={scope+":"+organizer.starts_at+":"+organizer.ends_at} context={organizer}/>:
            d.state!=="DRAFT"?<p role="alert">Organizer context unavailable. No successor operations are enabled.</p>:
            <p>Organizer closure and reconciliation become available after opening.</p>}
        </>}
        </RegisteredSetupBoundary>
      </>}
    </div>
    </OperationsEvidenceProvider>
  </AppShell>;
}
