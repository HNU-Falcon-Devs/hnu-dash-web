import { actor,event,org,checkpoint,request,season,student,identity,foreign,attendance,settlement } from "@/features/student-attendance/test-fixtures";
import type { Meta,Values } from "./intent";
export {actor,event,org,checkpoint,request,season,student,identity,foreign};
export const target="QA-002",linked=student,token="delegate:9007199254740993:2",headToken="head:9007199254740993";
export const binding={actor,linked},reason="  Synthetic reason\n",reference="  External synthetic ref  ";
export const start="2026-12-01T08:00:00.123456+00:00",end="2027-12-01T08:00:00.123456+00:00",recorded="2026-12-13T08:00:00+00:00";
export const seasonRow={season_id:season,revision:"9007199254740993",starts_at:start,ends_at:end,action:"open",closed:false,actor_id:actor,request_id:request,reason,recorded_at:recorded};
export const scheduleRow={season_id:season,organization_id:org,revision:"2",season_revision:seasonRow.revision,starts_at:start,ends_at:end,head_revision:"9007199254740993",actor_id:actor,request_id:request,reason,recorded_at:recorded};
export const scheduleData={organization_id:org,head_revision:scheduleRow.head_revision,season:seasonRow,schedule:scheduleRow,schedule_revision:"2"};
export const fences={org,event,season,seasonRev:seasonRow.revision,scheduleRev:"2",effective:0};
export const recordMeta:Meta={version:1,actor,request,kind:"record",f:{...fences,token,rev:"0"}};
export const recordValues:Values={student:target,amount:5000,reference};
export const correctMeta:Meta={version:1,actor,request,kind:"excused",f:{...fences,head:scheduleRow.head_revision,checkpoint}};
export const correctValues:Values={student:target,rate:0,before:0,reason};
export const recordReceipt={event_id:event,student_id:target,organization_id:org,revision:"1",action:"record",reversed_revision:null,amount_centavos:5000,assessment_revision:0,external_reference:reference,reason:null,season_id:season,season_revision:seasonRow.revision,schedule_revision:"2",actor_id:actor,authority_token:token,request_id:request,recorded_at:recorded};
export const correctionReceipt={event_id:event,student_id:target,checkpoint_id:checkpoint,organization_id:org,season_id:season,season_revision:seasonRow.revision,schedule_revision:"2",head_revision:scheduleRow.head_revision,actor_id:actor,request_id:request,reason,prior_disposition:"missed",new_disposition:"excused",rate_centavos:0,before_assessed_centavos:0,after_assessed_centavos:0,before_revision:0,after_revision:1,corrected_at:recorded};
export function effectiveFixture(rate=0){
  return {organization_id:org,event_id:event,student_id:target,effective:attendance(rate).effective,checkpoints:[{checkpoint_id:checkpoint,checkpoint_label:"Entry",required:true,accepted_evidence:false,disposition:"missed",rate_centavos:rate,revision:0}]};
}
export function settlementFixture(active=false){
  return {...settlement(attendance(),active?5000:0),student_id:target,authority_token:token,clearance_active:true,season_id:season,season_revision:seasonRow.revision,schedule_revision:"2",active_receipt:active?recordReceipt:null,history:active?[recordReceipt]:[]};
}
export const eventRows={organization_id:org,authority_token:token,items:[{organization_id:org,event_id:event,title:"Synthetic locked event",starts_at:start}]};
export const participantRows={organization_id:org,event_id:event,authority_token:token,items:[{student_id:target}]};
