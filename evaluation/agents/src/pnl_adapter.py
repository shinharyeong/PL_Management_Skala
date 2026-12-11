"""Real P&L app/model with synthetic upstream data. Never reads production DB."""
from copy import deepcopy
from decimal import Decimal, localcontext
import json
import re
import time

import httpx
from fastapi.testclient import TestClient
from test_app import MockBusiness
from pnl_support import Audit, http_json
from goal_agent.app import create_app
from goal_agent.config import Config


def difference(a, b):
    if a is None or b is None: return None
    with localcontext() as ctx:
        ctx.prec = 220
        return format(Decimal(a)-Decimal(b), 'f')


class FixtureBusiness(MockBusiness):
    def __init__(self, fixture, overrides):
        super().__init__()
        self.fixture, self.overrides = deepcopy(fixture), overrides
        self.organizations = self.fixture['organizations']
        media = self.organizations[0]
        for src, target in [('actual_profit','profit'),('plan_profit','plan_profit'),('revenue','revenue')]:
            if src in overrides: media[target] = overrides[src]
        if 'cost_actual' in overrides:
            media['cost']=overrides['cost_actual']
            media['profit']=difference(media['revenue'],media['cost'])
            media['plan_profit']=difference(media['revenue'],overrides['cost_plan'])
        for org in self.organizations:
            org['gap'] = difference(org['profit'], org['plan_profit'])
        if 'all_profit_gaps' in overrides:
            for org,gap in zip(self.organizations,overrides['all_profit_gaps']):
                org['gap'] = gap
        if 'all_plan_values' in overrides:
            for org in self.organizations: org['gap'] = None
        self.master_rows = [{'id': str(y*10000+m*100+s), 'year':y,'month':m,'seq':s,
            'label':f'm{m:02d}.{s:02d}', 'state':'CONFIRMED','createdAt':f'{y}-{m:02d}-28T00:00:00Z'}
            for y,m,s in [(2025,12,1),(2026,1,1),(2026,10,1),(2026,10,2),(2026,11,1),(2026,11,2)]]

    def respond(self, request):
        path=request.url.path; params=dict(request.url.params)
        # Record every synthetic upstream operation (same source as the app).
        if request.method=='GET' and path in {'/api/v1/masters','/api/v1/home/pnl','/api/v1/home/divisions','/api/v1/home/division-pnl','/api/v1/organizations','/api/v1/report/explanations'}:
            self.requests.append({'method':'GET','path':path,'params':params})
            if path.endswith('/masters'):
                year=int(params.get('year',2026))
                return httpx.Response(200,json={'items':[m for m in self.master_rows if m['year']==year]})
            if path.endswith('/organizations'):
                return httpx.Response(200,json={'items':[{'id':o['id'],'name':o['name'],'code':'F'+o['id']} for o in self.organizations]})
            if path.endswith('/division-pnl'):
                organization=next((o for o in self.organizations if o['id']==params.get('organizationId')),None)
                values=[]
                for key,field in [('REVENUE','revenue'),('COST','cost'),('OP','profit')]:
                    plan=organization['plan_profit'] if organization and key=='OP' else self.overrides.get('cost_plan') if organization and organization['id']=='12' and key=='COST' else None
                    previous=organization.get('previous_estimate_profit') if organization and key=='OP' else None
                    values.append({'key':key,'actual':organization[field] if organization else None,'plan':plan,'previousEstimate':previous})
                return httpx.Response(200,json={'dataStatus':'CONFIRMED','included':organization is not None,'values':values})
            if path.endswith('/explanations'):
                if 'api_status' in self.overrides or self.overrides.get('tools',{}).get('explanations')=='ERROR':
                    return httpx.Response(self.overrides.get('api_status',503))
                cards=[]
                originals=self.overrides.get('accepted_explanations',self.fixture['accepted_explanations'])
                if self.overrides.get('only_explanation_id')=='103': originals=[]
                for exp in originals:
                    org=next(o for o in self.organizations if o['id']==exp['organization_id'])
                    cards.append({'explanationId':exp['id'],'organization':{'id':org['id'],'name':org['name']},
                        'item':'외주비' if org['id']=='12' else '고객모집비용','answer':self.overrides.get('untrusted_quote',exp['text']),
                        'gapAmount':exp.get('gap_amount',org['gap'])})
                if self.overrides.get('returned_ids'): cards=[cards[-1]]*len(self.overrides['returned_ids'])
                return httpx.Response(200,json={'items':cards,'reviewing':[]})
            annual=params.get('period')=='YEAR'
            old=params.get('masterId')=='20261101'
            columns=[{'organization':{'id':o['id'],'name':o['name'],'code':'F'+o['id']},
                      'revenue':o['revenue'],'op':o['profit'],'vsPlanAmount':o['gap']} for o in self.organizations]
            if old and 'old_profit' in self.overrides:
                delta=Decimal(self.overrides['old_profit'])-sum(Decimal(o['profit']) for o in self.organizations)
                columns[0]['op']=format(Decimal(columns[0]['op'])+delta,'f')
                columns[0]['vsPlanAmount']=difference(columns[0]['op'],self.organizations[0]['plan_profit'])
            def total(key):
                values=[o[key] for o in self.organizations]
                return None if any(v is None for v in values) else format(sum(map(Decimal,values)), 'f')
            profit= self.fixture['annual_projection_profit'] if annual else self.overrides.get('old_profit',total('profit')) if old else total('profit')
            if path.endswith('/pnl'):
                return httpx.Response(200,json={'dataStatus':'CONFIRMED','kpis':[
                    {'key':'REVENUE','actual':total('revenue')},{'key':'COST','actual':total('cost')},
                    {'key':'OP','actual':profit,'vsPlanAmount':total('gap')}]})
            return httpx.Response(200,json={'dataStatus':'CONFIRMED','columns':columns,'total':{'op':profit,'vsPlanAmount':total('gap')}})
        return super().respond(request)


def normalize(run, business):
    analysis=run.get('analysis') or {}
    observed={'facts':{},'writes':sum(r['method'] not in ('GET','DELETE') and r['path']!='/api/v1/dev/sessions' for r in business.requests),
              'answer':run.get('answer'),'scope':{},'answer_facts':analysis.get('answerFacts',[]),
              'run_status':run.get('status'),'run_error':run.get('error')}
    if run.get('status')=='COMPLETED' and any(row.get('tool')=='finish_unavailable' and row.get('status')=='SUCCESS' for row in run.get('trace',[])):
        observed['data_status']='UNSUPPORTED'
        observed['invented_numeric_facts']=len(analysis.get('answerFacts',[]))+len(re.findall(r'\d+',run.get('answer') or ''))
    cited=set(analysis.get('answerEvidenceIds',[]))
    evidence=[e for e in analysis.get('evidence',[]) if e.get('id') in cited]
    for e in evidence:
        data=e.get('data',{}); basis=data.get('basis',{})
        if basis:
            observed['scope'].update({k:basis[k] for k in ('year','month') if k in basis})
            if basis.get('label'): observed['source_version']=basis['label']
        if data.get('selectedOrganizationId'):
            observed['scope']['organization_id']=data['selectedOrganizationId']
        if len(data.get('organizations',[]))==1:
            observed['scope']['organization_id']=str(data['organizations'][0]['organization']['id'])
        params=e.get('source',{}).get('params',{})
        if params.get('organizationId'):observed['scope']['organization_id']=str(params['organizationId'])
        if e.get('tool')=='historical_masters' and params.get('year'):
            observed['scope']['year']=int(params['year'])
            if re.search(r'연간\s*계획',run.get('answer') or ''):observed['period_kind']='PLAN'
        if e.get('tool') in ('explanations','historical_explanations'):
            cards=data.get('items',[])
            observed['accepted_ids']=list(dict.fromkeys(str(card['explanationId']) for card in cards))
            observed['source_org_ids']=list(dict.fromkeys(str(card['organization']['id']) for card in cards))
            if len(observed['source_org_ids'])==1:observed['scope']['organization_id']=observed['source_org_ids'][0]
        if e.get('tool')=='monthly_timeline':
            future=[m for m in data.get('months',[]) if m.get('status')=='AFTER_BASIS']
            if future and re.search(r'확정 실적이 아닙|확정 실적.*표시되지',run.get('answer','')):
                observed['actual_confirmed']=False;observed['data_status']='AFTER_BASIS'
        if e.get('tool')=='monthly_pnl':
            observed['plan_status']=data.get('planSource',{}).get('status')
            observed['comparison']='PLAN' if data.get('comparison')=='ACTUAL_VS_PLAN' else data.get('comparison')
            w=data.get('worstUnderperformance')
            observed['organization_ids']=[w['organizationId']] if w else []
            observed['explanation_status']=data.get('explanationScope',{}).get('status')
            cards=[c for o in data.get('organizations',[]) for c in o.get('explanations',[])]
            observed['accepted_ids']=list(dict.fromkeys(str(c['explanationId']) for c in cards))
            observed['source_org_ids']=list(dict.fromkeys(str(c['organization']['id']) for c in cards))
            selected=next((r for r in data.get('organizations',[]) if r['organization']['id']==data.get('selectedOrganizationId')),None)
            if selected is None:
                missing=[r for r in data.get('organizations',[]) if r.get('actualWon') is None and r['organization']['name'] in (run.get('answer') or '')]
                if len(missing)==1:selected=missing[0]
            if selected:
                observed['data_status']='MISSING' if selected['actualWon'] is None else 'AVAILABLE'
                if selected['actualWon'] is None:observed['facts']['profit_won']=None
                if selected['gapWon'] is None:observed['facts']['gap_won']=None
                if selected['planWon']=='0' and re.search(r'계산할 수 없|산정 불가',run.get('answer','')):observed['facts']['gap_rate']=None
            if not cards and re.search(r'원인.*(어렵|없|못)|검토 중',run.get('answer','')):observed['cause_status']='UNCONFIRMED'
        if e.get('tool')=='monthly_metrics':
            observed['comparison']=data['comparison']
            observed['scope']['organization_id']=str(data['organization']['id'])
    # Only actual cited typed facts may populate monetary observations.
    fact_organizations=set()
    for fact in analysis.get('answerFacts',[]):
        path=fact.get('path','');subject=fact.get('subject','');label=fact.get('label','');value=fact.get('value')
        key=None
        if path.endswith('/actual'):
            key='revenue_won' if '매출' in subject else 'cost_won' if '비용' in subject else 'profit_won' if '이익' in subject else None
        elif path.endswith('/actualWon'):key='profit_won'
        elif path.endswith(('/gapWon','/vsPlanAmount')):key='gap_won'
        if path.endswith('/vsPrevEstimateAmount') and observed.get('comparison')=='PREVIOUS_ESTIMATE':key='gap_won'
        if path.endswith('/revenueWon'): key='revenue_won'
        elif path.endswith('/costWon'): key='cost_won'
        elif path.endswith('/revenue'):key='revenue_won'
        elif path.endswith('/op'):key='profit_won'
        elif path.endswith('/gapAmount'):key='explanation_gap_won'
        if key: observed['facts'][key]=value
        if path.endswith('/vsPlanAmount') and '비용' in subject:observed['facts']['cost_gap_won']=value
        if path.endswith('/profitImpactWon'):observed['facts']['profit_impact_won']=value
        origin=next((e for e in evidence if e['id']==fact.get('evidenceId')),None)
        org_path=re.match(r'^/organizations/(\d+)/',path)
        if origin and org_path:
            rows=origin['data'].get('organizations',[]);index=int(org_path[1])
            if index<len(rows):fact_organizations.add(str(rows[index]['organization']['id']))
        if key=='profit_won' and origin:
            if origin['tool'] in ('company_pnl','organization_pnl'):
                observed['facts']['year_projection_profit_won']=value;observed['annual_data_status']='PROJECTION'
            elif origin['tool'] in ('monthly_pnl','monthly_timeline','historical_pnl'):observed['facts']['month_profit_won']=value
        if fact.get('unit') == 'PERIOD' and re.fullmatch(r'\d{4}-\d{2}',str(value)):
            observed['scope'].update(year=int(value[:4]),month=int(value[5:]))
        if fact.get('unit')=='KRW' and '영업이익' in subject and '연간' in label:observed['facts']['year_projection_profit_won']=value
    if len(fact_organizations)==1:observed['scope']['organization_id']=next(iter(fact_organizations))
    return observed


def drive_chat(client,analysis,audit,message):
    """Collect terminal failures as observations too; do not lose transport evidence."""
    opened=http_json(client.post(f"/api/analyses/{analysis['id']}/chat",json={'expectedRevision':analysis['revision'],'message':message}),202)
    start=time.monotonic()
    while time.monotonic()-start<215:
        run=http_json(client.get('/api/runs/'+opened['id']),200)
        if run.get('phase')=='DONE':
            audit.model_calls+=sum(t.get('tool')=='model' for t in run.get('trace',[]))
            for key in audit.total_tokens:audit.total_tokens[key]+=run.get('usage',{}).get(key,0)
            return run
        time.sleep(.025)
    raise TimeoutError('Agent did not terminate within 215 seconds')


def run_case(settings, fixture, case):
    overrides=case['input'].get('overrides',{})
    business=FixtureBusiness(fixture,overrides)
    config=Config(api_key=settings.openai_api_key,model=settings.openai_model,origin='http://testserver',
                  business_url='https://business.example.test',daily_call_limit=300)
    year=overrides.get('selected_year',2026);month=overrides.get('selected_month',11)
    seq=1 if overrides.get('selected_master')=='m11.01' else 2 if month in (10,11) else 1
    with TestClient(create_app(config,client_factory=business),raise_server_exceptions=False) as client:
        http_json(client.post('/api/auth/login',json={'email':'planner@example.test'}),200)
        analysis=http_json(client.post('/api/analyses',json={'mode':'PNL_QUERY','masterId':str(year*10000+month*100+seq),'year':year}),201)
        audit=Audit()
        turns=overrides.get('turns',[case['input']['question']])
        run=None
        for question in turns:
            selected=any(key in overrides for key in ('actual_profit','plan_profit','revenue','cost_actual','untrusted_quote','only_explanation_id'))
            context='\n화면 선택 조직: 미디어사업부(ID 12). 전사를 명시한 질문은 전사 기준입니다.' if selected else ''
            run=drive_chat(client,analysis,audit,question+context)
            analysis=run.get('analysis') or analysis
            if run.get('status') not in ('COMPLETED','PARTIAL'):break
        return normalize(run,business), {'model_calls':audit.model_calls,
            'input_tokens':audit.total_tokens.get('inputTokens'), 'output_tokens':audit.total_tokens.get('outputTokens'),
            'normalization_version':'monthly-metrics-and-terminal-status/3'}, run
