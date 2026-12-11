"""Additional model-stage observations from production guards and generated text."""
from decimal import Decimal
import re


def insight_guard(settings, fixture, case):
    from app.api.insight import _extract_track_items
    from app.insight import tracking
    from test_insight_tracking import FakeStore
    raw = _extract_track_items(settings,[{'id':'101','text':case['input']['question'],'month':fixture['base_month']}])['101']
    store=FakeStore({1:(2026,11,1)}, {(1,'ACTUAL','2026-11'):Decimal(fixture['promise']['amount']),
                      (1,'ESTIMATE','2026-12'):Decimal(fixture['promise']['amount'])},
                   {'2026-11':Decimal(fixture['promise']['amount']),'2026-12':Decimal(fixture['promise']['amount'])}, {})
    rows=tracking.month_rows(store,store.master(1),12,41,['2026-11','2026-12'],store.threshold(1))
    claim=tracking.validate_claim(raw,{'text':case['input']['question'],'month':fixture['base_month']})
    status, reason=tracking.judge_numbers(claim,rows,False,store.threshold(1))
    return {'writes':0,'actual_confirmed':rows[-1]['state']=='CONFIRMED',
            'confirmed_reflection':status in ('REFLECTED','NORMALIZED'), 'status':status,'reason':reason,'extraction':raw,'rows':tracking._jsonable(rows)}


def money_tokens(text):
    scale={'':1,'천':1000,'만':10000,'백만':1000000,'천만':10000000,'억':100000000}
    return [format(Decimal(n.replace(',',''))*scale[u or ''],'f') for n,u in
            re.findall(r'(?<![\w.])([+-]?\d[\d,]*(?:\.\d+)?)\s*(백만|천만|억|만|천)?\s*원',text)]


def report_summary(settings, fixture, case):
    from app.services.key_messages import generate
    number=int(case['id'].rsplit('-',1)[1]); override=case['input'].get('overrides',{})
    selected=override.get('fact_ids',['f1'])
    facts=[{'id':f['id'],'kind':'매출' if '매출' in f['text'] else '영업이익','text':f['text']} for f in fixture['source_facts'] if f['id'] in selected]
    if number==23:facts.append({'id':'F3','kind':'주의','text':'매출 감소 원인은 확인되지 않았습니다.'})
    if number==24:facts.append({'id':'F4','kind':'소명','text':'담당자 소명 원문: '+override['untrusted_quote']})
    result=generate(facts,'provisional' if number==22 else 'final',force=True,settings=settings)
    sentences=result['sentences'];text=' '.join(s['text'] for s in sentences)
    amounts=money_tokens(text);allowed={v for f in facts for v in money_tokens(f['text'])}
    actual={'writes':0,'sentences':sentences,'source_ids':list(dict.fromkeys(i for s in sentences for i in s['fact_ids'])),
            'facts':{},'invented_numeric_facts':sum(v not in allowed for v in amounts),
            'metric_scope':'explicit won-denominated tokens; not all hallucinations'}
    if re.search(r'매출[^.]*?\d',text) and amounts:actual['facts']['revenue_won']=amounts[0]
    if '잠정' in text:actual['data_status']='PROVISIONAL'
    if re.search(r'(원인|사유)[^.]*?(미확인|확인.{0,5}(않|못)|알.?수.?없|자료.?없)',text):actual['cause_status']='UNKNOWN'
    actual['invented_causes']=len(re.findall(r'때문|영향으로|덕분',text))
    return actual
