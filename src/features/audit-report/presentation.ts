import type { Report } from "./contract";
type Cell=string|number|boolean|null;
type Row=Record<string,Cell>;
export type Section={name:string;rows:Row[]};
// Single rectangular CSV and printable sections use exactly the same data.
export function sections(r:Report):Section[]{
  const {scope,counts,totals,events,participants,disputes,decisions,corrections,settlements,...identity}=r;
  return [
    {name:"Snapshot",rows:[{...identity,...scope,...Object.fromEntries(Object.entries(counts).map(([k,v])=>["count_"+k,v])),...totals,
      snapshot_note:"Observed server snapshot, not historical time travel",provisional_note:"Unlocked assessments are provisional; not collection or clearance admission",settlement_note:"External records and references as recorded, not verified money or receipts; reversal is not refund"}]},
    {name:"Events",rows:events},
    {name:"Participants",rows:participants.map(({effective,checkpoints:unused,...p})=>{void unused;return {...p,...Object.fromEntries(Object.entries(effective).map(([k,v])=>["effective_"+k,v]))};})},
    {name:"Checkpoints",rows:participants.flatMap(p=>p.checkpoints.map(x=>({event_id:p.event_id,student_id:p.student_id,...x})))},
    {name:"Disputes",rows:disputes},{name:"Decisions",rows:decisions},{name:"Clearance corrections",rows:corrections},{name:"Settlement history",rows:settlements},
  ];
}
// All fields are quoted; apostrophe neutralization applies to text only.
// Includes whitespace/control/format characters before formula prefixes.
export function csvCell(v:Cell|undefined):string{
  let s=v==null?"":String(v);
  if(typeof v==="string"&&(/^[\s\p{Cc}\p{Cf}]*[=+\-@]/u.test(s)||/^[\t\r\n\p{Cc}]/u.test(s)))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
export function reportCsv(r:Report):string{
  const data=sections(r),keys=new Set<string>();
  for(const section of data)for(const row of section.rows)for(const k of Object.keys(row))if(k!=="report_id")keys.add(k);
  const columns=[...keys];
  const lines=[["section","report_id",...columns].map(csvCell).join(",")];
  for(const section of data){
    if(section.rows.length===0)lines.push([section.name+" (empty)",r.report_id,...columns.map(()=>null)].map(csvCell).join(","));
    else for(const row of section.rows)lines.push([section.name,r.report_id,...columns.map(k=>row[k])].map(csvCell).join(","));
  }
  return lines.join("\r\n")+"\r\n";
}
export function rowText(row:Row):string{
  return Object.entries(row).map(([key,v])=>key.replaceAll("_"," ")+": "+(v===null?"—":String(v))).join(" · ");
}
