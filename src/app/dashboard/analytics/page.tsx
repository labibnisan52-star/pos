"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { createClient } from "@/utils/supabase/client";
import { formatBDT, roundMoney } from "@/lib/calculations";
import { useTranslation } from "@/lib/i18n";

const LOCALE = "en" as const;
const DAY_MS = 86400000;

type Range = "today" | "7d" | "30d" | "custom";

interface Point {
  key: string;
  label: string;
  sales: number;
  orders: number;
}

interface Ranked {
  name: string;
  units: number;
  pct: number;
}

interface Result {
  units: number;
  points: Point[];
  products: Ranked[];
  categories: Ranked[];
  shopCategories: number;
}

const EMPTY: Result = { units: 0, points: [], products: [], categories: [], shopCategories: 0 };

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shortDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

function resolveRange(range: Range, customFrom: string, customTo: string) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "today") return { start: today, end: now };
  if (range === "7d") return { start: new Date(today.getTime() - 6 * DAY_MS), end: now };
  if (range === "30d") return { start: new Date(today.getTime() - 29 * DAY_MS), end: now };
  const f = customFrom ? new Date(`${customFrom}T00:00:00`) : today;
  const t = customTo ? new Date(`${customTo}T23:59:59.999`) : now;
  return f <= t ? { start: f, end: t } : { start: new Date(`${customTo}T00:00:00`), end: new Date(`${customFrom}T23:59:59.999`) };
}

function compactTaka(v: number) {
  if (Math.abs(v) >= 1000) return `৳${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`;
  return `৳${Math.round(v)}`;
}

function RankList({ items, empty }: { items: Ranked[]; empty: string }) {
  const max = items[0]?.units || 1;
  if (items.length === 0) return <p className="py-6 text-center text-sm text-gray-500">{empty}</p>;
  return (
    <ol className="space-y-3.5">
      {items.map((it, i) => (
        <li key={it.name} className="grid grid-cols-[20px_1fr] gap-x-3">
          <span className="pt-0.5 text-[12px] font-medium text-gray-400 tabular-nums">{i + 1}</span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-3">
              <span className="flex-1 truncate text-[13px] font-semibold text-gray-900">{it.name}</span>
              <span className="text-[13px] font-bold tabular-nums text-gray-900">{it.units}</span>
              <span className="w-10 text-right text-[12px] tabular-nums text-gray-500">{it.pct}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#f1eee8]">
              <div className="h-full rounded-full bg-[#c4552c]" style={{ width: `${Math.max(2, Math.round((it.units / max) * 100))}%` }} />
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function AnalyticsPage() {
  const { t } = useTranslation(LOCALE);
  const supabase = useMemo(() => createClient(), []);
  const [range, setRange] = useState<Range>("7d");
  const [customFrom, setCustomFrom] = useState(() => isoDay(new Date(Date.now() - 6 * DAY_MS)));
  const [customTo, setCustomTo] = useState(() => isoDay(new Date()));
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Result>(EMPTY);

  const { start, end } = useMemo(() => resolveRange(range, customFrom, customTo), [range, customFrom, customTo]);
  const byHour = range === "today" || (range === "custom" && isoDay(start) === isoDay(end));
  const rangeLabel = byHour ? shortDay(start) + " " + start.getFullYear() : `${shortDay(start)} – ${shortDay(end)} ${end.getFullYear()}`;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ordersRes, returnsRes, productsRes] = await Promise.all([
        supabase
          .from("orders")
          .select("id, created_at, subtotal, grand_total, total_amount, status")
          .gte("created_at", start.toISOString())
          .lte("created_at", end.toISOString())
          .order("created_at", { ascending: true }),
        supabase.from("sales_returns").select("*").gte("created_at", start.toISOString()).lte("created_at", end.toISOString()),
        supabase.from("products").select("category"),
      ]);

      // Empty buckets for every day (or hour) so the line has no gaps
      const buckets = new Map<string, Point>();
      if (byHour) {
        for (let h = 0; h < 24; h++) buckets.set(pad(h), { key: pad(h), label: `${pad(h)}:00`, sales: 0, orders: 0 });
      } else {
        for (let d = new Date(start.getFullYear(), start.getMonth(), start.getDate()); d <= end; d = new Date(d.getTime() + DAY_MS)) {
          const k = isoDay(d);
          if (!buckets.has(k)) buckets.set(k, { key: k, label: shortDay(d), sales: 0, orders: 0 });
        }
      }
      const keyOf = (iso: string) => {
        const d = new Date(iso);
        return byHour ? pad(d.getHours()) : isoDay(d);
      };

      const orders = (ordersRes.data || []).filter(
        (o) => o.status !== "Cancelled" && (Number(o.total_amount) > 0 || Number(o.subtotal) > 0)
      );
      for (const o of orders) {
        const total =
          o.grand_total !== null && (Number(o.grand_total) > 0 || Number(o.subtotal) > 0) ? Number(o.grand_total) : Number(o.total_amount) || 0;
        const b = buckets.get(keyOf(o.created_at));
        if (b) {
          b.sales = roundMoney(b.sales + total);
          b.orders += 1;
        }
      }
      for (const r of (returnsRes.data || []) as Array<{ created_at: string; refund_amount?: number; due_reduced?: number }>) {
        const b = buckets.get(keyOf(r.created_at));
        if (b) b.sales = roundMoney(b.sales - (Number(r.refund_amount) || 0) - (Number(r.due_reduced) || 0));
      }

      const productUnits = new Map<string, number>();
      const categoryUnits = new Map<string, number>();
      let units = 0;
      if (orders.length > 0) {
        const ids = orders.map((o) => o.id);
        const items: Array<{ quantity: number; products: unknown }> = [];
        for (let i = 0; i < ids.length; i += 200) {
          const { data: chunk } = await supabase
            .from("order_items")
            .select("quantity, products ( name, category )")
            .in("order_id", ids.slice(i, i + 200));
          items.push(...((chunk as typeof items) || []));
        }
        for (const it of items) {
          const prod = it.products as { name?: string; category?: string } | null;
          const q = Number(it.quantity) || 0;
          const name = prod?.name || t("an.unknownProduct");
          const cat = prod?.category?.trim() || t("an.uncategorized");
          units += q;
          productUnits.set(name, (productUnits.get(name) || 0) + q);
          categoryUnits.set(cat, (categoryUnits.get(cat) || 0) + q);
        }
      }
      const rank = (m: Map<string, number>, limit: number) =>
        Array.from(m.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([name, u]) => ({ name, units: u, pct: units > 0 ? Math.round((u / units) * 100) : 0 }));

      const shopCategories = new Set(
        ((productsRes.data || []) as Array<{ category: string | null }>).map((p) => p.category?.trim()).filter(Boolean)
      ).size;

      setData({
        units,
        points: Array.from(buckets.values()),
        products: rank(productUnits, 5),
        categories: rank(categoryUnits, 8),
        shopCategories,
      });
    } catch (err) {
      console.error("Failed loading analytics:", err);
      setData(EMPTY);
    } finally {
      setLoading(false);
    }
  }, [supabase, start, end, byHour, t]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  const best = data.products[0];
  const topCat = data.categories[0];
  const categoriesSold = data.categories.length;
  const tabs: { value: Range; label: string }[] = [
    { value: "today", label: t("an.today") },
    { value: "7d", label: t("an.days7") },
    { value: "30d", label: t("an.days30") },
    { value: "custom", label: t("an.custom") },
  ];
  const dash = loading ? "…" : "—";
  const tickEvery = data.points.length > 10 ? Math.ceil(data.points.length / 7) - 1 : 0;

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="mx-auto max-w-[1100px] space-y-4 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {/* Header */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h1 className="font-display text-[26px] font-bold leading-tight text-gray-900">{t("an.title")}</h1>
            <p className="mt-0.5 text-[13px] text-gray-500">
              {t("an.subtitle")} · {rangeLabel}
            </p>
          </div>
          <div className="flex flex-col items-stretch gap-2 lg:items-end">
            <div className="inline-flex self-start rounded-xl bg-[#ebe7e0] p-1 lg:self-auto">
              {tabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setRange(tab.value)}
                  className={`min-h-[34px] rounded-lg px-3.5 text-[13px] font-semibold ${
                    range === tab.value ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {range === "custom" && (
              <div className="flex items-center gap-2 text-[12px] text-gray-600">
                <label className="flex items-center gap-1.5">
                  {t("an.from")}
                  <input
                    type="date"
                    value={customFrom}
                    max={customTo}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="h-9 rounded-lg border border-[#e6e1d8] bg-white px-2 text-[13px] text-gray-900"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  {t("an.to")}
                  <input
                    type="date"
                    value={customTo}
                    min={customFrom}
                    max={isoDay(new Date())}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="h-9 rounded-lg border border-[#e6e1d8] bg-white px-2 text-[13px] text-gray-900"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-[#ebe7e0] bg-white lg:grid-cols-4">
          <div className="bg-[#fbeae2] px-5 py-4">
            <p className="text-[12px] font-medium text-[#9a3f1e]">{t("an.unitsSold")}</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-gray-900">{loading ? dash : data.units}</p>
            <p className="mt-1 text-[11px] text-[#9a3f1e]">{rangeLabel}</p>
          </div>
          <div className="border-l border-[#f0ece5] px-5 py-4">
            <p className="text-[12px] font-medium text-gray-600">{t("an.bestSeller")}</p>
            <p className="font-display mt-1 truncate text-xl font-bold text-gray-900 sm:text-2xl">{best && !loading ? best.name : dash}</p>
            <p className="mt-1 text-[11px] text-gray-500">{best && !loading ? t("an.unitsCount", { count: best.units }) : " "}</p>
          </div>
          <div className="border-t border-[#f0ece5] px-5 py-4 lg:border-l lg:border-t-0">
            <p className="text-[12px] font-medium text-gray-600">{t("an.topCategory")}</p>
            <p className="font-display mt-1 truncate text-xl font-bold text-gray-900 sm:text-2xl">{topCat && !loading ? topCat.name : dash}</p>
            <p className="mt-1 text-[11px] text-gray-500">{topCat && !loading ? t("an.pctOfUnits", { pct: topCat.pct }) : " "}</p>
          </div>
          <div className="border-l border-t border-[#f0ece5] px-5 py-4 lg:border-t-0">
            <p className="text-[12px] font-medium text-gray-600">{t("an.categoriesSold")}</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-gray-900">{loading ? dash : categoriesSold}</p>
            <p className="mt-1 text-[11px] text-gray-500">{data.shopCategories > 0 ? t("an.ofInShop", { total: data.shopCategories }) : " "}</p>
          </div>
        </div>

        {/* Sales chart */}
        <section className="rounded-2xl border border-[#ebe7e0] bg-white px-5 pb-4 pt-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-display text-[15px] font-bold text-gray-900">{byHour ? t("an.salesByHour") : t("an.salesByDay")}</h2>
            <span className="text-[12px] text-gray-500">{t("an.netSalesAxis")}</span>
          </div>
          <div className="h-[220px] sm:h-[240px]">
            {loading ? (
              <div className="flex h-full items-center justify-center text-sm text-gray-400">{t("an.loading")}</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.points} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#c4552c" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#c4552c" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#f0ece5" />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    interval={byHour ? 2 : tickEvery}
                    tick={{ fontSize: 11, fill: "#6b7280" }}
                    dy={6}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={52}
                    tick={{ fontSize: 11, fill: "#9ca3af" }}
                    tickFormatter={compactTaka}
                  />
                  <Tooltip
                    cursor={{ stroke: "#e2ddd4" }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const pt = payload[0].payload as Point;
                      return (
                        <div className="rounded-xl bg-gray-900 px-3 py-2 text-white shadow-lg">
                          <p className="text-[11px] text-gray-300">{pt.label}</p>
                          <p className="text-[13px] font-bold tabular-nums">
                            {t("an.netSales")}: ৳{formatBDT(pt.sales)}
                          </p>
                          <p className="text-[11px] text-gray-300">{t("an.orders", { count: pt.orders })}</p>
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    stroke="#c4552c"
                    strokeWidth={2.25}
                    fill="url(#salesFill)"
                    dot={false}
                    activeDot={{ r: 4, fill: "#c4552c", stroke: "#fff", strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {/* Rankings */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-[#ebe7e0] bg-white p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-display text-[15px] font-bold text-gray-900">{t("an.topProducts")}</h2>
              <span className="text-[12px] text-gray-500">{t("an.unitsShare")}</span>
            </div>
            {loading ? <p className="py-6 text-center text-sm text-gray-400">{t("an.loading")}</p> : <RankList items={data.products} empty={t("an.noSales")} />}
            <Link
              href="/dashboard/products"
              className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-gray-900 hover:text-[#c4552c]"
            >
              {t("an.seeAll")}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </section>

          <section className="rounded-2xl border border-[#ebe7e0] bg-white p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-display text-[15px] font-bold text-gray-900">{t("an.byCategory")}</h2>
              <span className="text-[12px] text-gray-500">{t("an.unitsCount", { count: data.units })}</span>
            </div>
            {loading ? <p className="py-6 text-center text-sm text-gray-400">{t("an.loading")}</p> : <RankList items={data.categories} empty={t("an.noSales")} />}
          </section>
        </div>
      </div>
    </div>
  );
}
