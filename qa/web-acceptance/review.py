"""W-I3.1 synthetic browser qualification. Validation modes are stdlib-only.
Never invoke the runtime except through the registered main-only workflow.
Private data stays in the owned runner directory; only validated numeric receipts leave it.
"""
import copy
import hashlib
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
from datetime import datetime, timedelta
from time import monotonic, sleep, clock_gettime, CLOCK_BOOTTIME
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler
from urllib.error import HTTPError
from urllib.parse import urlsplit
from uuid import UUID, uuid4

# A PASS row must carry exactly these observed values, not arbitrary truthiness.
# No identifier, raw reason, URL, token, digest or arbitrary string is allowed.
EXPECTED = [
    dict(denied=True, scope_bound=True, unchanged=True),
    dict(revision=1, receipt_exact=True, effective=True, unchanged=True),
    dict(visible_count=3, scope_bound=True, ordered=True, empty=True, no_capture=True),
    dict(denied=True, tenure_bound=True, recorded_active=True, effective=False, unchanged=True),
    dict(revision=3, receipt_exact=True, tenure_bound=True, effective=True),
    dict(revision=2, receipt_exact=True, original_centavos=8500, effective_centavos=3500, unchanged=True),
    dict(revision=2, receipt_exact=True, denied=True, effective_centavos=3500, unchanged=True),
    dict(revision=3, receipt_exact=True, scope_bound=True, effective_centavos=1000, unchanged=True),
    dict(denied=True, tenure_bound=True, conflict_proven=True, unchanged=True),
    dict(forwarded_posts=1, revision=2, receipt_exact=True, retained_exact=True, reason_absent=True, digest_match=True, disappeared=True),
    dict(posts=1, replayed=True, receipt_exact=True, storage_cleared=True, unchanged=True, reason_absent=True),
    dict(forwarded_posts=1, posts=0, uuid_calls=0, retained_exact=True, blocked=True, document_same=True, reason_absent=True, digest_match=True, receipt_exact=True),
    dict(posts=3, denied=True, identity_bound=True, retained_exact=True, replayed=True, storage_cleared=True, receipt_exact=True, new_rows=1, effective_centavos=0),
    dict(denied=True, denial_code=3, unchanged=True, storage_cleared=True),
    dict(clock_artificial=True, clock_restored=True, guards_restored=True, pending_count=1, visible_count=0, denial_code=3, locked=True, finalized=True, receipt_exact=True, unchanged=True),
    dict(clock_artificial=True, clock_restored=True, guards_restored=True, forwarded_posts=1, replayed=True, storage_cleared=True, locked=True, finalized=True, receipt_exact=True, reason_absent=True, digest_match=True, unchanged=True),
    dict(posts=0, blocked=True, reason_absent=True, unchanged=True),
    dict(desktop_width=1280, compact_width=390, keyboard=True, overflow=False, exceptions=0, unchanged=True, clock_restored=True, guards_restored=True),
]
NAMES = ['R%02d' % n for n in range(1, 19)]
LOSS_STAGES = {10: (5, 2), 12: (10, 2), 16: (7, 3)} # stage: (actor context, endpoint)
# Context codes H=1,D=2,T=3,S=4,A=5,Q=6,U=7,X=8, anonymous=9, compact=10.
# Endpoint 1 review list, 2 case, 3 lock, 4 grant, 5 recovery, 6 other Web, 7 API, 0 other.
def integer(v, lo, hi):
    return type(v) is int and lo <= v <= hi

def equal_typed(actual, expected):
    return type(actual) is type(expected) and actual == expected

# Desktop Head (context 1) only. References never leave this process.
HEAD_STAGES=(2,4,5,5,7,8,9)

def coordinates(stage,substage):
    return integer(stage,1,18) and integer(substage,0,18999) and (substage==0 or substage//1000==stage)

def empty_correlation():
    return dict(error=False,overflow=False,navigation_count=0,requests=[],operations=[],links=[])

class HeadCorrelation:
    def __init__(self):
        self.records=[]
        self.operations=[]
        self.links=[]
        self.nav=0
        self.error=False
        self.overflow=False

    def find(self,req):
        return next((row for ref,row in self.records if ref is req),None)

    def bad(self,row=None):
        self.error=True
        if row is not None: row['ambiguous']=True

    def begin(self,stage,substage):
        if len(self.operations)==26:
            self.overflow=True
            return 0
        if self.operations and not self.operations[-1]['complete']: self.bad()
        ordinal=len(self.operations)+1
        self.operations.append(dict(ordinal=ordinal,stage=stage,substage=substage,request=0,complete=False))
        return ordinal

    def dispatch(self,req,stage,substage,action,endpoint):
        row=self.find(req)
        if row is not None: self.bad(row)
        elif len(self.records)==32: self.overflow=True
        else:
            self.records.append((req,dict(ordinal=len(self.records)+1,stage=stage,substage=substage,
                action=action,endpoint=endpoint,dispatch_nav=self.nav,status=0,response_nav=0,
                terminal=0,terminal_nav=0,ambiguous=False)))

    def navigated(self):
        if self.nav==65535: self.bad()
        else: self.nav+=1

    def response(self,req,status):
        row=self.find(req)
        if row is None or row['status'] or row['terminal'] or not integer(status,100,999): self.bad(row)
        else: row.update(status=min(status,600),response_nav=self.nav)

    def terminal(self,req,kind):
        row=self.find(req)
        if row is None or row['terminal']: self.bad(row)
        else:
            row.update(terminal=kind,terminal_nav=self.nav)
            if kind==1 and not row['status']: self.bad(row)

    def bind(self,op,req):
        row=self.find(req)
        if not 1<=op==len(self.operations) or row is None:
            self.bad(row); return
        entry=self.operations[op-1]
        if (entry['request'] or row['ambiguous'] or not row['action'] or row['stage']!=entry['stage']
                or row['substage']<entry['substage'] or any(o['request']==row['ordinal'] for o in self.operations)):
            self.bad(row); return
        entry['request']=row['ordinal']

    def finish(self,op,req):
        row=self.find(req)
        if not 1<=op==len(self.operations) or row is None:
            self.bad(row); return
        entry=self.operations[op-1]
        if entry['complete'] or entry['request']!=row['ordinal'] or row['ambiguous']:
            self.bad(row); return
        entry['complete']=True

    def link(self,event,req):
        if len(self.links)==16:
            self.bad(); return
        if event['context']!=1 or event['method']!=1:
            self.links.append((0,0)); return
        row=self.find(req) if event['expected']!=2 else None
        if row is None: self.bad()
        self.links.append((row['ordinal'] if row else 0,len(self.operations)))

    def snapshot(self,events,closed=False):
        rows=[dict(row) for _,row in self.records]
        ops=[dict(op) for op in self.operations]
        if len(self.links)!=len(events): self.bad()
        if closed and any(not row['terminal'] for row in rows): self.bad()
        # A later ambiguous lifecycle must not turn a previous identity into proof.
        for op in ops:
            if op['request'] and rows[op['request']-1]['ambiguous']:
                op.update(request=0,complete=False); self.bad()
        bound={op['request']:op['ordinal'] for op in ops if op['request']}
        links=[]
        for i,event in enumerate(events):
            req,current=self.links[i] if i<len(self.links) else (0,0)
            if req:
                row=rows[req-1]
                if (row['ambiguous'] or row['endpoint']!=event['endpoint']
                        or (event['kind']==2 and row['status']!=event['detail'])
                        or (event['kind']!=2 and row['terminal']!=2)):
                    self.bad(); req=0
            operation=bound.get(req,0)
            relation=1 if current and operation==current else 2 if 0<operation<current else 0
            if operation>current: self.bad(); req=relation=0
            links.append(dict(request=req,current=current,relation=relation))
        return dict(error=self.error,overflow=self.overflow,navigation_count=self.nav,requests=rows,operations=ops,links=links)


def correlation_valid(c,events,complete=False):
    if type(c) is not dict or set(c)!=set(empty_correlation()): return False
    if not (type(c['error']) is bool and type(c['overflow']) is bool and integer(c['navigation_count'],0,65535)
            and type(c['requests']) is list and len(c['requests'])<=32 and type(c['operations']) is list and len(c['operations'])<=26
            and type(c['links']) is list and len(c['links'])==len(events)): return False
    rows,ops,nav=c['requests'],c['operations'],c['navigation_count']
    if c['overflow'] and len(rows)!=32 and len(ops)!=26: return False
    for i,r in enumerate(rows,1):
        if type(r) is not dict or set(r)!={'ordinal','stage','substage','action','endpoint','dispatch_nav','status','response_nav','terminal','terminal_nav','ambiguous'}: return False
        if not (integer(r['ordinal'],i,i) and coordinates(r['stage'],r['substage']) and type(r['action']) is bool
                and integer(r['endpoint'],0,7) and integer(r['dispatch_nav'],0,nav)
                and (integer(r['status'],0,0) or integer(r['status'],100,600))
                and integer(r['response_nav'],0,nav) and integer(r['terminal'],0,2)
                and integer(r['terminal_nav'],0,nav) and type(r['ambiguous']) is bool): return False
        if r['ambiguous'] and not c['error']: return False
        if (r['response_nav'] if not r['status'] else r['response_nav']<r['dispatch_nav']): return False
        if (r['terminal_nav'] if not r['terminal'] else r['terminal_nav']<max(r['dispatch_nav'],r['response_nav'])): return False
        if r['terminal']==1 and not r['status'] and not r['ambiguous']: return False
    bound={}
    prev=0
    for i,o in enumerate(ops,1):
        if type(o) is not dict or set(o)!={'ordinal','stage','substage','request','complete'}: return False
        if not (integer(o['ordinal'],i,i) and coordinates(o['stage'],o['substage']) and o['substage']>prev
                and integer(o['request'],0,len(rows)) and type(o['complete']) is bool): return False
        prev=o['substage']
        if not o['request']:
            if o['complete']: return False
        else:
            r=rows[o['request']-1]
            if o['request'] in bound or r['ambiguous'] or not r['action'] or r['stage']!=o['stage'] or r['substage']<o['substage']: return False
            bound[o['request']]=i
        if i<len(ops) and not o['complete'] and not c['error']: return False
    for e,l in zip(events,c['links']):
        if type(l) is not dict or set(l)!={'request','current','relation'}: return False
        if not (integer(l['request'],0,len(rows)) and integer(l['current'],0,len(ops)) and integer(l['relation'],0,2)): return False
        if e['context']!=1 or e['method']!=1:
            if l!=dict(request=0,current=0,relation=0): return False
            continue
        if l['current'] and ops[l['current']-1]['stage']>e['stage']: return False
        if not l['request']:
            if l['relation'] or not (c['error'] or c['overflow']): return False
            continue
        r=rows[l['request']-1]
        if r['ambiguous'] or e['expected']==2 or r['endpoint']!=e['endpoint'] or r['stage']>e['stage']: return False
        if (r['status']!=e['detail'] if e['kind']==2 else r['terminal']!=2): return False
        o=bound.get(l['request'],0)
        if o>l['current']: return False
        expected=1 if l['current'] and o==l['current'] else 2 if 0<o<l['current'] else 0
        if l['relation']!=expected: return False
    if complete:
        return (not c['error'] and not c['overflow'] and tuple(o['stage'] for o in ops)==HEAD_STAGES
                and all(o['complete'] for o in ops)
                and all(r['terminal']==1 and 100<=r['status']<500 and (not r['action'] or r['ordinal'] in bound) for r in rows))
    return True


def correlation_self_test():
    a,b,c=object(),object(),object()
    failed=dict(context=1,method=1,kind=1,detail=1,endpoint=4,expected=0,stage=8)
    outside=dict(failed,context=10,kind=3,expected=1)
    h=HeadCorrelation()
    op=h.begin(2,2002); h.dispatch(a,2,2013,True,4); h.bind(op,a); h.response(a,200); h.finish(op,a)
    op=h.begin(8,8002); h.dispatch(b,8,8011,True,4); h.bind(op,b); h.response(b,200); h.finish(op,b)
    h.navigated(); h.link(failed,b); h.terminal(b,2); h.link(failed,a); h.terminal(a,2)
    h.dispatch(c,8,8011,False,4); h.link(failed,c); h.terminal(c,2); h.link(outside,object())
    events=[failed,failed,failed,outside]
    s=h.snapshot(events)
    assert correlation_valid(s,events) and not s['error']
    assert [l['relation'] for l in s['links']]==[1,2,0,0] and all(o['complete'] for o in s['operations'])
    assert s['requests'][0]['stage']==2 and s['requests'][1]['terminal_nav']==1 and s['requests'][2]['status']==0
    for mutate in (lambda x:x.update(raw='bad'),lambda x:x['links'][0].update(relation=2),
                   lambda x:x['links'][3].update(request=1),lambda x:x['operations'][0].update(request=2),
                   lambda x:x['requests'][1].update(status=True),lambda x:x['requests'][1].update(terminal_nav=2),
                   lambda x:x['requests'][0].update(ambiguous=True),lambda x:x['links'][0].update(request=0)):
        wrong=copy.deepcopy(s); mutate(wrong); assert not correlation_valid(wrong,events)
    h.dispatch(a,8,8011,True,4)
    s=h.snapshot(events); assert s['error'] and not s['operations'][0]['complete'] and s['links'][1]['relation']==0
    assert correlation_valid(s,events) and not correlation_valid(s,events,True)
    h=HeadCorrelation(); h.link(failed,c)
    s=h.snapshot([failed]); assert s['error'] and s['links'][0]['request']==0 and correlation_valid(s,[failed])
    h=HeadCorrelation(); op=h.begin(8,8002); h.dispatch(a,8,8011,True,4); h.bind(op,a)
    assert not h.snapshot([])['operations'][0]['complete']
    h.response(a,200); h.finish(op,a); h.terminal(a,1); assert h.snapshot([])['operations'][0]['complete']
    h.response(a,200); h.terminal(a,2); assert h.snapshot([])['error']
    h=HeadCorrelation(); op=h.begin(8,8002); h.dispatch(a,8,8011,True,4); h.bind(op,a); h.bind(op,a)
    assert h.snapshot([])['error']
    h=HeadCorrelation()
    for _ in range(32): h.dispatch(object(),8,8011,False,4)
    h.dispatch(c,8,8011,True,4); h.link(failed,c)
    s=h.snapshot([failed]); assert s['overflow'] and s['error'] and len(s['requests'])==32 and correlation_valid(s,[failed])
    h=HeadCorrelation(); h.dispatch(a,8,8011,False,4); h.link(failed,a)
    s=h.snapshot([failed]); assert s['error'] and s['links'][0]['request']==0 and correlation_valid(s,[failed])
    h=HeadCorrelation(); op=h.begin(8,8002); h.dispatch(a,8,8011,True,4); h.bind(op,a); h.finish(op,a)
    s=h.snapshot([],closed=True); assert s['error'] and s['requests'][0]['terminal']==0 and s['operations'][0]['complete']
    assert correlation_valid(s,[]) and not correlation_valid(s,[],True)
    h=HeadCorrelation(); op=h.begin(8,8002); h.dispatch(a,8,8011,True,4); h.bind(op,a); h.finish(op,a); h.finish(op,a)
    assert h.snapshot([])['error']
    h=HeadCorrelation(); h.dispatch(a,8,8011,False,4)
    server_error=dict(failed,kind=2,detail=503); h.link(server_error,a); h.response(a,503); h.terminal(a,1)
    s=h.snapshot([server_error],closed=True); assert correlation_valid(s,[server_error]) and not s['error']
    assert s['links'][0]==dict(request=1,current=0,relation=0)
    print('PASS bounded Head request correlation and strict receipt checks')


def network_valid(n, complete=False):
    if type(n) is not dict or set(n) != {'abort_state','events','observer_error','overflow','total','unexpected_count','correlation'}:
        return False
    if not (integer(n['total'],0,65535) and integer(n['unexpected_count'],0,n['total'])
            and integer(n['abort_state'],0,3) and type(n['observer_error']) is bool
            and type(n['overflow']) is bool and n['overflow']==(n['total']>16)
            and type(n['events']) is list and len(n['events'])==min(n['total'],16)):
        return False
    seen=[]
    for e in n['events']:
        if type(e) is not dict or set(e)!={'kind','stage','substage','context','method','endpoint','detail','expected','abort_state'}:
            return False
        if not (integer(e['kind'],1,3) and integer(e['stage'],1,18)
                and integer(e['substage'],0,18999) and integer(e['context'],0,10)
                and integer(e['method'],0,7) and integer(e['endpoint'],0,12)
                and integer(e['expected'],0,2) and integer(e['abort_state'],0,3)):
            return False
        if e['kind']==2:
            if not integer(e['detail'],500,600): return False
        elif not (e['method']==1 and integer(e['detail'],0,8)
                  and (e['expected']==(1 if e['kind']==3 else 0) or n['observer_error'] and e['expected']==2)): return False
        if e['kind']==3 and e['expected']==1:
            if LOSS_STAGES.get(e['stage'])!=(e['context'],e['endpoint']) or e['abort_state'] not in (1,2):
                return False
            seen.append(e['stage'])
    unexpected=sum(e['kind']!=3 for e in n['events'])
    if not n['observer_error'] and any(e['expected']==2 for e in n['events']): return False
    if (n['unexpected_count']<unexpected if n['overflow'] else n['unexpected_count']!=unexpected): return False
    if complete and not (not n['overflow'] and not n['observer_error'] and n['unexpected_count']==0
                and n['total']==3 and sorted(seen)==[10,12,16] and n['abort_state']==2): return False
    return correlation_valid(n['correlation'],n['events'],complete)

def validate(rows):
    if type(rows) is not list or len(rows)!=18: return False
    stopped=False
    for i,row in enumerate(rows):
        if type(row) is not dict or set(row)!={'scenario','result','observed'} or row['scenario']!=NAMES[i]: return False
        result,obs=row['result'],row['observed']
        if type(obs) is not dict or result not in ('PASS','FAIL','NOT_RUN'): return False
        if i==17:
            if not network_valid(obs.get('network'),result=='PASS'): return False
            obs={k:v for k,v in obs.items() if k!='network'}
        if result=='PASS':
            if stopped or set(obs)!=set(EXPECTED[i]) or not all(equal_typed(obs[k],v) for k,v in EXPECTED[i].items()):
                return False
        elif result=='FAIL':
            if stopped or set(obs)!={'substage','exception_kind'} or not integer(obs['substage'],0,18999) or not integer(obs['exception_kind'],0,8):
                return False
            stopped=True
        else:
            if obs: return False
            stopped=True
    n=rows[-1]['observed']['network']
    if all(row['result']=='NOT_RUN' for row in rows): return n==empty_network()
    if (n['correlation']['error'] or n['correlation']['overflow']) and not any(row['result']=='FAIL' for row in rows): return False
    return True

def empty_network():
    return dict(abort_state=0,events=[],observer_error=False,overflow=False,total=0,unexpected_count=0,correlation=empty_correlation())

def exception_kind(exc,playwright_timeout=TimeoutError):
    if isinstance(exc,AssertionError): return 1
    if isinstance(exc,(TimeoutError,playwright_timeout)): return 2
    if isinstance(exc,RuntimeError): return 3
    return 4

def classifier_self_test(playwright_timeout):
    assert exception_kind(AssertionError(),playwright_timeout)==1
    assert exception_kind(TimeoutError(),playwright_timeout)==2
    assert exception_kind(playwright_timeout('synthetic timeout'),playwright_timeout)==2
    assert exception_kind(RuntimeError(),playwright_timeout)==3
    assert exception_kind(ValueError(),playwright_timeout)==4

def self_test():
    class SyntheticPlaywrightTimeout(Exception): pass
    classifier_self_test(SyntheticPlaywrightTimeout)
    correlation_self_test()
    locator_self_test()
    def good():
        rows=[dict(scenario=n,result='PASS',observed=dict(EXPECTED[i])) for i,n in enumerate(NAMES)]
        events=[dict(kind=3,stage=k,substage=k*1000+10,context=v[0],method=1,endpoint=v[1],detail=2,expected=1,abort_state=2) for k,v in LOSS_STAGES.items()]
        h=HeadCorrelation()
        for i,stage in enumerate(HEAD_STAGES,1):
            req=object(); sub=stage*1000+i*20; op=h.begin(stage,sub)
            h.dispatch(req,stage,sub+1,True,4); h.bind(op,req); h.response(req,200); h.terminal(req,1); h.finish(op,req)
        for event in events: h.link(event,object())
        rows[-1]['observed']['network']=dict(empty_network(),abort_state=2,total=3,events=events,correlation=h.snapshot(events))
        return rows
    assert validate(good())
    partial=good()
    partial[1]=dict(scenario='R02',result='FAIL',observed=dict(substage=2001,exception_kind=1))
    for i in range(2,18): partial[i]=dict(scenario=NAMES[i],result='NOT_RUN',observed={})
    partial[-1]['observed']['network']=empty_network()
    assert validate(partial)
    mutations=[
        lambda r:r.pop(),
        lambda r:r[1].update(scenario='R01'),
        lambda r:r[0]['observed'].update(secret='bad'),
        lambda r:r[0]['observed'].update(denied=1),
        lambda r:r[1]['observed'].update(revision=999999999),
        lambda r:r[0]['observed'].pop('unchanged'),
        lambda r:r[-1]['observed']['network'].update(overflow=True),
        lambda r:r[-1]['observed']['network'].update(unexpected_count=1),
        lambda r:r[-1]['observed']['network']['events'][0].update(stage=11),
        lambda r:r[-1]['observed']['network']['events'][0].update(context=8),
        lambda r:r[0].update(result='NOT_RUN',observed={}),
        lambda r:r[-1]['observed']['network'].update(observer_error=True),
    ]
    for mutate in mutations:
        rows=good(); mutate(rows); assert not validate(rows)
    print('PASS review receipt schema: 2 valid, 12 invalid')
    # Retain acceptance of the historical R02 receipt and finer numeric failures.
    for sub,kind in ((2004,4),(2005,1),(2006,2),(2012,4),(2999,3)):
        partial[1]['observed']=dict(substage=sub,exception_kind=kind)
        assert validate(partial)
    print('PASS review classifier and historical/finer numeric receipts')
    partial[1]=dict(scenario='R02',result='PASS',observed=dict(EXPECTED[1]))
    for sub in range(3001,3007):
        partial[2]=dict(scenario='R03',result='FAIL',observed=dict(substage=sub,exception_kind=1))
        assert validate(partial)
    print('PASS R03 localized numeric receipts: 6 valid')
    rows=good(); n=rows[-1]['observed']['network']
    n['correlation']['error']=True; assert not validate(rows)
    rows[-1]=dict(scenario='R18',result='FAIL',observed=dict(substage=0,exception_kind=1,network=n))
    assert validate(rows)
    rows=good(); rows[-1]['observed']['network']['correlation']['operations'].pop(); assert not validate(rows)
    rows=good(); rows[-1]['observed']['network']['correlation']['operations'][-1]['complete']=False; assert not validate(rows)
    rows=good(); rows[-1]['observed']['network'].pop('correlation'); assert not validate(rows)
    rows=[dict(scenario=n,result='NOT_RUN',observed={}) for n in NAMES]
    rows[-1]['observed']['network']=empty_network(); assert validate(rows)
    rows[-1]['observed']['network']['correlation']['error']=True; assert not validate(rows)
    print('PASS Head correlation complete, partial and late-failure receipts')

def locator_self_test():
    # Pure mocks: exercise selector wiring and destination readiness, not browser timing.
    from unittest.mock import Mock, patch
    p=Mock(); control=Mock(); checks=Mock(); samples=set()
    p.evaluate.return_value=True
    p.get_by_role.return_value=control
    control.evaluate.return_value=True
    control.get_by_role.return_value=control
    control.first=control
    with patch.dict(globals(),expect=checks,layouts=samples,step=Mock(),substage=11010):
        why='  exact original café\n'
        prepare(p,'decision',why,retry=True)
        control.get_by_role.assert_any_call('textbox',name='Exact original reason',exact=True)
        control.fill.assert_called_once_with(why)
        checks.return_value.to_have_value.assert_called_once_with(why)
        reason_control(control,False)
        control.get_by_role.assert_any_call('textbox',name='Reason',exact=True)
        p.reset_mock(); checks.reset_mock()
        layout(p,False,'recovery')
        p.get_by_role.assert_called_once_with('form',name='Recover original request',exact=True)
        assert p.keyboard.press.call_count==2 and (False,'recovery') in samples
        p.reset_mock(); checks.reset_mock()
        layout(p,True,'list')
        p.get_by_role.assert_any_call('heading',name='Attendance review',exact=True)
        assert (True,'list') in samples and not p.keyboard.press.called
        p.reset_mock(); checks.reset_mock()
        checks.return_value.to_be_visible.side_effect=AssertionError
        try:
            layout(p,True,'lock')
        except AssertionError:
            pass
        else:
            raise AssertionError('unready positive form qualified')
        assert not p.evaluate.called and (True,'lock') not in samples
    print('PASS exact reason and layout readiness wiring (mocked)')

def boundary():
    assert os.environ['RUNNER_ENVIRONMENT']=='github-hosted'
    assert os.environ['GITHUB_REPOSITORY']=='HNU-Falcon-Devs/hnu-dash-web'
    assert os.environ['NEXT_PUBLIC_SUPABASE_URL'] in ('http://127.0.0.1:54321','http://localhost:54321')
    assert sys.flags.optimize==0

def boottime():
    return clock_gettime(CLOCK_BOOTTIME)

def step(n):
    global substage
    assert integer(n,0,999)
    assert substage==0 or stage*1000+n>substage
    substage=stage*1000+n
    assert boottime()<deadline-35, 'review budget'
    assert not errors and network['unexpected_count']==0 and not network['overflow'] and not network['observer_error']
    assert not head_correlation.error and not head_correlation.overflow

def check(n, **observed):
    global stage,substage
    assert stage==n and set(observed)==set(EXPECTED[n-1])
    assert not errors and network['unexpected_count']==0 and not network['overflow'] and not network['observer_error']
    assert not head_correlation.error and not head_correlation.overflow
    assert all(equal_typed(observed[k],v) for k,v in EXPECTED[n-1].items())
    report[n-1]=dict(scenario=NAMES[n-1],result='PASS',observed=observed)
    stage+=1; substage=0

def uid():
    return str(uuid4())

def quote(value):
    assert isinstance(value,str) and '\x00' not in value
    return "'" + value.replace("'", "''") + "'"

def eq_id(value):
    return quote(str(UUID(value)))

def db(sql):
    global sql_count
    # Reserve eight private SQL calls for restoration even on the failure path.
    limit=220 if restoring or aging is None else 212
    assert sql_count<limit
    if not restoring: assert boottime()<deadline-35
    sql_count+=1
    return subprocess.run(['docker','exec','-i','supabase_db_hnu-dash-backend','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input="set timezone='UTC';\n"+sql,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=20).stdout.strip()

def data(sql):
    return json.loads(db(sql))

def now():
    return datetime.fromisoformat(db('select clock_timestamp();').replace(' ','T'))

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

http = build_opener(ProxyHandler({}), NoRedirect())
def rpc(actor,name,args=None,denial=None,expected_message=None):
    global rpc_count
    rpc_count+=1
    assert not errors and network['unexpected_count']==0 and not network['overflow'] and not network['observer_error']
    assert not head_correlation.error and not head_correlation.overflow
    assert boottime()<deadline-35
    assert rpc_count<=180 and re.fullmatch(r'[a-z0-9_]+',name)
    req=Request(api+'/rest/v1/rpc/'+name,data=json.dumps(args or {}).encode(),
        headers={'Content-Type':'application/json','apikey':os.environ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'],
                 'Authorization':'Bearer '+actors[actor]['accessToken']},method='POST')
    try:
        with http.open(req,timeout=15) as response: result=json.load(response)
    except HTTPError as exc:
        error=json.load(exc)
        assert denial is not None and error.get('code')==denial
        assert expected_message is None or error.get('message')==expected_message
        return error.get('code')
    assert denial is None
    return result

def event_args(e): return {'p_event_id':e}
def uid_of(k): return actors[k]['id']
def own(e,k='S'): return rpc(k,'get_my_effective_attendance_v1',event_args(e))
def grants(o,k='D',actor='H',denial=None):
    return rpc(actor,'get_dispute_review_grant_v2',dict(p_organization_id=o,p_user_id=uid_of(k)),denial)
def review_events(o,k,offset=0,limit=21,denial=None):
    return rpc(k,'list_review_events_v1',dict(p_organization_id=o,p_offset=offset,p_limit=limit),denial)
def review_event(o,e,k,denial=None):
    return rpc(k,'get_review_event_v1',dict(p_organization_id=o,p_event_id=e),denial)
def cases(e,k,denial=None,offset=0):
    return rpc(k,'list_event_disputes_v1',dict(p_event_id=e,p_limit=21,p_offset=offset),denial)
def detail(e,d,k,denial=None):
    return rpc(k,'get_event_dispute_v1',dict(p_event_id=e,p_dispute_id=d),denial)
def fence(o,e,d,k,denial=None):
    return rpc(k,'get_event_dispute_escalation_v1',dict(p_organization_id=o,p_event_id=e,p_dispute_id=d),denial)
def lock_read(e,k,denial=None):
    return rpc(k,'get_event_administrative_lock_v1',event_args(e),denial)

def rows(table,where='true'):
    return data(f"select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from {table} t where {where};")
def event_rows(table,e):
    return rows(table,"event_id="+eq_id(e))
def disputes(e):
    return event_rows(P+'a42_disputes',e)
def histories():
    # One private read, includes previous fixtures, all rows sorted deterministically.
    tables={'grant':'a42_review_grants','submission':'a42_disputes','decision':'a42_decisions','lock':'a43_locks'}
    return data("select jsonb_build_object("+','.join(quote(k)+f",(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]'::jsonb) from {P}{v} t)" for k,v in tables.items())+");")
def unchanged(before):
    assert histories()==before

def immutable(e):
    names=['public.events','public.event_roster','public.event_staff','public.event_checkpoints','public.attendance_records','public.attendance_scans',
           P+'a2_events',P+'a2_participants',P+'a2_obligations',P+'a2_checkpoint_rules',
           P+'a4_publications',P+'finalizations_v2',P+'claims_v2']
    return data("select jsonb_build_object("+','.join(quote(t)+f",(select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)),'[]'::jsonb) from {t} x where "+('id' if t=='public.events' else 'event_id')+'='+eq_id(e)+')' for t in names)+");")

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

def other_clocks(e):
    return data(f"""select jsonb_build_object('publication',(select coalesce(jsonb_agg(to_jsonb(p) order by event_id),'[]'::jsonb) from {P}a4_publications p where event_id<>{eq_id(e)}),
      'finalization',(select coalesce(jsonb_agg(to_jsonb(f) order by event_id),'[]'::jsonb) from {P}finalizations_v2 f where event_id<>{eq_id(e)}))""")

def age(e):
    global aging,restore_started
    assert aging is None and sql_count<=204 and not disputes(e)
    original=genuine(e)
    others=other_clocks(e)
    # Shift both private projections by one identical interval; real DB clock,
    # 30 seconds ahead. No public event audit or dispute history rewrite.
    shifted=data(f"""with delta as materialized (select clock_timestamp()+interval '30 seconds'-dispute_deadline as d
      from {P}a4_publications where event_id={eq_id(e)})
      select jsonb_build_object('publication',to_jsonb(p)||jsonb_build_object('published_at',p.published_at+delta.d,'dispute_deadline',p.dispute_deadline+delta.d),
      'finalization',to_jsonb(f)||jsonb_build_object('finalized_at',f.finalized_at+delta.d),'audit',to_jsonb(e))
      from {P}a4_publications p join {P}finalizations_v2 f using(event_id)
      join public.events e on e.id=p.event_id cross join delta where p.event_id={eq_id(e)}""")
    aging=(e,original,shifted,others)
    restore_started=False
    replace_clock(e,original,shifted)
    assert shifted['audit']==original['audit'] and shifted['publication']['published_at']==shifted['finalization']['finalized_at']
    assert other_clocks(e)==others
    return datetime.fromisoformat(shifted['publication']['dispute_deadline'])

def restore():
    global aging,restoring,restore_started
    if aging is None: return
    assert not restore_started, 'restoration already attempted; do not retry'
    restore_started=True
    restoring=True
    try:
        e,original,shifted,others=aging
        current=snapshot(e)
        if current!=original:
            assert current==shifted
            replace_clock(e,shifted,original)
        assert snapshot(e)==original and guard_states()=={'a4_publication_guard':'O','b2_finalization_immutable':'O'}
        assert other_clocks(e)==others
        restored.add(e)
        aging=None
    finally:
        restoring=False

def elapsed(target):
    limit=monotonic()+60
    # Use one DB clock check before and after bounded sleep, rather than issuing
    # dozens of SQL polls. Wall wait is never the authority for admission.
    current=now()
    if current<target:
        delay=(target-current).total_seconds()+0.1
        assert 0<delay<=60 and boottime()+delay<deadline-35
        sleep(delay)
    assert monotonic()<=limit and now()>=target

def create_event(o,title,rates,publish=True,enrolled=True,officer=False):
    global checkpoint_count
    assert len(events)<6 and checkpoint_count+len(rates)<=12
    n=now(); starts=(n-timedelta(hours=1)).isoformat(); ends=(n+timedelta(hours=1)).isoformat()
    audience={'regular':{'mode':'selected','pairs':[{'program_code':'QA-REV-REG','year_level':4}]},
              'officer':{'mode':'selected','pairs':[{'program_code':'QA-REV-OFF','year_level':3}]}}
    e=rpc('H','create_event_obligations_v2',dict(p_organization_id=o,p_request_id=uid(),p_title=title,p_starts_at=starts,p_ends_at=ends,p_audience=audience))['event_id']
    UUID(e); events[e]=(o,title); args=event_args(e); cps=[]
    for i,rate in enumerate(rates,1):
        cp=uid(); cps.append(cp); checkpoint_count+=1
        rpc('H','save_event_checkpoint_obligations_v2',dict(**args,p_checkpoint_id=cp,p_mode='create',p_label=title+' slot '+str(i),
            p_direction='IN',p_opens_at=starts,p_closes_at=ends,p_sort_order=i,
            p_regular_required=True,p_regular_rate_centavos=rate,p_officer_required=officer,p_officer_rate_centavos=rate if officer else 0))
    if not publish:
        assert db("select state='DRAFT' and roster_frozen_at is null from public.events where id="+eq_id(e))=='t'
        return e,cps
    preview=rpc('H','preview_event_obligations_v2',args)
    assert preview['can_freeze'] is True and preview['regular_count']==1 and preview['officer_count']==1
    rpc('H','freeze_event_obligations_v2',dict(**args,p_expected_token=preview['preview_token']))
    assignment=rpc('H','assign_event_staff_v2',dict(**args,p_staff_user_id=uid_of('T')))['assignment_id']
    prep=rpc('T','prepare_offline_capture_v2',dict(**args,p_assignment_id=assignment,p_request_id=uid()))['preparation_id']
    rpc('H','open_event_v2',dict(**args,p_acknowledge_no_prepared_staff=False))
    managed=rpc('H','get_managed_event_obligations_v2',args)
    windows=[{k:c[k] for k in ('checkpoint_id','opens_at','closes_at')} for c in managed['checkpoints']]
    rpc('H','close_event_v2',dict(**args,p_request_id=uid(),p_windows=windows,p_overlap_acknowledged=True,p_reason='Synthetic early closure'))
    completed=rpc('T','complete_offline_preparation_v2',dict(p_preparation_id=prep,p_acknowledged_count=0))
    assert completed['uploaded_count']==completed['declared_count']==0
    rpc('H','seal_offline_uploads_v2',dict(**args,p_confirm=True,p_acknowledge_unused=False,p_reason='Synthetic seal'))
    rpc('H','confirm_offline_reconciliation_v2',dict(**args,p_acknowledge_unused=False,p_reason=None))
    rpc('H','finalize_event_obligations_v2',args)
    if enrolled: genuine(e)
    else: assert db("select count(*) from "+P+"a4_publications where event_id="+eq_id(e))=='0'
    assert {r['student_id'] for r in event_rows('public.event_roster',e)}=={ids['S'],ids['H']}
    assert not event_rows('public.attendance_scans',e)
    return e,cps

def submit(e,cp,k,deadline_at=None):
    assert len(expected_rows['submission'])<12
    request=uid(); why='Synthetic student request'
    before=histories()
    result=rpc(k,'submit_attendance_dispute_v1',dict(p_event_id=e,p_checkpoint_id=cp,p_request_id=request,p_reason=why))
    assert result['replayed'] is False and result['revision']==1 and result['status']=='SUBMITTED'
    after=histories()
    row=one_append(before,after,'submission')
    assert row['event_id']==e and row['checkpoint_id']==cp and row['actor_id']==uid_of(k) and row['student_id']==ids[k]
    assert row['request_id']==request and row['reason']==why and result['dispute_id']==row['dispute_id'] and result['submitted_at']==row['submitted_at']
    if deadline_at is not None: assert datetime.fromisoformat(row['submitted_at'])<deadline_at
    return row['dispute_id']

def one_append(before,after,kind):
    for name in before:
        if name!=kind: assert after[name]==before[name]
    old,new=before[kind],after[kind]
    added=[r for r in new if r not in old]
    assert len(new)==len(old)+1 and len(added)==1 and all(r in new for r in old)
    expected_rows[kind].append(added[0])
    return added[0]

def grant_args(i):
    return dict(p_organization_id=i['org'],p_user_id=i['user'],p_active=i['active'],p_expected_head_revision=i['head'],
                p_expected_membership_revision=i['member'],p_expected_revision=i['revision'],p_request_id=i['request'])
def decision_args(i,why):
    return dict(p_event_id=i['event'],p_dispute_id=i['dispute'],p_request_id=i['request'],p_expected_revision=i['revision'],
                p_authority_token=i['token'],p_outcome=i['outcome'],p_reason=why,p_physical_evidence_examined=i['evidence'],p_escalation=i['escalation'])
def lock_args(i,why): return dict(p_event_id=i['event'],p_request_id=i['request'],p_reason=why)

def grant_wire(row):
    return dict(row,**{k:str(row[k]) for k in ('revision','head_revision','membership_revision')})
def decision_wire(row):
    return dict(dispute_id=row['dispute_id'],request_id=row['request_id'],revision=row['revision'],status=row['outcome'],
                reason=row['reason'],physical_evidence_examined=row['physical_evidence_examined'],decided_at=row['decided_at'],
                reviewer_id=row['actor_id'],authority=row['authority_token'].split(':')[0],escalation=row['revision']==3)

def receipt_row(i,why,row):
    assert row['actor_id']==i['actor'] and row['request_id']==i['request']
    if i['kind']=='grant':
        assert row['organization_id']==i['org'] and row['user_id']==i['user'] and row['active']==i['active']
        assert row['revision']==int(i['revision'])+1 and str(row['head_revision'])==i['head'] and str(row['membership_revision'])==i['member']
    elif i['kind']=='decision':
        assert row['dispute_id']==i['dispute'] and row['reviewer_student_id']==i['student'] and row['revision']==i['revision']+1
        assert row['authority_token']==i['token'] and row['outcome']==i['outcome'] and row['reason']==why and row['physical_evidence_examined']==i['evidence']
    else:
        assert row['event_id']==i['event'] and row['authority_token']==i['token'] and row['reason']==why
    return row

def expected_digest(i,why):
    common=[i[k] for k in ('version','kind','actor','org','request')]
    keys={'grant':('user','head','member','revision','active'),'decision':('student','event','dispute','token','revision','outcome','evidence','escalation'),'lock':('event','token')}[i['kind']]
    return hashlib.sha256(json.dumps(common+[i[k] for k in keys]+[why],ensure_ascii=False,separators=(',',':')).encode('utf-8')).hexdigest()

def saved(page,k,why):
    raw=page.evaluate("(key)=>sessionStorage.getItem(key)",storage_key(k))
    assert isinstance(raw,str)
    obj=json.loads(raw); assert set(obj)=={'intent','digest'}
    i=obj['intent']; assert i['version']==1 and i['actor']==uid_of(k)
    fields={'grant':{'user','head','member','revision','active'},'decision':{'student','event','dispute','token','revision','outcome','evidence','escalation'},'lock':{'event','token'}}[i['kind']]
    assert set(i)==fields|{'version','kind','actor','org','request'}
    for key in ('actor','org','request'): UUID(i[key])
    if i['kind']=='decision': assert i['student']==ids[k]
    assert obj['digest']==expected_digest(i,why)
    privacy(page,why)
    return raw,i

def privacy(page,why):
    # Legitimate rendered history and transient Server Action transport are
    # not storage. Check only client durable surfaces under the app's control.
    if not why: return
    assert page.evaluate("""(reason)=>![location.href,...Object.entries(sessionStorage).flat(),...Object.entries(localStorage).flat()]
      .some(v=>typeof v==='string'&&(v.includes(reason)||v.includes(reason.trim())||v.includes(JSON.stringify(reason).slice(1,-1))))""",why)

def storage_key(k): return 'dash:review-intent:v1:'+uid_of(k)
def slot(page,k): return page.evaluate("(key)=>sessionStorage.getItem(key)",storage_key(k))
def review_url(o,e=None,d=None):
    path=app+'/organizations/'+o+'/reviews'
    if e is not None: path+='/'+e
    if d is not None: path+='?case='+d
    return path
def grant_url(o,k): return review_url(o)+'/grants/'+uid_of(k)
def lock_url(o,e): return review_url(o,e)+'/lock'
def action_request(req,url):
    return req.method=='POST' and req.url==url and bool(req.headers.get('next-action'))
def endpoint_code(url):
    u=urlsplit(url)
    if u.netloc==urlsplit(api).netloc: return 7
    if u.netloc!=urlsplit(app).netloc: return 0
    if u.path=='/events/recovery': return 5
    if u.path.endswith('/lock'): return 3
    if '/reviews/grants/' in u.path: return 4
    if '/reviews/' in u.path and u.query.startswith('case='): return 2
    if '/reviews' in u.path: return 1
    return 6

def network_event(kind,code,req,response=None):
    network['total']=min(network['total']+1,65535)
    if kind!=3: network['unexpected_count']=min(network['unexpected_count']+1,65535)
    if network['total']>16: network['overflow']=True; return
    try:
        detail_code=(min(response.status,600) if kind==2 else
                     {'net::ERR_ABORTED':1,'net::ERR_FAILED':2,'net::ERR_CONNECTION_RESET':3,'net::ERR_CONNECTION_REFUSED':4,
                      'net::ERR_TIMED_OUT':5,'net::ERR_CONNECTION_CLOSED':6,'net::ERR_BLOCKED_BY_CLIENT':7,'net::ERR_NAME_NOT_RESOLVED':8}.get(req.failure,0))
        network['events'].append(dict(kind=kind,stage=min(stage,18),substage=substage,context=code,
            method={'POST':1,'GET':2,'HEAD':3,'OPTIONS':4,'PUT':5,'PATCH':6,'DELETE':7}.get(req.method,0),
            endpoint=endpoint_code(req.url),detail=detail_code,expected=int(kind==3),abort_state=network['abort_state']))
    except Exception:
        network['observer_error']=True
        network['events'].append(dict(kind=kind,stage=min(stage,18),substage=substage,context=code,method=1,
            endpoint=0,detail=500 if kind==2 else 0,expected=2,abort_state=network['abort_state']))
    head_correlation.link(network['events'][-1],req)

def context(browser,k=None,compact=False):
    global contexts_created,head_page
    code=10 if compact else (9 if k is None else {'H':1,'D':2,'T':3,'S':4,'A':5,'Q':6,'U':7,'X':8}[k])
    assert contexts_created<10 and len(contexts)<4
    contexts_created+=1
    c=browser.new_context(service_workers='block',viewport={'width':390 if compact else 1280,'height':900},color_scheme='dark' if compact else 'light')
    contexts.append(c)
    c.route('**/*',lambda route:route.continue_() if any(route.request.url.startswith(x+'/') for x in (app,api)) else route.abort())
    if k is not None: c.add_cookies(actors[k]['cookies'])
    p=c.new_page(); p.set_default_timeout(8000); p.set_default_navigation_timeout(8000)
    p.on('pageerror',lambda _:errors.append(True))
    def failed(req):
        if req.method=='POST':
            expected=any(req is original for original in expected_loss)
            network_event(3 if expected else 1,code,req)
    def response(res):
        if res.status>=500: network_event(2,code,res.request,res)
    def request(req):
        global action_posts
        if req.method=='POST' and req.headers.get('next-action'):
            action_posts+=1
            if action_posts>24: errors.append(True)
    p.on('requestfailed',failed); p.on('response',response); p.on('request',request)
    if code==1:
        if head_page is not None: head_correlation.bad()
        head_page=p
        main_frame=p.main_frame
        def track_request(req):
            try:
                if req.method=='POST': head_correlation.dispatch(req,min(stage,18),substage,bool(req.headers.get('next-action')),endpoint_code(req.url))
            except Exception: head_correlation.bad()
        def track_response(res):
            try:
                if res.request.method=='POST': head_correlation.response(res.request,res.status)
            except Exception: head_correlation.bad()
        def track_terminal(req,kind):
            try:
                if req.method=='POST': head_correlation.terminal(req,kind)
            except Exception: head_correlation.bad()
        def track_navigation(frame):
            if frame is main_frame: head_correlation.navigated()
        p.on('request',track_request); p.on('response',track_response)
        p.on('requestfinished',lambda req:track_terminal(req,1))
        p.on('requestfailed',lambda req:track_terminal(req,2))
        p.on('framenavigated',track_navigation)
    return c,p
def close(c):
    c.close(); contexts.remove(c)
def go(p,url):
    step(substage%1000+1)
    response=p.goto(url,wait_until='domcontentloaded')
    assert response is not None and response.ok
def no_form(p):
    expect(p.get_by_role('form',name=re.compile('^(Confirm review operation|Recover original request)$'))).to_have_count(0)
def main_text(p,s):
    expect(p.get_by_text(s,exact=True)).to_be_visible()
def link(p,url):
    # Same-origin href is an exact fixture oracle; click the real Next Link.
    href=url[len(app):]
    a=p.locator('a[href='+json.dumps(href)+']')
    expect(a).to_have_count(1,timeout=8000)
    a.click(); expect(p).to_have_url(url)
def form(p,retry=False):
    f=p.get_by_role('form',name='Recover original request' if retry else 'Confirm review operation',exact=True)
    expect(f).to_have_count(1)
    expect(f).to_be_visible()
    return f

def layout(p,compact,kind):
    # Wait for the intended destination, never qualify a loading-state fallback.
    assert kind in ('list','grant','case','lock','recovery')
    if kind=='list':
        heading=p.get_by_role('heading',name='Attendance review',exact=True)
        expect(heading).to_be_visible()
        f=None
    else:
        f=form(p,kind=='recovery')
    # No DOM dump. Observe real viewport, scroll width, visible keyboard focus.
    assert p.evaluate("()=>innerWidth===%d && document.documentElement.scrollWidth<=innerWidth" % (390 if compact else 1280))
    if f is not None:
        target=f.get_by_role('checkbox')
        target.focus()
        assert target.evaluate("(e)=>document.activeElement===e")
        p.keyboard.press('Space'); expect(target).to_be_checked()
        p.keyboard.press('Space'); expect(target).not_to_be_checked()
    else:
        target=p.get_by_role('main').get_by_role('link').first
        target.focus(); assert target.evaluate("(e)=>document.activeElement===e")
    layouts.add((compact,kind))

def combobox(f,name):
    control=f.get_by_role('combobox',name=name,exact=True)
    expect(control).to_have_count(1)
    return control

def reason_control(f,retry):
    control=f.get_by_role('textbox',name='Exact original reason' if retry else 'Reason',exact=True)
    expect(control).to_have_count(1)
    return control

def prepare(p,kind,why,operation=None,outcome=None,evidence=False,retry=False):
    # Reserve seven monotonically increasing offsets per preparation.
    # Skipped controls retain their offset; all reached boundaries use step().
    start=substage%1000
    step(start+1)  # Form availability (including hydration).
    f=form(p,retry)
    if not retry:
        if operation is not None:
            step(start+2)
            control=combobox(f,'Operation')
            control.select_option(label=operation)
            expect(control.locator('option:checked')).to_have_text(operation)
        if kind=='decision':
            step(start+3)
            control=combobox(f,'Outcome')
            control.select_option(value=outcome)
            expect(control).to_have_value(outcome)
            step(start+4)
            control=combobox(f,'Physical evidence examined')
            value='yes' if evidence else 'no'
            control.select_option(value=value)
            expect(control).to_have_value(value)
    if kind!='grant':
        step(start+5)
        control=reason_control(f,retry)
        control.fill(why)
        expect(control).to_have_value(why)
    step(start+6)
    f.get_by_role('checkbox').check()
    step(start+7)
    button=f.get_by_role('button',name='Recover exact request' if retry else 'Submit confirmed operation',exact=True)
    expect(button).to_have_count(1)
    return button

def click_attempt(button):
    global action_attempts
    step(substage%1000+1)  # Counted click boundary, including the existing caps.
    assert action_attempts<26 and action_posts<24
    action_attempts+=1
    button.click()

def act(p,k,kind,why='',operation=None,outcome=None,evidence=False,retry=False,lose=False,rejected=False,original=None,expected=None):
    """A real browser click; observe exact intent before forwarding. No replay here
    unless explicitly requested by a scenario. A withheld response is real and complete."""
    step(substage%1000+1)  # Authoritative history snapshot.
    op=head_correlation.begin(stage,substage) if p is head_page else None
    before=histories(); start=action_posts; seen=[]; saved_before=[]; callback_errors=[]
    url=p.url
    assert not (lose and (retry or rejected))
    button=prepare(p,kind,why,operation,outcome,evidence,retry)
    def intercept(route):
        req=route.request
        if not action_request(req,url): route.fallback(); return
        if seen:
            callback_errors.append(True); route.abort(); return
        seen.append(req)
        if op is not None: head_correlation.bind(op,req)
        try:
            raw,i=saved(p,k,why)
            if original is not None: assert raw==original
            assert i['kind']==kind
            if expected is not None: assert all(equal_typed(i[key],value) for key,value in expected.items())
            saved_before.append((raw,i))
            if lose:
                assert LOSS_STAGES[stage][1]==endpoint_code(req.url)
                response=route.fetch(max_retries=0,max_redirects=0,timeout=15000)
                assert response.ok and response.body()
                # Genuine completed response before abort. Independent DB
                # oracle is checked after delivery interruption; no body logged.
                expected_loss.append(req); network['abort_state']=1
                route.abort(); network['abort_state']=2
            else: route.continue_()
        except Exception:
            callback_errors.append(True)
            network['abort_state']=3
            try: route.abort()
            except Exception: pass
    step(substage%1000+1)  # Interception registration.
    p.route('**/*',intercept)
    try:
        click_attempt(button)
        if lose:
            expect(p.get_by_role('alert').filter(has_text=re.compile('Outcome unconfirmed|Recovery or storage unavailable|Retain the original intent|retain the original intent'))).to_be_visible()
        elif rejected:
            expect(p.get_by_role('alert').filter(has_text=re.compile('Backend rejected this attempt|Current identity, authority or original scope could not be verified'))).to_be_visible()
        else:
            text='Backend confirmed the exact original receipt (historical replay). Reload to see current state.' if retry else 'Backend confirmed the original request receipt. Reload to see current state.'
            main_text(p,text)
        assert not callback_errors and len(seen)==len(saved_before)==1 and action_posts==start+1
    finally:
        p.unroute('**/*',intercept)
    raw,i=saved_before[0]; after=histories(); privacy(p,why)
    if rejected:
        assert after==before
        assert slot(p,k)==(raw if retry else None)
        if op is not None: head_correlation.finish(op,seen[0])
        return raw,i,None
    if retry:
        assert after==before and slot(p,k) is None
        matching=[r for r in after[kind] if r['actor_id']==i['actor'] and r['request_id']==i['request']]
        assert len(matching)==1
        row=receipt_row(i,why,matching[0])
        if op is not None: head_correlation.finish(op,seen[0])
        return raw,i,row
    row=receipt_row(i,why,one_append(before,after,kind))
    if lose:
        assert slot(p,k)==raw
        # Exact failed Request observed within the same scenario; no broad loss exemption.
        assert sum(e['kind']==3 and e['stage']==stage for e in network['events'])==1
    else: assert slot(p,k) is None
    if op is not None: head_correlation.finish(op,seen[0])
    return raw,i,row

def deny_payload(p,k,why,raw):
    before=action_posts
    button=prepare(p,json.loads(raw)['intent']['kind'],why,retry=True)
    click_attempt(button)
    main_text(p,'Reason or original payload does not match. No request sent; retain the original intent.')
    assert action_posts==before and slot(p,k)==raw

def grant_ui(p,o,k,active,revision,member=1):
    go(p,grant_url(o,k))
    label='Grant review authority for current Staff tenure' if active else 'Revoke recorded review designation'
    raw,i,row=act(p,'H','grant',operation=label,expected=dict(org=o,user=uid_of(k),active=active,head='1',member=str(member),revision=str(revision-1)))
    current=grants(o,k)
    assert current['revision']==str(revision) and current['recorded_active']==active
    assert current['recorded_membership_revision']==str(member) and current['active']==active
    return i,row

def tenure(o,k):
    for active,rev in ((False,1),(True,2)):
        result=rpc('H','update_head_staff',dict(p_organization_id=o,p_user_id=uid_of(k),p_active=active,p_expected_revision=str(rev)))
        assert result['status']=='updated' and result['membership']['revision']==str(rev+1)
    g=grants(o,k)
    assert g['active'] is False and g['recorded_active'] is True and g['membership_revision']=='3' and g['recorded_membership_revision']=='1'

def case_ui(p,k,o,e,d,outcome,token,why,escalation=False,lose=False,evidence=False):
    go(p,review_url(o,e,d))
    label='Administrative escalation of ordinary rejection' if escalation else ('Exceptional Admin first-instance decision' if token=='admin' else 'Ordinary dispute decision')
    return act(p,k,'decision',why,operation=label,outcome=outcome,evidence=evidence,lose=lose,
        expected=dict(org=o,event=e,dispute=d,student=ids[k],token=token,revision=2 if escalation else 1,
                      escalation=escalation,outcome=outcome,evidence=evidence))

def case_projection(e,d,k,row):
    projected=detail(e,d,k)
    assert projected['decisions'][-1]==decision_wire(row)
    return projected

def lock_ui(p,k,o,e,token,why,lose=False,rejected=False):
    go(p,lock_url(o,e))
    return act(p,k,'lock',why,operation='Permanently lock this event',lose=lose,rejected=rejected,expected=dict(org=o,event=e,token=token))

def recover(p,k,raw,why,kind):
    _,i,row=act(p,k,kind,why,retry=True,original=raw)
    assert slot(p,k) is None
    return row

def reason(k):
    # Leading/trailing spaces and BMP Unicode; do not include protected data.
    return '  Synthetic review '+k+' café\n'


def decision_probe(e,d,k,token,revision=1,escalation=False,denial='42501',message=None):
    return rpc(k,'decide_attendance_dispute_v1',dict(p_event_id=e,p_dispute_id=d,p_request_id=uid(),
        p_expected_revision=revision,p_authority_token=token,p_outcome='REJECTED',
        p_reason='Synthetic denied probe',p_physical_evidence_examined=False,p_escalation=escalation),denial,message)

def lock_probe(e,k,denial,message):
    rpc(k,'lock_event_attendance_v1',dict(p_event_id=e,p_request_id=uid(),p_reason='Synthetic denied lock'),denial,message)

def assert_lock(e,k,row,target):
    l=lock_read(e,k)
    assert l['event_id']==e and l['status']=='LOCKED' and l['locked_at']==row['locked_at']
    assert datetime.fromisoformat(l['locked_at'])>=target and datetime.fromisoformat(l['dispute_deadline'])==target
    assert db("select state from public.events where id="+eq_id(e))=='FINALIZED'

def main_matrix(browser):
    global stage
    R,C,N,F=(orgs[x] for x in ('R','C','N','F'))
    step(1)
    # Setup is real authenticated RPC, NOT claimed as browser mutation.
    main,cps=create_event(R,'Synthetic Review Main',[5000,2500,0,1000])
    conflict,cc=create_event(C,'Synthetic Review Conflict',[5000],officer=True)
    lh,hc=create_event(R,'Synthetic Review Head Lock',[5000],officer=True)
    la,ac=create_event(R,'Synthetic Review Admin Lock',[2500])
    unpub,uc=create_event(N,'Synthetic Review Unenrolled',[1000],enrolled=False)
    draft,dc=create_event(R,'Synthetic Review Draft',[1000],publish=False)
    initial={e:immutable(e) for e in events}
    original=own(main)['original']
    assert original['status']=='ABSENT' and original['assessed_centavos']==8500 and original['required_checkpoint_count']==4 and original['accepted_checkpoint_count']==0
    # R01: actual denial screens AND real RPC denial, not hiding a button alone.
    before=histories()
    c,p=context(browser)
    for url,txt in ((review_url(R),'Review workspace unavailable. Verify your account.'),
                    (review_url(R,main),'Dispute review unavailable for this account.'),
                    (grant_url(R,'D'),'Review delegation unavailable.'),
                    (lock_url(R,main),'Administrative lock unavailable.'),
                    (app+'/events/recovery','Request recovery unavailable. Verify the original account.')):
        go(p,url)
        expect(p.get_by_role('alert').filter(has_text=txt)).to_be_visible()
        no_form(p)
        assert 'Synthetic Review Main' not in p.locator('body').inner_text()
    close(c)
    for k in ('S','T','X'):
        c,p=context(browser,k)
        go(p,review_url(R)); expect(p.get_by_text(re.compile('Ordinary review discovery is unavailable'))).to_be_visible()
        go(p,review_url(R,main)); main_text(p,'Disputes are unavailable. No case count or absence is assumed.')
        no_form(p)
        assert 'Synthetic Review Main' not in p.locator('body').inner_text()
        review_events(R,k,denial='42501')
        if k=='X': review_event(R,main,k,'42501')
        if k=='X':
            assert review_events(F,k)==dict(organization_id=F,authority_token='head:1',items=[])
            go(p,review_url(F)); main_text(p,'No published events on this authorized page.')
        close(c)
    uctx,u=context(browser,'U')
    go(u,review_url(R,main)); expect(u.get_by_role('alert').filter(has_text='Dispute review unavailable for this account.')).to_be_visible()
    assert rpc('U','my_account_identity')['student'] is None and rpc('U','hnu_verified_user') is True
    review_events(R,'U',denial='42501'); cases(main,'U','42501')
    unchanged(before)
    check(1,denied=True,scope_bound=True,unchanged=True)

    # R02: Head grant, separate Admin/non-reviewer denial.
    hctx,h=context(browser,'H'); dctx,d=context(browser,'D')
    g=grants(R); assert g['revision']=='0' and g['recorded_active'] is None and g['recorded_membership_revision'] is None and not g['active']
    before=histories()
    grants(R,actor='A',denial='42501'); grants(R,actor='T',denial='42501')
    for k in ('A','T'):
        rpc(k,'set_dispute_review_grant_v1',dict(p_organization_id=R,p_user_id=uid_of('D'),p_active=True,
            p_expected_head_revision='1',p_expected_membership_revision='1',p_expected_revision='0',p_request_id=uid()),'42501')
    unchanged(before)
    go(u,grant_url(R,'D')); expect(u.get_by_role('alert').filter(has_text='Review delegation unavailable')).to_be_visible(); no_form(u)
    go(h,app+'/organizations/'+R); link(h,grant_url(R,'D'))
    main_text(h,'Grant state: No grant history')
    layout(h,False,'grant')
    g1,grow=grant_ui(h,R,'D',True,1)
    go(h,grant_url(R,'D')); main_text(h,'Grant state: Recorded active and effective')
    # Same-state request is not admitted by UI or RPC; no new append.
    step(substage%1000+1)
    expect(combobox(form(h),'Operation').locator('option')).to_have_count(1)
    before=histories()
    rpc('H','set_dispute_review_grant_v1',dict(grant_args(g1),p_expected_revision='1',p_request_id=uid()),'55000','Review grant unchanged')
    unchanged(before)
    assert immutable(main)==initial[main]
    check(2,revision=1,receipt_exact=True,effective=True,unchanged=True)

    # R03: actual review-only discovery through normal navigation.
    go(d,app+'/events')  # 3001
    step(2)
    link(d,app+'/organizations/'+R+'/events')
    step(3)
    link(d,review_url(R))
    step(4)
    expect(d.get_by_role('heading',name='Attendance review',exact=True)).to_be_visible()
    step(5)
    layout(d,False,'list')
    step(6)
    page=review_events(R,'D')
    assert set(page)=={'organization_id','authority_token','items'} and page['organization_id']==R and page['authority_token']=='delegate:1:1'
    expected_order=sorted((main,lh,la),key=lambda e:(datetime.fromisoformat(initial[e][P+'a4_publications'][0]['published_at']),e),reverse=True)
    assert [x['event_id'] for x in page['items']]==expected_order
    for item in page['items']:
        e=item['event_id']; assert set(item)=={'event_id','organization_id','organization_name','title','published_at','grace_days','dispute_deadline','capture_state','administrative_state','authority_token'}
        pub=initial[e][P+'a4_publications'][0]
        assert item['organization_id']==R and item['title']==events[e][1] and item['authority_token']==page['authority_token']
        assert item['published_at']==pub['published_at'] and item['dispute_deadline']==pub['dispute_deadline'] and item['grace_days']==pub['grace_days']
        assert item['capture_state']=='FINALIZED' and item['administrative_state']=='UNLOCKED'
        if e==main: assert review_event(R,e,'D')==item
        expect(d.locator('a[href='+json.dumps(review_url(R,e)[len(app):])+']')).to_have_text(item['title'])
        assert ids['D'] not in {x['student_id'] for x in initial[e]['public.event_roster']}
    # D is neither capture assigned nor a roster participant. Use known private
    # assignment oracle from manager RPC, not absence of a capture button alone.
    assert db("select count(*) from public.event_staff where event_id in ("+','.join(eq_id(e) for e in (main,lh,la))+") and staff_user_id="+eq_id(uid_of('D')))=='0'
    link(d,review_url(R,main))
    main_text(d,'No visible disputes on this authorized page.')
    assert cases(main,'D')==dict(event_id=main,authority_token='delegate:1:1',items=[])
    go(d,review_url(R)+'?offset=20'); main_text(d,'No published events on this authorized page.')
    assert review_events(R,'D',20)==dict(organization_id=R,authority_token='delegate:1:1',items=[])
    assert review_events(R,'D',0,1)['items']==page['items'][:1]
    review_events(R,'D',0,0,'22023'); review_events(R,'D',-1,21,'22023')
    review_events(C,'D',denial='42501'); review_events(F,'H',denial='42501')
    for o,e in ((C,main),(R,draft),(R,unpub),(N,unpub)):
        review_event(o,e,'H','42501')
        go(h,review_url(o,e)); main_text(h,'Disputes are unavailable. No case count or absence is assumed.'); no_form(h)
        assert events[e][1] not in h.locator('body').inner_text()
    go(h,review_url(R)); layout(h,False,'list')
    go(h,lock_url(R,main)); layout(h,False,'lock')
    check(3,visible_count=3,scope_bound=True,ordered=True,empty=True,no_capture=True)

    # Admit only actual original missed required slots after the empty-case test.
    ds=[submit(main,cp,'S') for cp in cps]
    cd=submit(conflict,cc[0],'H')
    step(10)
    # R04: nonself & actor filtering; stale rendered revoke after real tenure change.
    go(h,review_url(C,conflict)); main_text(h,'No visible disputes on this authorized page.')
    assert cases(conflict,'H')['items']==[]
    own_h=own(conflict,'H'); assert own_h['checkpoints'][0]['dispute']['dispute_id']==cd
    go(h,app+'/attendance/'+conflict); expect(h.get_by_text('Reason: Synthetic student request',exact=True)).to_be_visible()
    detail(conflict,cd,'H','42501')
    go(h,review_url(C,conflict,cd)); expect(h.get_by_role('alert').filter(has_text='Dispute unavailable.')).to_be_visible(); no_form(h)
    assert ids['H'] not in h.get_by_role('main').inner_text()
    detail(main,cd,'H','42501')
    go(d,review_url(R,main)); assert {x['dispute_id'] for x in cases(main,'D')['items']}==set(ds)
    for cid in ds: expect(d.locator('a[href='+json.dumps(review_url(R,main,cid)[len(app):])+']')).to_be_visible()
    go(h,grant_url(R,'D'))
    tenure(R,'D')
    review_events(R,'D',denial='42501'); detail(main,ds[0],'D','42501')
    before=histories()
    act(h,'H','grant',operation='Revoke recorded review designation',rejected=True,
        expected=dict(org=R,user=uid_of('D'),member='1',head='1',revision='1',active=False))
    unchanged(before)
    go(h,grant_url(R,'D')); main_text(h,'Grant state: Recorded active but ineffective')
    check(4,denied=True,tenure_bound=True,recorded_active=True,effective=False,unchanged=True)

    # R05: revoke recorded stale designation, new grant explicitly binds current tenure.
    before=histories()
    rpc('H','set_dispute_review_grant_v1',grant_args(g1),'55000','Stale review grant')
    unchanged(before)
    grant_ui(h,R,'D',False,2,3)
    go(h,grant_url(R,'D')); main_text(h,'Grant state: Recorded revoked')
    review_events(R,'D',denial='42501')
    grant_ui(h,R,'D',True,3,3)
    assert review_events(R,'D')['authority_token']=='delegate:3:3'
    before=histories()
    decision_probe(main,ds[0],'D','delegate:1:1',denial='55000',message='Stale review authority')
    grants(R,'Q','D','42501')
    unchanged(before)
    go(d,lock_url(R,main)); expect(d.get_by_role('alert').filter(has_text='Administrative lock unavailable')).to_be_visible(); no_form(d)
    check(5,revision=3,receipt_exact=True,tenure_bound=True,effective=True)

    # R06: actual ordinary decision on missed 5000-centavo slot.
    go(d,review_url(R,main,ds[0])); layout(d,False,'case')
    before=histories()
    assert not any(x['dispute_id']==ds[0] for x in before['decision'])
    expect(d.get_by_text(re.compile('Original published status: ABSENT'))).to_be_visible()
    why=reason('excuse')
    _,i,row=case_ui(d,'D',R,main,ds[0],'APPROVED_EXCUSE','delegate:3:3',why,evidence=True)
    go(d,review_url(R,main,ds[0]))
    expect(d.get_by_text(re.compile('Decision · APPROVED EXCUSE'))).to_be_visible()
    assert case_projection(main,ds[0],'D',row)['revision']==2
    proj=own(main)
    assert proj['original']==original and proj['effective']==dict(status='ABSENT',required_checkpoint_count=3,satisfied_checkpoint_count=0,
        excused_checkpoint_count=1,reviewer_credited_checkpoint_count=0,assessed_centavos=3500,revision=5)
    assert immutable(main)==initial[main]
    check(6,revision=2,receipt_exact=True,original_centavos=8500,effective_centavos=3500,unchanged=True)

    # R07: ordinary rejection, stale real rendered form, no escalation from ordinary token.
    go(d,review_url(R,main,ds[1]))
    _,i,row=case_ui(h,'H',R,main,ds[1],'REJECTED','head:1',reason('ordinary rejection'))
    rejected_projection=case_projection(main,ds[1],'H',row)
    assert rejected_projection['revision']==2
    before=histories()
    act(d,'D','decision',reason('stale decision'),operation='Ordinary dispute decision',outcome='APPROVED_EXCUSE',rejected=True,
        expected=dict(event=main,dispute=ds[1],revision=1,token='delegate:3:3'))
    decision_probe(main,ds[1],'D','delegate:3:3',denial='55000',message='Stale dispute decision')
    assert fence(R,main,ds[1],'H')['eligible'] is False and fence(R,main,ds[0],'H')['eligible'] is False
    unchanged(before); assert rejected_projection['attendance']['effective']['assessed_centavos']==3500 and immutable(main)==initial[main]
    check(7,revision=2,receipt_exact=True,denied=True,effective_centavos=3500,unchanged=True)

    # R08: genuine dual-role caller: ordinary read token distinct from Admin escalation.
    grant_ui(h,R,'Q',True,1)
    qctx,q=context(browser,'Q')
    assert detail(main,ds[1],'Q')['authority_token']=='delegate:1:1'
    assert fence(R,main,ds[1],'Q')==dict(organization_id=R,event_id=main,dispute_id=ds[1],revision=2,eligible=True,escalation_authority_token='admin')
    _,i,row=case_ui(q,'Q',R,main,ds[1],'APPROVED_ATTENDANCE_CORRECTION','admin',reason('escalation'),escalation=True)
    assert case_projection(main,ds[1],'Q',row)['revision']==3
    go(q,review_url(R,main,ds[1])); no_form(q)
    assert fence(R,main,ds[1],'Q')['eligible'] is False
    before=histories(); decision_probe(main,ds[1],'Q','admin',2,True,'55000','Stale dispute decision'); unchanged(before)
    proj=own(main)
    assert proj['original']==original and proj['effective']==dict(status='INCOMPLETE',required_checkpoint_count=3,satisfied_checkpoint_count=1,
        excused_checkpoint_count=1,reviewer_credited_checkpoint_count=1,assessed_centavos=1000,revision=7)
    assert immutable(main)==initial[main]
    close(qctx)
    check(8,revision=3,receipt_exact=True,scope_bound=True,effective_centavos=1000,unchanged=True)

    # R09: exceptional first-instance authority requires complete positive proof.
    actx,a=context(browser,'A')
    go(a,grant_url(C,'D')); expect(a.get_by_role('alert').filter(has_text='Review delegation unavailable')).to_be_visible(); no_form(a)
    # Initial C designation is authenticated setup for the conflict oracle;
    # actual Head grant UI was exercised in R02/R05/R08, and revocation here is browser-driven.
    before=histories()
    setup_intent=dict(org=C,user=uid_of('D'),actor=uid_of('H'),head='1',member='1',revision='0',active=True,request=uid(),kind='grant')
    receipt=rpc('H','set_dispute_review_grant_v1',grant_args(setup_intent))
    row=receipt_row(setup_intent,'',one_append(before,histories(),'grant'))
    assert receipt==dict(grant_wire(row),replayed=False) and grants(C)['active'] is True
    before=histories()
    go(a,review_url(C,conflict,cd)); expect(a.get_by_role('alert').filter(has_text='Dispute unavailable.')).to_be_visible(); no_form(a)
    cases(conflict,'A','42501'); detail(conflict,cd,'A','42501'); decision_probe(conflict,cd,'A','admin')
    assert detail(conflict,cd,'D')['student_id']==ids['H']
    unchanged(before)
    tenure(C,'D')
    before=histories()
    go(a,review_url(C,conflict,cd)); expect(a.get_by_role('alert').filter(has_text='Dispute unavailable.')).to_be_visible(); no_form(a)
    cases(conflict,'A','42501'); decision_probe(conflict,cd,'A','admin')
    unchanged(before)
    grant_ui(h,C,'D',False,2,3)
    assert cases(conflict,'H')['items']==[]
    p=detail(conflict,cd,'A')
    assert p['student_id']==ids['H'] and p['authority_token']=='admin' and p['revision']==1
    assert fence(C,conflict,cd,'A')['eligible'] is False
    assert not any(x['dispute_id']==cd for x in histories()['decision'])
    check(9,denied=True,tenure_bound=True,conflict_proven=True,unchanged=True)

    # R10/R11: exceptional decision commits, genuine response is lost, case disappears.
    go(a,app+'/organizations/'+C+'/events'); link(a,review_url(C,conflict))
    link(a,review_url(C,conflict,cd))
    awhy=reason('exceptional rejection')
    raw,ai,arow=case_ui(a,'A',C,conflict,cd,'REJECTED','admin',awhy,lose=True)
    go(a,review_url(C,conflict,cd)); expect(a.get_by_role('alert').filter(has_text='Dispute unavailable.')).to_be_visible(); no_form(a)
    before=histories()
    detail(conflict,cd,'A','42501'); cases(conflict,'A','42501')
    # First-instance Admin rejection is terminal, not ordinary rejected escalation.
    decision_probe(conflict,cd,'A','admin',2,True,'55000','Stale dispute decision')
    unchanged(before)
    assert slot(a,'A')==raw
    check(10,forwarded_posts=1,revision=2,receipt_exact=True,retained_exact=True,reason_absent=True,digest_match=True,disappeared=True)
    go(a,app+'/events/recovery'); layout(a,False,'recovery')
    expect(reason_control(form(a,True),True)).to_have_value('')
    deny_payload(a,'A',awhy.strip(),raw)
    before=histories()
    replay=recover(a,'A',raw,awhy,'decision'); assert replay==arow
    rpc('A','decide_attendance_dispute_v1',decision_args(ai,awhy.strip()),'23505','Dispute request conflicts')
    unchanged(before); privacy(a,awhy)
    close(actx)
    check(11,posts=1,replayed=True,receipt_exact=True,storage_cleared=True,unchanged=True,reason_absent=True)

    # R12/R13 share one lost decision and one original intent. Use a compact
    # context for H, then keep its document through the cross-mount fault checks.
    close(hctx)
    hctx,h=context(browser,'H',compact=True)
    go(h,review_url(R)); layout(h,True,'list')
    go(h,grant_url(R,'D')); layout(h,True,'grant')
    go(h,lock_url(R,main)); layout(h,True,'lock')
    go(h,review_url(R,main,ds[2])); layout(h,True,'case')
    hwhy=reason('zero slot')
    raw,hi,hrow=case_ui(h,'H',R,main,ds[2],'APPROVED_EXCUSE','head:1',hwhy,lose=True)
    before=histories(); posts=action_posts
    # Count-only call-through instrumentation. Explicit owned storage
    # perturbations, no mock of product action or original UUID.
    sentinel=uid()
    h.evaluate("""(s)=>{window.__qaDocument=s;window.__qaUUIDCalls=0;
      const original=crypto.randomUUID;window.__qaRestoreUUID=()=>{crypto.randomUUID=original};
      crypto.randomUUID=function(){window.__qaUUIDCalls++;return original.call(this)};}""",sentinel)
    def change_slot(value):
        h.evaluate("""([k,v])=>{if(v===null)sessionStorage.removeItem(k);else sessionStorage.setItem(k,v);
          window.dispatchEvent(new Event('storage'));}""",[storage_key('H'),value])
    def blocked():
        main_text(h,'Stored intent changed or disappeared without a verified disposition. No new request will be sent. Seek authorized reconciliation.')
        expect(h.get_by_role('form',name=re.compile('^(Confirm review operation|Recover original request)$'))).to_have_count(0)
        assert h.evaluate("()=>window.__qaUUIDCalls")==0 and action_posts==posts
        assert h.evaluate("()=>window.__qaDocument")==sentinel
    change_slot(None); blocked(); assert slot(h,'H') is None
    replacement=json.loads(raw); replacement['intent']['request']=uid()
    replacement['digest']=expected_digest(replacement['intent'],hwhy)
    changed=json.dumps(replacement,ensure_ascii=False,separators=(',',':'))
    change_slot(changed); blocked(); assert slot(h,'H')==changed
    link(h,app+'/organizations/'+R+'/events')
    link(h,lock_url(R,main)); blocked(); assert slot(h,'H')==changed
    change_slot(None); blocked()
    change_slot(raw); assert slot(h,'H')==raw
    h.get_by_role('link',name='Recover the exact original request',exact=True).click()
    expect(h).to_have_url(app+'/events/recovery')
    assert h.evaluate("()=>window.__qaDocument")==sentinel and h.evaluate("()=>window.__qaUUIDCalls")==0
    expect(reason_control(form(h,True),True)).to_have_value('')
    layout(h,True,'recovery')
    h.evaluate("()=>window.__qaRestoreUUID()")
    unchanged(before); assert action_posts==posts; privacy(h,hwhy)
    check(12,forwarded_posts=1,posts=0,uuid_calls=0,retained_exact=True,blocked=True,document_same=True,reason_absent=True,digest_match=True,receipt_exact=True)

    # R13: change genuine cookies, retain stale H form. Later denial is not
    # proof of noncommit; require actual action POST and retained original.
    posts=action_posts; before=histories()
    hctx.clear_cookies(); hctx.add_cookies(actors['X']['cookies'])
    assert rpc('X','my_account_identity')['student']['student_id']==ids['X']
    act(h,'H','decision',hwhy,retry=True,rejected=True,original=raw)
    assert slot(h,'H')==raw; unchanged(before)
    go(h,app+'/events/recovery')
    main_text(h,'No retained request is available in this tab. This does not prove that no earlier request committed. If an outcome was lost, seek authorized reconciliation before acting again.')
    assert hi['request'] not in h.get_by_role('main').inner_text() and slot(h,'H')==raw
    hctx.clear_cookies(); hctx.add_cookies(actors['H']['cookies'])
    go(h,app+'/events/recovery')
    assert recover(h,'H',raw,hwhy,'decision')==hrow
    unchanged(before)
    _,_,row=case_ui(h,'H',R,main,ds[3],'APPROVED_ATTENDANCE_CORRECTION','head:1',reason('next legitimate operation'))
    assert case_projection(main,ds[3],'H',row)['revision']==2 and action_posts==posts+3
    assert len(histories()['decision'])==len(before['decision'])+1
    projection=own(main)
    assert projection['original']==original and projection['effective']['assessed_centavos']==0 and immutable(main)==initial[main]
    check(13,posts=3,denied=True,identity_bound=True,retained_exact=True,replayed=True,storage_cleared=True,receipt_exact=True,new_rows=1,effective_centavos=0)

    # R14: before a genuine future deadline, Head may try but Backend rejects.
    before=histories()
    assert datetime.fromisoformat(lock_read(main,'H')['dispute_deadline'])>now()
    lock_ui(h,'H',R,main,'head:1',reason('premature'),rejected=True)
    lock_probe(main,'H','55000','Dispute deadline not reached')
    lock_probe(main,'D','42501','Clearance unavailable')
    go(h,lock_url(C,main)); expect(h.get_by_role('alert').filter(has_text='Administrative lock unavailable')).to_be_visible(); no_form(h)
    unchanged(before); assert lock_read(main,'H')['status']=='UNLOCKED' and slot(h,'H') is None
    check(14,denied=True,denial_code=3,unchanged=True,storage_cleared=True)

    # Capture Admin manager navigation while both lock events still have genuine chronology.
    go(u,app+'/organizations/'+R+'/events'); link(u,lock_url(R,la))
    # R15: hidden global pending case, one artificial clock seam at a time.
    try:
        target=age(lh)
        hd=submit(lh,hc[0],'H',target)
        elapsed(target)
        go(h,review_url(R,lh)); main_text(h,'No visible disputes on this authorized page.')
        assert cases(lh,'H')['items']==[]
        assert len(disputes(lh))==1 and not any(x['dispute_id']==hd for x in histories()['decision'])
        before=histories()
        lock_ui(h,'H',R,lh,'head:1',reason('global pending'),rejected=True)
        lock_probe(lh,'H','55000','Unresolved attendance disputes')
        unchanged(before)
        _,_,row=case_ui(d,'D',R,lh,hd,'APPROVED_EXCUSE','delegate:3:3',reason('after deadline'))
        assert datetime.fromisoformat(row['decided_at'])>=target
        assert case_projection(lh,hd,'D',row)['revision']==2
        _,li,lrow=lock_ui(h,'H',R,lh,'head:1',reason('Head permanent lock'))
        assert_lock(lh,'H',lrow,target)
        go(d,review_url(R,lh,hd)); main_text(d,'Capture: FINALIZED · Administrative status: LOCKED'); no_form(d)
        assert review_event(R,lh,'D')['administrative_state']=='LOCKED'
        before=histories(); lock_probe(lh,'H','55000','Event administratively locked'); unchanged(before)
    finally:
        restore()
    assert lh in restored and immutable(lh)==initial[lh]
    check(15,clock_artificial=True,clock_restored=True,guards_restored=True,pending_count=1,visible_count=0,denial_code=3,locked=True,finalized=True,receipt_exact=True,unchanged=True)

    # R16: verified unlinked Admin can lock, unused escalation closes. Real
    # lost lock response, explicit same request/reason replay despite LOCKED.
    try:
        target=age(la)
        ad=submit(la,ac[0],'S',target)
        elapsed(target)
        _,_,row=case_ui(h,'H',R,la,ad,'REJECTED','head:1',reason('unused escalation'))
        assert case_projection(la,ad,'H',row)['revision']==2
        assert fence(R,la,ad,'Q')['eligible'] is True
        assert len(disputes(la))==1 and sum(x['dispute_id']==ad for x in histories()['decision'])==1
        uwhy=reason('Admin permanent lock')
        raw,ui,urow=lock_ui(u,'U',R,la,'admin',uwhy,lose=True)
        assert_lock(la,'U',urow,target)
        assert fence(R,la,ad,'Q')==dict(organization_id=R,event_id=la,dispute_id=ad,revision=2,eligible=False,escalation_authority_token=None)
        before=histories()
        cases(la,'A','42501')
        decision_probe(la,ad,'Q','admin',2,True,'55000','Event administratively locked')
        unchanged(before)
        go(h,review_url(R,la,ad)); main_text(h,'Capture: FINALIZED · Administrative status: LOCKED'); no_form(h)
        go(u,lock_url(R,la)); main_text(u,'Administrative status: LOCKED'); no_form(u)
        go(u,app+'/events/recovery'); expect(reason_control(form(u,True),True)).to_have_value('')
        deny_payload(u,'U',uwhy.strip(),raw)
        assert recover(u,'U',raw,uwhy,'lock')==urow
        rpc('U','lock_event_attendance_v1',lock_args(ui,uwhy.strip()),'23505','Clearance request conflicts')
        lock_probe(la,'U','55000','Event administratively locked')
        unchanged(before); privacy(u,uwhy)
    finally:
        restore()
    assert la in restored and immutable(la)==initial[la]
    check(16,clock_artificial=True,clock_restored=True,guards_restored=True,forwarded_posts=1,replayed=True,storage_cleared=True,locked=True,finalized=True,receipt_exact=True,reason_absent=True,digest_match=True,unchanged=True)
    close(uctx)

    # R17: owned client-storage fault injection, no valid unresolved entry
    # fabricated; R12 already covers observed valid missing/replaced entry.
    before=histories(); posts=action_posts
    go(h,lock_url(R,main)); assert slot(h,'H') is None
    k=storage_key('H')
    h.evaluate("""k=>{sessionStorage.setItem(k,'not-json');window.dispatchEvent(new Event('storage'));}""",k)
    expect(h.get_by_role('alert').filter(has_text='Original intent is unavailable, corrupted')).to_be_visible(); no_form(h)
    h.evaluate("""k=>{sessionStorage.removeItem(k);window.dispatchEvent(new Event('storage'));}""",k)
    expect(form(h)).to_be_visible()
    h.evaluate("""k=>{const get=Storage.prototype.getItem;window.__qaRestoreGet=()=>{Storage.prototype.getItem=get};
      Storage.prototype.getItem=function(key){if(this===sessionStorage&&key===k)throw Error('synthetic read failure');return get.call(this,key)};
      window.dispatchEvent(new Event('storage'));}""",k)
    try:
        expect(h.get_by_role('alert').filter(has_text='Original intent is unavailable, corrupted')).to_be_visible(); no_form(h)
    finally:
        h.evaluate("()=>{window.__qaRestoreGet();window.dispatchEvent(new Event('storage'))}")
    expect(form(h)).to_be_visible()
    h.evaluate("""k=>{const set=Storage.prototype.setItem;window.__qaRestoreSet=()=>{Storage.prototype.setItem=set};
      Storage.prototype.setItem=function(key,value){if(this===sessionStorage&&key===k)throw Error('synthetic write failure');return set.call(this,key,value)};}""",k)
    fault_reason=reason('storage failure')
    try:
        click_attempt(prepare(h,'lock',fault_reason,'Permanently lock this event'))
        main_text(h,'Recovery or storage unavailable. Do not replace an unresolved request; seek authorized reconciliation.')
    finally:
        h.evaluate("()=>window.__qaRestoreSet()")
    assert action_posts==posts and slot(h,'H') is None
    privacy(h,fault_reason); unchanged(before)
    check(17,posts=0,blocked=True,reason_absent=True,unchanged=True)

    # R18: exact append-only deltas and all original event data unchanged.
    # Aged events are inspected only with private read-only SQL after restoration,
    # not used for further business RPC/UI actions.
    for e,snap in initial.items(): assert immutable(e)==snap
    after=histories()
    for kind,old in baseline.items():
        assert len(after[kind])==len(old)+len(expected_rows[kind])
        assert all(r in after[kind] for r in old+expected_rows[kind])
    assert set(restored)=={lh,la} and guard_states()=={'a4_publication_guard':'O','b2_finalization_immutable':'O'}
    assert len(events)==6 and checkpoint_count==9 and contexts_created==10 and len(expected_rows['submission'])==7
    assert len(expected_rows['grant'])==6 and len(expected_rows['decision'])==8 and len(expected_rows['lock'])==2
    assert layouts=={(c,k) for c in (False,True) for k in ('list','case','grant','lock','recovery')}
    close(dctx); close(hctx)
    network['correlation']=head_correlation.snapshot(network['events'],closed=True)
    assert not contexts and not errors and network_valid(network,complete=True)
    assert action_attempts<=26 and action_posts<=24 and action_posts<=action_attempts and rpc_count<=180 and sql_count<=220
    # Successful matrix: 23 action POSTs plus three local negative clicks (R11, R16, R17).
    assert (action_attempts,action_posts)==(26,23)
    check(18,desktop_width=1280,compact_width=390,keyboard=True,overflow=False,exceptions=0,unchanged=True,clock_restored=True,guards_restored=True)

def runtime():
    global app,api,private,actors,ids,orgs,P,http,deadline,stage,substage,report,network,expected_loss,errors,contexts
    global head_correlation,head_page
    global contexts_created,action_attempts,action_posts,rpc_count,sql_count,aging,restoring,restore_started,restored,events,checkpoint_count,layouts,expected_rows,baseline,expect
    boundary()
    from playwright.sync_api import sync_playwright, expect, TimeoutError as PlaywrightTimeoutError
    app='http://127.0.0.1:3100'; api=os.environ['NEXT_PUBLIC_SUPABASE_URL']
    private=pathlib.Path(os.environ['QA_PRIVATE'])
    fixture=json.loads((private/'review-sessions.json').read_text())
    actors,ids,orgs=fixture['actors'],fixture['students'],fixture['orgs']
    assert set(actors)==set('HDTS AQUX'.replace(' ','')) and set(ids)==set('HD TSAQX'.replace(' ','')) and set(orgs)==set('RCNF')
    assert len({UUID(v) for v in orgs.values()})==4 and len({UUID(v['id']) for v in actors.values()})==8
    P='offline_b1_private.'; http=build_opener(ProxyHandler({}),NoRedirect())
    deadline=int(os.environ['QA_REVIEW_DEADLINE'])
    stage=1; substage=0
    report=[dict(scenario=n,result='NOT_RUN',observed={}) for n in NAMES]
    network=empty_network(); expected_loss=[]; errors=[]; contexts=[]
    head_correlation=HeadCorrelation(); head_page=None
    contexts_created=action_attempts=action_posts=rpc_count=sql_count=checkpoint_count=0
    aging=None; restoring=False; restore_started=False; restored=set(); events={}; layouts=set()
    expected_rows={k:[] for k in ('grant','submission','decision','lock')}
    baseline=None; failure=False
    def interrupted(signum,frame):
        raise RuntimeError('review budget interrupted')
    signal.signal(signal.SIGTERM,interrupted); signal.signal(signal.SIGINT,interrupted)
    try:
        classifier_self_test(PlaywrightTimeoutError)
        baseline=histories()
        with sync_playwright() as p:
            browser=p.chromium.launch()
            print('Chromium',browser.version,flush=True)
            try:
                main_matrix(browser)
            finally:
                browser.close()
        network['correlation']=head_correlation.snapshot(network['events'],closed=True)
        assert stage==19 and network_valid(network,complete=True) and not errors
    except BaseException as exc:
        failure=True
        idx=min(stage,18)-1
        kind=exception_kind(exc,PlaywrightTimeoutError)
        report[idx]=dict(scenario=NAMES[idx],result='FAIL',observed=dict(substage=substage,exception_kind=kind))
        # Private stdout/stderr only; no raw exception in public receipts.
    finally:
        try:
            restore()
        except BaseException:
            failure=True
            idx=min(stage,18)-1
            report[idx]=dict(scenario=NAMES[idx],result='FAIL',observed=dict(substage=substage,exception_kind=8))
        network['correlation']=head_correlation.snapshot(network['events'],closed=True)
        if not failure and (stage!=19 or errors or not network_valid(network,complete=True)):
            failure=True
            report[-1]=dict(scenario='R18',result='FAIL',observed=dict(substage=substage,exception_kind=1))
        report[-1]['observed']['network']=network
        temp=private/'review-results.tmp'
        temp.write_text(json.dumps(report,separators=(',',':')),encoding='utf-8')
        os.replace(temp,private/'review-results.json')
        # Fixed numeric counters only, private log. The runner only emits
        # validated results and allowlisted Chromium version.
        print('Review counters',action_attempts,action_posts,rpc_count,sql_count,contexts_created,flush=True)
    return 1 if failure or stage!=19 else 0

if __name__=='__main__':
    if sys.flags.optimize: raise SystemExit(1)
    if sys.argv[1:]==['--self-test']:
        self_test()
    elif sys.argv[1:]==['--not-run']:
        rows=[dict(scenario=n,result='NOT_RUN',observed={}) for n in NAMES]
        rows[-1]['observed']['network']=empty_network()
        assert validate(rows)
        print(json.dumps(rows,separators=(',',':')))
    elif len(sys.argv)==3 and sys.argv[1]=='--validate':
        try:
            result=json.loads(pathlib.Path(sys.argv[2]).read_text(encoding='utf-8'))
            if not validate(result): raise SystemExit(1)
        except (ValueError,OSError,TypeError,KeyError):
            raise SystemExit(1)
    elif len(sys.argv)==1:
        raise SystemExit(runtime())
    else:
        raise SystemExit(1)
