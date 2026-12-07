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
def check(label,condition):
    if not condition: raise AssertionError(label)
    report.append({'scenario':label,'result':'PASS'})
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
