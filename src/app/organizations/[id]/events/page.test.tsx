import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import OrganizationEventsPage from "./page";
import { entryList, obligationList, readPublicationEligibility } from "@/features/offline-v2/entry-server";
vi.mock("@/features/offline-v2/entry-server",()=>({entryList:vi.fn(),obligationList:vi.fn(),readPublicationEligibility:vi.fn()}));

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(),sameVerifiedSession:vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => { throw new Error(`Redirect to ${url}`); }),
  notFound: vi.fn(() => { throw new Error("Not found"); }),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const EVENT = "22222222-2222-4222-8222-222222222222";
const orgOne = vi.fn();
const orgEq = vi.fn(() => ({ maybeSingle: orgOne }));
const orgSelect = vi.fn(() => ({ eq: orgEq }));
const eventRange = vi.fn();
const eventIdOrder = vi.fn(() => ({ range: eventRange }));
const eventOrder = vi.fn(() => ({ order: eventIdOrder }));
const eventPolicyEq = vi.fn(() => ({ order: eventOrder }));
const eventEq = vi.fn(() => ({ eq: eventPolicyEq }));
const eventSelect = vi.fn(() => ({ eq: eventEq }));
const from = vi.fn((table: string) => table === "organizations" ? { select: orgSelect } : { select: eventSelect });
const rpc = vi.fn();

const draft = {
  policy_version: 1, id: EVENT, organization_id: ORG, title: "General Assembly",
  starts_at: "2026-12-05T01:00:00Z", ends_at: "2026-12-05T03:00:00Z",
  target_year_levels: [1, 3], state: "DRAFT", roster_frozen_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", email: "staff@hnu.edu.ph",actor:EVENT,client:{from,rpc} } as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  orgOne.mockResolvedValue({ data: { id: ORG, name: "COECS", slug: "coecs" }, error: null });
  eventRange.mockResolvedValue({ data: [draft], count: 1, error: null });
  vi.mocked(entryList).mockResolvedValue({items:[],total:0,creation_enabled:true,actor:EVENT});
  vi.mocked(obligationList).mockResolvedValue(null);
  vi.mocked(readPublicationEligibility).mockResolvedValue(null);
  rpc.mockResolvedValue({ data: false, error: null });
});

async function display(id = ORG) {
  render(<Providers>{await OrganizationEventsPage({ params: Promise.resolve({ id }) })}</Providers>);
}

describe("organization-scoped draft event page", () => {
  it("shows RLS-visible events, schedule in Manila, years and state to Staff without controls", async () => {
    await display();
    expect(from).toHaveBeenCalledWith("events");
    expect(eventSelect).toHaveBeenCalledWith("id,organization_id,title,starts_at,ends_at,target_year_levels,state,roster_frozen_at,policy_version",{count:"exact"});
    expect(eventEq).toHaveBeenCalledWith("organization_id", ORG);
    expect(eventOrder).toHaveBeenCalledWith("starts_at", { ascending: true });
    expect(eventPolicyEq).toHaveBeenCalledWith("policy_version",1);
    expect(eventRange).toHaveBeenCalledWith(0,99);
    expect(rpc).toHaveBeenCalledWith("can_manage_org", { org_id: ORG });
    const list = screen.getByRole("list", { name: "Organization events" });
    expect(within(list).getByText("General Assembly")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: "View checkpoints" }))
      .toHaveAttribute("href", `/organizations/${ORG}/events/${EVENT}/checkpoints`);
    expect(screen.queryByRole("link", { name: "Manage roster" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Manage Staff & activation" })).not.toBeInTheDocument();
    expect(within(list).getByText("DRAFT")).toBeInTheDocument();
    expect(within(list).getByText("1, 3")).toBeInTheDocument();
    expect(within(list).getByText(/9:00/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Create draft event" })).not.toBeInTheDocument();
    expect(screen.queryByText("Edit draft")).not.toBeInTheDocument();
  });

  it("shows edit controls when Backend approves active leader or admin", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await display();
    expect(screen.queryByRole("form", { name: "Create draft event" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Recover pending historical event creation" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage roster" }))
      .toHaveAttribute("href", `/organizations/${ORG}/events/${EVENT}/roster`);
    expect(screen.getByRole("link", { name: "Manage Staff & activation" }))
      .toHaveAttribute("href", `/organizations/${ORG}/events/${EVENT}/operations`);
    const edit = screen.getByRole("form", { name: "Edit draft event General Assembly" });
    expect(edit).toBeInTheDocument();
    expect(within(edit).getByLabelText("Event title")).toHaveValue("General Assembly");
    expect(within(edit).getByLabelText("Starts (Philippine time)")).toHaveValue("2026-12-05T09:00");
    expect(within(edit).getByLabelText("Ends (Philippine time)")).toHaveValue("2026-12-05T11:00");
  });

  it("hides edit controls for non-DRAFT or frozen events even for managers", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    eventRange.mockResolvedValue({ data: [{ ...draft, state: "OPEN" }, { ...draft, id: "event-frozen", roster_frozen_at: "2026-12-01T00:00:00Z" }], count:2, error: null });
    await display();
    expect(screen.queryByRole("form", { name: "Create draft event" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Recover pending historical event creation" })).not.toBeInTheDocument();
    expect(screen.queryByText("Edit draft")).not.toBeInTheDocument();
  });

  it("hides controls if Backend authorization RPC errors", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    await display();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not verify event-management permissions");
    expect(screen.queryByRole("form", { name: "Create draft event" })).not.toBeInTheDocument();
    expect(screen.getByText("General Assembly")).toBeInTheDocument();
  });

  it("shows empty or failed list states without dummy records", async () => {
    eventRange.mockResolvedValueOnce({ data: [], count:0, error: null });
    await display();
    expect(screen.getByText(/^No events are visible in this organization/)).toBeInTheDocument();
  });

  it("rejects missing/RLS-invisible organizations", async () => {
    orgOne.mockResolvedValue({ data: null, error: null });
    await expect(OrganizationEventsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Not found");
    expect(eventSelect).not.toHaveBeenCalled();
  });

  it("rejects malformed IDs without DB reads", async () => {
    await expect(OrganizationEventsPage({ params: Promise.resolve({ id: "invalid" }) })).rejects.toThrow("Not found");
    expect(from).not.toHaveBeenCalled();
  });

  it("renders safe organization and event query errors", async () => {
    orgOne.mockResolvedValueOnce({ data: null, error: { message: "private" } });
    await display();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load this organization");
  });

  it("does not offer legacy creation when policy-2 discovery fails", async () => {
    rpc.mockResolvedValue({data:true,error:null});
    vi.mocked(entryList).mockResolvedValue(null);
    await display();
    expect(screen.queryByRole("button",{name:"Create draft event"})).not.toBeInTheDocument();
    expect(screen.getByText(/Policy-2 event discovery is unavailable/)).toBeInTheDocument();
    expect(screen.getByText("General Assembly")).toBeInTheDocument();
  });

  it("redirects signed-out and denied sessions before accessing events", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "signed-out" });
    await expect(OrganizationEventsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Redirect to /login");
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status: "denied" });
    await expect(OrganizationEventsPage({ params: Promise.resolve({ id: ORG }) })).rejects.toThrow("Redirect to /login?error=access_denied");
    expect(from).not.toHaveBeenCalled();
  });

  it("fails closed on verification outages", async () => {
    vi.mocked(getVerifiedSession).mockResolvedValue({ status: "error" });
    await display();
    expect(screen.getByRole("alert")).toHaveTextContent("Events are unavailable");
    expect(from).not.toHaveBeenCalled();
  });
});

it("lists historical and A2 operations separately while exposing only A2 creation",async()=>{
  rpc.mockResolvedValue({data:true,error:null});
  vi.mocked(entryList).mockResolvedValue({actor:EVENT,creation_enabled:true,total:1,items:[{
    event_id:EVENT,organization_id:ORG,title:"Historical policy-2",starts_at:draft.starts_at,ends_at:draft.ends_at,
    target_year_levels:[1,3],state:"DRAFT",roster_frozen_at:null,
  }] as never});
  vi.mocked(obligationList).mockResolvedValue({actor:EVENT,email:"staff@hnu.edu.ph",creation_enabled:true,total:1,population:[{program_code:"BSIT",year_level:1}],
    items:[{policy_version:2,obligation_version:2,event_id:EVENT,organization_id:ORG,title:"A2 synthetic",starts_at:draft.starts_at,ends_at:draft.ends_at,
      state:"DRAFT",roster_frozen_at:null,opened_at:null,closed_at:null,sync_deadline:null,
      audience:{regular:{mode:"selected",pairs:[{program_code:"BSIT",year_level:1}]},officer:{mode:"disabled",pairs:[]}}}]});
  await display();
  const historical=screen.getByRole("list",{name:"Registered policy-2 events"});
  expect(within(historical).getByText("Historical policy-2")).toBeInTheDocument();
  expect(within(historical).getByRole("link",{name:"View checkpoints and edit draft"})).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/checkpoints?policy=2`);
  expect(within(historical).getByRole("link",{name:"Manage roster"})).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/roster?policy=2`);
  expect(within(historical).getByRole("link",{name:"Manage Staff & operations"})).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/operations?policy=2`);
  const list=screen.getByRole("list",{name:"A2 obligation events"});
  expect(within(list).getByRole("link",{name:"Manage roster"})).toHaveAttribute("href",`/organizations/${ORG}/events/${EVENT}/roster?policy=2&obligation=2`);
  expect(screen.getByRole("form",{name:"Create A2 draft event"})).toBeInTheDocument();
  expect(screen.queryByRole("form",{name:"Create draft event"})).not.toBeInTheDocument();
  expect(screen.queryByRole("form",{name:"Recover pending historical event creation"})).not.toBeInTheDocument();
});

it("shows exact legacy creation recovery without exposing new v1 fields when discovery is unavailable",async()=>{
  rpc.mockResolvedValue({data:true,error:null});
  vi.mocked(entryList).mockResolvedValue(null);
  sessionStorage.setItem("dash:entry:create:"+EVENT+":"+ORG,JSON.stringify({
    actorId:EVENT,organizationId:ORG,requestId:"33333333-3333-4333-8333-333333333333",title:"Pending historical event",
    startsAt:"2027-01-01T08:00:00+08:00",endsAt:"2027-01-01T13:00:00+08:00",yearLevels:[1,2],
  }));
  await display();
  const recovery=screen.getByRole("form",{name:"Recover pending historical event creation"});
  expect(within(recovery).getByText(/Pending historical event/)).toBeInTheDocument();
  expect(within(recovery).getByLabelText(/Retry this exact original request/)).toBeRequired();
  expect(within(recovery).queryByLabelText("Event title")).not.toBeInTheDocument();
  expect(within(recovery).queryByRole("button",{name:"Create draft event"})).not.toBeInTheDocument();
  expect(screen.queryByRole("form",{name:"Create A2 draft event"})).not.toBeInTheDocument();
});

it("keeps A2 new creation disabled when its own authoritative admission response is false",async()=>{
  rpc.mockResolvedValue({data:true,error:null});
  vi.mocked(entryList).mockResolvedValue({items:[],total:0,creation_enabled:true,actor:EVENT});
  vi.mocked(obligationList).mockResolvedValue({actor:EVENT,email:"staff@hnu.edu.ph",creation_enabled:false,total:0,
    population:[{program_code:"BSIT",year_level:1}],items:[]});
  await display();
  const form=screen.getByRole("form",{name:"Create A2 draft event"});
  expect(within(form).queryByLabelText("Event title")).not.toBeInTheDocument();
  expect(within(form).queryByRole("button",{name:"Create A2 draft event"})).not.toBeInTheDocument();
  expect(screen.queryByRole("form",{name:"Create draft event"})).not.toBeInTheDocument();
});

it("does not publish event or population data after the verified actor changes",async()=>{
  rpc.mockResolvedValue({data:true,error:null});
  vi.mocked(sameVerifiedSession).mockResolvedValue(false);
  await display();
  expect(screen.getByRole("alert")).toHaveTextContent("Account scope changed");
  expect(screen.queryByText("General Assembly")).not.toBeInTheDocument();
  expect(screen.queryByRole("form",{name:"Create draft event"})).not.toBeInTheDocument();
});

it.each([
  ["enabled","Publication is enabled at this read"],
  ["disabled","Warning: publication is disabled at this read"],
  ["unavailable","Creation gates were closed at the publication check"],
  [null,"Publication eligibility could not be verified"],
] as const)("shows %s publication preflight without changing authoritative ordinary A2 admission",async(status,warning)=>{
  rpc.mockResolvedValue({data:true,error:null});
  vi.mocked(obligationList).mockResolvedValue({actor:EVENT,email:"staff@hnu.edu.ph",creation_enabled:true,total:0,population:[{program_code:"BSIT",year_level:1}],items:[]});
  vi.mocked(readPublicationEligibility).mockResolvedValue(status);
  await display();
  expect(readPublicationEligibility).toHaveBeenCalledWith(expect.objectContaining({actor:EVENT,email:"staff@hnu.edu.ph"}),ORG);
  expect(screen.getByText(new RegExp(warning))).toBeVisible();
  expect(screen.getByRole("button",{name:"Create A2 draft event"})).toBeEnabled();
});

it("renders current events and creation before empty historical sections, with finalized administrative actions separate",async()=>{
  rpc.mockResolvedValue({data:true,error:null});
  eventRange.mockResolvedValue({data:[],count:0,error:null});
  const item={policy_version:2 as const,obligation_version:2 as const,event_id:EVENT,organization_id:ORG,title:"Current draft",starts_at:draft.starts_at,ends_at:draft.ends_at,
    state:"DRAFT" as const,roster_frozen_at:null,opened_at:null,closed_at:null,sync_deadline:null,
    audience:{regular:{mode:"selected" as const,pairs:[{program_code:"BSIT",year_level:1}]},officer:{mode:"disabled" as const,pairs:[]}}};
  vi.mocked(obligationList).mockResolvedValue({actor:EVENT,email:"staff@hnu.edu.ph",creation_enabled:true,total:2,population:[{program_code:"BSIT",year_level:1}],
    items:[{...item,event_id:ORG,title:"Finalized synthetic",state:"FINALIZED",roster_frozen_at:draft.starts_at,opened_at:draft.starts_at,closed_at:draft.ends_at,sync_deadline:draft.ends_at},item]});
  await display();
  const list=screen.getByRole("list",{name:"A2 obligation events"});
  const items=within(list).getAllByRole("listitem");
  expect(items[0]).toHaveTextContent("Current draft");
  expect(items[1]).toHaveTextContent("Finalized synthetic");
  expect(within(items[1]).queryByText(/edit draft/i)).not.toBeInTheDocument();
  const admin=within(items[1]).getByRole("navigation",{name:"Finalized synthetic administrative actions"});
  expect(within(admin).getByRole("link",{name:"Review disputes"})).toHaveAttribute("href",`/organizations/${ORG}/reviews/${ORG}`);
  expect(within(admin).getByRole("link",{name:"Administrative lock"})).toHaveAttribute("href",`/organizations/${ORG}/reviews/${ORG}/lock`);
  const entry=screen.getByRole("link",{name:"Create or recover A2 draft"});
  expect(entry).toHaveAttribute("href","#create-a2");
  const form=screen.getByRole("form",{name:"Create A2 draft event"});
  const history=screen.getByRole("region",{name:"Historical event management"});
  expect(entry.compareDocumentPosition(list)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(form.compareDocumentPosition(history)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(items[0]).getByRole("link",{name:"View checkpoints and edit draft"})).toHaveClass("min-h-11");
  console.info("POLISH_RENDER events",JSON.stringify({entry:entry.textContent,items:items.map(x=>within(x).getByRole("heading").textContent),admin:Array.from(admin.querySelectorAll("a"),x=>x.textContent),history:within(history).getByRole("heading",{name:"Historical event management"}).textContent}));
});

it("passes authoritative roster population counts into the guided A2 draft form",async()=>{
  rpc.mockImplementation(async(name:string)=>{
    if(name==="can_manage_org") return {data:true,error:null};
    if(name==="get_student_population_summary_v1") return {
      data:{
        organization_id:ORG,
        active_student_count:24,
        total_pairs:1,
        pairs:[{program_code:"BSIT",year_level:1,active_student_count:24}],
      },
      error:null,
    };
    return {data:null,error:null};
  });
  vi.mocked(obligationList).mockResolvedValue({
    actor:EVENT,
    email:"staff@hnu.edu.ph",
    creation_enabled:true,
    total:0,
    population:[{program_code:"BSIT",year_level:1}],
    items:[],
  });
  await display();
  const form=screen.getByRole("form",{name:"Create A2 draft event"});
  expect(within(form).getByText(/24 active students in roster/i)).toBeInTheDocument();
});
