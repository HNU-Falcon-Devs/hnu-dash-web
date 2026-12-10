import { describe,it,expect } from "vitest";
import { pairs,audience,parseObligationEvent,parseObligationList,parseObligationRoster,parsePreview,parseDiagnostics,parseObligationIntent,obligationReceipt,ruleForm,populationText,parsePopulation,routeObligation, type Audience } from "./obligation-contract";
import { parseManaged,parseManagedList,parseIntent } from "./entry-contract";
import { context,ORG,EVENT,ACTOR,IN,OUT } from "./test-fixtures";
const population=[{program_code:"BSIT",year_level:1},{program_code:"BSN",year_level:3}];
const selected:Audience={regular:{mode:"selected",pairs:[population[1]]},officer:{mode:"all_eligible",pairs:[]}};
const rule={regular_required:true,regular_rate_centavos:0,officer_required:false,officer_rate_centavos:0};
const draft={...context,obligation_version:2,audience:selected,state:"DRAFT",roster_frozen_at:null,opened_at:null,sync_deadline:null,
  checkpoints:context.checkpoints.map(x=>({...x,...rule})),roster_count:null,active_assignment_count:0,prepared_assignment_count:0,
  capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
const item={student_id:"00001",student_name:"Synthetic Student",program_code:"BSN",year_level:3,category:"regular"};
const token="a".repeat(64);
const preview={policy_version:2,obligation_version:2,event_id:EVENT,preview_token:token,total:1,items:[item],checkpoints:draft.checkpoints,
  regular_count:1,officer_count:0,unresolved_officer_count:0,can_freeze:true};
describe("A2 obligation setup contract",()=>{
  it("canonicalizes population with strict bounds, no duplicate or lowercase codes",()=>{
    expect(populationText("BSN,3\nBSIT,1")).toEqual(population);
    expect(pairs(population.slice().reverse())).toBeNull();
    expect(populationText("bsit,1")).toBeNull();
    expect(populationText("BSIT,1\nBSIT,1")).toBeNull();
    expect(populationText("BSIT,7")).toBeNull();
    expect(populationText("")).toEqual([]);
    expect(parsePopulation({obligation_version:2,organization_id:ORG,pairs:population},ORG)).toEqual(population);
    expect(parsePopulation({obligation_version:2,organization_id:EVENT,pairs:population},ORG)).toBeNull();
  });
  it("accepts only exact audience modes and population subset",()=>{
    expect(audience(selected,population)).toEqual(selected);
    expect(audience(selected,[population[0]])).toBeNull();
    expect(audience(selected,[])).toBeNull();
    expect(audience({...selected,regular:{mode:"all_eligible",pairs:[]}})).toBeNull();
    expect(audience({...selected,officer:{mode:"all_eligible",pairs:population}})).toBeNull();
    expect(audience({regular:{mode:"disabled",pairs:[]},officer:{mode:"disabled",pairs:[]}})).toBeNull();
  });
  it("requires explicit version and never accepts an A2 event in historical parsers",()=>{
    expect(routeObligation("2")).toBe(2);expect(routeObligation(["2"])).toBeNull();
    expect(parseObligationEvent(draft,ORG,EVENT,ACTOR)).not.toBeNull();
    expect(parseManaged({...draft,target_year_levels:[1]},ORG,EVENT,ACTOR)).toBeNull();
    expect(parseObligationEvent({...draft,target_year_levels:[1]},ORG,EVENT,ACTOR)).toBeNull();
    expect(parseObligationEvent({...draft,actor_id:OUT},ORG,EVENT,ACTOR)).toBeNull();
    const list={policy_version:2,obligation_version:2,organization_id:ORG,creation_enabled:true,total:1,items:[draft]};
    expect(parseObligationList(list,ORG,0)?.items.length).toBe(1);
    expect(parseManagedList(list,ORG,0)).toBeNull();
  });
  it("enforces integer rates including required zero and optional zero",()=>{
    const form=new FormData();for(const [key,value] of Object.entries(rule))form.set(key,String(value));
    expect(ruleForm(form)).toEqual(rule);
    for(const bad of ["1","0.5","-1","1e3","1000001",""]){form.set("officer_rate_centavos",bad);expect(ruleForm(form)).toBeNull();}
    form.set("officer_rate_centavos","0");form.set("regular_rate_centavos","1000000");
    expect(ruleForm(form)?.regular_rate_centavos).toBe(1000000);
  });
  it("validates mixed-program preview, exact token, counts and checkpoint rules",()=>{
    const event=parseObligationEvent(draft,ORG,EVENT,ACTOR)!;
    expect(parsePreview(preview,event,0,null)?.items).toEqual([item]);
    expect(parsePreview(preview,event,0,"b".repeat(64))).toBeNull();
    expect(parsePreview({...preview,officer_count:1},event,0,token)).toBeNull();
    expect(parsePreview({...preview,unresolved_officer_count:1},event,0,token)).toBeNull();
    expect(parsePreview({...preview,items:[{...item,category:"staff"}]},event,0,token)).toBeNull();
    expect(parsePreview({...preview,checkpoints:[{...draft.checkpoints[0],regular_rate_centavos:1},draft.checkpoints[1]]},event,0,token)).toBeNull();
  });
  it("validates paged diagnostics without revealing identity details",()=>{
    const response={policy_version:2,obligation_version:2,event_id:EVENT,preview_token:token,total:1,items:[{user_id:OUT,reason:"ambiguous_auth"}]};
    expect(parseDiagnostics(response,EVENT,token,1,0)).toEqual(response.items);
    expect(parseDiagnostics({...response,items:[{...response.items[0],email:"private"}]},EVENT,token,1,0)).toBeNull();
    expect(parseDiagnostics(response,EVENT,"b".repeat(64),1,0)).toBeNull();
  });
  it("renders category-aware frozen roster without applying legacy BSIT or current population selection",()=>{
    const event=parseObligationEvent({...draft,roster_frozen_at:context.starts_at,roster_count:1,capabilities:{...draft.capabilities,can_edit:false,can_freeze:false,can_open:true}},ORG,EVENT,ACTOR)!;
    const response={policy_version:2,obligation_version:2,event_id:EVENT,total:1,items:[{...item,frozen_at:context.starts_at}]};
    expect(parseObligationRoster(response,event,0)?.items[0].category).toBe("regular");
    expect(parseObligationRoster({...response,items:[{...response.items[0],frozen_at:context.ends_at}]},event,0)).toBeNull();
  });
  it("binds creation version, actor, request and canonical audience",()=>{
    const intent=parseObligationIntent({obligationVersion:2,actorId:ACTOR,organizationId:ORG,requestId:IN,title:draft.title,startsAt:draft.starts_at,endsAt:draft.ends_at,audience:selected},ACTOR,ORG)!;
    expect(intent).not.toBeNull();expect(parseIntent({...intent,yearLevels:[1]},ACTOR,ORG)).toBeNull();
    expect(parseObligationIntent(intent,OUT,ORG)).toBeNull();
    const receipt={policy_version:2,obligation_version:2,event_id:EVENT,organization_id:ORG,created_by:ACTOR,request_id:IN,created_at:draft.starts_at,state:"DRAFT",replayed:true};
    expect(obligationReceipt(receipt,intent)?.eventId).toBe(EVENT);
    expect(obligationReceipt({...receipt,obligation_version:1},intent)).toBeNull();
  });
});
