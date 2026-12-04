"use client";

import React, { useState, useCallback, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, Loader2, Minus, Package, Plus, ReceiptText, RotateCcw, Search } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { calculateReturnTotals, formatBDT } from "@/lib/calculations";

/** UI language for this screen (the mockup is English; switch to "bn" for Bangla). */
const LOCALE = "en" as const;
const ACCENT = "#c4552c";
const CUSTOM_REASONS_KEY = "rizq_return_reasons";

type OrderInfo = {
  id: string;
  created_at: string;
  customer_name: string;
  customer_mobile: string;
  subtotal?: number;
  discount?: number;
  discount_amount?: number;
  grand_total?: number;
  total_amount: number;
  paid_amount?: number;
  due_amount?: number;
  payment_method: string;
  status: string;
};

type ReturnItem = {
  order_item_id: string;
  product_id: string;
  product_name: string;
  variant_label?: string | null;
  image_url?: string;
  original_qty: number;
  /** Units already returned earlier (partial returns) */
  returned_qty: number;
  return_qty: number;
  unit_price: number;
  selected: boolean;
};

type RefundMethod = "Cash" | "Card" | "Mobile";

/** Built-in reasons: the stored value stays the same as before so reports keep matching. */
const BUILT_IN_REASONS: Array<{ value: string; labelKey: TranslationKey }> = [
  { value: "Wrong Size / Fit Issue", labelKey: "ret.reasonSize" },
  { value: "Damaged / Defective", labelKey: "ret.reasonDamaged" },
  { value: "Wrong Item / Variant", labelKey: "ret.reasonWrongItem" },
  { value: "Customer Changed Mind", labelKey: "ret.reasonMind" },
  { value: "Exchange / Other", labelKey: "ret.reasonExchange" },
];

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const shortId = (id: string) => "#ORD-" + id.replace(/-/g, "").slice(0, 6).toUpperCase();
const taka = (n: number) => `৳${formatBDT(n)}`;

function StepBadge({ n, done }: { n: number; done?: boolean }) {
  return done ? (
    <span className="w-6 h-6 rounded-full bg-[#4c9a64] text-white flex items-center justify-center shrink-0">
      <Check className="w-3.5 h-3.5" strokeWidth={3} />
    </span>
  ) : (
    <span className="w-6 h-6 rounded-full bg-gray-900 text-white text-xs font-bold flex items-center justify-center shrink-0">{n}</span>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${on ? "bg-[#4c9a64]" : "bg-gray-300"}`}
    >
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

export default function SalesReturnPage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const { t } = useTranslation(LOCALE);

  // Search
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<TranslationKey | "">("");

  // Found order
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [items, setItems] = useState<ReturnItem[]>([]);

  // Form
  const [reason, setReason] = useState(BUILT_IN_REASONS[0].value);
  const [customReasons, setCustomReasons] = useState<string[]>([]);
  const [addingReason, setAddingReason] = useState(false);
  const [reasonDraft, setReasonDraft] = useState("");
  const [notes, setNotes] = useState("");
  const [refundMethod, setRefundMethod] = useState<RefundMethod>("Cash");
  const [restockingFeeInput, setRestockingFeeInput] = useState("");

  // Submit
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [savedRefundAmount, setSavedRefundAmount] = useState(0);
  const [savedDueReduced, setSavedDueReduced] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [restockAll, setRestockAll] = useState(true);

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(CUSTOM_REASONS_KEY) || "[]");
        if (Array.isArray(saved)) setCustomReasons(saved.filter((r) => typeof r === "string").slice(0, 20));
      } catch {
        // ignore
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const handleFindOrder = useCallback(async () => {
    const raw = searchInput.trim();
    if (!raw) return;
    setSearching(true);
    setSearchError("");
    setOrder(null);
    setItems([]);
    setSuccess(false);

    try {
      const cleanedId = raw.replace(/^#/, "").replace(/^ORD[-\s]*/i, "").replace(/[-\s]/g, "").toUpperCase();
      let orderData: OrderInfo | null = null;

      // 1. Search by customer mobile
      const { data: byMobile } = await supabase
        .from("orders")
        .select("*")
        .ilike("customer_mobile", `%${raw}%`)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (byMobile && (byMobile.total_amount > 0 || byMobile.grand_total > 0)) {
        orderData = byMobile as OrderInfo;
      } else {
        // 2. Search by customer name
        const { data: byName } = await supabase
          .from("orders")
          .select("*")
          .ilike("customer_name", `%${raw}%`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (byName && (byName.total_amount > 0 || byName.grand_total > 0)) {
          orderData = byName as OrderInfo;
        } else {
          // 3. Match by UUID fragment
          const { data: allOrders } = await supabase.from("orders").select("*").order("created_at", { ascending: false }).limit(300);
          if (allOrders && cleanedId.length >= 4) {
            const found = allOrders.find((o) => String(o.id).replace(/-/g, "").toUpperCase().includes(cleanedId));
            orderData = (found as OrderInfo) ?? null;
          }
        }
      }

      if (orderData && orderData.status === "Refunded") {
        setSearchError("ret.alreadyRefunded");
        return;
      }
      if (!orderData) {
        setSearchError("ret.notFound");
        return;
      }

      setOrder(orderData);

      const { data: orderItems } = await supabase
        .from("order_items")
        .select("id, product_id, variant_label, quantity, price, products ( name, image_url )")
        .eq("order_id", orderData.id);

      if (orderItems) {
        const ids = orderItems.map((oi) => String(oi.id));
        const { data: prior } = await supabase.from("returns").select("order_item_id, quantity_returned").in("order_item_id", ids);
        const returnedMap = new Map<string, number>();
        for (const r of prior || []) {
          const k = String(r.order_item_id);
          returnedMap.set(k, (returnedMap.get(k) || 0) + (Number(r.quantity_returned) || 0));
        }
        setItems(
          orderItems.map((oi: Record<string, unknown>) => {
            const prod = oi.products as { name?: string; image_url?: string } | null;
            const qty = Number(oi.quantity) || 1;
            const already = Math.min(qty, returnedMap.get(String(oi.id)) || 0);
            return {
              order_item_id: String(oi.id),
              product_id: String(oi.product_id || ""),
              product_name: prod?.name ?? "Product",
              variant_label: oi.variant_label ? String(oi.variant_label) : null,
              image_url: prod?.image_url,
              original_qty: qty,
              returned_qty: already,
              return_qty: Math.max(1, qty - already),
              unit_price: Number(oi.price) || 0,
              selected: qty - already > 0,
            };
          })
        );
      }
    } catch {
      setSearchError("ret.lookupFailed");
    } finally {
      setSearching(false);
    }
  }, [searchInput, supabase]);

  const toggleItem = (idx: number) =>
    setItems((prev) => prev.map((it, i) => (i === idx && it.original_qty - it.returned_qty > 0 ? { ...it, selected: !it.selected } : it)));

  const changeQty = (idx: number, delta: number) =>
    setItems((prev) =>
      prev.map((it, i) => (i !== idx ? it : { ...it, return_qty: Math.max(1, Math.min(it.original_qty - it.returned_qty, it.return_qty + delta)) }))
    );

  // Shared Equation 9 calculation: item_discount_share & item_net_amount
  // Ensures customer never receives back more than they actually paid after discount!
  const returnCalc = useMemo(() => {
    const orderGrandTotal = order?.grand_total !== undefined && order.grand_total !== null ? order.grand_total : order?.total_amount;
    const orderDiscount = order?.discount_amount !== undefined && order.discount_amount !== null ? order.discount_amount : order?.discount;

    return calculateReturnTotals({
      items: items.map((it) => ({
        orderItemId: it.order_item_id,
        unitPrice: it.unit_price,
        originalQty: it.original_qty,
        returnQty: it.return_qty,
        selected: it.selected,
      })),
      orderDiscountAmount: orderDiscount,
      orderGrandTotal,
      restockingFee: restockingFeeInput,
    });
  }, [items, order, restockingFeeInput]);

  // Same rule as the database: what the customer still owes is cancelled first,
  // only the rest is handed back as cash.
  const owed = Math.max(0, Number(order?.due_amount) || 0);
  const credit = returnCalc.totalRefund;
  const dueCancelled = Math.min(owed, credit);
  const cashBack = Math.round((credit - dueCancelled) * 100) / 100;

  const selectedItems = items.filter((it) => it.selected && it.original_qty - it.returned_qty > 0);
  const returnedUnits = selectedItems.reduce((s, it) => s + it.return_qty, 0);

  const handleConfirm = async () => {
    if (!order || selectedItems.length === 0 || submitting) return;
    setSubmitting(true);
    setSaveError(null);
    try {
      const { data, error } = await supabase.rpc("process_sales_return", {
        _order_id: order.id,
        _items: selectedItems.map((it) => ({ order_item_id: it.order_item_id, quantity: it.return_qty })),
        _refund_method: refundMethod,
        _reason: reason,
        _notes: notes,
        _restock: restockAll,
        _restocking_fee: Number(returnCalc.restockingFee) || 0,
      });
      if (error) {
        const missing = error.code === "PGRST202" || /process_sales_return/.test(error.message || "");
        setSaveError(missing ? t("ret.notInstalled") : t("ret.saveFailed", { message: error.message }));
        return;
      }
      const res = (data || {}) as { cash_refund?: number; due_reduced?: number };
      setSavedRefundAmount(Number(res.cash_refund) || 0);
      setSavedDueReduced(Number(res.due_reduced) || 0);
      setSuccess(true);
    } catch (err) {
      setSaveError(t("ret.saveFailed", { message: err instanceof Error ? err.message : "" }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setOrder(null);
    setItems([]);
    setSearchInput("");
    setSearchError("");
    setSuccess(false);
    setSavedRefundAmount(0);
    setSavedDueReduced(0);
    setSaveError(null);
    setNotes("");
    setReason(BUILT_IN_REASONS[0].value);
    setRestockingFeeInput("");
    setRestockAll(true);
    setRefundMethod("Cash");
  };

  const saveCustomReason = () => {
    const clean = reasonDraft.trim().slice(0, 60);
    setAddingReason(false);
    setReasonDraft("");
    if (!clean) return;
    const next = Array.from(new Set([...customReasons, clean])).slice(-20);
    setCustomReasons(next);
    setReason(clean);
    try {
      localStorage.setItem(CUSTOM_REASONS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const reasonLabel = (value: string) => {
    const builtIn = BUILT_IN_REASONS.find((r) => r.value === value);
    return builtIn ? t(builtIn.labelKey) : value;
  };

  const methodLabel = (m: RefundMethod) => (m === "Cash" ? t("ret.cash") : m === "Card" ? t("ret.card") : t("ret.mobile"));

  /* ── Success screen ── */
  if (success) {
    return (
      <div className="flex-1 h-full flex items-center justify-center bg-[#f6f4f0] p-4 sm:p-6 overflow-y-auto">
        <div className="bg-white rounded-2xl border border-[#ebe7e0] p-6 sm:p-10 max-w-md w-full text-center">
          <div className="w-16 h-16 bg-[#e7f3ea] rounded-full flex items-center justify-center mx-auto mb-5">
            <Check className="w-8 h-8 text-[#2f7d4f]" />
          </div>
          <h2 className="font-display text-2xl font-bold text-gray-900 mb-1.5">{t("ret.doneTitle")}</h2>
          <p className="text-sm text-gray-500 mb-1">{t("ret.doneDesc", { id: order ? shortId(order.id) : "" })}</p>
          <p className="font-display text-4xl font-bold text-gray-900 my-5">{taka(savedRefundAmount)}</p>
          {savedDueReduced > 0 && <p className="text-sm font-semibold text-[#2f7d4f] -mt-2 mb-3">{t("ret.doneDue", { amount: taka(savedDueReduced) })}</p>}
          <p className="text-xs text-gray-500 mb-7">{t("ret.doneVia", { method: methodLabel(refundMethod), reason: reasonLabel(reason) })}</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 min-h-[48px] rounded-xl text-white font-bold inline-flex items-center justify-center gap-2"
              style={{ background: ACCENT }}
            >
              <RotateCcw className="w-4 h-4" />
              {t("ret.another")}
            </button>
            <Link href="/dashboard/pos" className="flex-1 min-h-[48px] rounded-xl border border-[#ebe7e0] font-bold text-gray-900 inline-flex items-center justify-center hover:bg-gray-50">
              {t("ret.goPos")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const paidTotal =
    order?.paid_amount !== undefined && order.paid_amount !== null && order.paid_amount > 0
      ? order.paid_amount
      : order?.grand_total !== undefined && order.grand_total !== null && order.grand_total > 0
        ? order.grand_total
        : order?.total_amount ?? 0;

  const canConfirm = Boolean(order) && selectedItems.length > 0 && !submitting;

  const methodPicker = (
    <div className="grid grid-cols-3 gap-1 bg-[#f1efea] rounded-xl p-1">
      {(["Cash", "Card", "Mobile"] as RefundMethod[]).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => setRefundMethod(m)}
          className={`h-10 rounded-lg text-sm font-bold ${refundMethod === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
        >
          {methodLabel(m)}
        </button>
      ))}
    </div>
  );

  const restockToggle = (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-[#ebe7e0] px-3.5 py-3">
      <div>
        <p className="text-sm font-bold text-gray-900">{t("ret.putBack")}</p>
        <p className="text-[11px] text-gray-500">{t("ret.putBackHint")}</p>
      </div>
      <Toggle on={restockAll} onChange={setRestockAll} label={t("ret.putBack")} />
    </div>
  );

  const feeInput = (
    <div className="relative w-28">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">৳</span>
      <input
        inputMode="decimal"
        value={restockingFeeInput}
        onChange={(e) => setRestockingFeeInput(e.target.value)}
        placeholder="0.00"
        aria-label={t("ret.restockingFee")}
        className="h-10 w-full pl-7 pr-3 rounded-xl border border-[#ebe7e0] bg-white text-right text-sm tabular-nums outline-none focus:border-gray-400"
      />
    </div>
  );

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar flex flex-col">
      {/* Mobile page bar */}
      <div className="lg:hidden sticky top-0 z-10 bg-white border-b border-[#ebe7e0] h-12 px-2 flex items-center justify-between">
        <button type="button" onClick={() => router.back()} aria-label={t("ret.back")} className="w-10 h-10 rounded-xl flex items-center justify-center text-gray-800">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display text-base font-bold text-gray-900">{t("ret.title")}</h1>
        <button type="button" onClick={handleReset} className="h-10 px-3 text-sm font-bold text-gray-600">
          {t("ret.clear")}
        </button>
      </div>

      <div className="flex-1 w-full max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-4 lg:py-7 space-y-4 lg:space-y-5">
        {/* Desktop header */}
        <div className="hidden lg:flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[30px] font-bold text-gray-900 leading-tight">{t("ret.title")}</h1>
            <p className="text-[13px] text-gray-500 mt-0.5">{t("ret.subtitle")}</p>
          </div>
          <Link href="/dashboard/pos" className="h-10 px-4 rounded-xl bg-white border border-[#ebe7e0] text-sm font-bold text-gray-900 inline-flex items-center gap-1.5 hover:bg-gray-50">
            <Plus className="w-4 h-4" />
            {t("ret.newSale")}
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-4 lg:gap-5 items-start">
          <div className="space-y-4 min-w-0">
            {/* 1. Find the order */}
            <section className="bg-white rounded-2xl border border-[#ebe7e0] p-4 sm:p-5">
              <div className="flex items-center gap-2.5">
                <StepBadge n={1} done={Boolean(order)} />
                <h2 className="font-display text-base sm:text-lg font-bold text-gray-900">{t("ret.findTitle")}</h2>
              </div>
              <form
                className="flex gap-2 mt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleFindOrder();
                }}
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t("ret.searchPlaceholder")}
                    className="h-11 w-full pl-9 pr-3 rounded-xl bg-[#f6f4f0] border border-transparent text-sm outline-none focus:bg-white focus:border-gray-300"
                  />
                </div>
                <button type="submit" disabled={searching || !searchInput.trim()} className="h-11 px-4 rounded-xl bg-gray-900 text-white text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-50">
                  {searching && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span className="hidden sm:inline">{t("ret.findOrder")}</span>
                  <span className="sm:hidden">{t("ret.find")}</span>
                </button>
              </form>
              {searchError && <p role="alert" className="mt-3 text-sm text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2">{t(searchError)}</p>}
              {order && (
                <div className="mt-3 rounded-xl bg-[#fbeae2] border border-[#f3cdbd] p-3.5 flex items-center gap-3">
                  <span className="hidden sm:flex w-9 h-9 rounded-lg bg-white items-center justify-center shrink-0" style={{ color: ACCENT }}>
                    <ReceiptText className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="font-mono text-[13px] font-bold text-gray-900">{shortId(order.id)}</p>
                    <p className="text-[11px] text-gray-600 truncate">
                      {formatDate(order.created_at)} · {order.customer_name || "Walk-in"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-[#9a3f1e]">{t("ret.paidTotal")}</p>
                    <p className="font-display text-lg font-bold text-gray-900">{taka(paidTotal)}</p>
                  </div>
                </div>
              )}
            </section>

            {/* 2. What's coming back */}
            <section className={`bg-white rounded-2xl border border-[#ebe7e0] p-4 sm:p-5 ${order ? "" : "opacity-60"}`}>
              <div className="flex items-center gap-2.5">
                <StepBadge n={2} />
                <h2 className="font-display text-base sm:text-lg font-bold text-gray-900">{t("ret.comingBackTitle")}</h2>
              </div>
              {!order ? (
                <p className="mt-3 text-sm text-gray-500">{t("ret.findFirst")}</p>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {items.map((item, idx) => {
                    const calcItem = returnCalc.items[idx];
                    return (
                      <div
                        key={item.order_item_id}
                        className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                          item.selected ? "border-[#c4552c] bg-white" : "border-[#ebe7e0] bg-[#faf8f5] opacity-70"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleItem(idx)}
                          aria-label={t("ret.selectItem", { name: item.product_name })}
                          aria-pressed={item.selected}
                          className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 ${
                            item.selected ? "border-[#c4552c] bg-[#c4552c] text-white" : "border-gray-300 bg-white"
                          }`}
                        >
                          {item.selected && <Check className="w-4 h-4" strokeWidth={3} />}
                        </button>
                        <span className="hidden sm:flex w-9 h-9 rounded-lg bg-[#f1efea] items-center justify-center shrink-0 overflow-hidden">
                          {item.image_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.image_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Package className="w-4 h-4 text-gray-500" />
                          )}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-gray-900 truncate">
                            {item.product_name}
                            {item.variant_label ? <span className="font-medium text-gray-500"> · {item.variant_label}</span> : null}
                          </p>
                          <p className="text-[11px] text-gray-500">
                            {t("ret.bought", { qty: item.original_qty, price: taka(item.unit_price) })}
                            {item.returned_qty > 0 && (
                              <span className="font-semibold text-[#9a3f1e]">
                                {" · "}
                                {item.returned_qty >= item.original_qty
                                  ? t("ret.allReturned")
                                  : t("ret.leftToReturn", { count: item.original_qty - item.returned_qty, total: item.original_qty })}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center rounded-lg border border-[#ebe7e0]">
                          <button
                            type="button"
                            onClick={() => changeQty(idx, -1)}
                            disabled={!item.selected || item.return_qty <= 1}
                            aria-label="−"
                            className="w-8 h-9 flex items-center justify-center text-gray-600 disabled:opacity-30"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-7 text-center text-sm font-bold tabular-nums">{item.return_qty}</span>
                          <button
                            type="button"
                            onClick={() => changeQty(idx, 1)}
                            disabled={!item.selected || item.return_qty >= item.original_qty - item.returned_qty}
                            aria-label="+"
                            className="w-8 h-9 flex items-center justify-center text-gray-600 disabled:opacity-30"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <span className="hidden sm:block w-24 text-right font-display text-sm font-bold tabular-nums">
                          {item.selected ? taka(calcItem?.refundForReturnedQty ?? 0) : "—"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Reason */}
            <section className={`bg-white rounded-2xl border border-[#ebe7e0] p-4 sm:p-5 ${order ? "" : "opacity-60"}`}>
              <div className="flex items-center gap-2.5">
                <StepBadge n={3} />
                <h2 className="font-display text-base sm:text-lg font-bold text-gray-900">
                  <span className="hidden sm:inline">{t("ret.reasonTitle")}</span>
                  <span className="sm:hidden">{t("ret.reasonShort")}</span>
                </h2>
              </div>
              <div className="flex flex-wrap gap-2 mt-4">
                {[...BUILT_IN_REASONS.map((r) => r.value), ...customReasons].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setReason(value)}
                    className={`h-9 px-3.5 rounded-full border text-xs font-bold transition-colors ${
                      reason === value ? "bg-[#fbeae2] border-[#c4552c] text-[#9a3f1e]" : "border-[#e2ddd4] text-gray-800 hover:bg-[#faf8f5]"
                    }`}
                  >
                    {reasonLabel(value)}
                  </button>
                ))}
                {addingReason ? (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveCustomReason();
                    }}
                  >
                    <input
                      autoFocus
                      value={reasonDraft}
                      onChange={(e) => setReasonDraft(e.target.value)}
                      onBlur={() => !reasonDraft.trim() && setAddingReason(false)}
                      placeholder={t("ret.newReasonPlaceholder")}
                      maxLength={60}
                      className="h-9 w-44 px-3 rounded-full border border-gray-300 text-xs outline-none"
                    />
                    <button type="submit" className="h-9 px-3 rounded-full bg-gray-900 text-white text-xs font-bold">
                      {t("ret.addReasonSave")}
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingReason(true)}
                    className="h-9 px-3.5 rounded-full border border-dashed border-gray-300 text-xs font-bold text-gray-700 inline-flex items-center gap-1 hover:bg-[#faf8f5]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t("ret.addReason")}
                  </button>
                )}
              </div>
              <label className="block mt-4">
                <span className="hidden sm:block text-xs font-bold text-gray-700 mb-1.5">
                  {t("ret.notes")} <span className="font-normal text-gray-400">{t("ret.optional")}</span>
                </span>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder={t("ret.notesPlaceholder")}
                  className="hidden sm:block w-full px-3 py-2.5 rounded-xl bg-[#f6f4f0] border border-transparent text-sm outline-none focus:bg-white focus:border-gray-300 resize-y"
                />
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder={t("ret.notesShort")}
                  aria-label={t("ret.notes")}
                  className="sm:hidden w-full px-3 py-2.5 rounded-xl bg-[#f6f4f0] border border-transparent text-sm outline-none focus:bg-white focus:border-gray-300"
                />
              </label>
            </section>

            {/* 4. Refund (mobile) */}
            <section className={`lg:hidden bg-white rounded-2xl border border-[#ebe7e0] p-4 ${order ? "" : "opacity-60"}`}>
              <div className="flex items-center gap-2.5">
                <StepBadge n={4} />
                <h2 className="font-display text-base font-bold text-gray-900">{t("ret.refundTitle")}</h2>
              </div>
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">{t("ret.itemValue")}</span>
                  <span className="font-bold tabular-nums">{taka(returnCalc.netItemsRefund)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">{t("ret.restockingFee")}</span>
                  {feeInput}
                </div>
                {dueCancelled > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">{t("ret.dueCancelled")}</span>
                    <span className="font-bold tabular-nums text-[#2f7d4f]">−{taka(dueCancelled)}</span>
                  </div>
                )}
                <p className="text-xs font-bold text-gray-700 pt-1">{t("ret.refundMethod")}</p>
                {methodPicker}
                {restockToggle}
              </div>
            </section>
          </div>

          {/* Refund panel (desktop) */}
          <aside className="hidden lg:block bg-white rounded-2xl border border-[#ebe7e0] p-5 sticky top-6">
            <h2 className="font-display text-lg font-bold text-gray-900">{t("ret.refundTitle")}</h2>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-gray-600">{t("ret.itemsReturned")}</dt>
                <dd className="font-bold tabular-nums">{returnedUnits}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-gray-600">{t("ret.itemValueAfter")}</dt>
                <dd className="font-bold tabular-nums">{taka(returnCalc.netItemsRefund)}</dd>
              </div>
              {returnCalc.discountAdjustment > 0 && (
                <p className="text-[11px] text-gray-500 text-right">{t("ret.discountShare", { amount: taka(returnCalc.discountAdjustment) })}</p>
              )}
              <div className="flex items-center justify-between">
                <dt className="text-gray-600">{t("ret.restockingFee")}</dt>
                <dd>{feeInput}</dd>
              </div>
              {dueCancelled > 0 && (
                <div className="flex justify-between">
                  <dt className="text-gray-600">{t("ret.dueCancelled")}</dt>
                  <dd className="font-bold tabular-nums text-[#2f7d4f]">−{taka(dueCancelled)}</dd>
                </div>
              )}
            </dl>
            {owed > 0 && <p className="mt-3 text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5">{t("ret.customerOwes", { amount: taka(owed) })}</p>}
            <div className="mt-4 rounded-xl bg-[#fbeae2] border border-[#f3cdbd] p-4">
              <p className="text-xs font-semibold text-[#9a3f1e]">{owed > 0 ? t("ret.cashBack") : t("ret.refundToCustomer")}</p>
              <p className="font-display text-3xl font-bold text-gray-900 mt-1">{taka(cashBack)}</p>
            </div>
            <p className="text-xs font-bold text-gray-700 mt-4 mb-2">{t("ret.refundMethod")}</p>
            {methodPicker}
            <div className="mt-3">{restockToggle}</div>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canConfirm}
              className="mt-4 w-full h-12 rounded-xl text-white font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              style={{ background: ACCENT }}
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
              {submitting ? t("ret.processing") : t("ret.confirm")}
            </button>
            {saveError && <p role="alert" className="mt-3 text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{saveError}</p>}
            <button type="button" onClick={handleReset} className="mt-2 w-full h-10 text-sm font-bold text-gray-700 hover:text-gray-900">
              {t("ret.clearStart")}
            </button>
          </aside>
        </div>
      </div>

      {saveError && <p role="alert" className="lg:hidden mx-4 mb-2 text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{saveError}</p>}
      {/* Mobile sticky confirm bar */}
      <div className="lg:hidden sticky bottom-0 z-10 bg-white border-t border-[#ebe7e0] px-4 py-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] text-gray-500">{owed > 0 ? t("ret.cashBack") : t("ret.refundToCustomer")}</p>
          <p className="font-display text-xl font-bold text-gray-900 tabular-nums">{taka(cashBack)}</p>
        </div>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!canConfirm}
          className="h-12 px-5 rounded-xl text-white font-bold inline-flex items-center gap-2 disabled:opacity-50"
          style={{ background: ACCENT }}
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
          {submitting ? t("ret.processing") : t("ret.confirm")}
        </button>
      </div>
    </div>
  );
}
