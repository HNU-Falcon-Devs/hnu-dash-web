import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {render,fireEvent,screen,waitFor,act} from "@testing-library/react";
import {RecoveryForm,type Choice} from "./recovery-form";
import {sendReview,type Outcome} from "./actions";
import {digest,keyFor,type Saved} from "./intent";
import {actor,reviewer,reason,decision,adminDecision,lockIntent,foreign} from "./test-fixtures";
vi.mock("./actions",()=>({sendReview:vi.fn()}));
const key=keyFor(actor);
const choices:Choice[]=[{label:"Ordinary decision",draft:{kind:"decision",actor,student:reviewer,org:decision.org,event:decision.event,dispute:decision.dispute,token:decision.token,revision:1,outcome:"REJECTED",evidence:false,escalation:false}}];
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);sessionStorage.clear();});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const show=(recoveryOnly=false,student:string|null=reviewer)=>render(<RecoveryForm actor={actor} student={student} choices={recoveryOnly?[]:choices} recoveryOnly={recoveryOnly}/>);
function newRequest(){
  fireEvent.change(screen.getByLabelText("Outcome"),{target:{value:decision.outcome}});
  fireEvent.change(screen.getByLabelText("Physical evidence examined"),{target:{value:"no"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:reason}});
  fireEvent.click(screen.getByLabelText(/I reviewed this operation/));
  fireEvent.submit(screen.getByRole("form",{name:"Confirm review operation"}));
}
function recover(value:string){
  fireEvent.change(screen.getByLabelText("Exact original reason"),{target:{value}});
  fireEvent.click(screen.getByLabelText(/I explicitly confirm recovery/));
  fireEvent.submit(screen.getByRole("form",{name:"Recover original request"}));
}
async function retained():Promise<Saved>{const s={intent:adminDecision,digest:await digest(adminDecision,reason)};sessionStorage.setItem(key,JSON.stringify(s));return s;}
describe("privacy-first exact intent recovery",()=>{
  it("stores metadata/digest before dispatch, not raw reason; same-mount retry sends exact payload once",async()=>{
    let finish!:(r:Outcome)=>void;
    vi.mocked(sendReview).mockImplementationOnce(async(s,r,retry)=>{
      expect(retry).toBe(false);expect(r).toBe(reason);
      expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
      expect(sessionStorage.getItem(key)).not.toContain("Synthetic reviewer reason");
      return new Promise(resolve=>{finish=resolve;});
    });
    show();newRequest();fireEvent.submit(screen.getByRole("form"));
    await waitFor(()=>expect(sendReview).toHaveBeenCalledTimes(1));
    await act(async()=>finish({status:"unknown",message:"Lost response"}));
    expect(screen.getByLabelText("Exact original reason")).toHaveValue(reason);
    const s=JSON.parse(sessionStorage.getItem(key)!);
    vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:true});
    fireEvent.click(screen.getByLabelText(/I explicitly confirm recovery/));fireEvent.submit(screen.getByRole("form",{name:"Recover original request"}));
    await waitFor(()=>expect(sendReview).toHaveBeenCalledTimes(2));
    expect(sendReview).toHaveBeenLastCalledWith(s,reason,true);
    await screen.findByText(/historical replay/);expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("reload recovery requires exact manual re-entry even without an actionable case",async()=>{
    const s=await retained();show(true);
    expect(screen.getByLabelText("Exact original reason")).toHaveValue("");
    fireEvent.submit(screen.getByRole("form",{name:"Recover original request"}));expect(sendReview).not.toHaveBeenCalled();
    recover(reason.trim());await screen.findByText(/payload does not match/);expect(sendReview).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
    vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:true});recover(reason);
    await screen.findByText(/historical replay/);expect(sendReview).toHaveBeenCalledExactlyOnceWith(s,reason,true);expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("retains exact intent after a later denial; clears only a definitive initial rejection",async()=>{
    const s=await retained();vi.mocked(sendReview).mockResolvedValue({status:"rejected",message:"Denied"});
    const {unmount}=show(true);recover(reason);await screen.findByText(/original intent remains retained/);expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
    unmount();sessionStorage.clear();show();newRequest();await screen.findByText("Denied");expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("blocks corrupted storage, linked identity drift and unavailable storage without dispatch",async()=>{
    sessionStorage.setItem(key,"not-json");let x=show();expect(screen.getByRole("alert")).toHaveTextContent(/corrupted/);expect(screen.queryByRole("form")).not.toBeInTheDocument();x.unmount();
    await retained();x=show(true,"OTHER");expect(screen.getByRole("alert")).toHaveTextContent(/different linked identity/);expect(screen.queryByRole("form")).not.toBeInTheDocument();x.unmount();
    vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw Error("disabled");});show();expect(screen.getByRole("alert")).toBeInTheDocument();expect(sendReview).not.toHaveBeenCalled();
  });
  it("keeps lock reason out of storage and blocks dispatch if storage write fails",async()=>{
    const lockChoices:Choice[]=[{label:"Lock event",draft:{kind:"lock",actor,org:lockIntent.org,event:lockIntent.event,token:lockIntent.token}}];
    const {unmount}=render(<RecoveryForm actor={actor} student={null} choices={lockChoices}/>);
    const submitLock=()=>{
      fireEvent.change(screen.getByLabelText("Reason"),{target:{value:reason}});
      fireEvent.click(screen.getByLabelText(/I reviewed this operation/));
      fireEvent.submit(screen.getByRole("form",{name:"Confirm review operation"}));
    };
    const failed=vi.spyOn(Storage.prototype,"setItem").mockImplementationOnce(()=>{throw Error("disabled");});
    submitLock();await screen.findByText(/Recovery or storage unavailable/);
    expect(sendReview).not.toHaveBeenCalled();expect(sessionStorage.getItem(key)).toBeNull();failed.mockRestore();
    vi.mocked(sendReview).mockResolvedValue({status:"unknown",message:"Lost lock response"});
    submitLock();await screen.findByText("Lost lock response");
    const raw=sessionStorage.getItem(key)!;expect(raw).not.toContain("Synthetic reviewer reason");expect(JSON.parse(raw).intent.kind).toBe("lock");
    unmount();render(<RecoveryForm actor={actor} student={null} recoveryOnly/>);
    const s=JSON.parse(raw);vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:true});
    recover(reason);await screen.findByText(/historical replay/);expect(sendReview).toHaveBeenLastCalledWith(s,reason,true);
    expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("different account cannot recover original and stale mount does not erase changed intent",async()=>{
    const s=await retained();const x=render(<RecoveryForm actor={foreign} student={reviewer} recoveryOnly/>);
    expect(screen.getByText(/No retained request/)).toBeInTheDocument();expect(screen.queryByRole("form")).not.toBeInTheDocument();x.unmount();
    let finish!:(r:Outcome)=>void;
    vi.mocked(sendReview).mockImplementationOnce(async()=>new Promise(resolve=>{finish=resolve;}));show(true);recover(reason);
    await waitFor(()=>expect(sendReview).toHaveBeenCalledTimes(1));
    const changed={...s,intent:{...s.intent,request:foreign}};sessionStorage.setItem(key,JSON.stringify(changed));
    await act(async()=>finish({status:"confirmed",replayed:true}));
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(changed);
    expect(screen.getByRole("alert")).toHaveTextContent(/Stored intent changed/);
  });
});
