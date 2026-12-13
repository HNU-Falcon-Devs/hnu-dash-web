"use server";
import { isIdentityTransportSafe } from "@/lib/supabase/env";
import { parseSaved,digest,reasonOk,rpcIntent,receipt } from "./intent";
import { reviewAccess,sameActor,permit } from "./server";
export type Outcome={status:"confirmed";replayed:boolean}|{status:"rejected"|"unknown";message:string};
const unknown:Outcome={status:"unknown",message:"Outcome unconfirmed. Retain the original intent; do not create a replacement."};
const reject=(message:string):Outcome=>({status:"rejected",message});
export async function sendReview(raw:unknown,reason:unknown,retry:boolean):Promise<Outcome>{
  try{
    const saved=parseSaved(raw);
    if(!saved||typeof retry!=="boolean"||!reasonOk(saved.intent,reason)||await digest(saved.intent,reason)!==saved.digest)return reject("Original payload does not match.");
    const i=saved.intent,c=await reviewAccess();
    if(!c||!isIdentityTransportSafe()||!await permit(c,i,retry)||!await sameActor(c,i.kind==="decision"))return reject("Current identity, authority or original scope could not be verified. No request sent.");
    const rpc=rpcIntent(i,reason),result=await c.session.client.rpc(rpc.name,rpc.args);
    if(!await sameActor(c,i.kind==="decision"))return unknown;
    if(result.error){
      const code=result.error.code;
      if(code==="23505")return {status:"unknown",message:"Request conflict. Retain the original intent and seek authorized reconciliation."};
      if(["22023","42501","55000","55P03"].includes(code))return reject("Backend rejected this attempt (invalid, denied, stale or busy). Review current state; an earlier ambiguous attempt remains unresolved.");
      return unknown;
    }
    const confirmed=receipt(result.data,i,reason);
    return confirmed?{status:"confirmed",replayed:confirmed.replayed}:unknown;
  }catch{return unknown;}
}
