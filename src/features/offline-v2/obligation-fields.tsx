"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { savePopulation, type SetupState } from "./entry-actions";
import { formatPairs, pairs, type Pair, type Audience, type Rules } from "./obligation-contract";
import { formatCentavos } from "./contract";

const field="dash-focus w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground";
const initial:SetupState={status:"idle",message:""};
// Program codes are entered by the administrator; no institutional catalog is
// exposed by the accepted Backend contract. Current configured pairs are authoritative.
function PopulationFields({population,pending,onPendingChange}:{population:Pair[];pending:boolean;onPendingChange:(hasPending:boolean)=>void}) {
  const [selected,setSelected]=useState(population);
  const [program,setProgram]=useState("");
  const [year,setYear]=useState("1");
  const normalized=program.trim().toUpperCase();
  const hasPending=normalized.length>0;
  const proposed=pairs([...selected,{program_code:normalized,year_level:Number(year)}],false);
  useEffect(()=>{onPendingChange(hasPending);},[hasPending,onPendingChange]);
  return <div className="space-y-3">
    <input type="hidden" name="population" value={formatPairs(selected)}/>
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end">
      <label className="block text-sm">Program code
        <input className={field} value={program} maxLength={32} onChange={e=>setProgram(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();if(proposed){setSelected(proposed);setProgram("");}}}} placeholder="e.g. BSIT" autoCapitalize="characters" spellCheck={false}/>
      </label>
      <label className="block text-sm">Year level
        <select className={field} value={year} onChange={e=>setYear(e.target.value)}>
          {[1,2,3,4,5,6].map(n=><option key={n} value={n}>Year {n}</option>)}
        </select>
      </label>
      <Button type="button" variant="outline" disabled={!proposed} onClick={()=>{if(proposed){setSelected(proposed);setProgram("");}}}>Add group</Button>
    </div>
    <p className="text-xs text-dash-muted">Use the exact program code from the institutional CSV. Available program codes are not automatically listed by the Backend.</p>
    {hasPending&&!proposed&&<p role="status" className="text-sm">Enter a valid, unique program and year group within the population limit.</p>}
    {hasPending&&proposed&&<p role="status" className="text-sm">Add or clear the pending program code before replacing the population.</p>}
    <ul aria-label="Proposed academic population" className="grid gap-2 sm:grid-cols-2">
      {selected.map(pair=><li key={formatPairs([pair])} className="flex items-center justify-between gap-2 rounded-lg border border-dash-control px-3 py-1">
        <span className="break-all text-sm font-medium">{pair.program_code} · Year {pair.year_level}</span>
        <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${pair.program_code} year ${pair.year_level}`} onClick={()=>setSelected(old=>old.filter(x=>formatPairs([x])!==formatPairs([pair])))}>Remove</Button>
      </li>)}
    </ul>
    {selected.length===0&&<p className="text-sm text-dash-muted">No groups selected.</p>}
    <p className="text-xs text-dash-muted">{selected.length} configured program/year groups proposed (not a student count).</p>
    <p className="text-sm">Replace the entire organization population. Empty disables new A2 setup; frozen events are unchanged.</p>
    <label className="flex gap-2"><input type="checkbox" required name="confirm_population" value="yes"/> I reviewed this replacement and reconciled any earlier unconfirmed change.</label>
    <Button type="submit" disabled={hasPending} isLoading={pending}>Replace population</Button>
  </div>;
}
type ScopedPopulationState = SetupState & { scope?: string };
export function PopulationPanel({org,actor,population,editable}:{org:string;actor:string;population:Pair[]|null;editable:boolean}) {
  const scope=org+":"+actor;
  const [rawState,action,pending]=useActionState<ScopedPopulationState,FormData>(async(prior,form)=>({
    ...(await savePopulation(org,actor,population??[],prior,form)),
    scope,
  }),initial);
  const state=rawState.scope===undefined||rawState.scope===scope?rawState:initial;
  const router=useRouter();
  const requested=useRef<ScopedPopulationState | null>(null);
  const [settled,setSettled]=useState<ScopedPopulationState | null>(null);
  const [hasPendingEntry,setHasPendingEntry]=useState(false);
  const confirmed=state.status==="success" ? state.confirmedPopulation : undefined;
  const matchesConfirmed=population!==null && confirmed!==undefined && formatPairs(population)===formatPairs(confirmed);
  if(state.status==="success" && matchesConfirmed && settled!==state) setSettled(state);
  const current=state.status==="success" && (settled===state || matchesConfirmed);
  const awaiting=state.status==="success" && !current;
  useEffect(()=>{
    // Revalidation may already have delivered the new props. Never replay a write.
    if(!awaiting || requested.current===state || !editable || population===null) return;
    requested.current=state;
    try{router.refresh();}catch{/* retain explicit recovery and confirmed feedback */}
  },[awaiting,editable,population,router,state]);
  return <section className="space-y-3">
    <p className="text-sm">These groups draw from the shared student roster. They do not grant officer roles.
      {" "}<Link href={`/organizations/${org}/events`} className="dash-focus underline">Open events</Link>
      {" "}to select an A2 audience, then choose Manage roster to preview it before freezing.</p>
    {population===null?<p role="status">Academic population unavailable. Reload before configuring A2 events.</p>:<>
      <p className="text-sm">{population.length?population.map(x=>x.program_code+" · Year "+x.year_level).join("; "):"No population configured. New A2 setup requires a nonempty population."}</p>
      {editable&&<form aria-label="Replace organization population" action={action} onSubmit={e=>{if(hasPendingEntry)e.preventDefault();}} className="space-y-3">
        <fieldset key={scope+":"+formatPairs(population)} disabled={pending||awaiting||state.reloadRequired} className="space-y-3">
          <PopulationFields population={population} pending={pending} onPendingChange={setHasPendingEntry}/>
        </fieldset>
        {state.message&&<p role={state.status==="success"?"status":"alert"}>{state.message}</p>}
        {awaiting&&<p role="status">Checking the latest population. Review current groups before editing again.</p>}
        {(state.reloadRequired||awaiting)&&<Button type="button" variant="outline" onClick={()=>window.location.reload()}>Reload organization</Button>}
      </form>}
    </>}
  </section>;
}
export function AudienceFields({population,value}:{population:Pair[];value?:Audience}) {
  const [regular,setRegular]=useState(value?.regular.mode??"selected");
  const [officer,setOfficer]=useState(value?.officer.mode??"disabled");
  return <fieldset className="space-y-3"><legend className="font-medium">Attendance audience</legend>
    <p className="text-sm">Choose each category independently. Owning-organization active officers are classified by the Backend, never by this form.</p>
    {(["regular","officer"] as const).map(category=>{
      const mode=category==="regular"?regular:officer;
      return <fieldset key={category} className="space-y-2 rounded-lg border border-dash-control p-3">
        <legend className="capitalize font-medium">{category}</legend>
        <label className="block text-sm">{category==="regular"?"Regular student":"Officer"} audience mode
          <select name={category+"_mode"} value={mode} className={field} onChange={e=>{
            const next=e.target.value;
            if(category==="regular"&&(next==="selected"||next==="disabled"))setRegular(next);
            if(category==="officer"&&(next==="selected"||next==="disabled"||next==="all_eligible"))setOfficer(next);
          }}>
            <option value="disabled">Disabled</option><option value="selected">Selected program/year pairs</option>
            {category==="officer"&&<option value="all_eligible">All eligible officers within population</option>}
          </select>
        </label>
        {mode==="selected"&&<div className="flex flex-wrap gap-3">
          {population.map(pair=>{
            const key=formatPairs([pair]);
            return <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" name={category+"_pairs"} value={key}
              defaultChecked={value?.[category].pairs.some(x=>formatPairs([x])===key)??false}/>{pair.program_code} Year {pair.year_level}</label>;
          })}
        </div>}
        {mode==="selected"&&population.length===0&&<p>No eligible population pairs configured.</p>}
      </fieldset>;
    })}
  </fieldset>;
}
export function ObligationRuleFields({value}:{value?:Rules}) {
  return <fieldset className="space-y-3"><legend className="font-medium">Checkpoint obligations</legend>
    {(["regular","officer"] as const).map(category=><div key={category} className="grid gap-2 sm:grid-cols-2">
      <label className="capitalize text-sm">{category} requirement
        <select name={category+"_required"} defaultValue={String(value?.[category+"_required" as keyof Rules]??false)} className={field}>
          <option value="false">Optional</option><option value="true">Required</option>
        </select>
      </label>
      <label className="capitalize text-sm">{category} rate (centavos)
        <input name={category+"_rate_centavos"} type="text" inputMode="numeric" pattern="0|[1-9][0-9]{0,6}" maxLength={7} required defaultValue={String(value?.[category+"_rate_centavos" as keyof Rules]??0)} className={field}/>
      </label>
    </div>)}
    <p className="text-sm">Integer centavos only, 0–1,000,000 (₱0.00–₱10,000.00). 100 centavos = ₱1.00. Optional must be zero; required zero is valid. Synthetic policy only.</p>
  </fieldset>;
}
export function RuleSummary({point}:{point:Rules}) {
  return <p className="text-sm">Regular: {point.regular_required?"required":"optional"} · {formatCentavos(point.regular_rate_centavos)} ({point.regular_rate_centavos} centavos); Officer: {point.officer_required?"required":"optional"} · {formatCentavos(point.officer_rate_centavos)} ({point.officer_rate_centavos} centavos).</p>;
}

export function AudienceSummary({value}:{value:Audience}) {
  return <div className="space-y-1 text-sm">{(["regular","officer"] as const).map(category=><p key={category} className="break-words">
    <span className="capitalize font-medium">{category}: </span>{value[category].mode==="disabled"?"Disabled":value[category].mode==="all_eligible"?"All eligible officers within population":
      value[category].pairs.map(pair=>pair.program_code+" Year "+pair.year_level).join("; ")}
  </p>)}</div>;
}
