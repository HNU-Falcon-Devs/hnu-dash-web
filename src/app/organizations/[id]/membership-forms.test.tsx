import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssignMembershipForm, MembershipEditor } from "./membership-forms";
import { assignMembership, prepareMembership, updateMembership } from "./actions";
import { type Intent, type PrepareResult, type Outcome, type AssignmentStatus, type UpdateStatus } from "./membership-contract";

vi.mock("./actions", () => ({ assignMembership: vi.fn(), prepareMembership: vi.fn(), updateMembership: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const authority = { actorId: "44444444-4444-4444-8444-444444444444", mode: "admin" as const };
const intent: Intent = { authority, organizationId:org,email:"test@hnu.edu.ph",role:"staff",requestId:user,token:"test-only",executeBefore:"2099-01-01T00:00:00Z",replayBefore:"2099-01-30T00:00:00Z" };
const click = (name: string) => fireEvent.click(screen.getByRole("button",{name}));
function review() {
  render(<AssignMembershipForm authority={authority} organizationId={org} organizationName="Synthetic Organization" />);
  fireEvent.change(screen.getByLabelText("HNU email address"),{target:{value:" TEST@hnu.edu.ph "}});
  click("Review assignment");
}
function confirm() {
  fireEvent.click(screen.getByRole("checkbox"));
  click("Confirm assignment");
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prepareMembership).mockResolvedValue({status:"intent_issued",intent});
});
describe("membership confirmation and recovery",()=>{
  it("requires reviewed details and deliberate confirmation before minting",async()=>{
    review();
    expect(prepareMembership).not.toHaveBeenCalled();
    expect(screen.getByText(/Assign test@hnu.edu.ph as staff in Synthetic Organization/)).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Confirm assignment"})).toBeDisabled();
    vi.mocked(assignMembership).mockResolvedValue({status:"assigned",replayed:false,retryAfter:null});
    confirm();
    await screen.findByText("Backend confirmed the membership assignment.");
    expect(prepareMembership).toHaveBeenCalledWith({organizationId:org,email:"test@hnu.edu.ph",role:"staff",authority});
    expect(assignMembership).toHaveBeenCalledOnce();
  });
  it("retains exact intent on unknown response and replays without minting",async()=>{
    vi.mocked(assignMembership).mockRejectedValueOnce(new Error("transport")).mockResolvedValueOnce({status:"assigned",replayed:true,retryAfter:null});
    review();confirm();
    await screen.findByText(/Assignment outcome unknown/);
    expect(screen.getByLabelText("HNU email address")).toBeDisabled();
    click("Retry exact intent");
    await screen.findByText(/Historical receipt only/);
    expect(prepareMembership).toHaveBeenCalledOnce();
    expect(assignMembership).toHaveBeenNthCalledWith(1,intent);
    expect(assignMembership).toHaveBeenNthCalledWith(2,intent);
  });
  it("rate limit retains intent; busy requires new deliberate review",async()=>{
    vi.mocked(assignMembership).mockResolvedValueOnce({status:"rate_limited",replayed:false,retryAfter:1}).mockResolvedValueOnce({status:"busy",replayed:false,retryAfter:null});
    review();confirm();
    await screen.findByText(/Rate limited/);
    click("Retry exact intent");
    await screen.findByText(/Membership management is busy/);
    expect(screen.queryByRole("button",{name:"Retry exact intent"})).not.toBeInTheDocument();
    expect(prepareMembership).toHaveBeenCalledOnce();
  });
  it("requires reconciliation before abandoning an expired intent",async()=>{
    vi.mocked(assignMembership).mockResolvedValue({status:"request_expired",replayed:false,retryAfter:null});
    review();confirm();
    await screen.findByRole("button",{name:"Start a new review"});
    expect(screen.getByRole("button",{name:"Start a new review"})).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    click("Start a new review");
    expect(screen.getByRole("button",{name:"Review assignment"})).toBeEnabled();
    expect(prepareMembership).toHaveBeenCalledOnce();
  });
  it("requires revision confirmation and never auto-retries stale update",async()=>{
    vi.mocked(updateMembership).mockResolvedValue({status:"state_conflict",replayed:false,retryAfter:null});
    render(<MembershipEditor authority={authority} organizationId={org} userId={user} role="staff" active revision="9007199254740993" />);
    const form=screen.getByRole("form",{name:"Edit membership "+user});
    fireEvent.change(within(form).getByLabelText("Status"),{target:{value:"false"}});
    click("Review changes");
    expect(updateMembership).not.toHaveBeenCalled();
    expect(screen.getByText(/revision 9007199254740993/)).toBeInTheDocument();
    click("Confirm changes");
    await screen.findByText(/Membership changed since/);
    await waitFor(()=>expect(updateMembership).toHaveBeenCalledOnce());
    expect(updateMembership).toHaveBeenCalledWith({organizationId:org,userId:user,role:"staff",active:false,revision:"9007199254740993",authority});
    expect(screen.getByRole("button",{name:"Review changes"})).toBeDisabled();
  });
  it.each(["updated","unchanged"] as const)("keeps editor unlocked after confirmed %s membership response",async status=>{
    vi.mocked(updateMembership).mockResolvedValue({status,replayed:false,retryAfter:null});
    render(<MembershipEditor authority={authority} organizationId={org} userId={user} role="staff" active revision="2" />);
    const form=screen.getByRole("form",{name:"Edit membership "+user});
    fireEvent.change(within(form).getByLabelText("Status"),{target:{value:"false"}});
    click("Review changes");
    click("Confirm changes");
    await waitFor(()=>expect(updateMembership).toHaveBeenCalledOnce());
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review changes"})).toBeEnabled());
    expect(screen.queryByRole("button",{name:"Review current membership"})).not.toBeInTheDocument();
  });
  it("locks editor for reconciliation after unknown membership response",async()=>{
    vi.mocked(updateMembership).mockResolvedValue({status:"unknown"});
    render(<MembershipEditor authority={authority} organizationId={org} userId={user} role="staff" active revision="2" />);
    click("Review changes");
    click("Confirm changes");
    await screen.findByText(/Update outcome unknown/);
    expect(screen.getByRole("button",{name:"Review changes"})).toBeDisabled();
    expect(screen.getByRole("button",{name:"Review current membership"})).toBeEnabled();
  });
});

const head = { actorId:authority.actorId,mode:"head" as const,headRevision:"7" };
const headIntent = {...intent,authority:head};
describe("delegated Staff forms", () => {
  it("only offers Staff and reconciles historical protected-target outcome", async () => {
    vi.mocked(prepareMembership).mockResolvedValue({status:"intent_issued",intent:headIntent});
    vi.mocked(assignMembership).mockResolvedValueOnce({status:"unknown"}).mockResolvedValueOnce({status:"membership_unavailable",replayed:true,retryAfter:null});
    render(<AssignMembershipForm authority={head} organizationId={org} organizationName="Synthetic Organization" />);
    expect(screen.queryByLabelText("Role")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("HNU email address"),{target:{value:"test@hnu.edu.ph"}});
    click("Review assignment");confirm();
    await screen.findByText(/Assignment outcome unknown/);
    click("Retry exact intent");
    await screen.findByText(/Historical receipt only/);
    expect(prepareMembership).toHaveBeenCalledOnce();
    expect(assignMembership).toHaveBeenNthCalledWith(1,headIntent);
    expect(assignMembership).toHaveBeenNthCalledWith(2,headIntent);
  });
  it.each([true,false])("warns about scanner revocation for Staff transition from active=%s", async active => {
    render(<MembershipEditor authority={head} organizationId={org} userId={user} role="staff" active={active} revision="2" />);
    expect(screen.queryByLabelText("Role")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Status"),{target:{value:String(!active)}});
    click("Review changes");
    expect(screen.getByText(/Existing scanner assignments in this organization will be revoked/)).toHaveTextContent("Pending evidence is preserved");
    expect(screen.getByText(/fresh explicit event assignments/)).toBeInTheDocument();
    expect(updateMembership).not.toHaveBeenCalled();
  });
  it("abandons stale preparation when actor, organization or authority changes", async () => {
    let finish!: (v:PrepareResult)=>void;
    vi.mocked(prepareMembership).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const view=render(<AssignMembershipForm authority={head} organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.change(screen.getByLabelText("HNU email address"),{target:{value:"test@hnu.edu.ph"}});
    click("Review assignment");confirm();
    await waitFor(()=>expect(prepareMembership).toHaveBeenCalledOnce());
    view.rerender(<AssignMembershipForm authority={authority} organizationId={user} organizationName="Other Organization" />);
    await act(async()=>finish({status:"intent_issued",intent:headIntent}));
    expect(assignMembership).not.toHaveBeenCalled();
    expect(screen.getByLabelText("HNU email address")).toHaveValue("");
    expect(screen.getByRole("button",{name:"Review assignment"})).toBeEnabled();
  });
  it("does not carry an unknown Head intent into a restored tenure", async () => {
    vi.mocked(prepareMembership).mockResolvedValue({status:"intent_issued",intent:headIntent});
    vi.mocked(assignMembership).mockResolvedValue({status:"unknown"});
    const view=render(<AssignMembershipForm authority={head} organizationId={org} organizationName="Synthetic Organization" />);
    fireEvent.change(screen.getByLabelText("HNU email address"),{target:{value:"test@hnu.edu.ph"}});
    click("Review assignment");confirm();
    await screen.findByText(/Assignment outcome unknown/);
    view.rerender(<AssignMembershipForm authority={{...head,headRevision:"8"}} organizationId={org} organizationName="Synthetic Organization" />);
    expect(screen.queryByRole("button",{name:"Retry exact intent"})).not.toBeInTheDocument();
    expect(screen.getByText(/reconcile it with an authorized operator/)).toBeInTheDocument();
    expect(assignMembership).toHaveBeenCalledOnce();
  });
});

it("does not publish an in-flight assignment receipt into a different actor scope", async () => {
  let finish!: (v:Outcome<AssignmentStatus>)=>void;
  vi.mocked(prepareMembership).mockResolvedValue({status:"intent_issued",intent:headIntent});
  vi.mocked(assignMembership).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<AssignMembershipForm authority={head} organizationId={org} organizationName="Synthetic Organization" />);
  fireEvent.change(screen.getByLabelText("HNU email address"),{target:{value:"test@hnu.edu.ph"}});
  click("Review assignment");confirm();
  await waitFor(()=>expect(assignMembership).toHaveBeenCalledOnce());
  view.rerender(<AssignMembershipForm authority={{...head,actorId:user}} organizationId={org} organizationName="Synthetic Organization" />);
  await act(async()=>finish({status:"assigned",replayed:false,retryAfter:null}));
  expect(screen.queryByText("Backend confirmed the membership assignment.")).not.toBeInTheDocument();
  expect(screen.getByLabelText("HNU email address")).toHaveValue("");
  expect(assignMembership).toHaveBeenCalledOnce();
});

it("does not publish a pending update after switching organization or actor", async () => {
  let finish!: (v:Outcome<UpdateStatus>)=>void;
  vi.mocked(updateMembership).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<MembershipEditor authority={head} organizationId={org} userId={user} role="staff" active revision="2" />);
  fireEvent.change(screen.getByLabelText("Status"),{target:{value:"false"}});
  click("Review changes");click("Confirm changes");
  await waitFor(()=>expect(updateMembership).toHaveBeenCalledOnce());
  view.rerender(<MembershipEditor authority={authority} organizationId={user} userId={org} role="staff" active revision="1" />);
  await act(async()=>finish({status:"updated",replayed:false,retryAfter:null}));
  expect(screen.queryByText("Backend confirmed the membership update.")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Status")).toHaveValue("true");
  expect(updateMembership).toHaveBeenCalledOnce();
});
