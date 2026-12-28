"""Read-only health check for pfin: connector logins, ledger freshness, WeChat report gaps, and DB bloat."""
import collections,datetime as dt,json,time
from pathlib import Path
from . import checks,sources as S,sync
from .config import cfg
from .resolve import latest_rows,prepare
from .store import connect

CORE_ACCOUNTS={'alipay','alipay:work','wechat'}


def _dir_bytes(path):
 if not path.is_dir():return 0
 return sum(p.stat().st_size for p in path.rglob('*') if p.is_file())


def _db_bytes(path):
 total=0
 for suffix in ('','-wal','-shm'):
  p=Path(str(path)+suffix)
  if p.is_file():total+=p.stat().st_size
 return total


def assess(now=None):
 clock=float(time.time() if now is None else now)
 c=cfg()
 sync_conf=getattr(c,'sync',{}) or {}
 hconf=sync_conf.get('health') or {}
 stale_days=int(hconf.get('ledger_stale_days',14))
 dup_warn=float(hconf.get('duplication_warn',3.0))
 ignore_accounts=set(hconf.get('ignore_accounts') or ())
 state=sync._load_state()
 today=dt.datetime.fromtimestamp(clock,c.tz).date()
 issues=[];connectors={};ledgers={}
 wx_info={'days':0,'unexplained':0,'gaps':[]}
 storage={'db_mb':round(_db_bytes(c.db)/1048576,2),'raw_mb':round(_dir_bytes(c.raw)/1048576,2),
          'observations':0,'identities':0,'duplication_ratio':1.0}

 for name,plan in (sync_conf.get('connectors') or {}).items():
  st=state.get('connector:'+name) or {}
  fetch_hours=(plan or {}).get('fetch_hours')
  last_fetch=st.get('fetch')
  age_hours=round((clock-float(last_fetch))/3600,1) if last_fetch else None
  needs_login=bool(st.get('needs_login'))
  stale=bool(fetch_hours and (not last_fetch or (clock-float(last_fetch))>max(float(fetch_hours)*2,48.0)*3600))
  connectors[name]={'needs_login':needs_login,'fetch_hours':fetch_hours,'last_fetch_age_hours':age_hours,'stale':stale}
  if needs_login:
   issues.append({'code':'needs_login','key':name,'severity':'warn',
    'detail':f'{name} 需要重新登录'+(f'（已断更 {age_hours}h）' if age_hours is not None else '')})
  elif stale:
   issues.append({'code':'connector_stale','key':name,'severity':'warn',
    'detail':f'{name} 超过预期未拉取'+(f'（{age_hours}h）' if age_hours is not None else '（从未拉取）')})

 if c.db.is_file():
  db=connect(c.db,readonly=True)
  try:
   obs_n,id_n=db.execute('SELECT COUNT(*), COUNT(DISTINCT record_key) FROM observations').fetchone()
   ratio=round(obs_n/max(1,id_n),2)
   storage.update(observations=obs_n,identities=id_n,duplication_ratio=ratio)
   if obs_n>100 and ratio>=dup_warn:
    issues.append({'code':'db_bloat','key':'evidence.sqlite','severity':'warn',
     'detail':f'evidence.sqlite 冗余率 {ratio}x（{obs_n} 行 / {id_n} 唯一）'})

   acct_last={};acct_rows=collections.Counter()
   for r in latest_rows(db):
    src=S.get(r['source'])
    spec=src.spec(r['dataset']) if src else None
    if not spec or spec.skip or not src.normalize or spec.role not in ('channel','funding'):continue
    try:o=prepare(r,json.loads(r.payload))
    except (ValueError,TypeError,KeyError):continue
    if not o or not o['at'] or not o['account']:continue
    acct=o['account'];d=o['at'].date()
    acct_rows[acct]+=1
    if acct not in acct_last or d>acct_last[acct]:acct_last[acct]=d
   for acct in sorted(acct_last):
    cnt=acct_rows[acct];last_d=acct_last[acct];age_d=(today-last_d).days
    is_core=acct in CORE_ACCOUNTS or cnt>100
    is_stale=is_core and acct not in ignore_accounts and age_d>stale_days
    ledgers[acct]={'rows':cnt,'last_day':last_d.isoformat(),'age_days':age_d,'stale':is_stale}
    if is_stale:
     issues.append({'code':'ledger_stale','key':acct,'severity':'warn',
      'detail':f'{acct} 账单停在 {last_d.isoformat()}（断更 {age_d} 天）'})

   cutoff=(today-dt.timedelta(days=14)).isoformat()
   recent=[d for d in checks.check(db) if d['day']>=cutoff]
   gaps=[{'day':d['day'],'gap_amount':d['gap_amount'],'gap_count':d['gap_count']} for d in recent if d['status']=='unexplained']
   wx_info={'days':len(recent),'unexplained':len(gaps),'gaps':gaps}
   if gaps:
    issues.append({'code':'wechat_gap','key':'wechat_daily','severity':'warn',
     'detail':f'近 14 天微信日报有 {len(gaps)} 天未解释差异（最新 {gaps[-1]["day"]} 差 {gaps[-1]["gap_amount"]}）'})
  finally:
   db.close()

 return {
  'at':dt.datetime.fromtimestamp(clock,c.tz).isoformat(timespec='seconds'),
  'ok':not issues,
  'issues':issues,
  'connectors':connectors,
  'ledgers':ledgers,
  'wechat_checks_14d':wx_info,
  'storage':storage,
 }


def format_text(report):
 status='正常' if report['ok'] else f"异常（{len(report['issues'])} 项）"
 lines=[f"[pfin 健康检查] {report['at']} — {status}"]
 st=report['storage']
 lines.append(f"存储：evidence.sqlite {st['db_mb']} MB（{st['observations']} 行 / {st['identities']} 唯一，{st['duplication_ratio']}x），raw {st['raw_mb']} MB")
 if report['issues']:
  lines.append('问题：')
  for i in report['issues']:
   lines.append(f"- [{i['code']}] {i['detail']}")
 return '\n'.join(lines)
