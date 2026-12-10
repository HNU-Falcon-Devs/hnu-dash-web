import { isRevision } from "@/app/organizations/[id]/membership-contract";
import { obj, uuid } from "./contract";

export type PublicationGrace={event_id:string;grace_days:number;revision:string};
export type GraceRead={status:"available";config:PublicationGrace}|{status:"unavailable"|"error"};

export function parsePublicationGrace(value:unknown,event:string):PublicationGrace|null {
  const row=obj(value);
  if(!uuid(event)||!row||Object.keys(row).length!==3||row.event_id!==event||
    typeof row.grace_days!=="number"||!Number.isInteger(row.grace_days)||row.grace_days<7||row.grace_days>30||
    !isRevision(row.revision))return null;
  return {event_id:event,grace_days:row.grace_days,revision:row.revision};
}
export function publicationGraceInput(form:FormData) {
  const days=form.get("grace_days"),revision=form.get("grace_revision");
  return typeof days==="string"&&/^(?:[7-9]|[12][0-9]|30)$/.test(days)&&isRevision(revision)
    ?{days:Number(days),revision}:null;
}
