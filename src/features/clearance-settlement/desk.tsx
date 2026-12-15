"use client";
import { useRef,useState,type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/card";
import { formatManila } from "@/app/organizations/[id]/events/validation";
import { centavos } from "@/features/student-attendance/contract";
import { STAFF_PAGE_SIZE,staffLabel } from "@/lib/pilot-scoped-reads";
import { loadSeason,loadSchedule,loadMembers,loadDesignationCandidates,loadGrant,loadEvents,loadParticipants,loadClearance,loadSettlement } from "./actions";
import { eligible,period,PAGE,type Season,type Schedule,type OfficerSettlement } from "./contract";
import { keyFor,type Choice,type Kind,type Fences,type Values } from "./intent";
import { ClearanceRecovery,trackedRead } from "./recovery";
import { Corrections } from "./history";

type Binding={actor:string;linked:string|null};
type Org={id:string;name:string;role:"leader"|"staff"};
type Choose=(v:Choice|null)=>void;
type Mode="season"|"schedule"|"grant"|"clearance"|"settlement";
const field="block w-full rounded border border-dash-control bg-dash-surface p-2 dash-focus";
const date=(v:string)=>formatManila(v)+" (Asia/Manila)";
const choose=(label:string,kind:Kind,f:Fences,values:Values):Choice=>({label,draft:{kind,f},values});
function useRead(clear:()=>void){
  const [busy,setBusy]=useState(false),[error,setError]=useState(false);
  const guard=useRef(false);
  async function run<T>(read:()=>Promise<T|null>,apply:(v:T)=>void){
    if(guard.current)return;
    guard.current=true;setBusy(true);setError(false);clear();
    try{const result=await read();if(result===null)setError(true);else apply(result);}
    catch{setError(true);}
    finally{guard.current=false;setBusy(false);}
  }
  return {busy,error,run};
}
function Panel({title,children,error,busy}:{title:string;children:ReactNode;error:boolean;busy:boolean}){
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent className="space-y-4" aria-busy={busy}>
    {error&&<p role="alert">Current scope or data unavailable. No absence of records or permission is assumed. Refresh the selection.</p>}
    <fieldset disabled={busy} className="space-y-4 min-w-0">{children}</fieldset>
  </CardContent></Card>;
}
function PeriodDetails({season:s,schedule:p,now,onlySeason=false}:{season:Season|null;schedule:Schedule|null;now:string;onlySeason?:boolean}){
  const state=onlySeason&&s&&!s.closed&&Date.parse(now)>=Date.parse(s.starts_at)&&Date.parse(now)<Date.parse(s.ends_at)?"Season active":period(s,p,now);
  return <div className="space-y-1 text-sm break-words">
    <p className="font-semibold">{state}</p>
    {s&&<><p>Institutional season: {date(s.starts_at)} – {date(s.ends_at)} (exclusive)</p><p>Season revision {s.revision} · {s.action} · {s.closed?"Closed":"Not closed"}</p></>}
    {!onlySeason&&(p?<><p>Organization schedule: {date(p.starts_at)} – {date(p.ends_at)} (exclusive)</p><p>Schedule revision {p.revision} · Last recorded {date(p.recorded_at)}</p></>:<p>No schedule in this season. Schedules are not inherited or extended automatically.</p>)}
    <p className="text-dash-muted">Displayed as of {date(now)}; refresh for current state. Backend clock and revision fences determine admission.</p>
  </div>;
}
function SeasonPanel({binding,onChoose}:{binding:Binding;onChoose:Choose}){
  const [data,setData]=useState<Awaited<ReturnType<typeof loadSeason>>>(null);
  const r=useRead(()=>{setData(null);onChoose(null);});
  const s=data?.season,live=!!s&&!s.closed&&Date.parse(data!.asOf)<Date.parse(s.ends_at);
  return <Panel title="Institutional clearance season" error={r.error} busy={r.busy}>
    <Button type="button" variant="outline" onClick={()=>void r.run(()=>loadSeason(binding),setData)}>Load current season</Button>
    {data&&<><PeriodDetails season={data.season} schedule={null} now={data.asOf} onlySeason/>
      {!live?<Button type="button" onClick={()=>onChoose(choose("Open a fresh institutional season","open",{rev:data.revision},{starts:"",ends:"",reason:""}))}>Open season</Button>:
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={()=>onChoose(choose("Extend current institutional season — existing schedules do not change","extend",{rev:data.revision,season:s.season_id},{starts:s.starts_at,ends:"",reason:""}))}>Extend season</Button>
          <Button type="button" variant="danger" onClick={()=>onChoose(choose("Close current institutional season","close",{rev:data.revision,season:s.season_id},{starts:s.starts_at,ends:s.ends_at,reason:""}))}>Close season</Button>
        </div>}
    </>}
  </Panel>;
}
function SchedulePanel({binding,org,onChoose}:{binding:Binding;org:string;onChoose:Choose}){
  const [data,setData]=useState<Awaited<ReturnType<typeof loadSchedule>>>(null);
  const r=useRead(()=>{setData(null);onChoose(null);});
  const s=data?.season,p=data?.schedule;
  return <Panel title="Organization clearance schedule" error={r.error} busy={r.busy}>
    <Button type="button" variant="outline" onClick={()=>void r.run(()=>loadSchedule(binding,org),setData)}>Load current schedule</Button>
    {data&&<><PeriodDetails season={data.season} schedule={data.schedule} now={data.asOf}/>
      {s&&!s.closed&&Date.parse(data.asOf)<Date.parse(s.ends_at)&&<>
        <p>Set explicit bounds within the current institutional season. Shortening the end to the present or earlier revokes the effective schedule; it does not close the season.</p>
        <Button type="button" onClick={()=>onChoose(choose("Set explicit organization schedule (including shorten or revoke)","schedule",{org,season:s.season_id,seasonRev:s.revision,scheduleRev:data.revision,head:data.head},{starts:p?.starts_at??"",ends:p?.ends_at??"",reason:""}))}>Configure schedule</Button>
      </>}
    </>}
  </Panel>;
}
function GrantPanel({binding,org,onChoose}:{binding:Binding;org:string;onChoose:Choose}){
  const [candidates,setCandidates]=useState<Awaited<ReturnType<typeof loadDesignationCandidates>>>(null);
  const [members,setMembers]=useState<Awaited<ReturnType<typeof loadMembers>>>(null);
  const [offset,setOffset]=useState(0),[revocation,setRevocation]=useState(false);
  const [user,setUser]=useState(""),[data,setData]=useState<Awaited<ReturnType<typeof loadGrant>>>(null);
  const r=useRead(()=>{setData(null);onChoose(null);});
  function candidatesAt(next:number){
    setCandidates(null);setMembers(null);setUser("");setRevocation(false);setOffset(next);
    void r.run(()=>loadDesignationCandidates(binding,org,next),setCandidates);
  }
  function revocationMembers(){
    setCandidates(null);setMembers(null);setUser("");setRevocation(true);setOffset(0);
    void r.run(()=>loadMembers(binding,org),setMembers);
  }
  function select(value:string){setUser(value);setData(null);onChoose(null);}
  function inspect(){
    void r.run(async()=>{
      const result=await loadGrant(binding,org,user);
      if(!result){setCandidates(null);setMembers(null);setUser("");}
      return result;
    },setData);
  }
  return <Panel title="Independent settlement designation" error={r.error} busy={r.busy}>
    <p>Only a current linked Head manages settlement designations. This grants no scanning or dispute-review entitlement.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={()=>candidatesAt(0)}>Load / refresh eligible Staff</Button>
      <Button type="button" variant="outline" onClick={revocationMembers}>Find existing or stale designation to revoke</Button>
    </div>
    {candidates!==null&&<>
      {candidates.length===0?<p>No eligible Staff on this authorized page.</p>:<label className="block">Select eligible Staff<select className={field} value={user} onChange={e=>select(e.target.value)}>
        <option value="">Choose Staff</option>{candidates.map(m=><option key={m.user_id} value={m.user_id}>{staffLabel(m)}</option>)}
      </select></label>}
      <nav className="flex flex-wrap gap-2" aria-label="Staff candidate pages">
        <span>Page {offset/STAFF_PAGE_SIZE+1}</span>
        {offset>0&&<Button type="button" variant="outline" onClick={()=>candidatesAt(offset-STAFF_PAGE_SIZE)}>Previous Staff</Button>}
        {candidates.length===STAFF_PAGE_SIZE&&offset+STAFF_PAGE_SIZE<=2147483647&&<Button type="button" variant="outline" onClick={()=>candidatesAt(offset+STAFF_PAGE_SIZE)}>More Staff</Button>}
      </nav>
      <p className="text-sm">Eligibility can change between pages. Refresh from the first page for current choices.</p>
    </>}
    {revocation&&members!==null&&<>
      <p>Revocation only: existing or stale designations may belong to accounts outside the eligible Staff list.</p>
      {members.length===0?<p>No selectable memberships.</p>:<label className="block">Select membership to inspect for revocation (Auth user UUID)<select className={field} value={user} onChange={e=>select(e.target.value)}>
        <option value="">Choose member</option>{members.map(m=><option key={m.user} value={m.user}>{m.user} · {m.role==="staff"?"Staff":"Head"} · {m.active?"Active":"Inactive"}</option>)}
      </select></label>}
    </>}
    {(candidates!==null||revocation&&members!==null)&&<Button type="button" disabled={!user} onClick={inspect}>Inspect settlement designation</Button>}
    {data&&<div className="space-y-2">
      <p>Designated: {data.grant.designated?"Yes":"No"} · Currently usable: {data.grant.active?"Yes":"No"}</p>
      <p>Membership revision {data.grant.membership_revision} · Grant revision {data.grant.revision}</p>
      {!revocation&&candidates?.some(x=>x.user_id===user)&&data.member.role==="staff"&&data.member.active&&!data.grant.active&&<Button type="button" onClick={()=>onChoose(choose("Designate selected current Staff for settlement only","grant",{org,user,head:data.grant.head_revision,member:data.grant.membership_revision,rev:data.grant.revision},{}))}>Grant settlement designation</Button>}
      {data.grant.designated&&<Button type="button" variant="danger" onClick={()=>onChoose(choose("Revoke selected settlement designation (including stale designation)","revoke",{org,user,head:data.grant.head_revision,member:data.grant.membership_revision,rev:data.grant.revision},{}))}>Revoke designation</Button>}
    </div>}
  </Panel>;
}
function SettlementDetail({data,org,event,sid,onChoose,onPage,before}:{data:OfficerSettlement;org:string;event:string;sid:string;onChoose:Choose;onPage:(before:string|null)=>void;before:string|null}){
  const f=data.season_id&&data.season_revision&&data.schedule_revision?{org,event,season:data.season_id,seasonRev:data.season_revision,scheduleRev:data.schedule_revision,token:data.authority_token,effective:data.assessment_revision,rev:data.settlement_revision}:null;
  const status={NO_PAYMENT_REQUIRED:"No payment required",OUTSTANDING:"Outstanding assessment",PAID:"Full settlement recorded",EXCESS_REQUIRES_RECONCILIATION:"Excess requires external reconciliation"} as Record<string,string>;
  return <section className="space-y-3">
    <h4 className="font-semibold">Authoritative external settlement summary</h4>
    <p>{status[data.status]} · {data.clearance_active?"Periods active at read":"Periods inactive or unavailable — historical read only"}</p>
    <dl className="grid gap-2 sm:grid-cols-2">
      {[["Current assessment",data.assessed_centavos],["Active recorded amount",data.recorded_centavos],["Outstanding",data.outstanding_centavos],["Excess",data.excess_centavos]].map(([label,amount])=><div key={String(label)}><dt>{label}</dt><dd className="font-semibold">{centavos(Number(amount))}</dd></div>)}
    </dl>
    <p>Assessment revision {data.assessment_revision} · Settlement revision {data.settlement_revision}</p>
    <p>External records are not verified payment, cash custody or official receipts. Excess requires external reconciliation, not automatic refund or credit. No installments or tender/change.</p>
    {data.clearance_active&&f&&<>
      {!data.active_receipt&&data.assessed_centavos>0&&<Button type="button" onClick={()=>onChoose(choose("Record full current positive assessment: "+centavos(data.assessed_centavos),"record",f,{student:sid,amount:data.assessed_centavos,reference:null}))}>Record external settlement</Button>}
      {data.active_receipt&&data.authority_token.startsWith("head:")&&<Button type="button" variant="danger" onClick={()=>onChoose(choose("Reverse original active settlement record — not a refund","reverse",{...f,original:data.active_receipt!.revision},{student:sid,amount:data.active_receipt!.amount_centavos,reason:""}))}>Reverse original record</Button>}
    </>}
    <h4 className="font-semibold">Settlement history</h4>
    {data.history.length===0?<p>{before?"No history on this page.":"No settlement history recorded."}</p>:<ol className="space-y-2">{data.history.slice(0,PAGE).map(h=><li key={h.revision} className="rounded border border-dash-control p-3 break-words">
      <p>Revision {h.revision} · {h.action==="record"?"External record":"Reversal (not a refund)"} · {centavos(h.amount_centavos)} · {date(h.recorded_at)}</p>
      <p className="break-all">Actor {h.actor_id} · Request {h.request_id} · Assessment revision {h.assessment_revision}</p>
      {h.reversed_revision&&<p>Reverses record revision {h.reversed_revision}</p>}
      {h.external_reference!==null&&<p>External reference: {h.external_reference}</p>}
      {h.reason!==null&&<p>Reason: {h.reason}</p>}
    </li>)}</ol>}
    <nav className="flex flex-wrap gap-2" aria-label="Settlement history pages">{before&&<Button type="button" variant="outline" onClick={()=>onPage(null)}>Latest history</Button>}{data.history.length>PAGE&&<Button type="button" variant="outline" onClick={()=>onPage(data.history[PAGE-1].revision)}>Older history</Button>}</nav>
  </section>;
}
function TargetPanel({binding,org,mode,onChoose}:{binding:Binding;org:string;mode:"clearance"|"settlement";onChoose:Choose}){
  const [events,setEvents]=useState<Awaited<ReturnType<typeof loadEvents>>>(null),[eventOffset,setEventOffset]=useState(0);
  const [event,setEvent]=useState(""),[participants,setParticipants]=useState<Awaited<ReturnType<typeof loadParticipants>>>(null),[participantOffset,setParticipantOffset]=useState(0),[sid,setSid]=useState("");
  const [clearance,setClearance]=useState<Awaited<ReturnType<typeof loadClearance>>>(null),[settlement,setSettlement]=useState<OfficerSettlement|null>(null),[before,setBefore]=useState<string|null>(null);
  const clear=()=>{setClearance(null);setSettlement(null);setBefore(null);onChoose(null);};
  const r=useRead(clear),step=mode==="clearance"?100:PAGE;
  function eventsAt(offset:number,keepToken:boolean){
    const token=keepToken?events?.token??null:null;
    setEvents(null);setEvent("");setParticipants(null);setSid("");setParticipantOffset(0);setEventOffset(offset);
    void r.run(()=>loadEvents(binding,org,mode,offset,token),setEvents);
  }
  function participantsAt(offset:number){
    setParticipants(null);setSid("");setParticipantOffset(offset);
    void r.run(()=>loadParticipants(binding,org,event,mode,eventOffset,offset,events?.token??null),setParticipants);
  }
  function inspect(cursor:string|null=null){
    if(mode==="clearance")void r.run(()=>loadClearance(binding,org,event,sid,participantOffset),setClearance);
    else if(events?.token){const token=events.token;void r.run(()=>loadSettlement(binding,org,event,sid,participantOffset,token,cursor),v=>{setSettlement(v);setBefore(cursor);});}
  }
  const scope=clearance?.scope,s=scope?.season,p=scope?.schedule;
  const active=!!clearance&&!!s&&!!p&&period(s,p,clearance.asOf)==="Active";
  return <Panel title={mode==="clearance"?"Locked participant clearance":"External settlement desk"} error={r.error} busy={r.busy}>
    <p>{mode==="clearance"?"Select a managed A2 event and frozen participant. Only originally required, still-missed slots may be corrected.":"Select an authorized locked event and a returned student ID. Settlement-only Staff do not need capture or review access. Historical reads are not write admission."}</p>
    <Button type="button" variant="outline" onClick={()=>eventsAt(0,false)}>Load / refresh event selection</Button>
    {events&&<>
      {events.items.length===0?<p>No selectable events on this authorized page.</p>:<label className="block">Select event<select className={field} value={event} onChange={e=>{setEvent(e.target.value);setParticipants(null);setSid("");clear();}}>
        <option value="">Choose event</option>{events.items.map(x=><option key={x.event_id} value={x.event_id}>{x.title} · {date(x.starts_at)}</option>)}</select></label>}
      <nav className="flex flex-wrap gap-2" aria-label="Event pages">{eventOffset>0&&<Button type="button" variant="outline" onClick={()=>eventsAt(eventOffset-step,true)}>Previous events</Button>}{events.more&&<Button type="button" variant="outline" onClick={()=>eventsAt(eventOffset+step,true)}>More events</Button>}</nav>
      <Button type="button" disabled={!event} onClick={()=>participantsAt(0)}>Load frozen participants</Button>
    </>}
    {participants&&<>
      {participants.items.length===0?<p>No selectable participants on this authorized page.</p>:<label className="block">Select student ID<select className={field} value={sid} onChange={e=>{setSid(e.target.value);clear();}}>
        <option value="">Choose student</option>{participants.items.map(x=><option key={x} value={x}>{x}</option>)}</select></label>}
      <nav className="flex flex-wrap gap-2" aria-label="Participant pages">{participantOffset>0&&<Button type="button" variant="outline" onClick={()=>participantsAt(participantOffset-step)}>Previous participants</Button>}{participants.more&&<Button type="button" variant="outline" onClick={()=>participantsAt(participantOffset+step)}>More participants</Button>}</nav>
      <Button type="button" disabled={!sid} onClick={()=>inspect()}>Read current selected participant</Button>
    </>}
    {clearance&&scope&&<>
      <PeriodDetails season={scope.season} schedule={scope.schedule} now={clearance.asOf}/>
      <p>Effective attendance: {clearance.effective.status} · Assessment {centavos(clearance.effective.assessed_centavos)} · Revision {clearance.effective.revision}</p>
      <ul className="space-y-2">{clearance.slots.map(slot=><li key={slot.checkpoint_id} className="rounded border border-dash-control p-3 space-y-2">
        <p className="font-semibold">{slot.checkpoint_label}</p><p>{slot.required?"Originally required":"Optional"} · {slot.disposition} · Original rate {centavos(slot.rate_centavos)}</p>
        {active&&s&&p&&eligible(slot)&&<div className="flex flex-wrap gap-2">{(["excused","reviewer-credited"] as const).map(kind=><Button type="button" key={kind} onClick={()=>onChoose(choose("Correct "+slot.checkpoint_label+" to "+kind,kind,{org,event,checkpoint:slot.checkpoint_id,season:s.season_id,seasonRev:s.revision,scheduleRev:p.revision,head:scope.head,effective:clearance.effective.revision},{student:sid,rate:slot.rate_centavos,before:clearance.effective.assessed_centavos,reason:""}))}>{kind==="excused"?"Excuse slot":"Credit attendance"}</Button>)}</div>}
      </li>)}</ul>
      <p>Original evidence, administrative lock and dispute history remain unchanged. A zero-rate missed slot can still be corrected.</p>
      <Corrections history={clearance.history}/>
    </>}
    {settlement&&<SettlementDetail data={settlement} org={org} event={event} sid={sid} before={before} onChoose={onChoose} onPage={inspect}/>}
  </Panel>;
}
export function ClearanceDesk({actor,linked,admin,organizations}:{actor:string;linked:string|null;admin:boolean;organizations:Org[]}){
  const binding={actor,linked};
  const [org,setOrg]=useState(""),[mode,setMode]=useState<Mode|"">(""),[choice,setChoice]=useState<Choice|null>(null),[generation,setGeneration]=useState(0),[notice,setNotice]=useState("");
  const member=organizations.find(x=>x.id===org),head=member?.role==="leader";
  function onChoose(v:Choice|null){
    if(trackedRead(keyFor(actor))!==null){if(v)setNotice("An unresolved or unavailable request blocks a new operation. Recover it first.");return;}
    setNotice("");setChoice(v);setGeneration(n=>n+1);
    if(v)document.getElementById("clearance-confirmation")?.scrollIntoView({block:"start"});
  }
  function changeMode(v:Mode|""){setMode(v);onChoose(null);}
  return <div className="space-y-5">
    <p>Clearance and external settlement are separate from dispute review and capture. Only Backend-authorized current scope is usable. No payment processing or official receipt issuance.</p>
    <div id="clearance-confirmation"><ClearanceRecovery key={generation} actor={actor} linked={linked} choice={choice} onSettled={()=>setMode("")} onDisposition={()=>{onChoose(null);setMode("");}}/></div>
    {notice&&<p role="alert">{notice}</p>}
    <label className="block">Organization<select className={field} value={org} onChange={e=>{setOrg(e.target.value);changeMode("");}}><option value="">Choose organization</option>
      {organizations.map(x=><option key={x.id} value={x.id}>{x.name} · {x.role==="leader"?"Head":"Staff"}</option>)}</select></label>
    <label className="block">Operation area<select className={field} value={mode} onChange={e=>changeMode(e.target.value as Mode|"")}>
      <option value="">Choose operation area</option>
      {admin&&<option value="season">Institutional season (Admin)</option>}
      {head&&<option value="schedule">Organization schedule (Head)</option>}
      {head&&linked&&<><option value="grant">Settlement designations (Head)</option><option value="clearance">Clearance corrections (Head)</option></>}
      {member&&linked&&<option value="settlement">External settlement (Head / designated Staff)</option>}
    </select></label>
    {mode==="season"&&admin&&<SeasonPanel key="season" binding={binding} onChoose={onChoose}/>}
    {mode==="schedule"&&head&&<SchedulePanel key={org+":schedule"} binding={binding} org={org} onChoose={onChoose}/>}
    {mode==="grant"&&head&&linked&&<GrantPanel key={[actor,linked,org,"grant"].join(":")} binding={binding} org={org} onChoose={onChoose}/>}
    {mode==="clearance"&&head&&linked&&<TargetPanel key={org+":clearance"} binding={binding} org={org} mode="clearance" onChoose={onChoose}/>}
    {mode==="settlement"&&member&&linked&&<TargetPanel key={org+":settlement"} binding={binding} org={org} mode="settlement" onChoose={onChoose}/>}
  </div>;
}
