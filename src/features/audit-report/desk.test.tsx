import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {render,screen,fireEvent,waitFor,act} from "@testing-library/react";
import {AuditDesk,ReportView} from "./desk";
import {selectHead,reportEvents,generateReport,checkReportScope,type Outcome} from "./actions";
import {actor,linked,org,head,event,starts,b,sample,reportId,reference,title} from "./test-fixtures";
vi.mock("./actions",()=>({selectHead:vi.fn(),reportEvents:vi.fn(),generateReport:vi.fn(),checkReportScope:vi.fn()}));
beforeEach(()=>{
  vi.resetAllMocks();
  vi.mocked(selectHead).mockResolvedValue(b);
  vi.mocked(reportEvents).mockResolvedValue({items:[{id:event,title:"Synthetic event",starts}],more:false});
  vi.mocked(generateReport).mockResolvedValue({status:"available",report:sample()});
  vi.mocked(checkReportScope).mockResolvedValue(true);
});
afterEach(()=>vi.restoreAllMocks());
const desk=()=>render(<AuditDesk actor={actor} linked={linked} organizations={[{id:org,name:"Synthetic organization"}]}/>);
async function choose(){
  fireEvent.change(screen.getByLabelText("Owning organization"),{target:{value:org}});
  fireEvent.click(screen.getByRole("button",{name:"Verify current Head authority"}));
  await screen.findByText("Verified Head revision: "+head);
  fireEvent.click(screen.getByRole("button",{name:"Load published event choices"}));
  await screen.findByLabelText("Select event");
  fireEvent.change(screen.getByLabelText("Select event"),{target:{value:event}});
}
function confirm(){fireEvent.click(screen.getByLabelText(/I confirm this scope/));}
it("no automatic generation; one explicit request, duplicate click blocked, print and CSV same validated snapshot",async()=>{
  desk();await choose();expect(generateReport).not.toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"Generate audit report"})).toBeDisabled();
  let finish!:(v:Outcome)=>void;
  vi.mocked(generateReport).mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
  confirm();const button=screen.getByRole("button",{name:"Generate audit report"});
  fireEvent.click(button);fireEvent.click(button);
  expect(generateReport).toHaveBeenCalledTimes(1);
  await act(async()=>finish({status:"available",report:sample()}));
  const article=await screen.findByRole("article",{name:"Validated audit snapshot"});
  expect(article).toHaveTextContent(reportId);
  const print=vi.spyOn(window,"print").mockImplementation(()=>{expect(article).toHaveAttribute("data-print-approved","true");window.dispatchEvent(new Event("afterprint"));});
  fireEvent.click(screen.getByRole("button",{name:"Print validated snapshot"}));
  await waitFor(()=>expect(print).toHaveBeenCalledTimes(1));
  expect(article).not.toHaveAttribute("data-print-approved");
  const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
  const create=vi.fn(()=> "blob:synthetic"),revoke=vi.fn();
  URL.createObjectURL=create;URL.revokeObjectURL=revoke;
  const click=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement){expect(this.download).toBe("dash-audit-"+reportId+".csv");});
  try{
    fireEvent.click(screen.getByRole("button",{name:"Download validated CSV"}));
    await waitFor(()=>expect(click).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);expect(generateReport).toHaveBeenCalledTimes(1);expect(checkReportScope).toHaveBeenCalledTimes(2);
  }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;}
});
it("discards prior report on new generation failure and scope change; no old export",async()=>{
  desk();await choose();confirm();fireEvent.click(screen.getByRole("button",{name:"Generate audit report"}));
  await screen.findByRole("article",{name:"Validated audit snapshot"});
  vi.mocked(generateReport).mockResolvedValue({status:"unknown",message:"Generation may have been audited"});
  confirm();fireEvent.click(screen.getByRole("button",{name:"Generate audit report"}));
  await screen.findByText("Generation may have been audited");
  expect(screen.queryByRole("article")).toBeNull();expect(screen.queryByRole("button",{name:/Download validated/})).toBeNull();
  fireEvent.change(screen.getByLabelText("Report scope"),{target:{value:"range"}});
  expect(screen.getByLabelText("From date (inclusive)")).toBeInTheDocument();
  expect(generateReport).toHaveBeenCalledTimes(2);
});
it("withholds print on changed authority and suppresses a response after unmount",async()=>{
  const view=desk();await choose();confirm();fireEvent.click(screen.getByRole("button",{name:"Generate audit report"}));
  await screen.findByRole("article",{name:"Validated audit snapshot"});
  const print=vi.spyOn(window,"print").mockImplementation(()=>{});
  vi.mocked(checkReportScope).mockResolvedValue(false);
  fireEvent.click(screen.getByRole("button",{name:"Print validated snapshot"}));
  await screen.findByText(/Snapshot discarded; export unavailable/);
  expect(print).not.toHaveBeenCalled();expect(screen.queryByRole("article")).toBeNull();
  await choose();let finish!:(v:Outcome)=>void;
  vi.mocked(generateReport).mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
  confirm();fireEvent.click(screen.getByRole("button",{name:"Generate audit report"}));view.unmount();
  await act(async()=>finish({status:"available",report:sample()}));
  expect(screen.queryByRole("article")).toBeNull();
});
it("renders complete canonical sections as inert text, never markup",()=>{
  const {container}=render(<ReportView report={sample()}/>);
  expect(container.querySelector("svg")).toBeNull();
  expect(container.textContent).toContain(title);
  expect(container.textContent).toContain(reference);
  expect(container.textContent).toContain("Settlement history (3)");
  expect(container.textContent).toContain("Clearance corrections (1)");
  expect(container.textContent).toContain("Checkpoints (4)");
});
