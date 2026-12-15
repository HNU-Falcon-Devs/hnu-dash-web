import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {reviewAccess,sameActor,readMember,readAdministrativeLock,type Context} from "@/features/attendance-review/server";
import {managedEntry,entryRoster,obligationList} from "@/features/offline-v2/entry-server";
import {isIdentityTransportSafe} from "@/lib/supabase/env";
import {loadSeason,loadSchedule,loadDesignationCandidates,loadGrant,loadEvents,loadParticipants,loadSettlement,loadClearance,sendClearance} from "./actions";
import {digest,wire,type Meta,type Values} from "./intent";
import {actor,org,event,foreign,identity,binding,linked,target,token,request,season,reason,start,end,recorded,seasonRow,scheduleData,recordMeta,recordValues,correctMeta,correctValues,recordReceipt,correctionReceipt,effectiveFixture,settlementFixture,eventRows,participantRows} from "./test-fixtures";
vi.mock("@/features/attendance-review/server",()=>({reviewAccess:vi.fn(),sameActor:vi.fn(),readMember:vi.fn(),readAdministrativeLock:vi.fn()}));
vi.mock("@/features/offline-v2/entry-server",()=>({managedEntry:vi.fn(),entryRoster:vi.fn(),obligationList:vi.fn()}));
vi.mock("@/lib/supabase/env",()=>({isIdentityTransportSafe:vi.fn()}));
const rpc=vi.fn<(name:string,args?:unknown)=>Promise<{data:unknown;error:{code:string}|null}>>();
const ok=(data:unknown)=>({data,error:null}),fail=(code:string)=>({data:null,error:{code}});
let c:Context,rows:Record<string,unknown>,denied:Set<string>,mutation:{data:unknown;error:{code:string}|null};
const writes=()=>rpc.mock.calls.filter(([name])=>/^(set_|correct_|write_)/.test(name));
function role(role:"leader"|"staff",admin=false){
  c.identity={...identity,organization_roles:[{organization_id:org,role}],platform_admin:admin};
}
beforeEach(()=>{
  vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);
  c={session:{actor,email:identity.verified_email,status:"authenticated",client:{rpc}}} as unknown as Context;
  role("staff");
  vi.mocked(reviewAccess).mockResolvedValue(c);vi.mocked(sameActor).mockResolvedValue(true);vi.mocked(isIdentityTransportSafe).mockReturnValue(true);
  vi.mocked(readMember).mockResolvedValue({role:"leader",active:true,revision:scheduleData.head_revision});
  rows={get_clearance_season_v1:{season:seasonRow,revision:seasonRow.revision},get_clearance_schedule_v1:scheduleData,
    list_settlement_events_v1:eventRows,list_settlement_participants_v1:participantRows,get_attendance_settlement_v1:settlementFixture(),
    get_locked_attendance_effective_v1:effectiveFixture(),get_clearance_corrections_v1:[],get_settlement_grant_v1:{organization_id:org,user_id:foreign,head_revision:scheduleData.head_revision,membership_revision:"2",revision:"1",designated:true,active:false}};
  denied=new Set();mutation=ok({...recordReceipt,replayed:false});
  rpc.mockImplementation(async(name)=>denied.has(name)?fail("42501"):/^(set_|correct_|write_)/.test(name)?mutation:Object.hasOwn(rows,name)?ok(rows[name]):fail("22023"));
});
afterEach(()=>vi.unstubAllGlobals());
async function saved(m:Meta,v:Values){return {meta:m,digest:await digest(m,v,linked)};}
it("discovers a settlement-only Staff independently of manager and review, binds event/participant and exact selected read",async()=>{
  expect((await loadEvents(binding,org,"settlement",0,null))?.items[0].event_id).toBe(event);
  expect(rpc).toHaveBeenCalledWith("list_settlement_events_v1",{p_organization_id:org,p_limit:21,p_offset:0});
  expect(await loadParticipants(binding,org,event,"settlement",0,0,token)).toEqual({items:[target],more:false});
  expect(rpc).toHaveBeenCalledWith("list_settlement_participants_v1",{p_organization_id:org,p_event_id:event,p_limit:21,p_offset:0});
  expect((await loadSettlement(binding,org,event,target,0,token,null))?.assessed_centavos).toBe(5000);
  expect(rpc).toHaveBeenCalledWith("get_attendance_settlement_v1",{p_event_id:event,p_student_id:target,p_limit:21,p_before_revision:null});
  expect(await loadSettlement(binding,org,event,"QA-999",0,token,null)).toBeNull();
  expect(await loadSettlement(binding,org,event,linked,0,token,null)).toBeNull();
  expect(await loadEvents(binding,foreign,"settlement",0,null)).toBeNull();
  expect(managedEntry).not.toHaveBeenCalled();
  expect(obligationList).not.toHaveBeenCalled();
});
it("authorized empty differs from denial and token/identity drift fails closed",async()=>{
  rows.list_settlement_events_v1={...eventRows,items:[]};
  expect((await loadEvents(binding,org,"settlement",0,null))?.items).toEqual([]);
  denied.add("list_settlement_events_v1");expect(await loadEvents(binding,org,"settlement",0,null)).toBeNull();
  denied.clear();rows.list_settlement_events_v1={...eventRows,authority_token:"delegate:1:3"};
  expect(await loadEvents(binding,org,"settlement",20,token)).toBeNull();
  expect(await loadEvents({...binding,linked:"QA-999"},org,"settlement",0,null)).toBeNull();
  vi.mocked(sameActor).mockResolvedValue(false);
  expect(await loadEvents(binding,org,"settlement",0,null)).toBeNull();
});
it("records full positive assessment and validates exact receipt; stale, self and wrong amount fail before write",async()=>{
  expect(await sendClearance(await saved(recordMeta,recordValues),recordValues,binding,false)).toEqual({status:"confirmed",replayed:false});
  expect(writes()).toEqual([[wire(recordMeta,recordValues).name,wire(recordMeta,recordValues).args]]);
  const wrong={...recordValues,amount:4999};
  expect((await sendClearance(await saved(recordMeta,wrong),wrong,binding,false)).status).toBe("rejected");
  const self={...recordValues,student:linked};
  expect((await sendClearance(await saved(recordMeta,self),self,binding,false)).status).toBe("rejected");
  rows.get_attendance_settlement_v1={...settlementFixture(),clearance_active:false};
  expect((await sendClearance(await saved(recordMeta,recordValues),recordValues,binding,false)).status).toBe("rejected");
  expect(writes()).toHaveLength(1);
  mutation=ok({...recordReceipt,student_id:linked,replayed:true});
  expect((await sendClearance(await saved(recordMeta,recordValues),recordValues,binding,true)).status).toBe("unknown");
  expect(writes()).toHaveLength(2);
});
it("exact replay survives changed period/assessment visibility without discovery or replacement; later denial not a receipt",async()=>{
  rows.get_attendance_settlement_v1={...settlementFixture(true),clearance_active:false};
  mutation=ok({...recordReceipt,replayed:true});
  const retained=await saved(recordMeta,recordValues);
  expect(await sendClearance(retained,recordValues,binding,true)).toEqual({status:"confirmed",replayed:true});
  expect(writes()).toEqual([[wire(recordMeta,recordValues).name,wire(recordMeta,recordValues).args]]);
  expect(rpc.mock.calls.some(([n])=>n.startsWith("list_"))).toBe(false);
  expect((await sendClearance(retained,{...recordValues,reference:null},binding,true)).status).toBe("rejected");
  denied.add("get_attendance_settlement_v1");
  expect((await sendClearance(retained,recordValues,binding,true)).status).toBe("rejected");
  expect(writes()).toHaveLength(1);
});
it("Head selection uses manager roster and lock, supports required missed zero-rate correction",async()=>{
  role("leader");
  vi.mocked(managedEntry).mockResolvedValue({detail:{state:"FINALIZED",roster_frozen_at:start}} as unknown as Awaited<ReturnType<typeof managedEntry>>);
  vi.mocked(entryRoster).mockResolvedValue({items:[{student_id:target}],total:1} as unknown as Awaited<ReturnType<typeof entryRoster>>);
  vi.mocked(readAdministrativeLock).mockResolvedValue({event_id:event,status:"LOCKED",locked_at:recorded,dispute_deadline:start});
  expect((await loadClearance(binding,org,event,target,0))?.slots[0].rate_centavos).toBe(0);
  mutation=ok({...correctionReceipt,replayed:false});
  expect(await sendClearance(await saved(correctMeta,correctValues),correctValues,binding,false)).toEqual({status:"confirmed",replayed:false});
  expect(writes()).toEqual([[wire(correctMeta,correctValues).name,wire(correctMeta,correctValues).args]]);
  vi.mocked(readAdministrativeLock).mockResolvedValue({event_id:event,status:"UNLOCKED",locked_at:null,dispute_deadline:start});
  expect(await loadClearance(binding,org,event,target,0)).toBeNull();
  role("staff",true);expect((await sendClearance(await saved(correctMeta,correctValues),correctValues,binding,false)).status).toBe("rejected");
  expect(writes()).toHaveLength(1);
});
it("independent Admin season and Head schedule/grant authority, including stale designation revoke",async()=>{
  role("staff",true);
  expect(await loadSeason(binding)).not.toBeNull();
  expect(await loadSchedule(binding,org)).toBeNull();
  const close:Meta={version:1,actor,request,kind:"close",f:{rev:seasonRow.revision,season}};
  const values={starts:start,ends:end,reason};
  mutation=ok({...seasonRow,revision:"9007199254740994",action:"close",closed:true,replayed:false});
  expect(await sendClearance(await saved(close,values),values,binding,true)).toEqual({status:"confirmed",replayed:false});
  role("leader");
  expect(await loadSeason(binding)).toBeNull();expect(await loadSchedule(binding,org)).not.toBeNull();
  vi.mocked(readMember).mockResolvedValue({role:"staff",active:false,revision:"2"});
  expect((await loadGrant(binding,org,foreign))?.grant.designated).toBe(true);
  const revoke:Meta={version:1,actor,request,kind:"revoke",f:{org,user:foreign,head:scheduleData.head_revision,member:"2",rev:"1"}};
  mutation=ok({organization_id:org,user_id:foreign,revision:"2",head_revision:scheduleData.head_revision,membership_revision:"2",active:false,actor_id:actor,request_id:request,recorded_at:recorded,replayed:false});
  expect(await sendClearance(await saved(revoke,{}),{},binding,false)).toEqual({status:"confirmed",replayed:false});
});

it("lists only scoped settlement candidates, preserves null labels and rejects malformed/denied/identity drift",async()=>{
  role("leader");
  rows.list_staff_candidates_v1=[{user_id:foreign,full_name:null}];
  expect(await loadDesignationCandidates(binding,org,100)).toEqual(rows.list_staff_candidates_v1);
  expect(rpc).toHaveBeenCalledWith("list_staff_candidates_v1",{p_organization_id:org,p_purpose:"settlement",p_event_id:null,p_limit:100,p_offset:100});
  rows.list_staff_candidates_v1=[];
  expect(await loadDesignationCandidates(binding,org,0)).toEqual([]);
  rows.list_staff_candidates_v1=[{user_id:foreign,full_name:null,extra:true}];
  expect(await loadDesignationCandidates(binding,org,0)).toBeNull();
  rows.list_staff_candidates_v1=[{user_id:foreign,full_name:"Synthetic Staff"}];
  denied.add("list_staff_candidates_v1");expect(await loadDesignationCandidates(binding,org,0)).toBeNull();
  denied.clear();
  expect(await loadDesignationCandidates(binding,foreign,0)).toBeNull();
  expect(await loadDesignationCandidates({...binding,linked:"QA-999"},org,0)).toBeNull();
  vi.mocked(sameActor).mockResolvedValue(false);
  expect(await loadDesignationCandidates(binding,org,0)).toBeNull();
  vi.mocked(sameActor).mockResolvedValue(true);role("staff",true);
  expect(await loadDesignationCandidates(binding,org,0)).toBeNull();
});
