import json
import threading
import unittest
import urllib.error
import urllib.request

import _env
from pfin.store import connect
from pfin.ui import category_of, create_server


class UITests(unittest.TestCase):
    def setUp(self):
        self.c = _env.isolated(sync={'connectors': {}})
        db = connect(self.c.db)
        try:
            db.execute("INSERT INTO documents VALUES ('d1','x','wechat',1)")
            obs_rows = [
                ('d1', 'o1', 'taobao', 'taobao-order', 'rk_det', 'stable_id', '2026-12-01', 'UTC+8',
                 json.dumps({'title': '示例键盘', 'merchant': '某旗舰店', 'amount': '299.00', 'status': '交易成功'})),
                ('d1', 'o2', 'binance', 'account_ledger', 'rk_inv', 'stable_id', '2026-12-02 10:00:00', 'UTC+8',
                 json.dumps({'操作': 'Realized Profit and Loss', '币种': 'USDT', '变更': '12.50', '时间': '2026-12-02 10:00:00'})),
            ]
            db.executemany('INSERT INTO observations VALUES (?,?,?,?,?,?,?,?,?)', obs_rows)
            ev_rows = [
                ('ev:1', 'purchase', 'personal', None, 'default', '2026-12-01T12:00:00+08:00', 1, '299.00', -1, 'wechat', '淘宝某旗舰店', '示例键盘', 0, None, None),
                ('ev:2', 'purchase', 'personal', None, 'rule 1', '2026-12-02T12:00:00+08:00', 1, '50.00', -1, 'wechat', '瑞幸咖啡', '拿铁', 0, None, None),
                ('ev:3', 'income', 'business', 'shop', 'account default', '2026-12-03T12:00:00+08:00', 1, '1000.00', 1, 'alipay:work', '客户', '订单', 0, None, None),
                ('ev:4', 'purchase', 'personal', None, 'default', '2026-12-04T12:00:00+08:00', 1, '80.00', -1, 'wechat', '已退商户', '退款测试', 1, None, None),
                ('ev:5', 'internal', 'personal', None, 'rule 2', '2026-12-05T12:00:00+08:00', 1, '880.00', -1, 'bocom:1234', '贷款还款', '还款', 0, None, '45.12'),
            ]
            db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ev_rows)
            db.execute("INSERT INTO links VALUES ('ev:1','rk_det','taobao','taobao-order','detail','amount+time')")
            db.commit()
        finally:
            db.close()

        self.srv = create_server(port=0)
        self.base = f'http://127.0.0.1:{self.srv.server_address[1]}'
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=5) as resp:
            return resp.status, resp.read().decode('utf-8')

    def test_categories(self):
        self.assertEqual(category_of('重医附一院', '门诊', 'purchase', 'personal'), '医疗健康')
        self.assertEqual(category_of('瑞幸咖啡', '', 'purchase', 'personal'), '餐饮美食')
        self.assertEqual(category_of('luckin coffee', '', 'purchase', 'personal'), '餐饮美食')
        self.assertEqual(category_of('滴滴出行', '', 'purchase', 'personal'), '出行交通')
        self.assertEqual(category_of('某国际旅行社', '', 'purchase', 'personal'), '出行交通')
        self.assertEqual(category_of('腾讯云', '', 'purchase', 'personal'), '数码与AI')
        self.assertEqual(category_of('张三', '', 'p2p', 'personal'), '人情与转账')
        self.assertEqual(category_of('客户', '', 'income', 'business'), '生意往来')

    def test_html_and_endpoints(self):
        code, html = self.get('/')
        self.assertEqual(code, 200)
        self.assertIn('pfin', html)

        code, raw = self.get('/api/overview?period=2026-12')
        self.assertEqual(code, 200)
        ov = json.loads(raw)
        # Refunded ev:4 excluded; personal expense = 299 + 50 = 349.00; interest split into personal_fee
        self.assertEqual(ov['kpis']['personal_expense'], '349.00')
        self.assertEqual(ov['kpis']['personal_fee'], '45.12')
        self.assertEqual(ov['kpis']['business_income'], '1000.00')
        self.assertEqual(ov['kpis']['unclassified_count'], 1)
        self.assertIn('prev_kpis', ov)
        self.assertEqual(len(ov['daily']), 4)
        self.assertEqual(ov['daily'][0]['day'], '12-01')
        self.assertTrue(any(a['key'] == 'unclassified' for a in ov['actions']))

        code, raw = self.get('/api/events?period=2026-12&category=%E7%BD%91%E8%B4%AD%E6%97%A5%E7%94%A8')
        ev = json.loads(raw)
        self.assertEqual(ev['total'], 1)
        self.assertEqual(ev['items'][0]['links'][0]['detail']['title'], '示例键盘')

        code, raw = self.get('/api/invest')
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(raw)['binance']['result_usd_stable'], '12.50')

        code, raw = self.get('/api/health')
        self.assertEqual(code, 200)
        self.assertIn('storage', json.loads(raw))

        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get('/nope')
        self.assertEqual(ctx.exception.code, 404)
        ctx.exception.close()

        with self.assertRaises(urllib.error.HTTPError) as ctx2:
            self.get('/../cli.py')
        self.assertEqual(ctx2.exception.code, 404)
        ctx2.exception.close()

    def test_pnl_roles_labels_and_latest_period(self):
        c = _env.isolated(
            sync={'connectors': {}},
            project_roles={
                'business/pool': 'sourcing_pool',
                'business/pass': 'pass_through',
                'personal/reimb': 'reimburse',
            },
            project_labels={
                'business/shop': '主营店铺',
                'business/pool': '备货池',
                'business/pass': '过手项',
            },
        )
        db = connect(c.db)
        try:
            db.execute("INSERT INTO documents VALUES ('d1','x','wechat',1)")
            ev_rows = [
                # Previous month (2026-11)
                ('p1', 'income', 'business', 'shop', 'r1', '2026-11-10T10:00:00+08:00', 1, '500.00', 1, 'alipay:work', 'C', 'o', 0, None, None),
                ('p2', 'purchase', 'business', 'shop', 'r1', '2026-11-11T10:00:00+08:00', 1, '100.00', -1, 'alipay:work', 'S', 'o', 0, None, None),
                # Latest month (2026-12)
                ('c1', 'income', 'business', 'shop', 'r1', '2026-12-02T10:00:00+08:00', 1, '1000.00', 1, 'alipay:work', 'C', 'o', 0, None, None),
                ('c2', 'purchase', 'business', 'shop', 'r1', '2026-12-03T10:00:00+08:00', 1, '200.00', -1, 'alipay:work', 'S', 'o', 0, None, None),
                ('c3', 'p2p', 'business', 'pool', 'r2', '2026-12-04T10:00:00+08:00', 1, '300.00', -1, 'alipay', 'U', 'u', 0, None, None),
                ('c4', 'p2p', 'business', 'pass', 'r3', '2026-12-05T10:00:00+08:00', 1, '400.00', 1, 'wechat', 'P', 'i', 0, None, None),
                ('c5', 'purchase', 'business', 'pass', 'r3', '2026-12-05T11:00:00+08:00', 1, '420.00', -1, 'wechat', 'P', 'i', 0, None, None),
                ('c6', 'purchase', 'personal', None, 'default', '2026-12-06T10:00:00+08:00', 1, '150.00', -1, 'wechat', 'M', 'meal', 0, None, None),
                ('c7', 'purchase', 'personal', 'reimb', 'r4', '2026-12-07T10:00:00+08:00', 1, '90.00', -1, 'alipay', 'T', 'lab', 0, None, None),
            ]
            db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ev_rows)
            db.commit()
        finally:
            db.close()

        srv = create_server(port=0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{srv.server_address[1]}/api/overview?period=latest', timeout=5) as resp:
                ov = json.loads(resp.read().decode('utf-8'))
        finally:
            srv.shutdown()
            srv.server_close()

        self.assertEqual(ov['selected'], '2026-12')
        pnl = ov['pnl']
        self.assertEqual(pnl['core_revenue'], '1000.00')
        self.assertEqual(pnl['direct_cost'], '200.00')
        self.assertEqual(pnl['sourcing_cost'], '300.00')
        self.assertEqual(pnl['total_cost'], '500.00')
        self.assertEqual(pnl['operating_profit'], '500.00')
        self.assertEqual(pnl['margin_pct'], 50.0)
        self.assertEqual(pnl['pass_through_net'], '-20.00')
        self.assertEqual(pnl['business_net_cash'], '480.00')
        self.assertEqual(pnl['personal_net_spend'], '150.00')
        self.assertEqual(pnl['reimburse_pending'], '90.00')
        self.assertEqual(pnl['final_net_savings'], '330.00')
        self.assertEqual(ov['prev_pnl']['month'], '2026-11')
        self.assertEqual(ov['prev_pnl']['operating_profit'], '400.00')
        self.assertEqual([p['project'] for p in ov['business_projects']], ['business/shop', 'business/pool', 'business/pass'])
        self.assertEqual(ov['business_projects'][0]['label'], '主营店铺')
        self.assertEqual(ov['monthly'][-1]['operating_profit'], '500.00')

        req = urllib.request.Request(self.base + '/api/overview', method='POST')
        with self.assertRaises(urllib.error.HTTPError) as ctx3:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(ctx3.exception.code, 405)
        ctx3.exception.close()

    def test_static_asset_serving_and_traversal_blocked(self):
        import tempfile
        from pathlib import Path
        from unittest import mock
        from pfin import ui
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp) / 'ui_dist'
            (dist / 'assets').mkdir(parents=True)
            (dist / 'index.html').write_text('<!doctype html><title>bundle</title>', encoding='utf-8')
            (dist / 'assets' / 'app.js').write_text('console.log(1);', encoding='utf-8')
            (Path(tmp) / 'secret.txt').write_text('nope', encoding='utf-8')
            with mock.patch.object(ui, 'DIST_DIR', dist):
                code, html = self.get('/')
                self.assertEqual(code, 200)
                self.assertIn('bundle', html)
                with urllib.request.urlopen(self.base + '/assets/app.js', timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertIn('javascript', r.headers.get('Content-Type', ''))
                    self.assertIn('immutable', r.headers.get('Cache-Control', ''))
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    self.get('/assets/../../secret.txt')
                self.assertEqual(ctx.exception.code, 404)
                ctx.exception.close()

    def test_exclude_kind_favicon_and_6m_trend(self):
        with urllib.request.urlopen(self.base + '/favicon.ico', timeout=5) as r:
            self.assertIn(r.status, (200, 204))

        db = connect(self.c.db)
        try:
            extra = [
                (f'ev:m{i}', 'purchase', 'personal', None, 'rule 1', f'2026-{i:02d}-10T12:00:00+08:00', 1, '10.00', -1, 'wechat', '咖啡', '杯', 0, None, None)
                for i in range(4, 12)
            ]
            extra.append(('ev:fee1', 'fee', 'business', 'shop', 'rule 1', '2026-11-12T12:00:00+08:00', 1, '0.15', -1, 'alipay:work', '支付宝', '手续费', 0, None, None))
            db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', extra)
            db.commit()
        finally:
            db.close()

        code, raw = self.get('/api/events?period=2026-11')
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(raw)['total'], 2)

        code, raw = self.get('/api/events?period=2026-11&exclude_kind=fee')
        self.assertEqual(code, 200)
        ev = json.loads(raw)
        self.assertEqual(ev['total'], 1)
        self.assertNotEqual(ev['items'][0]['kind'], 'fee')

        code, raw = self.get('/api/overview?period=6m')
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(raw)['monthly']), 6)

        code, raw = self.get('/api/overview?period=12m')
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(raw)['monthly']), 9)

        code, raw = self.get('/api/health?fresh=1')
        self.assertEqual(code, 200)
        self.assertIn('storage', json.loads(raw))

    def test_debts_endpoint_external_pnl_financed_and_merchant_refund(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as td:
            ext_path = Path(td) / 'external-pnl.json'
            ext_path.write_text(json.dumps({
                'schema': 'pfin.external_pnl.v1',
                'source_label': '示例真实成本账',
                'synced_at': '2026-12-28T16:00:00+08:00',
                'customer_wallet_liability': '100.00',
                'months': {
                    '2026-12': {
                        'days_covered': 28, 'revenue': '2000.00', 'cost': '1400.00',
                        'goods_cost': '1300.00', 'pay_fee': '50.00', 'referral': '0.00',
                        'fixed_cost': '50.00', 'refund_loss': '0.00', 'net_profit': '600.00',
                        'margin_pct': 30.0, 'missing_cost_rev': '0.00',
                        'channels': [{'key': 'consumer', 'label': 'C端', 'orders': 10, 'revenue': '2000.00', 'cost': '1400.00', 'net_profit': '600.00', 'margin_pct': 30.0}],
                        'consumer_split': [{'key': 'usdt', 'label': 'USDT', 'orders': 5, 'revenue': '1000.00'}],
                        'top_products': [], 'daily': [],
                    }
                },
            }), encoding='utf-8')
            c = _env.isolated(
                sync={'connectors': {}},
                external_pnl=str(ext_path),
                project_roles={'personal/financed': 'financed_purchase', 'personal/debt-repay': 'debt_repay'},
                debt_plans=[
                    {
                        'id': 'plan1', 'name': '测试分期', 'lender': '家人A',
                        'category': 'family_installment', 'category_label': '家庭分期',
                        'principal': '2000.00', 'installment_amount': '500.00', 'total_installments': 4,
                        'start_date': '2026-12-10', 'due_day': 10, 'end_date': '2027-03-10',
                        'status': 'active', 'match_after': '2026-12-10',
                        'match_counterparty': '家人A', 'match_amount': '500.00',
                    }
                ],
            )
            db = connect(c.db)
            try:
                db.execute("INSERT INTO documents VALUES ('d1','x','wechat',1)")
                rows = [
                    ('m1', 'income', 'business', 'shop', 'r1', '2026-12-01T10:00:00+08:00', 1, '1000.00', 1, 'alipay:work', 'C', 'order', 0, None, None),
                    ('m2', 'refund', 'business', 'shop', 'r1', '2026-12-02T10:00:00+08:00', 1, '200.00', -1, 'alipay:work', 'C', '订单1', 0, None, None),
                    ('m3', 'purchase', 'personal', 'financed', 'ov', '2026-12-05T10:00:00+08:00', 1, '2000.00', -1, 'alipay', 'Store', 'Laptop', 0, None, None),
                    ('m4', 'purchase', 'personal', None, 'r2', '2026-12-06T10:00:00+08:00', 1, '120.00', -1, 'wechat', '咖啡', '杯', 0, None, None),
                    ('m5', 'internal', 'personal', None, 'r3', '2026-12-08T08:00:00+08:00', 1, '300.00', 0, 'alipay', '花呗', '花呗自动还款', 0, None, None),
                    ('m6', 'internal', 'personal', None, 'r4', '2026-12-09T10:00:00+08:00', 1, '10000.00', 1, 'bank', '示例小额贷款', '放款', 0, None, None),
                    ('m7', 'p2p', 'personal', 'debt-repay', 'ov', '2026-12-10T10:00:00+08:00', 1, '500.00', -1, 'wechat', '家人A', '分期1/4', 0, None, None),
                    ('m8', 'internal', 'personal', None, 'r5', '2026-12-19T10:00:00+08:00', 1, '874.99', -1, 'bank', '示例小额贷款', '代扣', 0, None, '50.00'),
                ]
                db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', rows)
                db.commit()
            finally:
                db.close()

            srv = create_server(port=0)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                base = f'http://127.0.0.1:{srv.server_address[1]}'
                with urllib.request.urlopen(base + '/api/overview?period=2026-12', timeout=5) as resp:
                    ov = json.loads(resp.read().decode('utf-8'))
                with urllib.request.urlopen(base + '/api/debts?period=2026-12', timeout=5) as resp:
                    deb = json.loads(resp.read().decode('utf-8'))
            finally:
                srv.shutdown()
                srv.server_close()

            self.assertEqual(ov['pnl']['core_revenue'], '800.00')
            self.assertEqual(ov['pnl']['direct_cost'], '0.00')
            self.assertEqual(ov['pnl']['financed_purchase'], '2000.00')
            self.assertEqual(ov['pnl']['personal_net_spend'], '170.00')
            self.assertEqual(ov['pnl']['debt_repaid'], '1674.99')
            self.assertEqual(ov['external_pnl']['net_profit'], '600.00')
            self.assertEqual(ov['reconciliation']['delta_rmb_minus_external'], '200.00')

            self.assertEqual(deb['summary']['period_repaid'], '1674.99')
            self.assertEqual(deb['summary']['total_remaining_debt'], '1500.00')
            self.assertEqual(deb['plans'][0]['paid_installments'], 1)
            self.assertEqual(deb['plans'][0]['remaining_amount'], '1500.00')
            self.assertNotIn('放款', json.dumps(deb['history'], ensure_ascii=False))

    def test_custom_personal_categories_in_overview_and_events(self):
        from pfin.store import connect
        c = _env.isolated(
            sync={'connectors': {}},
            personal_categories=[
                {'label': '形象理容', 'pattern': r'测试理发|皮肤科'},
                {'label': '旅行度假', 'pattern': r'免税店|测试机场'},
            ],
        )
        db = connect(c.db)
        try:
            db.execute("INSERT INTO documents VALUES ('d1','x','alipay',1)")
            rows = [
                ('c1', 'purchase', 'personal', None, 'r1', '2026-12-05T10:00:00+08:00', 1, '300.00', -1, 'wechat', '测试理发店', '充值', 0, None, None),
                ('c2', 'purchase', 'personal', None, 'r1', '2026-12-06T10:00:00+08:00', 1, '500.00', -1, 'alipay', 'XX免税店', '购物', 0, None, None),
                ('c3', 'purchase', 'personal', None, 'r1', '2026-12-07T10:00:00+08:00', 1, '20.00', -1, 'alipay', '未知小店', '其他', 0, None, None),
            ]
            db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', rows)
            db.commit()
        finally:
            db.close()

        srv = create_server(port=0)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            base = f'http://127.0.0.1:{srv.server_address[1]}'
            with urllib.request.urlopen(base + '/api/overview?period=2026-12', timeout=5) as resp:
                ov = json.loads(resp.read().decode('utf-8'))
            q_cat = urllib.parse.quote('形象理容')
            with urllib.request.urlopen(base + f'/api/events?period=2026-12&book=personal&category={q_cat}', timeout=5) as resp:
                evs = json.loads(resp.read().decode('utf-8'))
        finally:
            srv.shutdown()
            srv.server_close()

        cats = {x['category']: x['amount'] for x in ov['personal_categories']}
        self.assertEqual(cats['形象理容'], '300.00')
        self.assertEqual(cats['旅行度假'], '500.00')
        self.assertEqual(cats['其他'], '20.00')
        self.assertEqual(ov['available_categories'][:2], ['形象理容', '旅行度假'])
        self.assertEqual(evs['total'], 1)
        self.assertEqual(evs['items'][0]['counterparty'], '测试理发店')

    def test_multi_period_external_pnl_blends_uncovered_months(self):
        import tempfile
        from pathlib import Path
        from pfin.store import connect
        with tempfile.TemporaryDirectory() as td:
            ext_path = Path(td) / 'external-pnl.json'
            ext_path.write_text(json.dumps({
                'source_label': '后台真实成本',
                'synced_at': '2026-12-28T16:00:00+08:00',
                'customer_wallet_liability': '50.00',
                'months': {
                    '2026-12': {
                        'days_covered': 2,
                        'revenue': '1000.00', 'cost': '600.00', 'goods_cost': '500.00',
                        'pay_fee': '50.00', 'referral': '0.00', 'fixed_cost': '50.00',
                        'refund_loss': '0.00', 'net_profit': '400.00', 'missing_cost_rev': '0.00',
                        'channels': [], 'consumer_split': [], 'top_products': [],
                        'daily': [{'day': '12-01', 'revenue': '500.00'}, {'day': '12-02', 'revenue': '500.00'}],
                    }
                },
            }), encoding='utf-8')
            c = _env.isolated(sync={'connectors': {}}, external_pnl=str(ext_path))
            db = connect(c.db)
            try:
                db.execute("INSERT INTO documents VALUES ('d1','x','alipay',1)")
                rows = [
                    ('u1', 'income', 'business', 'shop', 'r1', '2026-10-10T10:00:00+08:00', 1, '300.00', 1, 'alipay:work', 'C', 'order', 0, None, None),
                    ('u2', 'purchase', 'business', 'shop', 'r1', '2026-10-11T10:00:00+08:00', 1, '120.00', -1, 'alipay:work', 'S', 'cost', 0, None, None),
                    ('c1', 'income', 'business', 'shop', 'r1', '2026-12-01T10:00:00+08:00', 1, '900.00', 1, 'alipay:work', 'C', 'order', 0, None, None),
                    ('p1', 'purchase', 'personal', None, 'r2', '2026-12-02T10:00:00+08:00', 1, '80.00', -1, 'wechat', '咖啡', '杯', 0, None, None),
                ]
                db.executemany('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', rows)
                db.commit()
            finally:
                db.close()

            srv = create_server(port=0)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                base = f'http://127.0.0.1:{srv.server_address[1]}'
                with urllib.request.urlopen(base + '/api/overview?period=6m', timeout=5) as resp:
                    ov = json.loads(resp.read().decode('utf-8'))
            finally:
                srv.shutdown()
                srv.server_close()

            self.assertEqual(ov['external_pnl']['date_range'], '2026-12-01 ~ 2026-12-02')
            self.assertEqual(ov['external_pnl']['period_months_count'], 2)
            self.assertEqual(ov['reconciliation']['external_net_profit'], '400.00')
            self.assertEqual(ov['reconciliation']['uncovered_rmb_profit'], '180.00')
            self.assertEqual(ov['reconciliation']['blended_net_profit'], '580.00')
            self.assertEqual(ov['reconciliation']['true_cash_after_spend_and_debt'], '500.00')
            self.assertEqual(ov['reconciliation']['delta_rmb_minus_external'], '500.00')

    def test_balances_endpoint_and_net_worth(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as td:
            ext_bal = Path(td) / 'external-balances.json'
            ext_bal.write_text(json.dumps({
                'schema': 'pfin.external_balances.v1',
                'synced_at': '2026-12-28T17:00:00+08:00',
                'fx': {'usdt_cny': '6.5000', 'fx_source': 'test'},
                'accounts': [
                    {'id': 'banka:1111', 'label': 'Bank A Live', 'group': 'cash', 'currency': 'CNY',
                     'amount': '1500.00', 'cny_value': '1500.00', 'source': 'live_api',
                     'as_of': '2026-12-28T17:00:00+08:00', 'note': 'live'},
                    {'id': 'ex1', 'label': 'Exchange 1', 'group': 'crypto', 'currency': 'USD',
                     'amount': '100.00', 'cny_value': '650.00', 'source': 'live_api',
                     'as_of': '2026-12-28T17:00:00+08:00', 'note': 'USDT 100'},
                    {'id': 'sup1', 'label': 'Supplier 1', 'group': 'supplier', 'currency': 'CNY',
                     'amount': '300.00', 'cny_value': '300.00', 'source': 'live_api',
                     'as_of': '2026-12-28T17:00:00+08:00', 'note': 'ok'},
                ],
                'errors': [],
            }), encoding='utf-8')
            ext_pnl = Path(td) / 'external-pnl.json'
            ext_pnl.write_text(json.dumps({
                'customer_wallet_liability': '120.00',
                'months': {'2026-12': {'days_covered': 1, 'revenue': '0.00', 'cost': '0.00', 'net_profit': '0.00', 'daily': []}},
            }), encoding='utf-8')
            c = _env.isolated(
                sync={'connectors': {}, 'health': {'ignore_accounts': ['bankc:9999']}},
                accounts={'bankb:2222': {'label': 'Bank B Label'}},
                cards={'phone/bankb_bank-account': '2222'},
                external_balances=str(ext_bal),
                external_pnl=str(ext_pnl),
                manual_balances=[
                    {'id': 'wallet:manual', 'label': 'Manual Wallet', 'group': 'cash', 'currency': 'CNY', 'amount': '200.00', 'as_of': '2026-12-28'},
                    {'id': 'wallet:pending', 'label': 'Pending Wallet', 'group': 'cash', 'currency': 'CNY', 'status': 'pending'},
                    {'id': 'card:unbilled', 'label': 'Unbilled Card', 'group': 'liability', 'currency': 'CNY', 'amount': '50.00', 'as_of': '2026-12-28'},
                ],
                debt_plans=[
                    {'id': 'dp1', 'name': 'Test Plan', 'lender': 'L', 'principal': '1000.00',
                     'installment_amount': '250.00', 'total_installments': 4, 'status': 'active',
                     'due_day': 10, 'match_counterparty': 'L', 'match_amount': '250.00'},
                ],
            )
            db = connect(c.db)
            try:
                db.execute("INSERT INTO documents VALUES ('d1','x','phone',1)")
                obs = [
                    ('d1', 'o1', 'bank_sms', 'banka-debit_txn', 'rk1', 'id1', '2026-12-20 10:00', 'UTC+8',
                     json.dumps({'bank': 'banka', 'card': '1111', 'balance': '999.00', 'occurred': '2026-12-20 10:00'})),
                    ('d1', 'o2', 'phone', 'bankb_bank-account', 'rk2', 'id2', '2026-12-27 08:00:00', 'UTC+8',
                     json.dumps({'app': 'bankb_bank', 'raw': '支出100.00 余额: 500.50', 'occurred': '2026-12-27 08:00:00'})),
                    ('d1', 'o3', 'phone', 'bankc_bank-account', 'rk3', 'id3', '2026-12-27 08:00:00', 'UTC+8',
                     json.dumps({'app': 'bankc_bank', 'raw': '尾号9999 余额: 888.00', 'occurred': '2026-12-27 08:00:00'})),
                ]
                db.executemany('INSERT INTO observations VALUES (?,?,?,?,?,?,?,?,?)', obs)
                db.commit()
            finally:
                db.close()

            srv = create_server(port=0)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                base = f'http://127.0.0.1:{srv.server_address[1]}'
                with urllib.request.urlopen(base + '/api/balances', timeout=5) as resp:
                    bal = json.loads(resp.read().decode('utf-8'))
                with urllib.request.urlopen(base + '/api/overview?period=latest', timeout=5) as resp:
                    ov = json.loads(resp.read().decode('utf-8'))
                req = urllib.request.Request(base + '/api/balances', method='POST')
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req, timeout=5)
                self.assertEqual(ctx.exception.code, 405)
                ctx.exception.close()
            finally:
                srv.shutdown()
                srv.server_close()

            s = bal['summary']
            # cash = banka live(1500) + bankb sqlite(500.50) + manual(200) = 2200.50 (bankc ignored, pending excluded)
            self.assertEqual(s['cash_total'], '2200.50')
            self.assertEqual(s['crypto_total'], '650.00')
            self.assertEqual(s['supplier_total'], '300.00')
            self.assertEqual(s['total_assets'], '3150.50')
            # liabilities = debt plan(1000) + customer wallet(120) + manual card(50) = 1170.00
            self.assertEqual(s['total_liabilities'], '1170.00')
            self.assertEqual(s['net_worth'], '1980.50')
            self.assertEqual(s['pending_count'], 1)
            self.assertEqual(ov['balance_summary']['net_worth'], '1980.50')
            cash_items = {x['id']: x for g in bal['groups'] if g['key'] == 'cash' for x in g['items']}
            self.assertEqual(cash_items['banka:1111']['source'], 'live_api')
            self.assertEqual(cash_items['bankb:2222']['label'], 'Bank B Label')
            self.assertNotIn('bankc:9999', cash_items)
            self.assertEqual(cash_items['wallet:pending']['status'], 'pending')


if __name__ == '__main__':
    unittest.main()
