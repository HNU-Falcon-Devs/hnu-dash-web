import {beforeEach,describe,it,expect,vi} from "vitest";
import {act,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {RegisteredCreateForm,RegisteredOpenForm,RegisteredSetupBoundary,RegisteredSetupForm,RegisteredAssignForm,EntryPager} from "./entry-forms";
import {createRegisteredEvent,mutateRegisteredEvent} from "./entry-actions";
import {ACTOR,ORG,EVENT,IN,OUT,context,openSummary,syncing,ready,cutoff} from "./test-fixtures";
import {OperationsEvidenceProvider,OperationsAssignmentGate,useOperationsEvidence,OpeningReadiness} from "./operations-evidence";
import {parseSummary,type Summary} from "./contract";
import {firstPage,type Snapshot} from "./manager";
import type {ManagedEvent,CreationIntent} from "./entry-contract";
const refresh=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({useRouter:()=>({refresh})}));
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
  it("renders no v1 creation form in recovery-only mode without a pending intent",()=>{
    const view=render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>);
    expect(view.container).toBeEmptyDOMElement();
    expect(createRegisteredEvent).not.toHaveBeenCalled();
  });
  it("offers only explicit exact retry for a pending v1 intent in recovery-only mode",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>);
    const form=screen.getByRole("form",{name:"Recover pending historical event creation"});
    expect(within(form).getByText(/Only this original payload can be retried/)).toBeInTheDocument();
    expect(within(form).queryByLabelText("Event title")).not.toBeInTheDocument();
    expect(within(form).queryByLabelText("Starts (Philippine time)")).not.toBeInTheDocument();
    expect(within(form).queryByRole("button",{name:"Create draft event"})).not.toBeInTheDocument();
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Response lost"));
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(intent,true);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(intent);
  });
  it("keeps confirmed v1 replay feedback visible after clearing the recovery form",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"confirmed",eventId:EVENT,createdAt:context.starts_at,replayed:true});
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>);
    const form=screen.getByRole("form",{name:"Recover pending historical event creation"});
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await waitFor(()=>{
      const status=screen.getByRole("status");
      expect(status).toBeVisible();
      expect(status).toHaveTextContent("Backend confirmed the original draft receipt");
      expect(status).toHaveTextContent("Exact replay. Event ID: "+EVENT);
      expect(status).toHaveFocus();
    });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Retry original creation"})).not.toBeInTheDocument();
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(intent,true);
  });
  it("clears a terminally rejected pending v1 intent and unblocks A2 creation",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"rejected",message:"This pending v1 request has no committed receipt. New v1 creation is retired; discard it and create a new A2 event."});
    render(<><RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>
      <RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={[{program_code:"BSIT",year_level:1}]}/></>);
    const form=screen.getByRole("form",{name:"Recover pending historical event creation"});
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await waitFor(()=>{
      const alert=screen.getByRole("alert");
      expect(alert).toBeVisible();
      expect(alert).toHaveTextContent("This pending v1 request has no committed receipt. New v1 creation is retired; discard it and create a new A2 event.");
      expect(alert).toHaveFocus();
    });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(screen.queryByRole("form",{name:"Recover pending historical event creation"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Retry original creation"})).not.toBeInTheDocument();
    const a2Form=screen.getByRole("form",{name:"Create A2 draft event"});
    expect(within(a2Form).getByLabelText("Event title")).toBeEnabled();
    expect(within(a2Form).getByRole("button",{name:"Create A2 draft event"})).toBeEnabled();
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(intent,true);
  });
  it("keeps a pending v1 request blocking new A2 creation",()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    render(<><RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>
      <RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled population={null}/></>);
    expect(screen.getByRole("form",{name:"Recover pending historical event creation"})).toBeInTheDocument();
    expect(screen.getByText(/An unresolved request belongs to the other obligation version/)).toBeInTheDocument();
    expect(screen.queryByRole("form",{name:"Create A2 draft event"})).not.toBeInTheDocument();
    expect(createRegisteredEvent).not.toHaveBeenCalled();
  });
  it("keeps a pending A2 request recoverable only through the A2 form",async()=>{
    const a2Intent={obligationVersion:2,actorId:ACTOR,organizationId:ORG,requestId:OUT,title:"Synthetic A2 event",
      startsAt:"2027-01-01T08:00:00+08:00",endsAt:"2027-01-01T13:00:00+08:00",
      audience:{regular:{mode:"selected",pairs:[{program_code:"BSIT",year_level:1}]},officer:{mode:"disabled",pairs:[]}}};
    sessionStorage.setItem(key,JSON.stringify(a2Intent));
    vi.mocked(createRegisteredEvent).mockResolvedValue({status:"unconfirmed",message:"Response lost"});
    render(<><RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>
      <RegisteredCreateForm actor={ACTOR} organizationId={ORG} version={2} enabled={false} population={null}/></>);
    expect(screen.queryByRole("form",{name:"Recover pending historical event creation"})).not.toBeInTheDocument();
    expect(screen.getByText(/An unresolved request belongs to the other obligation version/)).toBeInTheDocument();
    const form=screen.getByRole("form",{name:"Create A2 draft event"});
    expect(within(form).queryByLabelText("Event title")).not.toBeInTheDocument();
    fireEvent.click(within(form).getByLabelText(/Retry this exact original request/));
    fireEvent.submit(form);
    await waitFor(()=>expect(screen.getByRole("alert")).toHaveTextContent("Response lost"));
    expect(createRegisteredEvent).toHaveBeenCalledExactlyOnceWith(a2Intent,true);
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(a2Intent);
  });
  it("fails closed when creation intent storage is corrupt or unavailable",()=>{
    sessionStorage.setItem(key,"{invalid");
    const corrupt=render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>);
    expect(corrupt.getByRole("alert")).toHaveTextContent("Creation intent storage is unavailable or invalid");
    expect(corrupt.queryByRole("form")).not.toBeInTheDocument();
    corrupt.unmount();
    const getItem=vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw new Error("storage blocked");});
    render(<RegisteredCreateForm actor={ACTOR} organizationId={ORG} enabled={false} recoveryOnly/>);
    expect(screen.getByRole("alert")).toHaveTextContent("Creation intent storage is unavailable or invalid");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(createRegisteredEvent).not.toHaveBeenCalled();
    getItem.mockRestore();
  });
  it("does not expose a previous account's pending intent",()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    render(<RegisteredCreateForm actor={OUT} organizationId={ORG} enabled={false}/>);
    expect(screen.queryByText(/Unresolved original creation request/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Create draft event"})).not.toBeInTheDocument();
    expect(createRegisteredEvent).not.toHaveBeenCalled();
  });
  it("unlocks checkpoint creation only when the confirmed checkpoint is in refreshed props",async()=>{
    const draft={...event,roster_frozen_at:null,roster_count:null,capabilities:{...event.capabilities,can_edit:true}};
    const cpKey="dash:entry:checkpoint:"+ACTOR+":"+ORG+":"+EVENT;
    let created="";
    vi.mocked(mutateRegisteredEvent).mockImplementation(async(_kind,_org,_event,_actor,form)=>{
      created=String(form.get("checkpoint_id"));
      expect(sessionStorage.getItem(cpKey)).toBe(created);
      return {status:"success",message:"Backend confirmed the operation.",reloadRequired:true,confirmedRefresh:{kind:"checkpoint",checkpointId:created}};
    });
    const page=(e:ManagedEvent)=><RegisteredSetupBoundary event={e}>
      {e.checkpoints.map(x=><p key={x.checkpoint_id}>{x.label}</p>)}
      <RegisteredSetupForm event={e} kind="create-checkpoint" label="Create checkpoint">
        <input name="label" defaultValue="New checkpoint"/><input name="direction" defaultValue="IN"/>
        <input name="opens_at" defaultValue="2027-01-01T09:00"/><input name="closes_at" defaultValue="2027-01-01T10:00"/>
        <input name="sort_order" defaultValue="3"/>
      </RegisteredSetupForm>
      <button type="button">Sibling action</button>
    </RegisteredSetupBoundary>;
    const {rerender}=render(page(draft));
    fireEvent.submit(screen.getByRole("form",{name:"Create checkpoint"}));
    await screen.findByText(/Refreshed event state has not been verified/);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button",{name:"Create checkpoint"})).toBeDisabled();
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
    expect(sessionStorage.getItem(cpKey)).toBeNull();
    expect(screen.getByText(/Review authoritative event state before another setup action/)).toBeVisible();
    expect(screen.getByRole("button",{name:"Reload event"})).toBeVisible();
    await act(async()=>{fireEvent.submit(screen.getByRole("form",{name:"Create checkpoint"}));});
    expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
    rerender(page({...draft,checkpoints:[...draft.checkpoints,{...draft.checkpoints[0],checkpoint_id:created,label:"New checkpoint",sort_order:3}]}));
    expect(screen.getByText("New checkpoint")).toBeVisible();
    expect(screen.getByText(/Authoritative event state refreshed/)).toBeVisible();
    await waitFor(()=>expect(screen.getByRole("button",{name:"Create checkpoint"})).toBeEnabled());
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
    expect(screen.queryByRole("button",{name:"Reload event"})).not.toBeInTheDocument();
  });
  it("reports invalid A2 checkpoint category rules distinctly from negative sort order",async()=>{
    const a2Draft={...context,obligation_version:2 as const,state:"DRAFT" as const,
      audience:{regular:{mode:"selected" as const,pairs:[{program_code:"BSIT",year_level:1}]},officer:{mode:"disabled" as const,pairs:[]}},
      roster_frozen_at:null,opened_at:null,sync_deadline:null,checkpoints:[],roster_count:null,
      active_assignment_count:0,prepared_assignment_count:0,capabilities:{can_edit:true,can_freeze:false,can_assign:true,can_open:false}};
    render(<RegisteredSetupBoundary event={a2Draft}>
      <RegisteredSetupForm event={a2Draft} kind="create-checkpoint" label="Create checkpoint">
        <input name="label" defaultValue="Gate A"/><input name="direction" defaultValue="IN"/>
        <input name="opens_at" defaultValue="2027-01-01T09:00"/><input name="closes_at" defaultValue="2027-01-01T10:00"/>
        <input name="sort_order" defaultValue="0"/>
        <input name="regular_required" defaultValue="false"/><input name="regular_rate_centavos" defaultValue="500"/>
        <input name="officer_required" defaultValue="false"/><input name="officer_rate_centavos" defaultValue="0"/>
      </RegisteredSetupForm>
    </RegisteredSetupBoundary>);
    const form=screen.getByRole("form",{name:"Create checkpoint"});
    expect(within(form).queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    fireEvent.submit(form);
    const alert=await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid checkpoint category rules. Optional rates must be zero and rates must be integer centavos from 0 to 1,000,000.");
    expect(alert).not.toHaveTextContent("Sort order must be nonnegative.");
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
  });
  it("keeps opening confirmation after the open form disappears during route revalidation",async()=>{
    let finish!:(s:Awaited<ReturnType<typeof mutateRegisteredEvent>>)=>void;
    vi.mocked(mutateRegisteredEvent).mockImplementationOnce(async()=>new Promise(resolve=>{finish=resolve;}));
    const page=(e:ManagedEvent)=><RegisteredSetupBoundary event={e}>
      <p>{e.state}</p>
      {e.capabilities.can_open&&<RegisteredOpenForm event={e}/>}
      <RegisteredSetupForm event={e} kind="assign" label="Assign event Staff"/>
    </RegisteredSetupBoundary>;
    const {rerender}=render(page(event));
    fireEvent.click(screen.getByLabelText(/I confirm opening/));
    fireEvent.click(screen.getByLabelText(/I acknowledge opening/));
    fireEvent.submit(screen.getByRole("form",{name:"Open event"}));
    await waitFor(()=>expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button",{name:"Assign event Staff"})).toBeDisabled();
    const openedAt=context.starts_at;
    rerender(page({...event,state:"OPEN",opened_at:openedAt,capabilities:{...event.capabilities,can_open:false}}));
    expect(screen.getByRole("button",{name:"Assign event Staff"})).toBeDisabled();
    await act(async()=>finish({status:"success",message:"Backend confirmed the operation.",reloadRequired:true,confirmedRefresh:{kind:"open",openedAt}}));
    expect(screen.getByText("OPEN")).toBeVisible();
    expect(screen.getByText(/Authoritative event state refreshed/)).toBeVisible();
    expect(screen.queryByRole("button",{name:"Open event"})).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Assign event Staff"})).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });
  it("uses institutional labels alongside UUID and submits the exact selected UUID",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Outcome unconfirmed",reloadRequired:true});
    render(<RegisteredSetupBoundary event={event}><RegisteredAssignForm event={event} candidates={[{user_id:IN,full_name:"Synthetic Staff"},{user_id:OUT,full_name:null}]}/></RegisteredSetupBoundary>);
    const select=screen.getByRole("combobox",{name:"Assign active organization Staff"});
    expect(within(select).getByRole("option",{name:"Synthetic Staff · "+IN})).toHaveValue(IN);
    expect(within(select).getByRole("option",{name:"Name unavailable · "+OUT})).toHaveValue(OUT);
    fireEvent.change(select,{target:{value:OUT}});fireEvent.submit(screen.getByRole("form",{name:"Assign event Staff"}));
    await screen.findByText("Outcome unconfirmed");
    expect(vi.mocked(mutateRegisteredEvent).mock.calls[0][4].get("staff_user_id")).toBe(OUT);
    expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
  });
  it("requires separate labelled confirmation for zero prepared staff and gates other setup actions",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"error",message:"Outcome unconfirmed",reloadRequired:true});
    const {rerender}=render(<RegisteredSetupBoundary><RegisteredOpenForm event={event}/><RegisteredSetupForm event={event} kind="assign" label="Assign event Staff"/></RegisteredSetupBoundary>);
    const form=screen.getByRole("form",{name:"Open event"});
    const normal=within(form).getByLabelText(/I confirm opening/), warning=within(form).getByLabelText(/I acknowledge opening/);
    expect(normal).toBeRequired();expect(warning).toBeRequired();
    expect(warning).not.toBeChecked();
    expect(within(form).queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    rerender(<RegisteredSetupBoundary><RegisteredOpenForm event={{...event,prepared_assignment_count:1}}/><RegisteredSetupForm event={event} kind="assign" label="Assign event Staff"/></RegisteredSetupBoundary>);
    expect(within(screen.getByRole("form",{name:"Open event"})).queryByLabelText(/I acknowledge opening/)).not.toBeInTheDocument();
    expect(within(screen.getByRole("form",{name:"Open event"})).getAllByRole("checkbox")).toHaveLength(1);
    rerender(<RegisteredSetupBoundary><RegisteredOpenForm event={event}/><RegisteredSetupForm event={event} kind="assign" label="Assign event Staff"/></RegisteredSetupBoundary>);
    fireEvent.click(within(screen.getByRole("form",{name:"Open event"})).getByLabelText(/I confirm opening/));
    fireEvent.click(within(screen.getByRole("form",{name:"Open event"})).getByLabelText(/I acknowledge opening/));
    fireEvent.submit(screen.getByRole("form",{name:"Open event"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Reload event"})).toBeInTheDocument());
    expect(screen.getByRole("button",{name:"Assign event Staff"})).toBeDisabled();
    expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("registered Staff assignment lifecycle",()=>{
  const final={...ready,event_state:"FINALIZED",reconciliation_confirmed:true,can_finalize:false,finalized_at:cutoff,finalized_by:ACTOR,finalized_records:1};
  const candidates=[{user_id:IN,full_name:"Synthetic Staff"},{user_id:OUT,full_name:null}];
  const snapshot=(state:Summary["event_state"],eventId=EVENT):Snapshot=>{
    const raw=state==="FINALIZED"?final:state==="SYNCING"?syncing:{...openSummary,event_state:state};
    return {summary:parseSummary({...raw,event_id:eventId},eventId)!,preparations:[],claims:[],coverage:[],results:[],offsets:firstPage};
  };
  function Driver({eventId}:{eventId:string}){
    const {publish}=useOperationsEvidence()!;
    return <>{(["DRAFT","OPEN","SYNCING","FINALIZED"] as const).map(state=><button key={state} type="button" onClick={()=>publish(snapshot(state,eventId))}>{state} evidence</button>)}
      <button type="button" onClick={()=>publish(null)}>Evidence pending or unavailable</button>
      <button type="button" onClick={()=>publish(snapshot("SYNCING",OUT))}>Mismatched evidence</button></>;
  }
  function page(e:ManagedEvent,canAssign=e.capabilities.can_assign){
    return <OperationsEvidenceProvider key={e.actor_id+":"+e.organization_id+":"+e.event_id+":"+e.role} eventId={e.event_id} initialState={e.state}>
      <RegisteredSetupBoundary event={e}>
        <p>Existing assignment history</p>
        <RegisteredSetupForm event={e} kind="revoke" assignmentId={IN} staffOffset={0} label="Revoke Staff assignment">
          <label><input name="confirm_revoke" type="checkbox" value="yes" required/>Confirm exact revocation</label>
        </RegisteredSetupForm>
        <OperationsAssignmentGate eventId={e.event_id} initial={e.state} canAssign={canAssign} reloadHref="/operations">
          <RegisteredAssignForm event={e} candidates={candidates}/>
          <EntryPager root="/operations?members_page=" offset={100} hasNext name="Staff candidates"/>
        </OperationsAssignmentGate>
        <Driver eventId={e.event_id}/>
      </RegisteredSetupBoundary>
    </OperationsEvidenceProvider>;
  }
  const select=()=>screen.getByRole("combobox",{name:"Assign active organization Staff"});
  function expectBlocked(){
    expect(screen.queryByRole("combobox",{name:"Assign active organization Staff"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Assign event Staff"})).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation",{name:"Staff candidates pagination"})).not.toBeInTheDocument();
    expect(screen.getByText("Existing assignment history")).toBeVisible();
    expect(screen.getByRole("button",{name:"Revoke Staff assignment"})).toBeEnabled();
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
  }
  it.each(["DRAFT","OPEN"] as const)("preserves eligible %s and invalidates selection on pending/mismatched evidence",state=>{
    render(page({...event,state}));
    expect(within(select()).getByRole("option",{name:"Synthetic Staff · "+IN})).toHaveValue(IN);
    expect(within(select()).getByRole("option",{name:"Name unavailable · "+OUT})).toHaveValue(OUT);
    fireEvent.change(select(),{target:{value:OUT}});
    fireEvent.click(screen.getByRole("button",{name:"Evidence pending or unavailable"}));
    expectBlocked();
    expect(screen.getByRole("button",{name:"Reload event for Staff candidates"})).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:state+" evidence"}));
    expect(select()).toHaveValue("");
    fireEvent.click(screen.getByRole("button",{name:"Mismatched evidence"}));
    expectBlocked();
    fireEvent.click(screen.getByRole("button",{name:"OPEN evidence"}));
    expect(select()).toHaveValue("");
  });
  it.each(["SYNCING","FINALIZED"] as const)("removes assignment and pagination after %s; stale reads cannot reopen the same scope",state=>{
    const {rerender}=render(page({...event,state:"OPEN"}));
    fireEvent.change(select(),{target:{value:OUT}});
    const stale=screen.getByRole("form",{name:"Assign event Staff"});
    fireEvent.click(screen.getByRole("button",{name:state+" evidence"}));
    expectBlocked();
    fireEvent.submit(stale);
    fireEvent.click(screen.getByRole("button",{name:"Evidence pending or unavailable"}));
    expectBlocked();
    fireEvent.click(screen.getByRole("button",{name:"OPEN evidence"}));
    expectBlocked();
    rerender(page({...event,state:"OPEN"}));
    expectBlocked();
    rerender(page({...event,state:"OPEN",actor_id:OUT}));
    expect(select()).toHaveValue("");
  });
  it("never elevates a false page-load capability or an initially closed event",()=>{
    const {rerender}=render(page(event,false));
    fireEvent.click(screen.getByRole("button",{name:"OPEN evidence"}));
    expectBlocked();
    rerender(page({...event,state:"SYNCING"}));
    expectBlocked();
    rerender(page({...event,state:"OPEN"}));
    expectBlocked();
  });
  it("still dispatches an explicit exact revocation after assignment closure",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"success",message:"Backend confirmed revocation.",reloadRequired:true});
    render(page({...event,state:"OPEN"}));
    fireEvent.click(screen.getByRole("button",{name:"SYNCING evidence"}));
    expectBlocked();
    fireEvent.click(screen.getByLabelText("Confirm exact revocation"));
    fireEvent.submit(screen.getByRole("form",{name:"Revoke Staff assignment"}));
    await screen.findByText("Backend confirmed revocation.");
    expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
    const [kind,org,eventId,actor,form]=vi.mocked(mutateRegisteredEvent).mock.calls[0];
    expect([kind,org,eventId,actor]).toEqual(["revoke",ORG,EVENT,ACTOR]);
    expect(form.get("assignment_id")).toBe(IN);
    expect(form.get("staff_offset")).toBe("0");
    expect(form.get("confirm_revoke")).toBe("yes");
  });
  it("blocks a stale mounted assignment submit even when a caller renders the form outside the display gate",async()=>{
    render(<OperationsEvidenceProvider eventId={EVENT}><RegisteredSetupBoundary event={event}>
      <RegisteredAssignForm event={event} candidates={candidates}/>
      <Driver eventId={EVENT}/>
    </RegisteredSetupBoundary></OperationsEvidenceProvider>);
    fireEvent.change(select(),{target:{value:OUT}});
    fireEvent.click(screen.getByRole("button",{name:"SYNCING evidence"}));
    await act(async()=>{fireEvent.submit(screen.getByRole("form",{name:"Assign event Staff"}));});
    expect(screen.getByText(/Current Staff assignment lifecycle is unavailable/)).toBeVisible();
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
  });
});

describe("opening readiness presentation",()=>{
  const editable={...event,roster_frozen_at:null,roster_count:null,capabilities:{...event.capabilities,can_edit:true,can_freeze:true,can_open:false}};
  const renderReadiness=(e:ManagedEvent,organizerAvailable=false)=><OpeningReadiness event={e} checkpointsHref="/checkpoints" rosterHref="/roster" organizerAvailable={organizerAvailable}/>;
  it("identifies the first known unmet prerequisite and shows frozen readiness without making Staff mandatory",()=>{
    const {rerender}=render(renderReadiness({...editable,checkpoints:[]}));
    expect(screen.getByRole("status")).toHaveTextContent("Add a checkpoint first.");
    expect(screen.getByRole("link",{name:"Go to checkpoints"})).toHaveAttribute("href","/checkpoints");
    expect(screen.getByText("Not frozen")).toBeVisible();
    console.info("POLISH_RENDER readiness missing checkpoint",screen.getByRole("status").textContent);
    rerender(renderReadiness(editable));
    expect(screen.getByRole("status")).toHaveTextContent("The roster is not frozen");
    expect(screen.getByRole("link",{name:"Go to roster"})).toHaveAttribute("href","/roster");
    rerender(renderReadiness(event));
    expect(screen.getByText("Frozen · 2 entries")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Ready for explicit opening with the required zero-prepared-Staff acknowledgement");
    console.info("POLISH_RENDER readiness frozen",screen.getByRole("region",{name:"Opening prerequisites"}).textContent);
    rerender(renderReadiness({...event,capabilities:{...event.capabilities,can_open:false}}));
    expect(screen.getByRole("status")).toHaveTextContent("no additional prerequisite is assumed");
    expect(screen.queryByRole("link",{name:"Go to roster"})).not.toBeInTheDocument();
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
  });
  it("distinguishes OPEN from unavailable and closed organizer evidence",()=>{
    function Driver(){
      const {publish}=useOperationsEvidence()!;
      return <><button type="button" onClick={()=>publish(null)}>Lose evidence</button>
        <button type="button" onClick={()=>publish({summary:parseSummary(syncing,EVENT)!,preparations:[],claims:[],coverage:[],results:[],offsets:firstPage})}>Close evidence</button></>;
    }
    const opened={...event,state:"OPEN" as const,capabilities:{...event.capabilities,can_open:false}};
    render(<OperationsEvidenceProvider eventId={EVENT} initialState="OPEN">{renderReadiness(opened,true)}<Driver/></OperationsEvidenceProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("Collection is open");
    expect(screen.getByRole("link",{name:"Go to organizer"})).toHaveAttribute("href","#organizer");
    fireEvent.click(screen.getByRole("button",{name:"Lose evidence"}));
    expect(screen.getByRole("status")).toHaveTextContent("Current lifecycle evidence is unavailable");
    expect(screen.queryByRole("link",{name:"Go to organizer"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Close evidence"}));
    expect(screen.getByRole("status")).toHaveTextContent("Opening is no longer applicable");
    expect(mutateRegisteredEvent).not.toHaveBeenCalled();
  });
});

it("refreshes confirmed freeze once and keeps sibling setup locked until the exact frozen receipt appears",async()=>{
  const unfrozen:ManagedEvent={...event,roster_frozen_at:null,roster_count:null};
  const frozenAt="2026-12-31T23:00:00Z";
  vi.mocked(mutateRegisteredEvent).mockResolvedValue({status:"success",message:"Backend confirmed freeze",reloadRequired:true,confirmedRefresh:{kind:"freeze",frozenAt,rosterCount:2}});
  const scene=(value:ManagedEvent)=><RegisteredSetupBoundary event={value}>
    <RegisteredSetupForm event={value} kind="freeze" label="Freeze test"/>
    <button type="button">Sibling action</button>
  </RegisteredSetupBoundary>;
  const view=render(scene(unfrozen));
  fireEvent.submit(screen.getByRole("form",{name:"Freeze test"}));
  await screen.findByText(/Backend confirmed freeze/);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
  view.rerender(scene({...unfrozen,roster_frozen_at:frozenAt,roster_count:1}));
  expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
  view.rerender(scene({...unfrozen,roster_frozen_at:frozenAt,roster_count:2}));
  expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
  expect(mutateRegisteredEvent).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

describe("confirmed-refresh paths, format independence, external updates, and scope fencing",()=>{
  const a2Point={...context.checkpoints[0],regular_required:true,regular_rate_centavos:500,officer_required:false,officer_rate_centavos:0};
  const a2Audience={regular:{mode:"selected" as const,pairs:[{program_code:"BSIT",year_level:1}]},officer:{mode:"disabled" as const,pairs:[]}};
  const a2Draft={...context,obligation_version:2 as const,state:"DRAFT" as const,audience:a2Audience,roster_frozen_at:null,opened_at:null,sync_deadline:null,
    checkpoints:[a2Point],roster_count:null,active_assignment_count:0,prepared_assignment_count:0,capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};

  it("verifies draft update across reordered audience keys and does not re-lock on subsequent external prop changes",async()=>{
    const reorderedAudience={officer:{pairs:[],mode:"disabled" as const},regular:{pairs:[{year_level:1,program_code:"BSIT"}],mode:"selected" as const}};
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({
      status:"success",message:"Draft saved",reloadRequired:true,
      confirmedRefresh:{kind:"draft",title:"Updated Title",startsAt:"2027-01-01T00:00:00Z",endsAt:"2027-01-01T05:00:00Z",audience:a2Audience},
    });
    const scene=(e:typeof a2Draft)=><RegisteredSetupBoundary event={e}>
      <RegisteredSetupForm event={e} kind="edit" label="Save draft changes"/>
      <button type="button">Sibling action</button>
    </RegisteredSetupBoundary>;
    const view=render(scene(a2Draft));
    expect(screen.queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole("form",{name:"Save draft changes"}));
    await screen.findByText(/Draft saved/);
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
    const updated={...a2Draft,title:"Updated Title",starts_at:"2027-01-01T00:00:00+00:00",ends_at:"2027-01-01T05:00:00+00:00",audience:reorderedAudience};
    view.rerender(scene(updated));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
    expect(screen.getByText(/Authoritative event state refreshed/)).toBeVisible();
    // Legitimate external change after refresh must NOT re-lock controls.
    view.rerender(scene({...updated,title:"Later External Title"}));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
    expect(screen.queryByRole("button",{name:"Reload event"})).not.toBeInTheDocument();
  });

  it("verifies checkpoint update across equivalent timestamp formats and checkpoint deletion",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValueOnce({
      status:"success",message:"Checkpoint updated",reloadRequired:true,
      confirmedRefresh:{kind:"checkpoint-update",checkpointId:a2Point.checkpoint_id,label:"Gate B",direction:"IN",
        opensAt:"2027-01-01T00:00:00Z",closesAt:"2027-01-01T02:00:00Z",sortOrder:1,
        rules:{regular_required:true,regular_rate_centavos:500,officer_required:false,officer_rate_centavos:0}},
    }).mockResolvedValueOnce({
      status:"success",message:"Checkpoint deleted",reloadRequired:true,
      confirmedRefresh:{kind:"checkpoint-delete",checkpointId:a2Point.checkpoint_id},
    });
    const scene=(e:typeof a2Draft)=><RegisteredSetupBoundary event={e}>
      <RegisteredSetupForm event={e} kind="update-checkpoint" checkpointId={a2Point.checkpoint_id} label="Update cp"/>
      <RegisteredSetupForm event={e} kind="delete-checkpoint" checkpointId={a2Point.checkpoint_id} label="Delete cp"/>
      <button type="button">Sibling action</button>
    </RegisteredSetupBoundary>;
    const view=render(scene(a2Draft));
    const updateForm=screen.getByRole("form",{name:"Update cp"});
    expect(within(updateForm).queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    fireEvent.submit(updateForm);
    await screen.findByText(/Checkpoint updated/);
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
    const updatedEvent={...a2Draft,checkpoints:[{...a2Point,label:"Gate B",opens_at:"2027-01-01T00:00:00.000+00:00",closes_at:"2027-01-01T02:00:00.000+00:00",sort_order:1}]};
    view.rerender(scene(updatedEvent));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();

    const deleteForm=screen.getByRole("form",{name:"Delete cp"});
    fireEvent.click(within(deleteForm).getByLabelText(/I reviewed current setup/));
    fireEvent.submit(deleteForm);
    await screen.findByText(/Checkpoint deleted/);
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
    view.rerender(scene({...updatedEvent,checkpoints:[]}));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
  });

  it("verifies publication grace refresh without re-locking on later external grace changes and clears stale confirmation on account/org switch",async()=>{
    vi.mocked(mutateRegisteredEvent).mockResolvedValue({
      status:"success",message:"Grace saved",reloadRequired:true,
      confirmedRefresh:{kind:"publication-grace",days:14,revision:"2"},
    });
    const scene=(e:typeof a2Draft,grace:{grace_days:number;revision:string}|null)=><RegisteredSetupBoundary event={e} publicationGrace={grace}>
      <RegisteredSetupForm event={e} kind="publication-grace" label="Save grace"/>
      <button type="button">Sibling action</button>
    </RegisteredSetupBoundary>;
    const view=render(scene(a2Draft,{grace_days:7,revision:"1"}));
    expect(screen.queryByLabelText(/I reviewed current setup/)).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole("form",{name:"Save grace"}));
    await screen.findByText(/Grace saved/);
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeDisabled();
    view.rerender(scene(a2Draft,{grace_days:14,revision:"2"}));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
    // Later external grace update must not re-lock controls.
    view.rerender(scene(a2Draft,{grace_days:21,revision:"3"}));
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
    // Switching account or organization must clear stale confirmation state.
    view.rerender(scene({...a2Draft,actor_id:OUT},{grace_days:7,revision:"1"}));
    expect(screen.queryByText(/Grace saved/)).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Sibling action"})).toBeEnabled();
  });
});
