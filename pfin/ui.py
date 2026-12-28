"""Read-only local web dashboard for pfin: `python3 -m pfin ui` (127.0.0.1 only, stdlib only)."""
from __future__ import annotations

import collections
import datetime as dt
import json
import mimetypes
import re
import sqlite3
import threading
import urllib.parse
import webbrowser
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import health, invest
from .config import cfg
from .store import connect

DIST_DIR = Path(__file__).resolve().parent / 'ui_dist'
MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
}

CATEGORIES = [
    ('医疗健康', re.compile(r'医院|附一院|附二院|院区|门诊|药房|诊所|口腔|体检|医保|就医|诊费|挂号|医疗')),
    ('餐饮美食', re.compile(r'美团|饿了么|瑞幸|luckin|starbucks|coffee|星巴克|肯德基|kfc|麦当劳|mcdonald|必胜客|餐饮|餐厅|火锅|烧烤|串串|奶茶|咖啡|蛋糕|烘焙|盒马|山姆|超市|便利店|菜|美食|面馆|饭|茶', re.I)),
    ('出行交通', re.compile(r'滴滴|高德|携程|12306|铁路|航空|机票|酒店|宾馆|民宿|旅行社|旅游|地铁|公交|停车|加油|充电|高速|打车|出行')),
    ('数码与AI', re.compile(r'apple|苹果|腾讯云|阿里云|火山引擎|深度求索|deepseek|openai|claude|cursor|github|cloudflare|域名|服务器|vpn|wps|会员|软件|vip|\bai\b', re.I)),
    ('网购日用', re.compile(r'淘宝|天猫|京东|拼多多|闲鱼|得物|唯品会|迪卡侬|泡泡玛特|快递|顺丰|邮政|百货|商城')),
    ('居住与账单', re.compile(r'电费|水费|燃气|物业|房租|话费|宽带|联通|移动|电信|按揭|贷款|还款|保险')),
]


def category_of(counterparty: str | None, title: str | None, kind: str | None, book: str | None) -> str:
    if book and book.startswith('business'):
        return '生意往来'
    text = f"{counterparty or ''} {title or ''}"
    for label, rx in CATEGORIES:
        if rx.search(text):
            return label
    if kind == 'p2p':
        return '人情与转账'
    return '其他'


def _dec(val) -> Decimal:
    if val in (None, ''):
        return Decimal(0)
    try:
        return Decimal(str(val))
    except Exception:
        return Decimal(0)


def _fmt(val: Decimal) -> str:
    return str(val.quantize(Decimal('0.01')))


def _period_clause(period: str, months: list[str]) -> tuple[str, tuple]:
    p = (period or '6m').strip()
    if re.fullmatch(r'\d{4}-\d{2}', p):
        return 'substr(e.occurred,1,7)=?', (p,)
    if p == '6m' and months:
        pick = months[:6]
        return f"substr(e.occurred,1,7) IN ({','.join('?' * len(pick))})", tuple(pick)
    if p == '12m' and months:
        pick = months[:12]
        return f"substr(e.occurred,1,7) IN ({','.join('?' * len(pick))})", tuple(pick)
    return '1=1', ()


def _months(db: sqlite3.Connection) -> list[str]:
    return [r[0] for r in db.execute(
        "SELECT DISTINCT substr(occurred,1,7) AS ym FROM events WHERE occurred IS NOT NULL ORDER BY ym DESC"
    ).fetchall() if r[0]]


_HEALTH_LOCK = threading.Lock()
_HEALTH_CACHE: dict[str, object] = {'key': None, 'data': None}


def _stat_sig(path: Path) -> tuple[int, int] | None:
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _cached_health(fresh: bool = False) -> dict:
    c = cfg()
    key = (
        str(c.db),
        _stat_sig(c.db),
        _stat_sig(c.home / 'sync-state.json'),
        _stat_sig(c.home / 'config.json'),
        _stat_sig(c.home / 'rules.json'),
    )
    if not fresh:
        with _HEALTH_LOCK:
            if _HEALTH_CACHE['key'] == key and _HEALTH_CACHE['data'] is not None:
                return _HEALTH_CACHE['data']  # type: ignore[return-value]
    data = health.assess()
    with _HEALTH_LOCK:
        _HEALTH_CACHE['key'] = key
        _HEALTH_CACHE['data'] = data
    return data


def _prev_month(ym: str) -> str:
    y, m = map(int, ym.split('-'))
    return f'{y - 1}-12' if m == 1 else f'{y}-{m - 1:02d}'


_ROLE_ORDER = {'operating': 0, 'sourcing_pool': 1, 'pass_through': 2}


def _compute_pnl(rows, project_roles: dict | None = None) -> dict:
    roles = project_roles or {}
    core_rev = Decimal(0)
    direct_cost = Decimal(0)
    sourcing_in = Decimal(0)
    sourcing_out = Decimal(0)
    pt_in = Decimal(0)
    pt_out = Decimal(0)
    pers_inc = Decimal(0)
    pers_spend = Decimal(0)
    reimb = Decimal(0)

    for r in rows:
        if r['refunded']:
            continue
        amt = _dec(r['amount'])
        intr = _dec(r['interest'])
        net_amt = amt - intr if intr else amt
        kind = r['kind']
        sign = r['sign'] or 0
        book = r['book'] or 'personal'
        proj = r['project']
        bk = book + (f'/{proj}' if proj else '')
        role = roles.get(bk)

        if book.startswith('business'):
            inflow = net_amt if (kind in ('income', 'p2p', 'refund') and sign > 0) else Decimal(0)
            outflow = (net_amt if (kind in ('purchase', 'p2p') and sign < 0) or kind == 'fee' else Decimal(0)) + intr
            if role == 'sourcing_pool':
                sourcing_in += inflow
                sourcing_out += outflow
            elif role == 'pass_through':
                pt_in += inflow
                pt_out += outflow
            else:
                core_rev += inflow
                direct_cost += outflow
        else:
            if role == 'reimburse':
                if kind == 'purchase' and sign < 0:
                    reimb += net_amt
                elif kind == 'refund' and sign > 0:
                    reimb -= net_amt
            else:
                if kind == 'income' and sign > 0:
                    pers_inc += net_amt
                elif kind == 'purchase' and sign < 0:
                    pers_spend += net_amt
                elif kind == 'refund' and sign > 0:
                    pers_spend -= net_amt
                elif kind == 'fee':
                    pers_spend += net_amt
                pers_spend += intr

    sourcing_cost = sourcing_out - sourcing_in
    total_cost = direct_cost + sourcing_cost
    operating_profit = core_rev - total_cost
    pt_net = pt_in - pt_out
    biz_net_cash = operating_profit + pt_net
    final_net_savings = biz_net_cash + pers_inc - pers_spend
    margin_pct = round(float(operating_profit / core_rev * 100), 1) if core_rev > 0 else None

    return {
        'core_revenue': _fmt(core_rev),
        'direct_cost': _fmt(direct_cost),
        'sourcing_in': _fmt(sourcing_in),
        'sourcing_out': _fmt(sourcing_out),
        'sourcing_cost': _fmt(sourcing_cost),
        'total_cost': _fmt(total_cost),
        'operating_profit': _fmt(operating_profit),
        'margin_pct': margin_pct,
        'pass_through_in': _fmt(pt_in),
        'pass_through_out': _fmt(pt_out),
        'pass_through_net': _fmt(pt_net),
        'business_net_cash': _fmt(biz_net_cash),
        'personal_income': _fmt(pers_inc),
        'personal_net_spend': _fmt(pers_spend),
        'reimburse_pending': _fmt(reimb),
        'final_net_savings': _fmt(final_net_savings),
    }


def overview_data(period: str = '6m') -> dict:
    c = cfg()
    project_roles = getattr(c, 'project_roles', {}) or {}
    project_labels = getattr(c, 'project_labels', {}) or {}
    if not c.db.is_file():
        return {
            'selected': period, 'months': [], 'kpis': {}, 'prev_kpis': None, 'pnl': {}, 'prev_pnl': None,
            'project_labels': project_labels, 'monthly': [], 'daily': [],
            'actions': [], 'personal_categories': [], 'business_projects': [],
            'top_merchants': [], 'confirm_book_for': [], 'health_summary': {'ok': False, 'issues': 0, 'stale_ledgers': []},
        }
    db = connect(c.db, readonly=True)
    try:
        months = _months(db)
        if (period or '').strip() == 'latest':
            period = months[0] if months else '6m'
        where, params = _period_clause(period, months)
        kpi = {
            'personal_income': Decimal(0), 'personal_expense': Decimal(0), 'personal_refund': Decimal(0),
            'personal_p2p_in': Decimal(0), 'personal_p2p_out': Decimal(0), 'personal_fee': Decimal(0),
            'business_income': Decimal(0), 'business_expense': Decimal(0), 'business_refund': Decimal(0),
            'business_p2p_in': Decimal(0), 'business_p2p_out': Decimal(0), 'business_fee': Decimal(0),
            'business_internal_out': Decimal(0), 'unclassified_amount': Decimal(0),
        }
        unclassified_n = 0
        cat_totals: dict[str, list] = collections.defaultdict(lambda: [Decimal(0), 0])
        biz_proj: dict[str, dict[str, Decimal]] = collections.defaultdict(lambda: collections.defaultdict(Decimal))
        merchants: dict[str, list] = collections.defaultdict(lambda: [Decimal(0), 0])
        confirm: dict[str, dict] = {}
        daily_map: dict[str, dict[str, Decimal]] = {}
        period_rows = []

        is_single_month = bool(re.fullmatch(r'\d{4}-\d{2}', (period or '').strip()))

        rows = db.execute(
            f"""SELECT e.kind, e.book, e.project, e.book_by, e.occurred, e.amount, e.sign,
                       e.counterparty, e.title, e.refunded, e.interest
                FROM events e WHERE {where}""",
            params,
        )
        for r in rows:
            if r['refunded']:
                continue
            period_rows.append(r)
            amt = _dec(r['amount'])
            intr = _dec(r['interest'])
            net_amt = amt - intr if intr else amt
            kind = r['kind']
            sign = r['sign'] or 0
            book = r['book'] or 'personal'
            proj = r['project']
            bk = book + (f'/{proj}' if proj else '')
            cp = r['counterparty'] or '(未命名)'
            is_biz = book.startswith('business')
            occ = str(r['occurred'] or '')

            if is_single_month and len(occ) >= 10:
                dk = occ[5:10]
                dm = daily_map.setdefault(dk, {
                    'personal_income': Decimal(0), 'personal_expense': Decimal(0),
                    'business_income': Decimal(0), 'business_expense': Decimal(0),
                })
                if kind == 'income' and sign > 0:
                    dm['business_income' if is_biz else 'personal_income'] += net_amt
                elif kind == 'purchase' and sign < 0:
                    dm['business_expense' if is_biz else 'personal_expense'] += net_amt

            if is_biz:
                d = biz_proj[bk]
                if intr:
                    d['fee'] += intr
                    kpi['business_fee'] += intr
                if kind == 'income' and sign > 0:
                    d['income'] += net_amt; kpi['business_income'] += net_amt
                elif kind == 'purchase' and sign < 0:
                    d['purchase_out'] += net_amt; kpi['business_expense'] += net_amt
                elif kind == 'refund' and sign > 0:
                    d['refund'] += net_amt; kpi['business_refund'] += net_amt
                elif kind == 'p2p' and sign > 0:
                    d['p2p_in'] += net_amt; kpi['business_p2p_in'] += net_amt
                elif kind == 'p2p' and sign < 0:
                    d['p2p_out'] += net_amt; kpi['business_p2p_out'] += net_amt
                elif kind == 'fee':
                    d['fee'] += net_amt; kpi['business_fee'] += net_amt
                elif kind == 'internal' and sign < 0:
                    d['internal_out'] += net_amt; kpi['business_internal_out'] += net_amt
            else:
                if intr:
                    kpi['personal_fee'] += intr
                if kind == 'income' and sign > 0:
                    kpi['personal_income'] += net_amt
                elif kind == 'purchase' and sign < 0:
                    kpi['personal_expense'] += net_amt
                    cat = category_of(r['counterparty'], r['title'], kind, book)
                    cat_totals[cat][0] += net_amt
                    cat_totals[cat][1] += 1
                    merchants[cp][0] += net_amt
                    merchants[cp][1] += 1
                elif kind == 'refund' and sign > 0:
                    kpi['personal_refund'] += net_amt
                elif kind == 'p2p' and sign > 0:
                    kpi['personal_p2p_in'] += net_amt
                elif kind == 'p2p' and sign < 0:
                    kpi['personal_p2p_out'] += net_amt
                elif kind == 'fee':
                    kpi['personal_fee'] += net_amt

            if r['book_by'] == 'default' and kind in ('purchase', 'p2p'):
                unclassified_n += 1
                kpi['unclassified_amount'] += net_amt
                item = confirm.setdefault(cp, {'counterparty': cp, 'count': 0, 'amount': Decimal(0), 'last_at': '', 'sample': ''})
                item['count'] += 1
                item['amount'] += net_amt
                day = occ[:10]
                if day >= item['last_at']:
                    item['last_at'] = day
                    item['sample'] = str(r['title'] or '')[:80]

        pnl = _compute_pnl(period_rows, project_roles)

        prev_kpis = None
        prev_pnl = None
        if is_single_month:
            pm = _prev_month(period.strip())
            pk = {
                'personal_income': Decimal(0), 'personal_expense': Decimal(0),
                'business_income': Decimal(0), 'business_expense': Decimal(0),
            }
            prev_rows = db.execute(
                "SELECT book, project, kind, sign, amount, refunded, interest FROM events WHERE refunded=0 AND substr(occurred,1,7)=?",
                (pm,),
            ).fetchall()
            if prev_rows:
                for r in prev_rows:
                    amt = _dec(r['amount']) - _dec(r['interest'])
                    is_biz = (r['book'] or '').startswith('business')
                    if r['kind'] == 'income' and (r['sign'] or 0) > 0:
                        pk['business_income' if is_biz else 'personal_income'] += amt
                    elif r['kind'] == 'purchase' and (r['sign'] or 0) < 0:
                        pk['business_expense' if is_biz else 'personal_expense'] += amt
                prev_kpis = {**{k: _fmt(v) for k, v in pk.items()}, 'month': pm}
                prev_pnl = {**_compute_pnl(prev_rows, project_roles), 'month': pm}

        # Trend series: latest 6 months for '6m' view, else latest 12 months (chronological asc)
        trend_limit = 6 if (period or '6m').strip() == '6m' else 12
        trend_months = list(reversed(months[:trend_limit]))
        monthly_map = {m: {
            'month': m, 'personal_income': Decimal(0), 'personal_expense': Decimal(0),
            'business_income': Decimal(0), 'business_expense': Decimal(0),
        } for m in trend_months}
        monthly_rows: dict[str, list] = collections.defaultdict(list)
        if trend_months:
            ph = ','.join('?' * len(trend_months))
            for r in db.execute(
                f"""SELECT substr(occurred,1,7) AS ym, book, project, kind, sign, amount, refunded, interest
                    FROM events WHERE refunded=0 AND substr(occurred,1,7) IN ({ph})""",
                tuple(trend_months),
            ):
                m = monthly_map.get(r['ym'])
                if not m:
                    continue
                monthly_rows[r['ym']].append(r)
                amt = _dec(r['amount']) - _dec(r['interest'])
                is_biz = (r['book'] or '').startswith('business')
                if r['kind'] == 'income' and (r['sign'] or 0) > 0:
                    m['business_income' if is_biz else 'personal_income'] += amt
                elif r['kind'] == 'purchase' and (r['sign'] or 0) < 0:
                    m['business_expense' if is_biz else 'personal_expense'] += amt
        monthly_out = []
        for m in trend_months:
            mp = _compute_pnl(monthly_rows[m], project_roles)
            monthly_out.append({
                **{k: (v if k == 'month' else _fmt(v)) for k, v in monthly_map[m].items()},
                'core_revenue': mp['core_revenue'],
                'total_cost': mp['total_cost'],
                'operating_profit': mp['operating_profit'],
                'personal_net_spend': mp['personal_net_spend'],
            })
    finally:
        db.close()

    h = _cached_health()
    stale_ledgers = [i['key'] for i in h['issues'] if i['code'] == 'ledger_stale']
    wx_gaps = [i for i in h['issues'] if i['code'] == 'wechat_gap']
    login_issues = [i['key'] for i in h['issues'] if i['code'] == 'needs_login']
    actions = []
    if unclassified_n:
        actions.append({
            'key': 'unclassified',
            'tone': 'warning',
            'title': f'{unclassified_n} 笔账目待确认归属',
            'description': f'当前周期合计 ¥{kpi["unclassified_amount"]:,.2f}，可生成规则归位',
            'count': unclassified_n,
            'tab': 'invest',
        })
    if stale_ledgers:
        actions.append({
            'key': 'stale_ledgers',
            'tone': 'danger',
            'title': f'{len(stale_ledgers)} 个核心账单待月结更新',
            'description': '、'.join(stale_ledgers[:4]) + (' 等' if len(stale_ledgers) > 4 else ''),
            'count': len(stale_ledgers),
            'tab': 'invest',
        })
    if wx_gaps:
        actions.append({
            'key': 'wechat_gap',
            'tone': 'warning',
            'title': '微信日报存在未解释差异',
            'description': wx_gaps[0]['detail'],
            'count': len(wx_gaps),
            'tab': 'invest',
        })
    if login_issues:
        actions.append({
            'key': 'needs_login',
            'tone': 'danger',
            'title': f'{len(login_issues)} 个连接器需要重登',
            'description': '、'.join(login_issues[:4]),
            'count': len(login_issues),
            'tab': 'invest',
        })
    business_projects = []
    for bk, d in biz_proj.items():
        role = project_roles.get(bk, 'operating')
        rev = d['income'] + d['p2p_in'] + d['refund']
        cost = d['purchase_out'] + d['p2p_out'] + d['fee']
        net = rev - cost
        margin = round(float(net / rev * 100), 1) if role == 'operating' and rev > 0 else None
        business_projects.append({
            'project': bk,
            'label': project_labels.get(bk, bk),
            'role': role,
            'income': _fmt(d['income']),
            'purchase_out': _fmt(d['purchase_out']),
            'p2p_in': _fmt(d['p2p_in']),
            'p2p_out': _fmt(d['p2p_out']),
            'fee': _fmt(d['fee']),
            'refund': _fmt(d['refund']),
            'internal_out': _fmt(d['internal_out']),
            'revenue': _fmt(rev),
            'cost': _fmt(cost),
            'net': _fmt(net),
            'margin_pct': margin,
            '_sort': (_ROLE_ORDER.get(role, 0), -float(max(rev, cost))),
        })
    business_projects.sort(key=lambda x: x.pop('_sort'))
    return {
        'selected': period,
        'months': months,
        'kpis': {**{k: _fmt(v) for k, v in kpi.items()}, 'unclassified_count': unclassified_n},
        'prev_kpis': prev_kpis,
        'pnl': pnl,
        'prev_pnl': prev_pnl,
        'project_labels': project_labels,
        'monthly': monthly_out,
        'daily': [
            {'day': dk, **{k: _fmt(v) for k, v in daily_map[dk].items()}}
            for dk in sorted(daily_map)
        ],
        'actions': actions,
        'personal_categories': [
            {'category': k, 'amount': _fmt(v[0]), 'count': v[1]}
            for k, v in sorted(cat_totals.items(), key=lambda kv: kv[1][0], reverse=True)
        ],
        'business_projects': business_projects,
        'top_merchants': [
            {'counterparty': k, 'amount': _fmt(v[0]), 'count': v[1]}
            for k, v in sorted(merchants.items(), key=lambda kv: kv[1][0], reverse=True)[:12]
        ],
        'confirm_book_for': [
            {**v, 'amount': _fmt(v['amount'])}
            for v in sorted(confirm.values(), key=lambda x: x['amount'], reverse=True)[:25]
        ],
        'health_summary': {
            'ok': h['ok'],
            'issues': len(h['issues']),
            'stale_ledgers': stale_ledgers,
            'storage': h['storage'],
        },
    }


def _detail_summary(payload_str: str) -> dict | None:
    try:
        p = json.loads(payload_str)
    except Exception:
        return None
    if not isinstance(p, dict):
        return None
    out = {}
    for k in ('title', 'item', 'merchant', 'amount', 'status', 'occurred'):
        if p.get(k) not in (None, ''):
            out[k] = str(p[k])[:140]
    return out or None


def events_data(period: str = 'all', book: str = '', kind: str = '', category: str = '', q: str = '',
                exclude_kind: str = '', limit: int = 80, offset: int = 0) -> dict:
    c = cfg()
    if not c.db.is_file():
        return {'total': 0, 'limit': limit, 'offset': offset, 'items': []}
    lim = max(1, min(int(limit or 80), 300))
    off = max(0, int(offset or 0))
    db = connect(c.db, readonly=True)
    try:
        months = _months(db)
        clauses, params = _period_clause(period, months)
        where_parts = [clauses]
        qparams = list(params)
        if book == 'personal':
            where_parts.append("(e.book='personal' OR e.book LIKE 'personal/%')")
        elif book == 'business':
            where_parts.append("(e.book='business' OR e.book LIKE 'business/%')")
        elif book == 'default':
            where_parts.append("e.book_by='default'")
        elif book:
            where_parts.append("(e.book=? OR (e.book||'/'||COALESCE(e.project,''))=?)")
            qparams.extend([book, book])
        if kind:
            where_parts.append("e.kind=?")
            qparams.append(kind)
        if exclude_kind:
            ex = [x.strip() for x in exclude_kind.split(',') if x.strip()]
            if ex:
                where_parts.append(f"e.kind NOT IN ({','.join('?' * len(ex))})")
                qparams.extend(ex)
        if q:
            like = f"%{q.strip()}%"
            where_parts.append("(COALESCE(e.counterparty,'') LIKE ? OR COALESCE(e.title,'') LIKE ? OR COALESCE(e.account,'') LIKE ?)")
            qparams.extend([like, like, like])

        sql = f"""SELECT e.id, e.kind, e.book, e.project, e.book_by, e.occurred, e.amount, e.sign,
                         e.account, e.counterparty, e.title, e.refunded, e.interest
                  FROM events e
                  WHERE {' AND '.join(where_parts)}
                  ORDER BY e.occurred DESC, e.id"""
        all_rows = db.execute(sql, qparams).fetchall()
        filtered = []
        for r in all_rows:
            cat = category_of(r['counterparty'], r['title'], r['kind'], r['book'])
            if category and cat != category:
                continue
            filtered.append((r, cat))
        total = len(filtered)
        page = filtered[off:off + lim]

        ev_ids = [r['id'] for r, _ in page]
        links_by_ev: dict[str, list] = collections.defaultdict(list)
        if ev_ids:
            ph = ','.join('?' * len(ev_ids))
            lrows = db.execute(
                f"""WITH page_links AS (
                        SELECT event, record_key, source, dataset, role, how
                        FROM links
                        WHERE event IN ({ph})
                    ),
                    latest_obs AS (
                        SELECT record_key, payload
                        FROM observations
                        WHERE rowid IN (
                            SELECT MAX(rowid)
                            FROM observations
                            WHERE record_key IN (SELECT DISTINCT record_key FROM page_links)
                            GROUP BY record_key
                        )
                    )
                    SELECT pl.event, pl.source, pl.dataset, pl.role, pl.how, lo.payload
                    FROM page_links pl
                    LEFT JOIN latest_obs lo ON lo.record_key = pl.record_key""",
                ev_ids,
            ).fetchall()
            for lr in lrows:
                entry = {'source': lr['source'], 'dataset': lr['dataset'], 'role': lr['role'], 'how': lr['how']}
                if lr['role'] == 'detail' and lr['payload']:
                    det = _detail_summary(lr['payload'])
                    if det:
                        entry['detail'] = det
                links_by_ev[lr['event']].append(entry)
    finally:
        db.close()

    items = []
    for r, cat in page:
        items.append({
            'id': r['id'],
            'occurred': r['occurred'],
            'kind': r['kind'],
            'book': r['book'],
            'project': r['project'],
            'book_by': r['book_by'],
            'category': cat,
            'amount': _fmt(_dec(r['amount'])),
            'sign': r['sign'],
            'account': r['account'],
            'counterparty': r['counterparty'],
            'title': r['title'],
            'refunded': bool(r['refunded']),
            'interest': _fmt(_dec(r['interest'])) if r['interest'] else None,
            'links': links_by_ev.get(r['id'], []),
        })
    return {'total': total, 'limit': lim, 'offset': off, 'items': items}


_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>pfin — 本地财务总览</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--fg:#111827;--muted:#6b7280;--line:#e5e7eb;--accent:#2563eb;--pos:#059669;--neg:#dc2626;--warn:#d97706;--soft:#eff6ff}
@media(prefers-color-scheme:dark){:root{--bg:#0f172a;--card:#111827;--fg:#f3f4f6;--muted:#9ca3af;--line:#1f2937;--accent:#60a5fa;--pos:#34d399;--neg:#f87171;--warn:#fbbf24;--soft:#1e293b}}
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg);font-size:14px;line-height:1.5}
.wrap{max-width:1280px;margin:0 auto;padding:20px 18px 60px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:18px}
h1{margin:0;font-size:20px;font-weight:700;letter-spacing:-.02em}
.sub{color:var(--muted);font-size:12px;margin-top:2px}
.controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
select,input,button{font:inherit;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px}
button{cursor:pointer}
button:hover{border-color:var(--accent)}
.tabs{display:flex;gap:6px;border-bottom:1px solid var(--line);margin-bottom:18px;overflow-x:auto}
.tab{background:transparent;border:none;border-bottom:2px solid transparent;border-radius:0;padding:10px 14px;color:var(--muted);font-weight:600;white-space:nowrap}
.tab.active{color:var(--accent);border-bottom-color:var(--accent)}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));margin-bottom:14px}
.grid2{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));margin-bottom:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.kpi-label{font-size:12px;color:var(--muted);margin-bottom:4px}
.kpi-val{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}
.kpi-sub{font-size:12px;color:var(--muted);margin-top:4px;font-variant-numeric:tabular-nums}
.pos{color:var(--pos)}.neg{color:var(--neg)}.warn{color:var(--warn)}.muted{color:var(--muted)}
.num{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
table{width:100%;border-collapse:collapse}
th,td{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--muted);font-weight:600}
tr.click{cursor:pointer}tr.click:hover{background:var(--soft)}
.badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid var(--line);color:var(--muted)}
.badge.ok{color:var(--pos);border-color:var(--pos)}
.badge.warn{color:var(--warn);border-color:var(--warn)}
.bar-row{display:grid;grid-template-columns:92px 1fr 90px;gap:8px;align-items:center;margin:7px 0}
.bar-bg{height:10px;background:var(--line);border-radius:999px;overflow:hidden}
.bar-fill{height:100%;background:var(--accent);border-radius:999px}
.banner{padding:10px 14px;border-radius:10px;border:1px solid var(--warn);background:color-mix(in srgb,var(--warn) 10%,var(--card));margin-bottom:14px;font-size:13px}
.hide{display:none!important}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.detail-box{background:var(--soft);padding:10px 12px;border-radius:8px;font-size:12px}
.pager{display:flex;gap:8px;align-items:center;justify-content:flex-end;margin-top:10px}
code.snip{display:inline-block;font-size:11px;background:var(--soft);padding:2px 6px;border-radius:6px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>pfin 本地财务总览</h1>
      <div class="sub">只读 · 仅绑定 127.0.0.1 · 数据不离开本机</div>
    </div>
    <div class="controls">
      <select id="periodSel">
        <option value="6m">近 6 个月</option>
        <option value="12m">近 12 个月</option>
        <option value="all">全部历史</option>
      </select>
      <button id="refreshBtn">刷新</button>
    </div>
  </header>

  <div id="staleBanner" class="banner hide"></div>

  <div class="tabs">
    <button class="tab active" data-tab="overview">总览与趋势</button>
    <button class="tab" data-tab="events">流水明细</button>
    <button class="tab" data-tab="confirm">待确认账目</button>
    <button class="tab" data-tab="invest">投资与健康</button>
  </div>

  <section id="tab-overview">
    <div class="grid" id="kpiGrid"></div>
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <strong>近 12 个月收支趋势（个人 vs 生意）</strong>
        <span class="sub">蓝=个人消费 · 灰=个人收入 · 绿=生意收入 · 红=生意采购</span>
      </div>
      <div id="trendChart" style="overflow-x:auto"></div>
    </div>
    <div class="grid2">
      <div class="card">
        <strong>个人消费类目占比</strong>
        <div id="catBars" style="margin-top:10px"></div>
      </div>
      <div class="card">
        <strong>个人大额商户 Top 12</strong>
        <table style="margin-top:6px"><thead><tr><th>商户/对手方</th><th class="num">笔数</th><th class="num">金额</th></tr></thead><tbody id="merchantRows"></tbody></table>
      </div>
    </div>
    <div class="card">
      <strong>商业项目现金流拆分</strong>
      <div class="sub">不含买 U 预付资产折算盈亏；真实经营利润以业务净利润面板为准</div>
      <div style="overflow-x:auto;margin-top:8px">
        <table><thead><tr><th>项目</th><th class="num">收入</th><th class="num">采购/开票</th><th class="num">转账收</th><th class="num">转账/买U出</th><th class="num">退款回流</th><th class="num">手续费</th><th class="num">自转出</th></tr></thead><tbody id="bizRows"></tbody></table>
      </div>
    </div>
  </section>

  <section id="tab-events" class="hide">
    <div class="card">
      <div class="filters">
        <select id="fBook"><option value="">全部账本</option><option value="personal">个人</option><option value="business">生意</option><option value="default">未归类(default)</option></select>
        <select id="fKind"><option value="">全部类型</option><option value="purchase">消费/采购</option><option value="income">收入</option><option value="p2p">转账/红包</option><option value="internal">内部划转</option><option value="refund">退款</option><option value="fee">手续费</option></select>
        <select id="fCat"><option value="">全部类目</option><option value="餐饮美食">餐饮美食</option><option value="医疗健康">医疗健康</option><option value="出行交通">出行交通</option><option value="数码与AI">数码与AI</option><option value="网购日用">网购日用</option><option value="居住与账单">居住与账单</option><option value="人情与转账">人情与转账</option><option value="生意往来">生意往来</option><option value="其他">其他</option></select>
        <input id="fQ" type="search" placeholder="搜对手方/摘要/账户…" style="min-width:220px;flex:1">
        <button id="fGo">筛选</button>
      </div>
      <div class="sub" id="evMeta">点击任意一行可展开多源证据链（含订单明细）</div>
      <div style="overflow-x:auto;margin-top:6px">
        <table><thead><tr><th>时间</th><th>账本</th><th>类目</th><th>对手方 / 摘要</th><th>账户</th><th class="num">金额</th></tr></thead><tbody id="evRows"></tbody></table>
      </div>
      <div class="pager">
        <button id="prevBtn">上一页</button>
        <span class="sub" id="pageInfo"></span>
        <button id="nextBtn">下一页</button>
      </div>
    </div>
  </section>

  <section id="tab-confirm" class="hide">
    <div class="card">
      <strong>待确认对手方（当前周期内按 default 归入个人）</strong>
      <div class="sub">点击“复制规则”得到 rules.json 片段，粘到私有目录 rules.json 后运行 pfin resolve --write</div>
      <div style="overflow-x:auto;margin-top:8px">
        <table><thead><tr><th>对手方</th><th class="num">笔数</th><th class="num">合计</th><th>最近日期</th><th>示例摘要</th><th>规则片段</th></tr></thead><tbody id="confirmRows"></tbody></table>
      </div>
    </div>
  </section>

  <section id="tab-invest" class="hide">
    <div class="grid2">
      <div class="card">
        <strong>交易所投资账（稳定币口径）</strong>
        <div class="sub" id="investNote"></div>
        <div id="investCards" style="margin-top:10px"></div>
      </div>
      <div class="card">
        <strong>数据源健康与存储</strong>
        <div id="healthBox" style="margin-top:10px"></div>
        <div class="detail-box" style="margin-top:12px">
          <strong>每月 1 号对齐提示</strong><br>
          微信导上月账单 .xlsx 放 raw/wechat/；个人支付宝扫码拉账单：<br>
          <code>pfin login alipay &amp;&amp; pfin sync --now</code>
        </div>
      </div>
    </div>
  </section>
</div>
<script>
const $ = s => document.querySelector(s);
const fmt = n => '¥' + Number(n || 0).toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2});
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
let state = {tab:'overview', period:'6m', offset:0, limit:80, total:0, monthsLoaded:false};

async function api(url){
  const r = await fetch(url, {cache:'no-store'});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function renderTrend(series){
  if (!series.length){ $('#trendChart').innerHTML='<div class="muted">暂无数据</div>'; return; }
  const W = Math.max(760, series.length * 76), H = 230, pad = {l:54,r:16,t:18,b:34};
  const maxV = Math.max(1, ...series.flatMap(d => [Math.abs(+d.personal_income), Math.abs(+d.personal_expense), Math.abs(+d.business_income), Math.abs(+d.business_expense)]));
  const bw = 11, gap = 3, innerW = W - pad.l - pad.r, innerH = H - pad.t - pad.b, step = innerW / series.length;
  const y = v => pad.t + innerH - (Math.max(0, +v) / maxV) * innerH;
  const h = v => Math.max(1, (Math.max(0, +v) / maxV) * innerH);
  let out = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block">`;
  for (let i=0;i<=4;i++){
    const gy = pad.t + (innerH/4)*i, val = Math.round(maxV * (1 - i/4));
    out += `<line x1="${pad.l}" y1="${gy}" x2="${W-pad.r}" y2="${gy}" stroke="var(--line)" stroke-dasharray="3,3"/>`;
    out += `<text x="${pad.l-6}" y="${gy+4}" text-anchor="end" font-size="10" fill="var(--muted)">${val>=10000?(val/10000).toFixed(1)+'w':val}</text>`;
  }
  series.forEach((d, idx) => {
    const cx = pad.l + idx * step + step/2;
    const x0 = cx - (bw*4 + gap*3)/2;
    const bars = [
      [d.personal_expense,'#2563eb','个人消费'],
      [d.personal_income,'#9ca3af','个人收入'],
      [d.business_income,'#059669','生意收入'],
      [d.business_expense,'#dc2626','生意采购'],
    ];
    bars.forEach(([val, col, lbl], bi) => {
      const bx = x0 + bi*(bw+gap);
      out += `<rect x="${bx}" y="${y(val)}" width="${bw}" height="${h(val)}" rx="2" fill="${col}"><title>${d.month} ${lbl}: ${fmt(val)}</title></rect>`;
    });
    out += `<text x="${cx}" y="${H-12}" text-anchor="middle" font-size="10" fill="var(--muted)">${d.month.slice(2)}</text>`;
  });
  out += '</svg>';
  $('#trendChart').innerHTML = out;
}

async function loadOverview(){
  const d = await api('/api/overview?period=' + encodeURIComponent(state.period));
  if (!state.monthsLoaded){
    const sel = $('#periodSel');
    d.months.forEach(m => { const o = document.createElement('option'); o.value=m; o.textContent=m; sel.appendChild(o); });
    state.monthsLoaded = true;
  }
  const hs = d.health_summary || {};
  const bn = $('#staleBanner');
  if (hs.issues > 0){
    bn.classList.remove('hide');
    bn.textContent = `当前有 ${hs.issues} 项健康提示` + (hs.stale_ledgers?.length ? `（陈旧账单：${hs.stale_ledgers.join('、')}）` : '') + ' — 详情见「投资与健康」';
  } else bn.classList.add('hide');

  const k = d.kpis || {};
  const kpis = [
    ['个人消费支出', fmt(k.personal_expense), `退款 ${fmt(k.personal_refund)} · 手续费/利息 ${fmt(k.personal_fee)}`, ''],
    ['个人收入', fmt(k.personal_income), `个人转账进 ${fmt(k.personal_p2p_in)} · 出 ${fmt(k.personal_p2p_out)}`, 'pos'],
    ['生意营业收入', fmt(k.business_income), `商业转账进 ${fmt(k.business_p2p_in)} · 退款回流 ${fmt(k.business_refund)}`, 'pos'],
    ['生意采购/开票', fmt(k.business_expense), `转账/买U出 ${fmt(k.business_p2p_out)} · 手续费 ${fmt(k.business_fee)}`, 'neg'],
    ['自转划出（不计费）', fmt(k.business_internal_out), '商业→个人等内部转移', ''],
    ['待确认账目', `${k.unclassified_count || 0} 笔`, `金额合计 ${fmt(k.unclassified_amount)}`, k.unclassified_count ? 'warn' : ''],
  ];
  $('#kpiGrid').innerHTML = kpis.map(([l,v,s,cls]) => `<div class="card"><div class="kpi-label">${esc(l)}</div><div class="kpi-val ${cls}">${esc(v)}</div><div class="kpi-sub">${esc(s)}</div></div>`).join('');

  renderTrend(d.monthly || []);
  const maxC = Math.max(1, ...(d.personal_categories || []).map(x => +x.amount));
  $('#catBars').innerHTML = (d.personal_categories || []).map(x =>
    `<div class="bar-row"><a href="#" data-cat="${esc(x.category)}" style="color:var(--fg);text-decoration:none">${esc(x.category)}</a><div class="bar-bg"><div class="bar-fill" style="width:${Math.max(2,(+x.amount/maxC)*100).toFixed(1)}%"></div></div><div class="num">${fmt(x.amount)}</div></div>`
  ).join('') || '<div class="muted">当前周期暂无个人消费</div>';
  $('#catBars').querySelectorAll('a[data-cat]').forEach(a => a.onclick = e => {
    e.preventDefault(); $('#fBook').value='personal'; $('#fCat').value=a.dataset.cat; state.offset=0; switchTab('events');
  });

  $('#merchantRows').innerHTML = (d.top_merchants || []).map(m =>
    `<tr><td>${esc(m.counterparty)}</td><td class="num">${m.count}</td><td class="num">${fmt(m.amount)}</td></tr>`
  ).join('') || '<tr><td colspan="3" class="muted">暂无数据</td></tr>';

  $('#bizRows').innerHTML = (d.business_projects || []).map(p =>
    `<tr><td><strong>${esc(p.project)}</strong></td><td class="num pos">${fmt(p.income)}</td><td class="num">${fmt(p.purchase_out)}</td><td class="num">${fmt(p.p2p_in)}</td><td class="num">${fmt(p.p2p_out)}</td><td class="num">${fmt(p.refund)}</td><td class="num">${fmt(p.fee)}</td><td class="num muted">${fmt(p.internal_out)}</td></tr>`
  ).join('') || '<tr><td colspan="8" class="muted">暂无商业项目记录</td></tr>';

  $('#confirmRows').innerHTML = (d.confirm_book_for || []).map(x => {
    const snip = JSON.stringify({when:{text:x.counterparty},book:'business',note:''});
    return `<tr><td><strong>${esc(x.counterparty)}</strong></td><td class="num">${x.count}</td><td class="num">${fmt(x.amount)}</td><td>${esc(x.last_at)}</td><td class="muted">${esc(x.sample)}</td><td><button data-copy='${esc(snip)}'>复制规则</button></td></tr>`;
  }).join('') || '<tr><td colspan="6" class="muted">没有待确认对手方</td></tr>';
  $('#confirmRows').querySelectorAll('button[data-copy]').forEach(b => b.onclick = async () => {
    await navigator.clipboard?.writeText(b.dataset.copy);
    b.textContent='已复制'; setTimeout(() => b.textContent='复制规则', 1200);
  });
}

async function loadEvents(){
  const qs = new URLSearchParams({
    period: state.period, book: $('#fBook').value, kind: $('#fKind').value,
    category: $('#fCat').value, q: $('#fQ').value, limit: state.limit, offset: state.offset,
  });
  const d = await api('/api/events?' + qs);
  state.total = d.total;
  $('#evMeta').textContent = `共 ${d.total} 笔 · 点击任意行展开证据链`;
  $('#pageInfo').textContent = d.total ? `${d.offset+1}–${Math.min(d.offset+d.limit,d.total)} / ${d.total}` : '0';
  $('#prevBtn').disabled = d.offset <= 0;
  $('#nextBtn').disabled = d.offset + d.limit >= d.total;
  $('#evRows').innerHTML = (d.items || []).map((ev, i) => {
    const amtCls = ev.refunded ? 'muted' : ev.sign > 0 ? 'pos' : ev.sign < 0 ? 'neg' : '';
    const sgn = ev.sign > 0 ? '+' : ev.sign < 0 ? '-' : '';
    const bk = ev.book + (ev.project ? '/' + ev.project : '');
    const linksHtml = (ev.links || []).map(l => {
      let txt = `${l.source}/${l.dataset} (${l.role}, ${l.how})`;
      if (l.detail) txt += ' — ' + Object.entries(l.detail).map(([k,v]) => `${k}:${v}`).join(' · ');
      return `<div>${esc(txt)}</div>`;
    }).join('') || '<div class="muted">无链接记录</div>';
    return `<tr class="click" data-idx="${i}">
      <td style="white-space:nowrap">${esc((ev.occurred||'').slice(0,16).replace('T',' '))}</td>
      <td><span class="badge">${esc(bk)}</span></td>
      <td>${esc(ev.category)}</td>
      <td><div><strong>${esc(ev.counterparty||'')}</strong>${ev.refunded?' <span class="badge warn">已退还</span>':''}</div><div class="sub">${esc(ev.title||'')}</div></td>
      <td class="muted">${esc(ev.account||'')}</td>
      <td class="num ${amtCls}">${sgn}${fmt(ev.amount)}</td>
    </tr>
    <tr class="hide" id="det-${i}"><td colspan="6"><div class="detail-box"><strong>证据链（${ev.links.length} 条）</strong>${linksHtml}<div class="muted" style="margin-top:4px">分类依据：${esc(ev.book_by||'')} · ID: ${esc(ev.id)}</div></div></td></tr>`;
  }).join('') || '<tr><td colspan="6" class="muted">无匹配流水</td></tr>';
  $('#evRows').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => {
    $('#det-' + tr.dataset.idx)?.classList.toggle('hide');
  });
}

async function loadInvestAndHealth(){
  const [inv, h] = await Promise.all([api('/api/invest'), api('/api/health')]);
  $('#investNote').textContent = inv.note || '';
  $('#investCards').innerHTML = Object.entries(inv).filter(([k]) => k !== 'note').map(([ex, d]) => {
    const coins = Object.entries(d.stablecoins || {}).map(([coin, m]) =>
      `<div class="sub"><strong>${esc(coin)}</strong>: ${Object.entries(m).map(([k,v]) => `${esc(k)}=${esc(v)}`).join(' · ')}</div>`
    ).join('');
    const badge = `<span class="badge">${esc(d.coverage_mode || 'csv')}</span>`;
    return `<div style="padding:10px 0;border-bottom:1px solid var(--line)">
      <div style="display:flex;justify-content:space-between"><strong>${esc(ex.toUpperCase())} ${badge}</strong><span class="${+d.result_usd_stable>=0?'pos':'neg'}"><strong>${esc(d.result_usd_stable)} USD</strong></span></div>
      <div class="sub">${esc(d.from)} .. ${esc(d.to)}${d.csv_to?`（CSV 至 ${esc(d.csv_to)}）`:''}</div>${coins}
    </div>`;
  }).join('');
  const st = h.storage || {};
  $('#healthBox').innerHTML = `
    <div><span class="badge ${h.ok?'ok':'warn'}">${h.ok?'健康':'有 '+h.issues.length+' 项提示'}</span></div>
    <div class="sub" style="margin-top:6px">evidence.sqlite ${esc(st.db_mb)} MB（${esc(st.observations)} 行 / ${esc(st.identities)} 唯一，${esc(st.duplication_ratio)}x） · raw ${esc(st.raw_mb)} MB</div>
    <ul style="margin:8px 0 0;padding-left:18px">${(h.issues||[]).map(i => `<li><strong>[${esc(i.code)}]</strong> ${esc(i.detail)}</li>`).join('') || '<li class="muted">无异常</li>'}</ul>
  `;
}

function switchTab(tab){
  state.tab = tab;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab===tab));
  ['overview','events','confirm','invest'].forEach(t => $('#tab-' + t).classList.toggle('hide', t !== tab));
  if (tab === 'events') loadEvents();
  if (tab === 'invest') loadInvestAndHealth();
}

async function refresh(){
  await loadOverview();
  if (state.tab === 'events') await loadEvents();
  if (state.tab === 'invest') await loadInvestAndHealth();
}

document.querySelectorAll('.tab').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$('#periodSel').onchange = e => { state.period = e.target.value; state.offset = 0; refresh(); };
$('#refreshBtn').onclick = () => refresh();
$('#fGo').onclick = () => { state.offset = 0; loadEvents(); };
$('#fQ').onkeydown = e => { if (e.key === 'Enter'){ state.offset = 0; loadEvents(); } };
$('#prevBtn').onclick = () => { state.offset = Math.max(0, state.offset - state.limit); loadEvents(); };
$('#nextBtn').onclick = () => { state.offset += state.limit; loadEvents(); };
refresh().catch(err => { $('#staleBanner').classList.remove('hide'); $('#staleBanner').textContent='加载失败：'+err.message; });
</script>
</body>
</html>
"""


def _serve_static(handler, raw_path: str) -> bool:
    if not DIST_DIR.is_dir():
        return False
    root = DIST_DIR.resolve()
    rel = urllib.parse.unquote(raw_path).lstrip('/')
    if not rel or rel == 'index.html':
        target = (root / 'index.html').resolve()
        cache = 'no-store'
    else:
        if '\x00' in rel:
            return False
        target = (root / rel).resolve()
        cache = 'public, max-age=31536000, immutable' if rel.startswith('assets/') else 'no-store'
    if not target.is_relative_to(root) or not target.is_file():
        return False
    ctype = MIME_TYPES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
    handler._send(200, target.read_bytes(), ctype, cache=cache)
    return True


def make_handler():
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: bytes, content_type: str, cache: str = 'no-store'):
            self.send_response(code)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', cache)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, code: int = 200):
            self._send(code, json.dumps(obj, ensure_ascii=False).encode('utf-8'), 'application/json; charset=utf-8')

        def _method_not_allowed(self):
            self._json({'error': 'method_not_allowed'}, 405)

        do_POST = do_PUT = do_DELETE = do_PATCH = _method_not_allowed

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            one = lambda k, d='': (qs.get(k) or [d])[0]
            try:
                if parsed.path in ('/', '/index.html'):
                    if not _serve_static(self, parsed.path):
                        self._send(200, _HTML.encode('utf-8'), 'text/html; charset=utf-8')
                elif parsed.path == '/favicon.ico':
                    if not _serve_static(self, parsed.path):
                        self.send_response(204)
                        self.send_header('Cache-Control', 'public, max-age=86400')
                        self.end_headers()
                elif parsed.path == '/api/overview':
                    self._json(overview_data(one('period', '6m')))
                elif parsed.path == '/api/events':
                    self._json(events_data(
                        period=one('period', 'all'), book=one('book'), kind=one('kind'),
                        category=one('category'), q=one('q'), exclude_kind=one('exclude_kind'),
                        limit=int(one('limit', '80') or 80), offset=int(one('offset', '0') or 0),
                    ))
                elif parsed.path == '/api/invest':
                    self._json(invest.summary())
                elif parsed.path == '/api/health':
                    fresh = one('fresh', '').lower() in ('1', 'true', 'yes')
                    self._json(_cached_health(fresh=fresh))
                elif parsed.path.startswith('/api/'):
                    self._json({'error': 'not_found'}, 404)
                elif _serve_static(self, parsed.path):
                    return
                else:
                    self._json({'error': 'not_found'}, 404)
            except Exception as exc:
                self._json({'error': type(exc).__name__, 'detail': str(exc)[:200]}, 500)

        def log_message(self, fmt, *args):
            return

    return Handler


def create_server(port: int = 8765) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(('127.0.0.1', int(port)), make_handler())


def serve(port: int = 8765, open_browser: bool = True) -> None:
    srv = create_server(port)
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    print(f'pfin ui listening on {url} (read-only, Ctrl-C to stop)', flush=True)
    if open_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
