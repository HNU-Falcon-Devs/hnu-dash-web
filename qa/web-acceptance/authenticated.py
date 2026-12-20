import json, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
out=pathlib.Path(os.environ['QA_OUT'])
sessions=json.loads((pathlib.Path(os.environ['QA_PRIVATE'])/'auth-sessions.json').read_text())
# The two existing actor pairs share this fixture organization. Read its
# independent bootstrap identifier; never emit identifiers or hrefs.
org=json.loads((pathlib.Path(os.environ['QA_PRIVATE'])/'sessions.json').read_text())['org']
assert re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',org)
org_path='/organizations/'+org
org_name='Synthetic Cloud QA Organization'
app='http://127.0.0.1:3100'
api=os.environ['NEXT_PUBLIC_SUPABASE_URL']
report=[]
with sync_playwright() as p:
    browser=p.chromium.launch()
    print('Chromium',browser.version,flush=True)
    for label in ['anonymous','head','ordinary']:
        context=browser.new_context(service_workers='block',viewport={'width':1280,'height':900},color_scheme='light')
        context.route('**/*',lambda r:r.continue_() if any(r.request.url.startswith(x+'/') for x in [app,api]) else r.abort())
        if label!='anonymous': context.add_cookies(sessions[label]['cookies'])
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append('page exception'))
        stage='protected route'
        try:
            page.goto(app+'/')
            if label=='anonymous':
                stage='anonymous protected redirect'
                expect(page).to_have_url(app+'/login')
                stage='anonymous sign-in heading'
                expect(page.get_by_role('heading',name='Sign in')).to_be_visible()
            else:
                stage='authenticated workspace heading'
                expect(page.get_by_role('heading',name='Upcoming events')).to_be_visible()
                stage='account heading'
                page.get_by_role('button',name='HNU DASH Account').click()
                account=page.get_by_role('dialog',name='HNU DASH Account')
                expect(account).to_be_visible()
                stage='verified email'
                expect(page.get_by_text(sessions[label]['email'],exact=True)).to_be_visible()
                if label=='head':
                    expect(account.get_by_text(org_name,exact=True)).to_be_visible()
                    expect(account.get_by_text('Head',exact=True)).to_be_visible()
                else:
                    expect(account.get_by_text('No active organization affiliations.')).to_be_visible()
                page.keyboard.press('Escape')
                organization=page.locator('.dash-grid').get_by_role('link',name=re.compile(org_name))
                if label=='head':
                    stage='head organization exact link'
                    expect(organization).to_have_count(1)
                    expect(organization).to_have_attribute('href',org_path+'/schedule')
                    organization.click()
                    expect(page).to_have_url(app+org_path+'/schedule')
                    expect(page.get_by_role('link',name='People',exact=True)).to_have_attribute('href',org_path)
                    expect(page.get_by_role('link',name='Manage events')).to_have_attribute('href',org_path+'/events')
                else:
                    expect(organization).to_have_count(0)
                    expect(page.locator('a[href="'+org_path+'/events"]')).to_have_count(0)
                stage='organization directory'
                page.get_by_role('button',name='Open navigation menu').click()
                page.get_by_role('link',name='Organizations',exact=True).click()
                stage='organization directory URL'
                expect(page).to_have_url(app+'/organizations')
                stage='organization directory heading'
                expect(page.get_by_role('heading',name='Organizations',exact=True)).to_be_visible()
                stage='directory admin link absence'
                expect(page.get_by_role('link',name='Import student roster (admin only)')).to_have_count(0)
                if label=='head':
                    stage='head directory organization exact link'
                    expect(page.get_by_role('link',name=org_name,exact=True)).to_be_visible()
                else:
                    stage='ordinary empty directory'
                    expect(page.get_by_text('No organizations are available to your account.')).to_be_visible()
                    stage='ordinary directory organization absence'
                    expect(page.get_by_role('link',name=org_name,exact=True)).to_have_count(0)
                    stage='ordinary directory scoped Events absence'
                    expect(page.locator('a[href="'+org_path+'/events"]')).to_have_count(0)
                stage='settings and theme persistence'
                page.get_by_role('button',name='Open navigation menu').click()
                page.get_by_role('link',name='Settings',exact=True).click()
                stage='settings heading'
                expect(page.get_by_role('heading',name='Settings',exact=True)).to_be_visible()
                stage='dark theme selection'
                page.get_by_role('radio',name='Dark').click()
                expect(page.locator('html')).to_have_attribute('data-dash-theme','dark')
                stage='theme persistence after reload'
                page.reload()
                expect(page.get_by_role('radio',name='Dark')).to_have_attribute('aria-checked','true')
                expect(page.locator('html')).to_have_attribute('data-dash-theme','dark')
                stage='sign-out and protected route denial'
                page.get_by_role('button',name='HNU DASH Account').click()
                page.get_by_role('button',name='Sign out').click()
                expect(page).to_have_url(app+'/login')
                expect(page.get_by_role('heading',name='Sign in')).to_be_visible()
                stage='signed-out protected directory denial'
                page.goto(app+'/organizations')
                expect(page).to_have_url(app+'/login')
            stage='browser exceptions'
            assert not errors
            observed={}
            if label=='head':
                observed={'organization_exact_link':True,'organization_href':True,'head_role':True,'scoped_events_exact_link':True,'scoped_events_href':True}
            elif label=='ordinary':
                observed={'organization_link_absent':True,'scoped_events_link_absent':True}
            report.append({'scenario':label,'result':'PASS',**({'observed':observed} if observed else {})})
        except Exception as exc:
            # No raw assertion, DOM, session or network dumps in public logs.
            # Only fixed stage names and allowlisted exception classes.
            kind=type(exc).__name__
            report.append({'scenario':label,'result':'FAIL','stage':stage,
                'exception_type':kind if kind in ('AssertionError','TimeoutError','Error') else 'Other'})
        finally:
            print(json.dumps(report[-1]),flush=True)
            (out/'results.json').write_text(json.dumps(report,indent=2))
            context.close()
    browser.close()
assert len(report)==3 and all(r['result']=='PASS' for r in report), 'Authenticated QA did not pass all scenarios'
