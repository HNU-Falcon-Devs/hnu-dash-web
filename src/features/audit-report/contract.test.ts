import {describe,it,expect} from "vitest";
import {parseReport,scope} from "./contract";
import {b,eventScope,rangeScope,sample,empty,provisional,other,linked,head} from "./test-fixtures";
describe("canonical reporting contract",()=>{
  it("validates exclusive scope, finite real dates and leap-year range",()=>{
    expect(scope(eventScope)).toEqual(eventScope);expect(scope(rangeScope)).toEqual(rangeScope);
    for(const s of [{...eventScope,date_from:"2026-12-01"},{...rangeScope,date_until:null},{...rangeScope,date_until:"2026-12-01"},{...rangeScope,date_from:"2026-02-30"},{...rangeScope,date_from:"1899-12-31"},{...rangeScope,date_from:"2024-01-01"}])expect(scope(s)).toBeNull();
    expect(scope({event_id:null,date_from:"2024-01-01",date_until:"2025-01-01"})).not.toBeNull();
  });
  it("preserves own leading-zero row, zero-rate/optional/all-excused, exact decimal revision and separately outstanding/excess",()=>{
    const r=sample(),p=parseReport(r,b,eventScope);
    expect(p).toEqual(r);expect(p?.participants[0].student_id).toBe(linked);expect(p?.head_revision).toBe(head);
    expect(p?.totals).toMatchObject({effective_assessed_centavos:"5000",recorded_centavos:"5000",outstanding_centavos:"5000",excess_centavos:"5000"});
    expect(parseReport(sample(rangeScope),b,rangeScope)).not.toBeNull();
  });
  it("distinguishes empty authorized scope, provisional and missing rows",()=>{
    expect(parseReport(empty(),b,rangeScope)).toEqual(empty());
    expect(parseReport(empty(),b,eventScope)).toBeNull();
    expect(parseReport(provisional(),b,eventScope)?.events[0].provisional).toBe(true);
    const r=sample();r.events[0].provisional=true;expect(parseReport(r,b,eventScope)).toBeNull();
    const q=sample();q.participants.pop();expect(parseReport(q,b,eventScope)).toBeNull();
    const z=sample();z.decisions=[];z.counts.history_rows--;expect(parseReport(z,b,eventScope)).toBeNull();
  });
  it("rejects extra/private fields, forged actors/scope, numeric revisions and incorrect row/count limits",()=>{
    expect(parseReport({...sample(),actor_id:other},b,eventScope)).toBeNull();
    expect(parseReport({...sample(),head_revision:Number(head)},b,eventScope)).toBeNull();
    expect(parseReport({...sample(),request_id:other},b,eventScope)).toBeNull();
    const r=sample();r.disputes[0]=Object.assign(r.disputes[0],{reason:"private"});expect(parseReport(r,b,eventScope)).toBeNull();
    const q=sample();q.participants[0]=Object.assign(q.participants[0],{student_name:"private"});expect(parseReport(q,b,eventScope)).toBeNull();
    const z=sample();z.counts.checkpoint_rows=40001;expect(parseReport(z,b,eventScope)).toBeNull();
  });
  it("rejects altered totals, netting, missing checkpoint, incorrect Manila boundary and inconsistent revisions",()=>{
    const r=sample();r.totals.outstanding_centavos="0";r.totals.excess_centavos="0";expect(parseReport(r,b,eventScope)).toBeNull();
    const q=sample();q.participants[0].checkpoints.pop();expect(parseReport(q,b,eventScope)).toBeNull();
    const z=sample(rangeScope);z.events[0].local_start_date="2026-11-30";expect(parseReport(z,b,rangeScope)).toBeNull();
    const h=sample();h.participants[1].effective.revision=3;expect(parseReport(h,b,eventScope)).toBeNull();
    const a=sample();a.corrections[0].before_revision=1;a.corrections[0].after_revision=2;expect(parseReport(a,b,eventScope)).toBeNull();
  });
  it("rejects broken reversal/active chain, inconsistent slot decision or missing scope link",()=>{
    const r=sample();r.settlements[2].amount_centavos=4999;expect(parseReport(r,b,eventScope)).toBeNull();
    const a=sample();a.settlements[0].assessment_revision=1;expect(parseReport(a,b,eventScope)).toBeNull();
    const q=sample();q.decisions[0].checkpoint_id=other;expect(parseReport(q,b,eventScope)).toBeNull();
    const z=sample();z.participants[0].active_record_revision=null;expect(parseReport(z,b,eventScope)).toBeNull();
  });
});
