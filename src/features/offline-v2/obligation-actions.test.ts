import { beforeEach,describe,it,expect,vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { createRegisteredEvent,mutateRegisteredEvent,loadObligationPreview,savePopulation } from "./entry-actions";
import { registeredOrganizerRpc } from "./registered-transport";
import { managedEntry } from "./entry-server";
import { organizerContext } from "./entry-contract";
import { context,ORG,ACTOR,EVENT,IN,OUT } from "./test-fixtures";
import { reviewedObligationSetup, type ObligationEvent, type Audience,type ObligationIntent } from "./obligation-contract";
vi.mock("@/lib/supabase/server",()=>({createClient:vi.fn()}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
const population=[{program_code:"BSN",year_level:3}];
const audience:Audience={regular:{mode:"selected",pairs:population},officer:{mode:"all_eligible",pairs:[]}};
const rule={regular_required:true,regular_rate_centavos:0,officer_required:false,officer_rate_centavos:0};
const draft:ObligationEvent={...context,obligation_version:2,audience,state:"DRAFT",roster_frozen_at:null,opened_at:null,sync_deadline:null,
  checkpoints:context.checkpoints.map(x=>({...x,...rule})),roster_count:null,active_assignment_count:0,prepared_assignment_count:0,
  capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
const frozen={...draft,roster_frozen_at:context.starts_at,roster_count:1,capabilities:{...draft.capabilities,can_edit:false,can_freeze:false,can_open:true}};
const intent:ObligationIntent={obligationVersion:2,actorId:ACTOR,organizationId:ORG,requestId:IN,title:draft.title,startsAt:draft.starts_at,endsAt:draft.ends_at,audience};
const token="a".repeat(64);
const preview={policy_version:2,obligation_version:2,event_id:EVENT,preview_token:token,total:1,items:[{student_id:"00001",student_name:"Synthetic",program_code:"BSN",year_level:3,category:"regular"}],
  checkpoints:draft.checkpoints,regular_count:1,officer_count:0,unresolved_officer_count:0,can_freeze:true};
const ok=(data:unknown)=>({data,error:null}),denied={data:null,error:{code:"42501"}};
const rpc=vi.fn<(name:string,args?:unknown)=>Promise<{data:unknown;error:{code:string}|null}>>();
const getUser=vi.fn(async()=>({data:{user:{id:ACTOR,email:"head@hnu.edu.ph"}},error:null}));
let detail:unknown,enabled:boolean,admin:boolean,pop:typeof population,previewResponse:unknown;
beforeEach(()=>{
  vi.resetAllMocks();detail=draft;enabled=true;admin=false;pop=population;previewResponse=preview;
  getUser.mockResolvedValue({data:{user:{id:ACTOR,email:"head@hnu.edu.ph"}},error:null});
  vi.mocked(createClient).mockResolvedValue({auth:{getUser},rpc} as unknown as Awaited<ReturnType<typeof createClient>>);
  rpc.mockImplementation(async(name)=>{
    switch(name){
      case "hnu_verified_user":return ok(true);
      case "is_platform_admin":return ok(admin);
      case "get_organization_population_v2":return ok({obligation_version:2,organization_id:ORG,pairs:pop});
      case "list_managed_events_obligations_v2":return ok({policy_version:2,obligation_version:2,organization_id:ORG,creation_enabled:enabled,total:0,items:[]});
      case "get_managed_event_obligations_v2":return ok(detail);
      case "create_event_obligations_v2":return ok({policy_version:2,obligation_version:2,event_id:EVENT,organization_id:ORG,created_by:ACTOR,request_id:IN,state:"DRAFT",created_at:draft.starts_at,replayed:true});
      case "preview_event_obligations_v2":return ok(previewResponse);
      case "get_event_unresolved_officers_v2":return ok({policy_version:2,obligation_version:2,event_id:EVENT,preview_token:token,total:0,items:[]});
      case "freeze_event_obligations_v2":detail=frozen;return ok({policy_version:2,obligation_version:2,event_id:EVENT,roster_frozen_at:frozen.roster_frozen_at,roster_count:1});
      case "set_organization_population_v2":pop=[];return ok({obligation_version:2,organization_id:ORG,pairs:pop});
      default:return denied;
    }
  });
});
function form(fields:Record<string,string>) {const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;}
const reviewedSetup=reviewedObligationSetup(draft);
const freeze=()=>form({confirm_freeze:"yes",preview_token:token,reviewed_setup:reviewedSetup,reviewed_grace:"null"});
describe("A2 scoped RPC actions",()=>{
  it("uses exact creation intent, including replay after gate/population changes",async()=>{
    enabled=false;pop=[];
    expect((await createRegisteredEvent(intent,false)).status).toBe("rejected");
    expect(await createRegisteredEvent(intent,true)).toMatchObject({status:"confirmed",publicationGraceDays:null});
    expect(rpc).not.toHaveBeenCalledWith("get_publication_eligibility_v1",expect.anything());
    expect(rpc).toHaveBeenCalledWith("get_event_publication_grace_v1",{p_event_id:EVENT});
    expect(rpc).toHaveBeenCalledWith("create_event_obligations_v2",{p_organization_id:ORG,p_request_id:IN,p_title:intent.title,p_starts_at:intent.startsAt,p_ends_at:intent.endsAt,p_audience:audience});
    expect(rpc.mock.calls.some(([n])=>n==="create_event_v2")).toBe(false);
  });
  it("verifies actual enrolled grace on confirmed replay independently of current gates",async()=>{
    enabled=false;pop=[];
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="get_event_publication_grace_v1"?ok({event_id:EVENT,grace_days:10,revision:"1"}):original(name,args));
    expect(await createRegisteredEvent(intent,true)).toMatchObject({status:"confirmed",publicationGraceDays:10});
    expect(rpc).not.toHaveBeenCalledWith("get_publication_eligibility_v1",expect.anything());
  });
  it("never falls back on denied A2 scope or changed actor",async()=>{
    expect(await managedEntry(OUT,EVENT,ACTOR,2)).toBeNull();
    expect(await managedEntry(ORG,EVENT,OUT,2)).toBeNull();
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"admin")).status).toBe("error");
    expect(rpc.mock.calls.some(([n])=>n==="freeze_event_obligations_v2"||n==="get_managed_event_v2")).toBe(false);
  });
  it("requires original preview token and diagnostics scope on every page",async()=>{
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",100,0,null,reviewedSetup)).toBeNull();
    expect((await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,token,reviewedSetup))?.preview.total).toBe(1);
    expect(rpc).toHaveBeenCalledWith("get_event_unresolved_officers_v2",{p_event_id:EVENT,p_expected_token:token,p_limit:100,p_offset:0});
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,"b".repeat(64),reviewedSetup)).toBeNull();
  });
  it.each([
    ["title",{title:"Changed title"}],
    ["schedule",{starts_at:"2026-12-31T23:00:00Z"}],
    ["audience",{audience:{regular:{mode:"disabled",pairs:[]},officer:{mode:"all_eligible",pairs:[]}}}],
  ])("rejects changed %s before preview and freeze with unchanged checkpoints",async(_name,change)=>{
    detail={...draft,...change};
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup)).toBeNull();
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"head")).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.some(([n])=>n==="preview_event_obligations_v2"||n==="freeze_event_obligations_v2")).toBe(false);
  });
  it.each(["preview_event_obligations_v2","get_event_unresolved_officers_v2"])("rejects setup drift during %s, including during freeze revalidation",async(changedAt)=>{
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{
      const result=await original(name,args);
      if(name===changedAt)detail={...draft,title:"Concurrent title"};
      return result;
    });
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup)).toBeNull();
    detail=draft;
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"head")).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.some(([n])=>n==="freeze_event_obligations_v2")).toBe(false);
  });
  it("retains canonical setup and token across participant and diagnostic pagination",async()=>{
    const original=rpc.getMockImplementation()!;
    const row=preview.items[0];
    const participants=Array.from({length:101},(_,i)=>({...row,student_id:String(i+1).padStart(5,"0")}));
    const officers=Array.from({length:101},(_,i)=>({user_id:"33333333-3333-4333-8333-"+String(i+1).padStart(12,"0"),reason:"unverified"}));
    rpc.mockImplementation(async(name,args)=>{
      const input=args as {p_offset:number;p_expected_token:string|null};
      if(name==="preview_event_obligations_v2")return ok({...preview,total:101,regular_count:101,unresolved_officer_count:101,can_freeze:false,items:participants.slice(input.p_offset,input.p_offset+100)});
      if(name==="get_event_unresolved_officers_v2")return ok({policy_version:2,obligation_version:2,event_id:EVENT,preview_token:token,total:101,items:officers.slice(input.p_offset,input.p_offset+100)});
      return original(name,args);
    });
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup)).toMatchObject({reviewedSetup,preview:{preview_token:token,items:participants.slice(0,100)},diagnostics:officers.slice(0,100)});
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",100,100,token,reviewedSetup)).toMatchObject({reviewedSetup,offset:100,diagnosticOffset:100,preview:{preview_token:token,items:participants.slice(100)},diagnostics:officers.slice(100)});
    expect(rpc).toHaveBeenCalledWith("preview_event_obligations_v2",{p_event_id:EVENT,p_limit:100,p_offset:100,p_expected_token:token});
    expect(rpc).toHaveBeenCalledWith("get_event_unresolved_officers_v2",{p_event_id:EVENT,p_limit:100,p_offset:100,p_expected_token:token});
  });
  it("requires reviewed setup and preserves stale token rejection at freeze",async()=>{
    const missing=freeze();missing.delete("reviewed_setup");
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,missing,2,"head")).toMatchObject({status:"error",reloadRequired:true});
    const stale=freeze();stale.set("preview_token","b".repeat(64));
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,stale,2,"head")).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.some(([n])=>n==="freeze_event_obligations_v2")).toBe(false);
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="freeze_event_obligations_v2"?{data:null,error:{code:"55000"}}:original(name,args));
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"head")).toMatchObject({status:"error",reloadRequired:true});
    expect(rpc.mock.calls.filter(([n])=>n==="freeze_event_obligations_v2")).toEqual([["freeze_event_obligations_v2",{p_event_id:EVENT,p_expected_token:token}]]);
  });
  it("allows routine A2 setup writes without confirm_reconciled while keeping delete/revoke gated",async()=>{
    const original=rpc.getMockImplementation()!;
    const updatedCp={...draft.checkpoints[0],label:"Gate 1",opens_at:"2027-01-01T01:00:00Z"};
    rpc.mockImplementation(async(name,args)=>{
      if(name==="save_event_checkpoint_obligations_v2"){detail={...draft,checkpoints:[updatedCp]};return ok({policy_version:2,obligation_version:2,event_id:EVENT,...updatedCp});}
      if(name==="assign_event_staff_v2"){return ok({policy_version:2,event_id:EVENT,staff_user_id:OUT,assignment_id:IN,assigned_by:ACTOR,assigned_at:context.starts_at});}
      return original(name,args);
    });
    const cpForm=form({checkpoint_id:draft.checkpoints[0].checkpoint_id,label:"Gate 1",direction:"IN",opens_at:"2027-01-01T09:00",closes_at:"2027-01-01T10:00",sort_order:"1",
      regular_required:"true",regular_rate_centavos:"0",officer_required:"false",officer_rate_centavos:"0"});
    expect(await mutateRegisteredEvent("update-checkpoint",ORG,EVENT,ACTOR,cpForm,2,"head")).toMatchObject({status:"success"});
    expect(await mutateRegisteredEvent("delete-checkpoint",ORG,EVENT,ACTOR,form({checkpoint_id:draft.checkpoints[0].checkpoint_id,confirm_delete:"yes"}),2,"head")).toMatchObject({status:"error"});
    expect(await mutateRegisteredEvent("revoke",ORG,EVENT,ACTOR,form({assignment_id:IN,staff_offset:"0",confirm_revoke:"yes"}),2,"head")).toMatchObject({status:"error"});
  });
  it("freezes exact current token without confirm_reconciled and confirms authoritative receipt",async()=>{
    expect(await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"head")).toMatchObject({status:"success",confirmedRefresh:{kind:"freeze",frozenAt:frozen.roster_frozen_at,rosterCount:1}});
    expect(rpc).toHaveBeenCalledWith("freeze_event_obligations_v2",{p_event_id:EVENT,p_expected_token:token});
    expect(rpc.mock.calls.some(([n])=>n==="freeze_event_roster_v2")).toBe(false);
  });
  it("denies stale preview, unresolved officers and missing confirmation",async()=>{
    const missing=freeze();missing.delete("preview_token");
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,missing,2,"head")).status).toBe("error");
    previewResponse={...preview,can_freeze:false};
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,freeze(),2,"head")).status).toBe("error");
    expect(rpc.mock.calls.some(([n])=>n==="freeze_event_obligations_v2")).toBe(false);
  });
  it("retains unknown create after account change during response",async()=>{
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{
      const result=await original(name,args);
      if(name==="create_event_obligations_v2")getUser.mockResolvedValue({data:{user:{id:OUT,email:"other@hnu.edu.ph"}},error:null});
      return result;
    });
    expect((await createRegisteredEvent(intent,true)).status).toBe("unconfirmed");
  });
  it("requires administrator and exact reviewed population before replacement",async()=>{
    const f=form({confirm_population:"yes",population:""});
    expect((await savePopulation(ORG,ACTOR,population,{status:"idle",message:""},f)).status).toBe("error");
    admin=true;
    expect((await savePopulation(ORG,ACTOR,[],{status:"idle",message:""},f)).status).toBe("error");
    expect(await savePopulation(ORG,ACTOR,population,{status:"idle",message:""},f)).toMatchObject({status:"success",confirmedPopulation:[]});
    expect(rpc.mock.calls.filter(([n])=>n==="set_organization_population_v2")).toEqual([["set_organization_population_v2",{p_organization_id:ORG,p_pairs:[]}]]);
  });
  it("blocks legacy coverage, finalization and results even for an authorized A2 manager",async()=>{
    detail={...frozen,state:"OPEN",opened_at:context.starts_at,capabilities:{...frozen.capabilities,can_open:false}};
    const c=organizerContext((await managedEntry(ORG,EVENT,ACTOR,2))!.detail)!;
    for(const name of ["get_event_checkpoint_coverage_v2","get_event_finalized_results_v2","finalize_event_v2"])
      expect(await registeredOrganizerRpc(c,name,{p_event_id:EVENT})).toEqual(denied);
    expect(rpc.mock.calls.some(([n])=>["get_event_checkpoint_coverage_v2","get_event_finalized_results_v2","finalize_event_v2"].includes(n))).toBe(false);
  });
});

it("admits only scoped version-specific W2 RPCs and rejects stale frozen rules",async()=>{
  detail={...frozen,state:"OPEN",opened_at:context.starts_at,capabilities:{...frozen.capabilities,can_open:false}};
  const c=organizerContext((await managedEntry(ORG,EVENT,ACTOR,2))!.detail)!;
  const names=["get_event_checkpoint_coverage_obligations_v2","get_event_finalized_results_obligations_v2","finalize_event_obligations_v2"];
  const original=rpc.getMockImplementation()!;
  rpc.mockImplementation(async(name,args)=>names.includes(name)?ok([]):original(name,args));
  const page={p_event_id:EVENT,p_limit:200,p_offset:0};
  for(const name of names) {
    const args=name.startsWith("finalize")?{p_event_id:EVENT}:page;
    expect(await registeredOrganizerRpc(c,name,args)).toEqual(ok([]));
    expect(await registeredOrganizerRpc(c,name,{...args,p_event_id:OUT})).toEqual(denied);
    expect(await registeredOrganizerRpc(c,name,{...args,actor_id:ACTOR})).toEqual(denied);
  }
  expect(await registeredOrganizerRpc(c,names[0],{...page,p_limit:201})).toEqual(denied);
  expect(await registeredOrganizerRpc(c,"unknown_rpc",{p_event_id:EVENT})).toEqual(denied);
  expect(await registeredOrganizerRpc({...c,roster_count:2},names[0],page)).toEqual(denied);
  expect(await registeredOrganizerRpc({...c,checkpoints:c.checkpoints.map(w=>({...w,regular_rate_centavos:1}))},names[0],page)).toEqual(denied);
  expect(rpc.mock.calls.filter(([name])=>names.includes(name))).toHaveLength(3);
});

describe("A4.1 grace in the existing A2 setup",()=>{
  const grace={event_id:EVENT,grace_days:7,revision:"1"};
  const graceForm=(days="10",revision="1")=>form({grace_days:days,grace_revision:revision});
  function enrolled(initial=grace) {
    let current=initial;
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{
      if(name==="get_event_publication_grace_v1")return ok(current);
      if(name==="set_event_publication_grace_v1"){
        const input=args as {p_grace_days:number;p_expected_revision:string};
        if(current.grace_days!==input.p_grace_days){
          if(current.revision!==input.p_expected_revision)return {data:null,error:{code:"55000"}};
          current={...current,grace_days:input.p_grace_days,revision:String(BigInt(current.revision)+BigInt(1))};
        }
        return ok(current);
      }
      return original(name,args);
    });
    return {current:()=>current,change:(next:typeof grace)=>{current=next;}};
  }
  it("writes only canonical arguments, retains the decimal revision, and verifies readback",async()=>{
    const state=enrolled({...grace,revision:"9007199254740993"});
    expect(await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm("10","9007199254740993"),2,"head")).toMatchObject({status:"success",reloadRequired:true});
    expect(rpc).toHaveBeenCalledWith("set_event_publication_grace_v1",{p_event_id:EVENT,p_grace_days:10,p_expected_revision:"9007199254740993"});
    expect(state.current()).toEqual({...grace,grace_days:10,revision:"9007199254740994"});
    expect(await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm("10","9007199254740993"),2,"head")).toMatchObject({status:"success",reloadRequired:true});
    expect(state.current().revision).toBe("9007199254740994");
  });
  it("rejects invalid input, unenrolled/denied, stale revision, frozen draft and wrong role before write",async()=>{
    expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm(),2,"head")).status).toBe("error");
    enrolled();
    for(const days of ["6","31","7.5","1e1","07"])expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm(days),2,"head")).status).toBe("error");
    expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm("10","2"),2,"head")).status).toBe("error");
    expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm(),2,"admin")).status).toBe("error");
    detail=frozen;
    expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm(),2,"head")).status).toBe("error");
    expect(rpc.mock.calls.filter(([name])=>name==="set_event_publication_grace_v1")).toHaveLength(0);
  });
  it("requires the reviewed grace revision even if the mock preview token does not change",async()=>{
    const state=enrolled();
    const page=await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup);
    expect(page?.publicationGrace).toEqual(grace);
    const input=freeze();input.set("reviewed_grace",JSON.stringify(page?.publicationGrace));
    state.change({...grace,revision:"3"});
    expect((await mutateRegisteredEvent("freeze",ORG,EVENT,ACTOR,input,2,"head")).status).toBe("error");
    expect(rpc.mock.calls.some(([name])=>name==="freeze_event_obligations_v2")).toBe(false);
  });
  it("fails closed on a malformed or temporarily unavailable configuration, not a fabricated default",async()=>{
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>name==="get_event_publication_grace_v1"?ok({...grace,revision:1}):original(name,args));
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup)).toBeNull();
    expect((await mutateRegisteredEvent("publication-grace",ORG,EVENT,ACTOR,graceForm(),2,"head")).status).toBe("error");
    expect(rpc.mock.calls.some(([name])=>name==="set_event_publication_grace_v1")).toBe(false);
  });
  it("rejects grace drift across preview calls and never silently updates the reviewed value",async()=>{
    const state=enrolled();
    const original=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name,args)=>{
      const result=await original(name,args);
      if(name==="preview_event_obligations_v2")state.change({...grace,grace_days:10,revision:"2"});
      return result;
    });
    expect(await loadObligationPreview(ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup)).toBeNull();
  });
});
