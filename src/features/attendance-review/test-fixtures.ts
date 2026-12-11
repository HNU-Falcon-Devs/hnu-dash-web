import {actor,event,org,checkpoint,request,disputeId,foreign,published,deadline,withSubmission,identity} from "@/features/student-attendance/test-fixtures";
import type {DecisionIntent,GrantIntent,LockIntent} from "./intent";
export {actor,event,org,checkpoint,request,disputeId,foreign,published,deadline};
export const reviewer="QA-REVIEWER",reason="  Synthetic reviewer reason \n";
export const account={...identity,student:{...identity.student,student_id:reviewer},organization_roles:[{organization_id:org,role:"staff"}]};
export const reviewEventFixture={event_id:event,organization_id:org,organization_name:"Synthetic org",title:"Synthetic event",published_at:published,grace_days:7,dispute_deadline:deadline,capture_state:"FINALIZED",administrative_state:"UNLOCKED",authority_token:"delegate:9007199254740993:2"};
export function reviewItemFixture(){
  const d=withSubmission(),p=d.checkpoints[0];
  return {...p.dispute!,student_id:"QA-001",checkpoint:{checkpoint_id:p.checkpoint_id,checkpoint_label:p.checkpoint_label,
    checkpoint_direction:p.checkpoint_direction,checkpoint_sort_order:p.checkpoint_sort_order,required:p.required,rate_centavos:p.rate_centavos,
    accepted_evidence:p.accepted_evidence,missed_centavos:p.missed_centavos,revision:p.revision,disposition:p.disposition},attendance:{original:d.original,effective:d.effective}};
}
export function rejectedFixture(){
  const item=reviewItemFixture();
  return {...item,revision:2,status:"REJECTED",decisions:[{dispute_id:disputeId,request_id:foreign,revision:2,status:"REJECTED",reason:"Synthetic ordinary rejection",physical_evidence_examined:false,decided_at:published,reviewer_id:foreign,authority:"head",escalation:false}],
    checkpoint:{...item.checkpoint,revision:2},attendance:{...item.attendance,effective:{...item.attendance.effective,revision:2}}};
}
export const grantFixture={organization_id:org,user_id:foreign,head_revision:"9007199254740993",membership_revision:"4",revision:"3",active:false,recorded_active:true,recorded_membership_revision:"2"};
export const decision:DecisionIntent={version:1,kind:"decision",actor,org,event,dispute:disputeId,student:reviewer,request,token:reviewEventFixture.authority_token,revision:1,outcome:"APPROVED_EXCUSE",evidence:false,escalation:false};
export const adminDecision:DecisionIntent={...decision,token:"admin",revision:2,escalation:true};
export const lockIntent:LockIntent={version:1,kind:"lock",actor,org,event,request,token:"admin"};
export const grantIntent:GrantIntent={version:1,kind:"grant",actor,org,user:foreign,request,head:grantFixture.head_revision,member:grantFixture.membership_revision,revision:grantFixture.revision,active:false};
export const fence={organization_id:org,event_id:event,dispute_id:disputeId,revision:2,eligible:true,escalation_authority_token:"admin" as const};
export const lock={event_id:event,dispute_deadline:deadline,locked_at:null,status:"UNLOCKED"};
export const decisionReceipt=(i:DecisionIntent,replayed=false)=>({dispute_id:i.dispute,request_id:i.request,revision:i.revision+1,status:i.outcome,reason,physical_evidence_examined:i.evidence,decided_at:published,reviewer_id:i.actor,authority:i.token.split(":")[0],escalation:i.escalation,replayed});
