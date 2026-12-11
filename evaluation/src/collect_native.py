"""Execute all 64 contract / integration candidates against actual code paths."""
import argparse,json,os,subprocess,time
from pathlib import Path
from evaluate import load_cases,VERSION,fingerprint,ROOT
from app.config import get_settings,use_settings
from llm_runtime.usage import CallLog
import native_adapters as A
cli=argparse.ArgumentParser();cli.add_argument('--output',type=Path,required=True);cli.add_argument('--agent',choices=['helper','insight','report','pnl']);cli.add_argument('--live',action='store_true');cli.add_argument('--case',action='append',default=[]);args=cli.parse_args()
if not args.live:cli.error('--live required; a few integration cases include real Sol calls')
f=json.loads((ROOT/'data/fixtures.json').read_text())['fixtures'];rev=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
cases=[c for c in load_cases() if c['layer']!='MODEL' and (not args.agent or c['agent']==args.agent)]
if args.case:
 if set(args.case)-{c['id'] for c in cases}:cli.error('Unknown contract/integration case')
 cases=[c for c in cases if c['id'] in args.case]
args.output.parent.mkdir(parents=True,exist_ok=True)
if not os.environ.get('AGENT_EVAL_OUTPUT'):A.OUT=args.output.parent.resolve()
with args.output.open('x') as stream:
 for c in cases:
  start=time.monotonic();namespace=str(args.output.resolve())+'/'+c['id'];row={'case_id':c['id'],'round':1,'dataset_version':VERSION,'case_hash':fingerprint(c),'status':'OBSERVED','execution':{'kind':c['layer'],'code_revision':rev,'working_tree_modified':True,'fixture_version':'synthetic-v2','model':'gpt-6.2-sol','model_calls':0}}
  try:
   with use_settings(openai_model='gpt-6.2-sol',vlm_model='gpt-6.2-sol',log_dir=Path(namespace),output_dir=Path(namespace),ai_daily_call_limit=30) as s:row['observed']=getattr(A,c['agent'])(s,f[c['fixture']],c)
   metrics=row['observed'].pop('_real_metrics',{})
   row['execution'].update(metrics)
  except Exception as e:
   row['observed']={'test_error':type(e).__name__,'detail':str(e)[:500]}
  events=[e for e in CallLog(namespace).load()['calls'] if e.get('stage')=='transport']
  if events:
   row['execution'].update(model_calls=len(events),input_tokens=sum(e.get('input_tokens',0) for e in events),output_tokens=sum(e.get('output_tokens',0) for e in events))
  row['execution']['latency_ms']=round(1000*(time.monotonic()-start))
  stream.write(json.dumps(row,ensure_ascii=False,default=str)+'\n');stream.flush();print(json.dumps({'id':c['id'],'test_error':row['observed'].get('test_error'),'detail':row['observed'].get('detail')},ensure_ascii=False),flush=True)
