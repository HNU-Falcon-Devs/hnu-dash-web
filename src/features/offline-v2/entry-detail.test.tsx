import {beforeEach,it,expect,vi} from "vitest";
import {render,screen,waitFor,within} from "@testing-library/react";
import {Providers} from "@/components/providers";
import {RegisteredEventPage} from "./entry-detail";
import {managedEntry,sameEntryIdentity,scopedPopulation,entryRoster,readPublicationGrace} from "./entry-server";
import {context,ORG,EVENT,ACTOR} from "./test-fixtures";
import type {ObligationEvent} from "./obligation-contract";
vi.mock("next/navigation",()=>({useRouter:()=>({replace:vi.fn(),refresh:vi.fn()})}));
vi.mock("./entry-server",()=>({managedEntry:vi.fn(),sameEntryIdentity:vi.fn(),scopedPopulation:vi.fn(),entryRoster:vi.fn(),entryStaff:vi.fn(),entryStaffCandidates:vi.fn(),canFreeze:vi.fn(),readPublicationGrace:vi.fn()}));
vi.mock("./entry-actions",()=>({createRegisteredEvent:vi.fn(),mutateRegisteredEvent:vi.fn(),savePopulation:vi.fn(),loadObligationPreview:vi.fn()}));
const population=[{program_code:"BSIT",year_level:1}];
const draft:ObligationEvent={...context,obligation_version:2,state:"DRAFT",roster_frozen_at:null,opened_at:null,sync_deadline:null,
  audience:{regular:{mode:"selected",pairs:population},officer:{mode:"disabled",pairs:[]}},
  checkpoints:context.checkpoints.map(p=>({...p,regular_required:true,regular_rate_centavos:12345,officer_required:false,officer_rate_centavos:0})),
  roster_count:null,active_assignment_count:0,prepared_assignment_count:0,capabilities:{can_edit:true,can_freeze:true,can_assign:true,can_open:false}};
const frozen:ObligationEvent={...draft,roster_frozen_at:context.starts_at,roster_count:1,capabilities:{...draft.capabilities,can_edit:false,can_freeze:false,can_open:true}};
beforeEach(()=>{
  vi.clearAllMocks();sessionStorage.clear();
  vi.mocked(sameEntryIdentity).mockResolvedValue(true);
  vi.mocked(scopedPopulation).mockResolvedValue(population);
  vi.mocked(entryRoster).mockResolvedValue(null);
  vi.mocked(readPublicationGrace).mockResolvedValue({status:"unavailable"});
});
async function display(detail:ObligationEvent,section:"checkpoints"|"roster"){
  vi.mocked(managedEntry).mockResolvedValue({actor:ACTOR,email:"head@hnu.edu.ph",detail,client:{}} as NonNullable<Awaited<ReturnType<typeof managedEntry>>>);
  return render(<Providers>{await RegisteredEventPage({org:ORG,event:EVENT,email:"head@hnu.edu.ph",section,query:{policy:"2",obligation:"2"}})}</Providers>);
}
it("keeps existing checkpoint edit/create actions prominent and permanent deletion explicit",async()=>{
  await display(draft,"checkpoints");
  const add=screen.getByRole("link",{name:"Add a checkpoint"});
  expect(add).toHaveAttribute("href","#create-checkpoint");
  expect(screen.getByRole("form",{name:"Create checkpoint"})).toBeVisible();
  const article=screen.getByText("Entry",{exact:true}).closest("article")!;
  const edit=within(article).getByText("Edit checkpoint Entry");
  const remove=within(article).getByText("Permanent deletion options");
  expect(edit.compareDocumentPosition(remove)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const deletion=remove.closest("details")!;
  expect(deletion).not.toHaveAttribute("open");
  deletion.open=true;
  expect(within(deletion).getByRole("form",{name:"Delete checkpoint Entry"})).toBeInTheDocument();
  expect(within(deletion).getByLabelText(/I confirm permanent deletion/)).toBeRequired();
  expect(within(article).getByText(/₱123.45/)).toBeVisible();
  console.info("POLISH_RENDER checkpoint actions",JSON.stringify({create:add.textContent,edit:edit.textContent,deletion:remove.textContent,rate:within(article).getByText(/₱123.45/).textContent}));
});
it("uses different roster titles and preserves frozen evidence failure",async()=>{
  const first=await display(draft,"roster");
  expect(screen.getByText("Roster setup",{exact:true})).toBeVisible();
  expect(screen.queryByText("Frozen event roster",{exact:true})).not.toBeInTheDocument();
  expect(screen.getByText(/roster not frozen/)).toBeVisible();
  await waitFor(()=>expect(screen.getByRole("button",{name:"Refresh obligation preview"})).toBeEnabled());
  first.unmount();
  await display(frozen,"roster");
  expect(screen.getByText("Frozen event roster",{exact:true})).toBeVisible();
  expect(screen.getByText(/Frozen roster page unavailable/)).toBeVisible();
  expect(screen.queryByRole("button",{name:"Refresh obligation preview"})).not.toBeInTheDocument();
});
it("omits DRAFT editing next-step guidance when the viewer lacks editing capability",async()=>{
  const readOnlyDraft:ObligationEvent={...draft,checkpoints:[],capabilities:{can_edit:false,can_freeze:false,can_assign:false,can_open:false}};
  const first=await display(readOnlyDraft,"checkpoints");
  expect(screen.queryByText("Next step")).not.toBeInTheDocument();
  expect(screen.queryByRole("link",{name:"Configure the checkpoints"})).not.toBeInTheDocument();
  expect(screen.queryByRole("link",{name:"Review and prepare the event roster"})).not.toBeInTheDocument();
  first.unmount();
  await display({...readOnlyDraft,checkpoints:draft.checkpoints},"checkpoints");
  expect(screen.queryByText("Next step")).not.toBeInTheDocument();
  expect(screen.queryByRole("link",{name:"Review and prepare the event roster"})).not.toBeInTheDocument();
});

it("exposes current and completed lifecycle steps programmatically and without relying solely on color",async()=>{
  await display(frozen,"roster");
  const stepper=screen.getByRole("list",{name:"Event lifecycle progress"});
  const items=within(stepper).getAllByRole("listitem");
  expect(items[0]).toHaveTextContent("(completed)");
  expect(items[0]).not.toHaveAttribute("aria-current");
  expect(items[1]).toHaveTextContent("(completed)");
  expect(items[2]).toHaveAttribute("aria-current","step");
  expect(items[2]).toHaveTextContent("(current step)");
  expect(items[3]).toHaveTextContent("(upcoming)");
  expect(items[4]).toHaveTextContent("(upcoming)");
});

it("uses readable section titles without internal policy-version badges in ordinary event headers",async()=>{
  await display(draft,"checkpoints");
  expect(screen.getByRole("heading",{level:2,name:`${draft.title} — Checkpoints`})).toBeInTheDocument();
  expect(screen.queryByText("Policy 2")).not.toBeInTheDocument();
  expect(screen.queryByText(/Obligation version/i)).not.toBeInTheDocument();
});
