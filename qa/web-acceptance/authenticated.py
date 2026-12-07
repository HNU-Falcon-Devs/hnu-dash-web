import json, os, pathlib, re
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
out=pathlib.Path(os.environ['QA_OUT'])
sessions=json.loads((pathlib.Path(os.environ['QA_PRIVATE'])/'auth-sessions.json').read_text())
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
                expect(page).to_have_url(app+'/login')
                expect(page.get_by_role('heading',name='Sign in')).to_be_visible()
            else:
                expect(page.get_by_role('heading',name='Attendance workspace')).to_be_visible()
                expect(page.get_by_role('heading',name='Your account')).to_be_visible()
                stage='verified identity and affiliation'
                expect(page.get_by_text(sessions[label]['email'],exact=True)).to_be_visible()
                if label=='head':
                    expect(page.get_by_role('link',name='Synthetic Cloud QA Organization')).to_be_visible()
                    expect(page.get_by_text('Organization Head',exact=False)).to_be_visible()
                else:
                    expect(page.get_by_text('No active organization affiliations.')).to_be_visible()
                    expect(page.get_by_role('link',name='Synthetic Cloud QA Organization')).to_have_count(0)
                stage='organization directory'
                page.get_by_role('link',name='Open organizations').click()
                expect(page).to_have_url(app+'/organizations')
                expect(page.get_by_role('heading',name='Organizations',exact=True)).to_be_visible()
                expect(page.get_by_role('link',name='Import student roster (admin only)')).to_have_count(0)
                if label=='head':
                    expect(page.get_by_role('link',name='Synthetic Cloud QA Organization')).to_be_visible()
                else:
                    expect(page.get_by_text('No organizations are available to your account.')).to_be_visible()
                    expect(page.get_by_role('link',name='Synthetic Cloud QA Organization')).to_have_count(0)
                stage='settings and theme persistence'
                page.get_by_role('link',name='Settings',exact=True).click()
                expect(page.get_by_role('heading',name='Settings',exact=True)).to_be_visible()
                page.get_by_role('radio',name='Dark').click()
                expect(page.locator('html')).to_have_attribute('data-dash-theme','dark')
                page.reload()
                expect(page.get_by_role('radio',name='Dark')).to_have_attribute('aria-checked','true')
                expect(page.locator('html')).to_have_attribute('data-dash-theme','dark')
                stage='sign-out and protected route denial'
                page.get_by_role('button',name='Sign out').click()
                expect(page).to_have_url(app+'/login')
                expect(page.get_by_role('heading',name='Sign in')).to_be_visible()
                page.goto(app+'/organizations')
                expect(page).to_have_url(app+'/login')
            stage='browser exceptions'
            assert not errors
            report.append({'scenario':label,'result':'PASS'})
        except Exception:
            # No raw assertion, DOM, session or network dumps in public logs.
            report.append({'scenario':label,'result':'FAIL','stage':stage})
        finally:
            print(json.dumps(report[-1]),flush=True)
            (out/'results.json').write_text(json.dumps(report,indent=2))
            context.close()
    browser.close()
assert len(report)==3 and all(r['result']=='PASS' for r in report), 'Authenticated QA did not pass all scenarios'
