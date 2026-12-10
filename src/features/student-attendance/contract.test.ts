import {describe,it,expect} from "vitest";
import {parseDetail,parseList,parseLock,parseSettlement,parseReceipt,parseIntent,eligible,validReason,pageOffset,settlementCursor,centavos} from "./contract";
import {attendance,excused,withSubmission,event,foreign,locked,unlocked,student,settlement,intent,submission} from "./test-fixtures";
describe("own attendance wire",()=>{
  it("preserves original and effective result, including zero-rate required misses",()=>{
    const d=attendance(0);expect(parseDetail(d,event)).toEqual(d);expect(eligible(d.checkpoints[0])).toBe(true);
    const changed=excused();expect(parseDetail(changed,event)).toEqual(changed);expect(changed.original.assessed_centavos).toBe(5000);expect(changed.effective.assessed_centavos).toBe(0);
    expect(eligible(changed.checkpoints[0])).toBe(false);
    expect(parseDetail(withSubmission(),event)).not.toBeNull();
  });
  it("preserves optional evidence, never invents coverage or submission",()=>{
    const d=attendance(0);d.original={...d.original,status:"NOT_REQUIRED",required_checkpoint_count:0};d.effective={...d.effective,status:"NOT_REQUIRED",required_checkpoint_count:0};
    d.checkpoints[0]={...d.checkpoints[0],required:false,accepted_evidence:true,disposition:"optional",effective_required:false};
    expect(parseDetail(d,event)).toEqual(d);expect(eligible(d.checkpoints[0])).toBe(false);
  });
  it("rejects foreign detail, missing publication, raw student selectors and inconsistent totals/history",()=>{
    const d=attendance();expect(parseDetail(d,foreign)).toBeNull();
    expect(parseDetail({...d,original:{...d.original,published_at:null}},event)).toBeNull();
    expect(parseDetail({...d,student_id:"OTHER"},event)).toBeNull();
    expect(parseDetail({...d,effective:{...d.effective,assessed_centavos:1}},event)).toBeNull();
    expect(parseDetail({...d,checkpoints:[{...d.checkpoints[0],dispute:{...submission,checkpoint_id:foreign,decisions:[]}}]},event)).toBeNull();
    expect(parseDetail({...d,checkpoints:[d.checkpoints[0],d.checkpoints[0]]},event)).toBeNull();
  });
  it("permits clearance correction without inventing a dispute or scan",()=>{
    const d=attendance();d.effective={...d.effective,status:"PRESENT",satisfied_checkpoint_count:1,reviewer_credited_checkpoint_count:1,assessed_centavos:0,revision:1};
    d.checkpoints[0]={...d.checkpoints[0],disposition:"reviewer-credited",effective_satisfied:true,effective_missed_centavos:0,revision:1};
    expect(parseDetail(d,event)).toEqual(d);expect(d.checkpoints[0].accepted_evidence).toBe(false);
  });
  it("separates linked empty list, bounded pagination and malformed rows",()=>{
    const {original,effective}=attendance();expect(parseList([])).toEqual([]);expect(parseList([{original,effective}])).not.toBeNull();
    expect(parseList([{original,effective},{original,effective}])).toBeNull();expect(parseList(null)).toBeNull();expect(parseList([attendance()])).toBeNull();
    expect(pageOffset(undefined)).toBe(0);expect(pageOffset("20")).toBe(20);for(const x of ["-1","01","21","2147483660",["20"]])expect(pageOffset(x)).toBeNull();
  });
  it("distinguishes capture finalization and permanent administrative lock",()=>{
    expect(parseLock(unlocked,attendance().original)).toEqual(unlocked);expect(parseLock(locked,attendance().original)).toEqual(locked);
    expect(parseLock({...locked,event_id:foreign},attendance().original)).toBeNull();expect(parseLock({...locked,locked_at:null},attendance().original)).toBeNull();
  });
  it("validates exact centavos and every canonical settlement status, not a payment claim",()=>{
    for(const [d,a] of [[attendance(),0],[attendance(),5000],[excused(),5000],[attendance(0),0]] as const){
      const s=settlement(d,a);expect(parseSettlement(s,d,student,null)).toEqual(s);
      expect(parseSettlement({...s,student_id:"OTHER"},d,student,null)).toBeNull();
      expect(parseSettlement({...s,assessment_revision:99},d,student,null)).toBeNull();
      expect(parseSettlement({...s,outstanding_centavos:99999},d,student,null)).toBeNull();
    }
    const d=attendance(),s=settlement(d,5000);
    expect(parseSettlement({...s,history:[]},d,student,null)).toBeNull();
    expect(parseSettlement({...s,history:[]},d,student,"1")).not.toBeNull();
    expect(settlementCursor("9223372036854775807")).toBe("9223372036854775807");expect(settlementCursor("9223372036854775808")).toBeUndefined();
    expect(centavos(1)).toBe("₱0.01");expect(centavos(64000000)).toBe("₱640,000.00");
  });
  it("preserves raw reason and exact replay receipt; rejects malformed or substituted fields",()=>{
    expect(parseIntent(intent)).toEqual(intent);
    expect(parseReceipt({...submission,replayed:false},intent)).toEqual({replayed:false,disputeId:submission.dispute_id});
    expect(parseReceipt({...submission,replayed:true},intent)?.replayed).toBe(true);
    expect(parseReceipt({...submission,reason:intent.reason.trim(),replayed:true},intent)).toBeNull();
    expect(parseReceipt({...submission,event_id:foreign,replayed:true},intent)).toBeNull();
    expect(validReason(" \t\n")).toBe(false);expect(validReason("😀".repeat(1000))).toBe(true);expect(validReason("😀".repeat(1001))).toBe(false);
  });
});
