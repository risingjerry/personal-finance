import json,unittest
import _env
from pfin.store import connect,add
from pfin.invest import summary


class InvestTests(unittest.TestCase):
 def test_flows_are_categorized_and_only_results_count(self):
  c=_env.isolated();db=connect(c.db)
  db.execute("INSERT INTO documents VALUES ('d','x','binance',1)")
  rows=[('binance','account_ledger',{'操作':'Deposit','币种':'USDT','变更':'1000','时间':'2026-01-01 10:00:00'}),
   ('binance','account_ledger',{'操作':'Realized Profit and Loss','币种':'USDT','变更':'-50','时间':'2026-01-02 10:00:00'}),
   ('binance','account_ledger',{'操作':'Fee','币种':'USDT','变更':'-2','时间':'2026-01-02 10:00:00'}),
   ('binance','account_ledger',{'操作':'Transfer Between Spot and Funding','币种':'USDT','变更':'300','时间':'2026-01-03 10:00:00'}),
   ('okx','funding_bills',{'类型':'完成订单','币种':'USDT','数量':'280','时间':'2026-01-04 10:00:00','id':'1'}),
   ('okx','trading_bills',{'账单类型':'永续合约','交易类型':'资金费支出','交易账户余额变动':'-1.5','交易账户余额单位':'USDT','时间':'2026-01-05 10:00:00','id':'2'})]
  for i,(s,d,r) in enumerate(rows):add(db,'d',f'r{i}',s,d,r)
  db.commit();out=summary(db);db.close()
  self.assertEqual(out['binance']['result_usd_stable'],'-52.00')
  self.assertEqual(out['binance']['stablecoins']['USDT']['internal'],'300')
  self.assertEqual((out['okx']['stablecoins']['USDT']['c2c'],out['okx']['result_usd_stable']),('280','-1.50'))

 def test_api_and_connector_flows_extend_after_csv_without_double_count(self):
  c=_env.isolated();db=connect(c.db)
  try:
   db.execute("INSERT INTO documents VALUES ('d','x','binance',1)")
   rows=[
    ('binance','account_ledger',{'操作':'Deposit','币种':'USDT','变更':'100','时间':'2026-09-28 10:00:00'}),
    # Before CSV cutoff -> MUST be skipped
    ('binance','deposits_api',{'id':'dep_old','status':1,'coin':'USDT','amount':'100','insertTime':1790560800000}),
    # After CSV cutoff -> included
    ('binance','deposits_api',{'id':'dep_new','status':1,'coin':'USDT','amount':'50','insertTime':1790733600000}),
    ('binance','withdrawals_api',{'id':'wd_fail','status':3,'coin':'USDT','amount':'999','applyTime':'2026-10-02 01:00:00'}),
    ('binance','withdrawals_api',{'id':'wd_ok','status':6,'coin':'USDT','amount':'20','transactionFee':'0.5','applyTime':'2026-10-02 01:00:00'}),
    ('binance','futures_income_api',{'tranId':'f1','incomeType':'REALIZED_PNL','asset':'USDT','income':'-10','time':1791000000000}),
    ('okx','funding_bills',{'类型':'充币','币种':'USDT','数量':'200','时间':'2026-09-26 12:00:00','id':'1'}),
    # Boundary/before -> skipped
    ('okx','okx-flows-transaction',{'source':'okx-flows','record_type':'transaction','id':'o0','occurred':'2026-09-26 12:00:00','direction':'in','amount':'200','status':'已转入','extra':{'currency':'USDT'}}),
    # After CSV cutoff -> included
    ('okx','okx-flows-transaction',{'source':'okx-flows','record_type':'transaction','id':'o1','occurred':'2026-10-05 12:00:00','direction':'out','amount':'10','status':'2','extra':{'currency':'USDT','fee':'1.5','fee_currency':'USDT'}}),
    ('okx','okx-c2c-order',{'source':'okx-c2c','record_type':'order','id':'c1','occurred':'2026-10-06 12:00:00','direction':'out','status':'completed','extra':{'base_currency':'USDT','base_amount':'80'}}),
   ]
   for i,(s,d,r) in enumerate(rows):add(db,'d',f'r{i}',s,d,r)
   db.commit();out=summary(db)
  finally:
   db.close()
  self.assertEqual(out['binance']['stablecoins']['USDT']['deposit'],'150')
  self.assertEqual(out['binance']['stablecoins']['USDT']['withdraw'],'-20')
  self.assertEqual(out['binance']['stablecoins']['USDT']['fee'],'-0.5')
  self.assertEqual(out['binance']['result_usd_stable'],'-10.50')
  self.assertEqual((out['binance']['coverage_mode'],out['binance']['csv_to']),('csv+api','2026-09-28'))
  self.assertEqual(out['okx']['stablecoins']['USDT']['deposit'],'200')
  self.assertEqual(out['okx']['stablecoins']['USDT']['withdraw'],'-10')
  self.assertEqual(out['okx']['stablecoins']['USDT']['fee'],'-1.5')
  self.assertEqual(out['okx']['stablecoins']['USDT']['c2c'],'80')
  self.assertEqual(out['okx']['result_usd_stable'],'-1.50')
  self.assertEqual((out['okx']['coverage_mode'],out['okx']['csv_to']),('csv+api','2026-09-26'))
