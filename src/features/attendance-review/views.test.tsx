import {beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen,fireEvent,waitFor} from "@testing-library/react";
import {webcrypto} from "node:crypto";
import {DecisionRefreshBoundary} from "./recovery-form";
import {sendReview} from "./actions";
import {CaseDetail,ReviewEvents,Cases} from "./views";
import {reviewDetail} from "./contract";
import {actor,org,event,disputeId,reviewer,reviewEventFixture as e,reviewItemFixture,rejectedFixture,fence,lock,deadline} from "./test-fixtures";
const refresh=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({useRouter:()=>({refresh})}));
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
  it("refreshes a confirmed decision once, preserves feedback and gates controls until exact history arrives",async()=>{
    vi.stubGlobal("crypto",webcrypto);
    try{
      vi.mocked(sendReview).mockResolvedValueOnce({status:"confirmed",replayed:false});
      const d=reviewDetail({...reviewItemFixture(),authority_token:e.authority_token},org,event,disputeId,reviewer)!;
      const page=(item:typeof d.item|null,scope=actor)=><DecisionRefreshBoundary key={scope} decisions={item?.dispute.decisions??null}>
        {item?<CaseDetail org={org} event={event} actor={scope} student={reviewer} item={item} token={d.token} lock={{...lock,status:"UNLOCKED",locked_at:null}} fence={fence}/>:<p>Dispute unavailable</p>}
      </DecisionRefreshBoundary>;
      const {rerender}=render(page(d.item));
      fireEvent.change(screen.getByLabelText("Outcome"),{target:{value:"REJECTED"}});
      fireEvent.change(screen.getByLabelText("Physical evidence examined"),{target:{value:"no"}});
      fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Synthetic decision"}});
      fireEvent.click(screen.getByLabelText(/I reviewed this operation/));
      fireEvent.submit(screen.getByRole("form",{name:"Confirm review operation"}));
      await screen.findByText(/Refreshed decision history has not been verified/);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(sendReview).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button",{name:"Reload authoritative state"})).toBeVisible();
      const original=vi.mocked(sendReview).mock.calls[0][0] as {intent:{request:string}};
      rerender(page(null));
      expect(screen.getByText(/Backend confirmed the original request receipt/)).toBeVisible();
      const rejected=reviewDetail({...rejectedFixture(),authority_token:e.authority_token},org,event,disputeId,reviewer)!;
      rerender(page(rejected.item));
      expect(screen.getByRole("button",{name:"Submit confirmed operation"})).toBeDisabled();
      const fresh:typeof d.item={...rejected.item,dispute:{...rejected.item.dispute,decisions:[{...rejected.item.dispute.decisions[0],request_id:original.intent.request,reviewer_id:actor,authority:"delegate"}]}};
      rerender(page(fresh));
      await waitFor(()=>expect(screen.getByText(/Authoritative decision history refreshed/)).toBeVisible());
      expect(screen.getByRole("button",{name:"Submit confirmed operation"})).toBeEnabled();
      expect(screen.queryByRole("button",{name:"Reload authoritative state"})).not.toBeInTheDocument();
      expect(sendReview).toHaveBeenCalledTimes(1);
      rerender(page(null,"different-account"));
      expect(screen.queryByText(/Backend confirmed the original request receipt/)).not.toBeInTheDocument();
    }finally{vi.unstubAllGlobals();}
  });
  it("requires explicit physical-evidence choice for ordinary new decision",()=>{
    const d=reviewDetail({...reviewItemFixture(),authority_token:e.authority_token},org,event,disputeId,reviewer)!;
    render(<CaseDetail org={org} event={event} actor={actor} student={reviewer} item={d.item} token={d.token} fence={null} lock={{...lock,status:"UNLOCKED",locked_at:null}}/>);
    expect(screen.getByLabelText("Physical evidence examined")).toHaveValue("");
    expect(screen.getByText(/Original published status/)).toBeInTheDocument();
    expect(screen.getByText(/Current effective status/)).toBeInTheDocument();
  });
});
