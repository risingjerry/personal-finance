'use strict';
// Receipt evidence, not wallet fulfillment or an automatic identity/payment verdict.
const { CliError, codes } = require('../errors');
const { toCents, formatCents } = require('../money');
const { acquireLock } = require('../lock');
const { shanghaiToday, addDays } = require('../util');
const { syncBills, queryOnline } = require('../merchant/engine');
const { loadKind, readCoverage } = require('../merchant/store');

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new CliError(codes.BAD_INPUT, 'expected a valid Beijing date: YYYY-MM-DD');
  }
  return value;
}

/**
 * Incoming rows of the live account ledger (alipay.data.bill.accountlog.query): money that is
 * already in the balance, so friend transfers show up here minutes after payment while the
 * sell/transfer APIs never list them and the funds bill is T+1. `refund_amount` sums outgoing rows
 * of the same Alipay order (refunds; only rows whose type is 服务费 are fees). It is null - unknown,
 * never 0 - when the income row has no Alipay order or a related outgoing amount cannot be read.
 */
function ledgerIncome(records, amount, payerMatches) {
  const parse = (value) => {
    const text = String(value ?? '').trim();
    const negative = text.startsWith('-');
    try {
      const cents = toCents(negative ? text.slice(1).trim() : text);
      return cents < 0n ? null : { cents, negative };
    } catch { return null; }
  };
  const reversed = new Map();
  const unknown = new Set();
  for (const r of records) {
    const key = String(r.alipay_order_no ?? '').trim();
    if (r.direction === '收入' || !key || String(r.type || '').trim() === '服务费') continue;
    const value = parse(r.trans_amount);
    if (value === null) { unknown.add(key); continue; }
    reversed.set(key, (reversed.get(key) || 0n) + value.cents);
  }
  const rows = [];
  for (const r of records) {
    const value = parse(r.trans_amount);
    if (r.direction !== '收入' || value === null || value.negative || value.cents <= 0n) continue;
    if (amount !== null && value.cents !== amount) continue;
    if (!payerMatches(r.other_account)) continue;
    const order = String(r.alipay_order_no ?? '').trim() || null;
    rows.push({
      paid_at: r.trans_dt, amount: formatCents(value.cents), payer: r.other_account || null, trade_no: order,
      order: r.merchant_order_no || null, log_id: r.account_log_id || null, type: r.type || null, memo: r.trans_memo || null,
      direction: r.direction,
      refund_amount: order === null || unknown.has(order) ? null : formatCents(reversed.get(order) || 0n),
    });
  }
  return rows.sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
}

async function run(ctx) {
  const day = shanghaiToday();
  const from = date(ctx.flags.from ?? addDays(day, -29));
  const to = date(ctx.flags.to ?? addDays(day, 1));
  if (from >= to || to > addDays(day, 1)) throw new CliError(codes.BAD_INPUT, 'require --from < --to <= tomorrow (end exclusive)');
  let amount = null;
  if (ctx.flags.amount !== undefined) {
    try { amount = toCents(ctx.flags.amount); } catch { throw new CliError(codes.BAD_INPUT, '--amount must be a positive decimal with at most 2 places'); }
    if (amount <= 0n) throw new CliError(codes.BAD_INPUT, '--amount must be positive');
  }
  const q = ctx.flags.q === undefined ? '' : String(ctx.flags.q).trim().toLowerCase();
  const archiveTo = to < day ? to : day;
  const lock = acquireLock(ctx.home, { cmd: 'merchant receipts' });
  try {
    // syncBills skips already covered periods. Do not use the date of the last
    // transaction as a coverage watermark: a fully checked day may have no rows.
    const before = loadKind(ctx.home, 'funds');
    // Do not let a merge silently drop corrupt evidence and then claim coverage.
    if (!before.badLines && from < archiveTo) await syncBills({ home: ctx.home, from, to: archiveTo, kinds: ['signcustomer'], concurrency: 1, today: day, log: ctx.log });
    const coverage = readCoverage(ctx.home);
    const missing = [];
    for (let d = from; d < archiveTo; d = addDays(d, 1)) {
      const covered = [coverage[`signcustomer|${d}`], coverage[`signcustomer|${d.slice(0, 7)}`]]
        .some((c) => c && c.status === 'downloaded');
      if (!covered) missing.push(d);
    }
    const store = loadKind(ctx.home, 'funds');
    const payerMatches = (payer) => !q || String(payer || '').toLowerCase().includes(q);
    const matches = store.records
      .filter((r) => r.occurred_at.slice(0, 10) >= from && r.occurred_at.slice(0, 10) < archiveTo)
      .filter((r) => toCents(r.income) > 0n && (amount === null || toCents(r.income) === amount) && payerMatches(r.counterparty))
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .map((r) => ({ source: 'merchant_funds', id: r.id, paid_at: r.occurred_at, amount: r.income, payer: r.counterparty, type: r.type, remark: r.raw?.备注 || '', business_id: r.business_id }));
    let live = null;
    const warnings = [];
    if (missing.length || store.badLines) warnings.push('Archive coverage is incomplete; no match is not proof of nonpayment.');
    if (to > day) {
      live = { from: day, ledger_from: from < day ? (addDays(day, -1) > from ? addDays(day, -1) : from) : day, to_exclusive: to, complete: false, sells: null, transfers: null, ledger: null, errors: {} };
      // Preserve successful evidence even when another endpoint is unavailable.
      // Balance/deposit/withdraw queries cannot identify a customer's payment.
      for (const kind of ['sell', 'transfer', 'accountlog']) {
        try {
          // The ledger also reads yesterday when asked: a transfer at 23:55 asked about at 00:02 is
          // not in yesterday's funds bill yet (T+1). Rows seen twice share ids with the funds bill.
          const since = kind === 'accountlog' && from < day ? (addDays(day, -1) > from ? addDays(day, -1) : from) : day;
          const { records } = await queryOnline({ kind, from: since, to });
          if (kind === 'sell') {
            live.latest_sell_at = records.reduce((latest, r) => r.gmt_pay > latest ? r.gmt_pay : latest, '');
            live.sells = records
              .filter((r) => r.trade_status === '成功' && toCents(r.total_amount) > 0n && (amount === null || toCents(r.total_amount) === amount) && payerMatches(r.other_account))
              .map((r) => ({ paid_at: r.gmt_pay, amount: r.total_amount, payer: r.other_account, order: r.merchant_order_no, title: r.goods_title, status: r.trade_status, refund_amount: r.refund_amount }));
          } else if (kind === 'accountlog') {
            live.ledger = ledgerIncome(records, amount, payerMatches);
          } else {
            live.transfers = records; // Raw evidence; direction/identity need verification.
          }
        } catch (err) {
          live.errors[kind] = err.message;
        }
      }
      warnings.push(live.ledger
        ? 'Live ledger (accountlog) lists money that reached the balance, friend transfers included; an empty result is still not proof of nonpayment.'
        : 'Live sell/transfer APIs are not proven to cover all incoming friend transfers. Empty results do not prove nonpayment; today\'s funds bill is T+1.');
    }
    return { cmd: 'merchant.receipts', data: {
      from, to_exclusive: to, timezone: 'Asia/Shanghai', q, amount: amount === null ? null : formatCents(amount),
      identity_verified: false, total: matches.length, returned: Math.min(matches.length, 50), matches: matches.slice(0, 50),
      archive: { from, to_exclusive: archiveTo, complete: !missing.length && !store.badLines, missing_days: missing, bad_lines: store.badLines },
      live, warnings,
    } };
  } finally {
    lock.release();
  }
}

module.exports = { run };
