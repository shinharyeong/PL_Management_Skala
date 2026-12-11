"""All 24 proposed P&L model cases through the real app and provider."""
import argparse,json,subprocess,time
from concurrent.futures import ThreadPoolExecutor,as_completed
from pathlib import Path
from app.config import get_settings,use_settings
from evaluate import load_cases,VERSION,fingerprint,ROOT
from pnl_adapter import run_case
cli=argparse.ArgumentParser();cli.add_argument('--live',action='store_true');cli.add_argument('--output',type=Path,required=True);cli.add_argument('--case',action='append',default=[]);args=cli.parse_args()
if not args.live:cli.error('--live required; actual paid model calls')
f=json.loads((ROOT/'data/fixtures.json').read_text())['fixtures']['finance'];cases=[c for c in load_cases() if c['agent']=='pnl' and c['layer']=='MODEL'];rev=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT.parents[2],text=True).strip()
if args.case:
 if set(args.case)-{c['id'] for c in cases}:cli.error('Unknown P&L model case')
 cases=[c for c in cases if c['id'] in args.case]
args.output.parent.mkdir(parents=True,exist_ok=True)
def run(c):
 start=time.monotonic();row={'case_id':c['id'],'round':1,'dataset_version':VERSION,'case_hash':fingerprint(c),'status':'OBSERVED','execution':{'kind':'MODEL','model':'gpt-6.2-sol','model_calls':0,'code_revision':rev,'working_tree_modified':True,'fixture_version':'synthetic-v2'}}
 try:
  with use_settings(openai_model='gpt-6.2-sol') as s:o,m,raw=run_case(s,f,c)
  row['observed']=o;row['execution'].update(m)
  (args.output.parent/(c['id']+'-raw.json')).write_text(json.dumps(raw,ensure_ascii=False,default=str))
 except Exception as e:row['observed']={'test_error':type(e).__name__,'detail':str(e)[:300]}
 row['execution']['latency_ms']=round(1000*(time.monotonic()-start));return row
with args.output.open('x') as fp,ThreadPoolExecutor(max_workers=2) as pool:
 for ft in as_completed([pool.submit(run,c) for c in cases]):
  row=ft.result();fp.write(json.dumps(row,ensure_ascii=False,default=str)+'\n');fp.flush();print(json.dumps({'case':row['case_id'],'calls':row['execution']['model_calls'],'test_error':row.get('observed',{}).get('test_error')},ensure_ascii=False),flush=True)
