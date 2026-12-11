import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {getVerifiedSession,sameVerifiedSession} from "@/lib/auth";
import {managedEntry} from "@/features/offline-v2/entry-server";
import {isIdentityTransportSafe} from "@/lib/supabase/env";
import {reviewAccess,readEvents,readCase,readCases,readGrant} from "./server";
import {sendReview} from "./actions";
import {digest,type Intent,rpcIntent} from "./intent";
import {actor,event,org,foreign,account,reviewEventFixture as e,reviewItemFixture,rejectedFixture,decision,adminDecision,grantIntent,grantFixture,lockIntent,reason,decisionReceipt,fence,lock,deadline} from "./test-fixtures";

vi.mock("@/lib/auth",()=>({getVerifiedSession:vi.fn(),sameVerifiedSession:vi.fn()}));
vi.mock("@/features/offline-v2/entry-server",()=>({managedEntry:vi.fn()}));
vi.mock("@/lib/supabase/env",()=>({isIdentityTransportSafe:vi.fn()}));
const rpc=vi.fn<(name:string,args?:unknown)=>Promise<{data:unknown;error:{code:string}|null}>>();
const ok=(data:unknown)=>({data,error:null});
const fail=(code:string)=>({data:null,error:{code}});
const auth={status:"authenticated" as const,actor,email:account.verified_email,client:{rpc} as unknown as Extract<Awaited<ReturnType<typeof getVerifiedSession>>,{status:"authenticated"}>["client"]};
let projection:unknown,ordinary:unknown,list:unknown,detail:unknown,lockRead:unknown,escalationRead:unknown,grantRead:unknown,mutation:Awaited<ReturnType<typeof rpc>>;
beforeEach(()=>{
  vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);
  projection=account;ordinary=e;list={event_id:event,authority_token:e.authority_token,items:[reviewItemFixture()]};
  detail={...reviewItemFixture(),authority_token:e.authority_token};lockRead=lock;escalationRead=fence;grantRead=grantFixture;
  mutation=ok(decisionReceipt(decision));
  vi.mocked(getVerifiedSession).mockResolvedValue(auth);vi.mocked(sameVerifiedSession).mockResolvedValue(true);vi.mocked(isIdentityTransportSafe).mockReturnValue(true);
  rpc.mockImplementation(async(name)=>{
    switch(name){
      case "my_account_identity":return ok(projection);
      case "list_review_events_v1":return ok({organization_id:org,authority_token:e.authority_token,items:[e]});
      case "get_review_event_v1":return ordinary===null?fail("42501"):ok(ordinary);
      case "list_event_disputes_v1":return list===null?fail("42501"):ok(list);
      case "get_event_dispute_v1":return detail===null?fail("42501"):ok(detail);
      case "get_event_dispute_escalation_v1":return ok(escalationRead);
      case "get_event_administrative_lock_v1":return ok(lockRead);
      case "get_dispute_review_grant_v2":return ok(grantRead);
      case "set_dispute_review_grant_v1":case "lock_event_attendance_v1":case "decide_attendance_dispute_v1":return mutation;
      default:throw Error("Unexpected RPC");
    }
  });
});
afterEach(()=>vi.unstubAllGlobals());
async function ctx(){const c=await reviewAccess();if(!c)throw Error("fixture");return c;}
async function saved(i:Intent,r=reason){return {intent:i,digest:await digest(i,r)};}
const writes=()=>rpc.mock.calls.filter(([n])=>["decide_attendance_dispute_v1","set_dispute_review_grant_v1","lock_event_attendance_v1"].includes(n));
function manager(){
  vi.mocked(managedEntry).mockResolvedValue({detail:{state:"FINALIZED",role:"admin",title:e.title}} as unknown as Awaited<ReturnType<typeof managedEntry>>);
}
describe("review consumer authority and exact recovery",()=>{
  it("discovers linked delegate without manager or capture assignment; binds page and denies foreign scope",async()=>{
    expect((await readEvents(await ctx(),org,0))?.items).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith("list_review_events_v1",{p_organization_id:org,p_limit:21,p_offset:0});
    expect((await readCases(await ctx(),org,event,0))?.items).toHaveLength(1);
    expect(managedEntry).not.toHaveBeenCalled();
    expect(await readCase(await ctx(),foreign,event,decision.dispute)).toBeNull();
    expect(await readGrant(await ctx(),org,foreign)).toEqual(grantFixture);
    expect(rpc).toHaveBeenCalledWith("get_dispute_review_grant_v2",{p_organization_id:org,p_user_id:foreign});
  });
  it("sends exact ordinary decision only after current case/lock/identity checks",async()=>{
    expect(await sendReview(await saved(decision),reason,false)).toEqual({status:"confirmed",replayed:false});
    expect(writes()).toEqual([["decide_attendance_dispute_v1",rpcIntent(decision,reason).args]]);
    lockRead={...lock,status:"LOCKED",locked_at:deadline};
    expect((await sendReview(await saved(decision),reason,false)).status).toBe("rejected");
    expect(writes()).toHaveLength(1);
    mutation=ok(decisionReceipt(decision,true));
    expect(await sendReview(await saved(decision),reason,true)).toEqual({status:"confirmed",replayed:true});
    expect(writes()[1]).toEqual(writes()[0]);
  });
  it("uses separate case-specific escalation fence for a dual-role reviewer",async()=>{
    projection={...account,platform_admin:true};
    detail={...rejectedFixture(),authority_token:e.authority_token};mutation=ok(decisionReceipt(adminDecision));
    expect(await sendReview(await saved(adminDecision),reason,false)).toEqual({status:"confirmed",replayed:false});
    expect(rpc).toHaveBeenCalledWith("get_event_dispute_escalation_v1",{p_organization_id:org,p_event_id:event,p_dispute_id:decision.dispute});
    escalationRead={...fence,eligible:false,escalation_authority_token:null};
    expect((await sendReview(await saved(adminDecision),reason,false)).status).toBe("rejected");expect(writes()).toHaveLength(1);
  });
  it("replays Admin receipt when exceptional case disappears, without current case/list/fence/lock gate",async()=>{
    projection={...account,platform_admin:true};manager();ordinary=null;detail=null;list=null;lockRead=null;escalationRead=null;
    mutation=ok(decisionReceipt(adminDecision,true));
    expect(await sendReview(await saved(adminDecision),reason,true)).toEqual({status:"confirmed",replayed:true});
    expect(writes()).toEqual([["decide_attendance_dispute_v1",rpcIntent(adminDecision,reason).args]]);
    expect(rpc.mock.calls.some(([n])=>["get_event_dispute_v1","list_event_disputes_v1","get_event_dispute_escalation_v1","get_event_administrative_lock_v1"].includes(n))).toBe(false);
    projection={...account,platform_admin:false};expect((await sendReview(await saved(adminDecision),reason,true)).status).toBe("rejected");expect(writes()).toHaveLength(1);
  });
  it("rejects exact payload mismatch, linked identity change, and changed ordinary tenure",async()=>{
    const s=await saved(decision);
    expect((await sendReview(s,reason.trim(),true)).status).toBe("rejected");
    projection={...account,student:{...account.student,student_id:"OTHER"}};
    expect((await sendReview(s,reason,true)).status).toBe("rejected");
    projection=account;ordinary={...e,authority_token:"delegate:1:2"};
    expect((await sendReview(s,reason,true)).status).toBe("rejected");expect(writes()).toHaveLength(0);
  });
  it("replays lock with verified unlinked Admin, no current lock-status gate; rejects wrong receipt and uncertain errors",async()=>{
    projection={...account,student:null,platform_admin:true};manager();lockRead={...lock,status:"LOCKED",locked_at:deadline};
    mutation=ok({event_id:event,actor_id:actor,authority_token:"admin",request_id:lockIntent.request,reason,locked_at:deadline,replayed:true});
    expect(await sendReview(await saved(lockIntent),reason,true)).toEqual({status:"confirmed",replayed:true});
    expect(writes()).toEqual([["lock_event_attendance_v1",rpcIntent(lockIntent,reason).args]]);
    expect(rpc.mock.calls.some(([n])=>n==="get_event_administrative_lock_v1")).toBe(false);
    mutation=ok({event_id:event,actor_id:actor,authority_token:"head:1",request_id:lockIntent.request,reason,locked_at:deadline,replayed:true});
    expect((await sendReview(await saved(lockIntent),reason,true)).status).toBe("unknown");
    mutation=fail("23505");expect((await sendReview(await saved(lockIntent),reason,true)).status).toBe("unknown");
  });
  it("revokes recorded but ineffective grant and preserves exact historical revision arguments",async()=>{
    mutation=ok({organization_id:org,user_id:foreign,actor_id:actor,request_id:grantIntent.request,head_revision:grantIntent.head,membership_revision:grantIntent.member,revision:"4",active:false,recorded_at:deadline,replayed:false});
    const s=await saved(grantIntent,"");expect(await sendReview(s,"",false)).toEqual({status:"confirmed",replayed:false});
    expect(writes()).toEqual([["set_dispute_review_grant_v1",rpcIntent(grantIntent,"").args]]);
    grantRead={...grantFixture,revision:"4",recorded_active:false};
    mutation=ok({...((mutation.data) as object),replayed:true});
    expect(await sendReview(s,"",true)).toEqual({status:"confirmed",replayed:true});
    grantRead={...grantFixture,head_revision:"9"};expect((await sendReview(s,"",true)).status).toBe("rejected");expect(writes()).toHaveLength(2);
  });
});
