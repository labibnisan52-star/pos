"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  Calendar,
  ChevronRight,
  Package,
  Plus,
  ReceiptText,
  Search,
  Store,
  TrendingUp,
  Undo2,
  Wallet,
  Zap,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { calculateCartTotals, formatBDT, roundMoney } from "@/lib/calculations";
import AddExpenseModal from "@/components/AddExpenseModal";

/** UI language for this screen (the mockup is English; switch to "bn" for Bangla). */
const LOCALE = "en" as const;
const ACCENT = "#c4552c";

type Preset = "today" | "yesterday" | "7d" | "30d" | "date" | "range";

interface SoldRow {
  key: string;
  name: string;
  sub: string;
  qty: number;
  unitPrice: number;
  cost: number;
  profit: number;
  revenue: number;
}

interface DashData {
  grossSales: number;
  returnsValue: number;
  netSales: number;
  cogs: number;
  expensesTotal: number;
  netProfit: number;
  unitsSold: number;
  returnsCount: number;
  products: SoldRow[];
  expenses: Array<{ id: string; description: string; amount: number }>;
  duesTotal: number;
  dueCustomers: number;
  lowStock: number;
  outOfStock: number;
}

const taka = (n: number) => `৳${formatBDT(n)}`;
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
const pctText = (v: number) => `${v.toFixed(1)}%`;

function localDateStr(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function rangeFor(preset: Preset, day: string, from: string, to: string) {
  const today = new Date();
  let start = new Date(today);
  let end = new Date(today);
  if (preset === "yesterday") {
    start.setDate(start.getDate() - 1);
    end = new Date(start);
  } else if (preset === "7d") {
    start.setDate(start.getDate() - 6);
  } else if (preset === "30d") {
    start.setDate(start.getDate() - 29);
  } else if (preset === "date" && day) {
    start = new Date(`${day}T00:00:00`);
    end = new Date(`${day}T00:00:00`);
  } else if (preset === "range" && from && to) {
    start = new Date(`${from <= to ? from : to}T00:00:00`);
    end = new Date(`${from <= to ? to : from}T00:00:00`);
  }
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  return { start, end, startStr: localDateStr(start), endStr: localDateStr(end) };
}

async function loadDashboard(
  supabase: ReturnType<typeof createClient>,
  start: Date,
  end: Date,
  startStr: string,
  endStr: string
): Promise<DashData> {
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  const [summaryRes, ordersRes, expRes, returnsRes, duesRes, stockRes] = await Promise.all([
    supabase.rpc("get_summary", { _date_from: startIso, _date_to: endIso }),
    supabase
      .from("orders")
      .select("id, subtotal, discount_amount, discount, grand_total, total_amount, status")
      .gte("created_at", startIso)
      .lte("created_at", endIso),
    supabase.from("expenses").select("*").gte("expense_date", startStr).lte("expense_date", endStr),
    supabase.from("sales_returns").select("id", { count: "exact", head: true }).gte("created_at", startIso).lte("created_at", endIso),
    supabase.from("orders").select("customer_name, due_amount, status").gt("due_amount", 0),
    supabase.from("products").select("stock"),
  ]);

  if (summaryRes.error) throw summaryRes.error;
  const s = (summaryRes.data || {}) as Record<string, number>;

  // Products sold (net of each order's discount)
  const orders = (ordersRes.data || []).filter(
    (o) => o.status !== "Cancelled" && (Number(o.total_amount) > 0 || Number(o.subtotal) > 0)
  );
  const rows = new Map<string, SoldRow & { costPaisa: number; revPaisa: number }>();
  let unitsSold = 0;
  if (orders.length > 0) {
    const orderMap = new Map(orders.map((o) => [String(o.id), o]));
    const { data: items } = await supabase
      .from("order_items")
      .select("order_id, product_id, quantity, price, net_amount, unit_cost_price, variant_label")
      .in("order_id", orders.map((o) => o.id));
    const productIds = Array.from(new Set((items || []).map((i) => String(i.product_id || "")).filter(Boolean)));
    const { data: prods } = productIds.length
      ? await supabase.from("products").select("id, name, unit").in("id", productIds)
      : { data: [] as Array<{ id: string; name: string; unit: string | null }> };
    const prodMap = new Map((prods || []).map((p) => [String(p.id), p]));

    const byOrder = new Map<string, typeof items>();
    for (const it of items || []) {
      const k = String(it.order_id);
      byOrder.set(k, [...(byOrder.get(k) || []), it]);
    }
    for (const [oid, list] of byOrder) {
      const ord = orderMap.get(oid);
      const calc = calculateCartTotals({
        items: (list || []).map((it) => ({ unitPrice: Number(it.price) || 0, quantity: Number(it.quantity) || 0 })),
        discountType: "fixed",
        discountValue: Number(ord?.discount_amount ?? ord?.discount ?? 0) || 0,
      });
      (list || []).forEach((it, idx) => {
        const qty = Number(it.quantity) || 0;
        const saved = Number(it.net_amount);
        const revenue = Number.isFinite(saved) && saved > 0 ? saved : calc.items[idx]?.netAmount ?? 0;
        const cost = roundMoney((Number(it.unit_cost_price) || 0) * qty);
        const prod = prodMap.get(String(it.product_id || ""));
        const key = `${it.product_id}|${it.variant_label || ""}`;
        const cur = rows.get(key) ?? {
          key,
          name: prod?.name || "Product",
          sub: it.variant_label || (prod?.unit ? prod.unit : ""),
          qty: 0,
          unitPrice: 0,
          cost: 0,
          profit: 0,
          revenue: 0,
          costPaisa: 0,
          revPaisa: 0,
        };
        cur.qty += qty;
        cur.costPaisa += Math.round(cost * 100);
        cur.revPaisa += Math.round(revenue * 100);
        rows.set(key, cur);
        unitsSold += qty;
      });
    }
  }
  const products: SoldRow[] = Array.from(rows.values())
    .map((r) => ({
      ...r,
      revenue: r.revPaisa / 100,
      cost: r.costPaisa / 100,
      profit: (r.revPaisa - r.costPaisa) / 100,
      unitPrice: r.qty > 0 ? roundMoney(r.revPaisa / 100 / r.qty) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const expenses = ((expRes.data || []) as Array<{ id: string; description: string | null; category?: string | null; amount: number; status?: string | null }>)
    .filter((e) => (e.status ?? "active") !== "void")
    .map((e) => ({ id: String(e.id), description: e.description || e.category || "—", amount: Number(e.amount) || 0 }));

  const dues = (duesRes.data || []).filter((o) => o.status !== "Refunded" && o.status !== "Cancelled");
  const duesTotal = roundMoney(dues.reduce((sum, o) => sum + (Number(o.due_amount) || 0), 0));
  const dueCustomers = new Set(dues.map((o) => String(o.customer_name || "").trim().toLowerCase())).size;

  const stocks = (stockRes.data || []).map((p) => Number(p.stock) || 0);

  return {
    grossSales: Number(s.gross_sales) || 0,
    returnsValue: Number(s.returns_selling_value) || 0,
    netSales: Number(s.net_sales) || 0,
    cogs: Number(s.cogs) || 0,
    expensesTotal: Number(s.total_expenses) || 0,
    netProfit: Number(s.net_profit) || 0,
    unitsSold,
    returnsCount: returnsRes.count ?? 0,
    products,
    expenses,
    duesTotal,
    dueCustomers,
    lowStock: stocks.filter((n) => n > 0 && n <= 5).length,
    outOfStock: stocks.filter((n) => n <= 0).length,
  };
}

/* ─────────────────────────── small UI pieces ─────────────────────────── */

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`bg-white rounded-2xl border border-[#ebe7e0] ${className}`}>{children}</section>;
}

function CardLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-0.5 text-xs font-semibold text-gray-800 hover:text-black whitespace-nowrap">
      {children}
      <ChevronRight className="w-3.5 h-3.5" />
    </Link>
  );
}

function IconChip({ children, tone }: { children: React.ReactNode; tone: "green" | "red" | "amber" | "orange" | "gray" }) {
  const cls = {
    green: "bg-[#e7f3ea] text-[#2f7d4f]",
    red: "bg-[#fbe7e4] text-[#c0473a]",
    amber: "bg-[#fbf0dc] text-[#b07418]",
    orange: "bg-[#fbeae2] text-[#c4552c]",
    gray: "bg-[#f1efea] text-gray-700",
  }[tone];
  return <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${cls}`}>{children}</span>;
}

function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`block rounded-md bg-gray-200/70 animate-pulse ${className}`} />;
}

/* ─────────────────────────── page ─────────────────────────── */

export default function DashboardPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { role } = useAuth();
  const { t } = useTranslation(LOCALE);
  const tk = (k: string) => t(k as TranslationKey);

  const todayStr = localDateStr(new Date());
  const [preset, setPreset] = useState<Preset>("today");
  const [mode, setMode] = useState<"date" | "range">("date");
  const [day, setDay] = useState(todayStr);
  const [from, setFrom] = useState(todayStr);
  const [to, setTo] = useState(todayStr);
  const [nonce, setNonce] = useState(0);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const range = useMemo(() => rangeFor(preset, day, from, to), [preset, day, from, to]);
  const key = `${range.startStr}|${range.endStr}|${nonce}`;
  const [state, setState] = useState<{ key: string; data: DashData | null; error: string | null }>({
    key: "",
    data: null,
    error: null,
  });

  useEffect(() => {
    let alive = true;
    loadDashboard(supabase, range.start, range.end, range.startStr, range.endStr)
      .then((data) => alive && setState({ key, data, error: null }))
      .catch(() => alive && setState((prev) => ({ key, data: prev.data, error: "loadError" })));
    return () => {
      alive = false;
    };
  }, [supabase, range, key]);

  useEffect(() => {
    if (!bellOpen) return;
    const close = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [bellOpen]);

  const d = state.data;
  const loading = state.key !== key;
  const reload = () => setNonce((n) => n + 1);

  const hour = new Date().getHours();
  const name = role === "salesman" ? t("home.roleSalesman") : t("home.roleOwner");
  const greeting = t(hour < 12 ? "home.greetingMorning" : hour < 17 ? "home.greetingAfternoon" : "home.greetingEvening", { name });

  const presetSuffix = preset === "today" ? "Today" : preset === "yesterday" ? "Yesterday" : preset === "7d" ? "7" : preset === "30d" ? "30" : "Custom";
  const periodLabel =
    preset === "today" ? t("home.today") : preset === "yesterday" ? t("home.yesterday") : preset === "7d" ? t("home.days7") : preset === "30d" ? t("home.days30") : t("home.custom");

  const netSales = d?.netSales ?? 0;
  const costPct = pct(d?.cogs ?? 0, netSales);
  const expPct = pct(d?.expensesTotal ?? 0, netSales);
  const profitPct = netSales > 0 ? ((d?.netProfit ?? 0) / netSales) * 100 : 0;
  const alerts = (d?.lowStock ?? 0) + (d?.outOfStock ?? 0) + (d?.dueCustomers ?? 0);

  const totals = useMemo(() => {
    const list = d?.products ?? [];
    const sum = (f: (r: SoldRow) => number) => list.reduce((a, r) => a + Math.round(f(r) * 100), 0) / 100;
    return { qty: list.reduce((a, r) => a + r.qty, 0), cost: sum((r) => r.cost), profit: sum((r) => r.profit), revenue: sum((r) => r.revenue) };
  }, [d]);

  const money = (v: number | undefined) => (d ? taka(v ?? 0) : null);
  const units = (n: number) => t(n === 1 ? "home.unitOne" : "home.unitMany", { count: n });
  const productsCount = (n: number) => t(n === 1 ? "home.productOne" : "home.productMany", { count: n });

  const tabs: Array<{ id: Preset; label: string }> = [
    { id: "today", label: t("home.today") },
    { id: "yesterday", label: t("home.yesterday") },
    { id: "7d", label: t("home.days7") },
    { id: "30d", label: t("home.days30") },
  ];

  const submitSearch = (target: "products" | "history") => {
    const q = search.trim();
    if (!q) return;
    router.push(target === "products" ? `/dashboard/products?q=${encodeURIComponent(q)}` : `/dashboard/history?q=${encodeURIComponent(q)}`);
  };

  const dayChip = new Date(`${preset === "date" ? day : range.endStr}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-4 sm:space-y-5">
        {/* ── Header ── */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs sm:text-[13px] text-gray-500">{greeting}</p>
            <h1 className="font-display text-[28px] sm:text-[32px] font-bold text-gray-900 leading-tight">{t("home.title")}</h1>
          </div>

          {/* Mobile date chip */}
          <label className="md:hidden relative inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white border border-[#ebe7e0] text-xs font-bold text-gray-900 shrink-0 mt-1">
            <Calendar className="w-4 h-4" />
            {dayChip}
            <input
              type="date"
              aria-label={t("home.date")}
              max={todayStr}
              value={preset === "date" ? day : range.endStr}
              onChange={(e) => {
                if (!e.target.value) return;
                setDay(e.target.value);
                setMode("date");
                setPreset(e.target.value === todayStr ? "today" : "date");
              }}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
          </label>

          {/* Desktop actions */}
          <div className="hidden md:flex items-center gap-2.5 mt-2">
            <div className="relative">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitSearch("products");
                }}
              >
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
                  placeholder={t("home.searchPlaceholder")}
                  className="h-10 w-56 lg:w-64 pl-9 pr-3 rounded-xl bg-white border border-[#ebe7e0] text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400"
                />
              </form>
              {searchOpen && search.trim() && (
                <div className="absolute right-0 mt-1.5 w-full min-w-[240px] rounded-xl bg-white border border-[#ebe7e0] shadow-lg py-1 z-20">
                  <button type="button" onMouseDown={() => submitSearch("products")} className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center gap-2">
                    <Package className="w-4 h-4 text-gray-400" />
                    {t("home.searchProducts", { q: search.trim() })}
                  </button>
                  <button type="button" onMouseDown={() => submitSearch("history")} className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center gap-2">
                    <ReceiptText className="w-4 h-4 text-gray-400" />
                    {t("home.searchSales", { q: search.trim() })}
                  </button>
                </div>
              )}
            </div>

            <div className="relative" ref={bellRef}>
              <button
                type="button"
                aria-label={t("home.notifications")}
                onClick={() => setBellOpen((v) => !v)}
                className="relative h-10 w-10 rounded-xl bg-white border border-[#ebe7e0] flex items-center justify-center text-gray-700 hover:bg-gray-50"
              >
                <Bell className="w-4 h-4" />
                {alerts > 0 && <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full" style={{ background: ACCENT }} />}
              </button>
              {bellOpen && (
                <div className="absolute right-0 mt-1.5 w-72 rounded-xl bg-white border border-[#ebe7e0] shadow-lg p-2 z-20 text-sm">
                  <p className="px-2 pt-1 pb-2 text-xs font-bold text-gray-500">{t("home.notifications")}</p>
                  {alerts === 0 && <p className="px-2 pb-2 text-gray-600">{t("home.noAlerts")}</p>}
                  {(d?.outOfStock ?? 0) > 0 && (
                    <Link href="/dashboard/products?status=Out%20of%20Stock" className="block px-2 py-2 rounded-lg hover:bg-gray-50">
                      {t("home.outOfStock", { count: d!.outOfStock })}
                    </Link>
                  )}
                  {(d?.lowStock ?? 0) > 0 && (
                    <Link href="/dashboard/products?status=Low%20Stock" className="block px-2 py-2 rounded-lg hover:bg-gray-50">
                      {t("home.lowStock", { count: d!.lowStock })}
                    </Link>
                  )}
                  {(d?.dueCustomers ?? 0) > 0 && (
                    <Link href="/dashboard/dues" className="block px-2 py-2 rounded-lg hover:bg-gray-50">
                      {t("home.duesAlert", { count: d!.dueCustomers })}
                    </Link>
                  )}
                </div>
              )}
            </div>

            <Link
              href="/dashboard/pos"
              className="h-10 px-4 rounded-xl text-white text-sm font-bold inline-flex items-center gap-2 shadow-sm hover:brightness-95"
              style={{ background: ACCENT }}
            >
              <Store className="w-4 h-4" />
              {t("home.openPos")}
            </Link>
          </div>
        </div>

        {/* ── Period controls ── */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid grid-cols-4 md:inline-flex w-full md:w-auto bg-[#ebe7e0]/70 rounded-xl p-1 gap-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPreset(tab.id)}
                className={`h-9 px-3 md:px-4 rounded-lg text-xs font-bold transition-colors ${
                  preset === tab.id ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="hidden md:flex items-center gap-2 bg-white border border-[#ebe7e0] rounded-xl p-1 pl-3">
            <Calendar className="w-4 h-4 text-gray-500" />
            <div className="inline-flex bg-[#f1efea] rounded-lg p-0.5">
              {(["date", "range"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    if (m === "range") setPreset("range");
                  }}
                  className={`h-8 px-3 rounded-md text-xs font-bold ${mode === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"}`}
                >
                  {m === "date" ? t("home.date") : t("home.range")}
                </button>
              ))}
            </div>
            {mode === "date" ? (
              <input
                type="date"
                max={todayStr}
                value={preset === "date" ? day : range.endStr}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setDay(e.target.value);
                  setPreset(e.target.value === todayStr ? "today" : "date");
                }}
                className="h-8 px-2 rounded-lg border border-[#ebe7e0] text-xs font-semibold text-gray-900"
              />
            ) : (
              <div className="flex items-center gap-1.5">
                <input type="date" max={todayStr} value={from} onChange={(e) => { setFrom(e.target.value); setPreset("range"); }} className="h-8 px-2 rounded-lg border border-[#ebe7e0] text-xs font-semibold" />
                <span className="text-gray-400 text-xs">–</span>
                <input type="date" max={todayStr} value={to} onChange={(e) => { setTo(e.target.value); setPreset("range"); }} className="h-8 px-2 rounded-lg border border-[#ebe7e0] text-xs font-semibold" />
              </div>
            )}
          </div>
        </div>

        {state.error && (
          <div className="rounded-xl bg-red-50 border border-red-100 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3">
            <span>{tk(`home.${state.error}`)}</span>
            <button type="button" onClick={reload} className="h-8 px-3 rounded-lg bg-white border border-red-200 text-xs font-bold">
              {t("home.retry")}
            </button>
          </div>
        )}

        {/* ── Mobile hero ── */}
        <div className="md:hidden space-y-3">
          <div className="rounded-2xl border border-[#f3cdbd] bg-[#fbeae2] p-5">
            <p className="text-xs font-semibold text-[#9a3f1e]">{preset === "today" ? t("home.netSalesToday") : `${t("home.netSales")} · ${periodLabel}`}</p>
            <p className="font-display text-[34px] font-bold text-gray-900 mt-1 leading-tight">{money(d?.netSales) ?? <Skeleton className="h-9 w-40" />}</p>
            <p className="text-xs text-[#9a3f1e] mt-1">{d ? t("home.unitsSold", { units: units(d.unitsSold) }) : ""}</p>
            <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-[#f0c7b6]">
              <div>
                <p className="text-xs text-[#9a3f1e]">{t("home.netProfit")}</p>
                <p className={`font-display text-xl font-bold ${d && d.netProfit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{money(d?.netProfit) ?? "—"}</p>
              </div>
              <div>
                <p className="text-xs text-[#9a3f1e]">{t("home.margin")}</p>
                <p className="font-display text-xl font-bold text-gray-900">{d ? pctText(profitPct) : "—"}</p>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Card className="p-4">
              <IconChip tone="red"><Undo2 className="w-4 h-4" /></IconChip>
              <p className="text-xs text-gray-500 mt-3">{t("home.returns")}</p>
              <p className="font-display text-xl font-bold text-gray-900">{money(d?.returnsValue) ?? "—"}</p>
            </Card>
            <Link href="/dashboard/dues" className="block">
              <Card className="p-4 h-full">
                <div className="flex items-start justify-between">
                  <IconChip tone="amber"><Wallet className="w-4 h-4" /></IconChip>
                  <ChevronRight className="w-4 h-4 text-gray-400" />
                </div>
                <p className="text-xs text-gray-500 mt-3">{t("home.duesToCollect")}</p>
                <p className="font-display text-xl font-bold text-gray-900">{money(d?.duesTotal) ?? "—"}</p>
              </Card>
            </Link>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[
              { href: "/dashboard/pos", label: t("home.newSale"), icon: <Plus className="w-4 h-4" />, tone: "orange" as const },
              { onClick: () => setExpenseOpen(true), label: t("home.expenseShort"), icon: <ReceiptText className="w-4 h-4" />, tone: "gray" as const },
              { href: "/dashboard/returns", label: t("home.returnShort"), icon: <Undo2 className="w-4 h-4" />, tone: "gray" as const },
              { href: "/quick-add", label: t("home.quickAdd"), icon: <Zap className="w-4 h-4" />, tone: "gray" as const },
            ].map((a) => {
              const inner = (
                <Card className="h-full py-3 flex flex-col items-center gap-2 active:scale-95 transition-transform">
                  <IconChip tone={a.tone}>{a.icon}</IconChip>
                  <span className="text-[11px] font-bold text-gray-800 text-center leading-tight">{a.label}</span>
                </Card>
              );
              return a.href ? (
                <Link key={a.label} href={a.href}>{inner}</Link>
              ) : (
                <button key={a.label} type="button" onClick={a.onClick} className="text-left">{inner}</button>
              );
            })}
          </div>
        </div>

        {/* ── Desktop KPI cards ── */}
        <div className="hidden md:grid grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-[#f3cdbd] bg-[#fbeae2] p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-[#9a3f1e]">{t("home.netSales")}</p>
              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold text-white" style={{ background: ACCENT }}>{periodLabel}</span>
            </div>
            <p className="font-display text-[30px] font-bold text-gray-900 mt-3 leading-tight">{money(d?.netSales) ?? <Skeleton className="h-8 w-36" />}</p>
            <p className="text-xs text-[#9a3f1e] mt-3">{d ? t("home.grossLine", { units: units(d.unitsSold), amount: taka(d.grossSales) }) : ""}</p>
          </div>
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-600">{t("home.netProfit")}</p>
              <IconChip tone="green"><TrendingUp className="w-4 h-4" /></IconChip>
            </div>
            <p className={`font-display text-[30px] font-bold mt-1.5 leading-tight ${d && d.netProfit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{money(d?.netProfit) ?? <Skeleton className="h-8 w-32" />}</p>
            <p className="text-xs text-gray-500 mt-3">{d ? t("home.marginLine", { pct: pctText(profitPct) }) : ""}</p>
          </Card>
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-600">{t("home.returns")}</p>
              <IconChip tone="red"><Undo2 className="w-4 h-4" /></IconChip>
            </div>
            <p className="font-display text-[30px] font-bold text-gray-900 mt-1.5 leading-tight">{money(d?.returnsValue) ?? <Skeleton className="h-8 w-28" />}</p>
            <p className="text-xs text-gray-500 mt-3">{d ? (d.returnsCount > 0 ? t("home.returnsCount", { count: d.returnsCount }) : t("home.noReturns")) : ""}</p>
          </Card>
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-600">{t("home.outstandingDues")}</p>
              <IconChip tone="amber"><Wallet className="w-4 h-4" /></IconChip>
            </div>
            <p className="font-display text-[30px] font-bold text-gray-900 mt-1.5 leading-tight">{money(d?.duesTotal) ?? <Skeleton className="h-8 w-28" />}</p>
            <Link href="/dashboard/dues" className="mt-3 inline-flex items-center gap-0.5 text-xs font-bold text-[#a0611a] hover:underline">
              {t("home.viewDues")}
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </Card>
        </div>

        {/* ── Main grid ── */}
        <div className={`grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 sm:gap-5 transition-opacity ${loading && d ? "opacity-60" : ""}`}>
          <div className="space-y-4 sm:space-y-5 min-w-0">
            {/* Where sales went */}
            <Card className="p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-lg font-bold text-gray-900">{tk(`home.where${presetSuffix}`)}</h2>
                <span className="hidden md:inline"><CardLink href="/dashboard/accounting">{t("home.fullReport")}</CardLink></span>
              </div>
              <div className="mt-4 flex h-2.5 rounded-full overflow-hidden bg-gray-100 gap-0.5">
                {netSales > 0 && (
                  <>
                    <span className="h-full bg-[#3a3f47]" style={{ width: `${Math.min(100, costPct)}%` }} />
                    <span className="h-full bg-[#cfd3d8]" style={{ width: `${Math.max(0, Math.min(100 - costPct, expPct))}%` }} />
                    <span className="h-full bg-[#4c9a64]" style={{ width: `${Math.max(0, profitPct)}%` }} />
                  </>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-600">
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#3a3f47]" /><span className="hidden md:inline">{t("home.costOfGoods")}</span><span className="md:hidden">{t("home.cost")}</span> {pctText(costPct)}</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#cfd3d8]" />{t("home.expenses")} {pctText(expPct)}</span>
                <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-[#4c9a64]" /><span className="hidden md:inline">{t("home.netProfit")}</span><span className="md:hidden">{t("home.profit")}</span> {pctText(profitPct)}</span>
              </div>
              <dl className="mt-4 divide-y divide-[#f1efea] text-sm">
                {[
                  { label: t("home.grossSalesAfter"), mobile: t("home.grossSales"), v: money(d?.grossSales) },
                  { label: t("home.returns"), v: d ? `− ${taka(d.returnsValue)}` : null },
                  { label: t("home.netSales"), v: money(d?.netSales), strong: true },
                  { label: t("home.cogs"), mobile: t("home.costOfGoods"), v: d ? `− ${taka(d.cogs)}` : null },
                  { label: t("home.operatingExpenses"), mobile: t("home.expenses"), v: d ? `− ${taka(d.expensesTotal)}` : null },
                ].map((r) => (
                  <div key={r.label} className="flex items-center justify-between py-3">
                    <dt className={r.strong ? "font-bold text-gray-900" : "text-gray-600"}>
                      {r.mobile ? (
                        <>
                          <span className="hidden md:inline">{r.label}</span>
                          <span className="md:hidden">{r.mobile}</span>
                        </>
                      ) : (
                        r.label
                      )}
                    </dt>
                    <dd className={`tabular-nums ${r.strong ? "font-bold text-gray-900" : "font-semibold text-gray-800"}`}>{r.v ?? <Skeleton className="h-4 w-20" />}</dd>
                  </div>
                ))}
              </dl>
              <div className={`mt-2 rounded-xl px-4 py-3.5 flex items-center justify-between ${d && d.netProfit < 0 ? "bg-red-50" : "bg-[#e7f3ea]"}`}>
                <span className={`font-semibold ${d && d.netProfit < 0 ? "text-red-800" : "text-[#245c3b]"}`}>{t("home.netProfit")}</span>
                <span className={`font-display text-lg font-bold tabular-nums ${d && d.netProfit < 0 ? "text-red-700" : "text-[#245c3b]"}`}>{money(d?.netProfit) ?? "—"}</span>
              </div>
            </Card>

            {/* Products sold */}
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-gray-900">{tk(`home.sold${presetSuffix}`)}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">{d ? t("home.soldSummary", { products: productsCount(d.products.length), units: units(d.unitsSold) }) : ""}</p>
                </div>
                <CardLink href="/dashboard/history">
                  <span className="hidden md:inline">{t("home.salesHistory")}</span>
                  <span className="md:hidden">{t("home.history")}</span>
                </CardLink>
              </div>
              {d && d.products.length === 0 ? (
                <p className="mt-6 mb-2 text-center text-sm text-gray-500">{t("home.noSales")}</p>
              ) : (
                <div className="mt-4 overflow-x-auto -mx-5 px-5">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="bg-[#f6f4f0] text-[11px] font-bold text-gray-500">
                        <th className="text-left px-3 py-2.5 rounded-l-lg">{t("home.product")}</th>
                        <th className="text-right px-3 py-2.5">{t("home.qty")}</th>
                        <th className="text-right px-3 py-2.5">{t("home.unitPrice")}</th>
                        <th className="text-right px-3 py-2.5">{t("home.cost")}</th>
                        <th className="text-right px-3 py-2.5">{t("home.profit")}</th>
                        <th className="text-right px-3 py-2.5 rounded-r-lg">{t("home.revenue")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1efea]">
                      {!d &&
                        [0, 1].map((i) => (
                          <tr key={i}>
                            <td className="px-3 py-3" colSpan={6}><Skeleton className="h-8 w-full" /></td>
                          </tr>
                        ))}
                      {d?.products.map((r) => (
                        <tr key={r.key}>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-3">
                              <span className="w-9 h-9 rounded-lg bg-[#f1efea] flex items-center justify-center shrink-0">
                                <Package className="w-4 h-4 text-gray-500" />
                              </span>
                              <div className="min-w-0">
                                <p className="font-bold text-gray-900 truncate max-w-[200px]">{r.name}</p>
                                {r.sub && <p className="text-[11px] text-gray-500">{t("home.perUnit", { unit: r.sub })}</p>}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right tabular-nums">{r.qty}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{taka(r.unitPrice)}</td>
                          <td className="px-3 py-3 text-right tabular-nums text-gray-700">{taka(r.cost)}</td>
                          <td className={`px-3 py-3 text-right tabular-nums font-semibold ${r.profit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{taka(r.profit)}</td>
                          <td className="px-3 py-3 text-right tabular-nums font-semibold">{taka(r.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                    {d && d.products.length > 0 && (
                      <tfoot>
                        <tr className="border-t border-[#ebe7e0] font-bold">
                          <td className="px-3 py-3">{t("home.total")}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{totals.qty}</td>
                          <td className="px-3 py-3 text-right text-gray-400">—</td>
                          <td className="px-3 py-3 text-right tabular-nums">{taka(totals.cost)}</td>
                          <td className={`px-3 py-3 text-right tabular-nums ${totals.profit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{taka(totals.profit)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{taka(totals.revenue)}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </Card>
          </div>

          {/* Right column */}
          <div className="space-y-4 sm:space-y-5 min-w-0">
            <Card className="p-5 hidden md:block">
              <h2 className="font-display text-lg font-bold text-gray-900">{t("home.quickActions")}</h2>
              <div className="grid grid-cols-2 gap-3 mt-4">
                {[
                  { href: "/dashboard/pos", label: t("home.newSale"), icon: <Plus className="w-4 h-4" />, tone: "orange" as const },
                  { href: "/dashboard/products?add=1", label: t("home.addProduct"), icon: <Package className="w-4 h-4" />, tone: "gray" as const },
                  { onClick: () => setExpenseOpen(true), label: t("home.addExpense"), icon: <ReceiptText className="w-4 h-4" />, tone: "gray" as const },
                  { href: "/dashboard/returns", label: t("home.recordReturn"), icon: <Undo2 className="w-4 h-4" />, tone: "gray" as const },
                ].map((a) => {
                  const inner = (
                    <span className="flex flex-col items-start gap-3 h-full rounded-xl bg-[#f6f4f0] hover:bg-[#efebe4] p-3.5 transition-colors">
                      <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${a.tone === "orange" ? "bg-[#fbeae2] text-[#c4552c]" : "bg-white text-gray-700"}`}>{a.icon}</span>
                      <span className="text-sm font-bold text-gray-900">{a.label}</span>
                    </span>
                  );
                  return a.href ? (
                    <Link key={a.label} href={a.href}>{inner}</Link>
                  ) : (
                    <button key={a.label} type="button" onClick={a.onClick} className="text-left">{inner}</button>
                  );
                })}
              </div>
            </Card>

            {/* Expenses */}
            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-gray-900">{t("home.expenses")}</h2>
                <span className="font-display text-lg font-bold tabular-nums">{d ? taka(d.expenses.reduce((a, e) => a + Math.round(e.amount * 100), 0) / 100) : "—"}</span>
              </div>
              {d && d.expenses.length > 0 ? (
                <div className="mt-3">
                  <ul className="divide-y divide-[#f1efea] text-sm">
                    {d.expenses.slice(0, 6).map((e) => (
                      <li key={e.id} className="flex items-center justify-between py-2.5 gap-3">
                        <span className="text-gray-700 truncate">{e.description}</span>
                        <span className="font-semibold tabular-nums shrink-0">{taka(e.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={() => setExpenseOpen(true)} className="mt-3 h-9 px-3 rounded-lg bg-gray-900 text-white text-xs font-bold inline-flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" />
                    {t("home.addExpense")}
                  </button>
                </div>
              ) : (
                <>
                  <div className="hidden md:flex mt-4 rounded-xl border border-dashed border-[#dcd6cc] px-4 py-6 flex-col items-center text-center">
                    <span className="w-10 h-10 rounded-full bg-[#f1efea] flex items-center justify-center">
                      <ReceiptText className="w-4 h-4 text-gray-500" />
                    </span>
                    <p className="mt-3 text-sm text-gray-700">{preset === "today" ? t("home.noExpensesToday") : t("home.noExpenses")}</p>
                    <p className="text-sm text-gray-700">{t("home.noExpensesHint")}</p>
                    <button type="button" onClick={() => setExpenseOpen(true)} className="mt-4 h-10 px-4 rounded-xl bg-gray-900 text-white text-sm font-bold inline-flex items-center gap-1.5">
                      <Plus className="w-4 h-4" />
                      {t("home.addExpense")}
                    </button>
                  </div>
                  <div className="md:hidden mt-3 rounded-xl border border-dashed border-[#dcd6cc] p-3 flex items-center gap-3">
                    <p className="text-xs text-gray-600 flex-1">{t("home.noExpensesMobile")}</p>
                    <button type="button" aria-label={t("home.addExpense")} onClick={() => setExpenseOpen(true)} className="w-10 h-10 rounded-xl bg-gray-900 text-white flex items-center justify-center shrink-0">
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </Card>

            {/* Customer dues */}
            <Card className="p-5 hidden md:block">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-gray-900">{t("home.customerDues")}</h2>
                {d && d.duesTotal <= 0 && <span className="px-2 py-0.5 rounded-md bg-[#e7f3ea] text-[11px] font-bold text-[#2f7d4f]">{t("home.allClear")}</span>}
              </div>
              <p className="mt-2 text-sm text-gray-600">
                {d ? (d.duesTotal > 0 ? t("home.duesSummary", { count: d.dueCustomers, amount: taka(d.duesTotal) }) : t("home.noDues")) : ""}
              </p>
              <div className="mt-4">
                <CardLink href="/dashboard/dues">{t("home.openDuesLedger")}</CardLink>
              </div>
            </Card>
          </div>
        </div>
      </div>

      <AddExpenseModal isOpen={expenseOpen} onClose={() => setExpenseOpen(false)} onSuccess={reload} />
    </div>
  );
}
