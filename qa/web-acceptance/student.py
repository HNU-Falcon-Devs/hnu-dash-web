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
from uuid import UUID, uuid4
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

def correction_rows(e):
    return data("select coalesce(jsonb_agg(to_jsonb(x) order by checkpoint_id),'[]'::jsonb) from "+P+"a43_corrections x where event_id="+eq_id(e)+" and student_id="+quote(ids['S']))

def receipt(e,cp,request,why):
    found=[d for d in disputes(e) if d['checkpoint_id']==cp and d['student_id']==ids['S']]
    assert len(found)==1
    d=found[0]
    assert d['event_id']==e and d['actor_id']==actors['S']['id'] and d['request_id']==request and d['reason']==why
    projected=slots(own(e))[cp]['dispute']
    assert projected['dispute_id']==d['dispute_id'] and projected['request_id']==request and projected['reason']==why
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

def prepare_form(page,title,index,why):
    target=form(page,title,index)
    expect(target.get_by_role('button',name='Submit dispute',exact=True)).to_be_enabled()
    target.get_by_label('Reason',exact=True).fill(why)
    target.get_by_label('I reviewed this original missed checkpoint and confirm this dispute.').check()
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

def interrupted_signal(signum,frame):
    raise SystemExit(128+signum)

signal.signal(signal.SIGTERM,interrupted_signal)
signal.signal(signal.SIGINT,interrupted_signal)

failure=False
restoration_ok=None
b_event=None
contexts=[]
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
        unexpected=[]
        expected_loss=set()
        def context(actor=None,viewport=None,scheme='light'):
            c=browser.new_context(service_workers='block',viewport=viewport or {'width':1280,'height':900},color_scheme=scheme)
            contexts.append(c)
            c.route('**/*',lambda r:r.continue_() if any(r.request.url.startswith(x+'/') for x in (app,api)) else r.abort())
            if actor: c.add_cookies(actors[actor]['cookies'])
            q=c.new_page()
            q.set_default_timeout(8000)
            q.on('pageerror',lambda _:errors.append(True))
            def failed(req):
                # Navigation cancellation and the one deliberate response loss
                # are distinguished from unexpected mutation failures.
                if req.method=='POST' and req.url not in expected_loss:
                    unexpected.append(True)
            q.on('requestfailed',failed)
            q.on('response',lambda response:unexpected.append(True) if response.status>=500 else None)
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
        expect(page.get_by_role('link',name='View my published attendance')).to_be_visible()
        page.get_by_role('link',name='View my published attendance').click()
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
        expect(head.get_by_role('link',name='Synthetic Student QA',exact=True)).to_be_visible()
        set_stage(203)
        expect(head.get_by_role('link',name='View my published attendance')).to_be_visible()
        head.get_by_role('link',name='View my published attendance').click()
        assert_list(head,fresh,b_event)
        set_stage(204)
        head.goto(route(fresh))
        set_stage(205)
        expect(head.get_by_text('Synthetic Student QA · Officer participant',exact=True)).to_be_visible()
        set_stage(206)
        assert own(fresh,'H')['original']['category']=='officer' and own(fresh,'H')['original']['required_checkpoint_count']==0
        set_stage(207)
        head.goto(app+'/')
        head.get_by_role('link',name='Synthetic Student QA',exact=True).click()
        set_stage(208)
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
        links=page.get_by_role('list',name='Your published attendance').get_by_role('heading').get_by_role('link')
        set_stage(222)
        projected=listing()
        set_stage(223)
        assert [x['original']['event_id'] for x in projected]==[b_event,fresh]
        set_stage(224)
        assert links.count()==2 and links.nth(0).get_attribute('href')=='/attendance/'+b_event and links.nth(1).get_attribute('href')=='/attendance/'+fresh
        set_stage(225)
        page.goto(app+'/attendance?offset=20')
        set_stage(226)
        expect(page.get_by_text('No records on this page.',exact=False)).to_be_visible()
        set_stage(227)
        assert listing(offset=20)==[]
        set_stage(228)
        page.goto(app+'/attendance?offset=1');expect(page.get_by_role('alert')).to_contain_text('Invalid attendance page')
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
                expect(q.get_by_role('dialog',name='Mobile navigation')).to_be_visible()
                set_stage(layout_base+18)
                q.keyboard.press('Escape')
                set_stage(layout_base+19)
                expect(q.get_by_role('dialog',name='Mobile navigation')).to_have_count(0)
                set_stage(layout_base+20)
                expect(menu).to_be_focused()
            layout.append(width)
            lc.close()
        check(9,unlocked=True,settlement_denied=True)
        # Normal submission: capture stored UUID before dispatch privately; count actual POST.
        zero_posts=[]
        def observe_zero(req):
            if action_request(req,fresh): zero_posts.append(body_state(page,fresh,fc[1],other_reason))
        page.on('request',observe_zero)
        target=prepare_form(page,'Synthetic Fresh',2,other_reason)
        click_new(target)
        expect(page.get_by_role('status').filter(has_text='Backend confirmed your submission')).to_be_visible()
        page.remove_listener('request',observe_zero)
        d=disputes(fresh); assert len(d)==1
        assert len(zero_posts)==1
        zero=receipt(fresh,fc[1],zero_posts[0]['request'],other_reason)
        assert len(zero_posts)==1 and saved(page,storage_key(fresh,fc[1])) is None
        page.reload();expect(page.get_by_role('heading',name='Dispute: Submitted')).to_be_visible()
        assert own(fresh)['effective']['assessed_centavos']==5000 and own(fresh)['effective']['revision']==1
        check(10,posts=1,rows=1,revision=1,assessment_centavos=5000)
        for cp,index in ((fc[2],3),(fc[3],4)):
            expect(form(page,'Synthetic Fresh',index)).to_have_count(0)
            rpc('S','submit_attendance_dispute_v1',request_args(fresh,cp,uid(),reason),'42501')
        rpc('F','submit_attendance_dispute_v1',request_args(fresh,fc[0],uid(),reason),'42501')
        assert disputes(fresh)==d
        check(11,denials=3,unchanged=True)
        key=storage_key(fresh,fc[0]); interrupted=[]
        def intercept(r):
            if not action_request(r.request,fresh):
                r.fallback();return
            if interrupted:
                interrupted.append(False)
                r.abort()
                return
            interrupted.append(1)
            intent=body_state(page,fresh,fc[0],reason)
            # No request body or returned response is logged or retained.
            response=r.fetch(max_retries=0,max_redirects=0,timeout=20000)
            assert response.ok
            interrupted.append(intent)
            r.abort()
        # Register only on exact page endpoint; allow one forwarded POST.
        expected_loss.add(route(fresh))
        page.route(route(fresh),intercept)
        target=prepare_form(page,'Synthetic Fresh',1,reason);click_new(target)
        expect(page.get_by_role('alert').filter(has_text='Outcome unavailable')).to_be_visible(timeout=25000)
        page.unroute(route(fresh),intercept); expected_loss.remove(route(fresh))
        assert len(interrupted)==2
        intent=interrupted[1]
        assert saved(page,key)==intent
        positive=receipt(fresh,fc[0],intent['request'],reason)
        two=disputes(fresh);assert len(two)==2
        check(12,forwarded_posts=1,rows=2,retained_exact=True)
        page.reload()
        recover=form(page,'Synthetic Fresh',1)
        expect(recover.get_by_role('button',name='Recover original dispute')).to_be_enabled()
        switch(sc,'F')
        stale_posts=[]
        def observe_stale(req):
            if action_request(req,fresh): stale_posts.append(True)
        page.on('request',observe_stale)
        recover.get_by_label('Recover this exact original request.').check()
        recover.get_by_role('button',name='Recover original dispute').click()
        expect(page.get_by_role('alert').filter(has_text='original intent remains retained')).to_be_visible()
        page.remove_listener('request',observe_stale)
        assert len(stale_posts)==1 and disputes(fresh)==two and saved(page,key)==intent
        page.reload();expect(page.get_by_role('alert')).to_contain_text('Published attendance unavailable for this account')
        expect(page.get_by_text(reason.strip(),exact=False)).to_have_count(0)
        switch(sc,'S');page.reload()
        assert saved(page,key)==intent
        check(13,stale_dispatched=True,posts=1,unchanged=True,no_leak=True)
        recover=form(page,'Synthetic Fresh',1)
        expect(recover.get_by_role('button',name='Recover original dispute')).to_be_enabled()
        recover.get_by_label('Recover this exact original request.').check()
        replay_posts=[]
        def observe_replay(req):
            if action_request(req,fresh): replay_posts.append(True)
        page.on('request',observe_replay)
        recover.get_by_role('button',name='Recover original dispute').click()
        expect(page.get_by_role('status').filter(has_text='Backend confirmed the original submission receipt (exact replay)')).to_be_visible()
        page.remove_listener('request',observe_replay)
        assert len(replay_posts)==1 and saved(page,key) is None and disputes(fresh)==two
        assert receipt(fresh,fc[0],intent['request'],reason)==positive
        check(14,posts=1,rows=2,exact_replay=True,storage_cleared=True)
        rpc('S','submit_attendance_dispute_v1',request_args(fresh,fc[0],uid(),reason),'23505')
        rpc('S','submit_attendance_dispute_v1',request_args(fresh,fc[0],intent['request'],'Changed synthetic reason'),'23505')
        assert disputes(fresh)==two
        check(15,conflicts=2,unchanged=True)
        token=rpc('H','list_event_disputes_v1',{**event_args(fresh),'p_limit':21,'p_offset':0})['authority_token']
        for row,outcome in ((positive,'APPROVED_EXCUSE'),(zero,'REJECTED')):
            rpc('H','decide_attendance_dispute_v1',{**event_args(fresh),'p_dispute_id':row['dispute_id'],'p_request_id':uid(),
                'p_expected_revision':1,'p_authority_token':token,'p_outcome':outcome,'p_reason':'Synthetic decision',
                'p_physical_evidence_examined':False,'p_escalation':False})
        page.reload();effective=own(fresh)['effective']
        assert effective=={'status':'INCOMPLETE','required_checkpoint_count':2,'satisfied_checkpoint_count':1,'excused_checkpoint_count':1,
            'reviewer_credited_checkpoint_count':0,'assessed_centavos':0,'revision':4}
        assert records(fresh)==fresh_rows and disputes(fresh)==two and len(decisions(fresh))==2
        summary(page,'₱50.00 original assessment','₱0.00 effective assessment')
        expect(page.get_by_role('heading',name='Dispute: Approved excuse')).to_be_visible()
        expect(page.get_by_role('heading',name='Dispute: Rejected')).to_be_visible()
        expect(page.get_by_text('Decision · Approved excuse',exact=True)).to_be_visible()
        expect(page.get_by_text('Decision · Rejected',exact=True)).to_be_visible()
        check(16,decisions=2,revision=4,original_centavos=5000,effective_centavos=0)
        set_stage(1);age(b_event)
        set_stage(2);page.goto(route(b_event))
        summary(page,'₱75.00 original assessment','₱75.00 effective assessment')
        expect(page.get_by_text('Administrative status: Not locked.',exact=True)).to_be_visible()
        target=prepare_form(page,'Synthetic Aged',1,reason);click_new(target)
        expect(page.get_by_role('alert').filter(has_text="The Backend's dispute deadline has elapsed.")).to_be_visible()
        rpc('S','submit_attendance_dispute_v1',request_args(b_event,bc[1],uid(),reason),'55000','Dispute deadline elapsed')
        assert disputes(b_event)==[] and records(b_event)==aged_rows
        check(17,artificial_clock=True,deadline_denied=True,rows=0)
        args=event_args(b_event)
        rpc('S','lock_event_attendance_v1',{**args,'p_request_id':uid(),'p_reason':'Synthetic denied lock'},'42501')
        rpc('H','lock_event_attendance_v1',{**args,'p_request_id':uid(),'p_reason':'Synthetic administrative resolution'})
        lock=rpc('S','get_event_administrative_lock_v1',args)
        assert lock['status']=='LOCKED' and db("select count(*) from "+P+"a43_locks where event_id="+eq_id(b_event))=='1'
        page.reload();expect(page.get_by_text('Capture state: FINALIZED',exact=True)).to_be_visible()
        expect(page.get_by_text('Administrative status: Locked',exact=False)).to_be_visible()
        expect(page.get_by_role('button',name='Submit dispute')).to_have_count(0)
        rpc('S','submit_attendance_dispute_v1',request_args(b_event,bc[0],uid(),reason),'55000')
        assert disputes(b_event)==[]
        check(18,artificial_clock=True,locked=True,finalized=True,denied=True)
        assert settlement(b_event)['status']=='OUTSTANDING'
        expect(page.get_by_text('Outstanding assessment',exact=True)).to_be_visible()
        n=now(); start=(n-timedelta(minutes=5)).isoformat(); end=(n+timedelta(hours=1)).isoformat()
        prior=rpc('A','get_clearance_season_v1')
        season=rpc('A','set_clearance_season_v1',{'p_action':'open','p_starts_at':start,'p_ends_at':end,
            'p_expected_revision':int(prior['revision']),'p_request_id':uid(),'p_reason':'Synthetic season'})
        scope=rpc('H','get_clearance_schedule_v1',{'p_organization_id':org})
        rpc('H','set_clearance_schedule_v1',{'p_organization_id':org,'p_season_id':season['season_id'],'p_starts_at':start,'p_ends_at':end,
            'p_expected_season_revision':int(season['revision']),'p_expected_schedule_revision':int(scope['schedule_revision']),
            'p_expected_head_revision':int(scope['head_revision']),'p_request_id':uid(),'p_reason':'Synthetic schedule'})
        scope=rpc('H','get_clearance_schedule_v1',{'p_organization_id':org})
        fence={'p_season_id':scope['season']['season_id'],'p_expected_season_revision':int(scope['season']['revision']),
               'p_expected_schedule_revision':int(scope['schedule_revision'])}
        admin=settlement(b_event,actor='H',student=ids['S'])
        token=admin['authority_token'];assert token=='head:'+scope['head_revision']
        def write_settlement(action,amount,reversed_revision,why):
            current=settlement(b_event,actor='H',student=ids['S'])
            return rpc('H','write_attendance_settlement_v1',{**args,**fence,'p_student_id':ids['S'],'p_action':action,'p_amount_centavos':amount,
                'p_external_reference':'Synthetic reference' if action=='record' else None,'p_reversed_revision':reversed_revision,'p_reason':why,
                'p_expected_assessment_revision':current['assessment_revision'],'p_expected_settlement_revision':int(current['settlement_revision']),
                'p_authority_token':current['authority_token'],'p_request_id':uid()})
        def correct(cp):
            current=own(b_event)
            return rpc('H','correct_locked_attendance_v1',{**args,**fence,'p_student_id':ids['S'],'p_checkpoint_id':cp,'p_disposition':'excused',
                'p_expected_head_revision':int(scope['head_revision']),'p_expected_effective_revision':current['effective']['revision'],
                'p_request_id':uid(),'p_reason':'Synthetic documented clearance'})
        write_settlement('record',7500,None,None)
        stored=settlement_rows(b_event)
        assert len(stored)==1 and stored[0]['amount_centavos']==7500 and stored[0]['action']=='record'
        paid=settlement(b_event)
        assert paid['status']=='PAID' and paid['recorded_centavos']==7500 and paid['outstanding_centavos']==0 and paid['authority_token'] is None
        page.reload();expect(page.get_by_text('Full settlement recorded',exact=True)).to_be_visible()
        expect(page.get_by_text('Revision 1 · Recorded · ₱75.00',exact=True)).to_be_visible()
        check(19,artificial_clock=True,recorded_centavos=7500,history_count=1)
        correct(bc[1])
        assert records(b_event)==aged_rows and settlement_rows(b_event)==stored and len(correction_rows(b_event))==1
        excess=settlement(b_event);assert excess['status']=='EXCESS_REQUIRES_RECONCILIATION' and excess['assessed_centavos']==5000 and excess['excess_centavos']==2500 and excess['assessment_revision']==1
        assert excess['active_receipt']==paid['active_receipt']
        page.reload();summary(page,'₱75.00 original assessment','₱50.00 effective assessment')
        expect(page.get_by_text('Excess requires reconciliation',exact=True)).to_be_visible()
        expect(page.get_by_text('A clearance correction is reflected in the effective result.',exact=True)).to_be_visible()
        check(20,artificial_clock=True,assessment_centavos=5000,excess_centavos=2500,revision=1)
        write_settlement('reverse',None,1,'Synthetic reversal')
        reversed_rows=settlement_rows(b_event)
        assert len(reversed_rows)==2 and reversed_rows[0]==stored[0] and reversed_rows[1]['reversed_revision']==1 and reversed_rows[1]['action']=='reverse'
        outstanding=settlement(b_event);assert outstanding['status']=='OUTSTANDING' and outstanding['outstanding_centavos']==5000 and outstanding['recorded_centavos']==0
        page.reload();expect(page.get_by_text('Outstanding assessment',exact=True)).to_be_visible()
        expect(page.get_by_text('Revision 2 · Reversed (not a refund) · ₱75.00',exact=True)).to_be_visible()
        correct(bc[0])
        zero_due=settlement(b_event);assert zero_due['status']=='NO_PAYMENT_REQUIRED' and zero_due['assessment_revision']==2 and zero_due['assessed_centavos']==0
        assert own(b_event)['effective']['status']=='NOT_REQUIRED' and records(b_event)==aged_rows and settlement_rows(b_event)==reversed_rows and len(correction_rows(b_event))==2
        assert [x['revision'] for x in settlement(b_event,before=2)['history']]==['1']
        page.reload();expect(page.get_by_text('No payment required',exact=True)).to_be_visible()
        page.goto(route(b_event)+'?before=2')
        expect(page.get_by_text('Revision 1 · Recorded · ₱75.00',exact=True)).to_be_visible()
        expect(page.get_by_text('Revision 2 · Reversed (not a refund) · ₱75.00',exact=True)).to_have_count(0)
        # Leave the aged event before restoring; only inspect restoration thereafter.
        page.goto(route(fresh))
        restoration_ok=restore_clock(b_event)
        check(21,artificial_clock=True,history_count=2,assessment_centavos=0,restored=restoration_ok)
        # S22 receipts are from the actual pre-mutation renders above, plus the
        # complete observed browser exception/network boundary.
        assert layout==[1280,390] and not errors and not unexpected
        check(22,desktop_width=1280,compact_width=390,overflow=False,keyboard=True,exceptions=0)
        browser.close()
except BaseException as exc:
    failure=True
    # Fixed numeric substage and exception enum only. Never print private assertion output.
    kind={'AssertionError':1,'TimeoutError':2,'Error':3,'CalledProcessError':4,'HTTPError':5,'KeyError':6,'ValueError':7,'TimeoutExpired':8}.get(type(exc).__name__,9)
    if stage<=22:
        report[stage-1]={'scenario':names[stage-1],'result':'FAIL','observed':{'substage':substage,'exception_kind':kind}}
finally:
    if aged_original is not None and restoration_ok is not True:
        try:
            restoration_ok=restore_clock(b_event)
        except BaseException:
            restoration_ok=False;failure=True
        # Keep the original failure stage and separately record restoration.
        if stage<=22:
            report[stage-1]['observed']['clock_restored']=restoration_ok
    (out/'results.json').write_text(json.dumps(report),encoding='utf8')
if failure or stage!=23:
    raise SystemExit(1)
