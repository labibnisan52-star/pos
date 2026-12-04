"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { ChevronDown, MoreHorizontal, Package, Plus, Search, ShoppingCart, SlidersHorizontal, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { calculateLineTotal, formatBDT, parseNumericInput, roundMoney } from "@/lib/calculations";
import { useTranslation, type TranslationKey } from "@/lib/i18n";

const LOCALE = "en" as const;
const PAGE_SIZE = 30;

type PurchaseOrder = {
  id: string;
  created_at: string;
  product_id?: string | null;
  supplier_name: string;
  product_name: string;
  quantity: number;
  cost_bdt?: number | null;
  total_cost: number;
  payment_method: string;
  status: string;
};

type Product = {
  id: string;
  name: string;
  stock: number;
};

type TimeRange = "all" | "today" | "7d" | "30d" | "month";

const TIME_OPTIONS: { value: TimeRange; key: TranslationKey }[] = [
  { value: "all", key: "pur.allTime" },
  { value: "today", key: "pur.today" },
  { value: "7d", key: "pur.last7" },
  { value: "30d", key: "pur.last30" },
  { value: "month", key: "pur.thisMonth" },
];

/** Payment values stay as stored in the DB; only the label is translated. */
const PAYMENT_OPTIONS: { value: string; key: TranslationKey }[] = [
  { value: "Cash", key: "pur.payCash" },
  { value: "Bank Transfer", key: "pur.payBank" },
  { value: "Mobile", key: "pur.payMobile" },
  { value: "Credit", key: "pur.payCredit" },
];

function rangeStart(range: TimeRange): number | null {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  switch (range) {
    case "today":
      return startOfToday;
    case "7d":
      return startOfToday - 6 * 86400000;
    case "30d":
      return startOfToday - 29 * 86400000;
    case "month":
      return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    default:
      return null;
  }
}

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
}

function unitCostOf(po: PurchaseOrder) {
  const c = Number(po.cost_bdt);
  if (Number.isFinite(c) && c > 0) return c;
  const q = Number(po.quantity) || 0;
  return q > 0 ? roundMoney((Number(po.total_cost) || 0) / q) : 0;
}

const selectClass =
  "h-10 appearance-none rounded-xl border border-[#e6e1d8] bg-white pl-3 pr-8 text-[13px] font-medium text-gray-800 outline-none focus:border-[#c4552c]";
const fieldClass =
  "w-full min-h-[46px] bg-[#f6f4f0] border border-transparent rounded-xl px-4 py-2.5 text-sm text-gray-900 focus:outline-none focus:border-[#c4552c] focus:bg-white";

function Select({
  value,
  onChange,
  children,
  label,
  className = "",
}: {
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${selectClass} w-full`}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
    </div>
  );
}

function RowMenu({ productId, label, openLabel }: { productId?: string | null; label: string; openLabel: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (!productId) return <span className="inline-block h-8 w-8" />;
  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-[#f6f4f0] hover:text-gray-900"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-20 w-40 overflow-hidden rounded-xl border border-[#ebe7e0] bg-white py-1 shadow-lg">
          <Link
            href={`/dashboard/products/${productId}`}
            className="block px-3.5 py-2 text-[13px] font-medium text-gray-800 hover:bg-[#f6f4f0]"
          >
            {openLabel}
          </Link>
        </div>
      )}
    </div>
  );
}

export default function PurchasesPage() {
  const { t } = useTranslation(LOCALE);
  const supabase = useMemo(() => createClient(), []);
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [timeRange, setTimeRange] = useState<TimeRange>("all");
  const [showFilters, setShowFilters] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [saving, setSaving] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitCost, setUnitCost] = useState("");
  const [supplier, setSupplier] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [poRes, prodRes] = await Promise.all([
      supabase.from("purchase_orders").select("*").order("created_at", { ascending: false }),
      supabase.from("products").select("id, name, stock").order("name"),
    ]);

    if (poRes.data) {
      setPurchases(
        (poRes.data as PurchaseOrder[]).filter((po) => po.product_id !== null && (Number(po.quantity) || 0) > 0)
      );
    }
    if (prodRes.data) setProducts(prodRes.data);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void fetchData(), 0);
    return () => clearTimeout(id);
  }, [fetchData]);

  const previewTotalCost = useMemo(() => calculateLineTotal(unitCost, quantity), [unitCost, quantity]);

  const handleLogPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductId || !quantity || !unitCost || saving) return;

    const product = products.find((p) => p.id === selectedProductId);
    if (!product) return;

    const qtyNum = Math.max(1, parseInt(quantity, 10) || 1);
    const parsedUnitCost = roundMoney(parseNumericInput(unitCost).value);
    const totalCost = calculateLineTotal(parsedUnitCost, qtyNum);

    setSaving(true);
    try {
      const { error: insertError } = await supabase.from("purchase_orders").insert([
        {
          supplier_name: supplier.trim() || "Direct Supplier",
          product_id: selectedProductId,
          product_name: product.name,
          quantity: qtyNum,
          remaining_quantity: qtyNum,
          cost_bdt: parsedUnitCost,
          total_cost: totalCost,
          payment_method: paymentMethod,
          status: "Received",
        },
      ]);

      if (!insertError) {
        const productUpdate: Record<string, number> = {
          stock: (Number(product.stock) || 0) + qtyNum,
        };
        if (parsedUnitCost > 0) {
          productUpdate.cost_price = parsedUnitCost;
        }
        await supabase.from("products").update(productUpdate).eq("id", selectedProductId);

        setSelectedProductId("");
        setQuantity("1");
        setUnitCost("");
        setSupplier("");
        setShowModal(false);
        fetchData();
      } else {
        alert(t("pur.saveFailed", { error: insertError.message }));
      }
    } finally {
      setSaving(false);
    }
  };

  const supplierName = useCallback((po: PurchaseOrder) => po.supplier_name?.trim() || t("pur.directSupplier"), [t]);

  const suppliers = useMemo(
    () => Array.from(new Set(purchases.map(supplierName))).sort((a, b) => a.localeCompare(b)),
    [purchases, supplierName]
  );

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = rangeStart(timeRange);
    return purchases.filter((po) => {
      if (supplierFilter && supplierName(po) !== supplierFilter) return false;
      if (from !== null && new Date(po.created_at).getTime() < from) return false;
      if (!q) return true;
      return po.product_name?.toLowerCase().includes(q) || supplierName(po).toLowerCase().includes(q);
    });
  }, [purchases, search, supplierFilter, timeRange, supplierName]);

  const totalCost = useMemo(
    () => roundMoney(filteredPurchases.reduce((s, po) => s + (Number(po.total_cost) || 0), 0)),
    [filteredPurchases]
  );

  const shown = filteredPurchases.slice(0, visible);
  const groups = useMemo(() => {
    const out: { key: string; label: string; rows: PurchaseOrder[] }[] = [];
    for (const po of shown) {
      const key = dayKey(po.created_at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(po);
      else out.push({ key, label: dayLabel(po.created_at), rows: [po] });
    }
    return out;
  }, [shown]);

  const resetPaging = () => setVisible(PAGE_SIZE);
  const filtersActive = Boolean(supplierFilter) || timeRange !== "all";

  const supplierSelect = (
    <Select
      label={t("pur.colSupplier")}
      value={supplierFilter}
      onChange={(v) => {
        setSupplierFilter(v);
        resetPaging();
      }}
      className="w-full md:w-[150px]"
    >
      <option value="">{t("pur.allSuppliers")}</option>
      {suppliers.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </Select>
  );
  const timeSelect = (
    <Select
      label={t("pur.allTime")}
      value={timeRange}
      onChange={(v) => {
        setTimeRange(v as TimeRange);
        resetPaging();
      }}
      className="w-full md:w-[140px]"
    >
      {TIME_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {t(o.key)}
        </option>
      ))}
    </Select>
  );

  const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="mx-auto max-w-[1100px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {/* Header */}
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[28px] font-bold leading-tight text-gray-900 md:text-[26px]">{t("pur.title")}</h1>
            <p className="mt-0.5 hidden text-[13px] text-gray-500 md:block">{t("pur.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#c4552c] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#ad4823]"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden md:inline">{t("pur.log")}</span>
            <span className="md:hidden">{t("pur.logShort")}</span>
          </button>
        </div>

        {/* Summary */}
        <div className="mb-4 overflow-hidden rounded-2xl border border-[#ebe7e0] bg-white md:grid md:grid-cols-2">
          <div className="bg-[#fbeae2] px-5 py-4">
            <p className="text-[12px] font-medium text-[#9a3f1e]">{t("pur.totalCost")}</p>
            <p className="font-display mt-1 text-[26px] font-bold tabular-nums text-gray-900">৳{formatBDT(totalCost)}</p>
          </div>
          <div className="px-5 py-3.5 md:py-4">
            <p className="text-[12px] font-medium text-gray-600">
              <span className="hidden md:inline">{t("pur.batches")}</span>
              <span className="md:hidden">{t("pur.batchesShort")}</span>
            </p>
            <p className="font-display mt-0.5 text-xl font-bold tabular-nums text-gray-900 md:mt-1 md:text-[22px]">
              {filteredPurchases.length}
            </p>
          </div>
        </div>

        {/* Mobile search + filters */}
        <div className="mb-3 md:hidden">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder={t("pur.searchShort")}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPaging();
                }}
                className="h-12 w-full rounded-xl border border-[#e6e1d8] bg-white pl-10 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-[#c4552c] focus:outline-none"
              />
            </div>
            <button
              type="button"
              aria-label={t("pur.filters")}
              onClick={() => setShowFilters((s) => !s)}
              className={`relative flex h-12 w-12 items-center justify-center rounded-xl border bg-white ${
                showFilters || filtersActive ? "border-[#c4552c] text-[#c4552c]" : "border-[#e6e1d8] text-gray-700"
              }`}
            >
              <SlidersHorizontal className="h-5 w-5" />
              {filtersActive && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#c4552c]" />}
            </button>
          </div>
          {showFilters && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              {supplierSelect}
              {timeSelect}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-2xl border border-[#ebe7e0] bg-white">
          {/* Desktop toolbar */}
          <div className="hidden items-center justify-between gap-3 border-b border-[#f0ece5] p-3 md:flex">
            <div className="relative w-[290px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder={t("pur.search")}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPaging();
                }}
                className="h-10 w-full rounded-xl bg-[#f6f4f0] pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-[#c4552c]"
              />
            </div>
            <div className="flex items-center gap-2">
              {supplierSelect}
              {timeSelect}
            </div>
          </div>

          {loading ? (
            <div className="p-12 text-center text-sm text-gray-400">{t("pur.loading")}</div>
          ) : filteredPurchases.length === 0 ? (
            <div className="p-14 text-center text-sm text-gray-500">
              {purchases.length === 0 ? t("pur.empty") : t("pur.emptyFilter")}
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <table className="hidden w-full border-collapse text-left md:table">
                <thead>
                  <tr className="border-b border-[#f0ece5] text-[11px] font-semibold text-gray-500">
                    <th className="px-4 py-3 font-semibold">{t("pur.colProduct")}</th>
                    <th className="px-4 py-3 font-semibold">{t("pur.colSupplier")}</th>
                    <th className="px-4 py-3 text-right font-semibold">{t("pur.colQty")}</th>
                    <th className="px-4 py-3 text-right font-semibold">{t("pur.colUnitCost")}</th>
                    <th className="px-4 py-3 text-right font-semibold">{t("pur.colTotal")}</th>
                    <th className="w-12 px-2 py-3" aria-label={t("pur.actions")} />
                  </tr>
                </thead>
                {groups.map((g) => (
                  <tbody key={g.key} className="text-sm text-gray-900">
                    <tr>
                      <td colSpan={6} className="border-b border-[#f0ece5] bg-[#faf8f5] px-4 py-2 text-[11px] font-semibold text-gray-500">
                        {g.label}
                      </td>
                    </tr>
                    {g.rows.map((po) => {
                      const sup = supplierName(po);
                      return (
                        <tr key={po.id} className="border-b border-[#f4f1ec] last:border-b-0 hover:bg-[#fcfbf9]">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-3">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f1eee8] text-gray-500">
                                <Package className="h-4 w-4" />
                              </div>
                              <span className="font-semibold">{po.product_name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2 text-[13px] text-gray-700">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f1eee8] text-[10px] font-bold text-gray-600">
                                {initial(sup)}
                              </span>
                              <span className="truncate">{sup}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <span className="rounded-full bg-[#e7f3ea] px-2 py-0.5 text-[11px] font-bold text-[#2f7d4f]">
                              +{po.quantity}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right text-[13px] tabular-nums text-gray-600">
                            ৳{formatBDT(unitCostOf(po))}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-bold tabular-nums">৳{formatBDT(po.total_cost)}</td>
                          <td className="px-2 py-2.5 text-center">
                            <RowMenu productId={po.product_id} label={t("pur.actions")} openLabel={t("pur.openProduct")} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>

              {/* Mobile list */}
              <div className="md:hidden">
                {groups.map((g) => (
                  <div key={g.key}>
                    <div className="border-b border-[#f0ece5] bg-[#faf8f5] px-4 py-2 text-[11px] font-semibold text-gray-500">{g.label}</div>
                    {g.rows.map((po) => (
                      <div key={po.id} className="flex items-center gap-3 border-b border-[#f4f1ec] px-4 py-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#f1eee8] text-gray-500">
                          <Package className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-gray-900">{po.product_name}</p>
                          <p className="truncate text-[11px] text-gray-500">
                            {supplierName(po)} · ৳{formatBDT(unitCostOf(po))}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-bold tabular-nums text-gray-900">৳{formatBDT(po.total_cost)}</p>
                          <span className="rounded-full bg-[#e7f3ea] px-2 py-0.5 text-[10px] font-bold text-[#2f7d4f]">+{po.quantity}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[#f0ece5] px-4 py-3">
                <p className="text-[12px] text-gray-500">
                  {t("pur.showing", { shown: shown.length, total: filteredPurchases.length })}
                </p>
                {shown.length < filteredPurchases.length && (
                  <button
                    type="button"
                    onClick={() => setVisible((v) => v + PAGE_SIZE)}
                    className="min-h-[38px] rounded-xl border border-[#e6e1d8] bg-white px-4 text-[13px] font-semibold text-gray-800 hover:bg-[#f6f4f0]"
                  >
                    {t("pur.loadMore")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Log purchase modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-4">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-[#f0ece5] px-5 py-4">
              <h2 className="font-display flex items-center gap-2 text-lg font-bold text-gray-900">
                <ShoppingCart className="h-5 w-5 text-[#c4552c]" />
                <span>{t("pur.modalTitle")}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label={t("pur.close")}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleLogPurchase} className="space-y-4 p-5">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">{t("pur.product")}</label>
                <select required value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)} className={fieldClass}>
                  <option value="" disabled>
                    {t("pur.selectProduct")}
                  </option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({t("pur.stockNow", { stock: p.stock })})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">{t("pur.qty")}</label>
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value.replace(/[^\d]/g, ""))}
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700">{t("pur.unitCost")}</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    placeholder="0.00"
                    className={fieldClass}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">{t("pur.supplier")}</label>
                <input
                  type="text"
                  list="purchase-suppliers"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder={t("pur.supplierPlaceholder")}
                  className={fieldClass}
                />
                <datalist id="purchase-suppliers">
                  {suppliers.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700">{t("pur.payment")}</label>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={fieldClass}>
                  {PAYMENT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t(o.key)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-[#fbeae2] p-4">
                <span className="text-sm font-semibold text-[#9a3f1e]">{t("pur.total")}</span>
                <span className="font-display text-xl font-bold tabular-nums text-gray-900">৳{formatBDT(previewTotalCost)}</span>
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[46px] flex-1 rounded-xl border border-[#e6e1d8] py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  {t("pur.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[46px] flex-1 rounded-xl bg-[#c4552c] py-2.5 text-sm font-semibold text-white hover:bg-[#ad4823] disabled:opacity-50"
                >
                  {saving ? t("pur.saving") : t("pur.save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
