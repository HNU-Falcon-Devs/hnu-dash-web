import {beforeEach,describe,it,expect,vi} from "vitest";
import {getVerifiedSession,sameVerifiedSession} from "@/lib/auth";
import {isIdentityTransportSafe} from "@/lib/supabase/env";
import type {createClient} from "@/lib/supabase/server";
import {studentAccess,readAttendance,readDetail,readLock,readSettlement,readOwnCorrections} from "./server";
import {submitDispute} from "./actions";
import {correctionReceipt} from "@/features/clearance-settlement/test-fixtures";
import {actor,email,event,foreign,identity,attendance,withSubmission,locked,unlocked,settlement,intent,submission,checkpoint} from "./test-fixtures";

vi.mock("@/lib/auth",()=>({getVerifiedSession:vi.fn(),sameVerifiedSession:vi.fn()}));
vi.mock("@/lib/supabase/env",()=>({isIdentityTransportSafe:vi.fn()}));
const rpc=vi.fn<(name:string,args?:unknown)=>Promise<{data:unknown;error:{code:string;message:string}|null}>>();
const ok=(data:unknown)=>({data,error:null});
const fail=(code:string,message="Synthetic denial")=>({data:null,error:{code,message}});
let corrections:unknown;
let account:unknown,detail:unknown,lock:unknown,mutation:Awaited<ReturnType<typeof rpc>>,list:unknown;
const auth={status:"authenticated" as const,actor,email,client:{rpc} as unknown as Awaited<ReturnType<typeof createClient>>};
beforeEach(()=>{
  vi.resetAllMocks();corrections=[];account=identity;detail=attendance();lock=unlocked;mutation=ok({...submission,replayed:false});list=[];
  vi.mocked(getVerifiedSession).mockResolvedValue(auth);vi.mocked(sameVerifiedSession).mockResolvedValue(true);vi.mocked(isIdentityTransportSafe).mockReturnValue(true);
  rpc.mockImplementation(async(name,args)=>{
    switch(name){
      case "my_account_identity":return ok(account);
      case "list_my_effective_attendance_v1":return ok(list);
      case "get_my_effective_attendance_v1":return (args as {p_event_id:string}).p_event_id===event?ok(detail):fail("42501");
      case "get_event_administrative_lock_v1":return ok(lock);
      case "get_attendance_settlement_v1":return ok(settlement(attendance()));
      case "get_clearance_corrections_v1":return corrections===null?fail("42501"):ok(corrections);
      case "submit_attendance_dispute_v1":if(!mutation.error)detail=withSubmission();return mutation;
      default:throw Error("unexpected RPC");
    }
  });
});
async function linked(){const a=await studentAccess();if(a.status!=="linked")throw Error("fixture");return a.context;}
const writes=()=>rpc.mock.calls.filter(([name])=>name==="submit_attendance_dispute_v1");
describe("student-scoped reads and actions",()=>{
  it("separates signed out, unlinked, unavailable and linked empty; no list fan-out",async()=>{
    vi.mocked(getVerifiedSession).mockResolvedValueOnce({status:"signed-out"});expect((await studentAccess()).status).toBe("signed-out");
    account={...identity,student:null};expect((await studentAccess()).status).toBe("unlinked");
    account=null;expect((await studentAccess()).status).toBe("unavailable");
    account=identity;expect(await readAttendance(await linked(),0)).toEqual({status:"available",value:[]});
    expect(rpc).toHaveBeenCalledWith("list_my_effective_attendance_v1",{p_limit:21,p_offset:0});
    expect(rpc.mock.calls.some(([n])=>n==="get_my_effective_attendance_v1")).toBe(false);
  });
  it("allows own identity independent of officer/admin roles; rejects switched link and foreign/unpublished detail",async()=>{
    account={...identity,platform_admin:true,organization_roles:[{organization_id:foreign,role:"leader"}]};
    const c=await linked();expect((await readDetail(c,event)).status).toBe("available");expect((await readDetail(c,foreign)).status).toBe("denied");
    account={...identity,student:{...identity.student,student_id:"OTHER"}};expect((await readDetail(c,event)).status).toBe("scope-changed");
  });
  it("only reads settlement for locked detail with caller-derived identity",async()=>{
    const c=await linked(),d=attendance();expect(await readSettlement(c,d,unlocked,null)).toEqual({status:"unavailable"});
    expect(rpc.mock.calls.some(([n])=>n==="get_attendance_settlement_v1")).toBe(false);
    lock=locked;expect((await readLock(c,d)).status).toBe("available");expect((await readSettlement(c,d,locked,null)).status).toBe("available");
    expect(rpc).toHaveBeenCalledWith("get_attendance_settlement_v1",{p_event_id:event,p_student_id:null,p_limit:21,p_before_revision:null});
  });
  it("reads clearance history only for locked own published scope, validates identity and immutable receipts",async()=>{
    const c=await linked(),d=attendance(0);
    expect(await readOwnCorrections(c,d,unlocked)).toEqual({status:"unavailable"});
    expect(rpc.mock.calls.some(([n])=>n==="get_clearance_corrections_v1")).toBe(false);
    expect(await readOwnCorrections(c,d,locked)).toEqual({status:"available",value:[]});
    expect(rpc).toHaveBeenCalledWith("get_clearance_corrections_v1",{p_event_id:event,p_student_id:identity.student.student_id});
    const row={...correctionReceipt,student_id:identity.student.student_id,actor_id:foreign};
    d.effective={...d.effective,status:"NOT_REQUIRED",required_checkpoint_count:0,excused_checkpoint_count:1,revision:1};
    corrections=[row];expect(await readOwnCorrections(c,d,locked)).toEqual({status:"available",value:[row]});
    corrections=[{...row,student_id:"FOREIGN"}];expect(await readOwnCorrections(c,d,locked)).toEqual({status:"unavailable"});
    corrections=null;expect(await readOwnCorrections(c,d,locked)).toEqual({status:"denied"});
    corrections=[row];account={...identity,student:{...identity.student,student_id:"OTHER"}};
    expect(await readOwnCorrections(c,d,locked)).toEqual({status:"scope-changed"});
  });
  it("submits exactly named args and validates current own history including replay after lock",async()=>{
    expect(await submitDispute(intent,false)).toEqual({status:"confirmed",replayed:false});
    expect(writes()).toEqual([["submit_attendance_dispute_v1",{p_event_id:event,p_checkpoint_id:checkpoint,p_request_id:intent.request,p_reason:intent.reason}]]);
    lock=locked;mutation=ok({...submission,replayed:true});expect(await submitDispute(intent,true)).toEqual({status:"confirmed",replayed:true});
    expect(writes()[1]).toEqual(writes()[0]);
  });
  it("blocks stale state, duplicate slot, accepted/optional/foreign slot, unsafe transport and changed account",async()=>{
    expect((await submitDispute({...intent,reviewedRevision:1},false)).status).toBe("stale");
    detail=withSubmission();expect((await submitDispute(intent,false)).status).toBe("conflict");
    const accepted=attendance();accepted.original={...accepted.original,status:"PRESENT",accepted_checkpoint_count:1,assessed_centavos:0};accepted.effective={...accepted.effective,status:"PRESENT",satisfied_checkpoint_count:1,assessed_centavos:0};
    accepted.checkpoints[0]={...accepted.checkpoints[0],accepted_evidence:true,missed_centavos:0,disposition:"scanned",effective_satisfied:true,effective_missed_centavos:0};
    detail=accepted;expect((await submitDispute(intent,true)).status).toBe("denied");
    const optional=attendance(0);optional.original={...optional.original,status:"NOT_REQUIRED",required_checkpoint_count:0};optional.effective={...optional.effective,status:"NOT_REQUIRED",required_checkpoint_count:0};
    optional.checkpoints[0]={...optional.checkpoints[0],required:false,disposition:"optional",effective_required:false};
    detail=optional;expect((await submitDispute(intent,false)).status).toBe("denied");
    detail=attendance();expect((await submitDispute({...intent,checkpoint:foreign},false)).status).toBe("denied");
    lock=locked;expect((await submitDispute(intent,false)).status).toBe("locked");
    vi.mocked(isIdentityTransportSafe).mockReturnValue(false);expect((await submitDispute(intent,false)).status).toBe("denied");
    vi.mocked(isIdentityTransportSafe).mockReturnValue(true);account={...identity,student:{...identity.student,student_id:"OTHER"}};expect((await submitDispute(intent,true)).status).toBe("denied");
    expect(writes()).toHaveLength(0);
  });
  it.each([["23505","conflict"],["42501","denied"],["22023","invalid"],["55P03","busy"],["55000","stale"],["NETWORK","unknown"]])("maps %s safely",async(code,status)=>{
    mutation=fail(code);expect((await submitDispute(intent,false)).status).toBe(status);expect(writes()).toHaveLength(1);
  });
  it("distinguishes elapsed deadline and administrative lock from other stale outcomes",async()=>{
    mutation=fail("55000","Dispute deadline elapsed");expect((await submitDispute(intent,false)).status).toBe("deadline");
    mutation=fail("55000","Event administratively locked");expect((await submitDispute(intent,false)).status).toBe("locked");
  });
  it("retains unknown outcome when receipt is malformed or session changes after mutation",async()=>{
    mutation=ok({...submission,reason:"wrong",replayed:false});expect((await submitDispute(intent,false)).status).toBe("unknown");
    detail=attendance();mutation=ok({...submission,replayed:false});
    vi.mocked(sameVerifiedSession).mockImplementation(async()=>writes().length<2);
    expect((await submitDispute(intent,false)).status).toBe("unknown");
  });
  it("does not accept an optimistic receipt without authoritative history",async()=>{
    rpc.mockImplementation(async(name)=>name==="my_account_identity"?ok(account):name==="get_my_effective_attendance_v1"?ok(attendance()):name==="get_event_administrative_lock_v1"?ok(unlocked):ok({...submission,replayed:false}));
    expect((await submitDispute(intent,false)).status).toBe("unknown");
  });
});
