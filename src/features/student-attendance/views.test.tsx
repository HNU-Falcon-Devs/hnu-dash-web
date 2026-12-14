import {act,fireEvent,render,screen,within,waitFor} from "@testing-library/react";
import {beforeEach,describe,it,expect,vi} from "vitest";
import {AttendanceList,AttendanceDetail,AccessNotice} from "./views";
import {DisputeForm} from "./dispute-form";
import {submitDispute,type Outcome} from "./actions";
import {attendance,excused,withSubmission,actor,student,event,checkpoint,foreign,intent,locked,unlocked,settlement} from "./test-fixtures";
vi.mock("./actions",()=>({submitDispute:vi.fn()}));
const scope={actor,student,event,checkpoint},key="dash:student-dispute:"+[actor,student,event,checkpoint].join(":");
beforeEach(()=>{vi.resetAllMocks();sessionStorage.clear();});
describe("student portal presentation",()=>{
  it("distinguishes linked empty, unlinked and denied",()=>{
    const {rerender}=render(<AttendanceList read={{status:"available",value:[]}} offset={0}/>);
    expect(screen.getByText("No published attendance records for your linked account.")).toBeInTheDocument();
    rerender(<AccessNotice unlinked/>);expect(screen.getByText(/This does not mean you have no attendance records/)).toBeInTheDocument();
    rerender(<AttendanceList read={{status:"denied"}} offset={0}/>);expect(screen.getByRole("alert")).toHaveTextContent("No empty result or amount is assumed");
  });
  it("renders original and effective results separately, lock and settlement distinct",()=>{
    const d=excused();
    render(<AttendanceDetail detail={d} lock={{status:"available",value:locked}} settlement={{status:"available",value:settlement(d,5000)}} actor={actor} student={student} before={null} readAt="2026-12-07T08:00:00Z"/>);
    expect(within(screen.getByRole("region",{name:"Original published result"})).getByText("₱50.00 original assessment")).toBeInTheDocument();
    expect(within(screen.getByRole("region",{name:"Current effective result"})).getByText("₱0.00 effective assessment")).toBeInTheDocument();
    expect(screen.getByText("Capture state: FINALIZED")).toBeInTheDocument();expect(screen.getByText(/Administrative status: Locked/)).toBeInTheDocument();
    expect(screen.getByText("Excess requires reconciliation")).toBeInTheDocument();expect(screen.getByRole("heading",{name:"Dispute: Approved excuse"})).toBeInTheDocument();expect(screen.getByText("Decision · Approved excuse",{exact:true})).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Submit dispute"})).not.toBeInTheDocument();
  });
  it("permits zero-rate original miss but not an already submitted slot",()=>{
    const {rerender}=render(<AttendanceDetail detail={attendance(0)} lock={{status:"available",value:unlocked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt="2026-12-07T08:00:00Z"/>);
    expect(screen.getByRole("button",{name:"Submit dispute"})).toBeEnabled();expect(screen.getByText("Settlement is not available before administrative lock.")).toBeInTheDocument();
    rerender(<AttendanceDetail detail={withSubmission(0)} lock={{status:"available",value:unlocked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt="2026-12-07T08:00:00Z"/>);
    expect(screen.queryByRole("button",{name:"Submit dispute"})).not.toBeInTheDocument();
  });
  it.each(["2026-12-08T08:00:00.123456Z","2026-12-08T08:00:00.123457Z"])("suppresses fresh composition at or after the deadline (%s)",readAt=>{
    render(<AttendanceDetail detail={attendance()} lock={{status:"available",value:unlocked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt={readAt}/>);
    expect(screen.getByText(/Dispute deadline elapsed at the page read/)).toBeVisible();
    expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Submit dispute"})).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));
    expect(submitDispute).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("distinguishes an instant just before the deadline and unknown read time",()=>{
    const {rerender}=render(<AttendanceDetail detail={attendance()} lock={{status:"available",value:unlocked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt="2026-12-08T08:00:00.123455Z"/>);
    expect(screen.getByText(/may become stale/)).toBeVisible();
    expect(screen.getByRole("button",{name:"Submit dispute"})).toBeEnabled();
    rerender(<AttendanceDetail detail={attendance()} lock={{status:"available",value:unlocked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt={null}/>);
    expect(screen.getByText(/Dispute deadline status is unknown/)).toBeVisible();
    expect(screen.queryByRole("button",{name:"Submit dispute"})).not.toBeInTheDocument();
  });
  it("keeps exact pending recovery available on an elapsed and locked event",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));
    vi.mocked(submitDispute).mockResolvedValue({status:"confirmed",replayed:true});
    render(<AttendanceDetail detail={withSubmission()} lock={{status:"available",value:locked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt="2026-12-09T08:00:00Z"/>);
    expect(screen.getByText(/Dispute deadline elapsed/)).toBeVisible();
    expect(screen.queryByRole("button",{name:"Submit dispute"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Recover this exact original request/));
    fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));
    await screen.findByText(/Backend confirmed the original submission receipt/);
    expect(submitDispute).toHaveBeenCalledExactlyOnceWith(intent,true);
    expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("does not interpret unavailable settlement as outstanding or zero",()=>{
    render(<AttendanceDetail detail={attendance()} lock={{status:"available",value:locked}} settlement={{status:"unavailable"}} actor={actor} student={student} before={null} readAt="2026-12-07T08:00:00Z"/>);
    expect(screen.getByText(/No paid, unpaid or zero balance is assumed/)).toBeInTheDocument();expect(screen.queryByText("Outstanding assessment")).not.toBeInTheDocument();
  });
});
describe("explicit dispute intent",()=>{
  const show=()=>render(<DisputeForm scope={scope} revision={0} enabled label="Entry"/>);
  function submitNew(){fireEvent.change(screen.getByLabelText("Reason"),{target:{value:intent.reason}});fireEvent.click(screen.getByLabelText(/I reviewed this original missed/));fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));}
  it("persists exact payload before dispatch; duplicate clicks do not resend; unknown retains original",async()=>{
    let finish!:(v:Outcome)=>void;
    vi.mocked(submitDispute).mockImplementationOnce(async(i)=>{expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(i);return new Promise(resolve=>{finish=resolve;});});
    show();submitNew();fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));
    await waitFor(()=>expect(submitDispute).toHaveBeenCalledTimes(1));
    const [saved,retry]=vi.mocked(submitDispute).mock.calls[0];expect(retry).toBe(false);
    await act(async()=>finish({status:"unknown",message:"Unknown response",definitive:false}));
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(saved);expect(screen.getByRole("alert")).toHaveTextContent("Unknown response");
  });
  it("recovers the exact stored UUID and raw reason only with explicit confirmation, even if new admission disabled",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));vi.mocked(submitDispute).mockResolvedValue({status:"confirmed",replayed:true});
    render(<DisputeForm scope={scope} revision={3} enabled={false} label="Entry"/>);
    fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));expect(submitDispute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/Recover this exact original request/));fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));
    await screen.findByText(/Backend confirmed the original submission receipt/);expect(submitDispute).toHaveBeenCalledExactlyOnceWith(intent,true);expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("retains original after later denial, but clears a definitive first rejection",async()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));vi.mocked(submitDispute).mockResolvedValue({status:"denied",message:"Denied",definitive:true});
    const {unmount}=show();fireEvent.click(screen.getByLabelText(/Recover this exact original request/));fireEvent.submit(screen.getByRole("form",{name:"Dispute Entry"}));
    await screen.findByText(/original intent remains retained/);expect(sessionStorage.getItem(key)).not.toBeNull();unmount();sessionStorage.clear();
    show();submitNew();await screen.findByText("Denied");expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("does not expose another account's pending reason or replay it",()=>{
    sessionStorage.setItem(key,JSON.stringify(intent));render(<DisputeForm scope={{...scope,actor:foreign}} revision={0} enabled label="Entry"/>);
    expect(screen.queryByText(intent.reason)).not.toBeInTheDocument();expect(screen.queryByRole("button",{name:"Recover original dispute"})).not.toBeInTheDocument();
    expect(submitDispute).not.toHaveBeenCalled();expect(sessionStorage.getItem(key)).not.toBeNull();
  });
});
