// The two scoped Backend read contracts are deliberately not a directory.
import { obj, uuid } from "@/features/offline-v2/contract";

export const STAFF_PAGE_SIZE=100;
export const staffOffsetOk=(offset:unknown):offset is number=>typeof offset==="number"&&Number.isSafeInteger(offset)&&offset>=0&&offset<=2147483647&&offset%STAFF_PAGE_SIZE===0;
export type StaffCandidate={user_id:string;full_name:string|null};
export function parseStaffCandidates(value:unknown):StaffCandidate[]|null {
  if(!Array.isArray(value)||value.length>STAFF_PAGE_SIZE)return null;
  const items:StaffCandidate[]=[];
  let previous="";
  for(const raw of value){
    const x=obj(raw);
    if(!x||Object.keys(x).length!==2||!uuid(x.user_id)||!Object.hasOwn(x,"full_name"))return null;
    const id=x.user_id.toLowerCase(),name=x.full_name;
    // Backend emits canonical UUID order and trims ASCII boundary whitespace.
    // Institutional student names are bounded to 160 PostgreSQL characters.
    if(id<=previous||!(name===null||typeof name==="string"&&name.length>0&&
      name===name.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,"")&&Array.from(name).length<=160))return null;
    items.push({user_id:x.user_id,full_name:name});previous=id;
  }
  return items;
}
export function staffLabel(candidate:StaffCandidate){
  return (candidate.full_name??"Name unavailable")+" · "+candidate.user_id;
}
export type PublicationEligibility="enabled"|"disabled"|"unavailable";
export function parsePublicationEligibility(value:unknown):PublicationEligibility|null {
  const x=obj(value);
  return x&&Object.keys(x).length===1&&(x.status==="enabled"||x.status==="disabled"||x.status==="unavailable")?x.status:null;
}
