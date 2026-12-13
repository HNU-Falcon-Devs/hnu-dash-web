import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {render,screen,fireEvent,waitFor} from "@testing-library/react";
import {sendClearance} from "./actions";
import {digest,keyFor,type Choice} from "./intent";
import {actor,linked,target,reference,recordMeta,recordValues} from "./test-fixtures";
vi.mock("./actions",()=>({sendClearance:vi.fn()}));
let Recovery:typeof import("./recovery").ClearanceRecovery;
const key=keyFor(actor);
const choice:Choice={label:"Record full assessment",draft:{kind:recordMeta.kind,f:recordMeta.f},values:recordValues};
beforeEach(async()=>{
  vi.resetModules();vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);sessionStorage.clear();
  ({ClearanceRecovery:Recovery}=await import("./recovery"));
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const settled=vi.fn();
const show=(v:Choice|null=choice,identity:string|null=linked)=>render(<Recovery actor={actor} linked={identity} choice={v} onDisposition={()=>{}} onSettled={settled}/>);
function submit(){fireEvent.click(screen.getByLabelText(/I confirm/));fireEvent.submit(screen.getByRole("form"));}
async function retained(){const s={meta:recordMeta,digest:await digest(recordMeta,recordValues,linked)};sessionStorage.setItem(key,JSON.stringify(s));return s;}
function reenter(student=target,amount="5000",ref=reference){
  fireEvent.change(screen.getByLabelText("Original target student ID"),{target:{value:student}});
  fireEvent.change(screen.getByLabelText("Original amount (integer centavos)"),{target:{value:amount}});
  fireEvent.change(screen.getByLabelText("External reference (optional)"),{target:{value:ref}});
}
it("stores only allowlisted metadata before dispatch and retries the exact same in-memory payload/UUID",async()=>{
  vi.mocked(sendClearance).mockImplementationOnce(async(s,v,b,retry)=>{
    expect(retry).toBe(false);expect(v).toEqual(recordValues);expect(b).toEqual({actor,linked});
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
    expect(sessionStorage.getItem(key)).not.toContain(target);
    expect(sessionStorage.getItem(key)).not.toContain(reference);
    return {status:"unknown",message:"Transport lost"};
  });
  show();submit();
  await screen.findByText(/Transport lost/);expect(settled).not.toHaveBeenCalled();
  const raw=JSON.parse(sessionStorage.getItem(key)!);
  expect(screen.getByLabelText("Original amount (integer centavos)")).toHaveValue("5000");
  vi.mocked(sendClearance).mockResolvedValue({status:"confirmed",replayed:true});
  submit();await screen.findByText(/Exact historical receipt confirmed/);
  expect(sendClearance).toHaveBeenCalledTimes(2);
  expect(sendClearance).toHaveBeenLastCalledWith(raw,recordValues,{actor,linked},true);
  expect(sessionStorage.getItem(key)).toBeNull();expect(settled).toHaveBeenCalledTimes(1);
});
it("reload requires exact original re-entry; changed target, amount, reference and linked identity do not dispatch",async()=>{
  const s=await retained();const a=show(null);
  expect(screen.getByLabelText("Original target student ID")).toHaveValue("");
  reenter("QA-003");submit();await screen.findByText(/payload or identity does not match/);
  reenter(target,"4999");submit();await screen.findByText(/payload or identity does not match/);
  reenter(target,"5000",reference.trim());submit();await screen.findByText(/payload or identity does not match/);
  expect(sendClearance).not.toHaveBeenCalled();
  a.unmount();const b=show(null,"QA-004");reenter();submit();await screen.findByText(/payload or identity does not match/);expect(sendClearance).not.toHaveBeenCalled();
  b.unmount();show(null);reenter();vi.mocked(sendClearance).mockResolvedValue({status:"confirmed",replayed:true});submit();
  await screen.findByText(/Exact historical receipt confirmed/);
  expect(sendClearance).toHaveBeenCalledExactlyOnceWith(s,recordValues,{actor,linked},true);
});
it("later denial retains original; definitive initial rejection clears only matching slot",async()=>{
  const s=await retained();const a=show(null);
  reenter();vi.mocked(sendClearance).mockResolvedValue({status:"rejected",message:"Denied"});submit();
  await screen.findByText(/Original intent retained/);expect(settled).not.toHaveBeenCalled();expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(s);
  a.unmount();show(null);expect(screen.getByText(/An unresolved request exists/)).toBeInTheDocument();
});
it("blocks storage corruption, observed disappearance and unavailable storage",async()=>{
  sessionStorage.setItem(key,"invalid");
  const a=show();expect(screen.getByRole("alert")).toHaveTextContent(/corrupted/);expect(screen.queryByRole("form")).toBeNull();a.unmount();
  await retained();const b=show(null);expect(screen.getByRole("form")).toBeInTheDocument();b.unmount();
  sessionStorage.removeItem(key);const c=show();
  expect(screen.getByRole("alert")).toHaveTextContent(/changed/);expect(screen.queryByRole("form")).toBeNull();c.unmount();
  vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw Error("unavailable");});
  show();expect(screen.queryByRole("form")).toBeNull();expect(sendClearance).not.toHaveBeenCalled();
});
it("clears the matching slot after definitive initial noncommit, not on unknown outcome",async()=>{
  vi.mocked(sendClearance).mockResolvedValue({status:"rejected",message:"Initial rejected"});
  show();submit();await screen.findByText("Initial rejected");await waitFor(()=>expect(sessionStorage.getItem(key)).toBeNull());expect(settled).toHaveBeenCalledTimes(1);
});
