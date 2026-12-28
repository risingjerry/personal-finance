"""Investing book from exchange records (raw/binance, raw/okx, raw/bitget): flows per exchange and coin.

Every balance-change row is put in one category:
  deposit / withdraw   coins moved onto / off the exchange (on-chain)
  c2c                  coins bought or sold for fiat on the exchange's C2C market
  futures              realized result of perpetual / futures trading (and event contracts), fees included where netted
  funding              funding-rate payments on perpetuals
  fee                  trading fees the exchange lists separately
  earn                 interest and rewards (savings, staking, airdrop-style rewards)
  spot                 spot / Alpha trade legs (a buy is one coin out and another in; not valued)
  internal             moves between the exchange's own accounts, savings subscribe/redeem, freezes
  other                anything not recognised (kept, so totals stay complete)
Nothing is priced: amounts stay in their own coin. 'result' sums futures, funding, fee and earn in USD stablecoins.
"""
import collections,datetime as dt,json,re
from decimal import Decimal,InvalidOperation
from .store import connect

STABLE={'USDT','USDC','FDUSD','USD'}
BJ=dt.timezone(dt.timedelta(hours=8))
API_DATASETS={
 'binance':{'deposits_api','withdrawals_api','futures_income_api','c2c_api'},
 'bitget':{'fills_api'},
 'okx':{'okx-flows-transaction','okx-c2c-order'},
}
FAIL_STATUS=re.compile(r'fail|cancel|reject|失败|取消|拒绝',re.I)


def dec(v):
 try:return Decimal(str(v).replace(',','').strip())
 except (InvalidOperation,AttributeError):return None


def _ms_bj(v):
 try:return dt.datetime.fromtimestamp(int(v)/1000,tz=dt.timezone.utc).astimezone(BJ).strftime('%Y-%m-%d %H:%M:%S')
 except (TypeError,ValueError,OverflowError):return ''


def _utc_bj(v):
 s=str(v or '').strip().replace('T',' ')[:19]
 if not s:return ''
 try:return dt.datetime.strptime(s,'%Y-%m-%d %H:%M:%S').replace(tzinfo=dt.timezone.utc).astimezone(BJ).strftime('%Y-%m-%d %H:%M:%S')
 except ValueError:return s


def _ts19(v):
 return str(v or '').strip().replace('T',' ')[:19]


def binance(dataset,r):
 if dataset=='account_ledger':
  op=r.get('操作') or ''
  if op=='Deposit':c='deposit'
  elif op=='Withdraw':c='withdraw'
  elif op=='Realized Profit and Loss':c='futures'
  elif op=='Funding Fee':c='funding'
  elif op in ('Fee','Transaction Fee') or 'Fee' in op and 'Funding' not in op:c='fee'
  elif 'Interest' in op or 'Distribution' in op or 'Airdrop' in op or 'Reward' in op:c='earn'
  elif 'P2P' in op or 'C2C' in op:c='c2c'
  elif op.startswith('Event Contracts'):c='futures'  # prediction contracts: stake out, payout in
  elif op.startswith(('Transaction','Alpha','CEX Swap','DEX Swap','Sell Web3','Binance Convert','Small Assets')):c='spot'
  elif 'Transfer' in op or 'Subscription' in op or 'Redemption' in op or 'Freeze' in op or 'Unfreeze' in op or 'Refund' in op:c='internal'
  else:c='other'
  yield _ts19(r.get('时间')),r.get('币种'),dec(r.get('变更')),c
 elif dataset=='deposits_api':
  if r.get('status')==1:
   yield _ms_bj(r.get('insertTime') or r.get('completeTime')),r.get('coin'),dec(r.get('amount')),'deposit'
 elif dataset=='withdrawals_api':
  if r.get('status')==6:
   at=_utc_bj(r.get('applyTime')) or _ms_bj(r.get('completeTime'))
   amt=dec(r.get('amount'))
   if amt is not None:yield at,r.get('coin'),-abs(amt),'withdraw'
   fee=dec(r.get('transactionFee'))
   if fee and fee>0:yield at,r.get('coin'),-abs(fee),'fee'
 elif dataset=='futures_income_api':
  c={'REALIZED_PNL':'futures','FUNDING_FEE':'funding','COMMISSION':'fee'}.get(r.get('incomeType'))
  if c:yield _ms_bj(r.get('time')),r.get('asset'),dec(r.get('income')),c
 elif dataset=='c2c_api':
  if r.get('orderStatus')=='COMPLETED':
   amt=dec(r.get('amount'))
   side=r.get('tradeType')
   if amt is not None and side in ('BUY','SELL'):
    yield _ms_bj(r.get('createTime')),r.get('asset'),abs(amt) if side=='BUY' else -abs(amt),'c2c'


BITGET_FUTURES={'contract_main_settle_fee':'funding','contract_margin_settle_fee':'funding'}
def bitget(dataset,r):
 d=dataset.strip();t=r.get('类型') or ''
 if d.endswith('合约资金流水'):
  if t.startswith(('trans_','risk_captital')):c='internal'
  else:c=BITGET_FUTURES.get(t,'futures' if t.startswith(('open_','close_','burst_')) else 'other')
  yield _ts19(r.get('时间')),r.get('币种'),dec(r.get('总额')),c
 elif d=='现货资金流水':
  c={'Deposit':'deposit','Ordinary Withdrawal':'withdraw','Interest':'earn','Rebate':'earn','Rebate rewards':'earn','Gains':'earn',
     'Buy':'spot','Sell':'spot','Transfer in':'internal','Transfer out':'internal','Financial':'internal'}.get(t)
  if c is None:c='spot' if 'Onchain' in t and ('Buy' in t or 'Sell' in t) else 'fee' if 'fee' in t.lower() else 'other'
  yield _ts19(r.get('时间')),r.get('币种'),dec(r.get('数量')),c
  if c in ('spot',) and dec(r.get('手续费')):yield _ts19(r.get('时间')),r.get('币种'),-abs(dec(r.get('手续费'))),'fee'
 elif d in ('逐仓杠杆资金流水','统一账户资金流水','链上交易资金流水','币本位合约资金流水'):
  amt=dec(r.get('数量') or r.get('总额'))
  yield _ts19(r.get('时间')),r.get('币种'),amt,'internal' if 'transfer' in t.lower() or t.startswith('trans_') else 'spot' if t in ('buy','sell') else 'other'
 elif d=='fills_api':
  at=_ms_bj(r.get('cTime') or r.get('uTime'))
  coin=r.get('marginCoin') or 'USDT'
  prof=dec(r.get('profit'))
  if prof:yield at,coin,prof,'futures'
  for fd in (r.get('feeDetail') or []):
   fee=dec(fd.get('totalFee') if isinstance(fd,dict) else None)
   fcoin=(fd.get('feeCoin') if isinstance(fd,dict) else None) or coin
   if fee:yield at,fcoin,-abs(fee),'fee'


def okx(dataset,r):
 if dataset=='trading_bills':
  kind=r.get('账单类型') or '';amt=dec(r.get('交易账户余额变动'));coin=r.get('交易账户余额单位')
  if kind=='划转':c='internal'
  elif kind=='永续合约':c='funding' if '资金费' in (r.get('交易类型') or '') else 'futures'
  elif kind=='币币':c='spot'
  else:c='other'
  yield _ts19(r.get('时间')),coin,amt,c
 elif dataset=='funding_bills':
  t=r.get('类型') or ''
  if t=='充币' or '充值' in t:c='deposit'
  elif t=='提币':c='withdraw'
  elif t in ('完成订单','创建订单'):c='c2c'
  elif '奖励' in t or '收益' in t or '返佣' in t or t=='已收取':c='earn'
  elif '统一交易账户' in t or '申购' in t or '赎回' in t or '锁仓' in t:c='internal'
  else:c='other'
  yield _ts19(r.get('时间')),r.get('币种'),dec(r.get('数量')),c
 elif dataset=='okx-flows-transaction':
  if FAIL_STATUS.search(str(r.get('status') or '')):return
  x=r.get('extra') or {};coin=x.get('currency');amt=dec(r.get('amount'));at=_ts19(r.get('occurred'))
  direction=r.get('direction')
  if amt is not None and direction in ('in','out'):
   yield at,coin,abs(amt) if direction=='in' else -abs(amt),'deposit' if direction=='in' else 'withdraw'
  fee=dec(x.get('fee'))
  if fee and fee>0 and x.get('fee_currency'):
   yield at,x['fee_currency'],-abs(fee),'fee'
 elif dataset=='okx-c2c-order':
  if r.get('status')!='completed':return
  x=r.get('extra') or {};coin=x.get('base_currency');amt=dec(x.get('base_amount'));at=_ts19(r.get('occurred'))
  direction=r.get('direction')
  if amt is not None and direction in ('in','out'):
   # direction=='out' means fiat paid out -> bought crypto (+base_amount)
   yield at,coin,abs(amt) if direction=='out' else -abs(amt),'c2c'


EXCHANGES={'binance':binance,'bitget':bitget,'okx':okx}


def _collect(db):
 seen=set();csv_rows=[];api_rows=[];csv_end={}
 for src,ds,rk,payload in db.execute("SELECT source,dataset,record_key,payload FROM observations WHERE source IN ('binance','bitget','okx') ORDER BY rowid"):
  if rk in seen:continue
  seen.add(rk);r=json.loads(payload)
  is_api=ds in API_DATASETS.get(src,())
  for at,coin,amt,cat in EXCHANGES[src](ds,r) or ():
   if amt is None or not coin:continue
   item=(src,_ts19(at),coin.strip().upper(),amt,cat)
   if is_api:api_rows.append(item)
   else:
    csv_rows.append(item)
    if item[1]:csv_end[src]=max(csv_end.get(src,''),item[1])
 return csv_rows,api_rows,csv_end


def flows(db):
 csv_rows,api_rows,csv_end=_collect(db)
 yield from csv_rows
 for item in api_rows:
  src,at=item[0],item[1]
  end=csv_end.get(src)
  if not end or (at and at>end):
   yield item


def summary(db=None):
 owned=db is None
 db=connect(readonly=True) if owned else db
 try:
  csv_rows,api_rows,csv_end=_collect(db)
 finally:
  if owned:db.close()
 tot=collections.defaultdict(lambda:collections.defaultdict(Decimal));span={};result=collections.defaultdict(Decimal);used_api=set()
 for item in csv_rows:
  ex,at,coin,amt,cat=item
  tot[(ex,coin)][cat]+=amt
  if at:a,b=span.get(ex,(at,at));span[ex]=(min(a,at),max(b,at))
  if coin in STABLE and cat in ('futures','funding','fee','earn'):result[ex]+=amt
 for item in api_rows:
  ex,at,coin,amt,cat=item
  end=csv_end.get(ex)
  if end and (not at or at<=end):continue
  used_api.add(ex)
  tot[(ex,coin)][cat]+=amt
  if at:a,b=span.get(ex,(at,at));span[ex]=(min(a,at),max(b,at))
  if coin in STABLE and cat in ('futures','funding','fee','earn'):result[ex]+=amt
 out={}
 for ex in sorted({e for e,_ in tot}):
  coins={c:{k:f'{v.normalize():f}' for k,v in sorted(d.items()) if v} for (e,c),d in sorted(tot.items()) if e==ex}
  stable={c:v for c,v in coins.items() if c in STABLE}
  entry={'from':span[ex][0][:10],'to':span[ex][1][:10],'result_usd_stable':str(result[ex].quantize(Decimal('0.01'))),
   'stablecoins':stable,'other_coins':len(coins)-len(stable)}
  if ex in used_api:
   entry['coverage_mode']='csv+api' if ex in csv_end else 'api'
   if ex in csv_end and csv_end[ex][:10]!=entry['to']:entry['csv_to']=csv_end[ex][:10]
  out[ex]=entry
 out['note']='result = futures + funding + fee + earn in USD stablecoins; spot trades are not valued (no prices); after csv_to, coverage_mode=csv+api includes API/connector flows only (no spot trades)'
 return out
