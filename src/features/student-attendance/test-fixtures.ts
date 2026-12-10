import type { Detail,Intent,Lock,Settlement,SettlementReceipt,Dispute } from "./contract";
export const actor="00000000-0000-4000-8000-000000000001",event="00000000-0000-4000-8000-000000000002",org="00000000-0000-4000-8000-000000000003",checkpoint="00000000-0000-4000-8000-000000000004",request="00000000-0000-4000-8000-000000000005",disputeId="00000000-0000-4000-8000-000000000006",foreign="00000000-0000-4000-8000-000000000007",season="00000000-0000-4000-8000-000000000008";
export const student="QA-001",email="synthetic@hnu.edu.ph";
export const published="2026-12-01T08:00:00.123456+00:00",deadline="2026-12-08T08:00:00.123456+00:00";
export const identity={user_id:actor,verified_email:email,student:{student_id:student,full_name:"Synthetic Student",program_code:"BSIT",year_level:1},organization_roles:[],platform_admin:false};
export const intent:Intent={actor,student,event,checkpoint,request,reason:"  Synthetic reason\n",reviewedRevision:0};
export const submission={dispute_id:disputeId,event_id:event,checkpoint_id:checkpoint,request_id:request,reason:intent.reason,submitted_at:"2026-12-02T08:00:00+00:00",revision:1,status:"SUBMITTED"};
export const submitted:Dispute={...submission,decisions:[]};
export const unlocked:Lock={event_id:event,dispute_deadline:deadline,locked_at:null,status:"UNLOCKED"};
export const locked:Lock={...unlocked,locked_at:"2026-12-09T08:00:00+00:00",status:"LOCKED"};
export function attendance(rate=5000):Detail{return {original:{event_id:event,title:"Synthetic event",organization_id:org,organization_name:"Synthetic org",published_at:published,finalized_at:published,dispute_deadline:deadline,status:"ABSENT",category:"regular",required_checkpoint_count:1,accepted_checkpoint_count:0,assessed_centavos:rate},
  effective:{status:"ABSENT",required_checkpoint_count:1,satisfied_checkpoint_count:0,excused_checkpoint_count:0,reviewer_credited_checkpoint_count:0,assessed_centavos:rate,revision:0},
  checkpoints:[{checkpoint_id:checkpoint,checkpoint_label:"Entry",checkpoint_direction:"IN",checkpoint_sort_order:1,required:true,rate_centavos:rate,accepted_evidence:false,missed_centavos:rate,revision:0,disposition:"missed",effective_required:true,effective_satisfied:false,effective_missed_centavos:rate,dispute:null}]};}
export function withSubmission(rate=5000):Detail{const d=attendance(rate);d.effective.revision=1;d.checkpoints[0].revision=1;d.checkpoints[0].dispute=submitted;return d;}
export function excused():Detail{const d=withSubmission();d.effective={...d.effective,status:"NOT_REQUIRED",required_checkpoint_count:0,excused_checkpoint_count:1,assessed_centavos:0,revision:2};
  d.checkpoints[0]={...d.checkpoints[0],revision:2,disposition:"excused",effective_required:false,effective_missed_centavos:0,dispute:{...submitted,revision:2,status:"APPROVED_EXCUSE",decisions:[{dispute_id:disputeId,request_id:foreign,revision:2,status:"APPROVED_EXCUSE",reason:"Synthetic review",physical_evidence_examined:false,decided_at:"2026-12-03T08:00:00+00:00",reviewer_id:foreign,authority:"head",escalation:false}]}};
  return d;}
export function settlement(d:Detail,recorded=0):Settlement{
  const amount=d.effective.assessed_centavos;
  const receipt:SettlementReceipt={event_id:event,student_id:student,organization_id:org,revision:"1",action:"record",reversed_revision:null,amount_centavos:recorded,assessment_revision:0,external_reference:"Synthetic reference",reason:null,season_id:season,season_revision:"1",schedule_revision:"1",actor_id:foreign,authority_token:"head:1",request_id:request,recorded_at:"2026-12-09T08:00:00+00:00"};
  return {event_id:event,student_id:student,organization_id:org,assessment_revision:d.effective.revision,settlement_revision:recorded?"1":"0",assessed_centavos:amount,recorded_centavos:recorded,outstanding_centavos:Math.max(amount-recorded,0),excess_centavos:Math.max(recorded-amount,0),status:recorded>amount?"EXCESS_REQUIRES_RECONCILIATION":recorded&&recorded===amount?"PAID":amount===0?"NO_PAYMENT_REQUIRED":"OUTSTANDING",active_receipt:recorded?receipt:null,authority_token:null,clearance_active:false,season_id:null,season_revision:null,schedule_revision:null,history:recorded?[receipt]:[]};
}
