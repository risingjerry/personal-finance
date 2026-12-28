import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  BriefcaseIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  ChartBarIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  FunnelSimpleIcon,
  HeartbeatIcon,
  HouseIcon,
  InfoIcon,
  ListBulletsIcon,
  MagnifyingGlassIcon,
  MoonIcon,
  ReceiptIcon,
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
  { key: "personal", label: "个人消费", icon: UserIcon },
  { key: "business", label: "商业账本", icon: BriefcaseIcon },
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
  if (!Number.isFinite(c) || !Number.isFinite(p) || p <= 0) return null;
  const pct = ((c - p) / p) * 100;
  const up = pct >= 0;
  const tone = Math.abs(pct) < 0.05 ? "neutral" : up === goodWhenUp ? "up" : "down";
  return { up, tone, label: `${up ? "+" : ""}${pct.toFixed(1)}%` };
};

const periodLabel = (period) => {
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

function ProjectLabel({ project }) {
  const raw = String(project || "");
  const slash = raw.indexOf("/");
  if (slash === -1) {
    return (
      <span className="proj-label">
        <i className="proj-dot" />
        <span className="proj-name">{raw}</span>
      </span>
    );
  }
  return (
    <span className="proj-label">
      <i className="proj-dot" />
      <span>
        <span className="proj-prefix">{raw.slice(0, slash + 1)}</span>
        <span className="proj-name">{raw.slice(slash + 1)}</span>
      </span>
    </span>
  );
}

function MetricCard({ label, value, sub, help, delta = null }) {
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
        <p className="metric-card__value">{value}</p>
        {sub ? <div className="metric-card__sub">{sub}</div> : null}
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
  const rawSeries = isSingleMonth ? overview?.daily || [] : overview?.monthly || [];
  const data = useMemo(
    () =>
      rawSeries.map((pt) => ({
        label: isSingleMonth ? pt.day : pt.month.slice(2),
        income: Number(mode === "business" ? pt.business_income : pt.personal_income),
        expense: Number(mode === "business" ? pt.business_expense : pt.personal_expense),
      })),
    [rawSeries, isSingleMonth, mode],
  );

  const chartConfig = {
    income: { label: mode === "business" ? "生意收入" : "个人收入", color: "var(--brand-bar)" },
    expense: { label: mode === "business" ? "生意采购/支出" : "个人消费支出", color: "var(--brand)" },
  };

  const chartTitle = isSingleMonth
    ? `${overview.selected} 每日收支趋势`
    : isSixMonth
      ? "近 6 个月收支趋势"
      : "近 12 个月收支趋势";

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>{chartTitle}</CardTitle>
          <CardDescription>
            {mode === "business" ? "商业账本：不含内部自转与买 U 预付" : "个人账本：不含已退款事件"}
          </CardDescription>
        </div>
        <CardAction>
          <div className="seg-group" role="tablist" aria-label="趋势维度">
            <button type="button" className={`seg-btn ${mode === "business" ? "active" : ""}`} onClick={() => onModeChange("business")}>
              生意收支
            </button>
            <button type="button" className={`seg-btn ${mode === "personal" ? "active" : ""}`} onClick={() => onModeChange("personal")}>
              个人收支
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
                          <strong>{money(val)}</strong>
                        </div>
                      )}
                    />
                  }
                />
                <Bar dataKey="income" fill="var(--brand-bar)" radius={[4, 4, 0, 0]} maxBarSize={36} animationDuration={320} />
                <Line
                  dataKey="expense"
                  type="monotone"
                  stroke="var(--brand)"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "var(--brand)", strokeWidth: 0 }}
                  activeDot={{ r: 5, fill: "var(--brand)", stroke: "var(--card)", strokeWidth: 2 }}
                  animationDuration={320}
                />
              </ComposedChart>
            </ChartContainer>
            <div className="chart-legend">
              <span><i className="legend-swatch legend-swatch--bar" />{chartConfig.income.label}</span>
              <span><i className="legend-swatch legend-swatch--line" />{chartConfig.expense.label}</span>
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

function BusinessProjectsTable({ projects, selectedProject, onSelectProject }) {
  const totals = (projects || []).reduce(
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

  return (
    <Card className="surface-card">
      <CardHeader className="section-header">
        <div>
          <CardTitle>商业项目现金流拆分</CardTitle>
          <CardDescription>买 U 属于预付资产置换，内部自转不计费；点击行筛选项目流水</CardDescription>
        </div>
        {selectedProject ? (
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => onSelectProject("")}>清除项目筛选</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="table-card__content">
        {!projects || projects.length === 0 ? (
          <div className="empty-state">当前周期暂无商业项目流水</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>项目账本</TableHead>
                <TableHead className="numeric">营业收入</TableHead>
                <TableHead className="numeric">采购/开票</TableHead>
                <TableHead className="numeric">转账收</TableHead>
                <TableHead className="numeric">买U/转出</TableHead>
                <TableHead className="numeric">退款回流</TableHead>
                <TableHead className="numeric">手续费</TableHead>
                <TableHead className="numeric">自转出</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => (
                <TableRow
                  key={p.project}
                  className="row-click"
                  data-state={selectedProject === p.project ? "selected" : undefined}
                  onClick={() => onSelectProject(p.project)}
                >
                  <TableCell><ProjectLabel project={p.project} /></TableCell>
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
                <TableCell className="numeric">{moneyOrDash(totals.income, "pos-text")}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.purchase_out)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.p2p_in)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.p2p_out)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.refund)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.fee)}</TableCell>
                <TableCell className="numeric">{moneyOrDash(totals.internal_out)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function EventsTableCard({ period, initialFilters, lockedBook = "", title = "流水明细", desc = "点击任意行在右侧展开多源证据链", onOpenEvent }) {
  const [book, setBook] = useState(lockedBook || initialFilters?.book || "");
  const [kind, setKind] = useState(initialFilters?.kind || "");
  const [category, setCategory] = useState(initialFilters?.category || "");
  const [hideFee, setHideFee] = useState(false);
  const [q, setQ] = useState(initialFilters?.q || "");
  const [appliedQ, setAppliedQ] = useState(initialFilters?.q || "");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState({ total: 0, limit: 50, offset: 0, items: [] });
  const [loading, setLoading] = useState(false);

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
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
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

export function App() {
  const [nav, setNav] = useState("overview");
  const [period, setPeriod] = useState("6m");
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
  const pageTitle = NAV_ITEMS.find((i) => i.key === nav)?.label || "财务总览";
  const storage = healthData?.storage || overview?.health_summary?.storage;
  const healthOk = healthData ? healthData.ok : overview?.health_summary?.ok;
  const issueCount = healthData ? healthData.issues?.length || 0 : overview?.health_summary?.issues || 0;
  const isBusy = loading || metaLoading;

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
                <p>{periodLabel(period)} · 北京时间口径 · 本地只读直连</p>
              </div>
            </div>
            <div className="header-actions">
              <div className="seg-group" aria-label="快捷周期">
                {[["6m", "近6月"], ["12m", "近12月"], ["all", "全部"]].map(([val, lbl]) => (
                  <button key={val} type="button" className={`seg-btn ${period === val ? "active" : ""}`} onClick={() => setPeriod(val)}>
                    {lbl}
                  </button>
                ))}
              </div>
              <select
                className="period-select"
                aria-label="选择月份"
                value={/^\d{4}-\d{2}$/.test(period) ? period : ""}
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
                  <MetricCard
                    label="个人消费支出"
                    value={money(k.personal_expense)}
                    sub={`退款 ${money(k.personal_refund)} · 费/息 ${money(k.personal_fee)}`}
                    help="个人账本已确认消费（排除已退还事件，贷款利息拆出计入费/息）"
                    delta={pk ? momDelta(k.personal_expense, pk.personal_expense, false) : null}
                  />
                  <MetricCard
                    label="个人收入"
                    value={money(k.personal_income)}
                    sub={`转账进 ${money(k.personal_p2p_in)} · 出 ${money(k.personal_p2p_out)}`}
                    help="个人账本收入，不含亲友转账与内部划转"
                    delta={pk ? momDelta(k.personal_income, pk.personal_income, true) : null}
                  />
                  <MetricCard
                    label="生意营业收入"
                    value={money(k.business_income)}
                    sub={`商业转账收 ${money(k.business_p2p_in)} · 退款回流 ${money(k.business_refund)}`}
                    help="所有 business/* 项目现金收款汇总（不含内部自转）"
                    delta={pk ? momDelta(k.business_income, pk.business_income, true) : null}
                  />
                  <MetricCard
                    label="生意采购/支出"
                    value={money(k.business_expense)}
                    sub={`买U/转出 ${money(k.business_p2p_out)} · 自转 ${money(k.business_internal_out)}`}
                    help="采购与开票支出；买 U 预付置换与本人自转单独展示"
                    delta={pk ? momDelta(k.business_expense, pk.business_expense, false) : null}
                  />
                </section>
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
                  selectedProject=""
                  onSelectProject={(proj) => openLedgerWith({ book: proj })}
                />
              </div>
            ) : null}

            {overview && nav === "personal" ? (
              <div className="view-enter" key="personal">
                <section className="metrics-grid">
                  <MetricCard label="个人消费支出" value={money(k.personal_expense)} delta={pk ? momDelta(k.personal_expense, pk.personal_expense, false) : null} help="排除已退还订单" />
                  <MetricCard label="个人收入" value={money(k.personal_income)} delta={pk ? momDelta(k.personal_income, pk.personal_income, true) : null} help="仅计算 income 类型入账" />
                  <MetricCard label="个人转账进" value={money(k.personal_p2p_in)} sub={`转账出 ${money(k.personal_p2p_out)}`} help="微信/支付宝等 P2P 转账与红包" />
                  <MetricCard label="退款与费/息" value={money(k.personal_refund)} sub={`手续费及利息 ${money(k.personal_fee)}`} help="已到账退款与拆分出的贷款利息/提现手续费" />
                </section>
                <section className="split-2">
                  <Card className="surface-card">
                    <CardHeader className="section-header">
                      <div>
                        <CardTitle>消费类目分布</CardTitle>
                        <CardDescription>{periodLabel(period)}个人消费按金额与占比排序</CardDescription>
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
                  period={period}
                  lockedBook="personal"
                  title="个人流水明细"
                  desc="仅展示个人账本记录，点击展开多源证据"
                  onOpenEvent={setSelectedEvent}
                />
              </div>
            ) : null}

            {overview && nav === "business" ? (
              <div className="view-enter" key="business">
                <section className="metrics-grid">
                  <MetricCard label="营业收入" value={money(k.business_income)} delta={pk ? momDelta(k.business_income, pk.business_income, true) : null} help="各商业项目直接收入汇总" />
                  <MetricCard label="采购与开票" value={money(k.business_expense)} sub={`退款回流 ${money(k.business_refund)}`} delta={pk ? momDelta(k.business_expense, pk.business_expense, false) : null} help="商业采购与代开发票现金支出" />
                  <MetricCard label="买 U / 商业转出" value={money(k.business_p2p_out)} sub={`商业转账进 ${money(k.business_p2p_in)} · 费 ${money(k.business_fee)}`} help="USDT 购买与 P2P 往来（资产置换非纯费用）" />
                  <MetricCard label="内部自转划出" value={money(k.business_internal_out)} sub="商业→个人本人账户" help="已通过 owner 规则识别的本人左转右划转" />
                </section>
                <BusinessProjectsTable
                  projects={overview.business_projects}
                  selectedProject={bizSelectedProject}
                  onSelectProject={(proj) => setBizSelectedProject((cur) => (cur === proj ? "" : proj))}
                />
                <EventsTableCard
                  period={period}
                  lockedBook={bizSelectedProject || "business"}
                  title={bizSelectedProject ? `${bizSelectedProject} 流水` : "商业账本全部流水"}
                  desc="点击任意行查看原始订单/渠道证据链"
                  onOpenEvent={setSelectedEvent}
                />
              </div>
            ) : null}

            {nav === "ledger" ? (
              <div className="view-enter" key="ledger">
                <EventsTableCard
                  period={period}
                  initialFilters={ledgerFilters}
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
