import {describe,it,expect} from "vitest";
import {parseStaffCandidates,parsePublicationEligibility,staffOffsetOk,staffLabel,STAFF_PAGE_SIZE} from "./pilot-scoped-reads";
const id=(n:number)=>"33333333-3333-4333-8333-"+String(n).padStart(12,"0");
const row=(n:number,full_name:string|null=null)=>({user_id:id(n),full_name});
describe("pilot scoped read contracts",()=>{
  it("accepts exact ordered names, null labels and short/full pages",()=>{
    const items=[row(1,"Synthetic Name"),row(2)];
    expect(parseStaffCandidates(items)).toEqual(items);
    expect(staffLabel(items[1])).toBe("Name unavailable · "+id(2));
    expect(parseStaffCandidates([])).toEqual([]);
    expect(parseStaffCandidates(Array.from({length:100},(_,i)=>row(i+1)))?.length).toBe(STAFF_PAGE_SIZE);
    expect(staffOffsetOk(0)).toBe(true);expect(staffOffsetOk(100)).toBe(true);expect(staffOffsetOk(-100)).toBe(false);
  });
  it("rejects malformed, duplicate, unordered, overlong and extra-field results",()=>{
    for(const value of [null,{},[row(2),row(1)],[row(1),row(1)],[{user_id:"bad",full_name:null}],
      [{user_id:id(1)}],[{...row(1),email:"not allowed"}],[row(1,"")],[row(1,"   ")],[row(1,"x".repeat(161))],
      Array.from({length:101},(_,i)=>row(i+1))])expect(parseStaffCandidates(value)).toBeNull();
  });
  it("accepts exactly the three publication states, never guesses",()=>{
    for(const status of ["enabled","disabled","unavailable"])expect(parsePublicationEligibility({status})).toBe(status);
    for(const value of [null,[],{}, {status:true},{status:"unknown"},{status:"disabled",extra:true}])expect(parsePublicationEligibility(value)).toBeNull();
  });
});
