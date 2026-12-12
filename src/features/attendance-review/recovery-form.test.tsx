import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {render,fireEvent,screen,waitFor,act} from "@testing-library/react";
import type {Choice} from "./recovery-form";
import {sendReview,type Outcome} from "./actions";
import {digest,keyFor,type Saved} from "./intent";
import {actor,reviewer,reason,decision,adminDecision,lockIntent,foreign} from "./test-fixtures";
vi.mock("./actions",()=>({sendReview:vi.fn()}));
const key=keyFor(actor);
const choices:Choice[]=[{label:"Ordinary decision",draft:{kind:"decision",actor,student:reviewer,org:decision.org,event:decision.event,dispute:decision.dispute,token:decision.token,revision:1,outcome:"REJECTED",evidence:false,escalation:false}}];
let RecoveryForm:typeof import("./recovery-form").RecoveryForm;
// Each test starts a new simulated document. Within each test, all remounts
// share the same module and observed-intent memory.
beforeEach(async()=>{
  vi.resetModules();vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);sessionStorage.clear();
  ({RecoveryForm}=await import("./recovery-form"));
});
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
  it("retains exact intent after a later denial",async()=>{
    const s=await retained();vi.mocked(sendReview).mockResolvedValue({status:"rejected",message:"Denied"});
    show(true);recover(reason);await screen.findByText(/original intent remains retained/);expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
  });
  it("clears only a definitive initial rejection and permits subsequent normal work",async()=>{
    vi.mocked(sendReview).mockResolvedValue({status:"rejected",message:"Denied"});
    const {unmount}=show();newRequest();await screen.findByText("Denied");expect(sessionStorage.getItem(key)).toBeNull();
    const first=vi.mocked(sendReview).mock.calls[0][0];
    unmount();show();vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:false});newRequest();
    await screen.findByText(/confirmed the original request receipt/);
    expect(sendReview).toHaveBeenCalledTimes(2);expect(vi.mocked(sendReview).mock.calls[1][0]).not.toEqual(first);
    expect(sessionStorage.getItem(key)).toBeNull();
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
  it("blocks a fresh UUID when an ambiguous same-mount request disappears",async()=>{
    const random=vi.spyOn(webcrypto,"randomUUID");
    vi.mocked(sendReview).mockResolvedValue({status:"unknown",message:"Lost response"});
    show();newRequest();await screen.findByText("Lost response");
    const raw=sessionStorage.getItem(key)!;
    const staleForm=screen.getByRole("form",{name:"Recover original request"});
    fireEvent.click(screen.getByLabelText(/I explicitly confirm recovery/));
    act(()=>{sessionStorage.removeItem(key);window.dispatchEvent(new StorageEvent("storage",{key,oldValue:raw,newValue:null}));});
    expect(screen.getByRole("alert")).toHaveTextContent(/disappeared without a verified disposition/);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    fireEvent.submit(staleForm);
    expect(random).toHaveBeenCalledTimes(1);expect(sendReview).toHaveBeenCalledTimes(1);expect(sessionStorage.getItem(key)).toBeNull();
  });
  it("retains observed unresolved knowledge across mounts and operations, isolated by actor",async()=>{
    const s=await retained();const {unmount}=show();
    expect(screen.getByText(/An unresolved request exists/)).toBeInTheDocument();
    unmount();sessionStorage.removeItem(key);
    const random=vi.spyOn(webcrypto,"randomUUID");
    const lockChoices:Choice[]=[{label:"Lock event",draft:{kind:"lock",actor,org:lockIntent.org,event:lockIntent.event,token:lockIntent.token}}];
    const other=render(<RecoveryForm actor={actor} student={null} choices={lockChoices}/>);
    expect(screen.getByRole("alert")).toHaveTextContent(/disappeared without a verified disposition/);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();other.unmount();
    const account=render(<RecoveryForm actor={foreign} student={reviewer} recoveryOnly/>);
    expect(screen.getByText(/No retained request/)).toBeInTheDocument();account.unmount();
    show(true);expect(screen.getByRole("alert")).toHaveTextContent(/without a verified disposition/);
    expect(screen.queryByText(s.intent.request,{exact:false})).not.toBeInTheDocument();
    expect(random).not.toHaveBeenCalled();expect(sendReview).not.toHaveBeenCalled();
  });
  it("does not adopt replacement metadata, even with a valid digest; exact restoration permits recovery and future work",async()=>{
    const s=await retained();const first=show(true);
    const originalRaw=JSON.stringify(s);
    const replacement={...adminDecision,request:foreign};
    const replacementRaw=JSON.stringify({intent:replacement,digest:await digest(replacement,reason)});
    act(()=>{sessionStorage.setItem(key,replacementRaw);window.dispatchEvent(new StorageEvent("storage",{key,oldValue:originalRaw,newValue:replacementRaw}));});
    expect(screen.getByRole("alert")).toHaveTextContent(/changed or disappeared/);expect(screen.queryByRole("form")).not.toBeInTheDocument();
    first.unmount();
    const again=show(true);expect(screen.getByRole("alert")).toHaveTextContent(/without a verified disposition/);
    expect(sessionStorage.getItem(key)).toBe(replacementRaw);expect(sendReview).not.toHaveBeenCalled();
    act(()=>{sessionStorage.setItem(key,originalRaw);window.dispatchEvent(new StorageEvent("storage",{key,oldValue:replacementRaw,newValue:originalRaw}));});
    expect(screen.getByLabelText("Exact original reason")).toHaveValue("");
    vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:true});recover(reason);
    await screen.findByText(/historical replay/);expect(sendReview).toHaveBeenCalledExactlyOnceWith(s,reason,true);
    expect(sessionStorage.getItem(key)).toBeNull();again.unmount();
    show();vi.mocked(sendReview).mockResolvedValue({status:"confirmed",replayed:false});newRequest();
    await screen.findByText(/confirmed the original request receipt/);
    expect(sendReview).toHaveBeenCalledTimes(2);expect(vi.mocked(sendReview).mock.calls[1][2]).toBe(false);expect(sessionStorage.getItem(key)).toBeNull();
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
