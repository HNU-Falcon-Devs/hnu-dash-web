import json, os, pathlib, subprocess, re
from playwright.sync_api import sync_playwright, expect
out=pathlib.Path(os.environ['QA_OUT'])
sessions=json.loads((pathlib.Path(os.environ['QA_PRIVATE'])/'sessions.json').read_text())
app='http://127.0.0.1:3100'
api=os.environ['NEXT_PUBLIC_SUPABASE_URL']
org=sessions['org']
assert re.fullmatch(r'[0-9a-f-]{36}',org)
root=app+'/organizations/'+org+'/events'
title='Synthetic cloud A2 draft'
report=[]
def db(query):
    return subprocess.run(['docker','exec','-i','supabase_db_hnu-dash-backend','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input=query,text=True,capture_output=True,check=True,timeout=15).stdout.strip()
def check(label,condition,observed=None):
    if not condition: raise AssertionError(label)
    report.append({'scenario':label,'result':'PASS',**({'observed':observed} if observed is not None else {})})
    (out/'results.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report[-1]),flush=True)
def count_events():
    return db("select count(*) from public.events where organization_id='"+org+"';")
with sync_playwright() as p:
    browser=p.chromium.launch()
    print('Chromium',browser.version,flush=True)
    def actor(label):
        ctx=browser.new_context(service_workers='block',viewport={'width':1280,'height':900},color_scheme='light')
        ctx.route('**/*',lambda r:r.continue_() if any(r.request.url.startswith(x+'/') for x in [app,api]) else r.abort())
        ctx.add_cookies(sessions[label]['cookies'])
        return ctx
    stage='initial fixture'
    try:
        check('no preexisting event',count_events()=='0')
        with actor('head') as ctx:
            page=ctx.new_page()
            errors=[]
            page.on('pageerror',lambda e:errors.append('page exception'))
            stage='A2 draft creation UI'
            page.goto(root)
            expect(page.get_by_role('heading',name='Synthetic Cloud QA Organization — Events')).to_be_visible()
            form=page.get_by_role('form',name='Create A2 draft event')
            expect(form.get_by_role('button',name='Create A2 draft event')).to_be_enabled()
            form.get_by_label('Event title').fill(title)
            form.get_by_label('Starts (Philippine time)').fill('2040-01-01T09:00')
            form.get_by_label('Ends (Philippine time)').fill('2040-01-01T12:00')
            form.get_by_label('BSIT Year 1').check()
            form.get_by_role('button',name='Create A2 draft event').click()
            expect(form.get_by_role('status')).to_contain_text('Backend confirmed the original draft receipt',timeout=20000)
            stage='independent creation readback'
            raw=db("select json_build_object('id',e.id,'title',e.title,'state',e.state,'policy',e.policy_version,'frozen',e.roster_frozen_at,'audience',a.audience,'schedule',e.starts_at='2040-01-01T01:00:00Z'::timestamptz and e.ends_at='2040-01-01T04:00:00Z'::timestamptz) from public.events e join offline_b1_private.a2_events a on a.event_id=e.id where e.organization_id='"+org+"';")
            event=json.loads(raw)
            assert re.fullmatch(r'[0-9a-f-]{36}',event['id'])
            check('one persisted A2 draft with exact audience and Manila schedule',count_events()=='1' and event['title']==title and event['state']=='DRAFT' and event['policy']==2 and event['frozen'] is None and event['schedule'] is True and event['audience']=={'regular':{'mode':'selected','pairs':[{'program_code':'BSIT','year_level':1}]},'officer':{'mode':'disabled','pairs':[]}})
            stage='checkpoint configuration UI'
            stage='reload created event and locate management navigation'
            page.reload()
            nav=page.get_by_role('navigation',name=title+' management')
            stage='navigate to A2 checkpoints'
            nav.get_by_role('link',name='View checkpoints and edit draft').click()
            expect(page.get_by_role('heading',name=title+' — checkpoints')).to_be_visible()
            stage='locate checkpoint form'
            cp=page.get_by_role('form',name='Create checkpoint')
            expect(cp).to_be_visible()
            stage='fill checkpoint label and direction'
            cp.get_by_label('Label',exact=True).fill('Synthetic Morning IN')
            cp.get_by_label('Direction').select_option('IN')
            cp.get_by_label('Sort order').fill('1')
            stage='fill checkpoint Manila window'
            cp.get_by_label('Opens (Philippine time)').fill('2040-01-01T09:00')
            cp.get_by_label('Closes (Philippine time)').fill('2040-01-01T10:00')
            stage='select regular obligation and rate'
            cp.locator('select[name="regular_required"]').select_option('true')
            cp.locator('input[name="regular_rate_centavos"]').fill('5000')
            stage='confirm checkpoint setup'
            cp.get_by_label('I reviewed current setup and reconciled any earlier unconfirmed operation.').check()
            stage='submit actual checkpoint form'
            cp.get_by_role('button',name='Create checkpoint').click()
            stage='await authoritative checkpoint confirmation'
            expect(cp.get_by_role('status')).to_contain_text('Backend confirmed the operation',timeout=20000)
            stage='independent checkpoint readback'
            eid=event['id']
            check('one checkpoint with exact required rule and rate',db("select count(*)=1 and bool_and(c.label='Synthetic Morning IN' and c.direction='IN' and c.sort_order=1 and c.opens_at='2040-01-01T01:00:00Z'::timestamptz and c.closes_at='2040-01-01T02:00:00Z'::timestamptz and r.regular_required and r.regular_rate_centavos=5000 and not r.officer_required and r.officer_rate_centavos=0) from public.event_checkpoints c join offline_b1_private.a2_checkpoint_rules r on r.event_id=c.event_id and r.checkpoint_id=c.id where c.event_id='"+eid+"';")=='t')
            stage='reload and inspect checkpoint heading'
            page.reload()
            expect(page.get_by_role('heading',name='Synthetic Morning IN IN')).to_be_visible()
            check('Head reload shows persisted checkpoint',not errors)
        stage='ordinary direct route denial'
        with actor('ordinary') as ctx:
            page=ctx.new_page()
            page.goto(root+'/'+event['id']+'/checkpoints?policy=2&obligation=2')
            expect(page.get_by_text('Registered policy-2 event is unavailable or access is denied.',exact=False)).to_be_visible()
            expect(page.get_by_role('form',name='Create checkpoint')).to_have_count(0)
            expect(page.get_by_role('form',name='Save draft changes')).to_have_count(0)
            check('ordinary direct event route denied',count_events()=='1')
        stage='final readback'
        check('draft remains unfrozen and unopened',db("select count(*)=1 and bool_and(state='DRAFT' and roster_frozen_at is null) from public.events where organization_id='"+org+"';")=='t')
    except Exception as exc:
        report.append({'scenario':stage,'result':'FAIL','exception_type':type(exc).__name__})
        (out/'results.json').write_text(json.dumps(report,indent=2))
        print(json.dumps(report[-1]),flush=True)
        raise SystemExit(1)
    finally:
        browser.close()
assert len(report)==6 and all(r['result']=='PASS' for r in report), 'operational probe incomplete'


# W-I2.1: use real Auth-issued bearer tokens for the non-Web Staff operations
# and independent RPC denials. Never print request arguments or raw responses.
from datetime import datetime, timedelta
from uuid import uuid4
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
from urllib.error import HTTPError
life=json.loads((pathlib.Path(os.environ['QA_PRIVATE'])/'lifecycle-sessions.json').read_text())
life_org=life['org']
assert re.fullmatch(r'[0-9a-f-]{36}',life_org)
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

local_rpc=build_opener(ProxyHandler({}),NoRedirect())
def rpc(who,name,args,denial=None):
    req=Request(api+'/rest/v1/rpc/'+name,data=json.dumps(args).encode(),headers={
        'Content-Type':'application/json','apikey':os.environ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'],
        'Authorization':'Bearer '+who['accessToken']},method='POST')
    try:
        with local_rpc.open(req,timeout=15) as response:
            result=json.load(response)
    except HTTPError as exc:
        code=json.load(exc).get('code')
        if denial is not None and code==denial:
            return code
        raise AssertionError('unexpected RPC error classification') from None
    assert denial is None, 'expected RPC denial did not occur'
    return result

def uuid(value):
    assert re.fullmatch(r'[0-9a-f-]{36}',value)
    return value

def cfg(e):
    return json.loads(db("select json_build_object('grace_days',grace_days,'revision',revision::text) from offline_b1_private.a4_event_config where event_id='"+uuid(e)+"';"))

def frozen(e):
    return db("select roster_frozen_at is not null from public.events where id='"+uuid(e)+"';")=='t'

def setup_event(label):
    # Database server time, not a fixed future date, supports a genuine OPEN
    # interval and explicitly acknowledged early closure.
    now=datetime.fromisoformat(db('select clock_timestamp();').replace(' ','T'))
    starts=(now-timedelta(hours=1)).isoformat()
    ends=(now+timedelta(hours=1)).isoformat()
    receipt=rpc(life['head'],'create_event_obligations_v2',dict(
        p_organization_id=life_org,p_request_id=str(uuid4()),p_title=label,p_starts_at=starts,p_ends_at=ends,
        p_audience={'regular':{'mode':'selected','pairs':[{'program_code':'BSIT','year_level':1}]},'officer':{'mode':'disabled','pairs':[]}}))
    eid=uuid(receipt['event_id'])
    cp=str(uuid4())
    rpc(life['head'],'save_event_checkpoint_obligations_v2',dict(p_event_id=eid,p_checkpoint_id=cp,
        p_mode='create',p_label='Synthetic lifecycle IN',p_direction='IN',p_opens_at=starts,p_closes_at=ends,
        p_sort_order=1,p_regular_required=True,p_regular_rate_centavos=5000,p_officer_required=False,p_officer_rate_centavos=0))
    return eid

def route(e,part):
    return app+'/organizations/'+life_org+'/events/'+uuid(e)+'/'+part+'?policy=2&obligation=2'

def setup_confirm(form):
    form.locator('input[name="confirm_reconciled"]').check()

def explicit(page,label,reason=None,early=False):
    form=page.get_by_role('form',name=label,exact=True)
    expect(form).to_be_visible(timeout=20000)
    if reason is not None: form.get_by_label('Reason',exact=True).fill(reason)
    if early: form.locator('input[name="early"]').check()
    form.locator('input[name="explicit"]').check()
    form.get_by_role('button',name=label,exact=True).click()
    expect(page.get_by_role('region',name='Registered policy-2 organizer').get_by_role('status').filter(has_text='Backend confirmed operation; refreshed current evidence.')).to_be_visible(timeout=20000)

with sync_playwright() as p:
    browser=p.chromium.launch()
    def context(who):
        ctx=browser.new_context(service_workers='block',viewport={'width':1280,'height':900},color_scheme='light')
        ctx.route('**/*',lambda r:r.continue_() if any(r.request.url.startswith(x+'/') for x in [app,api]) else r.abort())
        ctx.add_cookies(who['cookies'])
        return ctx
    stage='G01 unenrolled unavailable'
    boundary='browser'
    try:
        with context(sessions['head']) as ctx:
            page=ctx.new_page()
            page.goto(root+'/'+uuid(event['id'])+'/checkpoints?policy=2&obligation=2')
            expect(page.get_by_text('Publication configuration is unavailable for this event or account. No configuration is assumed or editable.')).to_be_visible()
            expect(page.get_by_role('form',name='Save publication grace')).to_have_count(0)
            check(stage,db("select count(*) from offline_b1_private.a4_event_config where event_id='"+uuid(event['id'])+"';")=='0',{'enrolled':False,'editable':False})
        stage='G02 enrolled default'
        boundary='fixture'
        eid=setup_event('Synthetic W-I2.1 lifecycle')
        args={'p_event_id':eid}
        assert cfg(eid)=={'grace_days':7,'revision':'1'}
        boundary='browser'
        with context(life['head']) as ctx, context(life['head']) as old_ctx:
            page=ctx.new_page()
            stale=old_ctx.new_page()
            errors=[]
            page.on('pageerror',lambda e:errors.append('page exception'))
            stale.on('pageerror',lambda e:errors.append('page exception'))
            page.goto(route(eid,'checkpoints'))
            expect(page.get_by_text('Backend grace: 7 days · Revision 1')).to_be_visible()
            check(stage,rpc(life['head'],'get_event_publication_grace_v1',args)=={'event_id':eid,'grace_days':7,'revision':'1'},{'grace_days':7,'revision':'1'})
            stage='G05 stale preview denied'
            stale.goto(route(eid,'roster'))
            stale.get_by_role('button',name='Refresh obligation preview').click()
            expect(stale.get_by_text('Publication grace: 7 elapsed days · Revision 1')).to_be_visible()
            old_form=stale.get_by_role('form',name='Freeze obligations permanently')
            expect(old_form).to_be_visible()
            old_token=old_form.locator('input[name="preview_token"]').input_value()
            assert re.fullmatch(r'[0-9a-f]{64}',old_token)
            stage='G03 grace changed and persisted'
            form=page.get_by_role('form',name='Save publication grace')
            form.get_by_label('Grace days (7–30)').fill('14')
            setup_confirm(form)
            form.get_by_role('button',name='Save publication grace').click()
            expect(form.get_by_role('status')).to_contain_text('Backend confirmed publication grace',timeout=20000)
            page.reload()
            expect(page.get_by_text('Backend grace: 14 days · Revision 2')).to_be_visible()
            check(stage,cfg(eid)=={'grace_days':14,'revision':'2'},{'grace_days':14,'revision':'2','reload':True})
            stage='G04 stale different value denied'
            check(stage,rpc(life['head'],'set_event_publication_grace_v1',{**args,'p_grace_days':15,'p_expected_revision':1},'55000')=='55000' and cfg(eid)=={'grace_days':14,'revision':'2'},{'denial':'55000','unchanged':True})
            stage='G05 stale preview denied'
            assert rpc(life['head'],'freeze_event_obligations_v2',{**args,'p_expected_token':old_token},'55000')=='55000'
            old_form.locator('input[name="confirm_freeze"]').check()
            setup_confirm(old_form)
            old_form.get_by_role('button',name='Freeze obligations permanently').click()
            expect(old_form.get_by_role('alert')).to_contain_text('stale',ignore_case=True,timeout=20000)
            check(stage,not frozen(eid),{'denial':'55000','ui_rejected':True,'frozen':False})
            stage='G06 renewed confirmation and freeze'
            page.goto(route(eid,'roster'))
            page.get_by_role('button',name='Refresh obligation preview').click()
            expect(page.get_by_text('Publication grace: 14 elapsed days · Revision 2')).to_be_visible()
            fresh=page.get_by_role('form',name='Freeze obligations permanently')
            assert fresh.locator('input[name="preview_token"]').input_value()!=old_token
            fresh.locator('input[name="confirm_freeze"]').check()
            setup_confirm(fresh)
            fresh.get_by_role('button',name='Freeze obligations permanently').click()
            expect(fresh.get_by_role('status')).to_contain_text('Backend confirmed the operation',timeout=20000)
            check(stage,frozen(eid),{'frozen':True,'renewed_token':True,'explicit_confirmation':True})
            stage='G07 frozen configuration denied'
            page.goto(route(eid,'checkpoints'))
            expect(page.get_by_text('Publication configuration is read-only in the current event state.')).to_be_visible()
            expect(page.get_by_role('form',name='Save publication grace')).to_have_count(0)
            check(stage,rpc(life['head'],'set_event_publication_grace_v1',{**args,'p_grace_days':15,'p_expected_revision':2},'55000')=='55000' and cfg(eid)=={'grace_days':14,'revision':'2'},{'denial':'55000','unchanged':True,'editable':False})
            stage='A01 ordinary and foreign scope denied'
            for who in ['ordinary','foreign']:
                with context(life[who]) as denied_ctx:
                    denied_page=denied_ctx.new_page()
                    denied_page.goto(route(eid,'checkpoints'))
                    expect(denied_page.get_by_role('form',name='Save publication grace')).to_have_count(0)
                assert rpc(life[who],'get_event_publication_grace_v1',args,'42501')=='42501'
                assert rpc(life[who],'set_event_publication_grace_v1',{**args,'p_grace_days':15,'p_expected_revision':2},'42501')=='42501'
            check(stage,cfg(eid)=={'grace_days':14,'revision':'2'},{'ordinary':'42501','foreign':'42501','unchanged':True})
            stage='A02 revoked assignment denied'
            boundary='fixture'
            other=setup_event('Synthetic revocation QA')
            other_args={'p_event_id':other}
            pv=rpc(life['head'],'preview_event_obligations_v2',other_args)
            rpc(life['head'],'freeze_event_obligations_v2',{**other_args,'p_expected_token':pv['preview_token']})
            revoked=uuid(rpc(life['head'],'assign_event_staff_v2',{**other_args,'p_staff_user_id':life['staff']['id']})['assignment_id'])
            rpc(life['head'],'revoke_event_staff',{'assignment_id':revoked})
            boundary='RPC/DB'
            check(stage,rpc(life['staff'],'prepare_offline_capture_v2',{**other_args,'p_assignment_id':revoked,'p_request_id':str(uuid4())},'42501')=='42501' and db("select count(*)=1 and bool_and(revoked_at is not null) from public.event_staff where id='"+revoked+"' and event_id='"+other+"'")=='t' and db("select count(*) from offline_b1_private.preparations where assignment_id='"+revoked+"'")=='0',{'denial':'42501','revoked':True,'preparations':0})
            stage='F02 same preparation completion and refreshed accounting'
            boundary='fixture'
            assignment=uuid(rpc(life['head'],'assign_event_staff_v2',{**args,'p_staff_user_id':life['staff']['id']})['assignment_id'])
            prep=rpc(life['staff'],'prepare_offline_capture_v2',{**args,'p_assignment_id':assignment,'p_request_id':str(uuid4())})
            preparation=uuid(prep['preparation_id'])
            assert prep['event_id']==eid and prep['staff_user_id']==life['staff']['id'] and prep['assignment_id']==assignment
            rpc(life['head'],'open_event_v2',{**args,'p_acknowledge_no_prepared_staff':False})
            boundary='browser'
            page.goto(route(eid,'operations'))
            page.get_by_role('button',name='Load organizer').click()
            expect(page.get_by_text('Current state: OPEN;',exact=False)).to_be_visible(timeout=20000)
            page.get_by_role('button',name='Open closure dialog').click()
            explicit(page,'Close event manually','Synthetic early closure',early=True)
            expect(page.get_by_text('Current state: SYNCING;',exact=False)).to_be_visible()
            history=page.get_by_label('Preparation accounting for '+assignment)
            expect(history).to_have_text('Not accounted')
            origin=page.evaluate('performance.timeOrigin')
            assert db("select count(*) from offline_b1_private.claims_v2 where preparation_id='"+preparation+"'")=='0'
            receipt=rpc(life['staff'],'complete_offline_preparation_v2',{'p_preparation_id':preparation,'p_acknowledged_count':0})
            assert receipt['preparation_id']==preparation and receipt['disposition']=='completed' and receipt['uploaded_count']==receipt['declared_count']==0
            page.get_by_role('button',name='Refresh authoritative evidence').click()
            expect(history).to_have_text('Accounting: completed',timeout=20000)
            expect(page.get_by_text('Known preparations: 1; accounted: 1; completed: 1; loss-accounted: 0; unused assignments: 0.')).to_be_visible()
            expect(page.get_by_text(preparation+' · Received 0 · completed · Declared 0')).to_be_visible()
            check(stage,page.evaluate('performance.timeOrigin')==origin and db("select count(*)=1 from offline_b1_private.preparations p join offline_b1_private.accounting_v2 a on a.preparation_id=p.id join public.event_staff s on s.id=p.assignment_id where p.event_id='"+eid+"' and p.id='"+preparation+"' and p.assignment_id='"+assignment+"' and s.staff_user_id='"+uuid(life['staff']['id'])+"' and a.disposition='completed' and a.uploaded_count=0 and a.declared_count=0")=='t',{'before':'Not accounted','after':'Accounting: completed','matched_identity':True,'uploaded':0,'declared':0,'without_reload':True})
            stage='F03 immediate finalized header and persisted reload'
            explicit(page,'Seal uploads manually','Synthetic seal')
            explicit(page,'Confirm reconciliation')
            expect(page.get_by_label('Event lifecycle')).to_have_text('SYNCING')
            explicit(page,'Finalize event manually')
            expect(page.get_by_label('Event lifecycle')).to_have_text('FINALIZED',timeout=20000)
            expect(page.get_by_text('Current state: FINALIZED;',exact=False)).to_be_visible()
            assert page.evaluate('performance.timeOrigin')==origin
            page.reload()
            expect(page.get_by_label('Event lifecycle')).to_have_text('At page load: FINALIZED')
            page.get_by_role('button',name='Load organizer').click()
            expect(page.get_by_label('Event lifecycle')).to_have_text('FINALIZED',timeout=20000)
            check(stage,not errors and db("select state='FINALIZED' from public.events where id='"+eid+"'")=='t',{'immediate':'FINALIZED','reload':'FINALIZED','persisted':'FINALIZED','without_reload':True})
            stage='P01 atomic publication and elapsed deadline'
            boundary='RPC/DB'
            check(stage,db("select count(*)=1 and bool_and(p.published_at=f.finalized_at and extract(epoch from p.dispute_deadline-p.published_at)=1209600 and p.grace_days=14) from offline_b1_private.a4_publications p join offline_b1_private.finalizations_v2 f using(event_id) where p.event_id='"+eid+"'")=='t' and db("select count(*)=1 and bool_and(status='ABSENT' and required_checkpoint_count=1 and accepted_checkpoint_count=0 and assessed_centavos=5000) from public.attendance_records where event_id='"+eid+"'")=='t',{'publication_count':1,'elapsed_seconds':1209600,'original_status':'ABSENT','original_assessment_centavos':5000})
    except Exception as exc:
        # No UUIDs, credentials, raw assertion details or RPC payloads escape.
        report.append({'scenario':stage,'result':'FAIL' if boundary!='fixture' else 'INCONCLUSIVE','boundary':boundary,'exception_type':type(exc).__name__})
        (out/'results.json').write_text(json.dumps(report,indent=2))
        print(json.dumps(report[-1]),flush=True)
        raise SystemExit(1)
    finally:
        browser.close()
assert len(report)==18 and all(r['result']=='PASS' for r in report), 'W-I2.1 probe incomplete'
