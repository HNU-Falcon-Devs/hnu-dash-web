import { it,expect,vi } from "vitest";
import { createManager, fixtureSession, readSnapshot, firstPage, type Transport } from "./manager";
import { context, ready, closedAt, prep } from "./test-fixtures";
import type { FixtureContext } from "./contract";

it("keeps A2 evidence reads while never calling historical coverage, results or finalization",async()=>{
  const c:FixtureContext={...context,obligation_version:2,closed_at:closedAt};
  const summary={...ready,reconciliation_confirmed:true,can_finalize:true};
  const rpc=vi.fn<Transport["rpc"]>(async name=>{
    if(name==="get_event_offline_summary_v2")return {data:summary,error:null};
    if(name==="get_event_offline_preparations_v2")return {data:[prep],error:null};
    if(name==="get_event_offline_claims_v2")return {data:[],error:null};
    throw new Error("unexpected "+name);
  });
  const transport:Transport={verify:async()=>true,rpc};
  expect(await readSnapshot(c,transport,firstPage)).toMatchObject({summary,coverage:[],results:[]});
  const manager=createManager(c,transport,fixtureSession(c,"new-fixture"));
  expect(await manager.refresh()).not.toBeNull();
  expect(await manager.submit({kind:"finalize"},true)).toMatch(/Invalid operation/);
  expect(rpc.mock.calls.every(([name])=>["get_event_offline_summary_v2","get_event_offline_preparations_v2","get_event_offline_claims_v2"].includes(name))).toBe(true);
});
