import { formatManila } from "@/app/organizations/[id]/events/validation";
import { centavos } from "@/features/student-attendance/contract";
import type { Correction } from "./contract";
const date=(v:string)=>formatManila(v)+" (Asia/Manila)";
export function Corrections({history}:{history:Correction[]|null}){
  return <section className="space-y-2"><h4 className="font-semibold">Immutable clearance correction history</h4>
    {history===null?<p role="alert">Correction history unavailable; no absence of records is assumed.</p>:history.length===0?<p>No corrections recorded.</p>:
      <ol className="space-y-2">{history.map(x=><li className="rounded border border-dash-control p-3 break-words" key={x.request_id}>
        <p>{x.prior_disposition} → {x.new_disposition} · {date(x.corrected_at)}</p>
        <p>Assessment {centavos(x.before_assessed_centavos)} → {centavos(x.after_assessed_centavos)} · Slot rate {centavos(x.rate_centavos)}</p>
        <p>Effective revision {x.before_revision} → {x.after_revision}</p>
        <p className="break-all">Checkpoint {x.checkpoint_id} · Actor {x.actor_id} · Request {x.request_id}</p>
        <p>Reason: {x.reason}</p>
      </li>)}</ol>}
  </section>;
}
