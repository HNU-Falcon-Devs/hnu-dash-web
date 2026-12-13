import {beforeEach,it,expect,vi} from "vitest";
import {reviewAccess,readMember,sameActor,managerEvent,type Context} from "@/features/attendance-review/server";
import {obligationList} from "@/features/offline-v2/entry-server";
import {isIdentityTransportSafe} from "@/lib/supabase/env";
import {selectHead,checkReportScope,reportEvents,generateReport} from "./actions";
import {b,actor,linked,org,head,event,other,eventScope,rangeScope,sample,empty,starts} from "./test-fixtures";
vi.mock("@/features/attendance-review/server",()=>({reviewAccess:vi.fn(),readMember:vi.fn(),sameActor:vi.fn(),managerEvent:vi.fn()}));
vi.mock("@/features/offline-v2/entry-server",()=>({obligationList:vi.fn()}));
vi.mock("@/lib/supabase/env",()=>({isIdentityTransportSafe:vi.fn()}));
const rpc=vi.fn<(name:string,args:unknown)=>Promise<{data:unknown;error:{code:string}|null}>>();
const c={session:{actor,client:{rpc}},identity:{student:{student_id:linked},organization_roles:[{organization_id:org,role:"leader"}],platform_admin:false}} as unknown as Context;
const member={role:"leader" as const,active:true,revision:head};
const manager={event_id:event,state:"FINALIZED"} as NonNullable<Awaited<ReturnType<typeof managerEvent>>>;
beforeEach(()=>{
  vi.resetAllMocks();
  vi.mocked(reviewAccess).mockResolvedValue(c);vi.mocked(readMember).mockResolvedValue(member);
  vi.mocked(sameActor).mockResolvedValue(true);vi.mocked(managerEvent).mockResolvedValue(manager);vi.mocked(isIdentityTransportSafe).mockReturnValue(true);
  rpc.mockResolvedValue({data:sample(),error:null});
});
it("requires owning linked Head even for dual-role Admin and exact current membership tenure",async()=>{
  expect(await selectHead(b,org)).toEqual(b);
  expect(await checkReportScope(b)).toBe(true);
  expect(await selectHead({...b,linked:"QA-OTHER"},org)).toBeNull();
  expect(await selectHead(b,other)).toBeNull();
  vi.mocked(reviewAccess).mockResolvedValue({...c,identity:{...c.identity,platform_admin:true,organization_roles:[]}});
  expect(await selectHead(b,org)).toBeNull();
  vi.mocked(reviewAccess).mockResolvedValue({...c,identity:{...c.identity,platform_admin:true,organization_roles:[{organization_id:org,role:"staff"}]}});
  expect((await generateReport(b,eventScope)).status).toBe("denied");
  vi.mocked(reviewAccess).mockResolvedValue({...c,identity:{...c.identity,student:null}});
  expect((await generateReport(b,eventScope)).status).toBe("denied");
  vi.mocked(reviewAccess).mockResolvedValue({...c,identity:{...c.identity,platform_admin:true}});
  expect(await checkReportScope(b)).toBe(true);
  vi.mocked(readMember).mockResolvedValue({...member,revision:"9007199254740994"});
  expect((await generateReport(b,eventScope)).status).toBe("stale");
  expect(rpc).not.toHaveBeenCalled();
});
it("uses scoped manager event discovery without audited report generation",async()=>{
  vi.mocked(obligationList).mockResolvedValue({items:[{event_id:event,title:"Synthetic",starts_at:starts,state:"FINALIZED",roster_frozen_at:starts},{event_id:other,state:"DRAFT"}],total:2} as unknown as Awaited<ReturnType<typeof obligationList>>);
  expect(await reportEvents(b,0)).toEqual({items:[{id:event,title:"Synthetic",starts}],more:false});
  expect(await reportEvents(b,1)).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});
it("sends exactly one canonical audited generation with decimal tenure and event or dates",async()=>{
  expect(await generateReport(b,eventScope)).toEqual({status:"available",report:sample()});
  expect(rpc).toHaveBeenCalledExactlyOnceWith("generate_organization_audit_report_v1",{p_organization_id:org,p_expected_head_revision:head,p_event_id:event,p_date_from:null,p_date_until:null});
  rpc.mockClear();vi.mocked(managerEvent).mockClear();rpc.mockResolvedValue({data:empty(),error:null});
  expect(await generateReport(b,rangeScope)).toEqual({status:"available",report:empty()});
  expect(rpc).toHaveBeenCalledExactlyOnceWith("generate_organization_audit_report_v1",{p_organization_id:org,p_expected_head_revision:head,p_event_id:null,p_date_from:"2026-12-01",p_date_until:"2026-12-02"});
  expect(managerEvent).not.toHaveBeenCalled();
});
it("rejects mixed scopes, unavailable event and unsafe transport before dispatch",async()=>{
  expect((await generateReport(b,{...eventScope,date_from:"2026-12-01"})).status).toBe("invalid");
  vi.mocked(managerEvent).mockResolvedValue(null);
  expect((await generateReport(b,eventScope)).status).toBe("denied");
  vi.mocked(isIdentityTransportSafe).mockReturnValue(false);
  expect((await generateReport(b,rangeScope)).status).toBe("denied");
  expect(rpc).not.toHaveBeenCalled();
});
it.each([["42501","denied"],["22023","invalid"],["55000","stale"],["54000","oversize"],["55P03","busy"],["NETWORK","unknown"]])("maps %s without retry or exposing provider details",async(code,status)=>{
  rpc.mockResolvedValue({data:null,error:{code}});
  const result=await generateReport(b,eventScope);
  expect(result.status).toBe(status);expect(rpc).toHaveBeenCalledTimes(1);
});
it("withholds malformed and post-generation changed tenure or identity as ambiguous",async()=>{
  rpc.mockResolvedValue({data:{...sample(),head_revision:"1"},error:null});
  expect((await generateReport(b,eventScope)).status).toBe("unknown");
  rpc.mockResolvedValue({data:sample(),error:null});
  vi.mocked(readMember).mockImplementation(async()=>rpc.mock.calls.length>=2?{...member,revision:"2"}:member);
  expect((await generateReport(b,eventScope)).status).toBe("unknown");
  vi.mocked(readMember).mockResolvedValue(member);
  vi.mocked(sameActor).mockImplementation(async()=>rpc.mock.calls.length<3);
  expect((await generateReport(b,eventScope)).status).toBe("unknown");
  expect(rpc).toHaveBeenCalledTimes(3);
});
