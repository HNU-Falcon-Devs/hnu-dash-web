import { describe,it,expect,vi } from "vitest";
import { createElement } from "react";
import { render,screen,within } from "@testing-library/react";
import { RegisteredOrganizer } from "./organizer";
import { createManager, fixtureSession, readSnapshot, firstPage, type Transport } from "./manager";
import { context, ready, closedAt, prep, EVENT, ACTOR, IN, OUT, CAPTURE, ASSIGNMENT, cutoff, exception } from "./test-fixtures";
import { formatCentavos, parseCoverage, parseResult, parseSummary, type FixtureContext } from "./contract";
import { scopedOrganizerArgs } from "./organizer-rpc-contract";
import { recover } from "./registered-organizer";
vi.mock("./registered-transport",()=>({registeredOrganizerContext:vi.fn(),registeredOrganizerRpc:vi.fn()}));

it("keeps A2 evidence reads while never calling historical coverage, results or finalization",async()=>{
  const c:FixtureContext={...context,obligation_version:2,roster_count:1,closed_at:closedAt,checkpoints:context.checkpoints.map(w=>({...w,regular_required:true,regular_rate_centavos:0,officer_required:false,officer_rate_centavos:0}))};
  const coverage=c.checkpoints.map(w=>({student_id:"000001",checkpoint_id:w.checkpoint_id,checkpoint_label:w.label,checkpoint_direction:w.direction,checkpoint_sort_order:w.sort_order,provisional_capture_id:null,validated_capture_at:null,received_at:null,final_receipt_id:null,finalized:false,obligation_version:2,category:"regular",required:true,rate_centavos:0,missed_centavos:null}));
  const summary={...ready,reconciliation_confirmed:true,can_finalize:true};
  const rpc=vi.fn<Transport["rpc"]>(async name=>{
    if(name==="get_event_offline_summary_v2")return {data:summary,error:null};
    if(name==="get_event_offline_preparations_v2")return {data:[prep],error:null};
    if(name==="get_event_offline_claims_v2")return {data:[],error:null};
    if(name==="get_event_checkpoint_coverage_obligations_v2")return {data:coverage,error:null};
    if(name==="finalize_event_obligations_v2")return {data:null,error:{code:"55000"}};
    throw new Error("unexpected "+name);
  });
  const transport:Transport={verify:async()=>true,rpc};
  expect(await readSnapshot(c,transport,firstPage)).toMatchObject({summary,coverage,results:[]});
  const manager=createManager(c,transport,fixtureSession(c,"new-fixture"));
  expect(await manager.refresh()).not.toBeNull();
  expect(await manager.submit({kind:"finalize"},true)).toMatch(/Backend rejected/);
  expect(rpc.mock.calls.every(([name])=>["get_event_offline_summary_v2","get_event_offline_preparations_v2","get_event_offline_claims_v2","get_event_checkpoint_coverage_obligations_v2","finalize_event_obligations_v2"].includes(name))).toBe(true);
});

const c:FixtureContext={...context,obligation_version:2,roster_count:2,closed_at:closedAt,
  checkpoints:context.checkpoints.map((w,i)=>({...w,regular_required:true,regular_rate_centavos:i?12345:0,officer_required:false,officer_rate_centavos:0}))};
const synced={...ready,reconciliation_confirmed:true,can_finalize:true,submitted_claims:1,eligible_claims:1,provisional_winners:1};
const final={...synced,event_state:"FINALIZED",can_finalize:false,finalized_at:cutoff,finalized_by:ACTOR,finalized_records:2};
const makeRows=(finalized:boolean)=>["regular","officer"].flatMap((category,i)=>c.checkpoints.map((w,j)=>{
  const winner=i===1&&j===0;
  return {student_id:String(i+1).padStart(6,"0"),checkpoint_id:w.checkpoint_id,checkpoint_label:w.label,
    checkpoint_direction:w.direction,checkpoint_sort_order:w.sort_order,provisional_capture_id:winner?CAPTURE:null,
    validated_capture_at:winner?w.opens_at:null,received_at:winner?closedAt:null,final_receipt_id:winner&&finalized?ASSIGNMENT:null,
    finalized,obligation_version:2,category,required:i===0,rate_centavos:i===0?(j?12345:0):0,
    missed_centavos:finalized?(i===0&&j?12345:0):null};
}));
const results=[
  {event_id:EVENT,student_id:"000001",status:"ABSENT",required_checkpoint_count:2,accepted_checkpoint_count:0,obligation_version:2,category:"regular",assessed_centavos:12345},
  {event_id:EVENT,student_id:"000002",status:"NOT_REQUIRED",required_checkpoint_count:0,accepted_checkpoint_count:0,obligation_version:2,category:"officer",assessed_centavos:0}
];
const receipt={policy_version:2,obligation_version:2,event_id:EVENT,event_state:"FINALIZED",finalized_at:cutoff,finalized_by:ACTOR,winner_count:1,record_count:2,replayed:false};
const ok=(data:unknown)=>({data,error:null});
function harness() {
  let summary:unknown=synced,coverage:unknown=makeRows(false),resultRows:unknown=results;
  let available=true,denyReads=false;
  const finalizer=vi.fn<Transport["rpc"]>(async()=>{summary=final;coverage=makeRows(true);return ok(receipt);});
  const rpc=vi.fn<Transport["rpc"]>(async(name,args)=>{
    switch(name){
      case "get_event_offline_summary_v2":return denyReads?{data:null,error:{code:"42501"}}:ok(summary);
      case "get_event_offline_preparations_v2":return ok([prep]);
      case "get_event_offline_claims_v2":return ok(args.p_exceptions_only?[]:[{...exception,student_id:"000002",initial_disposition:"eligible",timing_basis:"ordinary_interval",validated_capture_at:context.checkpoints[0].opens_at,disposition:"eligible",normalized_at:context.checkpoints[0].opens_at,provisional_winner:true,final_receipt_id:(summary as {event_state:string}).event_state==="FINALIZED"?ASSIGNMENT:null}]);
      case "get_event_checkpoint_coverage_obligations_v2":return ok(coverage);
      case "get_event_finalized_results_obligations_v2":return ok(resultRows);
      case "finalize_event_obligations_v2":return finalizer(name,args);
      default:throw Error("unexpected "+name);
    }
  });
  const transport={verify:async()=>available,rpc};
  return {transport,rpc,finalizer,setSummary:(v:unknown)=>{summary=v;},setCoverage:(v:unknown)=>{coverage=v;},setResults:(v:unknown)=>{resultRows=v;},
    setAvailable:(v:boolean)=>{available=v;},denyReads:(v:boolean)=>{denyReads=v;},
    finalized:()=>{summary=final;coverage=makeRows(true);}};
}
const offsets={...firstPage,exceptionsOnly:true};
describe("A2 W2 immutable projections",()=>{
  it("accepts optional winners, required zero-rate misses and NOT_REQUIRED 0/0",()=>{
    const s=parseSummary(final,EVENT)!;
    const rows=makeRows(true);
    expect(rows.every(row=>parseCoverage(row,c,s))).toBe(true);
    expect(parseCoverage(rows[0],c,s)?.missed_centavos).toBe(0);
    expect(parseCoverage(rows[2],c,s)?.final_receipt_id).toBe(ASSIGNMENT);
    expect(results.map(row=>parseResult(row,c,s))).toEqual(results);
    expect(formatCentavos(12345)).toBe("₱123.45");
    expect(formatCentavos(64000000)).toBe("₱640,000.00");
    expect(formatCentavos(1)).toBe("₱0.01");
  });
  it("rejects mismatching version, category, frozen flags/rate, winner and amounts",()=>{
    const s=parseSummary(final,EVENT)!;const row=makeRows(true)[1];
    for(const bad of [{...row,obligation_version:1},{...row,category:"officer"},{...row,required:false},
      {...row,rate_centavos:0},{...row,missed_centavos:0},{...row,missed_centavos:null},
      {...row,final_receipt_id:CAPTURE},{...row,checkpoint_id:IN}])expect(parseCoverage(bad,c,s)).toBeNull();
    const provisional=makeRows(false)[1];
    expect(parseCoverage(provisional,c,parseSummary(synced,EVENT)!)).not.toBeNull();
    expect(parseCoverage({...provisional,missed_centavos:0},c,parseSummary(synced,EVENT)!)).toBeNull();
    for(const bad of [{...results[1],status:"PRESENT"},{...results[1],assessed_centavos:1},{...results[0],required_checkpoint_count:1},
      {...results[0],assessed_centavos:64000001},{...results[0],assessed_centavos:0.5},{...results[0],event_id:OUT},
      {...results[0],status:"PRESENT",accepted_checkpoint_count:2},{...results[0],obligation_version:1}])expect(parseResult(bad,c,s)).toBeNull();
    expect(parseCoverage(row,context,s)).toBeNull();
    expect(parseResult(results[0],context,s)).toBeNull();
  });
  it("allows only matching version RPCs in recovery and transport",()=>{
    for(const [legacy,a2] of [["get_event_checkpoint_coverage_v2","get_event_checkpoint_coverage_obligations_v2"],["get_event_finalized_results_v2","get_event_finalized_results_obligations_v2"],["finalize_event_v2","finalize_event_obligations_v2"]]){
      const args=legacy.startsWith("finalize")?{p_event_id:EVENT}:{p_event_id:EVENT,p_limit:200,p_offset:0};
      expect(scopedOrganizerArgs(legacy,args,EVENT)).toEqual(args);
      expect(scopedOrganizerArgs(a2,args,EVENT,2)).toEqual(args);
      expect(scopedOrganizerArgs(legacy,args,EVENT,2)).toBeNull();
      expect(scopedOrganizerArgs(a2,args,EVENT)).toBeNull();
    }
  });
  it("validates complete page sizes, category consistency and summary without false empty result",async()=>{
    const h=harness();h.finalized();
    expect(await readSnapshot(c,h.transport,offsets)).toMatchObject({coverage:makeRows(true),results,summary:final});
    h.setCoverage([]);expect(await readSnapshot(c,h.transport,offsets)).toBeNull();
    h.setCoverage(makeRows(true));h.setResults([]);expect(await readSnapshot(c,h.transport,offsets)).toBeNull();
    h.setResults(results);h.setSummary({...final,finalized_records:1});expect(await readSnapshot(c,h.transport,offsets)).toBeNull();
    h.setSummary({...final,provisional_winners:0});expect(await readSnapshot(c,h.transport,offsets)).toBeNull();
    h.setSummary(final);h.setCoverage(makeRows(true).map((row,i)=>i===1?{...row,category:"officer",required:false,rate_centavos:0,missed_centavos:0}:row));
    expect(await readSnapshot(c,h.transport,offsets)).toBeNull();
  });
  it("does not dispatch before explicit confirmation, and uses only A2 finalization",async()=>{
    const h=harness();const manager=createManager(c,h.transport,fixtureSession(c,"new-fixture"));
    h.setSummary({...synced,reconciliation_confirmed:false,can_finalize:false});
    expect(await manager.refresh(offsets)).not.toBeNull();
    expect(await manager.submit({kind:"finalize"},true)).toMatch(/Invalid operation/);
    h.setSummary(synced);await manager.refresh(offsets);
    expect(await manager.submit({kind:"finalize"},false)).toMatch(/blocked/i);
    expect(h.finalizer).not.toHaveBeenCalled();
    expect(await manager.submit({kind:"finalize"},true)).toMatch(/Backend confirmed/);
    expect(manager.current()?.summary.event_state).toBe("FINALIZED");
    expect(manager.session.pending).toBeNull();
    expect(h.finalizer).toHaveBeenCalledExactlyOnceWith("finalize_event_obligations_v2",{p_event_id:EVENT});
    expect(manager.session.finalization?.receipt).toEqual(receipt);
  });
  it("retains original validated receipt across reload, denial and malformed or conflicting replay",async()=>{
    sessionStorage.clear();
    const h=harness();const saved=recover(c);
    const manager=createManager(c,h.transport,saved.session,saved.persist);
    await manager.refresh(offsets);
    h.finalizer.mockImplementationOnce(async()=>{h.finalized();h.denyReads(true);return ok(receipt);});
    expect(await manager.submit({kind:"finalize"},true)).toMatch(/Exact retry/);
    expect(saved.session.pending?.args).toEqual({p_event_id:EVENT});
    const next=recover(c);
    expect(next.session.lost).toBe(false);
    expect(next.session.finalization?.receipt).toEqual(receipt);
    const retry=createManager(c,h.transport,next.session,next.persist);
    h.setAvailable(false);expect(await retry.retry(true)).toMatch(/denied/i);
    h.setAvailable(true);h.denyReads(false);h.finalizer.mockResolvedValueOnce(ok({...receipt,replayed:true,obligation_version:1}));
    expect(await retry.retry(true)).toMatch(/Malformed/);
    h.finalizer.mockResolvedValueOnce(ok({...receipt,replayed:true,finalized_at:"2027-01-02T06:00:00Z"}));
    expect(await retry.retry(true)).toMatch(/conflicts/);
    expect(recover(c).session.finalization?.receipt).toEqual(receipt);
    h.finalizer.mockResolvedValueOnce(ok({...receipt,replayed:true}));
    expect(await retry.retry(true)).toMatch(/Backend confirmed/);
    expect(retry.session.pending).toBeNull();
    const completed=recover(c);expect(completed.session.lost).toBe(false);expect(completed.session.pending).toBeNull();
    expect(completed.session.finalization?.receipt).toEqual(receipt);
    expect(h.finalizer.mock.calls.every(([name,args])=>name==="finalize_event_obligations_v2"&&JSON.stringify(args)===JSON.stringify({p_event_id:EVENT}))).toBe(true);
    sessionStorage.clear();
  });
  it("recovers an exact lost response after the event was already finalized",async()=>{
    sessionStorage.clear();
    const h=harness(), saved=recover(c);
    const manager=createManager(c,h.transport,saved.session,saved.persist);
    await manager.refresh(offsets);
    h.finalizer.mockImplementationOnce(async()=>{h.finalized();throw Error("response lost");});
    expect(await manager.submit({kind:"finalize"},true)).toMatch(/unconfirmed/i);
    const restored=recover(c), retry=createManager(c,h.transport,restored.session,restored.persist);
    expect(await retry.refresh()).not.toBeNull();
    expect(await retry.submit({kind:"finalize"},true)).toMatch(/blocked/i);
    h.finalizer.mockResolvedValueOnce(ok({...receipt,replayed:true}));
    expect(await retry.retry(true)).toMatch(/Backend confirmed/);
    expect(h.finalizer.mock.calls[0]).toEqual(h.finalizer.mock.calls[1]);
    expect(recover(c).session.finalization?.receipt).toEqual({...receipt,replayed:true});
    sessionStorage.clear();
  });
  it("displays pending amount separately from final original amounts and required counts",async()=>{
    const h=harness(), manager=createManager(c,h.transport,fixtureSession(c,"new-fixture"));
    await manager.refresh();
    const view=render(createElement(RegisteredOrganizer,{manager}));
    expect(screen.getAllByText(/Missed amount pending finalization/)).toHaveLength(4);
    expect(screen.queryByText(/Original assessment ₱/)).not.toBeInTheDocument();
    const form=screen.getByRole("form",{name:"Finalize event manually"});
    expect(within(form).getByRole("button",{name:"Finalize event manually"})).toBeDisabled();
    view.unmount();h.finalized();await manager.refresh();
    render(createElement(RegisteredOrganizer,{manager}));
    expect(screen.getByText(/ABSENT · 0\/2 required · regular · Original assessment ₱123.45/)).toBeInTheDocument();
    expect(screen.getByText(/NOT_REQUIRED · 0\/0 required · officer · Original assessment ₱0.00/)).toBeInTheDocument();
    expect(screen.getByText(/Missed required checkpoint · Original missed amount ₱123.45/)).toBeInTheDocument();
    expect(screen.getByText(/Missed required checkpoint · Original missed amount ₱0.00/)).toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Finalize event manually"})).not.toBeInTheDocument();
  });
});
