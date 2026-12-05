import { count, obj, uuid, type Row } from "./contract";

// Explicit version-aware operation inventory. No arbitrary RPC name or extra named args.
const reads={
  get_event_offline_summary_v2:[],
  get_event_offline_preparations_v2:["p_limit","p_offset"],
  get_event_offline_claims_v2:["p_limit","p_offset","p_exceptions_only"],
  get_event_checkpoint_coverage_v2:["p_limit","p_offset"],
  get_event_finalized_results_v2:["p_limit","p_offset"],
  get_event_checkpoint_coverage_obligations_v2:["p_limit","p_offset"],
  get_event_finalized_results_obligations_v2:["p_limit","p_offset"],
} as const;
const writes={
  close_event_v2:["p_request_id","p_windows","p_overlap_acknowledged","p_reason"],
  extend_event_sync_deadline_v2:["p_request_id","p_new_deadline","p_reason"],
  seal_offline_uploads_v2:["p_confirm","p_acknowledge_unused","p_reason"],
  account_offline_preparation_loss_v2:["p_preparation_id","p_disposition","p_reason"],
  review_offline_capture_v2:["p_capture_id","p_decision","p_reason","p_basis_category","p_basis_reference","p_validated_capture_at"],
  confirm_offline_reconciliation_v2:["p_acknowledge_unused","p_reason"],
  finalize_event_v2:[],
  finalize_event_obligations_v2:[],
} as const;
const operations={...reads,...writes};
export function isOrganizerWrite(name:string) { return Object.hasOwn(writes,name); }
export const finalizationName=(version?:2)=>version===2?"finalize_event_obligations_v2":"finalize_event_v2";
export function scopedOrganizerArgs(name:unknown,value:unknown,event:string,version?:2):Row|null {
  if(typeof name!=="string"||!Object.hasOwn(operations,name)||!uuid(event)) return null;
  if((["get_event_checkpoint_coverage_v2","get_event_finalized_results_v2","finalize_event_v2"].includes(name)&&version===2)||
    (["get_event_checkpoint_coverage_obligations_v2","get_event_finalized_results_obligations_v2","finalize_event_obligations_v2"].includes(name)&&version!==2))return null;
  const input=obj(value);
  const keys=operations[name as keyof typeof operations];
  if(!input||input.p_event_id!==event||Object.keys(input).length!==keys.length+1||
    !keys.every(k=>Object.hasOwn(input,k))) return null;
  if(version===2&&keys.some(k=>k==="p_limit")&&(!count(input.p_limit)||input.p_limit<1||input.p_limit>200||!count(input.p_offset)||input.p_offset>2147483647))return null;
  // Canonical scope comes from the live event resolution, not the supplied args.
  return {p_event_id:event,...Object.fromEntries(keys.map(k=>[k,input[k]]))};
}
