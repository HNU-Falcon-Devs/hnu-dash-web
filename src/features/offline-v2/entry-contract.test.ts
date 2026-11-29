import { describe, it, expect } from "vitest";
import { parseManaged, parseManagedList, parseRoster, parseIntent, creationReceipt, routePolicy, organizerContext } from "./entry-contract";
const org="11111111-1111-4111-8111-111111111111", event="22222222-2222-4222-8222-222222222222",
  actor="33333333-3333-4333-8333-333333333333", point="44444444-4444-4444-8444-444444444444";
const start="2027-01-01T08:00:00+08:00", end="2027-01-01T09:00:00+08:00";
const draft={policy_version:2,event_id:event,organization_id:org,title:"Synthetic event",starts_at:start,ends_at:end,
  target_year_levels:[1,2],state:"DRAFT",roster_frozen_at:null,opened_at:null,closed_at:null,sync_deadline:null,
  actor_id:actor,role:"head",checkpoints:[],roster_count:null,active_assignment_count:0,prepared_assignment_count:0,
  capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
describe("registered policy 2 boundary",()=>{
  it("permits an unconfigured draft without admitting it to W1",()=>{
    const parsed=parseManaged(draft,org,event,actor);
    expect(parsed).not.toBeNull();expect(organizerContext(parsed!)).toBeNull();
  });
  it("rejects wrong policy, scope, identity, readiness and invalid chronology",()=>{
    for(const data of [{...draft,policy_version:1},{...draft,organization_id:actor},{...draft,actor_id:org},
      {...draft,role:"staff"},{...draft,prepared_assignment_count:1},{...draft,ends_at:start},
      {...draft,capabilities:{...draft.capabilities,can_open:true}},{...draft,target_year_levels:[2,1]}])
      expect(parseManaged(data,org,event,actor)).toBeNull();
    expect(routePolicy(undefined)).toBe(1);expect(routePolicy("2")).toBe(2);
    expect(routePolicy(["2"])).toBeNull();expect(routePolicy("3")).toBeNull();
  });
  it("distinguishes unavailable from disabled creation and validates page length",()=>{
    const page={policy_version:2,organization_id:org,creation_enabled:false,total:201,items:[draft]};
    expect(parseManagedList(page,org,200)?.creation_enabled).toBe(false);
    expect(parseManagedList(page,org,0)).toBeNull();
    expect(parseManagedList({...page,creation_enabled:null},org,200)).toBeNull();
  });
  it("permits frozen draft roster and rejects inconsistent row timestamp",()=>{
    const frozen=parseManaged({...draft,roster_frozen_at:start,roster_count:1,
      checkpoints:[{checkpoint_id:point,label:"Entry",direction:"IN",sort_order:0,opens_at:start,closes_at:end}],
      capabilities:{can_edit:false,can_freeze:false,can_assign:true,can_open:true}},org,event,actor)!;
    const row={student_id:"SYN-1",student_name:"Synthetic student",program_code:"BSIT",year_level:1,frozen_at:start};
    const page={policy_version:2,event_id:event,total:1,items:[row]};
    expect(parseRoster(page,frozen,0)?.items).toEqual([row]);
    expect(parseRoster({...page,items:[{...row,frozen_at:end}]},frozen,0)).toBeNull();
  });
  it("validates all 251 scoped items over stable pages without hidden truncation",()=>{
    const items=Array.from({length:251},(_,i)=>({...draft,event_id:"22222222-2222-4222-8222-"+String(i).padStart(12,"0")}));
    const pages=[0,100,200].map(offset=>parseManagedList({policy_version:2,organization_id:org,creation_enabled:true,total:251,items:items.slice(offset,offset+100)},org,offset));
    expect(pages.flatMap(p=>p?.items??[]).map(e=>e.event_id)).toEqual(items.map(e=>e.event_id));
    expect(parseManagedList({policy_version:2,organization_id:org,creation_enabled:true,total:251,items:items.slice(0,100).reverse()},org,0)).toBeNull();
  });
  it("binds durable creation intent and receipt to exact actor and organization",()=>{
    const intent=parseIntent({actorId:actor,organizationId:org,requestId:point,title:draft.title,
      startsAt:start,endsAt:end,yearLevels:[1,2]},actor,org)!;
    expect(parseIntent(intent,event,org)).toBeNull();
    const receipt={policy_version:2,organization_id:org,event_id:event,request_id:point,created_by:actor,
      created_at:start,state:"DRAFT",replayed:true};
    expect(creationReceipt(receipt,intent)?.eventId).toBe(event);
    expect(creationReceipt({...receipt,request_id:org},intent)).toBeNull();
  });
});
