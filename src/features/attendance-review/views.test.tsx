import {beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen} from "@testing-library/react";
import {CaseDetail,ReviewEvents,Cases} from "./views";
import {reviewDetail} from "./contract";
import {actor,org,event,disputeId,reviewer,reviewEventFixture as e,reviewItemFixture,rejectedFixture,fence,lock,deadline} from "./test-fixtures";
vi.mock("./actions",()=>({sendReview:vi.fn()}));
beforeEach(()=>sessionStorage.clear());
describe("review role and lock presentation",()=>{
  it("separates authorized empty discovery from unavailable and no global count",()=>{
    const {rerender}=render(<ReviewEvents org={org} items={[]} offset={0}/>);
    expect(screen.getByText(/No published events/)).toBeInTheDocument();
    rerender(<ReviewEvents org={org} items={null} offset={0}/>);expect(screen.getByText(/Ordinary review discovery is unavailable/)).toBeInTheDocument();
    rerender(<Cases org={org} event={event} items={[]} offset={0}/>);expect(screen.getByText(/not the count of all unresolved disputes/)).toBeInTheDocument();
  });
  it("uses separate explicit escalation instead of ordinary token, lock disables new decision",()=>{
    const detail=reviewDetail({...rejectedFixture(),authority_token:e.authority_token},org,event,disputeId,reviewer)!;
    const {rerender}=render(<CaseDetail org={org} event={event} actor={actor} student={reviewer} item={detail.item} token={detail.token} fence={fence} lock={{...lock,status:"UNLOCKED",locked_at:null}}/>);
    expect(screen.getByRole("option",{name:"Administrative escalation of ordinary rejection"})).toBeInTheDocument();
    rerender(<CaseDetail org={org} event={event} actor={actor} student={reviewer} item={detail.item} token={detail.token} fence={fence} lock={{...lock,status:"LOCKED",locked_at:deadline}}/>);
    expect(screen.queryByRole("button",{name:"Submit confirmed operation"})).not.toBeInTheDocument();expect(screen.getByText(/Historical receipt recovery is separate/)).toBeInTheDocument();
  });
  it("requires explicit physical-evidence choice for ordinary new decision",()=>{
    const d=reviewDetail({...reviewItemFixture(),authority_token:e.authority_token},org,event,disputeId,reviewer)!;
    render(<CaseDetail org={org} event={event} actor={actor} student={reviewer} item={d.item} token={d.token} fence={null} lock={{...lock,status:"UNLOCKED",locked_at:null}}/>);
    expect(screen.getByLabelText("Physical evidence examined")).toHaveValue("");
    expect(screen.getByText(/Original published status/)).toBeInTheDocument();
    expect(screen.getByText(/Current effective status/)).toBeInTheDocument();
  });
});
