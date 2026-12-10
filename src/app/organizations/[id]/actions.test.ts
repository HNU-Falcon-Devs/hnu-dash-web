import { beforeEach, describe, expect, it, vi } from "vitest";
import { assignMembership, prepareMembership, updateMembership } from "./actions";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import { validIntent, assignmentOutcome, updateOutcome, type Intent, type UpdateInput } from "./membership-contract";
vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const epoch = 1800000000;
const ACTOR = "44444444-4444-4444-8444-444444444444";
const authority = { actorId: ACTOR, mode: "admin" as const };
const input = { organizationId: ORG, email: "test@hnu.edu.ph", role: "staff" as const, authority };
const intent: Intent = { ...input, requestId: REQUEST, token: ["v1","synthetic",USER,REQUEST,epoch,epoch+300,epoch+2592000,"a".repeat(64)].join("."), executeBefore: new Date((epoch+300)*1000).toISOString().replace(".000",""), replayBefore: new Date((epoch+2592000)*1000).toISOString().replace(".000","") };
const change: UpdateInput = { organizationId: ORG, userId: USER, role: "leader", active: false, revision: "9007199254740993", authority };
const rpc = vi.fn();
const from = vi.fn();
const envelope = (status: string, membership: unknown = null, replayed = false, retry_after_seconds: number | null = null) => ({status, membership, replayed, retry_after_seconds});
const snapshot = { organization_id: ORG, user_id: USER, role: "staff", active: true, revision: "1" };
const response = (data: unknown) => { rpc.mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data,error:null}); };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getVerifiedSession).mockResolvedValue({status:"authenticated",actor:ACTOR,email:"admin@hnu.edu.ph",client:{rpc,from}} as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  rpc.mockResolvedValue({data:true,error:null});
});
describe("authoritative membership actions", () => {
  it("prepares through RPC, with exact payload and no direct write", async () => {
    response({status:"intent_issued",request_id:REQUEST,intent_token:intent.token,execute_before:intent.executeBefore,replay_before:intent.replayBefore});
    expect(await prepareMembership(input)).toEqual({status:"intent_issued",intent});
    expect(rpc).toHaveBeenCalledWith("prepare_org_member_assignment",{p_organization_id:ORG,p_email:input.email,p_role:"staff"});
    expect(from).not.toHaveBeenCalled();
  });
  it("reuses immutable intent and interprets historical success", async () => {
    response(envelope("assigned",snapshot,true));
    expect(await assignMembership(intent)).toEqual({status:"assigned",replayed:true,retryAfter:null});
    expect(rpc).toHaveBeenCalledWith("assign_verified_org_member",{p_organization_id:ORG,p_email:input.email,p_role:"staff",p_request_id:REQUEST,p_intent_token:intent.token});
    expect(from).not.toHaveBeenCalled();
  });
  it.each(["account_unavailable","organization_unavailable","invalid_input","request_mismatch","request_expired","busy"] as const)("preserves generic assignment status %s",async status=>{
    response(envelope(status)); expect((await assignMembership(intent)).status).toBe(status);
  });
  it("preserves duplicate conflict and rate limiting",async()=>{
    response(envelope("already_member",snapshot));expect((await assignMembership(intent)).status).toBe("already_member");
    response(envelope("rate_limited",null,false,12));expect(await assignMembership(intent)).toEqual({status:"rate_limited",replayed:false,retryAfter:12});
  });
  it("rejects malformed successes and leaks no raw error",async()=>{
    response(envelope("assigned",null));expect(await assignMembership(intent)).toEqual({status:"unknown"});
    rpc.mockResolvedValueOnce({data:true,error:null}).mockResolvedValueOnce({data:null,error:{message:"private token"}});
    expect(await assignMembership(intent)).toEqual({status:"unknown"});
  });
  it.each(["signed-out","denied","error"] as const)("blocks %s",async status=>{
    vi.mocked(getVerifiedSession).mockResolvedValue({status});
    expect((await prepareMembership(input)).status).toBe("unavailable");
    expect((await assignMembership(intent)).status).toBe("unknown");
    expect((await updateMembership(change)).status).toBe("unknown");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("blocks nonadmin and invalid input",async()=>{
    rpc.mockResolvedValueOnce({data:false,error:null});
    expect((await prepareMembership(input)).status).toBe("unavailable");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect((await prepareMembership({...input,email:"not-hnu@example.com"})).status).toBe("invalid_input");
    expect((await updateMembership({...change,revision:"0"})).status).toBe("unknown");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("sends lossless revision and both keys, allows pure deactivation",async()=>{
    response(envelope("updated",{...snapshot,role:"leader",active:false,revision:"9007199254740994"}));
    expect((await updateMembership(change)).status).toBe("updated");
    expect(rpc).toHaveBeenCalledWith("update_org_member",{p_organization_id:ORG,p_user_id:USER,p_role:"leader",p_active:false,p_expected_revision:"9007199254740993"});
    expect(from).not.toHaveBeenCalled();
  });
  it("reports state conflict and malformed/unknown update without retry",async()=>{
    response(envelope("state_conflict",snapshot));
    expect((await updateMembership(change)).status).toBe("state_conflict");
    response(envelope("updated",snapshot));
    expect((await updateMembership(change)).status).toBe("unknown");
    expect(rpc).toHaveBeenCalledTimes(6);
  });
});

const head = { actorId: ACTOR, mode: "head" as const, headRevision: "7" };
const headInput = { ...input, authority: head };
const headIntent: Intent = { ...intent, authority: head,
  token: intent.token.replace(/^v1/, "v2").replace(/\.[a-f]{64}$/, ".7." + "a".repeat(64)) };
const headChange: UpdateInput = { ...change, role: "staff", authority: head };
const own = { organization_id: ORG, user_id: ACTOR, role: "leader", active: true, revision: "7" };
const orgRead = vi.fn(), ownRead = vi.fn(), filters = vi.fn();
function headFixture() {
  rpc.mockImplementation(async (name: string) => name === "is_platform_admin" ? { data: false, error: null } :
    { data: envelope("assigned", snapshot), error: null });
  orgRead.mockResolvedValue({ data: { id: ORG, active: true }, error: null });
  ownRead.mockResolvedValue({ data: own, error: null });
  from.mockImplementation((name: string) => {
    const query = { eq: vi.fn((key: string, value: string) => { filters(name, key, value); return query; }),
      maybeSingle: name === "organizations" ? orgRead : ownRead };
    return { select: () => query };
  });
}
describe("A1b delegated Head authority", () => {
  beforeEach(headFixture);
  it("prepares exact v2 intent and dispatches only the Head RPC", async () => {
    rpc.mockImplementation(async (name: string) => name === "is_platform_admin" ? {data:false,error:null} :
      {data:{status:"intent_issued",request_id:REQUEST,intent_token:headIntent.token,execute_before:intent.executeBefore,replay_before:intent.replayBefore},error:null});
    expect(await prepareMembership(headInput)).toEqual({status:"intent_issued",intent:headIntent});
    expect(rpc).toHaveBeenCalledWith("prepare_head_staff_assignment",{p_organization_id:ORG,p_email:input.email});
    expect(filters).toHaveBeenCalledWith("organization_memberships","user_id",ACTOR);
    expect(filters).toHaveBeenCalledWith("organization_memberships","organization_id",ORG);
    expect(rpc).not.toHaveBeenCalledWith("prepare_org_member_assignment",expect.anything());
  });
  it("replays exact v2 token after ambiguous failure and handles protected target receipt", async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === "is_platform_admin") return {data:false,error:null};
      throw new Error("private transport");
    });
    expect(await assignMembership(headIntent)).toEqual({status:"unknown"});
    rpc.mockImplementation(async (name: string) => name === "is_platform_admin" ? {data:false,error:null} :
      {data:envelope("membership_unavailable",null,true),error:null});
    expect(await assignMembership(headIntent)).toEqual({status:"membership_unavailable",replayed:true,retryAfter:null});
    const calls = rpc.mock.calls.filter(([name]) => name === "assign_head_staff");
    expect(calls).toEqual(Array(2).fill(["assign_head_staff",{p_organization_id:ORG,p_email:input.email,p_request_id:REQUEST,p_intent_token:headIntent.token}]));
  });
  it("keeps admin and Head token versions, tenure and roles separate", async () => {
    for (const bad of [
      {...headIntent, token:intent.token}, {...intent, token:headIntent.token},
      {...headIntent, authority:{...head,headRevision:"8"}}, {...headIntent, role:"leader"},
      {...headIntent, token:headIntent.token.replace(".7.",".07.")},
      {...headIntent, token:headIntent.token.replace(REQUEST,ACTOR)},
      {...headIntent, executeBefore:"2099-01-01T00:00:00Z"},
    ]) { expect(validIntent(bad)).toBe(false); expect(await assignMembership(bad as Intent)).toEqual({status:"unknown"}); }
    expect(validIntent(headIntent)).toBe(true);
    expect(validIntent(intent)).toBe(true);
    expect(await prepareMembership({...headInput,role:"leader"})).toEqual({status:"invalid_input"});
    expect(await updateMembership({...headChange,role:"leader"})).toEqual({status:"unknown"});
    expect(await updateMembership({...headChange,userId:ACTOR})).toEqual({status:"unknown"});
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    {...own,role:"staff"}, {...own,active:false}, {...own,revision:"8"}, {...own,user_id:USER}, {...own,organization_id:USER}, null,
  ])("denies lost or foreign Head tenure before dispatch", async data => {
    ownRead.mockResolvedValue({data,error:null});
    expect(await assignMembership(headIntent)).toEqual({status:"unknown"});
    expect(await updateMembership(headChange)).toEqual({status:"unknown"});
    expect(rpc.mock.calls.every(([name])=>name==="is_platform_admin")).toBe(true);
  });
  it("denies inactive organization, self email, admin mode switch and stale actor", async () => {
    orgRead.mockResolvedValueOnce({data:{id:ORG,active:false},error:null});
    expect(await prepareMembership(headInput)).toEqual({status:"unavailable"});
    expect(await prepareMembership({...headInput,email:" ADMIN@HNU.EDU.PH "})).toEqual({status:"unavailable"});
    rpc.mockResolvedValueOnce({data:true,error:null});
    expect(await assignMembership(headIntent)).toEqual({status:"unknown"});
    expect(await assignMembership({...headIntent,authority:{...head,actorId:USER}})).toEqual({status:"unknown"});
    expect(rpc.mock.calls.every(([name])=>name==="is_platform_admin")).toBe(true);
  });
  it("discards success when tenure or verified session changes during RPC", async () => {
    ownRead.mockResolvedValueOnce({data:own,error:null}).mockResolvedValueOnce({data:{...own,revision:"8"},error:null});
    expect(await assignMembership(headIntent)).toEqual({status:"unknown"});
    vi.mocked(sameVerifiedSession).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await assignMembership(headIntent)).toEqual({status:"unknown"});
    expect(rpc.mock.calls.filter(([name])=>name==="assign_head_staff")).toHaveLength(2);
  });
  it("sends Staff-only update with lossless revision and never promotes", async () => {
    rpc.mockImplementation(async (name: string) => name === "is_platform_admin" ? {data:false,error:null} :
      {data:envelope("updated",{...snapshot,active:false,revision:"9007199254740994"}),error:null});
    expect((await updateMembership(headChange)).status).toBe("updated");
    expect(rpc).toHaveBeenCalledWith("update_head_staff",{p_organization_id:ORG,p_user_id:USER,p_active:false,p_expected_revision:"9007199254740993"});
    expect(rpc).not.toHaveBeenCalledWith("update_org_member",expect.anything());
    rpc.mockImplementation(async (name: string) => name === "is_platform_admin" ? {data:false,error:null} :
      {data:envelope("state_conflict",snapshot),error:null});
    expect((await updateMembership(headChange)).status).toBe("state_conflict");
  });
  it("rejects protected or foreign snapshots and unexpected replay statuses", () => {
    expect(assignmentOutcome(envelope("membership_unavailable",null,true),headIntent).status).toBe("membership_unavailable");
    expect(assignmentOutcome(envelope("membership_unavailable",null,true),intent).status).toBe("unknown");
    for (const bad of [{...snapshot,role:"leader"},{...snapshot,organization_id:USER},{...snapshot,user_id:ACTOR}]) {
      expect(assignmentOutcome(envelope("already_member",bad,true),headIntent).status).toBe("unknown");
    }
    expect(assignmentOutcome(envelope("membership_unavailable",snapshot),headIntent).status).toBe("unknown");
    expect(updateOutcome(envelope("state_conflict",{...snapshot,role:"leader"}),headChange).status).toBe("unknown");
    expect(updateOutcome(envelope("membership_unavailable",null,true),headChange).status).toBe("unknown");
  });
});

it("discards administrator results after the verified account changes without fallback", async () => {
  response(envelope("assigned",snapshot));
  vi.mocked(sameVerifiedSession).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await assignMembership(intent)).toEqual({status:"unknown"});
  expect(rpc.mock.calls.filter(([name])=>name==="assign_verified_org_member")).toHaveLength(1);
  expect(rpc).not.toHaveBeenCalledWith("assign_head_staff",expect.anything());
});
