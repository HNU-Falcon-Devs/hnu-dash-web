"use client";
import { useState,useRef,useLayoutEffect,useEffect,useMemo } from "react";
import { Button } from "@/components/ui/button";
import { formatManila } from "@/app/organizations/[id]/events/validation";
import { selectHead,reportEvents,generateReport,checkReportScope } from "./actions";
import { scope,parseReport,type Binding,type Report,type Scope } from "./contract";
import { sections,rowText,reportCsv } from "./presentation";

type Actor={actor:string;linked:string};
type Org={id:string;name:string};
const field="block w-full rounded border border-dash-control bg-dash-surface p-2 dash-focus";
const date=(s:string)=>formatManila(s)+" (Asia/Manila)";
export function ReportView({report}:{report:Report}){
  const data=useMemo(()=>sections(report),[report]);
  return <article className="audit-print-ready space-y-4" aria-label="Validated audit snapshot">
    <header className="space-y-2">
      <h2 className="text-xl font-bold">Organization audit report — {report.organization_name}</h2>
      <p>Report {report.report_id} · Observed {date(report.as_of)}</p>
      <p>{report.events.some(e=>e.provisional)?"Contains UNLOCKED provisional assessments. Not collection or clearance admission.":"No unlocked event in this snapshot."}</p>
      <p>Snapshot, not historical time travel. External recorded amounts and references are not verified payments or official receipts; reversal is not refund. Outstanding and excess are independent, never netted.</p>
    </header>
    <div className="grid gap-2 sm:grid-cols-2">
      {Object.entries(report.totals).map(([k,v])=><p key={k}><strong>{k.replaceAll("_"," ")}:</strong> {v} (integer centavos)</p>)}
    </div>
    {data.map(section=><section className="audit-section space-y-1" key={section.name}>
      <h3 className="text-lg font-semibold">{section.name} ({section.rows.length})</h3>
      {section.rows.length===0?<p>No rows in this authorized snapshot.</p>:<ol className="divide-y divide-dash-border">
        {section.rows.map((row,i)=><li className="audit-row py-2 text-sm whitespace-pre-wrap break-words" key={i}>{rowText(row)}</li>)}
      </ol>}
    </section>)}
  </article>;
}
export function AuditDesk({actor,linked,organizations}:{actor:string;linked:string;organizations:Org[]}){
  const [org,setOrg]=useState(""),[b,setBinding]=useState<Binding|null>(null),[mode,setMode]=useState<"event"|"range">("event");
  const [events,setEvents]=useState<Awaited<ReturnType<typeof reportEvents>>>(null),[offset,setOffset]=useState(0),[event,setEvent]=useState(""),[from,setFrom]=useState(""),[until,setUntil]=useState("");
  const [report,setReport]=useState<Report|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const epoch=useRef(0),mounted=useRef(false),inFlight=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;epoch.current++;};},[]);
  const selected:Scope|null=scope(mode==="event"?{event_id:event||null,date_from:null,date_until:null}:{event_id:null,date_from:from||null,date_until:until||null});
  function invalidate(){epoch.current++;setReport(null);setConfirmed(false);setNotice("");}
  function current(id:number){return mounted.current&&id===epoch.current;}
  async function run<T>(work:()=>Promise<T>,apply:(v:T)=>void){
    if(inFlight.current||!mounted.current)return;
    const id=epoch.current;inFlight.current=true;setBusy(true);
    try{const v=await work();if(current(id))apply(v);}
    catch{if(current(id)){setReport(null);setNotice("Operation unavailable. If a generation was sent, its audit outcome may be unknown. Do not assume noncommit.");}}
    finally{inFlight.current=false;if(mounted.current)setBusy(false);}
  }
  function selectOrg(value:string){
    invalidate();setOrg(value);setBinding(null);setEvents(null);setEvent("");setOffset(0);setFrom("");setUntil("");
  }
  function verify(){
    invalidate();setBinding(null);setEvents(null);setEvent("");setOffset(0);
    if(org)void run(()=>selectHead({actor,linked},org),v=>{setBinding(v);if(!v)setNotice("Verified linked owning Head authority unavailable.");});
  }
  function list(at:number){
    invalidate();setEvent("");setEvents(null);setOffset(at);
    if(b)void run(()=>reportEvents(b,at),v=>{setEvents(v);if(!v)setNotice("Event selection unavailable. Reselect current Head authority.");});
  }
  function generate(){
    if(!b||!selected||!confirmed||inFlight.current||mode==="event"&&!events?.items.some(x=>x.id===event))return;
    const reviewed=b,requested=selected;
    invalidate();
    void run(()=>generateReport(reviewed,requested),result=>{
      if(result.status==="available"){
        const parsed=parseReport(result.report,reviewed,requested);
        if(parsed){setReport(parsed);setNotice("Validated attributed snapshot generated.");return;}
        setNotice("Report response invalid. Generation may have been audited; no report displayed.");
      }else{
        if(result.status==="stale"||result.status==="denied"){setBinding(null);setEvents(null);setEvent("");}
        setNotice(result.message);
      }
    });
  }
  function output(kind:"csv"|"print"){
    if(!b||!report||inFlight.current)return;
    const snapshot=report,reviewed=b;
    void run(()=>checkReportScope(reviewed),ok=>{
      if(!ok){invalidate();setBinding(null);setEvents(null);setEvent("");setNotice("Head authority or identity changed. Snapshot discarded; export unavailable.");return;}
      if(kind==="print"){
        const article=document.querySelector<HTMLElement>(".audit-print-ready");
        if(!article)throw Error("Printable snapshot unavailable");
        article.setAttribute("data-print-approved","true");
        const clear=()=>article.removeAttribute("data-print-approved");
        window.addEventListener("afterprint",clear,{once:true});
        try{window.print();}catch(e){window.removeEventListener("afterprint",clear);clear();throw e;}
        return;
      }
      const url=URL.createObjectURL(new Blob([reportCsv(snapshot)],{type:"text/csv;charset=utf-8"}));
      const a=document.createElement("a");a.href=url;a.download="dash-audit-"+snapshot.report_id+".csv";
      const release=URL.revokeObjectURL.bind(URL);
      try{a.click();}finally{setTimeout(()=>release(url),1000);}
    });
  }
  // A restored document must not resurrect the previous report. On return to
  // a visible tab, recheck authority only; never regenerate an audited report.
  useEffect(()=>{
    function restored(e:PageTransitionEvent){if(e.persisted){epoch.current++;setReport(null);setBinding(null);setEvents(null);setEvent("");setConfirmed(false);setNotice("Restored page; reselect verified scope.");}}
    window.addEventListener("pageshow",restored);
    return()=>window.removeEventListener("pageshow",restored);
  },[]);
  useEffect(()=>{
    if(!b||!report)return;
    const check=()=>{
      if(document.visibilityState!=="visible")return;
      const id=epoch.current;
      void checkReportScope(b).then(ok=>{
        if(!ok&&mounted.current&&id===epoch.current){epoch.current++;setReport(null);setBinding(null);setEvents(null);setEvent("");setConfirmed(false);setNotice("Head authority or identity changed. Snapshot discarded.");}
      }).catch(()=>{if(mounted.current&&id===epoch.current){epoch.current++;setReport(null);setBinding(null);setEvents(null);setEvent("");setConfirmed(false);setNotice("Report authority unavailable. Snapshot discarded.");}});
    };
    document.addEventListener("visibilitychange",check);
    return()=>document.removeEventListener("visibilitychange",check);
  },[b,report]);
  return <div className="audit-report-page space-y-5">
    <h2 className="text-2xl font-bold">Organization audit reporting</h2>
    <p>Current linked owning Heads only. Each confirmed generation creates an attributed snapshot. No automatic retry or historical replay. No payment processing or COA account.</p>
    <fieldset disabled={busy} className="space-y-3 rounded-lg border border-dash-control p-4 min-w-0" aria-busy={busy}>
      <label className="block">Owning organization<select className={field} value={org} onChange={e=>selectOrg(e.target.value)}><option value="">Choose organization</option>{organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <Button type="button" variant="outline" disabled={!org} onClick={verify}>Verify current Head authority</Button>
      {b&&<>
        <p>Verified Head revision: {b.head}</p>
        <label className="block">Report scope<select className={field} value={mode} onChange={e=>{invalidate();setMode(e.target.value as "event"|"range");setEvent("");setEvents(null);setOffset(0);setFrom("");setUntil("");}}><option value="event">Single published event</option><option value="range">Event start date range</option></select></label>
        {mode==="event"?<>
          <Button type="button" variant="outline" onClick={()=>list(0)}>Load published event choices</Button>
          {events&&<>
            {events.items.length===0?<p>No finalized event choices on this page.</p>:<label className="block">Select event<select className={field} value={event} onChange={e=>{invalidate();setEvent(e.target.value);}}><option value="">Choose event</option>{events.items.map(x=><option key={x.id} value={x.id}>{x.title} · {date(x.starts)}</option>)}</select></label>}
            <nav aria-label="Event selection pages" className="flex gap-2 flex-wrap">{offset>0&&<Button type="button" variant="outline" onClick={()=>list(offset-100)}>Previous events</Button>}{events.more&&<Button type="button" variant="outline" onClick={()=>list(offset+100)}>More events</Button>}</nav>
          </>}
        </>:<>
          <label className="block">From date (inclusive)<input className={field} type="date" min="1900-01-01" max="9999-12-31" value={from} onChange={e=>{invalidate();setFrom(e.target.value);}}/></label>
          <label className="block">Until date (exclusive)<input className={field} type="date" min="1900-01-01" max="9999-12-31" value={until} onChange={e=>{invalidate();setUntil(e.target.value);}}/></label>
          <p>1–366 days, event start times at Manila midnight. The upper date is not included.</p>
        </>}
        <p>Maximum 20 events, 2,000 participant rows, 40,000 checkpoint rows, 20,000 history rows and 32 MiB server JSON. Oversized scopes are denied, not truncated.</p>
        <label className="flex gap-2 items-start"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm this scope and a new audited generation. A lost response may still have generated an audit record.</label>
        <Button type="button" disabled={!selected||!confirmed} onClick={generate}>Generate audit report</Button>
      </>}
    </fieldset>
    {busy&&<p role="status">Checking selected scope or report…</p>}
    {notice&&<p role="status">{notice}</p>}
    {report&&<>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy} onClick={()=>output("csv")}>Download validated CSV</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>output("print")}>Print validated snapshot</Button></div>
        <p>Import identifier and revision columns as text in spreadsheets to preserve leading zeros and precision. Formula-like text is escaped. Saved or printed copies cannot be recalled; recipient and retention authorization remains institutional. Use the verified print action for an authority recheck.</p>
      </div>
      <ReportView report={report}/>
    </>}
  </div>;
}
