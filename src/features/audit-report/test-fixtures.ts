import type {Binding,Scope,Report} from "./contract";
export const actor="00000000-0000-4000-8000-000000000001",org="00000000-0000-4000-8000-000000000002",event="00000000-0000-4000-8000-000000000003",checkpoint="00000000-0000-4000-8000-000000000004",otherCheckpoint="00000000-0000-4000-8000-000000000005",reportId="00000000-0000-4000-8000-000000000006",other="00000000-0000-4000-8000-000000000007",season="00000000-0000-4000-8000-000000000008",dispute="00000000-0000-4000-8000-000000000009";
export const linked="000123",target="QA-002",head="9007199254740993",token="head:"+head;
export const b:Binding={actor,linked,org,head};
export const eventScope:Scope={event_id:event,date_from:null,date_until:null};
export const rangeScope:Scope={event_id:null,date_from:"2026-12-01",date_until:"2026-12-02"};
export const starts="2026-11-30T16:00:00+00:00",ends="2026-12-01T08:00:00+00:00",published="2026-12-01T08:00:00.123456+00:00",deadline="2026-12-08T08:00:00.123456+00:00",locked="2026-12-09T08:00:00+00:00",asof="2026-12-13T08:00:00+00:00";
export const title='  =HYPERLINK("x","y")\n<svg onload=alert(1)>',reference='\t@SUM(1,2)\n"quoted"';
export function sample(s:Scope=eventScope):Report{
  const base={event_id:event,category:"regular" as const,original_status:"ABSENT" as const,original_assessed_centavos:5000,original_accepted_checkpoint_count:0};
  const a={checkpoint_id:checkpoint,label:"+Original entry",direction:"IN" as const,sort_order:1,required:true,rate_centavos:5000,accepted_evidence:false,original_missed_centavos:5000};
  const z={checkpoint_id:otherCheckpoint,label:"Zero rate / optional",direction:"OUT" as const,sort_order:2,rate_centavos:0,accepted_evidence:false,original_missed_centavos:0,effective_missed_centavos:0};
  const hist={event_id:event,season_id:season,season_revision:"9007199254740993",schedule_revision:"2",actor_id:actor,authority_token:token,recorded_at:locked};
  return {
    report_id:reportId,organization_id:org,organization_name:"Synthetic organization",actor_id:actor,head_revision:head,as_of:asof,date_timezone:"Asia/Manila",scope:s,
    counts:{events:1,participants:2,checkpoint_rows:4,history_rows:6},
    totals:{original_assessed_centavos:"10000",effective_assessed_centavos:"5000",reduction_centavos:"5000",recorded_centavos:"5000",outstanding_centavos:"5000",excess_centavos:"5000"},
    events:[{event_id:event,title,starts_at:starts,ends_at:ends,local_start_date:"2026-12-01",published_at:published,finalized_at:published,dispute_deadline:deadline,administrative_status:"LOCKED",provisional:false,locked_at:locked,lock_actor_id:actor,lock_authority_token:token,participant_count:2,checkpoint_count:2}],
    participants:[
      {...base,student_id:linked,original_required_checkpoint_count:1,effective:{status:"NOT_REQUIRED",required_checkpoint_count:0,satisfied_checkpoint_count:0,excused_checkpoint_count:1,reviewer_credited_checkpoint_count:0,assessed_centavos:0,revision:1},reduction_centavos:5000,settlement_revision:"1",active_record_revision:"1",recorded_centavos:5000,outstanding_centavos:0,excess_centavos:5000,settlement_status:"EXCESS_REQUIRES_RECONCILIATION",checkpoints:[{...a,disposition:"excused",revision:1,effective_missed_centavos:0},{...z,required:false,disposition:"optional",revision:0}]},
      {...base,student_id:target,original_required_checkpoint_count:2,effective:{status:"INCOMPLETE",required_checkpoint_count:2,satisfied_checkpoint_count:1,excused_checkpoint_count:0,reviewer_credited_checkpoint_count:1,assessed_centavos:5000,revision:2},reduction_centavos:0,settlement_revision:"2",active_record_revision:null,recorded_centavos:0,outstanding_centavos:5000,excess_centavos:0,settlement_status:"OUTSTANDING",checkpoints:[{...a,disposition:"missed",revision:0,effective_missed_centavos:5000},{...z,required:true,disposition:"reviewer-credited",revision:2}]},
    ],
    disputes:[{event_id:event,student_id:target,checkpoint_id:otherCheckpoint,dispute_id:dispute,submitted_at:"2026-12-02T08:00:00+00:00",actor_id:other,revision:2,status:"APPROVED_ATTENDANCE_CORRECTION"}],
    decisions:[{event_id:event,student_id:target,checkpoint_id:otherCheckpoint,dispute_id:dispute,revision:2,actor_id:actor,authority_token:token,outcome:"APPROVED_ATTENDANCE_CORRECTION",decided_at:"2026-12-03T08:00:00+00:00"}],
    corrections:[{event_id:event,student_id:linked,checkpoint_id:checkpoint,actor_id:other,head_revision:head,season_id:season,season_revision:"9007199254740993",schedule_revision:"2",prior_disposition:"missed",new_disposition:"excused",rate_centavos:5000,before_assessed_centavos:5000,after_assessed_centavos:0,before_revision:0,after_revision:1,corrected_at:locked}],
    settlements:[
      {...hist,actor_id:other,authority_token:"head:1",student_id:linked,revision:"1",action:"record",reversed_revision:null,amount_centavos:5000,assessment_revision:0,external_reference:reference},
      {...hist,student_id:target,revision:"1",action:"record",reversed_revision:null,amount_centavos:5000,assessment_revision:2,external_reference:null},
      {...hist,student_id:target,revision:"2",action:"reverse",reversed_revision:"1",amount_centavos:5000,assessment_revision:2,external_reference:null},
    ]
  };
}
export function empty():Report{
  return {...sample(rangeScope),counts:{events:0,participants:0,checkpoint_rows:0,history_rows:0},totals:{original_assessed_centavos:"0",effective_assessed_centavos:"0",reduction_centavos:"0",recorded_centavos:"0",outstanding_centavos:"0",excess_centavos:"0"},events:[],participants:[],disputes:[],decisions:[],corrections:[],settlements:[]};
}
export function provisional():Report{
  const r=sample();
  r.events[0]={...r.events[0],administrative_status:"UNLOCKED",provisional:true,locked_at:null,lock_actor_id:null,lock_authority_token:null};
  const p=r.participants[0];p.checkpoints[0]={...p.checkpoints[0],disposition:"missed",revision:0,effective_missed_centavos:5000};
  p.effective={status:"ABSENT",required_checkpoint_count:1,satisfied_checkpoint_count:0,excused_checkpoint_count:0,reviewer_credited_checkpoint_count:0,assessed_centavos:5000,revision:0};
  p.reduction_centavos=0;
  for(const p of r.participants){p.settlement_revision="0";p.active_record_revision=null;p.recorded_centavos=0;p.outstanding_centavos=5000;p.excess_centavos=0;p.settlement_status="OUTSTANDING";}
  r.corrections=[];r.settlements=[];r.counts.history_rows=2;
  r.totals={original_assessed_centavos:"10000",effective_assessed_centavos:"10000",reduction_centavos:"0",recorded_centavos:"0",outstanding_centavos:"10000",excess_centavos:"0"};
  return r;
}
