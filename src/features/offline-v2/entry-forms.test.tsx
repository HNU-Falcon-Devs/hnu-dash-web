import {beforeEach,describe,it,expect,vi} from "vitest";
import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {RegisteredCreateForm,RegisteredOpenForm,RegisteredSetupBoundary,RegisteredSetupForm} from "./entry-forms";
import {createRegisteredEvent,mutateRegisteredEvent} from "./entry-actions";
import {ACTOR,ORG,EVENT,IN,OUT,context} from "./test-fixtures";
import type {ManagedEvent,CreationIntent} from "./entry-contract";
vi.mock("./entry-actions",()=>({createRegisteredEvent:vi.fn(),mutateRegisteredEvent:vi.fn()}));
const intent:CreationIntent={actorId:ACTOR,organizationId:ORG,requestId:IN,title:"Synthetic event",startsAt:"2027-01-01T08:00:00+08:00",endsAt:"2027-01-01T13:00:00+08:00",yearLevels:[1,2]};
const key="dash:entry:create:"+ACTOR+":"+ORG;
const event:ManagedEvent={...context,checkpoints:context.checkpoints.slice(),state:"DRAFT",target_year_levels:[1,2],roster_frozen_at:"2026-12-31T23:00:00Z",opened_at:null,sync_deadline:null,roster_count:2,
  active_assignment_count:0,prepared_assignment_count:0,capabilities:{can_edit:false,can_freeze:false,can_assign:true,can_open:true}};
beforeEach(()=>{vi.clearAllMocks();sessionStorage.clear();});
describe("registered entry interaction",()=>{
  it("persists normalized creation before the first dispatch, retaining it after a lost response",async()=>{
    vi.mocked(createRegisteredEvent).mockImplementation(async(original,retry)=>{
      expect(retry).toBe(false);
      expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(original);
      expect(original).toMatchObject({actorId:ACTOR,organizationId:ORG,title:"Synthetic event",
        startsAt:"2027-01-01T08:00:00+08:00",endsAt:"2027-01-01T13:00:00+08:00",yearLevels:[1,2,3,4]});
      return {status:"unconfirmed",message:"Response lost"};
    });
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled/>);
    fireEvent.change(screen.getByLabelText("Event title"),{target:{value:"  Synthetic event  "}});
    fireEvent.change(screen.getByLabelText("Starts (Philippine time)"),{target:{value:"2027-01-01T08:00"}});
    fireEvent.change(screen.getByLabelText("Ends (Philippine time)"),{target:{value:"2027-01-01T13:00"}});
    fireEvent.submit(screen.getByRole("form",{name:"Create draft event"}));
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Response lost"));
    expect(createRegisteredEvent).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(key)).not.toBeNull();
  });
  it("keeps the original intent through ambiguity, remount and disabled admission",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    const first=render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false}/>);
    expect(screen.queryByLabelText("Event title")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Retry this exact original request/));
    fireEvent.submit(screen.getByRole("form",{name:"Create draft event"}));
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Response lost"));
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(createRegisteredEvent).toHaveBeenCalledWith(intent,true);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(intent);
    first.unmount();
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"confirmed",eventId:EVENT,createdAt:context.starts_at,replayed:true});
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false}/>);
    fireEvent.click(screen.getByLabelText(/Retry this exact original request/));
    fireEvent.submit(screen.getByRole("form",{name:"Create draft event"}));
    await waitFor(()=>expect(sessionStorage.getItem(key)).toBeNull());
    expect(createRegisteredEvent).toHaveBeenLastCalledWith(intent,true);
  });
  it("does not expose a previous account's pending intent",()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    render(<RegisteredCreateForm actor={OUT} organizationId={ORG} enabled={false}/>);
    expect(screen.queryByText(/Unresolved original creation request/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Create draft event"})).not.toBeInTheDocument();
    expect(createRegisteredEvent).not.toHaveBeenCalled();
  });
  it("requires separate labelled confirmation for zero prepared staff and gates other setup actions",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Outcome unconfirmed",reloadRequired:true});
    render(<RegisteredSetupBoundary><RegisteredOpenForm event={event}/><RegisteredSetupForm event={event} kind="assign" label="Assign event Staff"/></RegisteredSetupBoundary>);
    const form=screen.getByRole("form",{name:"Open policy-2 event"});
    const normal=within(form).getByLabelText(/I confirm opening/), warning=within(form).getByLabelText(/I acknowledge opening/);
    expect(normal).toBeRequired();expect(warning).toBeRequired();
    expect(warning).not.toBeChecked();
    fireEvent.click(normal);fireEvent.click(warning);fireEvent.submit(form);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Reload event"})).toBeInTheDocument());
    expect(screen.getByRole("button",{name:"Assign event Staff"})).toBeDisabled();
    expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
  });
});
