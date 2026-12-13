import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {webcrypto} from "node:crypto";
import {seasonRead,scheduleRead,period,grant,eventPage,participantPage,effectiveRead,eligible,correctionHistory,officerSettlement} from "./contract";
import {parseMeta,parseValues,parseSaved,digest,wire,receipt,keyFor,type Meta} from "./intent";
import {actor,org,event,foreign,season,request,checkpoint,linked,target,token,headToken,reason,reference,start,end,recorded,seasonRow,scheduleData,recordMeta,recordValues,correctMeta,correctValues,recordReceipt,correctionReceipt,effectiveFixture,settlementFixture,eventRows,participantRows} from "./test-fixtures";
beforeEach(()=>vi.stubGlobal("crypto",webcrypto));
afterEach(()=>vi.unstubAllGlobals());
describe("W-I3.2 strict read contracts",()=>{
  it("validates decimal revisions, offset intervals and half-open periods; never inherits a schedule",()=>{
    expect(seasonRead({season:seasonRow,revision:seasonRow.revision})?.revision).toBe("9007199254740993");
    expect(seasonRead({season:null,revision:"0"})?.season).toBeNull();
    expect(seasonRead({season:seasonRow,revision:Number(seasonRow.revision)})).toBeNull();
    const s=scheduleRead(scheduleData,org)!;
    expect(period(s.season,s.schedule,start)).toBe("Active");
    expect(period(s.season,s.schedule,end)).toBe("Season expired");
    expect(period(s.season,null,start)).toBe("No organization schedule");
    expect(scheduleRead({...scheduleData,schedule:{...scheduleData.schedule,season_id:foreign}},org)).toBeNull();
  });
  it("distinguishes designation from currently usable grant, including stale designation",()=>{
    const g={organization_id:org,user_id:foreign,head_revision:"1",membership_revision:"2",revision:"1",designated:true,active:false};
    expect(grant(g,org,foreign)).toEqual(g);
    expect(grant({...g,designated:false,active:true},org,foreign)).toBeNull();
  });
  it("validates scoped ordered pages, authority token, ID-only fields, empty versus denial",()=>{
    expect(eventPage({...eventRows,items:[]},org)).toEqual({token,items:[],more:false});
    expect(eventPage(null,org)).toBeNull();
    expect(eventPage(eventRows,foreign)).toBeNull();
    expect(eventPage({...eventRows,authority_token:"admin"},org)).toBeNull();
    expect(eventPage({...eventRows,items:[...eventRows.items,...eventRows.items]},org)).toBeNull();
    expect(participantPage(participantRows,org,event,token,linked)?.items).toEqual([target]);
    expect(participantPage(participantRows,org,event,headToken,linked)).toBeNull();
    expect(participantPage({...participantRows,items:[{student_id:linked}]},org,event,token,linked)).toBeNull();
    expect(participantPage({...participantRows,items:[{student_id:target,name:"Not allowed"}]},org,event,token,linked)).toBeNull();
    const items=Array.from({length:21},(_,i)=>({student_id:"P-"+String(i).padStart(2,"0")}));
    expect(participantPage({...participantRows,items},org,event,token,linked)).toEqual({items:items.slice(0,20).map(x=>x.student_id),more:true});
  });
  it("includes still-missed zero-rate slots and rejects noncanonical projection or foreign scope",()=>{
    const r=effectiveFixture(),p=effectiveRead(r,org,event,target)!;
    expect(p.effective.assessed_centavos).toBe(0);expect(eligible(p.slots[0])).toBe(true);
    expect(eligible({...p.slots[0],required:false})).toBe(false);
    expect(eligible({...p.slots[0],disposition:"reviewer-credited"})).toBe(false);
    expect(eligible({...p.slots[0],accepted_evidence:true})).toBe(false);
    expect(effectiveRead(r,foreign,event,target)).toBeNull();
    expect(effectiveRead({...r,effective:{...r.effective,revision:1}},org,event,target)).toBeNull();
    expect(correctionHistory([correctionReceipt],org,event,target,1)).toEqual([correctionReceipt]);
    expect(correctionHistory([correctionReceipt],org,event,target,0)).toBeNull();
    expect(correctionHistory([{...correctionReceipt,after_assessed_centavos:1}],org,event,target,1)).toBeNull();
  });
  it("retains active recorded amount after beneficial correction and validates canonical excess, history and token",()=>{
    const s=settlementFixture(true);
    const excess={...s,assessment_revision:1,assessed_centavos:0,excess_centavos:5000,status:"EXCESS_REQUIRES_RECONCILIATION"};
    expect(officerSettlement(excess,org,event,target,token,null)?.recorded_centavos).toBe(5000);
    expect(officerSettlement({...excess,excess_centavos:0},org,event,target,token,null)).toBeNull();
    expect(officerSettlement(excess,org,event,target,headToken,null)).toBeNull();
    expect(officerSettlement({...excess,history:[]},org,event,target,token,null)).toBeNull();
    expect(officerSettlement({...excess,history:[]},org,event,target,token,"1")?.history).toEqual([]);
  });
});
describe("exact request and receipt bindings",()=>{
  it("uses only approved stored metadata and complete digest, including identity and omitted values",async()=>{
    const m=parseMeta(recordMeta)!;const values=parseValues(m,recordValues,linked)!;
    const s={meta:m,digest:await digest(m,values,linked)};
    const raw=JSON.stringify(s);
    for(const sensitive of [target,reference,"5000",linked])expect(raw).not.toContain(sensitive);
    expect(keyFor(actor)).not.toContain(target);
    expect(parseSaved(s)).toEqual(s);
    expect(parseMeta({...m,f:{...m.f,student:target}})).toBeNull();
    expect(parseMeta({...m,f:{...m.f,amount:5000}})).toBeNull();
    expect(parseSaved({...s,values})).toBeNull();
    for(const changed of [{...values,student:"QA-003"},{...values,amount:4999},{...values,reference:reference.trim()}])expect(await digest(m,changed,linked)).not.toBe(s.digest);
    expect(await digest(m,values,"QA-004")).not.toBe(s.digest);
    expect(await digest({...m,f:{...m.f,seasonRev:"3"}},values,linked)).not.toBe(s.digest);
    expect(parseValues(m,{...values,student:linked},linked)).toBeNull();
    expect(parseValues(m,{...values,amount:0},linked)).toBeNull();
    expect(parseValues(m,{...values,reference:" "},linked)).toBeNull();
  });
  it("binds exact record wire, zero-rate correction, receipt actor/scope/amount/revision and reason",async()=>{
    expect(wire(recordMeta,recordValues)).toEqual({name:"write_attendance_settlement_v1",args:{p_request_id:request,p_event_id:event,p_student_id:target,p_season_id:season,p_expected_season_revision:seasonRow.revision,p_expected_schedule_revision:"2",p_action:"record",p_amount_centavos:5000,p_external_reference:reference,p_reversed_revision:null,p_reason:null,p_expected_assessment_revision:0,p_expected_settlement_revision:"0",p_authority_token:token}});
    expect(receipt({...recordReceipt,replayed:false},recordMeta,recordValues)).toEqual({replayed:false});
    for(const change of [{student_id:linked},{amount_centavos:4999},{actor_id:foreign},{revision:"3"},{authority_token:headToken},{external_reference:reference.trim()}])expect(receipt({...recordReceipt,...change,replayed:true},recordMeta,recordValues)).toBeNull();
    expect(wire(correctMeta,correctValues)).toEqual({name:"correct_locked_attendance_v1",args:{p_request_id:request,p_event_id:event,p_student_id:target,p_season_id:season,p_expected_season_revision:seasonRow.revision,p_expected_schedule_revision:"2",p_checkpoint_id:checkpoint,p_disposition:"excused",p_expected_head_revision:scheduleData.head_revision,p_expected_effective_revision:0,p_reason:reason}});
    expect(receipt({...correctionReceipt,replayed:true},correctMeta,correctValues)).toEqual({replayed:true});
    expect(await digest(correctMeta,correctValues,linked)).not.toBe(await digest(correctMeta,{...correctValues,reason:reason.trim()},linked));
  });
  it("enforces reversal original revision, Head-only token and no financial overwrite",()=>{
    const reverse:Meta={...recordMeta,kind:"reverse",f:{...recordMeta.f,rev:"1",original:"1",token:headToken}};
    const values={student:target,amount:5000,reason};
    expect(parseMeta(reverse)).toEqual(reverse);
    expect(parseMeta({...reverse,f:{...reverse.f,token}})).toBeNull();
    expect(wire(reverse,values).args).toMatchObject({p_action:"reverse",p_amount_centavos:null,p_external_reference:null,p_reversed_revision:"1",p_reason:reason});
    expect(receipt({...recordReceipt,revision:"2",action:"reverse",reversed_revision:"1",authority_token:headToken,external_reference:null,reason,replayed:true},reverse,values)).toEqual({replayed:true});
  });
  it("validates season/schedule/grant wire, lossless fences and close null bounds",()=>{
    const close:Meta={version:1,actor,request,kind:"close",f:{rev:seasonRow.revision,season}};
    expect(wire(close,{starts:start,ends:end,reason}).args).toEqual({p_request_id:request,p_action:"close",p_starts_at:null,p_ends_at:null,p_expected_revision:seasonRow.revision,p_reason:reason});
    expect(receipt({...seasonRow,revision:"9007199254740994",action:"close",closed:true,replayed:false},close,{starts:start,ends:end,reason})).toEqual({replayed:false});
    const schedule:Meta={version:1,actor,request,kind:"schedule",f:{org,season,seasonRev:seasonRow.revision,scheduleRev:"0",head:scheduleData.head_revision}};
    expect(parseMeta(schedule)).toEqual(schedule);
    expect(wire(schedule,{starts:start,ends:end,reason}).args).toMatchObject({p_expected_schedule_revision:"0",p_expected_head_revision:scheduleData.head_revision});
    const grant:Meta={version:1,actor,request,kind:"revoke",f:{org,user:foreign,head:"1",member:"2",rev:"1"}};
    expect(wire(grant,{}).args).toMatchObject({p_user_id:foreign,p_active:false,p_expected_membership_revision:"2"});
    expect(receipt({organization_id:org,user_id:foreign,revision:"2",head_revision:"1",membership_revision:"2",active:false,actor_id:actor,request_id:request,recorded_at:recorded,replayed:false},grant,{})).toEqual({replayed:false});
  });
});
