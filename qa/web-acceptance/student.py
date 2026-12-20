"""Bounded W-I2.2 synthetic browser/RPC/DB acceptance. No private evidence export."""
import json
import os
import pathlib
import re
import subprocess
import signal
from datetime import datetime, timedelta
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.error import HTTPError
from urllib.parse import urlsplit
from uuid import UUID, uuid4
# POST-only diagnostic for context 2. Ordinals are local, never browser IDs.
class PostCorrelation:
    def __init__(self):
        self.records=[]  # (Request reference, sanitized row), at most 32
        self.links=[]    # One ordinal per retained original network event (at most 16)
        self.s10=None
        self.s10_seen=False
        self.nav=0
        self.error=False
        self.overflow=False

    def find(self,req):
        return next((row for ref,row in self.records if ref is req),None)

    def bad(self,row=None):
        self.error=True
        if row is not None:
            row['ambiguous']=True

    def dispatch(self,req,stage,substage,action,resource,navigation):
        row=self.find(req)
        if row is not None:
            self.bad(row)
        elif len(self.records)==32:
            self.overflow=True
        else:
            self.records.append((req,{'ordinal':len(self.records)+1,'stage':stage,'substage':substage,
                'action':action,'resource':resource,'navigation':navigation,'dispatch_nav':self.nav,
                'status':0,'response_nav':0,'terminal':0,'terminal_nav':0,'ambiguous':False}))

    def navigated(self):
        if self.nav==65535:
            self.bad()
        else:
            self.nav+=1

    def response(self,req,status):
        row=self.find(req)
        if row is None or row['status'] or row['terminal'] or not 100<=status:
            self.bad(row)
        else:
            row.update(status=min(status,600),response_nav=self.nav)

    def terminal(self,req,kind):
        row=self.find(req)
        if row is None or row['terminal']:
            self.bad(row)
        else:
            row.update(terminal=kind,terminal_nav=self.nav)
            if kind==1 and not row['status']:
                self.bad(row)

    def mark_s10(self,req):
        row=self.find(req)
        if self.s10_seen or row is None or row['ambiguous'] or not row['action'] or row['stage']!=10:
            self.s10=None
            self.bad()
        else:
            self.s10=req
        self.s10_seen=True

    def link(self,event,req):
        # Association is by object identity, never URL or callback stage.
        row=self.find(req) if event['context']==2 and event['method']==1 else None
        if row is None and event['context']==2 and event['method']==1:
            self.bad()
        self.links.append(row['ordinal'] if row is not None else 0)

    def snapshot(self,events,s10_pass=False):
        # Derive relationships only after callbacks have settled. A missing or
        # duplicate observation is unknown, not evidence of a different POST.
        rows=[dict(row) for _,row in self.records]
        counted=self.find(self.s10) if self.s10 is not None else None
        s10=counted['ordinal'] if counted is not None and not counted['ambiguous'] else 0
        if (self.s10_seen or s10_pass) and not s10:
            self.bad()
        if len(self.links)!=len(events):
            self.bad()
        links=[]
        for i,event in enumerate(events):
            ordinal=self.links[i] if i<len(self.links) else 0
            if ordinal:
                row=rows[ordinal-1]
                if (row['ambiguous'] or (event['kind']==2 and row['status']!=event['detail'])
                    or (event['kind']!=2 and row['terminal']!=2)):
                    self.bad()
                    ordinal=0
            links.append({'request':ordinal,'s10_match':(1 if ordinal==s10 else 2) if ordinal and s10 else 0})
        return {'overflow':self.overflow,'error':self.error,'navigation_count':self.nav,
                's10':s10,'requests':rows,'links':links}


def correlation_self_test():
    a,b,c=object(),object(),object()
    failed={'context':2,'method':1,'kind':1,'detail':1}
    outside=dict(failed,context=1)
    h=PostCorrelation()
    h.dispatch(b,9,900,False,2,False)
    h.dispatch(a,10,1014,True,1,False)
    h.response(a,200)
    h.navigated()
    h.link(failed,a)  # Existing failure observer can run before terminal bookkeeping.
    h.terminal(a,2)
    h.link(failed,b)
    h.terminal(b,2)  # No response before failure; earlier dispatch.
    h.link(outside,c)
    h.mark_s10(a)  # Correlation does not depend on when the counted reference was recorded.
    s=h.snapshot([failed,failed,outside],True)
    assert s['s10']==2 and s['links']==[{'request':2,'s10_match':1},{'request':1,'s10_match':2},{'request':0,'s10_match':0}]
    assert s['requests'][0]['stage']==9 and s['requests'][0]['status']==0
    assert s['requests'][1]['response_nav']==0 and s['requests'][1]['terminal_nav']==1 and not s['error']
    h.dispatch(a,10,1015,True,1,False)
    s=h.snapshot([failed,failed,outside],True)
    assert s['error'] and s['s10']==0 and s['links'][0]=={'request':0,'s10_match':0}
    h=PostCorrelation()
    h.link(failed,c)
    assert h.snapshot([failed])['links']==[{'request':0,'s10_match':0}] and h.error
    h=PostCorrelation()
    h.dispatch(a,10,1014,True,1,False)
    h.mark_s10(a)
    h.response(a,200)
    h.terminal(a,1)
    assert h.snapshot([],True)['requests'][0]['terminal']==1 and not h.error
    h.response(a,200)
    h.terminal(a,2)
    assert h.snapshot([],True)['s10']==0 and h.error
    h=PostCorrelation()
    h.dispatch(a,10,1014,True,1,False)
    h.mark_s10(a)
    h.mark_s10(a)
    assert h.snapshot([],True)['s10']==0 and h.error
    h=PostCorrelation()
    for _ in range(32):
        h.dispatch(object(),9,900,False,4,False)
    h.dispatch(c,10,1014,True,1,False)
    h.link(failed,c)
    s=h.snapshot([failed])
    assert s['overflow'] and s['error'] and len(s['requests'])==32 and s['links'][0]['request']==0
    print('PASS bounded POST correlation self-test')


if __name__=='__main__' and __import__('sys').argv[1:]==['--correlation-self-test']:
    correlation_self_test()
    raise SystemExit(0)

from playwright.sync_api import sync_playwright, expect

app = 'http://127.0.0.1:3100'
api = os.environ['NEXT_PUBLIC_SUPABASE_URL']
assert api in ('http://127.0.0.1:54321', 'http://localhost:54321')
assert os.environ['RUNNER_ENVIRONMENT'] == 'github-hosted'
assert os.environ['GITHUB_REPOSITORY'] == 'HNU-Falcon-Devs/hnu-dash-web'
private = pathlib.Path(os.environ['QA_PRIVATE'])
out = pathlib.Path(os.environ['QA_OUT'])
fixture = json.loads((private / 'student-sessions.json').read_text())
actors, ids, org = fixture['actors'], fixture['students'], str(UUID(fixture['org']))
P = 'offline_b1_private.'
names = ['S%02d' % n for n in range(1,23)]
report = [{'scenario':n,'result':'NOT_RUN','observed':{}} for n in names]
stage = 1
substage = 0
aged_original = None
aged = None
reason = '  Synthetic factual request\n'
other_reason = 'Synthetic zero-rate request'
def uid():
    return str(uuid4())

def quote(value):
    assert isinstance(value,str) and '\x00' not in value
    return "'" + value.replace("'", "''") + "'"

def eq_id(value):
    return quote(str(UUID(value)))

def db(sql):
    return subprocess.run(['docker','exec','-i','supabase_db_hnu-dash-backend','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input="set timezone='UTC';\n"+sql,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=20).stdout.strip()

def data(sql):
    return json.loads(db(sql))

def now():
    return datetime.fromisoformat(db('select clock_timestamp();').replace(' ','T'))

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

http = build_opener(ProxyHandler({}), NoRedirect())
def rpc(actor,name,args=None,denial=None,expected_message=None,diagnostic_base=None):
    assert re.fullmatch(r'[a-z0-9_]+',name)
    req=Request(api+'/rest/v1/rpc/'+name, data=json.dumps(args or {}).encode(),
        headers={'Content-Type':'application/json','apikey':os.environ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'],
                 'Authorization':'Bearer '+actors[actor]['accessToken']},method='POST')
    try:
        with http.open(req,timeout=15) as response:
            result=json.load(response)
    except HTTPError as exc:
        if diagnostic_base is not None: set_stage(diagnostic_base+1)
        error=json.load(exc)
        if diagnostic_base is not None: set_stage(diagnostic_base+2)
        assert denial is not None and error.get('code')==denial
        assert expected_message is None or error.get('message')==expected_message
        return error.get('code')
    if diagnostic_base is not None: set_stage(diagnostic_base+3)
    assert denial is None
    return result

def event_args(e):
    return {'p_event_id':e}

def own(e,actor='S'):
    return rpc(actor,'get_my_effective_attendance_v1',event_args(e))

def listing(actor='S',offset=0):
    return rpc(actor,'list_my_effective_attendance_v1',{'p_limit':21,'p_offset':offset})

def slots(detail):
    return {x['checkpoint_id']:x for x in detail['checkpoints']}

def records(e):
    return data("select coalesce(jsonb_agg(to_jsonb(r) order by student_id),'[]'::jsonb) from public.attendance_records r where event_id="+eq_id(e))

def original_row(e):
    result=[r for r in records(e) if r['student_id']==ids['S']]
    assert len(result)==1
    return result[0]

def disputes(e):
    return data("select coalesce(jsonb_agg(to_jsonb(d) order by checkpoint_id),'[]'::jsonb) from "+P+"a42_disputes d where event_id="+eq_id(e))

def decisions(e):
    return data("select coalesce(jsonb_agg(to_jsonb(x) order by x.dispute_id,x.revision),'[]'::jsonb) from "+P+"a42_decisions x join "+P+"a42_disputes d using(dispute_id) where d.event_id="+eq_id(e))

def settlement_rows(e):
    return data("select coalesce(jsonb_agg(to_jsonb(x) order by revision),'[]'::jsonb) from "+P+"a44_settlements x where event_id="+eq_id(e)+" and student_id="+quote(ids['S']))

def scan_rows(e):
    return data("select coalesce(jsonb_agg(to_jsonb(s) order by to_jsonb(s)),'[]'::jsonb) from public.attendance_scans s where event_id="+eq_id(e))

def row_wire(row,private_key,decimal_keys):
    result={k:v for k,v in row.items() if k!=private_key}
    for k in decimal_keys:
        result[k]=str(result[k]) if result[k] is not None else None
    return result

def correction_rows(e):
    return data("select coalesce(jsonb_agg(to_jsonb(x) order by checkpoint_id),'[]'::jsonb) from "+P+"a43_corrections x where event_id="+eq_id(e)+" and student_id="+quote(ids['S']))

def receipt(e,cp,request,why,diagnostic_base):
    set_stage(diagnostic_base)
    found=[d for d in disputes(e) if d['checkpoint_id']==cp and d['student_id']==ids['S']]
    assert len(found)==1
    d=found[0]
    set_stage(diagnostic_base+1)
    assert d['event_id']==e and d['actor_id']==actors['S']['id']
    set_stage(diagnostic_base+2)
    assert d['request_id']==request
    set_stage(diagnostic_base+3)
    assert d['reason']==why
    set_stage(diagnostic_base+4)
    projected=slots(own(e))[cp]['dispute']
    assert projected['dispute_id']==d['dispute_id']
    set_stage(diagnostic_base+5)
    assert projected['request_id']==request
    set_stage(diagnostic_base+6)
    assert projected['reason']==why
    return d

def snapshot(e):
    return data("select jsonb_build_object('publication',to_jsonb(p),'finalization',to_jsonb(f),'audit',to_jsonb(e)) from "+P+"a4_publications p join "+P+"finalizations_v2 f using(event_id) join public.events e on e.id=p.event_id where p.event_id="+eq_id(e))

def guard_states():
    return data("""select jsonb_object_agg(t.tgname,t.tgenabled::text) from pg_trigger t
      where (t.tgrelid='offline_b1_private.a4_publications'::regclass and t.tgname='a4_publication_guard')
         or (t.tgrelid='offline_b1_private.finalizations_v2'::regclass and t.tgname='b2_finalization_immutable')""")

def genuine(e):
    snap=snapshot(e)
    assert snap['audit']['state']=='FINALIZED'
    assert snap['publication']['published_at']==snap['finalization']['finalized_at']==snap['audit']['finalized_at']
    assert datetime.fromisoformat(snap['publication']['dispute_deadline'])-datetime.fromisoformat(snap['publication']['published_at'])==timedelta(days=snap['publication']['grace_days'])
    assert guard_states()=={'a4_publication_guard':'O','b2_finalization_immutable':'O'}
    return snap

def replace_clock(e, expected, desired):
    # Literal validated UUID and SQL-quoted JSON snapshots, transaction-local guard changes.
    # Assert entire before/after rows including the immutable public audit. No external RPC
    # can run with the guards disabled; exceptions roll back DDL and row changes together.
    p=desired['publication']; f=desired['finalization']
    before=quote(json.dumps(expected)); after=quote(json.dumps(desired)); target=eq_id(e)
    db(f"""
begin;
set local lock_timeout='2s';
set local statement_timeout='8s';
set local timezone='UTC';
do $qa$
declare n bigint; got jsonb;
begin
  select jsonb_build_object('publication',to_jsonb(p),'finalization',to_jsonb(f),'audit',to_jsonb(e))
    into got from {P}a4_publications p join {P}finalizations_v2 f using(event_id)
    join public.events e on e.id=p.event_id where p.event_id={target};
  if got is distinct from {before}::jsonb then raise exception 'fixture snapshot changed'; end if;
  if (select count(*) from pg_trigger where tgenabled='O' and
      ((tgrelid='{P}a4_publications'::regclass and tgname='a4_publication_guard') or
       (tgrelid='{P}finalizations_v2'::regclass and tgname='b2_finalization_immutable')))<>2 then
    raise exception 'fixture guard mismatch'; end if;
  alter table {P}a4_publications disable trigger a4_publication_guard;
  alter table {P}finalizations_v2 disable trigger b2_finalization_immutable;
  update {P}a4_publications set published_at={quote(p['published_at'])}::timestamptz,
    dispute_deadline={quote(p['dispute_deadline'])}::timestamptz where event_id={target};
  get diagnostics n=row_count; if n<>1 then raise exception 'fixture publication cardinality'; end if;
  update {P}finalizations_v2 set finalized_at={quote(f['finalized_at'])}::timestamptz where event_id={target};
  get diagnostics n=row_count; if n<>1 then raise exception 'fixture finalization cardinality'; end if;
  alter table {P}a4_publications enable trigger a4_publication_guard;
  alter table {P}finalizations_v2 enable trigger b2_finalization_immutable;
  select jsonb_build_object('publication',to_jsonb(p),'finalization',to_jsonb(f),'audit',to_jsonb(e))
    into got from {P}a4_publications p join {P}finalizations_v2 f using(event_id)
    join public.events e on e.id=p.event_id where p.event_id={target};
  if got is distinct from {after}::jsonb then raise exception 'fixture snapshot mismatch'; end if;
end $qa$;
commit;
""")
    assert snapshot(e)==desired and guard_states()=={'a4_publication_guard':'O','b2_finalization_immutable':'O'}

def age(e):
    global aged_original,aged
    assert disputes(e)==[]
    aged_original=genuine(e)
    # Use SQL's UTC JSON representation, not Python's differing fraction format.
    shift=aged_original['publication']['grace_days']+1
    aged=data(f"""select jsonb_build_object('publication',to_jsonb(p)||jsonb_build_object(
      'published_at',p.published_at-make_interval(hours=>{shift*24}),
      'dispute_deadline',p.dispute_deadline-make_interval(hours=>{shift*24})),
      'finalization',to_jsonb(f)||jsonb_build_object('finalized_at',f.finalized_at-make_interval(hours=>{shift*24})),
      'audit',to_jsonb(e)) from {P}a4_publications p join {P}finalizations_v2 f using(event_id)
      join public.events e on e.id=p.event_id where p.event_id={eq_id(e)}""")
    replace_clock(e,aged_original,aged)
    assert datetime.fromisoformat(aged['publication']['dispute_deadline'])<now()
    assert aged['publication']['published_at']==aged['finalization']['finalized_at']
    assert aged['audit']==aged_original['audit']

def restore_clock(e):
    if aged_original is None:
        return False
    current=snapshot(e)
    if current!=aged_original:
        assert current==aged
        replace_clock(e,aged,aged_original)
    assert snapshot(e)==aged_original and guard_states()=={'a4_publication_guard':'O','b2_finalization_immutable':'O'}
    return True

def create_event(title,rates,publish=True,accepted=()):
    n=now(); starts=(n-timedelta(hours=1)).isoformat(); ends=(n+timedelta(hours=1)).isoformat()
    # Head selected officer; Staff excluded from participant roster but can capture.
    audience={'regular':{'mode':'selected','pairs':[{'program_code':'BSIT','year_level':4}]},
              'officer':{'mode':'selected','pairs':[{'program_code':'OTHER','year_level':3}]}}
    e=rpc('H','create_event_obligations_v2',{'p_organization_id':org,'p_request_id':uid(),'p_title':title,'p_starts_at':starts,'p_ends_at':ends,'p_audience':audience})['event_id']
    args=event_args(e)
    cps=[]
    for i,(required,rate) in enumerate(rates,1):
        cp=uid(); cps.append(cp)
        rpc('H','save_event_checkpoint_obligations_v2',{**args,'p_checkpoint_id':cp,'p_mode':'create','p_label':title+' slot '+str(i),
            'p_direction':'IN','p_opens_at':starts,'p_closes_at':ends,'p_sort_order':i,
            'p_regular_required':required,'p_regular_rate_centavos':rate,'p_officer_required':False,'p_officer_rate_centavos':0})
    if not publish:
        assert db("select state='DRAFT' and roster_frozen_at is null from public.events where id="+eq_id(e))=='t'
        return e,cps
    preview=rpc('H','preview_event_obligations_v2',args)
    assert preview['can_freeze'] is True and preview['regular_count']==1 and preview['officer_count']==1
    rpc('H','freeze_event_obligations_v2',{**args,'p_expected_token':preview['preview_token']})
    assignment=rpc('H','assign_event_staff_v2',{**args,'p_staff_user_id':actors['T']['id']})['assignment_id']
    prep=rpc('T','prepare_offline_capture_v2',{**args,'p_assignment_id':assignment,'p_request_id':uid()})['preparation_id']
    opened=rpc('H','open_event_v2',{**args,'p_acknowledge_no_prepared_staff':False})
    detail=rpc('H','get_managed_event_obligations_v2',args)
    windows=[{k:c[k] for k in ('checkpoint_id','opens_at','closes_at')} for c in detail['checkpoints']]
    rpc('H','close_event_v2',{**args,'p_request_id':uid(),'p_windows':windows,'p_overlap_acknowledged':True,'p_reason':'Synthetic early closure'})
    clock=dict(anchor_request_elapsed_ms=None,anchor_response_elapsed_ms=None,qr_elapsed_ms=None,confirmation_elapsed_ms=None,
        qr_wall_at=None,confirmation_wall_at=None,anchor_boot_marker=None,capture_boot_marker=None,anchor_provenance='missing',anomaly='missing')
    captures=[]
    for index in accepted:
        cap=uid(); captures.append(cap)
        result=rpc('T','submit_offline_capture_v2',{'p_preparation_id':prep,'p_capture_id':cap,'p_checkpoint_id':cps[index],'p_student_id':ids['S'],'p_clock':clock})
        assert result['status']=='submitted'
    completed=rpc('T','complete_offline_preparation_v2',{'p_preparation_id':prep,'p_acknowledged_count':len(captures)})
    assert completed['uploaded_count']==completed['declared_count']==len(captures)
    rpc('H','seal_offline_uploads_v2',{**args,'p_confirm':True,'p_acknowledge_unused':False,'p_reason':'Synthetic seal'})
    for cap in captures:
        rpc('H','review_offline_capture_v2',{**args,'p_capture_id':cap,'p_decision':'approve','p_reason':'Synthetic review',
            'p_basis_category':'synthetic_event_record','p_basis_reference':'synthetic:student-qa','p_validated_capture_at':opened['opened_at']})
    rpc('H','confirm_offline_reconciliation_v2',{**args,'p_acknowledge_unused':False,'p_reason':None})
    rpc('H','finalize_event_obligations_v2',args)
    genuine(e)
    assert {r['student_id'] for r in records(e)}=={ids['S'],ids['H']}
    return e,cps

def check(n,**observed):
    global stage,substage
    assert n==stage
    assert all(type(v) in (bool,int) for v in observed.values())
    report[n-1]={'scenario':names[n-1],'result':'PASS','observed':observed}
    stage+=1; substage=0

def route(e):
    return app+'/attendance/'+e

def form(page,title,index):
    return page.get_by_role('form',name='Dispute '+title+' slot '+str(index),exact=True)

def prepare_form(page,title,index,why,diagnostic_base):
    set_stage(diagnostic_base)
    target=form(page,title,index)
    expect(target).to_have_count(1)
    set_stage(diagnostic_base+1)
    expect(target.get_by_role('button',name='Submit dispute',exact=True)).to_be_enabled()
    set_stage(diagnostic_base+2)
    target.get_by_label('Reason',exact=True).fill(why)
    expect(target.get_by_label('Reason',exact=True)).to_have_value(why)
    set_stage(diagnostic_base+3)
    target.get_by_label('I reviewed this original missed checkpoint and confirm this dispute.').check()
    expect(target.get_by_label('I reviewed this original missed checkpoint and confirm this dispute.')).to_be_checked()
    return target

def click_new(target):
    target.get_by_role('button',name='Submit dispute',exact=True).click()

def storage_key(e,cp):
    return 'dash:student-dispute:'+':'.join([actors['S']['id'],ids['S'],e,cp])

def saved(page,key):
    raw=page.evaluate('(k)=>sessionStorage.getItem(k)',key)
    return json.loads(raw) if raw is not None else None

def request_args(e,cp,request,why):
    return {'p_event_id':e,'p_checkpoint_id':cp,'p_request_id':request,'p_reason':why}

def summary(page,original,effective):
    expect(page.get_by_role('region',name='Original published result')).to_contain_text(original)
    expect(page.get_by_role('region',name='Current effective result')).to_contain_text(effective)

def settlement(e,actor='S',before=None,student=None,denial=None):
    return rpc(actor,'get_attendance_settlement_v1',{**event_args(e),'p_student_id':student,'p_limit':21,'p_before_revision':before},denial)

def switch(context,actor):
    context.clear_cookies()
    context.add_cookies(actors[actor]['cookies'])

def action_request(req,e):
    return req.method=='POST' and req.url==route(e) and bool(req.headers.get('next-action'))

def body_state(page,e,cp,why):
    key=storage_key(e,cp)
    intent=saved(page,key)
    assert intent and intent['actor']==actors['S']['id'] and intent['student']==ids['S'] and intent['event']==e and intent['checkpoint']==cp and intent['reason']==why
    UUID(intent['request'])
    return intent

def assert_list(page,e,f):
    expect(page.get_by_role('list',name='Your published attendance')).to_be_visible()
    expect(page.get_by_role('link',name='Synthetic Fresh',exact=True)).to_have_attribute('href','/attendance/'+e)
    expect(page.get_by_role('link',name='Synthetic Aged',exact=True)).to_have_attribute('href','/attendance/'+f)

def set_stage(k):
    global substage
    substage=k

def exception_kind(exc):
    return {'AssertionError':1,'TimeoutError':2,'Error':3,'CalledProcessError':4,'HTTPError':5,'KeyError':6,'ValueError':7,'TimeoutExpired':8}.get(type(exc).__name__,9)

# Callback errors are retained only as fixed numeric phase/substage and exception
# kind. They must not be lost behind a subsequent UI timeout or escape as raw logs.
callback_failure=None
def callback_failed(k,exc):
    global callback_failure
    if callback_failure is None:
        callback_failure=(k,exception_kind(exc))

def callback_ok():
    assert callback_failure is None

def exact_main_alert(page,text):
    return page.locator('#main-content').get_by_role('alert').filter(has_text=text)

def verify_feedback(page,title,index,role,text,diagnostic_base,timeout=8000):
    # Feedback is a sibling of the named form, within its enclosing section.
    set_stage(diagnostic_base)
    notice=form(page,title,index).locator('..').get_by_role(role).filter(has_text=text)
    expect(notice).to_have_count(1,timeout=timeout)
    set_stage(diagnostic_base+1)
    expect(notice).to_be_visible(timeout=timeout)
    set_stage(diagnostic_base+2)
    expect(notice).to_have_text(text,timeout=timeout)

def interrupted_signal(signum,frame):
    raise SystemExit(128+signum)

signal.signal(signal.SIGTERM,interrupted_signal)
signal.signal(signal.SIGINT,interrupted_signal)

failure=False
restoration_ok=None
b_event=None
contexts=[]
unexpected=[]
# Fixed, bounded observational data only. Never retain raw network properties.
network={'total':0,'unexpected_count':0,'overflow':False,'observer_error':False,
         'abort_state':0,'events':[]}

correlation=PostCorrelation()

def endpoint_code(url):
    parsed=urlsplit(url)
    origin=(parsed.scheme,parsed.netloc)
    path=parsed.path
    if origin==('http','127.0.0.1:3100'):
        return {
            '/attendance/'+fresh:1,'/attendance/'+b_event:2,
            '/attendance/'+draft:3,'/attendance':4,'/':5,'/login':6,
            '/settings':7
        }.get(path,12 if path.startswith('/_next/') else 8)
    if origin in (('http','127.0.0.1:54321'),('http','localhost:54321')):
        if path.startswith('/auth/v1/'): return 9
        if path.startswith('/rest/v1/'): return 10
        return 11
    return 0

def observe_network(kind,context_code,req=None,response=None,expected=0,status=0):
    # No added browser action, wait, network I/O or raw evidence export.
    # The original predicate has already been evaluated by the caller.
    network['total']=min(network['total']+1,65535)
    if network['total']>16:
        network['overflow']=True
        return
    # Retain the known observation even if optional metadata access fails.
    event={
        'kind':kind,'stage':stage,'substage':substage,'context':context_code,
        'method':0 if kind==2 else 1,'endpoint':0,
        'detail':(status if 500<=status<=599 else 600) if kind==2 else 0,
        'expected':2 if kind==2 else expected,'abort_state':network['abort_state']
    }
    try:
        if kind==2:
            req=response.request
            event['expected']=int(any(req is accepted for accepted in expected_loss))
            event['method']={'POST':1,'GET':2,'HEAD':3,'OPTIONS':4,'PUT':5,'PATCH':6,'DELETE':7}.get(req.method,0)
        else:
            event['detail']={'net::ERR_ABORTED':1,'net::ERR_FAILED':2,'net::ERR_CONNECTION_RESET':3,
                             'net::ERR_CONNECTION_REFUSED':4,'net::ERR_TIMED_OUT':5,
                             'net::ERR_CONNECTION_CLOSED':6,'net::ERR_BLOCKED_BY_CLIENT':7,
                             'net::ERR_NAME_NOT_RESOLVED':8}.get(req.failure,0)
        event['endpoint']=endpoint_code(req.url)
    except Exception:
        network['observer_error']=True
    network['events'].append(event)
    correlation.link(event,req)

try:
    set_stage(1)
    fresh,fc=create_event('Synthetic Fresh',[(True,5000),(True,0),(True,2000),(False,0)],accepted=(2,3))
    set_stage(2)
    b_event,bc=create_event('Synthetic Aged',[(True,5000),(True,2500)])
    draft,dc=create_event('Synthetic Unpublished',[(True,5000)],publish=False)
    fresh_rows=records(fresh); aged_rows=records(b_event)
    f_original=own(fresh)['original']; b_original=own(b_event)['original']
    assert f_original['status']=='INCOMPLETE' and f_original['required_checkpoint_count']==3 and f_original['accepted_checkpoint_count']==1 and f_original['assessed_centavos']==5000
    assert b_original['status']=='ABSENT' and b_original['required_checkpoint_count']==2 and b_original['accepted_checkpoint_count']==0 and b_original['assessed_centavos']==7500
    with sync_playwright() as p:
        browser=p.chromium.launch()
        print('Chromium',browser.version,flush=True)
        errors=[]
        expected_loss=[]  # Exact intercepted Request object only; retained until browser closure.
        def context(actor=None,viewport=None,scheme='light'):
            c=browser.new_context(service_workers='block',viewport=viewport or {'width':1280,'height':900},color_scheme=scheme)
            contexts.append(c)
            context_code=len(contexts) if len(contexts)<=8 else 0
            c.route('**/*',lambda r:r.continue_() if any(r.request.url.startswith(x+'/') for x in (app,api)) else r.abort())
            if actor: c.add_cookies(actors[actor]['cookies'])
            q=c.new_page()
            q.set_default_timeout(8000)
            q.on('pageerror',lambda _:errors.append(True))
            def failed(req):
                # Navigation cancellation and the one deliberate response loss
                # are distinguished from unexpected mutation failures.
                if req.method=='POST' and not any(req is accepted for accepted in expected_loss):
                    unexpected.append(True)
                    observe_network(1,context_code,req=req)
                elif req.method=='POST':
                    # The original predicate was false: exact identity match.
                    observe_network(3,context_code,req=req,expected=1)
            q.on('requestfailed',failed)
            def received(response):
                status=response.status
                if status>=500:
                    unexpected.append(True)
                    observe_network(2,context_code,response=response,status=status)
            q.on('response',received)
            if context_code==2:
                # Only cached Playwright properties and the existing page's events.
                # Keep these callbacks separate from the original failure predicate.
                main_frame=q.main_frame
                def track_request(req):
                    try:
                        if req.method=='POST':
                            correlation.dispatch(req,stage,substage,action_request(req,fresh),
                                {'fetch':1,'xhr':2,'document':3}.get(req.resource_type,4),
                                req.is_navigation_request())
                    except Exception:
                        correlation.bad()
                def track_response(res):
                    try:
                        if res.request.method=='POST':
                            correlation.response(res.request,res.status)
                    except Exception:
                        correlation.bad()
                def track_terminal(req,kind):
                    try:
                        if req.method=='POST':
                            correlation.terminal(req,kind)
                    except Exception:
                        correlation.bad()
                def track_navigation(frame):
                    if frame is main_frame:
                        correlation.navigated()
                q.on('request',track_request)
                q.on('response',track_response)
                q.on('requestfinished',lambda req:track_terminal(req,1))
                q.on('requestfailed',lambda req:track_terminal(req,2))
                q.on('framenavigated',track_navigation)
            return c,q
        _,anon=context()
        set_stage(3)
        for url in (app+'/attendance',route(fresh)):
            anon.goto(url);expect(anon).to_have_url(app+'/login')
            expect(anon.get_by_role('heading',name='Sign in')).to_be_visible()
        check(1,redirects=2)
        sc,page=context('S')
        page.goto(app+'/')
        identity=rpc('S','my_account_identity')
        assert identity['student']['student_id']==ids['S']
        page.get_by_role('button',name='Open navigation menu').click()
        expect(page.get_by_role('link',name='My attendance')).to_be_visible()
        page.get_by_role('link',name='My attendance').click()
        assert_list(page,fresh,b_event)
        assert {r['original']['event_id'] for r in listing()}=={fresh,b_event}
        check(2,linked=True,own_count=2)
        _,empty=context('E');empty.goto(app+'/attendance')
        expect(empty.get_by_text('No published attendance records for your linked account.',exact=True)).to_be_visible()
        assert listing('E')==[]
        check(3,empty=True)
        _,unlinked=context('U');unlinked.goto(app+'/attendance')
        expect(unlinked.get_by_role('heading',name='Student identity not linked')).to_be_visible()
        rpc('U','list_my_effective_attendance_v1',{'p_limit':21,'p_offset':0},'42501')
        check(4,denied=True)
        set_stage(101)
        _,foreign=context('F')
        # Fixed codes: 1100–1124 foreign, 1200–1224 unpublished.
        # No identifiers, response content or locator errors leave the private probe.
        broad_alerts=0
        for q,e,a,base,bit in ((foreign,fresh,'F',1100,1),(page,draft,'S',1200,2)):
            set_stage(base)
            identity=rpc(a,'my_account_identity')
            set_stage(base+1)
            assert identity['user_id']==actors[a]['id']
            set_stage(base+2)
            assert identity['verified_email']==actors[a]['email']
            set_stage(base+3)
            assert identity['student']['student_id']==ids[a]
            set_stage(base+4)
            assert rpc(a,'hnu_verified_user') is True
            set_stage(base+5)
            if a=='F':
                assert ids['F'] not in {r['student_id'] for r in records(e)}
                set_stage(base+6)
                assert own(e)['original']==f_original
                set_stage(base+7)
                assert listing('F')==[]
            else:
                assert own(fresh)['original']==f_original
                set_stage(base+6)
                assert db("select state='DRAFT' and roster_frozen_at is null from public.events where id="+eq_id(e))=='t'
                set_stage(base+7)
                assert db("select count(*) from "+P+"a4_publications where event_id="+eq_id(e))=='0'
                set_stage(base+8)
                assert records(e)==[]
            set_stage(base+9)
            response=q.goto(route(e))
            assert response is not None and response.ok
            set_stage(base+10)
            expect(q).to_have_url(route(e))
            set_stage(base+11)
            expect(q.get_by_role('banner').get_by_text(actors[a]['email'],exact=True)).to_be_visible()
            set_stage(base+12)
            rpc(a,'get_my_effective_attendance_v1',event_args(e),'42501',diagnostic_base=base+12)
            set_stage(base+16)
            main=q.locator('#main-content')
            alert=main.get_by_role('alert').filter(has_text='Published attendance unavailable for this account.')
            expect(alert).to_have_count(1)
            set_stage(base+17)
            expect(alert).to_be_visible()
            set_stage(base+18)
            expect(alert).to_have_text('Published attendance unavailable for this account. Back to my attendance')
            # Classify original broad locator cardinality without exporting DOM.
            if q.get_by_role('alert').count()>1:
                broad_alerts|=bit
            set_stage(base+19)
            expect(q.get_by_role('heading',name='Synthetic Fresh',exact=True)).to_have_count(0)
            set_stage(base+20)
            expect(q.get_by_role('heading',name='Synthetic Unpublished',exact=True)).to_have_count(0)
            set_stage(base+21)
            expect(main.get_by_text('Synthetic Fresh',exact=False)).to_have_count(0)
            set_stage(base+22)
            expect(main.get_by_text('Synthetic Unpublished',exact=False)).to_have_count(0)
            set_stage(base+23)
            expect(main.get_by_role('region',name='Original published result')).to_have_count(0)
            set_stage(base+24)
            expect(main.get_by_role('region',name='Current effective result')).to_have_count(0)
            set_stage(base+25)
            expect(main.get_by_role('heading',name='Checkpoint obligations and disputes')).to_have_count(0)
        # PASS diagnostic enum 1400=neither broad locator ambiguous,
        # 1401=foreign, 1402=unpublished, 1403=both.
        check(5,denials=2,no_leak=True,substage=1400+broad_alerts)
        set_stage(201)
        _,head=context('H');head.goto(app+'/')
        set_stage(202)
        expect(head.locator('.dash-grid').get_by_role('link',name=re.compile('Synthetic Student QA'))).to_be_visible()
        set_stage(203)
        head.get_by_role('button',name='Open navigation menu').click()
        expect(head.get_by_role('link',name='My attendance')).to_be_visible()
        head.get_by_role('link',name='My attendance').click()
        assert_list(head,fresh,b_event)
        set_stage(204)
        head.goto(route(fresh))
        set_stage(205)
        expect(head.get_by_text('Synthetic Student QA · Officer participant',exact=True)).to_be_visible()
        set_stage(206)
        assert own(fresh,'H')['original']['category']=='officer' and own(fresh,'H')['original']['required_checkpoint_count']==0
        set_stage(207)
        head.goto(app+'/')
        head.locator('.dash-grid').get_by_role('link',name=re.compile('Synthetic Student QA')).click()
        set_stage(208)
        expect(head).to_have_url(app+'/organizations/'+org+'/schedule')
        head.get_by_role('link',name='People',exact=True).click()
        expect(head).to_have_url(app+'/organizations/'+org)
        check(6,own_officer=True,management=True)
        set_stage(209)
        page.goto(route(fresh))
        set_stage(210)
        detail=own(fresh); original=rpc('S','get_my_published_attendance_v1',event_args(fresh))
        set_stage(211)
        assert detail['original']==f_original
        set_stage(212)
        assert all(original[k]==v for k,v in f_original.items())
        set_stage(213)
        assert [(x['required'],x['rate_centavos'],x['accepted_evidence']) for x in detail['checkpoints']]==[(True,5000,False),(True,0,False),(True,2000,True),(False,0,True)]
        # Independent persisted obligation and accepted scan evidence, not a
        # second projection from the same RPC implementation.
        set_stage(214)
        persisted=data("select jsonb_agg(jsonb_build_array(o.required,o.rate_centavos,exists(select 1 from public.attendance_scans s where s.event_id=o.event_id and s.student_id=o.student_id and s.checkpoint_id=o.checkpoint_id and s.outcome='accepted' and s.source='offline_v2')) order by c.sort_order,c.id) from "+P+"a2_obligations o join public.event_checkpoints c on c.event_id=o.event_id and c.id=o.checkpoint_id where o.event_id="+eq_id(fresh)+" and o.student_id="+quote(ids['S']))
        set_stage(215)
        assert persisted==[[True,5000,False],[True,0,False],[True,2000,True],[False,0,True]]
        row=original_row(fresh)
        set_stage(216)
        assert (row['status'],row['required_checkpoint_count'],row['accepted_checkpoint_count'],row['assessed_centavos'])==('INCOMPLETE',3,1,5000)
        set_stage(217)
        summary(page,'₱50.00 original assessment','₱50.00 effective assessment')
        set_stage(218)
        expect(page.get_by_text('1 / 3 required checkpoints accepted',exact=True)).to_be_visible()
        set_stage(219)
        expect(page.get_by_text('Original: Optional · Accepted evidence · Rate ₱0.00 · Missed ₱0.00',exact=True)).to_be_visible()
        check(7,required=3,accepted=1,original_centavos=5000,optional_accepted=True)
        set_stage(220)
        page.goto(app+'/attendance')
        set_stage(221)
        items=page.locator('#main-content').get_by_role('list',name='Your published attendance',exact=True).get_by_role('listitem')
        set_stage(222)
        projected=listing()
        set_stage(223)
        assert [x['original']['event_id'] for x in projected]==[b_event,fresh]
        set_stage(2240)
        expect(items).to_have_count(2)
        for index,(title,e) in enumerate((('Synthetic Aged',b_event),('Synthetic Fresh',fresh))):
            set_stage(2241+index*4)
            item=items.nth(index)
            expect(item.get_by_role('heading',name=title,exact=True)).to_have_count(1)
            set_stage(22410+index)
            title_link=item.get_by_role('link',name=title,exact=True)
            expect(title_link).to_have_count(1)
            set_stage(2242+index*4)
            expect(title_link).to_be_visible()
            set_stage(2243+index*4)
            expect(title_link).to_have_attribute('href','/attendance/'+e)
            set_stage(2244+index*4)
            expect(item.get_by_role('link',name='View checkpoint and dispute details',exact=True)).to_have_attribute('href','/attendance/'+e)
        set_stage(225)
        page.goto(app+'/attendance?offset=20')
        set_stage(226)
        empty_notice=page.locator('#main-content').get_by_role('status').filter(has_text='No records on this page.')
        expect(empty_notice).to_be_visible()
        set_stage(2261)
        expect(empty_notice).to_have_text('No records on this page. Return to the first page to check current results.')
        set_stage(227)
        assert listing(offset=20)==[]
        set_stage(2280)
        expect(page.locator('#main-content').get_by_role('list',name='Your published attendance',exact=True)).to_have_count(0)
        set_stage(2281)
        page.goto(app+'/attendance?offset=1')
        set_stage(2282)
        expect(page).to_have_url(app+'/attendance?offset=1')
        invalid_notice=exact_main_alert(page,'Invalid attendance page.')
        set_stage(22820)
        expect(invalid_notice).to_have_count(1)
        set_stage(22821)
        expect(invalid_notice).to_be_visible()
        set_stage(22822)
        expect(invalid_notice).to_have_text('Invalid attendance page. Return to first page.')
        set_stage(2283)
        expect(page.locator('#main-content').get_by_role('list',name='Your published attendance',exact=True)).to_have_count(0)
        check(8,ordered=True,bounded_empty=True,invalid_denied=True)
        set_stage(229)
        page.goto(route(fresh))
        set_stage(230)
        expect(page.get_by_text('Settlement is not available before administrative lock.',exact=True)).to_be_visible()
        set_stage(231)
        settlement(fresh,denial='42501')
        set_stage(232)
        assert rpc('S','get_event_administrative_lock_v1',event_args(fresh))['status']=='UNLOCKED'
        # Collect actual list/detail/form layout while the original eligible slots
        # are still available. Do not revisit aged publication after restoration.
        set_stage(1)
        layout=[]
        for width,height,scheme in ((1280,900,'light'),(390,844,'dark')):
            layout_base=300 if width==1280 else 400
            set_stage(layout_base)
            lc,q=context('S',{'width':width,'height':height},scheme)
            set_stage(layout_base+1)
            q.goto(app+'/settings')
            set_stage(layout_base+2)
            q.get_by_role('radio',name=scheme.capitalize()).click()
            set_stage(layout_base+3)
            expect(q.locator('html')).to_have_attribute('data-dash-theme',scheme)
            set_stage(layout_base+4)
            q.goto(app+'/attendance')
            set_stage(layout_base+5)
            assert_list(q,fresh,b_event)
            set_stage(layout_base+6)
            assert q.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            set_stage(layout_base+7)
            q.goto(route(fresh))
            set_stage(layout_base+8)
            target=form(q,'Synthetic Fresh',1)
            set_stage(layout_base+9)
            expect(target.get_by_role('button',name='Submit dispute')).to_be_enabled()
            set_stage(layout_base+10)
            assert q.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            field=target.get_by_label('Reason',exact=True)
            set_stage(layout_base+11)
            field.focus()
            set_stage(layout_base+12)
            expect(field).to_be_focused()
            set_stage(layout_base+13)
            assert q.evaluate("getComputedStyle(document.activeElement).outlineStyle!=='none'")
            set_stage(layout_base+14)
            q.keyboard.press('Tab')
            set_stage(layout_base+15)
            expect(target.get_by_label('I reviewed this original missed checkpoint and confirm this dispute.')).to_be_focused()
            if width<1024:
                menu=q.get_by_role('button',name='Open navigation menu',exact=True)
                set_stage(layout_base+16)
                menu.click()
                set_stage(layout_base+17)
                expect(q.get_by_role('dialog',name='HNU DASH navigation')).to_be_visible()
                set_stage(layout_base+18)
                q.keyboard.press('Escape')
                set_stage(layout_base+19)
                expect(q.get_by_role('dialog',name='HNU DASH navigation')).to_have_count(0)
                set_stage(layout_base+20)
                expect(menu).to_be_focused()
            layout.append(width)
            lc.close()
        check(9,unlocked=True,settlement_denied=True)
        # Normal submission: retain the exact private intent observed at dispatch.
        set_stage(1000)
        zero_posts=[]
        zero_intents=[]
        def observe_zero(req):
            if not action_request(req,fresh):
                return
            zero_posts.append(True)
            correlation.mark_s10(req)
            try:
                zero_intents.append(body_state(page,fresh,fc[1],other_reason))
            except Exception as exc:
                callback_failed(1001,exc)
        page.on('request',observe_zero)
        try:
            target=prepare_form(page,'Synthetic Fresh',2,other_reason,1010)
            set_stage(1014)
            click_new(target)
            set_stage(1015)
            verify_feedback(page,'Synthetic Fresh',2,'status','Backend confirmed your submission. Reload to review its current history; this is not a decision.',10150)
        finally:
            page.remove_listener('request',observe_zero)
        set_stage(1016)
        callback_ok()
        set_stage(1017)
        assert len(zero_posts)==1
        set_stage(1018)
        assert len(zero_intents)==1
        set_stage(1019)
        d=disputes(fresh)
        assert len(d)==1
        zero=receipt(fresh,fc[1],zero_intents[0]['request'],other_reason,1020)
        set_stage(1027)
        assert saved(page,storage_key(fresh,fc[1])) is None
        set_stage(1028)
        page.reload()
        set_stage(1029)
        expect(page.get_by_role('heading',name='Dispute: Submitted',exact=True)).to_be_visible()
        set_stage(1030)
        assert own(fresh)['effective']['assessed_centavos']==5000
        set_stage(1031)
        assert own(fresh)['effective']['revision']==1
        check(10,posts=1,rows=1,revision=1,assessment_centavos=5000)
        for cp,index in ((fc[2],3),(fc[3],4)):
            set_stage(1100+index*10)
            expect(form(page,'Synthetic Fresh',index)).to_have_count(0)
            set_stage(1101+index*10)
            rpc('S','submit_attendance_dispute_v1',request_args(fresh,cp,uid(),reason),'42501',diagnostic_base=1101+index*10)
        set_stage(1150)
        rpc('F','submit_attendance_dispute_v1',request_args(fresh,fc[0],uid(),reason),'42501',diagnostic_base=1150)
        set_stage(1154)
        assert disputes(fresh)==d
        check(11,denials=3,unchanged=True)
        set_stage(12000)
        key=storage_key(fresh,fc[0])
        interrupted=[]
        forwarded=0
        completed_response=False
        intent=None
        def intercept(r):
            global forwarded, completed_response, intent
            if not action_request(r.request,fresh):
                r.fallback()
                return
            interrupted.append(True)
            cb_stage=12001
            try:
                # Count every matching POST; never forward a second one.
                assert len(interrupted)==1
                cb_stage=12002
                intent=body_state(page,fresh,fc[0],reason)
                cb_stage=12003
                expected_loss.append(r.request)
                forwarded+=1
                response=r.fetch(max_retries=0,max_redirects=0,timeout=20000)
                cb_stage=12004
                assert response.ok
                completed_response=True
            except Exception as exc:
                callback_failed(cb_stage,exc)
            finally:
                try:
                    network['abort_state']=1
                    r.abort()
                    network['abort_state']=2
                except Exception as exc:
                    network['abort_state']=3
                    callback_failed(12005,exc)
        # The exact endpoint is intercepted only for the one explicit action.
        page.route(route(fresh),intercept)
        try:
            target=prepare_form(page,'Synthetic Fresh',1,reason,12010)
            set_stage(12014)
            click_new(target)
            set_stage(12015)
            verify_feedback(page,'Synthetic Fresh',1,'alert','Outcome unavailable. If an original request was stored, recover only that exact request after reviewing current attendance.',120150,timeout=25000)
        finally:
            page.unroute(route(fresh),intercept)
        set_stage(12016)
        callback_ok()
        set_stage(12017)
        assert len(interrupted)==1
        set_stage(12018)
        assert forwarded==1 and completed_response
        set_stage(12019)
        assert intent is not None and saved(page,key)==intent
        positive=receipt(fresh,fc[0],intent['request'],reason,12020)
        set_stage(12027)
        two=disputes(fresh)
        assert len(two)==2
        check(12,forwarded_posts=1,rows=2,retained_exact=True)
        set_stage(1300)
        page.reload()
        set_stage(1301)
        recover=form(page,'Synthetic Fresh',1)
        expect(recover.get_by_role('button',name='Recover original dispute',exact=True)).to_be_enabled()
        set_stage(1302)
        assert saved(page,key)==intent
        set_stage(1303)
        switch(sc,'F')
        set_stage(1304)
        identity=rpc('F','my_account_identity')
        assert identity['user_id']==actors['F']['id'] and identity['student']['student_id']==ids['F']
        set_stage(13040)
        actual_cookies={x['name']:x['value'] for x in sc.cookies([app])}
        assert all(actual_cookies.get(x['name'])==x['value'] for x in actors['F']['cookies'])
        stale_posts=[]
        def observe_stale(req):
            if action_request(req,fresh): stale_posts.append(True)
        page.on('request',observe_stale)
        try:
            set_stage(1305)
            recover.get_by_label('Recover this exact original request.',exact=True).check()
            set_stage(1306)
            recover.get_by_role('button',name='Recover original dispute',exact=True).click()
            set_stage(1307)
            verify_feedback(page,'Synthetic Fresh',1,'alert','Your own attendance or current linked identity could not be verified. Reload the original account before proceeding. The original intent remains retained.',13070)
        finally:
            page.remove_listener('request',observe_stale)
        set_stage(1308)
        assert len(stale_posts)==1
        set_stage(1309)
        assert disputes(fresh)==two
        set_stage(1310)
        assert saved(page,key)==intent
        set_stage(1311)
        page.reload()
        set_stage(1312)
        expect(page.get_by_role('banner').get_by_text(actors['F']['email'],exact=True)).to_be_visible()
        set_stage(1313)
        denial_notice=exact_main_alert(page,'Published attendance unavailable for this account.')
        expect(denial_notice).to_have_count(1)
        set_stage(13130)
        expect(denial_notice).to_be_visible()
        set_stage(13131)
        expect(denial_notice).to_have_text('Published attendance unavailable for this account. Back to my attendance')
        set_stage(1314)
        expect(page.locator('#main-content').get_by_text(reason.strip(),exact=False)).to_have_count(0)
        set_stage(1315)
        expect(page.locator('#main-content').get_by_role('region',name='Original published result')).to_have_count(0)
        set_stage(13150)
        expect(page.locator('#main-content').get_by_role('region',name='Current effective result')).to_have_count(0)
        set_stage(13151)
        expect(page.locator('#main-content').get_by_role('heading',name='Synthetic Fresh',exact=True)).to_have_count(0)
        set_stage(13152)
        expect(page.locator('#main-content').get_by_role('heading',name='Checkpoint obligations and disputes')).to_have_count(0)
        set_stage(1316)
        rpc('F','get_my_effective_attendance_v1',event_args(fresh),'42501',diagnostic_base=1316)
        set_stage(1320)
        switch(sc,'S')
        page.reload()
        set_stage(1321)
        expect(page.get_by_role('banner').get_by_text(actors['S']['email'],exact=True)).to_be_visible()
        set_stage(1322)
        assert saved(page,key)==intent
        check(13,stale_dispatched=True,posts=1,unchanged=True,no_leak=True)
        set_stage(14000)
        recover=form(page,'Synthetic Fresh',1)
        expect(recover.get_by_role('button',name='Recover original dispute',exact=True)).to_be_enabled()
        set_stage(14001)
        recover.get_by_label('Recover this exact original request.',exact=True).check()
        assert saved(page,key)==intent
        replay_posts=[]
        replay_intents=[]
        def observe_replay(req):
            if action_request(req,fresh):
                replay_posts.append(True)
                try:
                    replay_intents.append(body_state(page,fresh,fc[0],reason))
                except Exception as exc:
                    callback_failed(14002,exc)
        page.on('request',observe_replay)
        try:
            set_stage(14003)
            recover.get_by_role('button',name='Recover original dispute',exact=True).click()
            set_stage(14004)
            verify_feedback(page,'Synthetic Fresh',1,'status','Backend confirmed the original submission receipt (exact replay). Reload to review its current history.',140040)
        finally:
            page.remove_listener('request',observe_replay)
        set_stage(14005)
        callback_ok()
        set_stage(14006)
        assert len(replay_posts)==1
        set_stage(14007)
        assert replay_intents==[intent]
        set_stage(14008)
        assert saved(page,key) is None
        set_stage(14009)
        assert disputes(fresh)==two
        set_stage(14010)
        assert receipt(fresh,fc[0],intent['request'],reason,14011)==positive
        check(14,posts=1,rows=2,exact_replay=True,storage_cleared=True)
        set_stage(15101)
        rpc('S','submit_attendance_dispute_v1',request_args(fresh,fc[0],uid(),reason),'23505',diagnostic_base=151010)
        set_stage(15102)
        rpc('S','submit_attendance_dispute_v1',request_args(fresh,fc[0],intent['request'],'Changed synthetic reason'),'23505',diagnostic_base=151020)
        set_stage(15103)
        assert disputes(fresh)==two
        check(15,conflicts=2,unchanged=True)
        set_stage(16101)
        token=rpc('H','list_event_disputes_v1',{**event_args(fresh),'p_limit':21,'p_offset':0})['authority_token']
        set_stage(161010)
        before_scans=scan_rows(fresh)
        decision_receipts=[]
        for index,(row,outcome) in enumerate(((positive,'APPROVED_EXCUSE'),(zero,'REJECTED'))):
            set_stage(161020+index*10)
            request=uid()
            result=rpc('H','decide_attendance_dispute_v1',{**event_args(fresh),'p_dispute_id':row['dispute_id'],'p_request_id':request,
                'p_expected_revision':1,'p_authority_token':token,'p_outcome':outcome,'p_reason':'Synthetic decision',
                'p_physical_evidence_examined':False,'p_escalation':False})
            set_stage(161021+index*10)
            assert result['replayed'] is False and result['dispute_id']==row['dispute_id'] and result['request_id']==request
            set_stage(161022+index*10)
            assert result['revision']==2 and result['status']==outcome and result['reviewer_id']==actors['H']['id'] and result['authority']=='head'
            set_stage(161023+index*10)
            assert result['reason']=='Synthetic decision' and result['physical_evidence_examined'] is False and result['escalation'] is False
            decision_receipts.append(result)
        set_stage(16103)
        page.reload();effective=own(fresh)['effective']
        set_stage(16104)
        assert effective=={'status':'INCOMPLETE','required_checkpoint_count':2,'satisfied_checkpoint_count':1,'excused_checkpoint_count':1,
            'reviewer_credited_checkpoint_count':0,'assessed_centavos':0,'revision':4}
        set_stage(16105)
        assert records(fresh)==fresh_rows
        set_stage(161050)
        assert disputes(fresh)==two
        set_stage(161051)
        assert scan_rows(fresh)==before_scans
        set_stage(161052)
        durable_decisions=decisions(fresh)
        assert len(durable_decisions)==2
        for index,(cp,result) in enumerate(zip((fc[0],fc[1]),decision_receipts)):
            set_stage(161060+index*10)
            row=next(x for x in durable_decisions if x['dispute_id']==result['dispute_id'])
            assert row['actor_id']==actors['H']['id'] and row['reviewer_student_id']==ids['H'] and row['authority_token']==token
            set_stage(161061+index*10)
            assert row['request_id']==result['request_id'] and row['revision']==result['revision'] and row['outcome']==result['status']
            set_stage(161062+index*10)
            assert row['reason']==result['reason'] and row['physical_evidence_examined']==result['physical_evidence_examined'] and row['decided_at']==result['decided_at']
            set_stage(161063+index*10)
            assert slots(own(fresh))[cp]['dispute']['decisions']==[{k:v for k,v in result.items() if k!='replayed'}]
        set_stage(16106)
        summary(page,'₱50.00 original assessment','₱0.00 effective assessment')
        set_stage(16107)
        expect(page.get_by_role('heading',name='Dispute: Approved excuse')).to_be_visible()
        set_stage(16108)
        expect(page.get_by_role('heading',name='Dispute: Rejected')).to_be_visible()
        set_stage(16109)
        expect(page.get_by_text('Decision · Approved excuse',exact=True)).to_be_visible()
        set_stage(16110)
        expect(page.get_by_text('Decision · Rejected',exact=True)).to_be_visible()
        check(16,decisions=2,revision=4,original_centavos=5000,effective_centavos=0)
        set_stage(1700)
        age(b_event)
        set_stage(17101)
        page.goto(route(b_event))
        set_stage(17102)
        summary(page,'₱75.00 original assessment','₱75.00 effective assessment')
        set_stage(17103)
        expect(page.get_by_text('Administrative status: Not locked.',exact=True)).to_be_visible()
        target=prepare_form(page,'Synthetic Aged',1,reason,1710)
        aged_posts=[]
        def observe_aged(req):
            if action_request(req,b_event):
                aged_posts.append(True)
        page.on('request',observe_aged)
        try:
            set_stage(1714)
            click_new(target)
            set_stage(17104)
            verify_feedback(page,'Synthetic Aged',1,'alert',"The Backend's dispute deadline has elapsed.",17150)
        finally:
            page.remove_listener('request',observe_aged)
        set_stage(17153)
        assert len(aged_posts)==1
        set_stage(17105)
        rpc('S','submit_attendance_dispute_v1',request_args(b_event,bc[1],uid(),reason),'55000','Dispute deadline elapsed',diagnostic_base=171050)
        set_stage(17106)
        assert disputes(b_event)==[]
        set_stage(171060)
        assert records(b_event)==aged_rows
        check(17,artificial_clock=True,deadline_denied=True,rows=0)
        args=event_args(b_event)
        set_stage(18101)
        rpc('S','lock_event_attendance_v1',{**args,'p_request_id':uid(),'p_reason':'Synthetic denied lock'},'42501',diagnostic_base=181010)
        set_stage(18102)
        lock_request=uid()
        lock_receipt=rpc('H','lock_event_attendance_v1',{**args,'p_request_id':lock_request,'p_reason':'Synthetic administrative resolution'})
        set_stage(181020)
        assert lock_receipt['event_id']==b_event and lock_receipt['actor_id']==actors['H']['id'] and lock_receipt['request_id']==lock_request and lock_receipt['replayed'] is False
        set_stage(181021)
        assert lock_receipt['reason']=='Synthetic administrative resolution' and lock_receipt['authority_token'].startswith('head:')
        set_stage(18103)
        lock=rpc('S','get_event_administrative_lock_v1',args)
        set_stage(18104)
        assert lock['status']=='LOCKED'
        set_stage(181040)
        assert db("select count(*) from "+P+"a43_locks where event_id="+eq_id(b_event))=='1'
        set_stage(181041)
        assert data("select to_jsonb(l) from "+P+"a43_locks l where event_id="+eq_id(b_event))=={k:v for k,v in lock_receipt.items() if k!='replayed'}
        set_stage(181042)
        assert lock['locked_at']==lock_receipt['locked_at'] and lock['dispute_deadline']==aged['publication']['dispute_deadline']
        set_stage(181043)
        assert datetime.fromisoformat(lock['locked_at'])>=datetime.fromisoformat(lock['dispute_deadline'])
        set_stage(181044)
        assert snapshot(b_event)['audit']==aged_original['audit']
        set_stage(18105)
        page.reload()
        set_stage(18106)
        expect(page.get_by_text('Capture state: FINALIZED',exact=True)).to_be_visible()
        set_stage(18107)
        expect(page.get_by_text('Administrative status: Locked',exact=False)).to_be_visible()
        set_stage(18108)
        expect(page.get_by_role('button',name='Submit dispute')).to_have_count(0)
        set_stage(18109)
        rpc('S','submit_attendance_dispute_v1',request_args(b_event,bc[0],uid(),reason),'55000',diagnostic_base=181090)
        set_stage(18110)
        assert disputes(b_event)==[]
        check(18,artificial_clock=True,locked=True,finalized=True,denied=True)
        set_stage(19101)
        initial_settlement=settlement(b_event)
        assert initial_settlement['status']=='OUTSTANDING'
        set_stage(191010)
        assert initial_settlement['assessed_centavos']==7500 and initial_settlement['outstanding_centavos']==7500 and initial_settlement['recorded_centavos']==0 and initial_settlement['history']==[]
        set_stage(19102)
        expect(page.get_by_text('Outstanding assessment',exact=True)).to_be_visible()
        set_stage(19103)
        n=now(); start=(n-timedelta(minutes=5)).isoformat(); end=(n+timedelta(hours=1)).isoformat()
        set_stage(19104)
        prior=rpc('A','get_clearance_season_v1')
        set_stage(19105)
        season=rpc('A','set_clearance_season_v1',{'p_action':'open','p_starts_at':start,'p_ends_at':end,
            'p_expected_revision':int(prior['revision']),'p_request_id':uid(),'p_reason':'Synthetic season'})
        set_stage(19106)
        scope=rpc('H','get_clearance_schedule_v1',{'p_organization_id':org})
        set_stage(19107)
        rpc('H','set_clearance_schedule_v1',{'p_organization_id':org,'p_season_id':season['season_id'],'p_starts_at':start,'p_ends_at':end,
            'p_expected_season_revision':int(season['revision']),'p_expected_schedule_revision':int(scope['schedule_revision']),
            'p_expected_head_revision':int(scope['head_revision']),'p_request_id':uid(),'p_reason':'Synthetic schedule'})
        set_stage(19108)
        scope=rpc('H','get_clearance_schedule_v1',{'p_organization_id':org})
        fence={'p_season_id':scope['season']['season_id'],'p_expected_season_revision':int(scope['season']['revision']),
               'p_expected_schedule_revision':int(scope['schedule_revision'])}
        set_stage(19109)
        admin=settlement(b_event,actor='H',student=ids['S'])
        set_stage(19110)
        token=admin['authority_token'];assert token=='head:'+scope['head_revision']
        def write_settlement(action,amount,reversed_revision,why):
            base=191110 if action=='record' else 211010
            set_stage(base)
            current=settlement(b_event,actor='H',student=ids['S'])
            request=uid()
            reference='Synthetic reference' if action=='record' else None
            set_stage(base+1)
            result=rpc('H','write_attendance_settlement_v1',{**args,**fence,'p_student_id':ids['S'],'p_action':action,'p_amount_centavos':amount,
                'p_external_reference':reference,'p_reversed_revision':reversed_revision,'p_reason':why,
                'p_expected_assessment_revision':current['assessment_revision'],'p_expected_settlement_revision':int(current['settlement_revision']),
                'p_authority_token':current['authority_token'],'p_request_id':request})
            set_stage(base+2)
            assert result['event_id']==b_event and result['student_id']==ids['S'] and result['organization_id']==org and result['request_id']==request
            set_stage(base+3)
            assert result['action']==action and result['revision']==str(int(current['settlement_revision'])+1) and result['assessment_revision']==current['assessment_revision']
            set_stage(base+4)
            assert result['authority_token']==current['authority_token'] and result['season_id']==fence['p_season_id'] and result['season_revision']==str(fence['p_expected_season_revision']) and result['schedule_revision']==str(fence['p_expected_schedule_revision'])
            set_stage(base+5)
            assert result['reversed_revision']==(str(reversed_revision) if reversed_revision is not None else None) and result['external_reference']==reference and result['reason']==why
            return result
        def correct(cp):
            base=201011 if cp==bc[1] else 211080
            set_stage(base)
            current=own(b_event)
            request=uid()
            set_stage(base+1)
            result=rpc('H','correct_locked_attendance_v1',{**args,**fence,'p_student_id':ids['S'],'p_checkpoint_id':cp,'p_disposition':'excused',
                'p_expected_head_revision':int(scope['head_revision']),'p_expected_effective_revision':current['effective']['revision'],
                'p_request_id':request,'p_reason':'Synthetic documented clearance'})
            set_stage(base+2)
            assert result['event_id']==b_event and result['student_id']==ids['S'] and result['organization_id']==org and result['checkpoint_id']==cp and result['request_id']==request
            set_stage(base+3)
            assert result['head_revision']==scope['head_revision'] and result['season_id']==fence['p_season_id'] and result['season_revision']==str(fence['p_expected_season_revision']) and result['schedule_revision']==str(fence['p_expected_schedule_revision'])
            set_stage(base+4)
            assert result['before_revision']==current['effective']['revision'] and result['reason']=='Synthetic documented clearance'
            return result
        set_stage(19113)
        record_receipt=write_settlement('record',7500,None,None)
        set_stage(19114)
        stored=settlement_rows(b_event)
        set_stage(19115)
        assert len(stored)==1 and stored[0]['amount_centavos']==7500 and stored[0]['action']=='record'
        set_stage(191150)
        assert record_receipt['replayed'] is False and record_receipt['actor_id']==actors['H']['id'] and stored[0]['actor_student_id']==ids['H']
        set_stage(191151)
        assert row_wire(stored[0],'actor_student_id',('revision','reversed_revision','season_revision','schedule_revision'))=={k:v for k,v in record_receipt.items() if k!='replayed'}
        set_stage(19116)
        paid=settlement(b_event)
        set_stage(19117)
        assert paid['status']=='PAID' and paid['recorded_centavos']==7500 and paid['outstanding_centavos']==0 and paid['authority_token'] is None
        set_stage(191170)
        assert paid['active_receipt']==paid['history'][0]=={k:v for k,v in record_receipt.items() if k!='replayed'} and len(paid['history'])==1
        set_stage(19118)
        page.reload()
        set_stage(19119)
        expect(page.get_by_text('Full settlement recorded',exact=True)).to_be_visible()
        set_stage(19120)
        expect(page.get_by_text('Revision 1 · Recorded · ₱75.00',exact=True)).to_be_visible()
        check(19,artificial_clock=True,recorded_centavos=7500,history_count=1)
        set_stage(20101)
        aged_scans=scan_rows(b_event)
        set_stage(201010)
        correction_one=correct(bc[1])
        set_stage(20102)
        assert records(b_event)==aged_rows
        set_stage(201020)
        assert settlement_rows(b_event)==stored
        set_stage(201021)
        assert scan_rows(b_event)==aged_scans
        set_stage(201022)
        first_corrections=correction_rows(b_event)
        assert len(first_corrections)==1
        set_stage(201023)
        assert correction_one['replayed'] is False and correction_one['actor_id']==actors['H']['id'] and first_corrections[0]['reviewer_student_id']==ids['H']
        set_stage(201024)
        assert row_wire(first_corrections[0],'reviewer_student_id',('season_revision','schedule_revision','head_revision'))=={k:v for k,v in correction_one.items() if k!='replayed'}
        set_stage(201025)
        assert correction_one['checkpoint_id']==bc[1] and correction_one['prior_disposition']=='missed' and correction_one['new_disposition']=='excused' and correction_one['before_assessed_centavos']==7500 and correction_one['after_assessed_centavos']==5000 and correction_one['before_revision']==0 and correction_one['after_revision']==1
        set_stage(201026)
        assert rpc('S','get_clearance_corrections_v1',{**args,'p_student_id':ids['S']})==[{k:v for k,v in correction_one.items() if k!='replayed'}]
        set_stage(20103)
        excess=settlement(b_event)
        set_stage(201030)
        assert excess['status']=='EXCESS_REQUIRES_RECONCILIATION'
        set_stage(201031)
        assert excess['assessed_centavos']==5000 and excess['recorded_centavos']==7500 and excess['outstanding_centavos']==0 and excess['excess_centavos']==2500 and excess['assessment_revision']==1
        set_stage(20104)
        assert excess['active_receipt']==paid['active_receipt']
        set_stage(20105)
        page.reload()
        set_stage(20106)
        summary(page,'₱75.00 original assessment','₱50.00 effective assessment')
        set_stage(20107)
        expect(page.get_by_text('Excess requires reconciliation',exact=True)).to_be_visible()
        set_stage(20108)
        expect(page.get_by_text('A clearance correction is reflected in the effective result.',exact=True)).to_be_visible()
        check(20,artificial_clock=True,assessment_centavos=5000,excess_centavos=2500,revision=1)
        set_stage(21101)
        reversal_receipt=write_settlement('reverse',None,1,'Synthetic reversal')
        set_stage(21102)
        reversed_rows=settlement_rows(b_event)
        set_stage(21103)
        assert len(reversed_rows)==2
        set_stage(211030)
        assert reversed_rows[0]==stored[0]
        set_stage(211031)
        assert reversed_rows[1]['reversed_revision']==1 and reversed_rows[1]['action']=='reverse' and reversed_rows[1]['amount_centavos']==7500
        set_stage(211032)
        assert reversal_receipt['replayed'] is False and reversal_receipt['actor_id']==actors['H']['id'] and reversed_rows[1]['actor_student_id']==ids['H']
        set_stage(211033)
        assert row_wire(reversed_rows[1],'actor_student_id',('revision','reversed_revision','season_revision','schedule_revision'))=={k:v for k,v in reversal_receipt.items() if k!='replayed'}
        set_stage(21104)
        outstanding=settlement(b_event)
        set_stage(211040)
        assert outstanding['status']=='OUTSTANDING' and outstanding['outstanding_centavos']==5000 and outstanding['recorded_centavos']==0
        set_stage(211041)
        assert outstanding['active_receipt'] is None and outstanding['history']==[{k:v for k,v in x.items() if k!='replayed'} for x in (reversal_receipt,record_receipt)]
        set_stage(21105)
        page.reload()
        set_stage(21106)
        expect(page.get_by_text('Outstanding assessment',exact=True)).to_be_visible()
        set_stage(21107)
        expect(page.get_by_text('Revision 2 · Reversed (not a refund) · ₱75.00',exact=True)).to_be_visible()
        set_stage(21108)
        correction_two=correct(bc[0])
        set_stage(21109)
        zero_due=settlement(b_event)
        set_stage(211090)
        assert zero_due['status']=='NO_PAYMENT_REQUIRED' and zero_due['assessment_revision']==2 and zero_due['assessed_centavos']==0
        set_stage(211091)
        assert zero_due['recorded_centavos']==zero_due['outstanding_centavos']==zero_due['excess_centavos']==0
        set_stage(21110)
        assert own(b_event)['effective']['status']=='NOT_REQUIRED'
        set_stage(211100)
        assert records(b_event)==aged_rows
        set_stage(211101)
        assert settlement_rows(b_event)==reversed_rows
        set_stage(211102)
        assert scan_rows(b_event)==aged_scans
        set_stage(211103)
        all_corrections=correction_rows(b_event)
        assert len(all_corrections)==2 and first_corrections[0] in all_corrections
        set_stage(211104)
        second=next(x for x in all_corrections if x['checkpoint_id']==bc[0])
        assert correction_two['replayed'] is False and second['reviewer_student_id']==ids['H'] and correction_two['actor_id']==actors['H']['id']
        set_stage(211105)
        assert row_wire(second,'reviewer_student_id',('season_revision','schedule_revision','head_revision'))=={k:v for k,v in correction_two.items() if k!='replayed'}
        set_stage(211106)
        assert correction_two['prior_disposition']=='missed' and correction_two['new_disposition']=='excused' and correction_two['before_assessed_centavos']==5000 and correction_two['after_assessed_centavos']==0 and correction_two['before_revision']==1 and correction_two['after_revision']==2
        set_stage(211107)
        assert rpc('S','get_clearance_corrections_v1',{**args,'p_student_id':ids['S']})==[{k:v for k,v in x.items() if k!='replayed'} for x in (correction_one,correction_two)]
        set_stage(211108)
        assert zero_due['active_receipt'] is None and zero_due['history']==[{k:v for k,v in x.items() if k!='replayed'} for x in (reversal_receipt,record_receipt)]
        set_stage(21111)
        older=settlement(b_event,before=2)
        assert [x['revision'] for x in older['history']]==['1']
        set_stage(211110)
        assert older['history']==[{k:v for k,v in record_receipt.items() if k!='replayed'}]
        set_stage(21112)
        page.reload()
        set_stage(21113)
        expect(page.get_by_text('No payment required',exact=True)).to_be_visible()
        set_stage(21114)
        page.goto(route(b_event)+'?before=2')
        set_stage(21115)
        expect(page.get_by_text('Revision 1 · Recorded · ₱75.00',exact=True)).to_be_visible()
        set_stage(21116)
        expect(page.get_by_text('Revision 2 · Reversed (not a refund) · ₱75.00',exact=True)).to_have_count(0)
        # Leave the aged event before restoring; only inspect restoration thereafter.
        set_stage(21117)
        page.goto(route(fresh))
        set_stage(21118)
        restoration_ok=restore_clock(b_event)
        set_stage(21119)
        assert restoration_ok is True
        check(21,artificial_clock=True,history_count=2,assessment_centavos=0,restored=restoration_ok)
        # S22 receipts are from the actual pre-mutation renders above, plus the
        # complete observed browser exception/network boundary.
        set_stage(2200)
        assert layout==[1280,390]
        set_stage(2201)
        assert not errors
        set_stage(2202)
        assert not unexpected
        set_stage(2203)
        browser.close()
        set_stage(2204)
        assert not errors and not unexpected
        set_stage(2205)
        assert not network['overflow']
        set_stage(2206)
        assert not network['observer_error']
        set_stage(2208)
        assert not correlation.error and not correlation.overflow
        check(22,desktop_width=1280,compact_width=390,overflow=False,keyboard=True,exceptions=0)
except BaseException as exc:
    failure=True
    # Fixed numeric substage and exception enum only. Never print private assertion output.
    kind=exception_kind(exc)
    if callback_failure is not None:
        substage,kind=callback_failure
    if stage<=22:
        observed={'substage':substage,'exception_kind':kind}
        # Read-only failure evidence, even if UI delivery/transport failed.
        # A row count is not a confirmed receipt; retain the original failure.
        if stage in (10,12,13,14,17):
            try:
                failed_event=b_event if stage==17 else fresh
                observed['rows']=len(disputes(failed_event))
                if stage==12:
                    observed['forwarded_posts']=forwarded
            except Exception:
                pass
        report[stage-1]={'scenario':names[stage-1],'result':'FAIL','observed':observed}
finally:
    if aged_original is not None and restoration_ok is not True:
        try:
            restoration_ok=restore_clock(b_event)
        except BaseException:
            restoration_ok=False;failure=True
        # Keep the original failure stage and separately record restoration.
        if stage<=22:
            report[stage-1]['observed']['clock_restored']=restoration_ok
    # Keep original scenario/failure receipts. S22 carries the bounded
    # network summary even when an earlier scenario stopped the matrix.
    network['unexpected_count']=min(len(unexpected),65535)
    network['correlation']=correlation.snapshot(network['events'],report[9]['result']=='PASS')
    if not failure and stage==23 and (unexpected or network['overflow'] or network['observer_error']
                                     or correlation.error or correlation.overflow):
        # Do not serialize PASS with contradictory late observations. No new
        # browser activity or waits; the original network predicate is unchanged.
        failure=True
        report[21]['result']='FAIL'
        report[21]['observed'].update(
            substage=2207 if unexpected else (2205 if network['overflow'] else (2206 if network['observer_error'] else 2208)),
            exception_kind=1)
    report[21]['observed']['network']=network
    (out/'results.json').write_text(json.dumps(report),encoding='utf8')
if failure or stage!=23:
    raise SystemExit(1)
