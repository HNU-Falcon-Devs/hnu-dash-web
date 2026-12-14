import {beforeEach,describe,it,expect,vi} from "vitest";
import {createClient} from "@/lib/supabase/server";
import {revalidatePath} from "next/cache";
import {createRegisteredEvent,mutateRegisteredEvent} from "./entry-actions";
import {entryList,managedEntry,canFreeze,entryStaffCandidates,readPublicationEligibility} from "./entry-server";
import {registeredOrganizerContext,registeredOrganizerRpc} from "./registered-transport";
import {organizerContext,type ManagedEvent,type CreationIntent} from "./entry-contract";
import {ACTOR,ORG,EVENT,IN,OUT,context,openSummary} from "./test-fixtures";

vi.mock("@/lib/supabase/server",()=>({createClient:vi.fn()}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
const frozen="2026-12-31T23:00:00Z", opened="2027-01-01T00:00:00Z";
const draft:ManagedEvent={...context,checkpoints:[],state:"DRAFT",target_year_levels:[1,2],
  roster_frozen_at:null,opened_at:null,sync_deadline:null,roster_count:null,active_assignment_count:0,prepared_assignment_count:0,
  capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
const ready:ManagedEvent={...draft,checkpoints:context.checkpoints.slice(),roster_frozen_at:frozen,roster_count:2,
  capabilities:{can_edit:false,can_freeze:false,can_assign:true,can_open:true}};
const open:ManagedEvent={...ready,state:"OPEN",opened_at:opened,capabilities:{...ready.capabilities,can_open:false}};
const intent:CreationIntent={actorId:ACTOR,organizationId:ORG,requestId:IN,title:"Synthetic event",startsAt:"2027-01-01T08:00:00+08:00",endsAt:"2027-01-01T13:00:00+08:00",yearLevels:[1,2]};
const receipt={policy_version:2,event_id:EVENT,organization_id:ORG,created_by:ACTOR,request_id:IN,created_at:frozen,state:"DRAFT",replayed:true};
const ok=(data:unknown)=>({data,error:null});
const denied={data:null,error:{code:"42501"}};
const rpc=vi.fn<(name:string,args?:unknown)=>Promise<{data:unknown;error:{code:string;message?:string}|null}>>();
const getUser=vi.fn(async()=>({data:{user:{id:ACTOR}},error:null}));
const from=vi.fn();
let detail:ManagedEvent,enabled:boolean,creation:unknown;
beforeEach(()=>{
  vi.clearAllMocks();detail=draft;enabled=true;creation=receipt;
  getUser.mockResolvedValue({data:{user:{id:ACTOR}},error:null});
  vi.mocked(createClient).mockResolvedValue({auth:{getUser},rpc,from} as unknown as Awaited<ReturnType<typeof createClient>>);
  rpc.mockImplementation(async(name)=>{
    switch(name){
      case "hnu_verified_user":return ok(true);
      case "list_managed_events_v2":return ok({policy_version:2,organization_id:ORG,creation_enabled:enabled,items:[],total:0});
      case "get_managed_event_v2":return ok(detail);
      case "create_event_v2":return ok(creation);
      case "get_event_offline_summary_v2":return ok(openSummary);
      default:return denied;
    }
  });
});
function form(fields:Record<string,string>={}) {
  const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;
}
describe("registered cookie-backed actions",()=>{
  it("distinguishes disabled creation from unavailable scope without a legacy fallback",async()=>{
    enabled=false;
    expect((await entryList(ORG,0))?.creation_enabled).toBe(false);
    expect((await createRegisteredEvent(intent,false)).status).toBe("rejected");
    expect(rpc.mock.calls.some(([name])=>name==="create_event_v2")).toBe(false);
    expect(await entryList(EVENT,0)).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
  it("replays exact creation even with admission disabled and refreshes the current detail",async()=>{
    enabled=false;detail=open;
    expect(await createRegisteredEvent(intent,true)).toMatchObject({status:"confirmed",eventId:EVENT,replayed:true});
    expect(rpc).toHaveBeenCalledWith("create_event_v2",{p_organization_id:ORG,p_request_id:IN,p_title:intent.title,
      p_starts_at:intent.startsAt,p_ends_at:intent.endsAt,p_target_year_levels:[1,2]});
    expect(rpc).toHaveBeenCalledWith("get_managed_event_v2",{p_event_id:EVENT});
    expect(from).not.toHaveBeenCalled();
  });
  it("preserves ambiguity on a mismatched receipt and rejects changed account before dispatch",async()=>{
    creation={...receipt,request_id:OUT};
    expect((await createRegisteredEvent(intent,true)).status).toBe("unconfirmed");
    rpc.mockClear();getUser.mockResolvedValue({data:{user:{id:OUT}},error:null});
    expect((await createRegisteredEvent(intent,true)).status).toBe("unconfirmed");
    expect(rpc.mock.calls.some(([name])=>name==="create_event_v2")).toBe(false);
  });
  it("surfaces changed-payload conflict without issuing another request or legacy write",async()=>{
    const impl=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="create_event_v2"?{data:null,error:{code:"23505"}}:impl(name,args));
    expect((await createRegisteredEvent({...intent,title:"Changed original"},true)).status).toBe("conflict");
    expect(rpc.mock.calls.filter(([name])=>name==="create_event_v2")).toHaveLength(1);
    expect(from).not.toHaveBeenCalled();
  });
  it("treats an unreceipted retired v1 retry as a terminal rejection",async()=>{
    const impl=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="create_event_v2"
      ?{data:null,error:{code:"55000",message:"Policy-2 obligation-version-1 creation is retired; use create_event_obligations_v2"}}
      :impl(name,args));
    const result=await createRegisteredEvent(intent,true);
    expect(result).toMatchObject({status:"rejected",message:expect.stringMatching(/no committed receipt/i)});
    expect(rpc.mock.calls.filter(([name])=>name==="create_event_v2")).toHaveLength(1);
  });
  it("reads bounded event Staff candidates in exact scope and rejects malformed/denied/changed identity results",async()=>{
    const ctx=(await managedEntry(ORG,EVENT,ACTOR))!;
    const original=rpc.getMockImplementation()!;
    let response:{data:unknown;error:{code:string}|null}=ok([{user_id:IN,full_name:"Synthetic Staff"},{user_id:OUT,full_name:null}]);
    rpc.mockImplementation(async(name,args)=>name==="list_staff_candidates_v1"?response:original(name,args));
    expect(await entryStaffCandidates(ctx,100)).toEqual(response.data);
    expect(rpc).toHaveBeenCalledWith("list_staff_candidates_v1",{p_organization_id:ORG,p_purpose:"event",p_event_id:EVENT,p_limit:100,p_offset:100});
    response=ok([]);
    expect(await entryStaffCandidates(ctx,0)).toEqual([]);
    response=ok([{user_id:IN,full_name:null,extra:true}]);
    expect(await entryStaffCandidates(ctx,0)).toBeNull();
    response=ok([{user_id:IN,full_name:null}]);
    getUser.mockResolvedValue({data:{user:{id:OUT}},error:null});
    expect(await entryStaffCandidates(ctx,0)).toBeNull();
    getUser.mockResolvedValue({data:{user:{id:ACTOR}},error:null});
    rpc.mockImplementation(async(name,args)=>name==="list_staff_candidates_v1"?denied:original(name,args));
    expect(await entryStaffCandidates(ctx,0)).toBeNull();
    expect(await entryStaffCandidates(ctx,-100)).toBeNull();
  });
  it("reads publication status independently from creation and discards denied or mismatched identity",async()=>{
    const ctx=(await managedEntry(ORG,EVENT,ACTOR))!;
    const original=rpc.getMockImplementation()!;
    let response:{data:unknown;error:{code:string}|null}=ok({status:"enabled"});
    rpc.mockImplementation(async(name,args)=>name==="get_publication_eligibility_v1"?response:original(name,args));
    for(const status of ["enabled","disabled","unavailable"]){
      response=ok({status});expect(await readPublicationEligibility(ctx,ORG)).toBe(status);
    }
    expect(rpc).toHaveBeenCalledWith("get_publication_eligibility_v1",{p_organization_id:ORG});
    response=ok({status:"disabled",extra:true});expect(await readPublicationEligibility(ctx,ORG)).toBeNull();
    response=denied;expect(await readPublicationEligibility(ctx,ORG)).toBeNull();
    response=ok({status:"enabled"});
    rpc.mockImplementation(async(name,args)=>{
      if(name==="get_publication_eligibility_v1"){getUser.mockResolvedValue({data:{user:{id:OUT}},error:null});return response;}
      return original(name,args);
    });
    expect(await readPublicationEligibility(ctx,ORG)).toBeNull();
  });
  it("rejects wrong version, org, and actor before dispatching setup mutations",async()=>{
    expect(await managedEntry(EVENT,EVENT)).toBeNull();
    expect(await managedEntry(ORG,EVENT,OUT)).toBeNull();
    detail={...draft,policy_version:1} as unknown as ManagedEvent;
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,form({confirm_freeze:"yes"}))).status).toBe("error");
    expect(rpc.mock.calls.some(([name])=>name==="freeze_event_roster_v2")).toBe(false);
  });
  it("requires checkpoints before freezing and a separate zero-prepared acknowledgement",async()=>{
    expect(canFreeze(draft)).toBe(false);
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,form({confirm_freeze:"yes"}))).status).toBe("error");
    detail=ready;
    expect((await mutateRegisteredEvent("open",ORG,EVENT,ACTOR,form({confirm_open:"yes"}))).message).toMatch(/No effective prepared Staff/);
    expect(rpc.mock.calls.some(([name])=>name==="open_event_v2"||name==="freeze_event_roster_v2")).toBe(false);
  });
  it("returns an opening refresh marker only after the receipt matches the scoped reread",async()=>{
    detail=ready;
    const impl=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{
      if(name==="open_event_v2"){
        detail=open;
        return ok({policy_version:2,event_id:EVENT,event_state:"OPEN",opened_at:opened,active_assignment_count:0,prepared_assignment_count:0});
      }
      return impl(name,args);
    });
    vi.mocked(revalidatePath).mockImplementationOnce(()=>{throw Error("route refresh unavailable");});
    const result=await mutateRegisteredEvent("open",ORG,EVENT,ACTOR,form({confirm_open:"yes",ack_no_prepared:"yes"}));
    expect(result).toMatchObject({status:"success",confirmedRefresh:{kind:"open",openedAt:opened}});
    expect(rpc.mock.calls.filter(([name])=>name==="open_event_v2")).toHaveLength(1);
    detail=ready;
    rpc.mockImplementation(async(name,args)=>name==="open_event_v2"
      ?ok({policy_version:2,event_id:EVENT,event_state:"OPEN",opened_at:opened,active_assignment_count:0,prepared_assignment_count:0}):impl(name,args));
    expect(await mutateRegisteredEvent("open",ORG,EVENT,ACTOR,form({confirm_open:"yes",ack_no_prepared:"yes"}))).toMatchObject({status:"error",reloadRequired:true});
  });
  it("requires the confirmed checkpoint to exist in the authoritative reread before returning a refresh marker",async()=>{
    const impl=rpc.getMockImplementation()!;
    const checkpoint={...context.checkpoints[0],opens_at:"2027-01-01T01:00:00Z"};
    const fields={checkpoint_id:IN,label:checkpoint.label,direction:"IN",opens_at:"2027-01-01T09:00",closes_at:"2027-01-01T10:00",sort_order:"1"};
    const result=ok({policy_version:2,event_id:EVENT,...checkpoint});
    rpc.mockImplementation(async(name,args)=>name==="save_event_checkpoint_v2"?result:impl(name,args));
    expect(await mutateRegisteredEvent("create-checkpoint",ORG,EVENT,ACTOR,form(fields))).toMatchObject({status:"error",reloadRequired:true});
    rpc.mockImplementation(async(name,args)=>{
      if(name==="save_event_checkpoint_v2"){detail={...draft,checkpoints:[checkpoint]};return result;}
      return impl(name,args);
    });
    expect(await mutateRegisteredEvent("create-checkpoint",ORG,EVENT,ACTOR,form(fields))).toMatchObject({status:"success",confirmedRefresh:{kind:"checkpoint",checkpointId:IN}});
    expect(revalidatePath).toHaveBeenCalledWith("/organizations/"+ORG+"/events/"+EVENT+"/checkpoints");
  });
  it("refreshes and reports readiness changes rather than auto-acknowledging",async()=>{
    detail={...ready,active_assignment_count:1,prepared_assignment_count:1};
    const impl=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="open_event_v2"?{data:null,error:{code:"22023"}}:impl(name,args));
    expect(await mutateRegisteredEvent("open",ORG,EVENT,ACTOR,form({confirm_open:"yes"}))).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.filter(([name])=>name==="open_event_v2")).toEqual([["open_event_v2",{p_event_id:EVENT,p_acknowledge_no_prepared_staff:false}]]);
  });
  it("does not retry a non-create mutation following an ambiguous result",async()=>{
    detail=ready;
    const impl=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{if(name==="open_event_v2")throw Error("response lost");return impl(name,args);});
    expect(await mutateRegisteredEvent("open",ORG,EVENT,ACTOR,form({confirm_open:"yes",ack_no_prepared:"yes"}))).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.filter(([name])=>name==="open_event_v2")).toHaveLength(1);
  });
  it("reuses W1 against verified registered scope, never a forged role or RPC",async()=>{
    detail=open;const w1=organizerContext(open)!;
    expect(await registeredOrganizerContext(w1)).toEqual(w1);
    expect(await registeredOrganizerRpc(w1,"get_event_offline_summary_v2",{p_event_id:EVENT})).toEqual(ok(openSummary));
    expect(await registeredOrganizerRpc({...w1,role:"admin"},"get_event_offline_summary_v2",{p_event_id:EVENT})).toEqual(denied);
    expect(await registeredOrganizerRpc(w1,"create_event_v2",{p_event_id:EVENT})).toEqual(denied);
    expect(await registeredOrganizerRpc(w1,"get_event_offline_summary_v2",{p_event_id:OUT})).toEqual(denied);
    getUser.mockResolvedValue({data:{user:{id:OUT}},error:null});
    expect(await registeredOrganizerRpc(w1,"get_event_offline_summary_v2",{p_event_id:EVENT})).toEqual(denied);
    expect(rpc.mock.calls.filter(([name])=>name==="get_event_offline_summary_v2")).toHaveLength(1);
  });
});
