import datetime as dt,json,time,unittest
from unittest import mock
import _env
from pfin import health,sync
from pfin.store import connect


class HealthTests(unittest.TestCase):
 def test_reports_needs_login_stale_ledger_wechat_gap_and_bloat(self):
  c=_env.isolated(sync={'connectors':{'jd':{'fetch_hours':24},'okx':{'fetch_hours':168}},
                        'health':{'ledger_stale_days':14,'duplication_warn':2.5}})
  now=dt.datetime(2026,12,28,12,0,tzinfo=c.tz).timestamp()
  sync._save_state({
   'connector:jd':{'needs_login':True,'fetch':now-100*3600},
   'connector:okx':{'needs_login':False,'fetch':now-10*3600},
  })
  db=connect(c.db)
  try:
   db.execute("INSERT INTO documents VALUES ('d1','x','wechat',1),('d2','y','wechat',1)")
   # 120 duplicate observations across 40 unique records -> 3.0x ratio
   for i in range(40):
    p=json.dumps({'交易单号':f'T{i}','交易时间':'2026-10-01 10:00:00','收/支':'支出','金额(元)':'1.00','交易对方':'店'})
    db.execute("INSERT INTO observations VALUES ('d1',?,'wechat','payments',?,'stable_id','2026-10-01','UTC+8',?)",(f'r{i}',f'k{i}',p))
    db.execute("INSERT INTO observations VALUES ('d2',?,'wechat','payments',?,'stable_id','2026-10-01','UTC+8',?)",(f'a{i}',f'k{i}',p))
    db.execute("INSERT INTO observations VALUES ('d2',?,'wechat','payments',?,'stable_id','2026-10-01','UTC+8',?)",(f'b{i}',f'k{i}',p))
   rep=json.dumps({'kind':'daily_report','occurred':'2026-12-27T12:00:00+08:00','spent':'10.00','spent_count':1})
   db.execute("INSERT INTO observations VALUES ('d1','rep','wechat_notices','daily_report','rep1','stable_id','2026-12-27','UTC+8',?)",(rep,))
   db.commit()
  finally:
   db.close()
  r=health.assess(now=now)
  self.assertFalse(r['ok'])
  codes={(i['code'],i['key']) for i in r['issues']}
  self.assertIn(('needs_login','jd'),codes)
  self.assertIn(('db_bloat','evidence.sqlite'),codes)
  self.assertIn(('ledger_stale','wechat'),codes)
  self.assertIn(('wechat_gap','wechat_daily'),codes)
  self.assertNotIn(('connector_stale','okx'),codes)
  self.assertIn('needs_login',health.format_text(r))

 def test_alert_command_dedupes_within_cooldown_and_resets_when_clear(self):
  c=_env.isolated(sync={'connectors':{'jd':{'fetch_hours':24}},'alert_command':['fake-alert'],'alert_cooldown_hours':24})
  now=time.time()
  state={'connector:jd':{'needs_login':True,'fetch':now-72*3600}}
  sync._save_state(state)
  sent=[]
  def fake_run(argv,input='',**kw):
   sent.append((argv,input))
   return mock.Mock(returncode=0,stdout='',stderr='')
  report={'steps':[{'step':'bank_sms','ok':True}]}
  with mock.patch.object(sync.subprocess,'run',side_effect=fake_run):
   sync._maybe_alert(report,state,now,c.sync)
   self.assertEqual(report['alert']['sent'],True)
   # Same issue inside cooldown -> suppressed
   report2={'steps':[{'step':'bank_sms','ok':True}]}
   sync._maybe_alert(report2,state,now+60,c.sync)
   self.assertEqual(report2['alert'],{'sent':False,'reason':'cooldown'})
   # After cooldown -> sends again
   report3={'steps':[{'step':'bank_sms','ok':True}]}
   sync._maybe_alert(report3,state,now+25*3600,c.sync)
   self.assertEqual(report3['alert']['sent'],True)
   # Cleared -> removes last_alert_hash
   state['connector:jd']={'needs_login':False,'fetch':now+25*3600}
   sync._save_state(state)
   sync._maybe_alert({'steps':[]},state,now+26*3600,c.sync)
   self.assertNotIn('last_alert_hash',state)
  self.assertEqual(len(sent),2)


if __name__=='__main__':unittest.main()
