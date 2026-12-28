import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  BankIcon,
  BriefcaseIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  ChartBarIcon,
  CheckCircleIcon,
  CheckIcon,
  CoinsIcon,
  CopyIcon,
  CreditCardIcon,
  FunnelSimpleIcon,
  HeartbeatIcon,
  HouseIcon,
  InfoIcon,
  ListBulletsIcon,
  MagnifyingGlassIcon,
  MoonIcon,
  ReceiptIcon,
  ScalesIcon,
  StorefrontIcon,
  SunIcon,
  UserIcon,
  WalletIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const NAV_ITEMS = [
  { key: "overview", label: "财务总览", icon: HouseIcon },
  { key: "balances", label: "资产余额", icon: ScalesIcon },
  { key: "personal", label: "个人消费", icon: UserIcon },
  { key: "business", label: "商业账本", icon: BriefcaseIcon },
  { key: "debts", label: "还债账本", icon: WalletIcon },
  { key: "ledger", label: "流水明细", icon: ListBulletsIcon },
  { key: "invest", label: "投资与健康", icon: HeartbeatIcon },
];

const KIND_LABELS = {
  purchase: "消费/采购",
  income: "收入",
  p2p: "转账/红包",
  internal: "内部划转",
  refund: "退款",
  fee: "手续费",
};

const COIN_FIELD_LABELS = {
  c2c: "C2C 往来",
  deposit: "充币/转入",
  withdraw: "提币/转出",
  spot: "现货净额",
  futures: "合约盈亏",
  funding: "资金费率",
  fee: "手续费",
  earn: "理财收益",
  internal: "内部划转",
  other: "其他调整",
};

const CATEGORIES = [
  "医疗健康",
  "餐饮美食",
  "出行交通",
  "数码与AI",
  "网购日用",
  "居住与账单",
  "人情与转账",
  "生意往来",
  "其他",
];

const MONTHLY_SYNC_CMD =
  'pfin login alipay && python3 -m connectors.alipay fetch --sync --out "$HOME/Library/Application Support/personal-finance/raw/alipay" && pfin sync --now';

const money = (value) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "¥0.00";
  return `¥${num.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const moneyOrDash = (value, className = "") => {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) {
    return <span className="zero-dash">—</span>;
  }
  return <span className={className}>{money(num)}</span>;
};

const signedMoney = (value) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "¥0.00";
  if (Math.abs(num) < 0.005) return "¥0.00";
  const sign = num > 0 ? "+" : "-";
  return `${sign}¥${Math.abs(num).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const signedMoneyOrDash = (value, semantic = false) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) {
    return <span className="zero-dash">—</span>;
  }
  const cls = semantic ? (num > 0 ? "pos-text" : "neg-text") : "";
  return <span className={cls}>{signedMoney(num)}</span>;
};

const moneyShort = (value) => {
  const num = Number(value || 0);
  if (Math.abs(num) >= 10000) return `${(num / 10000).toFixed(1)}w`;
  return Math.round(num).toLocaleString("zh-CN");
};

const usdFmt = (value, signed = false) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "0.00";
  const prefix = signed && num > 0 ? "+" : "";
  return `${prefix}${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const momDelta = (curr, prev, goodWhenUp = true) => {
  const c = Number(curr || 0);
  const p = Number(prev || 0);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return null;
  if (p > 0) {
    const pct = ((c - p) / p) * 100;
    const up = pct >= 0;
    const tone = Math.abs(pct) < 0.05 ? "neutral" : up === goodWhenUp ? "up" : "down";
    return { up, tone, label: `${up ? "+" : ""}${pct.toFixed(1)}%` };
  }
  const diff = c - p;
  if (Math.abs(diff) < 0.01) return null;
  const up = diff >= 0;
  const tone = up === goodWhenUp ? "up" : "down";
  const short = Math.abs(diff) >= 10000 ? `${(Math.abs(diff) / 10000).toFixed(1)}w` : Math.round(Math.abs(diff)).toLocaleString("zh-CN");
  return { up, tone, label: `较上月 ${up ? "+" : "-"}¥${short}` };
};

const ROLE_LABELS = {
  sourcing_pool: "备货池",
  pass_through: "过手代办",
};

const periodLabel = (period) => {
  if (period === "latest") return "本月";
  if (period === "6m") return "近 6 个月";
  if (period === "12m") return "近 12 个月";
  if (period === "all") return "全部历史";
  return period;
};

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function ProjectLabel({ project, label = "", role = "operating" }) {
  const raw = String(project || "");
  const display = label || raw;
  const showCode = display !== raw && raw;
  const roleText = ROLE_LABELS[role];
  const dotClass =
    role === "sourcing_pool"
      ? "proj-dot proj-dot--pool"
      : role === "pass_through"
        ? "proj-dot proj-dot--pass"
        : "proj-dot";
  return (
    <span className="proj-label">
      <i className={dotClass} />
      <span className="proj-stack">
        <span className="proj-top">
          <span className="proj-name">{display}</span>
          {roleText ? <span className={`role-tag role-tag--${role}`}>{roleText}</span> : null}
        </span>
        {showCode ? <span className="proj-code">{raw}</span> : null}
      </span>
    </span>
  );
}

function MetricCard({ label, value, sub, help, delta = null, valueTone = "" }) {
  const valClass =
    valueTone === "pos"
      ? "metric-card__value metric-card__value--pos"
      : valueTone === "neg"
        ? "metric-card__value metric-card__value--neg"
        : "metric-card__value";
  return (
    <Card className="metric-card">
      <CardHeader className="metric-card__header">
        <span className="metric-label-wrap">
          <CardTitle className="metric-card__label">{label}</CardTitle>
          {help ? (
            <Tooltip>
              <TooltipTrigger aria-label={`查看${label}口径`} className="metric-card__info">
                <InfoIcon weight="bold" />
              </TooltipTrigger>
              <TooltipContent>{help}</TooltipContent>
            </Tooltip>
          ) : null}
        </span>
        {delta ? (
          <span className={`delta-pill delta-pill--${delta.tone}`}>
            {delta.up ? <ArrowUpRightIcon weight="bold" /> : <ArrowDownRightIcon weight="bold" />}
            {delta.label}
          </span>
        ) : null}
      </CardHeader>
      <CardContent>
        <p className={valClass}>{value}</p>
        {sub ? <div className="metric-card__sub">{sub}</div> : null}
      </CardContent>
    </Card>
  );
}

function PnlWaterfallStrip({ pnl, externalPnl = null, reconciliation = null, businessOnly = false }) {
  if (!pnl) return null;
  const sourcing = Number(pnl.sourcing_cost || 0);
  const ptIn = Number(pnl.pass_through_in || 0);
  const ptNet = Number(pnl.pass_through_net || 0);
  const opProfit = Number(pnl.operating_profit || 0);
  const bizNet = Number(pnl.business_net_cash || 0);
  const persInc = Number(pnl.personal_income || 0);
  const finalSav = Number(pnl.final_net_savings || 0);
  const debtRepaid = Number(pnl.debt_repaid || 0);
  const cashAfterDebt = Number(pnl.cash_after_debt ?? finalSav);
  const reimb = Number(pnl.reimburse_pending || 0);
  const financed = Number(pnl.financed_purchase || 0);
  const hasExt = Boolean(!businessOnly && externalPnl && Number.isFinite(Number(externalPnl.net_profit)));
  const extNet = hasExt ? Number(reconciliation?.blended_net_profit ?? externalPnl.net_profit) : 0;
  const uncoveredRmb = hasExt ? Number(reconciliation?.uncovered_rmb_profit || 0) : 0;
  const extCashAfterDebt = hasExt
    ? Number(reconciliation?.true_cash_after_spend_and_debt ?? (extNet + ptNet + persInc - Number(pnl.personal_net_spend || 0) - debtRepaid))
    : 0;
  const diffRmbMinusExt = hasExt ? opProfit - extNet : 0;

  return (
    <Card className="surface-card pnl-strip-card">
      <CardContent className="pnl-strip">
        <div className="pnl-flow">
          {hasExt ? (
            <>
              <div className="pnl-step pnl-step--highlight">
                <span className="pnl-step__label">
                  主业真实净赚{externalPnl.margin_pct !== null && externalPnl.margin_pct !== undefined ? ` (${externalPnl.margin_pct}%)` : ""}
                </span>
                <strong className={`pnl-step__val ${extNet >= 0 ? "pos-text" : "neg-text"}`}>
                  {signedMoney(extNet)}
                </strong>
              </div>
              {ptIn > 0.005 ? (
                <>
                  <span className="pnl-op" aria-hidden="true">{ptNet >= 0 ? "+" : "−"}</span>
                  <div className="pnl-step">
                    <span className="pnl-step__label">过手净差（代办走账）</span>
                    <strong className="pnl-step__val">{money(Math.abs(ptNet))}</strong>
                  </div>
                </>
              ) : null}
              <span className="pnl-op" aria-hidden="true">−</span>
              <div className="pnl-step">
                <span className="pnl-step__label">日常消费</span>
                <strong className="pnl-step__val">{money(pnl.personal_net_spend)}</strong>
              </div>
              {debtRepaid > 0.005 ? (
                <>
                  <span className="pnl-op" aria-hidden="true">−</span>
                  <div className="pnl-step">
                    <span className="pnl-step__label">本期还债</span>
                    <strong className="pnl-step__val">{money(debtRepaid)}</strong>
                  </div>
                </>
              ) : null}
              <span className="pnl-op" aria-hidden="true">=</span>
              <div className="pnl-step pnl-step--highlight">
                <span className="pnl-step__label">真实自由现金净额</span>
                <strong className={`pnl-step__val ${extCashAfterDebt >= 0 ? "pos-text" : "neg-text"}`}>
                  {signedMoney(extCashAfterDebt)}
                </strong>
              </div>
            </>
          ) : (
            <>
              <div className="pnl-step">
                <span className="pnl-step__label">主业实收</span>
                <strong className="pnl-step__val">{money(pnl.core_revenue)}</strong>
              </div>
              <span className="pnl-op" aria-hidden="true">−</span>
              <div className="pnl-step">
                <span className="pnl-step__label">直付成本</span>
                <strong className="pnl-step__val">{money(pnl.direct_cost)}</strong>
              </div>
              {sourcing > 0.005 ? (
                <>
                  <span className="pnl-op" aria-hidden="true">−</span>
                  <div className="pnl-step">
                    <span className="pnl-step__label">备货/买U</span>
                    <strong className="pnl-step__val">{money(sourcing)}</strong>
                  </div>
                </>
              ) : null}
              <span className="pnl-op" aria-hidden="true">=</span>
              <div className="pnl-step pnl-step--highlight">
                <span className="pnl-step__label">
                  主业净赚{pnl.margin_pct !== null && pnl.margin_pct !== undefined ? ` (${pnl.margin_pct}%)` : ""}
                </span>
                <strong className={`pnl-step__val ${opProfit >= 0 ? "pos-text" : "neg-text"}`}>
                  {signedMoney(opProfit)}
                </strong>
              </div>
              {ptIn > 0.005 ? (
                <>
                  <span className="pnl-op" aria-hidden="true">{ptNet >= 0 ? "+" : "−"}</span>
                  <div className="pnl-step">
                    <span className="pnl-step__label">过手净差（代办走账）</span>
                    <strong className="pnl-step__val">{money(Math.abs(ptNet))}</strong>
                  </div>
                </>
              ) : null}
              {businessOnly ? (
                ptIn > 0.005 ? (
                  <>
                    <span className="pnl-op" aria-hidden="true">=</span>
                    <div className="pnl-step pnl-step--highlight">
                      <span className="pnl-step__label">商业现金净额</span>
                      <strong className={`pnl-step__val ${bizNet >= 0 ? "pos-text" : "neg-text"}`}>
                        {signedMoney(bizNet)}
                      </strong>
                    </div>
                  </>
                ) : null
              ) : (
                <>
                  {persInc > 0.005 ? (
                    <>
                      <span className="pnl-op" aria-hidden="true">+</span>
                      <div className="pnl-step">
                        <span className="pnl-step__label">个人收入</span>
                        <strong className="pnl-step__val">{money(persInc)}</strong>
                      </div>
                    </>
                  ) : null}
                  <span className="pnl-op" aria-hidden="true">−</span>
                  <div className="pnl-step">
                    <span className="pnl-step__label">日常消费</span>
                    <strong className="pnl-step__val">{money(pnl.personal_net_spend)}</strong>
                  </div>
                  {debtRepaid > 0.005 ? (
                    <>
                      <span className="pnl-op" aria-hidden="true">−</span>
                      <div className="pnl-step">
                        <span className="pnl-step__label">本期还债</span>
                        <strong className="pnl-step__val">{money(debtRepaid)}</strong>
                      </div>
                    </>
                  ) : null}
                  <span className="pnl-op" aria-hidden="true">=</span>
                  <div className="pnl-step pnl-step--highlight">
                    <span className="pnl-step__label">账面现金净额</span>
                    <strong className={`pnl-step__val ${cashAfterDebt >= 0 ? "pos-text" : "neg-text"}`}>
                      {signedMoney(cashAfterDebt)}
                    </strong>
                  </div>
                </>
              )}
            </>
          )}
        </div>
        {hasExt || sourcing > 0.005 || reimb > 0.005 || financed > 0.005 ? (
          <div className="pnl-note">
            {hasExt ? (
              <span>
                口径对账：人民币账面净赚 {signedMoney(opProfit)}，{Math.abs(uncoveredRmb) > 0.005
                  ? `拼合主业净赚 ${signedMoney(extNet)}（后台 ${externalPnl.days_covered} 天 ${externalPnl.date_range || ""} ${signedMoney(externalPnl.net_profit)} + 上线前账面 ${signedMoney(uncoveredRmb)}）`
                  : `业务后台含 USDT 真实利润 ${signedMoney(extNet)}（覆盖 ${externalPnl.days_covered} 天：${externalPnl.date_range || ""}）`}
                （差额 {signedMoney(diffRmbMinusExt)}，主要源于直收 USDT 付上游成本未走人民币账本）；客户未消费钱包余额 {money(externalPnl.customer_wallet_liability)}。
              </span>
            ) : sourcing > 0.005 ? (
              <span>注：备货/买 U 按全额现金流出计入成本，交易所或上游账户里剩余未花完的余额属于额外库存资产。</span>
            ) : null}
            {!businessOnly && financed > 0.005 ? <span>分期大额购置 {money(financed)} 已拆出当月日常消费，仅按月还款计入还债现金流出。</span> : null}
            {!businessOnly && reimb > 0.005 ? <span>待报销垫付 {money(reimb)} 未计入个人净消费。</span> : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AppSidebar({ activeNav, onNavigate, storage, healthOk, issueCount }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const select = (key) => {
    onNavigate(key);
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon" className="pfin-sidebar">
      <SidebarHeader className="pfin-sidebar__header">
        <div className="brand-mark" aria-hidden="true">
          <ChartBarIcon weight="fill" />
        </div>
        <div className="brand-copy">
          <div className="brand-line">
            <strong>pfin</strong>
            <Badge variant="secondary" className="brand-pill">只读</Badge>
          </div>
          <span>127.0.0.1 · 本地账本</span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="pfin-nav">
              {NAV_ITEMS.map((item) => (
                <SidebarMenuItem key={item.key}>
                  <SidebarMenuButton
                    isActive={activeNav === item.key}
                    onClick={() => select(item.key)}
                    tooltip={item.label}
                    className="pfin-nav__btn"
                  >
                    <item.icon weight={activeNav === item.key ? "fill" : "regular"} />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="pfin-sidebar__footer">
        {storage ? (
          <button
            type="button"
            className="sidebar-storage"
            onClick={() => select("invest")}
            title="点击查看健康检查与存储详情"
          >
            <span className="sidebar-storage__top">
              <i className={`health-dot ${healthOk === false ? "health-dot--warn" : ""}`} />
              <span>{healthOk === false ? `${issueCount} 项待处理` : "账本健康"}</span>
            </span>
            <span>{storage.db_mb} MB · {storage.duplication_ratio}× 冗余</span>
          </button>
        ) : null}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function TrendChart({ overview, mode, onModeChange }) {
  const isSingleMonth = /^\d{4}-\d{2}$/.test(overview?.selected || "");
  const isSixMonth = overview?.selected === "6m";
  const isBiz = mode === "business";
  const useDaily = !isBiz && isSingleMonth;
  const rawSeries = useDaily ? overview?.daily || [] : overview?.monthly || [];

  const data = useMemo(
    () =>
      rawSeries.map((pt) =>
        isBiz
          ? {
              label: pt.month.slice(2),
              revenue: Number(pt.core_revenue ?? pt.business_income ?? 0),
              cost: Number(pt.total_cost ?? pt.business_expense ?? 0),
              profit: Number(pt.operating_profit ?? 0),
            }
          : {
              label: useDaily ? pt.day : pt.month.slice(2),
              income: Number(pt.personal_income ?? 0),
              expense: Number(useDaily ? pt.personal_expense ?? 0 : pt.personal_net_spend ?? pt.personal_expense ?? 0),
            },
      ),
    [rawSeries, isBiz, useDaily],
  );

  const chartConfig = isBiz
    ? {
        revenue: { label: "主业实收", color: "var(--brand-bar)" },
        cost: { label: "真实总成本", color: "var(--cost-bar)" },
        profit: { label: "主业净赚", color: "var(--positive)" },
      }
    : {
        income: { label: "个人收入", color: "var(--brand-bar)" },
        expense: { label: useDaily ? "个人消费" : "个人净消费", color: "var(--brand)" },
      };

  const chartTitle = isBiz
    ? `月度生意盈亏趋势（近 ${rawSeries.length} 个月）`
    : useDaily
      ? `${overview.selected} 每日个人消费`
      : isSixMonth
        ? "近 6 个月个人收支"
        : "近 12 个月个人收支";

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>{chartTitle}</CardTitle>
          <CardDescription>
            {isBiz ? "已剔除过手代办与自转；真实总成本含备货/买 U 流出" : "不含已退款事件与待报销垫付"}
          </CardDescription>
        </div>
        <CardAction>
          <div className="seg-group" role="tablist" aria-label="趋势维度">
            <button type="button" className={`seg-btn ${isBiz ? "active" : ""}`} onClick={() => onModeChange("business")}>
              生意盈亏
            </button>
            <button type="button" className={`seg-btn ${!isBiz ? "active" : ""}`} onClick={() => onModeChange("personal")}>
              个人消费
            </button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="empty-state">当前周期暂无趋势数据</div>
        ) : (
          <>
            <ChartContainer config={chartConfig} className="pfin-chart">
              <ComposedChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--hairline)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={10} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} tickMargin={8} width={52} fontSize={11} tickFormatter={moneyShort} />
                <ChartTooltip
                  cursor={{ fill: "rgba(91, 91, 214, 0.05)" }}
                  content={
                    <ChartTooltipContent
                      formatter={(val, name) => (
                        <div className="tooltip-row">
                          <span>{chartConfig[name]?.label ?? name}</span>
                          <strong>{name === "profit" ? signedMoney(val) : money(val)}</strong>
                        </div>
                      )}
                    />
                  }
                />
                {isBiz ? (
                  <>
                    <Bar dataKey="revenue" fill="var(--brand-bar)" radius={[4, 4, 0, 0]} maxBarSize={24} animationDuration={320} />
                    <Bar dataKey="cost" fill="var(--cost-bar)" radius={[4, 4, 0, 0]} maxBarSize={24} animationDuration={320} />
                    <Line
                      dataKey="profit"
                      type="monotone"
                      stroke="var(--positive)"
                      strokeWidth={2.2}
                      dot={{ r: 3.5, fill: "var(--positive)", strokeWidth: 0 }}
                      activeDot={{ r: 5.5, fill: "var(--positive)", stroke: "var(--card)", strokeWidth: 2 }}
                      animationDuration={320}
                    />
                  </>
                ) : (
                  <>
                    <Bar dataKey="income" fill="var(--brand-bar)" radius={[4, 4, 0, 0]} maxBarSize={32} animationDuration={320} />
                    <Line
                      dataKey="expense"
                      type="monotone"
                      stroke="var(--brand)"
                      strokeWidth={2}
                      dot={{ r: 3, fill: "var(--brand)", strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: "var(--brand)", stroke: "var(--card)", strokeWidth: 2 }}
                      animationDuration={320}
                    />
                  </>
                )}
              </ComposedChart>
            </ChartContainer>
            <div className="chart-legend">
              {isBiz ? (
                <>
                  <span><i className="legend-swatch legend-swatch--bar" />主业实收</span>
                  <span><i className="legend-swatch legend-swatch--cost" />真实总成本</span>
                  <span><i className="legend-swatch legend-swatch--profit" />主业净赚</span>
                </>
              ) : (
                <>
                  <span><i className="legend-swatch legend-swatch--bar" />{chartConfig.income.label}</span>
                  <span><i className="legend-swatch legend-swatch--line" />{chartConfig.expense.label}</span>
                </>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ActionPanel({ actions, onAction }) {
  return (
    <Card className="surface-card">
      <CardHeader className="section-header" style={{ paddingBottom: 10 }}>
        <div>
          <CardTitle>待处理事项</CardTitle>
          <CardDescription>影响完整度或待归属的高优项</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="action-card__content">
        {!actions || actions.length === 0 ? (
          <div className="action-row" style={{ cursor: "default" }}>
            <span className="action-icon action-icon--ok"><CheckCircleIcon weight="fill" /></span>
            <span className="action-copy">
              <strong>当前状态健康</strong>
              <small>没有待确认归属、断更或日报差异</small>
            </span>
          </div>
        ) : (
          actions.map((item) => (
            <button type="button" className="action-row" key={item.key} onClick={() => onAction(item)}>
              <span className={`action-icon action-icon--${item.tone || "warning"}`}>
                {item.tone === "danger" ? <WarningCircleIcon weight="bold" /> : <ReceiptIcon weight="bold" />}
              </span>
              <span className="action-copy">
                <strong>{item.title}</strong>
                <small>{item.description}</small>
              </span>
              <span className="action-count">{item.count}</span>
              <CaretRightIcon className="action-caret" />
            </button>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function CategoryBars({ categories, onPickCategory }) {
  const maxV = Math.max(1, ...(categories || []).map((c) => Number(c.amount || 0)));
  const totalV = (categories || []).reduce((acc, c) => acc + Number(c.amount || 0), 0);
  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>个人消费类目占比</CardTitle>
          <CardDescription>点击类目直接筛选对应流水</CardDescription>
        </div>
        {totalV > 0 ? (
          <CardAction>
            <span className="muted-text" style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
              {money(totalV)}
            </span>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {!categories || categories.length === 0 ? (
          <div className="empty-state">当前周期暂无个人消费记录</div>
        ) : (
          <div className="cat-list">
            {categories.map((item) => {
              const amt = Number(item.amount || 0);
              const share = totalV > 0 ? (amt / totalV) * 100 : 0;
              return (
                <button type="button" className="cat-row" key={item.category} onClick={() => onPickCategory(item.category)}>
                  <span className="cat-name">{item.category}</span>
                  <span className="cat-track">
                    <span className="cat-fill" style={{ width: `${Math.max(2, (amt / maxV) * 100).toFixed(1)}%` }} />
                  </span>
                  <span className="cat-share">{share.toFixed(0)}%</span>
                  <span className="cat-val">{money(amt)}</span>
                </button>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TopMerchantsTable({ merchants, limit = 10, onPickMerchant }) {
  const rows = (merchants || []).slice(0, limit);
  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>个人大额商户 Top {limit}</CardTitle>
          <CardDescription>点击商户查看其全部相关流水</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="table-card__content">
        {rows.length === 0 ? (
          <div className="empty-state">当前周期暂无商户数据</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>商户 / 对手方</TableHead>
                <TableHead className="numeric">笔数</TableHead>
                <TableHead className="numeric">合计金额</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((m) => (
                <TableRow key={m.counterparty} className="row-click" onClick={() => onPickMerchant(m.counterparty)}>
                  <TableCell><span style={{ fontWeight: 550 }}>{m.counterparty}</span></TableCell>
                  <TableCell className="numeric muted-text">{m.count}</TableCell>
                  <TableCell className="numeric">{money(m.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function BusinessProjectsTable({ projects, selectedProject, onSelectProject, projectLabels = {} }) {
  const [rawView, setRawView] = useState(false);

  const list = projects || [];
  const operating = list.filter((p) => (p.role || "operating") === "operating");
  const sourcing = list.filter((p) => p.role === "sourcing_pool");
  const passThrough = list.filter((p) => p.role === "pass_through");

  const opTotals = operating.reduce(
    (acc, p) => ({
      rev: acc.rev + Number(p.revenue ?? Number(p.income || 0) + Number(p.p2p_in || 0) + Number(p.refund || 0)),
      cost: acc.cost + Number(p.cost ?? Number(p.purchase_out || 0) + Number(p.p2p_out || 0) + Number(p.fee || 0)),
    }),
    { rev: 0, cost: 0 },
  );
  const opNet = opTotals.rev - opTotals.cost;
  const opMargin = opTotals.rev > 0 ? ((opNet / opTotals.rev) * 100).toFixed(1) : null;

  const rawTotals = list.reduce(
    (acc, p) => ({
      income: acc.income + Number(p.income || 0),
      purchase_out: acc.purchase_out + Number(p.purchase_out || 0),
      p2p_in: acc.p2p_in + Number(p.p2p_in || 0),
      p2p_out: acc.p2p_out + Number(p.p2p_out || 0),
      refund: acc.refund + Number(p.refund || 0),
      fee: acc.fee + Number(p.fee || 0),
      internal_out: acc.internal_out + Number(p.internal_out || 0),
    }),
    { income: 0, purchase_out: 0, p2p_in: 0, p2p_out: 0, refund: 0, fee: 0, internal_out: 0 },
  );

  const renderPnlRow = (p) => {
    const rev = Number(p.revenue ?? Number(p.income || 0) + Number(p.p2p_in || 0) + Number(p.refund || 0));
    const cost = Number(p.cost ?? Number(p.purchase_out || 0) + Number(p.p2p_out || 0) + Number(p.fee || 0));
    const net = Number(p.net ?? rev - cost);
    const role = p.role || "operating";
    const lbl = p.label || projectLabels[p.project] || p.project;
    return (
      <TableRow
        key={p.project}
        className="row-click"
        data-state={selectedProject === p.project ? "selected" : undefined}
        onClick={() => onSelectProject(p.project)}
      >
        <TableCell>
          <ProjectLabel project={p.project} label={lbl} role={role} />
        </TableCell>
        <TableCell className="numeric">{moneyOrDash(rev)}</TableCell>
        <TableCell className="numeric">{moneyOrDash(cost)}</TableCell>
        <TableCell className="numeric">{signedMoneyOrDash(net, role === "operating")}</TableCell>
        <TableCell className="numeric muted-text">
          {role === "sourcing_pool"
            ? "进货资金池"
            : role === "pass_through"
              ? "过手不计营收"
              : p.margin_pct !== null && p.margin_pct !== undefined
                ? `${p.margin_pct}%`
                : <span className="zero-dash">—</span>}
        </TableCell>
      </TableRow>
    );
  };

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>各项目赚了多少（盈亏拆分）</CardTitle>
          <CardDescription>默认按「实收 − 真实成本 = 净赚」展示；点击任意行下钻项目流水</CardDescription>
        </div>
        <CardAction className="proj-actions">
          {selectedProject ? (
            <Button variant="ghost" size="sm" onClick={() => onSelectProject("")}>清除筛选</Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            className="pnl-view-toggle"
            onClick={() => setRawView((v) => !v)}
          >
            {rawView ? "回到盈亏视图" : "原始分项"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="table-card__content">
        {list.length === 0 ? (
          <div className="empty-state">当前周期暂无商业项目流水</div>
        ) : rawView ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>项目账本</TableHead>
                <TableHead className="numeric">营业收入</TableHead>
                <TableHead className="numeric">采购/开票</TableHead>
                <TableHead className="numeric">转账收</TableHead>
                <TableHead className="numeric">备货/转出</TableHead>
                <TableHead className="numeric">退款回流</TableHead>
                <TableHead className="numeric">手续费</TableHead>
                <TableHead className="numeric">自转出</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => (
                <TableRow
                  key={p.project}
                  className="row-click"
                  data-state={selectedProject === p.project ? "selected" : undefined}
                  onClick={() => onSelectProject(p.project)}
                >
                  <TableCell><ProjectLabel project={p.project} label={p.label || projectLabels[p.project]} role={p.role} /></TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.income, "pos-text")}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.purchase_out)}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.p2p_in)}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.p2p_out)}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.refund)}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.fee, "muted-text")}</TableCell>
                  <TableCell className="numeric">{moneyOrDash(p.internal_out, "muted-text")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>合计</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.income, "pos-text")}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.purchase_out)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.p2p_in)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.p2p_out)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.refund)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.fee)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(rawTotals.internal_out)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>项目</TableHead>
                <TableHead className="numeric">实收</TableHead>
                <TableHead className="numeric">真实成本</TableHead>
                <TableHead className="numeric">净赚</TableHead>
                <TableHead className="numeric">利润率 / 性质</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {operating.length > 0 ? (
                <>
                  <TableRow className="proj-group-row">
                    <TableCell colSpan={5}>主营业务</TableCell>
                  </TableRow>
                  {operating.map(renderPnlRow)}
                  <TableRow className="proj-subtotal-row">
                    <TableCell>主营小计（不含备货池与过手）</TableCell>
                    <TableCell className="numeric">{money(opTotals.rev)}</TableCell>
                    <TableCell className="numeric">{money(opTotals.cost)}</TableCell>
                    <TableCell className="numeric">{signedMoneyOrDash(opNet, true)}</TableCell>
                    <TableCell className="numeric">{opMargin !== null ? `${opMargin}%` : "—"}</TableCell>
                  </TableRow>
                </>
              ) : null}
              {sourcing.length > 0 ? (
                <>
                  <TableRow className="proj-group-row">
                    <TableCell colSpan={5}>备货资金池（已计入总成本）</TableCell>
                  </TableRow>
                  {sourcing.map(renderPnlRow)}
                </>
              ) : null}
              {passThrough.length > 0 ? (
                <>
                  <TableRow className="proj-group-row">
                    <TableCell colSpan={5}>过手代办项（不计入主业营收）</TableCell>
                  </TableRow>
                  {passThrough.map(renderPnlRow)}
                </>
              ) : null}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function EventsTableCard({ period, initialFilters, lockedBook = "", categories, title = "流水明细", desc = "点击任意行在右侧展开多源证据链", onOpenEvent }) {
  const [book, setBook] = useState(lockedBook || initialFilters?.book || "");
  const [kind, setKind] = useState(initialFilters?.kind || "");
  const [category, setCategory] = useState(initialFilters?.category || "");
  const [hideFee, setHideFee] = useState(false);
  const [q, setQ] = useState(initialFilters?.q || "");
  const [appliedQ, setAppliedQ] = useState(initialFilters?.q || "");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState({ total: 0, limit: 50, offset: 0, items: [] });
  const [loading, setLoading] = useState(false);
  const catOptions = useMemo(() => {
    const base = Array.isArray(categories) && categories.length > 0 ? categories : CATEGORIES;
    return category && !base.includes(category) ? [category, ...base] : base;
  }, [categories, category]);

  const filterKey = JSON.stringify(initialFilters || {});
  useEffect(() => {
    setBook(lockedBook || initialFilters?.book || "");
    setKind(initialFilters?.kind || "");
    setCategory(initialFilters?.category || "");
    setQ(initialFilters?.q || "");
    setAppliedQ(initialFilters?.q || "");
    setOffset(0);
  }, [lockedBook, filterKey]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const qs = new URLSearchParams({
      period,
      book: lockedBook || book,
      kind,
      category,
      q: appliedQ,
      exclude_kind: hideFee && kind !== "fee" ? "fee" : "",
      limit: "50",
      offset: String(offset),
    });
    fetchJson(`/api/events?${qs}`)
      .then((res) => { if (alive) setData(res); })
      .catch(() => { if (alive) setData({ total: 0, limit: 50, offset: 0, items: [] }); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [period, book, lockedBook, kind, category, appliedQ, hideFee, offset]);

  const reset = () => {
    setBook(lockedBook || "");
    setKind("");
    setCategory("");
    setHideFee(false);
    setQ("");
    setAppliedQ("");
    setOffset(0);
  };

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{desc}</CardDescription>
        </div>
        <CardAction>
          <span className="muted-text" style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
            共 {data.total.toLocaleString("zh-CN")} 笔
          </span>
        </CardAction>
      </CardHeader>
      <div className="filter-bar">
        {!lockedBook ? (
          <select className="filter-select" aria-label="筛选账本" value={book} onChange={(e) => { setBook(e.target.value); setOffset(0); }}>
            <option value="">全部账本</option>
            <option value="personal">个人</option>
            <option value="business">生意</option>
            <option value="default">未归类 (default)</option>
          </select>
        ) : null}
        <select className="filter-select" aria-label="筛选类型" value={kind} onChange={(e) => { setKind(e.target.value); setOffset(0); }}>
          <option value="">全部类型</option>
          {Object.entries(KIND_LABELS).map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
        </select>
        <select className="filter-select" aria-label="筛选类目" value={category} onChange={(e) => { setCategory(e.target.value); setOffset(0); }}>
          <option value="">全部类目</option>
          {catOptions.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <Button
          variant="ghost"
          size="sm"
          className={`fee-toggle-btn ${hideFee ? "fee-toggle-btn--active" : ""}`}
          aria-pressed={hideFee}
          onClick={() => { setHideFee((v) => !v); setOffset(0); }}
        >
          <FunnelSimpleIcon weight={hideFee ? "fill" : "regular"} />
          隐藏手续费
        </Button>
        <div className="search-wrap">
          <MagnifyingGlassIcon />
          <Input
            placeholder="搜索对手方 / 摘要 / 账户…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { setAppliedQ(q); setOffset(0); } }}
          />
        </div>
        <Button variant="secondary" size="sm" style={{ height: 32 }} onClick={() => { setAppliedQ(q); setOffset(0); }}>筛选</Button>
        <Button variant="ghost" size="sm" style={{ height: 32 }} onClick={reset}>重置</Button>
      </div>
      <CardContent className="table-card__content">
        {loading ? (
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            {[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-8 w-full" />)}
          </div>
        ) : data.items.length === 0 ? (
          <div className="empty-state">没有匹配的流水记录</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>时间</TableHead>
                <TableHead>账本</TableHead>
                <TableHead>类型 / 类目</TableHead>
                <TableHead>对手方 / 摘要</TableHead>
                <TableHead>账户</TableHead>
                <TableHead className="numeric">金额</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((ev) => {
                const bk = ev.book + (ev.project ? `/${ev.project}` : "");
                const isBiz = (ev.book || "").startsWith("business");
                const amtClass = ev.refunded ? "muted-text" : ev.sign > 0 ? "pos-text" : "";
                const prefix = ev.sign > 0 ? "+" : ev.sign < 0 ? "-" : "";
                return (
                  <TableRow key={ev.id} className="row-click" onClick={() => onOpenEvent(ev)}>
                    <TableCell style={{ whiteSpace: "nowrap" }} className="muted-text">
                      {(ev.occurred || "").slice(0, 16).replace("T", " ")}
                    </TableCell>
                    <TableCell>
                      {isBiz ? (
                        <ProjectLabel project={bk} />
                      ) : (
                        <span className={`book-badge ${ev.book_by === "default" ? "book-badge--warn" : ""}`}>
                          {bk}
                        </span>
                      )}
                    </TableCell>
                    <TableCell style={{ whiteSpace: "nowrap" }}>
                      <div>{KIND_LABELS[ev.kind] || ev.kind}</div>
                      <div className="muted-text" style={{ fontSize: 11 }}>{ev.category}</div>
                    </TableCell>
                    <TableCell style={{ maxWidth: 360 }}>
                      <div>
                        <span style={{ fontWeight: 550 }}>{ev.counterparty || "(未命名)"}</span>
                        {ev.refunded ? <span className="book-badge book-badge--warn" style={{ marginLeft: 6 }}>已退还</span> : null}
                        {ev.links && ev.links.length > 1 ? (
                          <span className="book-badge" style={{ marginLeft: 6 }}>{ev.links.length} 源</span>
                        ) : null}
                      </div>
                      {ev.title ? <div className="muted-text" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.title}</div> : null}
                    </TableCell>
                    <TableCell className="muted-text" style={{ whiteSpace: "nowrap" }}>{ev.account || "-"}</TableCell>
                    <TableCell className={`numeric ${amtClass}`}>{prefix}{money(ev.amount)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <div className="pager">
        <span>{data.total ? `第 ${data.offset + 1}–${Math.min(data.offset + data.limit, data.total)} / ${data.total} 笔` : "0 笔"}</span>
        <div style={{ display: "flex", gap: 6 }}>
          <Button variant="outline" size="sm" disabled={offset <= 0} onClick={() => setOffset(Math.max(0, offset - 50))}>
            <CaretLeftIcon /> 上一页
          </Button>
          <Button variant="outline" size="sm" disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>
            下一页 <CaretRightIcon />
          </Button>
        </div>
      </div>
    </Card>
  );
}

function EvidenceSheet({ event, onClose }) {
  const [copiedId, setCopiedId] = useState(false);
  if (!event) return null;
  const bk = event.book + (event.project ? `/${event.project}` : "");
  const signPrefix = event.sign > 0 ? "+" : event.sign < 0 ? "-" : "";
  const amtCls = event.refunded ? "muted-text" : event.sign > 0 ? "pos-text" : "";

  const copyId = async () => {
    try {
      await navigator.clipboard?.writeText(event.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1400);
    } catch {
      setCopiedId(false);
    }
  };

  return (
    <Sheet open={Boolean(event)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="detail-sheet">
        <SheetHeader>
          <SheetTitle>{event.counterparty || "(未命名对手方)"}</SheetTitle>
          <SheetDescription>{(event.occurred || "").replace("T", " ").slice(0, 19)} · {event.account || "未知账户"}</SheetDescription>
        </SheetHeader>
        <div className={`detail-amount ${amtCls}`}>{signPrefix}{money(event.amount)}</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span className="book-badge">{bk}</span>
          <span className="book-badge">{KIND_LABELS[event.kind] || event.kind}</span>
          <span className="book-badge">{event.category}</span>
          {event.refunded ? <span className="book-badge book-badge--warn">已退还（不计入总额）</span> : null}
        </div>
        <dl className="detail-meta">
          <dt>摘要</dt><dd>{event.title || "-"}</dd>
          <dt>分类依据</dt><dd>{event.book_by || "-"}</dd>
          <dt>利息拆分</dt><dd>{event.interest ? money(event.interest) : "无"}</dd>
          <dt>事件 ID</dt>
          <dd>
            <span className="id-copy-row">
              <span>{event.id}</span>
              <button type="button" className="micro-copy-btn" aria-label="复制事件 ID" onClick={copyId}>
                {copiedId ? <CheckIcon weight="bold" /> : <CopyIcon />}
              </button>
            </span>
          </dd>
        </dl>
        <div>
          <strong style={{ fontSize: 13 }}>多源证据链（{event.links?.length || 0} 条）</strong>
          {(event.links || []).map((l, idx) => (
            <div className="evidence-item" key={`${l.source}-${l.dataset}-${idx}`}>
              <div className="evidence-head">
                <span>{l.source}/{l.dataset}</span>
                <span className="book-badge">{l.role} · {l.how}</span>
              </div>
              {l.detail ? (
                <div className="evidence-kv">
                  {Object.entries(l.detail).map(([k, v]) => (
                    <div key={k}><strong>{k}:</strong> {String(v)}</div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <Button variant="outline" className="w-full" style={{ marginTop: 20 }} onClick={onClose}>关闭</Button>
      </SheetContent>
    </Sheet>
  );
}

function ConfirmRulesCard({ items }) {
  const [copied, setCopied] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const list = items || [];
  const visible = expanded ? list : list.slice(0, 8);

  const copyRule = async (item) => {
    const snippet = JSON.stringify({ when: { text: item.counterparty }, book: "business", note: "" });
    try {
      await navigator.clipboard?.writeText(snippet);
      setCopied(item.counterparty);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>待确认对手方（default 归入个人）</CardTitle>
          <CardDescription>点击“复制规则”生成 rules.json 片段，保存后运行 pfin resolve --write</CardDescription>
        </div>
        <CardAction><span className="book-badge">{list.length} 个对手方</span></CardAction>
      </CardHeader>
      <CardContent className="table-card__content">
        {list.length === 0 ? (
          <div className="empty-state">当前周期没有待确认归属的对手方</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>对手方</TableHead>
                  <TableHead className="numeric">笔数</TableHead>
                  <TableHead className="numeric">合计金额</TableHead>
                  <TableHead>最近日期</TableHead>
                  <TableHead>示例摘要</TableHead>
                  <TableHead className="numeric">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((x) => (
                  <TableRow key={x.counterparty}>
                    <TableCell><span style={{ fontWeight: 550 }}>{x.counterparty}</span></TableCell>
                    <TableCell className="numeric muted-text">{x.count}</TableCell>
                    <TableCell className="numeric">{money(x.amount)}</TableCell>
                    <TableCell className="muted-text" style={{ whiteSpace: "nowrap" }}>{x.last_at}</TableCell>
                    <TableCell className="muted-text" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.sample || "-"}</TableCell>
                    <TableCell className="numeric">
                      <Button variant="outline" size="sm" onClick={() => copyRule(x)}>
                        {copied === x.counterparty ? <><CheckIcon weight="bold" /> 已复制</> : <><CopyIcon /> 复制规则</>}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.length > 8 ? (
              <div className="confirm-footer">
                <Button variant="ghost" size="sm" onClick={() => setExpanded((e) => !e)}>
                  {expanded ? (
                    <><CaretUpIcon /> 收起至前 8 项</>
                  ) : (
                    <><CaretDownIcon /> 展开全部 {list.length} 项</>
                  )}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ExchangeCard({ name, data }) {
  const pnl = Number(data?.result_usd_stable || 0);
  const pnlTone = pnl > 0 ? "pos-text" : pnl < 0 ? "neg-text" : "";

  return (
    <Card className="surface-card">
      <CardHeader className="section-header" style={{ paddingBottom: 8 }}>
        <div>
          <CardTitle style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <WalletIcon weight="bold" style={{ width: 15, height: 15, color: "var(--muted-foreground)" }} />
            {name.toUpperCase()}
          </CardTitle>
          <CardDescription>
            <div>{data.from} — {data.to}</div>
            {data.csv_to ? <div style={{ fontSize: 11, opacity: 0.85, marginTop: 1 }}>CSV 至 {data.csv_to}</div> : null}
          </CardDescription>
        </div>
        <span className="book-badge">{data.coverage_mode || "csv"}</span>
      </CardHeader>
      <CardContent>
        <div className={`exchange-card__pnl ${pnlTone}`}>
          {usdFmt(pnl, true)} USD
        </div>
        <div className="exchange-pnl-sub">
          <span>稳定币已实现结果（合约 + 资金费 + 手续费 + 理财）</span>
        </div>
        {Object.entries(data.stablecoins || {}).map(([coin, map]) => {
          const rows = Object.entries(map).filter(([, v]) => Math.abs(Number(v || 0)) >= 0.01);
          if (rows.length === 0) return null;
          return (
            <div className="coin-section" key={coin}>
              <div className="coin-heading">
                <span>{coin}</span>
                <span style={{ fontWeight: 400 }}>净变动</span>
              </div>
              <div className="coin-list">
                {rows.map(([k2, v2]) => (
                  <div className="coin-row" key={k2} title={`原始精度：${v2}`}>
                    <span className="coin-row__label">{COIN_FIELD_LABELS[k2] || k2}</span>
                    <span className={`coin-row__val ${Number(v2) > 0 ? "pos-text" : Number(v2) < 0 ? "" : "muted-text"}`}>
                      {usdFmt(v2, true)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function ExternalPnlCard({ externalPnl, rmbOperatingProfit = null }) {
  if (!externalPnl) return null;
  const net = Number(externalPnl.net_profit || 0);
  const diff = rmbOperatingProfit !== null ? Number(rmbOperatingProfit) - net : null;
  const syncedText = externalPnl.synced_at ? externalPnl.synced_at.replace("T", " ").slice(0, 16) : "";
  const costBreakdown = [
    ["货品进货", externalPnl.goods_cost],
    ["支付手续费", externalPnl.pay_fee],
    ["固定基建", externalPnl.fixed_cost],
    ["邀请返利", externalPnl.referral],
    ["退款损失", externalPnl.refund_loss],
  ].filter(([, v]) => Math.abs(Number(v || 0)) >= 0.01);

  return (
    <Card className="surface-card ext-pnl-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle className="ext-pnl-title">
            <span>{externalPnl.source_label || "业务后台真实成本账"}</span>
            <Badge variant="secondary" className="ext-badge">已打通 · 含 USDT 与代理</Badge>
          </CardTitle>
          <CardDescription>
            覆盖 {externalPnl.covered_months?.join(" / ")}（{externalPnl.days_covered} 天）
            {syncedText ? ` · 同步于 ${syncedText}` : ""}
            {Number(externalPnl.missing_cost_rev || 0) > 0 ? ` · 缺成本未计入 ${money(externalPnl.missing_cost_rev)}` : " · 缺成本 ¥0.00"}
          </CardDescription>
        </div>
        <div className="ext-pnl-hero">
          <strong className={net >= 0 ? "pos-text" : "neg-text"}>{signedMoney(net)}</strong>
          <span>
            净利率 {externalPnl.margin_pct !== null && externalPnl.margin_pct !== undefined ? `${externalPnl.margin_pct}%` : "—"}
            {diff !== null ? ` · 较人民币账面 ${signedMoney(-diff)}` : ""}
          </span>
        </div>
      </CardHeader>
      <CardContent>
        <div className="ext-cost-pills">
          <span className="ext-pill"><strong>营收</strong> {money(externalPnl.revenue)}</span>
          <span className="ext-pill"><strong>总成本</strong> {money(externalPnl.cost)}</span>
          {costBreakdown.map(([lbl, val]) => (
            <span key={lbl} className="ext-pill ext-pill--muted">{lbl} {money(val)}</span>
          ))}
          <span className="ext-pill ext-pill--warn">客户未消费钱包 {money(externalPnl.customer_wallet_liability)}</span>
        </div>

        <div className="split-2 ext-pnl-grid">
          <div className="ext-subbox">
            <div className="ext-subbox__head">渠道与收款构成</div>
            <Table className="compact-table">
              <TableHeader>
                <TableRow>
                  <TableHead>渠道</TableHead>
                  <TableHead className="num">件数</TableHead>
                  <TableHead className="num">营收</TableHead>
                  <TableHead className="num">成本</TableHead>
                  <TableHead className="num">净赚</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(externalPnl.channels || []).map((ch) => (
                  <TableRow key={ch.key}>
                    <TableCell className="font-medium">{ch.label}</TableCell>
                    <TableCell className="num">{ch.orders}</TableCell>
                    <TableCell className="num">{money(ch.revenue)}</TableCell>
                    <TableCell className="num">{money(ch.cost)}</TableCell>
                    <TableCell className={`num ${Number(ch.net_profit) >= 0 ? "pos-text" : "neg-text"}`}>
                      {signedMoney(ch.net_profit)}
                      {ch.margin_pct !== null && ch.margin_pct !== undefined ? <small className="ext-margin"> {ch.margin_pct}%</small> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {(externalPnl.consumer_split || []).length > 0 ? (
              <div className="ext-split-row">
                {externalPnl.consumer_split.map((sp) => (
                  <span key={sp.key} className="ext-split-chip">
                    {sp.label} · {money(sp.revenue)} <small>({sp.orders}件)</small>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className="ext-subbox">
            <div className="ext-subbox__head">毛利贡献 Top 商品</div>
            <Table className="compact-table">
              <TableHeader>
                <TableRow>
                  <TableHead>商品</TableHead>
                  <TableHead className="num">件数</TableHead>
                  <TableHead className="num">营收</TableHead>
                  <TableHead className="num">毛利</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(externalPnl.top_products || []).slice(0, 6).map((pr) => (
                  <TableRow key={pr.product}>
                    <TableCell className="ext-prod-name" title={pr.product}>{pr.product}</TableCell>
                    <TableCell className="num">{pr.orders}</TableCell>
                    <TableCell className="num">{money(pr.revenue)}</TableCell>
                    <TableCell className={`num ${Number(pr.gross_profit) >= 0 ? "pos-text" : "neg-text"}`}>
                      {signedMoney(pr.gross_profit)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function BalanceSummaryStrip({ summary, onOpenBalances }) {
  if (!summary) return null;
  const nw = Number(summary.net_worth || 0);
  const pending = Number(summary.pending_count || 0);
  return (
    <Card
      className="surface-card balance-summary-card"
      role="button"
      tabIndex={0}
      onClick={onOpenBalances}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenBalances(); } }}
    >
      <CardContent className="balance-summary">
        <div className="balance-summary__top">
          <div className="balance-summary__flow">
            <div className="pnl-step">
              <span className="pnl-step__label">当前已知总资产</span>
              <strong className="pnl-step__val">{money(summary.total_assets)}</strong>
            </div>
            <span className="pnl-op" aria-hidden="true">−</span>
            <div className="pnl-step">
              <span className="pnl-step__label">待还负债与预收</span>
              <strong className="pnl-step__val">{money(summary.total_liabilities)}</strong>
            </div>
            <span className="pnl-op" aria-hidden="true">=</span>
            <div className="pnl-step pnl-step--highlight">
              <span className="pnl-step__label">已知净资产</span>
              <strong className={`pnl-step__val ${nw >= 0 ? "pos-text" : "neg-text"}`}>{signedMoney(nw)}</strong>
            </div>
          </div>
          <div className="balance-summary__cta">
            {pending > 0 ? <span className="book-badge book-badge--warn">待补 {pending} 项</span> : null}
            <span className="balance-summary__link">查看全部账户 <CaretRightIcon weight="bold" /></span>
          </div>
        </div>
        <div className="balance-summary__meta">
          <span>银行与现金 {money(summary.cash_total)}</span>
          <span>交易所与链上 {money(summary.crypto_total)}</span>
          <span>上游备货 {money(summary.supplier_total)}</span>
          <span className="balance-summary__hint">流量与存量衔接：上方净额反映周期进出，这里显示各账户当前真实剩余。</span>
        </div>
      </CardContent>
    </Card>
  );
}

const BALANCE_GROUP_ICONS = {
  cash: BankIcon,
  crypto: CoinsIcon,
  supplier: StorefrontIcon,
  liability: CreditCardIcon,
};

const SOURCE_BADGES = {
  live_api: { label: "实时接口", cls: "book-badge--pos" },
  ledger_snapshot: { label: "流水最新", cls: "" },
  manual: { label: "手动校准", cls: "book-badge--brand" },
  pending: { label: "待校准", cls: "book-badge--warn" },
};

const shortAsOf = (val) => {
  const s = String(val || "").replace("T", " ").trim();
  if (!s) return "—";
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s)) return s.slice(5, 16);
  return s.slice(0, 10);
};

function BalancesView({ refreshTick }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    fetchJson("/api/balances")
      .then((res) => { if (alive) setData(res); })
      .catch((err) => { if (alive) setError(`读取资产余额失败：${err.message}`); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refreshTick]);

  if (error) {
    return (
      <Card className="surface-card" style={{ borderColor: "var(--danger)" }}>
        <CardContent style={{ padding: 14, color: "var(--danger)", fontSize: 13 }}>{error}</CardContent>
      </Card>
    );
  }
  if (!data && loading) {
    return (
      <div className="metrics-grid">
        {[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-[108px] w-full rounded-xl" />)}
      </div>
    );
  }
  if (!data) return null;

  const s = data.summary || {};
  const nw = Number(s.net_worth || 0);
  const cashGroup = (data.groups || []).find((g) => g.key === "cash");
  const cashKnown = cashGroup ? cashGroup.count - cashGroup.pending_count : 0;
  const fxText = data.fx?.usdt_cny ? `1U = ¥${Number(data.fx.usdt_cny).toFixed(4)}` : "暂无汇率";
  const syncedShort = data.synced_at ? data.synced_at.replace("T", " ").slice(0, 16) : "";
  const pending = data.pending || [];

  return (
    <div className="view-enter" key="balances">
      <section className="metrics-grid">
        <MetricCard
          label="当前已知总资产"
          value={money(s.total_assets)}
          sub={`现金 ${money(s.cash_total)} · 链上 ${money(s.crypto_total)} · 上游 ${money(s.supplier_total)}`}
          help="所有已接入实时接口、流水快照与手动校准账户的人民币折算总和"
        />
        <MetricCard
          label="现金与银行卡"
          value={money(s.cash_total)}
          sub={`已接入 ${cashKnown} 个${s.pending_count ? ` · 待补 ${s.pending_count} 个` : ""}`}
          help="含商家可用余额与银行卡最新流水余额；无开放接口的个人钱包需手动补录"
        />
        <MetricCard
          label="待还负债与预收款"
          value={money(s.total_liabilities)}
          valueTone={Number(s.total_liabilities || 0) > 0 ? "neg" : ""}
          sub={`分期借款 ${money(s.debt_plans_liabilities)}${Number(s.customer_wallet_liability || 0) > 0 ? ` · 客户预收 ${money(s.customer_wallet_liability)}` : ""}`}
          help="进行中分期剩余待还本息 + 客户已充值未消费钱包余额（履约义务）"
        />
        <MetricCard
          label="已知净资产"
          value={signedMoney(nw)}
          valueTone={nw >= 0 ? "pos" : "neg"}
          sub={`${fxText}${syncedShort ? ` · 同步 ${syncedShort.slice(5)}` : ""}`}
          help="当前已知总资产减去待还负债与客户预收款（不含尚未录入的个人钱包与未出账单）"
        />
      </section>

      {pending.length > 0 ? (
        <Card className="surface-card pending-bal-banner">
          <CardContent className="pending-bal-banner__body">
            <span className="pending-bal-icon"><WarningCircleIcon weight="bold" /></span>
            <div className="pending-bal-copy">
              <strong>{pending.length} 个账户待手动补录余额（无开放查询接口）</strong>
              <p>
                {pending.map((p) => p.label).join("、")}。
                在私有目录 <code>config.json</code> 的 <code>manual_balances</code> 填入当前余额与日期并重启 <code>pfin ui</code>，即可纳入净资产汇总。
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <section className="split-2">
        {(data.groups || []).map((g) => {
          const Icon = BALANCE_GROUP_ICONS[g.key] || WalletIcon;
          const isLiab = g.key === "liability";
          return (
            <Card className="surface-card" key={g.key}>
              <CardHeader className="section-header">
                <div>
                  <CardTitle className="bal-card-title">
                    <Icon weight="bold" className="bal-card-icon" />
                    <span>{g.label}</span>
                  </CardTitle>
                  <CardDescription>
                    {g.count} 项{g.pending_count > 0 ? `（含 ${g.pending_count} 项待补）` : ""}
                  </CardDescription>
                </div>
                <CardAction>
                  <strong className={`bal-group-total ${isLiab && Number(g.total_cny || 0) > 0 ? "neg-text" : ""}`}>
                    {isLiab ? `−${money(g.total_cny)}` : money(g.total_cny)}
                  </strong>
                </CardAction>
              </CardHeader>
              <CardContent className="table-card__content">
                {g.items.length === 0 ? (
                  <div className="empty-state">暂无账户记录</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>账户 / 来源</TableHead>
                        <TableHead>更新时间</TableHead>
                        <TableHead className="numeric">折合人民币</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {g.items.map((item) => {
                        const badge = SOURCE_BADGES[item.source] || { label: item.source, cls: "" };
                        const isPending = item.status === "pending";
                        const isForeign = !isPending && item.currency && item.currency !== "CNY";
                        return (
                          <TableRow key={item.id}>
                            <TableCell>
                              <div className="bal-row-top">
                                <span className="bal-row-name">{item.label}</span>
                                <span className={`book-badge ${badge.cls}`}>{badge.label}</span>
                                {item.stale ? <span className="book-badge book-badge--warn">较旧</span> : null}
                              </div>
                              {item.note ? <div className="bal-row-note">{item.note}</div> : null}
                            </TableCell>
                            <TableCell className="mono muted-text">{shortAsOf(item.as_of)}</TableCell>
                            <TableCell className="numeric">
                              {isPending ? (
                                <span className="bal-pending-val">待填写</span>
                              ) : (
                                <div className="bal-amt-stack">
                                  <span className={isLiab ? "neg-text" : ""}>
                                    {isLiab ? `−${money(item.cny_value)}` : money(item.cny_value)}
                                  </span>
                                  {isForeign ? (
                                    <span className="bal-amt-sub">{item.currency === "USD" ? `$${usdFmt(item.amount)}` : `${usdFmt(item.amount)} ${item.currency}`}</span>
                                  ) : null}
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2}>{isLiab ? "负债与预收小计" : "小计"}</TableCell>
                        <TableCell className={`numeric ${isLiab && Number(g.total_cny || 0) > 0 ? "neg-text" : ""}`}>
                          {isLiab ? `−${money(g.total_cny)}` : money(g.total_cny)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                )}
              </CardContent>
            </Card>
          );
        })}
      </section>
    </div>
  );
}

function DebtsView({ period, onOpenEvent }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chFilter, setChFilter] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    fetchJson(`/api/debts?period=${encodeURIComponent(period)}`)
      .then((res) => { if (alive) setData(res); })
      .catch((err) => { if (alive) setError(`读取还债账本失败：${err.message}`); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [period]);

  if (error) {
    return (
      <Card className="surface-card" style={{ borderColor: "var(--danger)" }}>
        <CardContent style={{ padding: 14, color: "var(--danger)", fontSize: 13 }}>{error}</CardContent>
      </Card>
    );
  }
  if (!data && loading) {
    return (
      <div className="metrics-grid">
        {[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-[108px] w-full rounded-xl" />)}
      </div>
    );
  }
  if (!data) return null;

  const s = data.summary || {};
  const plans = data.plans || [];
  const channels = data.channels || [];
  const history = (data.history || []).filter((h) => !chFilter || h.channel_key === chFilter);
  const maxCh = Math.max(1, ...channels.map((c) => Number(c.amount || 0)));
  const monthlySeries = (data.monthly_series || []).map((m) => ({
    month: m.month.slice(2),
    total: Number(m.total || 0),
  }));

  return (
    <div className="view-enter" key={`debts-${period}`}>
      <section className="metrics-grid">
        <MetricCard
          label="当前待还分期余额"
          value={money(s.total_remaining_debt)}
          valueTone={Number(s.total_remaining_debt || 0) > 0 ? "neg" : "pos"}
          sub={`${s.active_plans_count || 0} 笔进行中分期/借款`}
          help="按已配置的分期与借款计划，自动匹配账本真实还款记录扣除后的剩余金额"
        />
        <MetricCard
          label="每月固定还债"
          value={money(s.monthly_fixed_repayment)}
          sub="含家庭分期、消费贷与约定分次还款"
          help="进行中各期固定还款额合计（不含信用卡/花呗等滚动消费）"
        />
        <MetricCard
          label="本期实际已还债"
          value={money(s.period_repaid)}
          sub={`${periodLabel(data.selected)} · 含信用账单与分期还款`}
          help="仅统计真实成功的还款流出，已剔除所有「还款失败」记录与放款入账"
        />
        <MetricCard
          label="本年累计已还"
          value={money(s.ytd_repaid)}
          sub={`历史累计（含早年房贷）${money(s.all_time_repaid)}`}
          help="本自然年内所有信用卡、花呗、白条/金条、月付、拿去花、小贷与家庭分期还款合计"
        />
      </section>

      {plans.length > 0 ? (
        <section className="debt-plans-grid">
          {plans.map((pl) => {
            const settled = pl.status === "settled";
            return (
              <Card className={`surface-card debt-plan-card ${settled ? "debt-plan-card--settled" : ""}`} key={pl.id}>
                <CardHeader className="debt-plan-head">
                  <div>
                    <CardTitle className="debt-plan-title">{pl.name}</CardTitle>
                    <CardDescription>{pl.lender}</CardDescription>
                  </div>
                  <span className={`book-badge ${settled ? "book-badge--pos" : "book-badge--warn"}`}>
                    {settled ? "已结清" : `${pl.paid_installments}/${pl.total_installments} 期`}
                  </span>
                </CardHeader>
                <CardContent className="debt-plan-body">
                  <div className="debt-plan-nums">
                    <div>
                      <span className="debt-mini-lbl">{settled ? "已结清金额" : "剩余待还"}</span>
                      <strong className={settled ? "pos-text" : "debt-rem-val"}>
                        {settled ? money(pl.paid_amount) : money(pl.remaining_amount)}
                      </strong>
                    </div>
                    <div className="debt-plan-meta">
                      {!settled && Number(pl.installment_amount || 0) > 0 ? <span>每期 {money(pl.installment_amount)}</span> : null}
                      {!settled && pl.next_due_date ? <span>下次 {pl.next_due_date}</span> : null}
                      {settled && pl.end_date ? <span>结清于 {pl.end_date}</span> : null}
                    </div>
                  </div>
                  <div className="debt-progress" aria-label={`进度 ${pl.progress_pct}%`}>
                    <i style={{ width: `${Math.min(100, pl.progress_pct)}%` }} className={settled ? "settled" : ""} />
                  </div>
                  <div className="debt-plan-foot">
                    <span>已还 {money(pl.paid_amount)} / 本金 {money(pl.principal)}</span>
                    <span>{pl.progress_pct}%</span>
                  </div>
                  {pl.note ? <p className="debt-plan-note">{pl.note}</p> : null}
                </CardContent>
              </Card>
            );
          })}
        </section>
      ) : null}

      <section className="split-2">
        <Card className="surface-card">
          <CardHeader className="section-header">
            <div>
              <CardTitle>渠道还款汇总</CardTitle>
              <CardDescription>{periodLabel(data.selected)} · 点击筛选下方历史流水</CardDescription>
            </div>
            {chFilter ? (
              <Button variant="ghost" size="sm" style={{ height: 24, fontSize: 11.5 }} onClick={() => setChFilter("")}>
                清除筛选
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            {channels.length === 0 ? (
              <div className="empty-state">当前周期无还款记录</div>
            ) : (
              <div className="cat-list">
                {channels.map((ch) => {
                  const pct = Math.max(2, (Number(ch.amount || 0) / maxCh) * 100);
                  const active = chFilter === ch.key;
                  return (
                    <button
                      type="button"
                      key={ch.key}
                      className={`cat-row debt-ch-row ${active ? "active" : ""}`}
                      onClick={() => setChFilter((cur) => (cur === ch.key ? "" : ch.key))}
                    >
                      <span className="cat-name">{ch.label}</span>
                      <span className="cat-track">
                        <span className="cat-fill cat-fill--warn" style={{ width: `${pct.toFixed(1)}%` }} />
                      </span>
                      <span className="cat-share">{ch.count}笔</span>
                      <span className="cat-val">{money(ch.amount)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="surface-card">
          <CardHeader className="section-header">
            <div>
              <CardTitle>月度还款趋势</CardTitle>
              <CardDescription>近 12 个月实际还款现金流出</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {monthlySeries.length === 0 ? (
              <div className="empty-state">暂无月度趋势</div>
            ) : (
              <ChartContainer config={{ total: { label: "还款金额", color: "var(--warning)" } }} className="pfin-chart--cat">
                <BarChart data={monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 2 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--hairline)" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} />
                  <YAxis tickLine={false} axisLine={false} width={44} fontSize={11} tickFormatter={moneyShort} />
                  <ChartTooltip
                    cursor={{ fill: "rgba(217, 119, 6, 0.06)" }}
                    content={
                      <ChartTooltipContent
                        formatter={(v) => (
                          <div className="tooltip-row">
                            <span>还款合计</span>
                            <strong>{money(v)}</strong>
                          </div>
                        )}
                      />
                    }
                  />
                  <Bar dataKey="total" fill="var(--warning)" radius={[4, 4, 0, 0]} maxBarSize={28} animationDuration={320} />
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>
      </section>

      <Card className="surface-card">
        <CardHeader className="section-header">
          <div>
            <CardTitle>还款历史明细</CardTitle>
            <CardDescription>
              {chFilter ? `已筛选：${channels.find((c) => c.key === chFilter)?.label || chFilter} · ` : ""}
              共 {history.length} 笔真实成功还款 · 点击任意行查看银行/平台凭证
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent style={{ padding: 0 }}>
          {history.length === 0 ? (
            <div className="empty-state">暂无还款流水</div>
          ) : (
            <div className="table-wrap">
              <Table className="compact-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>日期</TableHead>
                    <TableHead>渠道</TableHead>
                    <TableHead>对方 / 说明</TableHead>
                    <TableHead>账户</TableHead>
                    <TableHead className="num">利息</TableHead>
                    <TableHead className="num">还款金额</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((h) => (
                    <TableRow key={h.id} className="clickable-row" onClick={() => onOpenEvent({ ...h, sign: -1 })}>
                      <TableCell className="mono">{String(h.occurred || "").slice(0, 10)}</TableCell>
                      <TableCell><span className="book-badge">{h.channel_label}</span></TableCell>
                      <TableCell>
                        <div className="row-main">{h.counterparty || "(未命名)"}</div>
                        {h.title && h.title !== h.counterparty ? <div className="row-sub">{h.title}</div> : null}
                      </TableCell>
                      <TableCell className="mono">{h.account}</TableCell>
                      <TableCell className="num">{h.interest ? money(h.interest) : <span className="zero-dash">—</span>}</TableCell>
                      <TableCell className="num neg-text">-{money(h.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function App() {
  const [nav, setNav] = useState("overview");
  const [period, setPeriod] = useState("latest");
  const [trendMode, setTrendMode] = useState("business");
  const [overview, setOverview] = useState(null);
  const [investData, setInvestData] = useState(null);
  const [healthData, setHealthData] = useState(null);
  const [ledgerFilters, setLedgerFilters] = useState({});
  const [bizSelectedProject, setBizSelectedProject] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [loading, setLoading] = useState(false);
  const [metaLoading, setMetaLoading] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState("");
  const [dark, setDark] = useState(() => {
    try { return window.localStorage.getItem("pfin-theme") === "dark"; } catch { return false; }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { window.localStorage.setItem("pfin-theme", dark ? "dark" : "light"); } catch {}
  }, [dark]);

  const loadOverview = useCallback(async (p) => {
    setLoading(true);
    setError("");
    try {
      const ov = await fetchJson(`/api/overview?period=${encodeURIComponent(p)}`);
      setOverview(ov);
    } catch (err) {
      setError(`读取总览失败：${err.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMeta = useCallback(async (fresh = false) => {
    setMetaLoading(true);
    try {
      const [inv, h] = await Promise.all([
        fetchJson("/api/invest"),
        fetchJson(fresh ? "/api/health?fresh=1" : "/api/health"),
      ]);
      setInvestData(inv);
      setHealthData(h);
    } catch (err) {
      setError(`读取投资/健康状态失败：${err.message}`);
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => { loadOverview(period); }, [period, loadOverview]);
  useEffect(() => { loadMeta(false); }, [loadMeta]);

  const refreshAll = () => {
    setRefreshTick((t) => t + 1);
    loadOverview(period);
    loadMeta(true);
  };

  const openLedgerWith = (filters) => {
    setLedgerFilters(filters || {});
    setNav("ledger");
  };

  const copySyncCmd = async () => {
    try {
      await navigator.clipboard?.writeText(MONTHLY_SYNC_CMD);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1500);
    } catch {
      setCopiedCmd(false);
    }
  };

  const k = overview?.kpis || {};
  const pk = overview?.prev_kpis || null;
  const pnl = overview?.pnl || {};
  const pp = overview?.prev_pnl || null;
  const latestMonth = overview?.months?.[0] || "";
  const effectivePeriod = period === "latest" ? (overview?.selected || "latest") : period;
  const projectLabels = overview?.project_labels || {};
  const pageTitle = NAV_ITEMS.find((i) => i.key === nav)?.label || "财务总览";
  const storage = healthData?.storage || overview?.health_summary?.storage;
  const healthOk = healthData ? healthData.ok : overview?.health_summary?.ok;
  const issueCount = healthData ? healthData.issues?.length || 0 : overview?.health_summary?.issues || 0;
  const isBusy = loading || metaLoading;
  const opProfitNum = Number(pnl.operating_profit || 0);
  const finalSavNum = Number(pnl.final_net_savings || 0);
  const debtRepaidNum = Number(pnl.debt_repaid || 0);
  const financedNum = Number(pnl.financed_purchase || 0);
  const ptInNum = Number(pnl.pass_through_in || 0);
  const sourcingNum = Number(pnl.sourcing_cost || 0);
  const reimbNum = Number(pnl.reimburse_pending || 0);
  const extPnl = overview?.external_pnl || null;
  const recon = overview?.reconciliation || null;
  const extNetNum = extPnl ? Number(recon?.blended_net_profit ?? extPnl.net_profit ?? 0) : 0;
  const uncoveredRmbNum = recon ? Number(recon.uncovered_rmb_profit || 0) : 0;
  const extCashAfterDebt = extPnl
    ? Number(recon?.true_cash_after_spend_and_debt ?? (extNetNum + Number(pnl.pass_through_net || 0) + Number(pnl.personal_income || 0) - Number(pnl.personal_net_spend || 0) - debtRepaidNum))
    : Number(pnl.cash_after_debt ?? finalSavNum);
  const debtSummary = overview?.debt_summary || null;

  const personalBarData = useMemo(() => {
    const list = overview?.personal_categories || [];
    const total = list.reduce((a, c) => a + Number(c.amount || 0), 0);
    return list.map((c) => {
      const amt = Number(c.amount || 0);
      return {
        name: c.category,
        amount: amt,
        share: total > 0 ? ((amt / total) * 100).toFixed(1) : "0.0",
      };
    });
  }, [overview]);

  return (
    <TooltipProvider>
      <SidebarProvider style={{ "--sidebar-width": "14.25rem", "--sidebar-width-icon": "3.75rem" }}>
        <AppSidebar
          activeNav={nav}
          onNavigate={setNav}
          storage={storage}
          healthOk={healthOk}
          issueCount={issueCount}
        />
        <SidebarInset className="app-shell">
          <header className="page-header">
            <div className="page-heading">
              <SidebarTrigger className="mobile-trigger" />
              <div>
                <h1>{pageTitle}</h1>
                <p>{periodLabel(effectivePeriod)} · 北京时间口径 · 本地只读直连</p>
              </div>
            </div>
            <div className="header-actions">
              <div className="seg-group" aria-label="快捷周期">
                <button
                  type="button"
                  className={`seg-btn ${period === "latest" || (latestMonth && effectivePeriod === latestMonth) ? "active" : ""}`}
                  onClick={() => setPeriod("latest")}
                >
                  本月
                </button>
                {[["6m", "近6月"], ["12m", "近12月"], ["all", "全部"]].map(([val, lbl]) => (
                  <button key={val} type="button" className={`seg-btn ${effectivePeriod === val ? "active" : ""}`} onClick={() => setPeriod(val)}>
                    {lbl}
                  </button>
                ))}
              </div>
              <select
                className="period-select"
                aria-label="选择月份"
                value={/^\d{4}-\d{2}$/.test(effectivePeriod) ? effectivePeriod : ""}
                onChange={(e) => { if (e.target.value) setPeriod(e.target.value); }}
              >
                <option value="">按月查看</option>
                {(overview?.months || []).map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <Button variant="ghost" size="icon-sm" className="icon-action-btn" aria-label="切换明暗主题" title="切换明暗主题" onClick={() => setDark((d) => !d)}>
                {dark ? <SunIcon weight="bold" /> : <MoonIcon weight="bold" />}
              </Button>
              <Button variant="ghost" size="icon-sm" className="icon-action-btn" aria-label="刷新数据" title="刷新数据（重算健康状态）" onClick={refreshAll} disabled={isBusy}>
                <ArrowCounterClockwiseIcon className={isBusy ? "spin" : ""} weight="bold" />
              </Button>
            </div>
          </header>

          <main className="dashboard-content">
            {error ? (
              <Card className="surface-card" style={{ borderColor: "var(--danger)" }}>
                <CardContent style={{ padding: 14, color: "var(--danger)", fontSize: 13 }}>{error}</CardContent>
              </Card>
            ) : null}

            {!overview && loading ? (
              <div className="metrics-grid">
                {[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-[108px] w-full rounded-xl" />)}
              </div>
            ) : null}

            {overview && nav === "overview" ? (
              <div className="view-enter" key="overview">
                <section className="metrics-grid">
                  {extPnl ? (
                    <MetricCard
                      label={Math.abs(uncoveredRmbNum) > 0.005 ? "主业真实净赚（后台+早期账面）" : "主业真实净赚（已打通后台）"}
                      value={signedMoney(extNetNum)}
                      valueTone={extNetNum > 0.005 ? "pos" : extNetNum < -0.005 ? "neg" : ""}
                      sub={`后台 ${extPnl.days_covered} 天（${extPnl.date_range || (extPnl.covered_months || []).join(",")}）· 营收 ${money(extPnl.revenue)} · 净利率 ${extPnl.margin_pct ?? "—"}%`}
                      help={`已打通业务后台真实成本账（含 USDT 与代理站，后台净赚 ${signedMoney(extPnl.net_profit)}${Math.abs(uncoveredRmbNum) > 0.005 ? ` + 后台上线前人民币账面 ${signedMoney(uncoveredRmbNum)}` : ""}）；纯人民币账面净赚为 ${signedMoney(pnl.operating_profit)}`}
                    />
                  ) : (
                    <MetricCard
                      label="生意净赚（主业净利润）"
                      value={signedMoney(pnl.operating_profit)}
                      valueTone={opProfitNum > 0.005 ? "pos" : opProfitNum < -0.005 ? "neg" : ""}
                      sub={`${pnl.margin_pct !== null && pnl.margin_pct !== undefined ? `净利率 ${pnl.margin_pct}%` : "净利率 —"}${ptInNum > 0.005 ? ` · 含过手净差 ${signedMoney(pnl.business_net_cash)}` : ""}`}
                      help="主业实收减去直付成本与备货/买 U 资金池净流出；不含过手代办项与本人自转"
                      delta={pp ? momDelta(pnl.operating_profit, pp.operating_profit, true) : null}
                    />
                  )}
                  <MetricCard
                    label="日常个人消费"
                    value={money(pnl.personal_net_spend)}
                    sub={financedNum > 0.005 ? `已拆出分期购置 ${money(financedNum)}` : reimbNum > 0.005 ? `不含待报销 ${money(reimbNum)}` : "生活、医疗与旅行支出"}
                    help="仅统计当期真实生活与消费支出；分期购置资产已拆出，改按每月实际还款额计入「本期还债」"
                    delta={pp ? momDelta(pnl.personal_net_spend, pp.personal_net_spend, false) : null}
                  />
                  <div className="metric-click-wrap" role="button" tabIndex={0} onClick={() => setNav("debts")} onKeyDown={(e) => { if (e.key === "Enter") setNav("debts"); }}>
                    <MetricCard
                      label="本期还债流出"
                      value={money(debtRepaidNum)}
                      valueTone={debtRepaidNum > 0.005 ? "neg" : ""}
                      sub={debtSummary && Number(debtSummary.total_remaining_debt || 0) > 0 ? `待还分期 ${money(debtSummary.total_remaining_debt)} · 点击查明细` : "信用卡/花呗/白条/小贷/分期"}
                      help="本期真实成功偿还的信用卡、花呗、白条/金条、小贷与家庭分期现金流出（点击进入还债账本）"
                    />
                  </div>
                  <MetricCard
                    label="真实自由现金净额"
                    value={signedMoney(extCashAfterDebt)}
                    valueTone={extCashAfterDebt > 0.005 ? "pos" : extCashAfterDebt < -0.005 ? "neg" : ""}
                    sub={extPnl ? `含未消费客户钱包 ${money(extPnl.customer_wallet_liability)}` : `扣还债前结余 ${signedMoney(finalSavNum)}`}
                    help="主业净赚 + 过手净差 + 个人收入 − 日常消费 − 本期还债"
                  />
                </section>
                <PnlWaterfallStrip pnl={pnl} externalPnl={extPnl} reconciliation={recon} />
                <BalanceSummaryStrip summary={overview.balance_summary} onOpenBalances={() => setNav("balances")} />
                <section className="insight-grid">
                  <TrendChart overview={overview} mode={trendMode} onModeChange={setTrendMode} />
                  <ActionPanel actions={overview.actions} onAction={(a) => setNav(a.tab || "invest")} />
                </section>
                <section className="split-2">
                  <CategoryBars
                    categories={overview.personal_categories}
                    onPickCategory={(cat) => openLedgerWith({ book: "personal", category: cat })}
                  />
                  <TopMerchantsTable
                    merchants={overview.top_merchants}
                    limit={10}
                    onPickMerchant={(cp) => openLedgerWith({ book: "personal", q: cp })}
                  />
                </section>
                <BusinessProjectsTable
                  projects={overview.business_projects}
                  projectLabels={projectLabels}
                  selectedProject=""
                  onSelectProject={(proj) => openLedgerWith({ book: proj })}
                />
              </div>
            ) : null}

            {overview && nav === "personal" ? (
              <div className="view-enter" key="personal">
                <section className="metrics-grid">
                  <MetricCard label="个人净消费" value={money(pnl.personal_net_spend)} sub={`含息费 ${money(k.personal_fee)} · 退款 ${money(k.personal_refund)}`} delta={pp ? momDelta(pnl.personal_net_spend, pp.personal_net_spend, false) : null} help="排除已退还订单与待报销垫付" />
                  <MetricCard label="个人收入" value={money(pnl.personal_income)} delta={pk ? momDelta(k.personal_income, pk.personal_income, true) : null} help="仅计算 income 类型入账" />
                  <MetricCard label="个人转账进" value={money(k.personal_p2p_in)} sub={`转账出 ${money(k.personal_p2p_out)}`} help="微信/支付宝等 P2P 转账与红包" />
                  <MetricCard label="待报销垫付" value={money(pnl.reimburse_pending)} sub={`已归类消费 ${money(k.personal_expense)}`} help="标记为待报销的个人垫付项目" />
                </section>
                <section className="split-2">
                  <Card className="surface-card">
                    <CardHeader className="section-header">
                      <div>
                        <CardTitle>消费类目分布</CardTitle>
                        <CardDescription>{periodLabel(effectivePeriod)}个人消费按金额与占比排序</CardDescription>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {personalBarData.length === 0 ? (
                        <div className="empty-state">暂无消费记录</div>
                      ) : (
                        <ChartContainer config={{ amount: { label: "消费金额", color: "var(--brand)" } }} className="pfin-chart--cat">
                          <BarChart data={personalBarData} layout="vertical" margin={{ top: 4, right: 20, left: 6, bottom: 4 }}>
                            <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="var(--hairline)" />
                            <XAxis type="number" tickLine={false} axisLine={false} fontSize={11} tickFormatter={moneyShort} />
                            <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} width={72} fontSize={11.5} />
                            <ChartTooltip
                              cursor={{ fill: "rgba(91, 91, 214, 0.05)" }}
                              content={
                                <ChartTooltipContent
                                  formatter={(v, _n, item) => (
                                    <div className="tooltip-row">
                                      <span>占比 {item?.payload?.share ?? "0.0"}%</span>
                                      <strong>{money(v)}</strong>
                                    </div>
                                  )}
                                />
                              }
                            />
                            <Bar dataKey="amount" fill="var(--brand)" radius={[0, 4, 4, 0]} maxBarSize={22} animationDuration={320} />
                          </BarChart>
                        </ChartContainer>
                      )}
                    </CardContent>
                  </Card>
                  <TopMerchantsTable
                    merchants={overview.top_merchants}
                    limit={12}
                    onPickMerchant={(cp) => openLedgerWith({ book: "personal", q: cp })}
                  />
                </section>
                <EventsTableCard
                  period={effectivePeriod}
                  lockedBook="personal"
                  categories={overview?.available_categories}
                  title="个人流水明细"
                  desc="仅展示个人账本记录，点击展开多源证据"
                  onOpenEvent={setSelectedEvent}
                />
              </div>
            ) : null}

            {overview && nav === "business" ? (
              <div className="view-enter" key="business">
                <section className="metrics-grid">
                  <MetricCard
                    label="主业实收"
                    value={money(pnl.core_revenue)}
                    sub={ptInNum > 0.005 ? `已剔除过手代办 ${money(pnl.pass_through_in)}` : "主营业务收款合计"}
                    delta={pp ? momDelta(pnl.core_revenue, pp.core_revenue, true) : null}
                    help="各主营业务项目实收汇总（含商业收款、转账收与退款）"
                  />
                  <MetricCard
                    label="真实总成本"
                    value={money(pnl.total_cost)}
                    sub={`直付 ${money(pnl.direct_cost)}${sourcingNum > 0.005 ? ` + 备货 ${money(pnl.sourcing_cost)}` : ""}`}
                    delta={pp ? momDelta(pnl.total_cost, pp.total_cost, false) : null}
                    help="直付采购、运营费用、手续费及备货/买 U 资金池净流出"
                  />
                  <MetricCard
                    label="主业净赚"
                    value={signedMoney(pnl.operating_profit)}
                    valueTone={opProfitNum > 0.005 ? "pos" : opProfitNum < -0.005 ? "neg" : ""}
                    sub={pnl.margin_pct !== null && pnl.margin_pct !== undefined ? `主业净利率 ${pnl.margin_pct}%` : "净利率 —"}
                    delta={pp ? momDelta(pnl.operating_profit, pp.operating_profit, true) : null}
                    help="主业实收减去真实总成本"
                  />
                  <MetricCard
                    label="过手净差与自转"
                    value={signedMoney(pnl.pass_through_net)}
                    sub={`提现自转 ${money(k.business_internal_out)}`}
                    help="代办/过手项目净差额（单独列示不扭曲主业营收）与本人账户间划转"
                  />
                </section>
                <ExternalPnlCard externalPnl={extPnl} rmbOperatingProfit={pnl.operating_profit} />
                <PnlWaterfallStrip pnl={pnl} businessOnly />
                <BusinessProjectsTable
                  projects={overview.business_projects}
                  projectLabels={projectLabels}
                  selectedProject={bizSelectedProject}
                  onSelectProject={(proj) => setBizSelectedProject((cur) => (cur === proj ? "" : proj))}
                />
                <EventsTableCard
                  period={effectivePeriod}
                  lockedBook={bizSelectedProject || "business"}
                  title={bizSelectedProject ? `${projectLabels[bizSelectedProject] || bizSelectedProject} 流水` : "商业账本全部流水"}
                  desc="点击任意行查看原始订单/渠道证据链"
                  onOpenEvent={setSelectedEvent}
                />
              </div>
            ) : null}

            {nav === "balances" ? (
              <BalancesView refreshTick={refreshTick} />
            ) : null}

            {nav === "debts" ? (
              <DebtsView period={effectivePeriod} onOpenEvent={setSelectedEvent} />
            ) : null}

            {nav === "ledger" ? (
              <div className="view-enter" key="ledger">
                <EventsTableCard
                  period={effectivePeriod}
                  initialFilters={ledgerFilters}
                  categories={overview?.available_categories}
                  title="多源统一流水明细"
                  desc="支持按账本、类型、类目、隐藏手续费与关键词检索；点击任意行在右侧展开证据链"
                  onOpenEvent={setSelectedEvent}
                />
              </div>
            ) : null}

            {nav === "invest" ? (
              <div className="view-enter" key="invest">
                <section className="split-3">
                  {Object.entries(investData || {})
                    .filter(([key]) => key !== "note")
                    .map(([ex, d]) => <ExchangeCard key={ex} name={ex} data={d} />)}
                </section>
                <Card className="surface-card">
                  <CardHeader className="section-header">
                    <div>
                      <CardTitle>数据源健康与月结维护</CardTitle>
                      <CardDescription>
                        evidence.sqlite {storage?.db_mb ?? "-"} MB（{Number(storage?.observations ?? 0).toLocaleString("zh-CN")} 行 / {Number(storage?.identities ?? 0).toLocaleString("zh-CN")} 唯一，{storage?.duplication_ratio ?? "-"}×） · raw {storage?.raw_mb ?? "-"} MB
                      </CardDescription>
                    </div>
                    <span className={`book-badge ${healthData?.ok ? "book-badge--pos" : "book-badge--warn"}`}>
                      {healthData?.ok ? "全部健康" : `${healthData?.issues?.length || 0} 项提示`}
                    </span>
                  </CardHeader>
                  <CardContent>
                    {(healthData?.issues || []).length === 0 ? (
                      <div className="empty-state">无健康告警</div>
                    ) : (
                      (healthData?.issues || []).map((issue, idx) => (
                        <div className="health-row" key={`${issue.code}-${issue.key}-${idx}`}>
                          <span className={`book-badge ${issue.code === "needs_login" ? "book-badge--danger" : "book-badge--warn"}`}>{issue.code}</span>
                          <span>{issue.detail}</span>
                        </div>
                      ))
                    )}
                    <div className="cmd-box">
                      <div className="cmd-box__head">
                        <span>每月 1 号对齐：微信导上月 .xlsx 放 raw/wechat/，然后执行：</span>
                        <Button variant="outline" size="sm" style={{ height: 24, fontSize: 11, paddingInline: 8 }} onClick={copySyncCmd}>
                          {copiedCmd ? <><CheckIcon weight="bold" /> 已复制</> : <><CopyIcon /> 复制命令</>}
                        </Button>
                      </div>
                      <pre>{MONTHLY_SYNC_CMD}</pre>
                    </div>
                  </CardContent>
                </Card>
                <ConfirmRulesCard items={overview?.confirm_book_for || []} />
              </div>
            ) : null}
          </main>
        </SidebarInset>
        <EvidenceSheet event={selectedEvent} onClose={() => setSelectedEvent(null)} />
      </SidebarProvider>
    </TooltipProvider>
  );
}
