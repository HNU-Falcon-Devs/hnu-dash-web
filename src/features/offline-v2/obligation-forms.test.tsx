import { beforeEach,describe,it,expect,vi } from "vitest";
import { fireEvent,render,screen,waitFor,within } from "@testing-library/react";
import { RegisteredCreateForm,RegisteredSetupBoundary } from "./entry-forms";
import { ObligationPreview } from "./obligation-preview";
import { PopulationPanel } from "./obligation-fields";
import { createRegisteredEvent,loadObligationPreview,mutateRegisteredEvent,savePopulation } from "./entry-actions";
import { context,ORG,EVENT,ACTOR,IN,OUT } from "./test-fixtures";
import type { Audience,ObligationEvent,ObligationIntent,Preview } from "./obligation-contract";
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
beforeEach(()=>{vi.resetAllMocks();sessionStorage.clear();});
describe("A2 setup interaction",()=>{
  it("retains exact A2 intent across version forms and gate/population changes",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    render(<><RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled/><RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled={false} population={null}/></>);
    expect(screen.queryByRole("form",{name:"Create draft event"})).not.toBeInTheDocument();
    expect(screen.getByText(/An unresolved request belongs to the other obligation version/)).toBeInTheDocument();
    const form=screen.getByRole("form",{name:"Create A2 draft event"});
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await screen.findByText("Response lost");
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(intent,true);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(intent);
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
    vi.mocked(loadObligationPreview).mockResolvedValueOnce({preview,diagnostics:[],offset:0,diagnosticOffset:0}).mockResolvedValueOnce(null);
    render(<RegisteredSetupBoundary><ObligationPreview event={event}/></RegisteredSetupBoundary>);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    await screen.findByRole("button",{name:"Freeze obligations permanently"});
    expect(screen.getByText(/101 eligible participants/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Next participants"}));
    await screen.findByText(/Preview is stale or unavailable/);
    expect(loadObligationPreview).toHaveBeenNthCalledWith(2,ORG,EVENT,ACTOR,"head",100,0,token);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });
  it("renders unresolved officer diagnostics and never offers freeze",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview:{...preview,can_freeze:false,unresolved_officer_count:1},diagnostics:[{user_id:OUT,reason:"ambiguous_auth"}],offset:0,diagnosticOffset:0});
    render(<ObligationPreview event={event}/>);
    fireEvent.click(screen.getByRole("button",{name:"Refresh obligation preview"}));
    await screen.findByText(/ambiguous auth/);
    expect(screen.queryByRole("button",{name:"Freeze obligations permanently"})).not.toBeInTheDocument();
  });
  it("requires explicit reviewed token freeze and reconciliation acknowledgement",async()=>{
    vi.mocked(loadObligationPreview).mockResolvedValue({preview,diagnostics:[],offset:0,diagnosticOffset:0});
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
    expect(args.slice(5)).toEqual([2,"head"]);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Reload event"})).toBeInTheDocument());
    expect(screen.getByRole("button",{name:"Refresh obligation preview"})).toBeDisabled();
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
