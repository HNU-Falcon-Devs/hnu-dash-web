import { beforeEach,describe,it,expect,vi } from "vitest";
import { act,fireEvent,render,screen,waitFor,within } from "@testing-library/react";
import { RegisteredCreateForm,RegisteredSetupBoundary,RegisteredSetupForm } from "./entry-forms";
import { CheckpointFields } from "@/app/organizations/[id]/events/[eventId]/checkpoints/checkpoint-forms";
import { ObligationPreview } from "./obligation-preview";
import { PopulationPanel,ObligationRuleFields,RuleSummary } from "./obligation-fields";
import { createRegisteredEvent,loadObligationPreview,mutateRegisteredEvent,savePopulation } from "./entry-actions";
import { context,ORG,EVENT,ACTOR,IN,OUT } from "./test-fixtures";
import { reviewedObligationSetup, type Audience,type ObligationEvent,type ObligationIntent,type Preview } from "./obligation-contract";
const refresh=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({useRouter:()=>({refresh})}));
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
    await screen.findByRole("button",{name:"Freeze obligations permanently"});
    expect(loadObligationPreview).toHaveBeenNthCalledWith(1,ORG,EVENT,ACTOR,"head",0,0,null,reviewedSetup);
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
    await screen.findByText(/ambiguous auth/);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
  });
  it("auto-loads preview and requires only the single confirm_freeze checkbox",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null});
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Preview stale",reloadRequired:true});
    render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
    const form=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    expect(within(form).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(form).queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    fireEvent.click(within(form).getByLabelText(/I reviewed this preview/));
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
    await screen.findByText(/Preview is stale or unavailable/);
    expect(screen.queryByRole("form",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
  });
  it("resets preview and confirmation on setup change, ignoring old in-flight responses",async()=>{
    const page={preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace:null};
    let resolve!:(value:typeof page)=>void;
    vi.mocked(loadObligationPreview).mockResolvedValueOnce(page).mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    const view=render(<ObligationPreview event={event}/>);
    const form=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    fireEvent.click(within(form).getByLabelText(/I reviewed this preview/));
    expect(within(form).getByLabelText(/I reviewed this preview/)).toBeChecked();
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    const changed={...event,title:"Changed title"};
    vi.mocked(loadObligationPreview).mockResolvedValue({...page,reviewedSetup:reviewedObligationSetup(changed)});
    view.rerender(<ObligationPreview event={changed}/>);
    await act(async()=>resolve(page));
    const next=await screen.findByRole("form",{name:"Freeze obligations permanently"});
    expect(within(next).getByLabelText(/I reviewed this preview/)).not.toBeChecked();
    expect(loadObligationPreview).toHaveBeenLastCalledWith(ORG,EVENT,ACTOR,"head",0,0,null,reviewedObligationSetup(changed));
  });
  it("waits for matching population props without resubmitting or reloading the page",async()=>{
    const saved=[{program_code:"BSIT",year_level:2}];
    const instSummary={
      organization_id:null,
      active_student_count:45,
      total_pairs:2,
      pairs:[
        {program_code:"BSIT",year_level:2,active_student_count:25},
        {program_code:"BSN",year_level:3,active_student_count:20},
      ],
    };
    vi.mocked(savePopulation).mockResolvedValue({status:"success",message:"Saved",confirmedPopulation:saved});
    const view=render(<PopulationPanel org={ORG} actor={ACTOR} population={population} institutionalSummary={instSummary} editable/>);
    fireEvent.click(screen.getByRole("button",{name:"Remove BSN year 3"}));
    fireEvent.click(screen.getByRole("checkbox",{name:"BSIT Year 2"}));
    expect(new FormData(screen.getByRole("form",{name:"Replace organization population"}) as HTMLFormElement).get("population")).toBe("BSIT,2");
    fireEvent.click(screen.getByLabelText(/I reviewed this replacement/));
    fireEvent.submit(screen.getByRole("form",{name:"Replace organization population"}));
    await screen.findByText("Saved");
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeDisabled();
    expect(refresh).toHaveBeenCalledTimes(1);
    view.rerender(<PopulationPanel org={ORG} actor={ACTOR} population={saved} institutionalSummary={instSummary} editable/>);
    expect(within(screen.getByRole("list",{name:"Proposed academic population"})).getByText(/BSIT · Year 2/)).toBeVisible();
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeEnabled();
    expect(screen.getByLabelText(/I reviewed this replacement/)).not.toBeChecked();
    expect(screen.queryByText("Reload organization")).not.toBeInTheDocument();
    expect(screen.getByRole("link",{name:"Open events"})).toHaveAttribute("href",`/organizations/${ORG}/events`);
    expect(savePopulation).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("keeps an unconfirmed replacement locked for reconciliation",async()=>{
    vi.mocked(savePopulation).mockResolvedValue({status:"error",message:"Unconfirmed",reloadRequired:true});
    render(<PopulationPanel org={ORG} actor={ACTOR} population={population} editable/>);
    fireEvent.click(screen.getByLabelText(/I reviewed this replacement/));
    fireEvent.submit(screen.getByRole("form",{name:"Replace organization population"}));
    await screen.findByText("Unconfirmed");
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeDisabled();
    expect(screen.getByText("Reload organization")).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
    expect(savePopulation).toHaveBeenCalledTimes(1);
  });
  it("supports grouped search, scoped bulk selection, student counts, and preserves zero-active configured pairs",()=>{
    const configured=[
      {program_code:"BSCS",year_level:1},
      {program_code:"LEGACY",year_level:4},
    ];
    const orgSummary={
      organization_id:ORG,
      active_student_count:30,
      total_pairs:2,
      pairs:[
        {program_code:"BSCS",year_level:1,active_student_count:30},
        {program_code:"LEGACY",year_level:4,active_student_count:0},
      ],
    };
    const instSummary={
      organization_id:null,
      active_student_count:75,
      total_pairs:3,
      pairs:[
        {program_code:"BSCS",year_level:1,active_student_count:30},
        {program_code:"BSCS",year_level:2,active_student_count:20},
        {program_code:"BSIT",year_level:1,active_student_count:25},
      ],
    };
    render(<PopulationPanel org={ORG} actor={ACTOR} population={configured} orgSummary={orgSummary} institutionalSummary={instSummary} editable/>);
    // Existing configured zero-active pair is preserved and selected by default
    expect(screen.getByRole("checkbox",{name:"LEGACY Year 4"})).toBeChecked();
    expect(screen.getByText("0 active")).toBeInTheDocument();
    expect(screen.getByText(/Includes 1 configured group with 0 active students/)).toBeInTheDocument();
    // Bulk select all in BSCS
    fireEvent.click(screen.getByRole("button",{name:"Select all BSCS"}));
    expect(screen.getByRole("checkbox",{name:"BSCS Year 2"})).toBeChecked();
    expect(new FormData(screen.getByRole("form",{name:"Replace organization population"}) as HTMLFormElement).get("population")).toBe("BSCS,1\nBSCS,2\nLEGACY,4");
    // Filter by BSIT and select matching
    fireEvent.change(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"}),{target:{value:"BSIT"}});
    fireEvent.click(screen.getByRole("button",{name:"Select matching (1)"}));
    expect(new FormData(screen.getByRole("form",{name:"Replace organization population"}) as HTMLFormElement).get("population")).toBe("BSCS,1\nBSCS,2\nBSIT,1\nLEGACY,4");
    // Explicit empty population works
    fireEvent.change(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"}),{target:{value:""}});
    fireEvent.click(screen.getByRole("button",{name:"Clear all"}));
    expect(new FormData(screen.getByRole("form",{name:"Replace organization population"}) as HTMLFormElement).get("population")).toBe("");
    expect(savePopulation).not.toHaveBeenCalled();
  });
  it("enforces the 64-program limit with actionable feedback on bulk and single selection while preserving zero-active pairs",()=>{
    const zeroPair={program_code:"ZERO00",year_level:4};
    const manyPrograms=Array.from({length:65},(_,i)=>({
      program_code:`PRG${String(i+1).padStart(2,"0")}`,
      year_level:1,
      active_student_count:5,
    }));
    const instSummary={
      organization_id:null,
      active_student_count:65*5,
      total_pairs:65,
      pairs:manyPrograms,
    };
    const initial63=manyPrograms.slice(0,63).map(({program_code,year_level})=>({program_code,year_level}));
    const configured=[...initial63,zeroPair];
    const orgSummary={
      organization_id:ORG,
      active_student_count:63*5,
      total_pairs:64,
      pairs:[
        ...manyPrograms.slice(0,63),
        {...zeroPair,active_student_count:0},
      ],
    };
    render(<PopulationPanel org={ORG} actor={ACTOR} population={configured} orgSummary={orgSummary} institutionalSummary={instSummary} editable/>);
    // Catalog status note indicates >64 programs exist and exact 64/64 boundary is reached
    expect(screen.getByText(/Organizations support up to 64 distinct programs/)).toBeInTheDocument();
    expect(screen.getByText(/64 \/ 64 programs/)).toBeInTheDocument();
    // Bulk Select all (>64 programs) MUST NOT silently ignore; shows explicit feedback and keeps ZERO00
    fireEvent.click(screen.getByRole("button",{name:/Select all \(66\)/}));
    expect(screen.getByRole("alert")).toHaveTextContent(/Cannot select all 66 groups: that would require 66 distinct programs \(maximum is 64\)/);
    expect(screen.getByRole("checkbox",{name:"ZERO00 Year 4"})).toBeChecked();
    // Attempting a 65th distinct program via single checkbox shows explicit actionable alert and retains ZERO00
    fireEvent.click(screen.getByRole("checkbox",{name:"PRG64 Year 1"}));
    expect(screen.getByRole("alert")).toHaveTextContent(/Cannot add PRG64 Year 1: organizations support at most 64 distinct programs/);
    expect(screen.getByRole("checkbox",{name:"PRG64 Year 1"})).not.toBeChecked();
    expect(screen.getByRole("checkbox",{name:"ZERO00 Year 4"})).toBeChecked();
    // Clearing one program brings total to 63/64 and allows selecting PRG64 cleanly
    fireEvent.click(screen.getByRole("checkbox",{name:"PRG01 Year 1"}));
    expect(screen.getByText(/63 \/ 64 programs/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox",{name:"PRG64 Year 1"}));
    expect(screen.getByRole("checkbox",{name:"PRG64 Year 1"})).toBeChecked();
    expect(screen.getByText(/64 \/ 64 programs/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox",{name:"ZERO00 Year 4"})).toBeChecked();
  });
  it("shows read-only aggregate summary for Head and explicit replacement for Admin",()=>{
    const orgSummary={
      organization_id:ORG,
      active_student_count:18,
      total_pairs:1,
      pairs:[{program_code:"BSN",year_level:3,active_student_count:18}],
    };
    const view=render(<PopulationPanel org={ORG} actor={ACTOR} population={population} orgSummary={orgSummary} editable={false}/>);
    expect(screen.getByText("BSN:")).toBeInTheDocument();
    expect(screen.getByText("Year 3 · 18 active")).toBeInTheDocument();
    expect(screen.getByText(/18 active students · 1 group/)).toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Replace organization population"})).not.toBeInTheDocument();
    view.rerender(<PopulationPanel org={ORG} actor={ACTOR} population={population} orgSummary={orgSummary} editable/>);
    expect(new FormData(screen.getByRole("form",{name:"Replace organization population"}) as HTMLFormElement).get("population")).toBe("BSN,3");
    expect(screen.getByLabelText(/I reviewed this replacement/)).toBeRequired();
    expect(savePopulation).not.toHaveBeenCalled();
  });
  it("does not re-lock after legitimate external population changes or retain stale confirmation across account/org change",async()=>{
    const saved=[{program_code:"BSIT",year_level:2}];
    const external=[{program_code:"BSCS",year_level:4}];
    vi.mocked(savePopulation).mockResolvedValue({status:"success",message:"Saved",confirmedPopulation:saved});
    const view=render(<PopulationPanel org={ORG} actor={ACTOR} population={population} editable/>);
    fireEvent.click(screen.getByLabelText(/I reviewed this replacement/));
    fireEvent.submit(screen.getByRole("form",{name:"Replace organization population"}));
    await screen.findByText("Saved");
    view.rerender(<PopulationPanel org={ORG} actor={ACTOR} population={saved} editable/>);
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeEnabled();
    // Subsequent legitimate external prop update must not re-lock the panel.
    view.rerender(<PopulationPanel org={ORG} actor={ACTOR} population={external} editable/>);
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeEnabled();
    expect(screen.queryByText(/Checking the latest population/)).not.toBeInTheDocument();
    // Switching account or organization must not retain stale confirmation state.
    view.rerender(<PopulationPanel org={ORG} actor={OUT} population={population} editable/>);
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeEnabled();
    view.rerender(<PopulationPanel org={IN} actor={ACTOR} population={population} editable/>);
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox",{name:"Search authoritative programs and year levels"})).toBeEnabled();
  });
});

it("displays the exact reviewed publication grace and carries it with the freeze request",async()=>{
  const publicationGrace={event_id:EVENT,grace_days:12,revision:"9007199254740993"};
  vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0,reviewedSetup,publicationGrace});
  vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Preview stale",reloadRequired:true});
  render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
  expect(await screen.findByText("Publication grace: 12 elapsed days · Revision 9007199254740993")).toBeInTheDocument();
  const freeze=screen.getByRole("form",{name:"Freeze obligations permanently"});
  fireEvent.click(within(freeze).getByLabelText(/I reviewed this preview/));
  fireEvent.submit(freeze);
  await screen.findByText("Preview stale");
  expect(vi.mocked(mutateRegisteredEvent).mock.calls[0][4].get("reviewed_grace")).toBe(JSON.stringify(publicationGrace));
});

it("renders exact peso equivalents and keeps centavo inputs collapsed while submitting default zeros",()=>{
  const rules={regular_required:true,regular_rate_centavos:12345,officer_required:false,officer_rate_centavos:0};
  const view=render(<><RuleSummary point={rules}/><form aria-label="Rate inputs"><ObligationRuleFields value={rules}/></form></>);
  const summary=screen.getByText(/Regular: required/);
  expect(summary).toHaveTextContent("₱123.45 (12345 centavos)");
  expect(summary).toHaveTextContent("Officer: optional · ₱0.00 (0 centavos)");
  const ratesToggle=screen.getByText("Monetary assessment rates (deferred from MVP)").closest("details")!;
  expect(ratesToggle).not.toHaveAttribute("open");
  const form=screen.getByRole("form",{name:"Rate inputs"}) as HTMLFormElement;
  expect(new FormData(form).get("regular_rate_centavos")).toBe("12345");
  expect(new FormData(form).get("officer_rate_centavos")).toBe("0");
  expect(new FormData(form).get("officer_required")).toBe("false");
  view.rerender(<form aria-label="Default rates"><ObligationRuleFields/></form>);
  const defaultData=new FormData(screen.getByRole("form",{name:"Default rates"}) as HTMLFormElement);
  expect(defaultData.get("regular_rate_centavos")).toBe("0");
  expect(defaultData.get("officer_rate_centavos")).toBe("0");
  console.info("POLISH_RENDER checkpoint rates",summary.textContent);
});

describe("guided A2 event creation UX",()=>{
  const guidedPopulation=[
    {program_code:"BSIT",year_level:1},
    {program_code:"BSIT",year_level:2},
    {program_code:"BSCS",year_level:1},
  ];
  const orgSummary={
    organization_id:ORG,
    active_student_count:42,
    total_pairs:3,
    pairs:[
      {program_code:"BSIT",year_level:1,active_student_count:18},
      {program_code:"BSIT",year_level:2,active_student_count:14},
      {program_code:"BSCS",year_level:1,active_student_count:10},
    ],
  };

  it("guides through event details, roster audience with authoritative counts, collapsed advanced options, live review, and checkpoint handoff",async()=>{
    vi.mocked(createRegisteredEvent).mockResolvedValue({
      status:"confirmed",
      eventId:EVENT,
      createdAt:"2027-01-01T00:00:00Z",
      replayed:false,
      publicationGraceDays:14,
    });
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary} publicationEligibility="enabled"/>);

    const steps=screen.getByRole("list",{name:"Event creation steps"});
    expect(within(steps).getByText("Event details")).toBeInTheDocument();
    expect(within(steps).getByText("Audience")).toBeInTheDocument();
    expect(within(steps).getByText("Review & save draft")).toBeInTheDocument();
    expect(within(steps).getByText("Checkpoints & attendance")).toBeInTheDocument();

    // Advanced notes & officer audience are collapsed by default
    const advancedNotes=screen.getByText(/Advanced setup & draft recovery/i).closest("details");
    expect(advancedNotes).not.toBeNull();
    expect(advancedNotes).not.toHaveAttribute("open");
    const officerDetails=screen.getByText(/Officer audience/i,{selector:"summary span"}).closest("details");
    expect(officerDetails).not.toBeNull();
    expect(officerDetails).not.toHaveAttribute("open");

    // Fill details & select audience using authoritative counts
    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"Synthetic General Assembly"}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-15T08:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-15T12:00"}});
    fireEvent.click(screen.getByRole("button",{name:"Select all BSIT"}));

    const review=screen.getByRole("region",{name:"Review draft event"});
    expect(within(review).getByText("Synthetic General Assembly")).toBeInTheDocument();
    expect(within(review).getByText(/BSIT Year 1; BSIT Year 2/)).toBeInTheDocument();
    expect(within(review).getByText(/32 active students/)).toBeInTheDocument();
    expect(within(review).getByText(/Save this draft first/i)).toBeInTheDocument();

    fireEvent.submit(screen.getByRole("form",{name:"Create A2 draft event"}));
    const link=await screen.findByRole("link",{name:"Continue to checkpoints"});
    expect(link).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/checkpoints?policy=2&obligation=2`);
    expect(screen.getByText(/Next: configure checkpoints and attendance rules/i)).toBeInTheDocument();
  });

  it("shows plain-language validation guidance when audience is empty without dispatching",async()=>{
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary}/>);
    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"Synthetic Assembly"}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-15T08:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-15T12:00"}});
    fireEvent.submit(screen.getByRole("form",{name:"Create A2 draft event"}));
    const alert=await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Select at least one audience group/i);
    expect(createRegisteredEvent).not.toHaveBeenCalled();
  });

  it("explains draft recovery in plain language when an unresolved A2 draft exists",()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary}/>);
    expect(screen.getByText(/prevent duplicate drafts/i)).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Retry original creation"})).toBeEnabled();
  });

  it("uses existing schedule and audience validators for step completion without false checkmarks",()=>{
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary}/>);
    const steps=screen.getByRole("list",{name:"Event creation steps"});

    // Inverted schedule must NOT mark Event details as completed
    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"Synthetic General Assembly"}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-15T14:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-15T12:00"}});
    expect(within(steps).getByText("Event details").closest("li")).toHaveAttribute("aria-current","step");
    expect(within(steps).getByText("Event details")).not.toHaveTextContent("(completed)");
    expect(screen.getByText(/End time must be after start time/i)).toBeInTheDocument();

    // Valid schedule marks Event details completed and advances to Audience
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-15T16:00"}});
    expect(within(steps).getByText("Event details")).toHaveTextContent("(completed)");
    expect(within(steps).getByText("Audience").closest("li")).toHaveAttribute("aria-current","step");

    // Regular=selected with 0 pairs + Officer=all_eligible is rejected by audience() and must NOT mark Audience completed
    fireEvent.change(screen.getByLabelText("Officer audience mode"),{target:{value:"all_eligible"}});
    expect(within(steps).getByText("Audience")).not.toHaveTextContent("(completed)");
    expect(within(steps).getByText("Audience").closest("li")).toHaveAttribute("aria-current","step");

    // Disabling regular while officer=all_eligible satisfies audience() and advances to Review & save draft
    fireEvent.change(screen.getByLabelText("Regular student audience mode"),{target:{value:"disabled"}});
    expect(within(steps).getByText("Audience")).toHaveTextContent("(completed)");
    expect(within(steps).getByText("Review & save draft").closest("li")).toHaveAttribute("aria-current","step");
  });

  it("omits developer-only synthetic policy wording from ordinary checkpoint rate guidance",()=>{
    render(<form aria-label="Rate inputs"><ObligationRuleFields/></form>);
    expect(screen.queryByText(/Synthetic policy only/i)).not.toBeInTheDocument();
  });

  it("shows a consistent saved-draft summary instead of a contradictory reset form and allows starting a fresh draft",async()=>{
    vi.mocked(createRegisteredEvent).mockResolvedValue({
      status:"confirmed",
      eventId:EVENT,
      createdAt:"2027-01-15T00:00:00Z",
      replayed:false,
      publicationGraceDays:14,
    });
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary} publicationEligibility="enabled"/>);

    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"Synthetic General Assembly"}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-15T14:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-15T16:00"}});
    fireEvent.click(screen.getByRole("button",{name:"Select all BSIT"}));
    fireEvent.submit(screen.getByRole("form",{name:"Create A2 draft event"}));

    const nextLink=await screen.findByRole("link",{name:"Continue to checkpoints"});
    expect(nextLink).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/checkpoints?policy=2&obligation=2`);
    // The form inputs must not remain visible in a mismatched/reset state once the draft is saved
    expect(screen.queryByLabelText("Event title")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Regular student audience mode")).not.toBeInTheDocument();
    // Confirmed saved-draft summary reflects the exact persisted draft
    const savedRegion=screen.getByRole("region",{name:"Saved draft summary"});
    expect(within(savedRegion).getByText("Synthetic General Assembly")).toBeInTheDocument();
    expect(within(savedRegion).getByText(/BSIT Year 1; BSIT Year 2/)).toBeInTheDocument();

    // Starting another draft restores a clean, synchronized form with empty title and default selected mode
    fireEvent.click(screen.getByRole("button",{name:"Create another draft event"}));
    expect(screen.getByLabelText("Event title")).toHaveValue("");
    expect(screen.getByLabelText("Regular student audience mode")).toHaveValue("selected");
    expect(within(screen.getByRole("region",{name:"Review draft event"})).getByText("Not entered yet")).toBeInTheDocument();
  });

  it("allows compact progress step labels to wrap naturally without truncation",()=>{
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={guidedPopulation} orgSummary={orgSummary}/>);
    const steps=screen.getByRole("list",{name:"Event creation steps"});
    for(const item of within(steps).getAllByRole("listitem")){
      expect(item.querySelector(".truncate")).toBeNull();
    }
  });

  it("reports an obligation rule error instead of a sort-order error when creating an A2 checkpoint with an invalid optional rate",async()=>{
    render(
      <RegisteredSetupForm event={event} kind="create-checkpoint" label="Create checkpoint">
        <CheckpointFields window={event} successor/>
        <ObligationRuleFields/>
      </RegisteredSetupForm>,
    );
    fireEvent.change(screen.getByLabelText("Label"),{target:{value:"Morning entry"}});
    fireEvent.change(screen.getByLabelText("Opens (Philippine time)"),{target:{value:"2027-01-01T09:00"}});
    fireEvent.change(screen.getByLabelText("Closes (Philippine time)"),{target:{value:"2027-01-01T10:00"}});
    fireEvent.change(screen.getByLabelText("Sort order"),{target:{value:"0"}});
    fireEvent.change(screen.getByLabelText(/regular rate \(centavos\)/i),{target:{value:"500"}});
    fireEvent.submit(screen.getByRole("form",{name:"Create checkpoint"}));

    const alert=await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Optional rates must be zero/i);
    expect(alert).not.toHaveTextContent(/Sort order must be nonnegative/i);
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });
});
