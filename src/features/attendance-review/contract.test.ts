import {describe,it,expect} from "vitest";
import {reviewEvents,reviewEvent,reviewDetail,reviewList,grant,escalation,administrativeLock,offset} from "./contract";
import {parseIntent,parseSaved,rpcIntent,receipt} from "./intent";
import {actor,event,org,disputeId,foreign,reviewer,reviewEventFixture as e,reviewItemFixture,grantFixture as g,fence,lock,decision,adminDecision,lockIntent,grantIntent,decisionReceipt,reason,deadline} from "./test-fixtures";
describe("W-I3.1 wire boundary",()=>{
  it("binds review-only event inventory even when empty, and admits locked ordinary history",()=>{
    expect(reviewEvents({organization_id:org,authority_token:e.authority_token,items:[]},org)).toEqual({token:e.authority_token,items:[]});
    expect(reviewEvent({...e,administrative_state:"LOCKED"},org,event)?.administrative_state).toBe("LOCKED");
    expect(reviewEvent(e,foreign,event)).toBeNull();
    expect(reviewEvent(e,org,foreign)).toBeNull();
    expect(reviewEvents({organization_id:org,authority_token:"admin",items:[]},org)).toBeNull();
    expect(reviewEvents({organization_id:org,authority_token:e.authority_token,items:[e,e]},org)).toBeNull();
    expect(reviewEvent({...e,case_count:0},org,event)).toBeNull();
    expect(offset("20")).toBe(20);expect(offset("21")).toBeNull();expect(offset(["20"])).toBeNull();
  });
  it("parses exact recorded/effective grant state without numeric revision coercion",()=>{
    expect(grant(g,org,foreign)).toEqual(g);
    expect(grant({...g,recorded_active:false},org,foreign)?.active).toBe(false);
    expect(grant({...g,revision:"0",recorded_active:null,recorded_membership_revision:null},org,foreign)?.revision).toBe("0");
    expect(grant({...g,active:true},org,foreign)).toBeNull();
    expect(grant({...g,head_revision:9007199254740993},org,foreign)).toBeNull();
    expect(grant({...g,recorded_active:null},org,foreign)).toBeNull();
  });
  it("validates case projection, nonself scope, and independent escalation fence",()=>{
    const raw=reviewItemFixture(),detail={...raw,authority_token:e.authority_token};
    expect(reviewDetail(detail,org,event,disputeId,reviewer)?.item.dispute.status).toBe("SUBMITTED");
    expect(reviewDetail(detail,foreign,event,disputeId,reviewer)).toBeNull();
    expect(reviewDetail(detail,org,event,disputeId,raw.student_id)).toBeNull();
    expect(reviewDetail({...detail,checkpoint:{...raw.checkpoint,accepted_evidence:true}},org,event,disputeId,reviewer)).toBeNull();
    expect(reviewList({event_id:event,authority_token:e.authority_token,items:[raw,raw]},org,event,reviewer)).toBeNull();
    expect(escalation(fence,org,event,disputeId)?.escalation_authority_token).toBe("admin");
    expect(escalation({...fence,eligible:false,escalation_authority_token:"admin"},org,event,disputeId)).toBeNull();
    expect(escalation(fence,org,event,foreign)).toBeNull();
    expect(administrativeLock(lock,event,deadline)?.status).toBe("UNLOCKED");
    expect(administrativeLock({...lock,status:"LOCKED",locked_at:e.published_at},event)).toBeNull();
  });
  it("accepts only minimal intent shape and binds exact mutation receipts",()=>{
    expect(parseIntent(decision)).toEqual(decision);
    expect(parseIntent({...decision,reason})).toBeNull();
    expect(parseIntent({...adminDecision,token:e.authority_token})).toBeNull();
    expect(parseSaved({intent:decision,digest:"a".repeat(64),reason})).toBeNull();
    expect(rpcIntent(decision,reason).args).toEqual({p_event_id:event,p_dispute_id:disputeId,p_request_id:decision.request,p_expected_revision:1,p_authority_token:e.authority_token,p_outcome:decision.outcome,p_reason:reason,p_physical_evidence_examined:false,p_escalation:false});
    expect(rpcIntent(lockIntent,reason).args).toEqual({p_event_id:event,p_request_id:lockIntent.request,p_reason:reason});
    expect(rpcIntent(grantIntent,"").args).toMatchObject({p_expected_head_revision:g.head_revision,p_expected_membership_revision:g.membership_revision,p_expected_revision:g.revision});
    expect(receipt(decisionReceipt(decision),decision,reason)).toEqual({replayed:false});
    expect(receipt({...decisionReceipt(decision),reviewer_id:foreign},decision,reason)).toBeNull();
    expect(receipt({...decisionReceipt(decision),reason:reason.trim()},decision,reason)).toBeNull();
    expect(receipt({event_id:event,actor_id:actor,authority_token:"admin",request_id:lockIntent.request,reason,locked_at:deadline,replayed:true},lockIntent,reason)).toEqual({replayed:true});
    expect(receipt({event_id:event,actor_id:actor,authority_token:"head:1",request_id:lockIntent.request,reason,locked_at:deadline,replayed:true},lockIntent,reason)).toBeNull();
  });
});
