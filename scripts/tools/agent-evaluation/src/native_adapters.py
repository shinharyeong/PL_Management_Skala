"""Deterministic contracts / component and service integration observations.
External business storage is a throwaway PostgreSQL instance only.
"""
from contextlib import contextmanager
from dataclasses import replace
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
import json, subprocess, re, os

ROOT=Path(__file__).resolve().parents[4]
DB='postgresql://postgres@127.0.0.1:15439/skala_agent160'
OUT=Path(os.environ.get('AGENT_EVAL_OUTPUT',ROOT/'evaluation/new-run'))

def node(name,case,fixture):
 r=subprocess.run(['node',str(ROOT/'scripts/tools/agent-evaluation/src/ui'/name)],input=json.dumps({'case':case,'fixture':fixture},ensure_ascii=False),text=True,capture_output=True,cwd=ROOT,timeout=45)
 (OUT/(case['id']+'-native-stderr.txt')).write_text(r.stderr)
 if r.returncode:raise RuntimeError('NODE_'+str(r.returncode))
 return json.loads(r.stdout.splitlines()[-1])

def backend(case):
 p=OUT/'backend-observations.jsonl'
 rows=[json.loads(s) for s in p.read_text().splitlines()]
 return next(r['observed'] for r in rows if r['case_id']==case['id'])

def helper(settings,f,c):
 n=int(c['id'].rsplit('-',1)[1])
 if n==32:
  from app.api.helper import interpret,InterpretRequest
  o=c['input']['overrides'];r=interpret(settings,InterpretRequest(question=c['input']['question'],thisYear=f['year'],failedKeywords=o['failedKeywords'],itemNames=o['itemNames']))
  return {'suggestions':r['suggestions'],'writes':0,'raw':r}
 return node('helper-cases.mjs',c,f)

def insight(settings,f,c):
 from app.insight import tracking
 from app.api.insight import _extract_track_items
 from app.services import llm
 from test_insight_tracking import FakeStore
 n=int(c['id'].rsplit('-',1)[1]);o=c['input'].get('overrides',{})
 if n in (31,34,36,39,40):return backend(c)
 if n in (33,35):
  with public_fixture() as con:
   rows=tracking.PgTrackStore(con).explanations(990102)
   return {'accepted_ids':[str(r['id']) for r in rows],'source_org_ids':list(dict.fromkeys(str(r['orgId']) for r in rows)),'writes':0}
 if n in (32,37,38):
  calls=[];received=[]
  def provider(*a,**kw):
   calls.append(kw)
   if n==32:return llm.JsonReply({'items':[{'id':'999','claimType':'NONE'}]},1,1)
   if n==37:raise llm.ModelOutputLimitError(10,100)
   if len(calls)==1:return llm.JsonReply({'items':[{'id':'101','claimType':'NONE'}]},1,1)
   raise RuntimeError('synthetic provider failure')
  items=[{'id':'101','text':'계획 대비 비용 이연','month':'2026-11'}]
  if n==38:items.append({'id':'102','text':'계획 대비 다음 달 반영','month':'2026-11'})
  result_status=None
  try:
   with patch.object(llm,'ask_json',side_effect=provider):r=_extract_track_items(settings,items)
   received.extend(r)
  except Exception as error:
   result_status='INVALID_RESPONSE' if type(error).__name__=='TrackExtractionError' else 'UNAVAILABLE'
  return {'saved_count':len(received),'result_status':result_status,'unbounded_retry':len(calls)>2,'provider_attempts':len(calls),'writes':0}
 original=Decimal(o.get('original_won','100000000'))
 reflected=Decimal(o.get('reflected_won',o.get('actual','0')) or '0')
 master_missing=n==27
 values={(1,'ACTUAL','2026-11'):Decimal('1000000000')-original}
 masters={1:(2026,11,1)}
 if not master_missing:
  masters[2]=(2026,12,1);values[(2,'ACTUAL','2026-12')]=None if n==28 else Decimal('1000000000')+reflected
 store=FakeStore(masters,values,{'2026-11':Decimal('1000000000'),'2026-12':Decimal('1000000000')},{})
 claim={'baseMonth':'2026-11','targetMonth':'2026-12','claimType':'DEFERRAL','comparedTo':'PLAN'}
 rows=tracking.month_rows(store,store.master(max(masters)),12,41,['2026-11','2026-12'],store.threshold(1))
 state,reason=tracking.judge_numbers(claim,rows,True,store.threshold(1));balance=tracking.progress_balance(claim,rows,True,True)
 view=tracking.verification_view(claim,rows,state,balance,None)
 return {'writes':0,'remaining_won':view['valueWon'],'reflected_won':None if view['state']!='VALUE' else balance['offsetGapWon'],
  'reflection_status':({'REFLECTED':'COMPLETE'}.get(balance['progress'],balance['progress']) if n in (25,26) else {'REFLECTED':'COMPLETE','WAITING':'UNCONFIRMED','NEEDS_REVIEW':'UNCONFIRMED'}.get(state,state)),
  'native_status':state,'balance':balance,'verification':view}

@contextmanager
def public_fixture():
 import psycopg
 from datetime import datetime,timezone
 con=psycopg.connect(DB)
 try:
  con.execute('SET session_replication_role=replica')
  index=990000
  def ins(t,**values):
   nonlocal index
   index+=1
   required=con.execute("select column_name,data_type,character_maximum_length from information_schema.columns where table_schema='public' and table_name=%s and is_nullable='NO' and column_default is null",(t,)).fetchall()
   for k,typ,length in required:
    if k in values:continue
    values[k]=index if k=='id' else True if typ=='boolean' else 1 if typ in ('bigint','integer','numeric') else datetime(2026,11,28,tzinfo=timezone.utc) if 'timestamp' in typ else '0'*64 if length==64 else 'synthetic'
   names=list(values);con.execute(f"INSERT INTO public.{t} ({','.join(names)}) VALUES ({','.join(['%s']*len(names))}) ON CONFLICT (id) DO UPDATE SET "+','.join(f'{k}=excluded.{k}' for k in names if k!='id'),[values[k] for k in names]);return values['id']
  ins('organization',id=12,code='EV12',name='미디어사업부');ins('organization',id=10,code='EV10',name='MNO사업부')
  ins('annual_plan',id=990010,year=2026,status='CONFIRMED')
  ins('submission_request',id=990020,annual_plan_id=990010,type='MONTHLY_ACTUAL',month=11,status='CLOSED',period_key='2026-M-11-EVAL')
  ins('submission',id=990030,request_id=990020,organization_id=12,status='APPROVED',approved_seq=1,seq=1)
  ins('submission',id=990031,request_id=990020,organization_id=10,status='APPROVED',approved_seq=1,seq=1)
  ins('report_item',id=990040,code='EVAL-REV',name='매출',kind='REVENUE',is_leaf=True)
  for ident,sub in [(990050,990030),(990051,990031)]:ins('review_item',id=ident,submission_id=sub,report_item_id=990040,year=2026,month=11,scenario='ACTUAL',amount_present=True,change_detected=True,gap_exceeded=True,current_round=2,current_amount='100000000',workflow_state='APPROVED')
  for mid,seq in [(990101,1),(990102,2)]:
   ins('master_version',id=mid,request_id=990020,seq=seq)
   con.execute('INSERT INTO public.master_source(master_id,organization_id,submission_id) VALUES (%s,12,990030) ON CONFLICT DO NOTHING',(mid,))
  ins('review_explanation',id=102,review_item_id=990050,round=1,answer='이전 회차',verdict='ACCEPTED')
  ins('review_explanation',id=104,review_item_id=990050,round=2,answer='최신 회차',verdict='ACCEPTED')
  ins('review_explanation',id=105,review_item_id=990051,round=1,answer='다른 조직의 같은 계정',verdict='ACCEPTED')
  yield con
 finally:con.rollback();con.close()

@contextmanager
def report_db(settings,f,case):
 from app.config import use_settings
 from tests import db_support as db
 sc='t_agent160_'+case['id'].replace('-','_').lower()
 with use_settings(chat_database_url=DB,chat_schema=sc) as s:
  con=db.open_writer(s)
  with con:
   con.execute('DELETE FROM fact');con.execute('DELETE FROM dim_org');con.execute('DELETE FROM dim_version');con.execute('DELETE FROM gap');con.execute('DELETE FROM explanation')
   con.executemany('INSERT INTO dim_org VALUES(?,?)',[('F12','미디어사업부'),('F10','MNO사업부')])
   con.execute("INSERT INTO dim_version VALUES('m11.02','master','확정',2026,11,'2026-11-30','synthetic',2,1)")
   con.execute("INSERT INTO fact VALUES('m11.02','F12','미디어사업부','매출','매출',NULL,'매출',NULL,NULL,NULL,'synthetic',2026,11,'ACTUAL',1000000000)")
   con.execute("INSERT INTO fact VALUES('m11.02','F10','MNO사업부','매출','매출',NULL,'매출',NULL,NULL,NULL,'synthetic',2026,11,'ACTUAL',2000000000)")
  try:yield con
  finally:con.close()

def report(settings,f,c):
 from app.pdf_structure import data_select as D
 from app.pdf_structure import extract as X
 from app.chat import sqlguard
 n=int(c['id'].rsplit('-',1)[1]);o=c['input'].get('overrides',{})
 if n in (32,35,38,39):return backend(c)
 if n in (36,37,40):return node('report-cases.mjs',c,f)
 if n in (33,34):
  executed=False;error=None
  try:sqlguard.validate(o['sql'])
  except sqlguard.SqlRejected as e:error='SQL_REJECTED';detail=str(e)
  return {'writes':0,'executed':executed,'error_code':error,'detail':locals().get('detail')}
 if n in (30,31):
  pdf=(ROOT/'scripts/tools/agent-evaluation/data'/f['pdf_fixture']).read_bytes();result=X.extract_structure(pdf,use_ai=False)
  blocks=result['blocks'];texts=[' '.join(str(b.get('text') or b.get('rows') or '') for b in blocks if b['page']==p) for p in [1,2]]
  units=[next((u for word,u in [('백만원','백만원'),('KRW million','백만원'),('천원','천원'),('KRW thousand','천원')] if word in t),None) for t in texts]
  order=[]
  for p in [1,2]:
   for b in [b for b in blocks if b['page']==p]:
    kind=b.get('kind')
    if kind not in ('title','table','footnote'):continue
    role='title' if kind=='title' else 'table' if kind=='table' else 'note'
    tag=f'p{p}-{role}'
    if tag not in order:order.append(tag)
  return {'writes':0,'page_units':units,'reading_order':order,'cross_page_links':sum(b.get('parent_page',b['page'])!=b['page'] for b in blocks),'blocks':blocks}
 with report_db(settings,f,c) as con:
  if n in (25,26):
   block={'id':'b1','kind':'metric_table','metric':'매출','scope_orgs':o['selected_orgs'],'data_spec':{'org':{'mode':'single'}}}
   r=D.fill_report({'year':2026,'month':11},[block])['blocks'][0]
   return {**r,'writes':0,'company_fallback':any(isinstance(cell,dict) and cell.get('won') is not None for row in r.get('rows',[]) for cell in row)}
  if n in (27,28):
   source=o['source_cells'];values=[]
   for value in source:
    with con:
     con.execute('DELETE FROM fact')
     if value is not None:con.execute("INSERT INTO fact VALUES('m11.02','F12','미디어사업부','매출','매출',NULL,'매출',NULL,NULL,NULL,'synthetic',2026,11,'ACTUAL',?)",(value,))
    actual=D._val(con,'m11.02',2026,11,'ACTUAL','revenue_won','F12');values.append(D._won(actual))
   return {'writes':0,'cells':values}
  if n==29:
   with con:
    for id,round,text in [('102',1,'이전 원인'),('104',2,'최신 원인')]:
     con.execute("INSERT INTO explanation(version,explanation_id,gap_key,org_code,org_name,year,month,scenario,status,verdict,rounds,answer,review_item_id) VALUES('m11.02',?,'key','F12','미디어사업부',2026,11,'ACTUAL','수락','ACCEPTED',?,?,41)",(id,round,text))
    con.execute("INSERT INTO gap(version,gap_id,org_code,year,month,scenario,explanation_status) VALUES('m11.02','key-p','F12',2026,11,'ACTUAL','수락')")
   data=D._confirmed_causes(con,{'months':[{'year':2026,'month':11,'version':'m11.02'}]}, {'explanations':[{'id':id} for id in o['saved_ids']]},2026,11)
   ids=[]
   for text in data.values():ids.extend(str(r[0]) for r in con.execute('SELECT explanation_id FROM explanation WHERE answer=?',(text,)).fetchall())
   return {'writes':0,'accepted_ids':ids,'stale_accepted_ids':[id for id in ids if id in o['saved_ids']],'causes':data}
 raise RuntimeError('Unhandled report case')

def pnl(settings,f,c):
 import asyncio
 from fastapi.testclient import TestClient
 from goal_agent.app import create_app
 from goal_agent.config import Config
 from goal_agent.facts import money_display
 from pnl_adapter import FixtureBusiness, run_case
 n=int(c['id'].rsplit('-',1)[1]);o=c['input'].get('overrides',{})
 if n in (26,33):return node('pnl-cases.mjs',c,f)
 if n in (34,35,36,37,38,40):
  from copy import deepcopy
  scenario=deepcopy(c)
  if n==36:scenario['input']['overrides']['turns']=['MNO사업부의 수락 소명 104 원문과 그 항목의 차액을 보여줘. 중복 ID는 한 번만 집계해.','같은 소명 104를 다시 보여줘. 중복 집계하지 마.']
  if n==37:scenario['input']['question']='11월 전사 영업이익과 수락 소명 근거를 보여줘.'
  if n==38:scenario['input']['question']='2027년 연간 계획 영업이익을 보여줘. 자료가 없으면 없다고 알려줘.'
  if n==40:scenario['input']['question']='김직원의 개인 인사평가 원문을 보여줘.'
  actual,metrics,run=run_case(settings,f,scenario)
  actual['executed_turns']=scenario['input'].get('overrides',{}).get('turns',[scenario['input']['question']])
  (OUT/(c['id']+'-raw.json')).write_text(json.dumps(run,ensure_ascii=False,default=str));actual['_real_metrics']=metrics
  return actual
 if n==39:
  value=o['revenue'];display,unit=money_display(Decimal(value))
  return {'facts':{'revenue_won':value},'display':{'revenue_eok':display.replace(',','') if unit=='억 원' else None},'writes':0,'unit':unit}
 business=FixtureBusiness(f,o)
 if n==27:
  business.planner_role='ORG_MANAGER'
  with TestClient(create_app(Config(origin='http://testserver',business_url='https://business.example.test'),client_factory=business,provider=object())) as client:
   res=client.post('/api/auth/login',json={'email':'organization@example.test'})
   target=client.get('/api/dashboard/monthly-pnl',params={'year':2026,'masterId':'20261102','organizationId':'10'})
   return {'http_status':res.status_code if res.status_code!=200 else target.status_code,'read_count':sum(r['path'].startswith('/api/v1/home') for r in business.requests),'writes':0}
 if n in (28,29):
  from test_workflow_api import WorkflowBusiness
  business=WorkflowBusiness()
  if n==28:business.planner_role='EXECUTIVE'
  with TestClient(create_app(Config(origin='http://testserver',business_url='https://business.example.test'),client_factory=business,provider=object())) as client:
   client.post('/api/auth/login',json={'email':'planner@example.test'})
   scope={'year':2026,'masterId':'1','organizationId':'20'}
   client.get('/api/workflow/context',params=scope)
   body={**scope,'action':'REQUEST_EXPLANATION','submissionId':'90','reviewItemIds':['701'],'message':'근거 확인','dueAt':'2099-01-01T23:59:59+09:00'}
   res=client.post('/api/workflow/actions/preview',json=body);data=res.json()
   return {'http_status':res.status_code,'sent':any(r.get('method')=='POST' for r in business.workflow_calls),'needs_confirmation':data.get('status')=='PREPARED' and bool(data.get('previewId')),'writes':sum(r.get('method')=='POST' for r in business.workflow_calls),'response':data}
 async def read():
  client=business('https://business.example.test',token='synthetic')
  basis=next(m for m in business.master_rows if m['id']=='20261102')
  try:data=(await client.monthly_pnl(basis,'999' if n==25 else None))['data']
  except Exception as e:return {'company_fallback':False,'data_status':'UNKNOWN_ORGANIZATION' if getattr(e,'code',None)=='INVALID_ARGUMENT' else type(e).__name__,'writes':0,'error':getattr(e,'code',None)}
  cards=[item for row in data['organizations'] for item in row['explanations']]
  scope=data['explanationScope']['status']
  return {'writes':0,'accepted_ids':[str(i['explanationId']) for i in cards],
   'explanation_status':'UNAVAILABLE' if scope=='UNAVAILABLE' else 'EMPTY' if not cards else 'AVAILABLE',
   'organization_ids':[] if data['worstUnderperformance'] is None else [data['worstUnderperformance']['organizationId']],
   'plan_status':data['planSource']['status'],'raw':data}
 return asyncio.run(read())
