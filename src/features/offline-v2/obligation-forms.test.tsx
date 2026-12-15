import { beforeEach,describe,it,expect,vi } from "vitest";
import { act,fireEvent,render,screen,waitFor,within } from "@testing-library/react";
import { RegisteredCreateForm,RegisteredSetupBoundary } from "./entry-forms";
import { ObligationPreview } from "./obligation-preview";
import { PopulationPanel,ObligationRuleFields,RuleSummary } from "./obligation-fields";
import { createRegisteredEvent,loadObligationPreview,mutateRegisteredEvent,savePopulation } from "./entry-actions";
import { context,ORG,EVENT,ACTOR,IN,OUT } from "./test-fixtures";
import { reviewedObligationSetup, type Audience,type ObligationEvent,type ObligationIntent,type Preview } from "./obligation-contract";
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("./entry-actions",()=>({createRegisteredEvent:vi.fn(),loadObligationPreview:vi.fn(),mutateRegisteredEvent:vi.fn(),savePopulation:vi.fn()}));
const population=[{program_code:"BSN",year_level:3}];
const audience:Audience={regular:{mode:"selected",pairs:population},officer:{mode:"all_eligible",pairs:[]}};
const point={...context.checkpoints[0],regular_required:true,regular_rate_centavos:0,officer_required:false,officer_rate_centavos:0};
const event:ObligationEvent={...context,obligation_version:2,audience,state:"DRAFT",roster_frozen_at:null,opened_at:null,sync_deadline:null,
  checkpoints:[point],roster_count:null,active_assignment_count:0,prepared_assignment_count:0,capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
const intent:ObligationIntent={obligationVersion:2,actorId:ACTOR,organizationId:ORG,requestId:IN,title:event.title,startsAt:event.starts_at,endsAt:event.ends_at,audience};
const key="dash:entry:create:"+ACTOR+":"+ORG, token="a".repeat(64);
const preview:Preview={preview_token:token,total:101,items:[{student_id:"00001",student_name:"Synthetic",program_code:"BSN",year_level:3,category:"regular"}],
  checkpoints:[point],regular_count:101,officer_count:0,unresolved_officer_count:0,can_freeze:true};
const reviewedSetup=reviewedObligationSetup(event);
beforeEach(()=>{vi.resetAllMocks();sessionStorage.clear();});
describe("A2 setup interaction",()=>{
  it("retains exact A2 intent across version forms and gate/population changes",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    render(<><RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled/><RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled={false} population={null} publicationEligibility="unavailable"/></>);
    expect(screen.queryByRole("form",{name:"Create draft event"})).not.toBeInTheDocument();
    expect(screen.getByText(/An unresolved request belongs to the other obligation version/)).toBeInTheDocument();
    const form=screen.getByRole("form",{name:"Create A2 draft event"});
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await screen.findByText("Response lost");
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(intent,true);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(intent);
    expect(screen.queryByText(/Creation gates were closed at the publication check/)).not.toBeInTheDocument();
  });
  it("creates canonical mixed-program A2 payload without legacy year fields",async()=>{
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={population}/>);
    expect(screen.queryByText("Target year levels")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"Synthetic event"}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-01T08:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-01T13:00"}});
    fireEvent.click(screen.getByLabelText("BSN Year 3"));
    fireEvent.change(screen.getByLabelText("Officer audience mode"),{target:{value:"all_eligible"}});
    fireEvent.submit(screen.getByRole("form",{name:"Create A2 draft event"}));
    await screen.findByText("Response lost");
    expect(createRegisteredEvent).toHaveBeenCalledTimes(1);
    const [original,retry]=vi.mocked(createRegisteredEvent).mock.calls[0];
    expect(retry).toBe(false);expect(original).toMatchObject({obligationVersion:2,audience,actorId:ACTOR,organizationId:ORG});
    expect(original).not.toHaveProperty("yearLevels");
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(original);
  });
  it("pages only under original token and removes stale freeze confirmation",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValueOnce({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null}).mockResolvedValueOnce(null);
    render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    await screen.findByRole("button",{name:"Freeze obligations permanently"});
    expect(screen.getByText(/101 eligible participants/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Next participants"}));
    await screen.findByText(/Preview is stale or unavailable/);
    expect(loadObligationPreview).toHaveBeenNthCalledWith(2,ORG,EVENT,ACTOR,"head",100,0,token,reviewedSetup);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });
  it("renders unresolved officer diagnostics and never offers freeze",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview:{...preview,can_freeze:false,unresolved_officer_count:1},diagnostics:[{user_id:OUT,reason:"ambiguous_auth"}],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null});
    render(<ObligationPreview event={event}/>);
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    await screen.findByText(/ambiguous auth/);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
  });
  it("requires explicit reviewed token freeze and reconciliation acknowledgement",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null});
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Preview stale",reloadRequired:true});
    render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    const form=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    fireEvent.click(within(form).getByLabelText(/I reviewed this preview/));
    fireEvent.click(within(form).getByLabelText(/I reviewed current setup/));
    fireEvent.submit(form);
    await screen.findByText("Preview stale");
    const args=vi.mocked(mutateRegisteredEvent).mock.calls[0];
    expect(args.slice(0,4)).toEqual(["freeze",ORG,EVENT,ACTOR]);
    expect(args[4].get("preview_token")).toBe(token);
    expect(args[4].get("reviewed_setup")).toBe(reviewedSetup);
    expect(args[4].get("reviewed_grace")).toBe("null");
    expect(args.slice(5)).toEqual([2,"head"]);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Reload event"})).toBeInTheDocument());
    expect(screen.getByRole("button",{name:"Refresh obligation preview"})).toBeDisabled();
  });
  it("discards mismatched setup responses even when the token is valid",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup:"other",publicationGrace:null});
    render(<ObligationPreview event={event}/>);
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    await screen.findByText(/Preview is stale or unavailable/);
    expect(screen.queryByRole("form",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
  });
  it("resets preview and confirmation on setup change, ignoring old in-flight responses",async()=>{
    const page={preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null};
    let resolve!:(value:typeof page)=>void;
    vi.mocked(loadObligationPreview).mockResolvedValueOnce(page).mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    const view=render(<ObligationPreview event={event}/>);
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    const form=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    fireEvent.click(within(form).getByLabelText(/I reviewed this preview/));
    expect(within(form).getByLabelText(/I reviewed this preview/)).toBeChecked();
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    const changed={...event,title:"Changed title"};
    view.rerender(<ObligationPreview event={changed}/>);
    await act(async()=>resolve(page));
    expect(screen.queryByRole("form",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
    vi.mocked(loadObligationPreview).mockResolvedValue({...page,reviewedSetup:reviewedObligationSetup(changed)});
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    const next=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    expect(within(next).getByLabelText(/I reviewed this preview/)).not.toBeChecked();
    expect(loadObligationPreview).toHaveBeenLastCalledWith(ORG,EVENT,ACTOR,"head",0,0,null,reviewedObligationSetup(changed));
  });
  it("population read-only for Head, explicit replacement for Admin",()=>{
    const view=render(<PopulationPanel org={ORG} actor={ACTOR} population={population} editable={false}/>);
    expect(screen.getByText("BSN · Year 3")).toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Replace organization population"})).not.toBeInTheDocument();
    view.rerender(<PopulationPanel org={ORG} actor={ACTOR} population={population} editable/>);
    expect(screen.getByRole("textbox")).toHaveValue("BSN,3");
    expect(screen.getByLabelText(/I reviewed this replacement/)).toBeRequired();
    expect(savePopulation).not.toHaveBeenCalled();
  });
});

it("displays the exact reviewed publication grace and carries it with the freeze request",async()=>{
  const publicationGrace={event_id:EVENT,grace_days:12,revision:"9007199254740993"};
  vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace});
  vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Preview stale",reloadRequired:true});
  render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
  fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
  expect(await screen.findByText("Publication grace: 12 elapsed days · Revision 9007199254740993")).toBeInTheDocument();
  const freeze=screen.getByRole("form",{name:"Freeze obligations permanently"});
  fireEvent.click(within(freeze).getByLabelText(/I reviewed this preview/));
  fireEvent.click(within(freeze).getByLabelText(/I reviewed current setup/));
  fireEvent.submit(freeze);
  await screen.findByText("Preview stale");
  expect(vi.mocked(mutateRegisteredEvent).mock.calls[0][4].get("reviewed_grace")).toBe(JSON.stringify(publicationGrace));
});

it("renders exact peso equivalents without changing integer centavo input or requirement semantics",()=>{
  const rules={regular_required:true,regular_rate_centavos:12345,officer_required:false,officer_rate_centavos:0};
  render(<><RuleSummary point={rules}/><form aria-label="Rate inputs"><ObligationRuleFields value={rules}/></form></>);
  const summary=screen.getByText(/Regular: required/);
  expect(summary).toHaveTextContent("₱123.45 (12345 centavos)");
  expect(summary).toHaveTextContent("Officer: optional · ₱0.00 (0 centavos)");
  const form=screen.getByRole("form",{name:"Rate inputs"}) as HTMLFormElement;
  expect(new FormData(form).get("regular_rate_centavos")).toBe("12345");
  expect(new FormData(form).get("officer_rate_centavos")).toBe("0");
  expect(new FormData(form).get("officer_required")).toBe("false");
  console.info("POLISH_RENDER checkpoint rates",summary.textContent);
});
