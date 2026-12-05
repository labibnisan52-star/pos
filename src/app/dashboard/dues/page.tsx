"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Store,
} from "lucide-react";
import { useTranslation } from "@/lib/i18n";

const LOCALE = "en" as const;
import { createClient } from "@/utils/supabase/client";
import { formatBDT, roundMoney } from "@/lib/calculations";
import CollectDueModal, { CollectDueOrder } from "@/components/CollectDueModal";
import ReceiptModal, { ReceiptOrderData } from "@/components/ReceiptModal";

type DueOrder = {
  id: string;
  created_at: string;
  customer_name: string;
  customer_mobile: string;
  subtotal?: number;
  discount_type?: string;
  discount_value?: number;
  discount_amount?: number;
  grand_total?: number;
  total_amount: number;
  amount_received?: number;
  paid_amount?: number;
  change?: number;
  due_amount?: number;
  payment_status?: string;
  payment_method: string;
  status: string;
  item_count?: number;
};

type CustomerDueSummary = {
  customer_name: string;
  customer_mobile: string;
  total_due: number;
  total_bill: number;
  total_paid: number;
  order_count: number;
  last_order_date: string;
  orders: DueOrder[];
};

const formatDate = (iso: string) => {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const shortId = (id: string) =>
  "#" + id.replace(/-/g, "").slice(0, 8).toUpperCase();

const getOrderTotal = (o: DueOrder): number => {
  if (
    o.grand_total !== undefined &&
    o.grand_total !== null &&
    (Number(o.grand_total) > 0 || Number(o.subtotal) > 0)
  ) {
    return Number(o.grand_total);
  }
  return Number(o.total_amount) || 0;
};

export default function DuesPage() {
  const { t } = useTranslation(LOCALE);
  const supabase = useMemo(() => createClient(), []);

  const [orders, setOrders] = useState<DueOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all_dues" | "partial" | "unpaid" | "settled"
  >("all_dues");
  const [viewMode, setViewMode] = useState<"orders" | "customers">("orders");
  const [sortOrder, setSortOrder] = useState<"highest" | "oldest" | "newest">(
    "highest"
  );
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  // Modals state
  const [selectedOrderForDue, setSelectedOrderForDue] =
    useState<CollectDueOrder | null>(null);
  const [collectMode, setCollectMode] = useState<"partial" | "full">("partial");
  const [isCollectModalOpen, setIsCollectModalOpen] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<ReceiptOrderData | null>(
    null
  );
  const [successToast, setSuccessToast] = useState<{
    message: string;
    receipt?: ReceiptOrderData;
  } | null>(null);

  // Fetch all orders with due or payment info
  const fetchDuesData = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .not("status", "in", '("Refunded","Cancelled")')
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Error fetching due orders:", error.message);
        return;
      }

      setOrders((data || []) as DueOrder[]);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void fetchDuesData(), 0);
    return () => clearTimeout(id);
  }, [fetchDuesData]);

  // Overall Global Stats
  const stats = useMemo(() => {
    let totalOutstanding = 0;
    let pendingCount = 0;
    const customerSet = new Set<string>();

    for (const o of orders) {
      const due = Number(o.due_amount) || 0;
      if (due > 0) {
        totalOutstanding += due;
        pendingCount += 1;
        const name = (o.customer_name || "").trim().toLowerCase();
        if (name) customerSet.add(name);
      }
    }

    return {
      totalOutstanding: roundMoney(totalOutstanding),
      pendingCount,
      uniqueCustomersCount: customerSet.size,
    };
  }, [orders]);

  // Filtered orders list
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const due = Number(o.due_amount) || 0;
      const status = o.payment_status || (due > 0 ? "Partial" : "Paid");

      // Filter tab
      if (statusFilter === "all_dues" && due <= 0) return false;
      if (statusFilter === "partial" && (due <= 0 || status === "Unpaid"))
        return false;
      if (statusFilter === "unpaid" && status !== "Unpaid") return false;
      if (statusFilter === "settled" && due > 0) return false;

      // Search term
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const nameMatch = (o.customer_name || "").toLowerCase().includes(q);
        const mobileMatch = (o.customer_mobile || "").includes(q);
        const idMatch = o.id.toLowerCase().includes(q);
        if (!nameMatch && !mobileMatch && !idMatch) return false;
      }

      return true;
    });
  }, [orders, statusFilter, searchQuery]);

  // Sorted orders list
  const sortedOrders = useMemo(() => {
    return [...filteredOrders].sort((a, b) => {
      const dueA = Number(a.due_amount) || 0;
      const dueB = Number(b.due_amount) || 0;
      const dateA = new Date(a.created_at).getTime();
      const dateB = new Date(b.created_at).getTime();

      if (sortOrder === "highest") return dueB - dueA;
      if (sortOrder === "oldest") return dateA - dateB;
      return dateB - dateA;
    });
  }, [filteredOrders, sortOrder]);

  // Customer grouped view
  const customerSummaries = useMemo<CustomerDueSummary[]>(() => {
    const map = new Map<string, CustomerDueSummary>();

    for (const o of orders) {
      const due = Number(o.due_amount) || 0;
      if (statusFilter !== "settled" && due <= 0) continue;

      const custName = (o.customer_name || "Walk-in Customer").trim();
      const key = custName.toLowerCase();
      const total = getOrderTotal(o);
      const paid = Number(o.paid_amount || o.amount_received) || 0;

      if (!map.has(key)) {
        map.set(key, {
          customer_name: custName,
          customer_mobile: o.customer_mobile || "",
          total_due: due,
          total_bill: total,
          total_paid: paid,
          order_count: 1,
          last_order_date: o.created_at,
          orders: [o],
        });
      } else {
        const item = map.get(key)!;
        item.total_due = roundMoney(item.total_due + due);
        item.total_bill = roundMoney(item.total_bill + total);
        item.total_paid = roundMoney(item.total_paid + paid);
        item.order_count += 1;
        if (!item.customer_mobile && o.customer_mobile) {
          item.customer_mobile = o.customer_mobile;
        }
        item.orders.push(o);
      }
    }

    let arr = Array.from(map.values());

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      arr = arr.filter(
        (c) =>
          c.customer_name.toLowerCase().includes(q) ||
          c.customer_mobile.includes(q)
      );
    }

    arr.sort((a, b) => {
      if (sortOrder === "highest") return b.total_due - a.total_due;
      return b.order_count - a.order_count;
    });

    return arr;
  }, [orders, statusFilter, searchQuery, sortOrder]);

  // Pagination for order view
  const totalPages = Math.max(
    1,
    Math.ceil(sortedOrders.length / ITEMS_PER_PAGE)
  );
  const paginatedOrders = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return sortedOrders.slice(start, start + ITEMS_PER_PAGE);
  }, [sortedOrders, currentPage]);

  const handleOpenCollectDue = (
    order: DueOrder,
    mode: "partial" | "full" = "partial"
  ) => {
    setSelectedOrderForDue({
      id: order.id,
      created_at: order.created_at,
      customer_name: order.customer_name,
      customer_mobile: order.customer_mobile,
      grand_total: getOrderTotal(order),
      paid_amount: Number(order.paid_amount || order.amount_received) || 0,
      due_amount: Number(order.due_amount) || 0,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
    });
    setCollectMode(mode);
    setIsCollectModalOpen(true);
  };

  const handlePaymentSuccess = (updatedOrder: any, paymentDetails: any) => {
    // Refresh table
    fetchDuesData();

    // Show toast with receipt action
    setSuccessToast({
      message: t("dues.collected", {
        amount: formatBDT(paymentDetails.amount_paid),
        name: updatedOrder.customer_name || t("dues.walkIn"),
        remaining: formatBDT(paymentDetails.remaining_due),
      }),
      receipt: updatedOrder,
    });

    // Auto clear toast after 8 seconds
    setTimeout(() => {
      setSuccessToast((prev) => (prev?.receipt === updatedOrder ? null : prev));
    }, 8000);
  };

  const handleViewReceipt = async (order: DueOrder) => {
    // Fetch items for receipt
    const { data: items } = await supabase
      .from("order_items")
      .select("*")
      .eq("order_id", order.id);

    const formattedItems = (items || []).map((it: any) => ({
      name: it.product_name || it.name || "Product Item",
      variant_label: it.variant_label || null,
      quantity: Number(it.quantity) || 1,
      unit_price: Number(it.unit_selling_price || it.unit_price) || 0,
      line_total: Number(it.line_total || it.total_price) || 0,
    }));

    setReceiptOrder({
      id: order.id,
      created_at: order.created_at,
      customer_name: order.customer_name || "Customer",
      customer_mobile: order.customer_mobile || "",
      payment_method: order.payment_method || "Cash",
      subtotal: Number(order.subtotal) || 0,
      discount_type: (order.discount_type as any) || "fixed",
      discount_value: Number(order.discount_value) || 0,
      discount_amount: Number(order.discount_amount) || 0,
      grand_total: getOrderTotal(order),
      amount_received: Number(order.amount_received) || 0,
      paid_amount: Number(order.paid_amount || order.amount_received) || 0,
      change: Number(order.change) || 0,
      due_amount: Number(order.due_amount) || 0,
      payment_status: (order.payment_status as any) || "Paid",
      items: formattedItems,
    });
  };

  const counts = (() => {
    let active = 0, partial = 0, unpaid = 0;
    for (const o of orders) {
      const due = Number(o.due_amount) || 0;
      if (due <= 0) continue;
      active += 1;
      if (o.payment_status === "Unpaid") unpaid += 1;
      else partial += 1;
    }
    return { active, partial, unpaid };
  })();

  const tabs: { value: typeof statusFilter; label: string; count?: number }[] = [
    { value: "all_dues", label: t("dues.tabActive"), count: counts.active },
    { value: "partial", label: t("dues.tabPartial"), count: counts.partial },
    { value: "unpaid", label: t("dues.tabUnpaid"), count: counts.unpaid },
    { value: "settled", label: t("dues.tabSettled") },
  ];

  const statusPill = (o: DueOrder) => {
    const due = Number(o.due_amount) || 0;
    if (due <= 0) return <span className="rounded-full bg-[#e7f3ea] px-2 py-0.5 text-[11px] font-semibold text-[#2f7d4f]">{t("dues.statusPaid")}</span>;
    if (o.payment_status === "Unpaid") return <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">{t("dues.statusUnpaid")}</span>;
    return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{t("dues.statusPartial")}</span>;
  };

  const customerHref = (name: string) => `/dashboard/customers/${encodeURIComponent(name || "Customer")}`;
  const paidOf = (o: DueOrder) => Number(o.paid_amount || o.amount_received) || 0;
  const isEmpty = viewMode === "orders" ? sortedOrders.length === 0 : customerSummaries.length === 0;
  const nobodyOwes = !searchQuery.trim() && statusFilter !== "settled";

  const collectButtons = (o: DueOrder) => (
    <>
      <button
        type="button"
        onClick={() => handleOpenCollectDue(o, "partial")}
        className="min-h-[34px] rounded-lg border border-[#e6e1d8] bg-white px-3 text-[12px] font-semibold text-gray-800 hover:bg-[#faf8f5]"
      >
        {t("dues.collect")}
      </button>
      <button
        type="button"
        onClick={() => handleOpenCollectDue(o, "full")}
        className="min-h-[34px] rounded-lg bg-[#c4552c] px-3 text-[12px] font-semibold text-white hover:bg-[#ad4823]"
      >
        {t("dues.collectAll")}
      </button>
    </>
  );

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="mx-auto max-w-[1100px] space-y-4 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-bold leading-tight text-gray-900">{t("dues.title")}</h1>
            <p className="mt-0.5 text-[13px] text-gray-500">{t("dues.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchDuesData}
              aria-label={t("dues.refresh")}
              title={t("dues.refresh")}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#e6e1d8] bg-white text-gray-700 hover:bg-[#faf8f5]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <Link
              href="/dashboard/pos"
              className="flex min-h-[40px] items-center gap-2 rounded-xl bg-[#c4552c] px-4 text-[13px] font-semibold text-white hover:bg-[#ad4823]"
            >
              <Store className="h-4 w-4" />
              <span>{t("dues.openPos")}</span>
            </Link>
          </div>
        </div>

        {successToast && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#cfe5d6] bg-[#e7f3ea] p-4">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#2f7d4f]" />
              <p className="text-[13px] font-semibold text-[#1f5a37]">{successToast.message}</p>
            </div>
            <div className="flex items-center gap-2">
              {successToast.receipt && (
                <button
                  type="button"
                  onClick={() => setReceiptOrder(successToast.receipt!)}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#2f7d4f] px-3.5 text-[12px] font-semibold text-white hover:bg-[#276942]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {t("dues.printReceipt")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSuccessToast(null)}
                className="min-h-[36px] rounded-xl px-3 text-[12px] font-semibold text-[#1f5a37] hover:bg-white/60"
              >
                {t("dues.dismiss")}
              </button>
            </div>
          </div>
        )}

        {/* Summary */}
        <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-[#ebe7e0] bg-white sm:grid-cols-3">
          <div className="bg-[#fbeae2] px-5 py-4">
            <p className="text-[12px] font-medium text-[#9a3f1e]">{t("dues.outstanding")}</p>
            <p className="font-display mt-1 text-2xl font-bold tabular-nums text-gray-900">৳{formatBDT(stats.totalOutstanding)}</p>
            <p className="mt-1 text-[11px] text-[#9a3f1e]">{t("dues.outstandingSub")}</p>
          </div>
          <div className="grid grid-cols-2 sm:contents">
            <div className="border-[#f0ece5] px-5 py-4 sm:border-l">
              <p className="text-[12px] font-medium text-gray-600">{t("dues.customersWithDues")}</p>
              <p className="font-display mt-1 text-2xl font-bold tabular-nums text-gray-900">{stats.uniqueCustomersCount}</p>
              <p className="mt-1 text-[11px] text-gray-500">{t("dues.customersSub")}</p>
            </div>
            <div className="border-l border-[#f0ece5] px-5 py-4">
              <p className="text-[12px] font-medium text-gray-600">{t("dues.ordersWaiting")}</p>
              <p className="font-display mt-1 text-2xl font-bold tabular-nums text-gray-900">{stats.pendingCount}</p>
              <p className="mt-1 text-[11px] text-gray-500">{t("dues.ordersSub")}</p>
            </div>
          </div>
        </div>

        {/* List */}
        <section className="overflow-hidden rounded-2xl border border-[#ebe7e0] bg-white">
          <div className="space-y-3 border-b border-[#f0ece5] p-3">
            <div className="flex flex-col gap-2 md:flex-row md:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder={t("dues.search")}
                  aria-label={t("dues.search")}
                  className="h-10 w-full rounded-xl bg-[#f6f4f0] pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-[#c4552c]"
                />
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-xl bg-[#f1eee8] p-1">
                  {(["orders", "customers"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setViewMode(m)}
                      className={`min-h-[32px] rounded-lg px-3 text-[12px] font-semibold ${viewMode === m ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"}`}
                    >
                      {m === "orders" ? t("dues.byOrder") : t("dues.byCustomer")}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <select
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
                    aria-label={t("dues.sortHighest")}
                    className="h-10 appearance-none rounded-xl border border-[#e6e1d8] bg-white pl-3 pr-8 text-[12px] font-semibold text-gray-800 outline-none focus:border-[#c4552c]"
                  >
                    <option value="highest">{t("dues.sortHighest")}</option>
                    <option value="oldest">{t("dues.sortOldest")}</option>
                    <option value="newest">{t("dues.sortNewest")}</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tabs.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.value);
                    setCurrentPage(1);
                  }}
                  className={`min-h-[32px] rounded-full px-3 text-[12px] font-semibold transition-colors ${
                    statusFilter === tab.value ? "bg-gray-900 text-white" : "border border-[#e6e1d8] bg-white text-gray-700 hover:bg-[#faf8f5]"
                  }`}
                >
                  {tab.label}
                  {tab.count !== undefined && <span className={`ml-1 ${statusFilter === tab.value ? "text-gray-300" : "text-gray-400"}`}>{tab.count}</span>}
                </button>
              ))}
            </div>
          </div>

          {loading && orders.length === 0 ? (
            <p className="py-14 text-center text-sm text-gray-400">{t("dues.loading")}</p>
          ) : isEmpty ? (
            nobodyOwes ? (
              <div className="flex flex-col items-center px-6 py-12 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#e7f3ea] text-[#2f7d4f]">
                  <Check className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-gray-900">{t("dues.emptyTitle")}</h3>
                <p className="mt-1.5 max-w-sm text-[12px] leading-relaxed text-gray-600">{t("dues.emptyBody")}</p>
                <Link
                  href="/dashboard/pos"
                  className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#e6e1d8] bg-white px-4 text-[12px] font-semibold text-gray-900 hover:bg-[#faf8f5]"
                >
                  <Store className="h-4 w-4" />
                  {t("dues.openPos")}
                </Link>
              </div>
            ) : (
              <p className="py-14 text-center text-sm text-gray-500">{t("dues.emptyFilter")}</p>
            )
          ) : viewMode === "orders" ? (
            <>
              <div className="divide-y divide-[#f4f1ec]">
                {paginatedOrders.map((o) => {
                  const due = Number(o.due_amount) || 0;
                  return (
                    <div key={o.id} className="flex flex-col gap-3 px-4 py-3.5 md:flex-row md:items-center">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f1eee8] text-[13px] font-bold text-gray-700">
                          {(o.customer_name || "?").trim().charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={customerHref(o.customer_name)} className="truncate text-sm font-semibold text-gray-900 hover:underline">
                              {o.customer_name || t("dues.walkIn")}
                            </Link>
                            {statusPill(o)}
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-gray-500">
                            <span className="font-mono">{shortId(o.id)}</span>
                            <span>{formatDate(o.created_at)}</span>
                            {o.customer_mobile && (
                              <a href={`tel:${o.customer_mobile}`} className="inline-flex items-center gap-1 hover:text-gray-900">
                                <Phone className="h-3 w-3" />
                                {o.customer_mobile}
                              </a>
                            )}
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-4 text-right md:w-[300px]">
                        <div>
                          <p className="text-[10px] text-gray-500">{t("dues.bill")}</p>
                          <p className="text-[13px] font-semibold tabular-nums text-gray-800">৳{formatBDT(getOrderTotal(o))}</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-gray-500">{t("dues.paid")}</p>
                          <p className="text-[13px] font-semibold tabular-nums text-[#2f7d4f]">৳{formatBDT(paidOf(o))}</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-gray-500">{t("dues.due")}</p>
                          <p className={`text-[13px] font-bold tabular-nums ${due > 0 ? "text-[#c4552c]" : "text-gray-400"}`}>৳{formatBDT(due)}</p>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 md:w-[230px]">
                        <button
                          type="button"
                          onClick={() => handleViewReceipt(o)}
                          aria-label={t("dues.receipt")}
                          title={t("dues.receipt")}
                          className="flex h-[34px] w-[34px] items-center justify-center rounded-lg text-gray-500 hover:bg-[#f6f4f0] hover:text-gray-900"
                        >
                          <Receipt className="h-4 w-4" />
                        </button>
                        {due > 0 && collectButtons(o)}
                      </div>
                    </div>
                  );
                })}
              </div>
              {totalPages > 1 && (
                <div className="flex items-center justify-between gap-3 border-t border-[#f0ece5] px-4 py-3">
                  <p className="text-[12px] text-gray-500">{t("dues.page", { page: currentPage, total: totalPages })}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="flex min-h-[34px] items-center gap-1 rounded-lg border border-[#e6e1d8] px-3 text-[12px] font-semibold text-gray-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      {t("dues.prev")}
                    </button>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="flex min-h-[34px] items-center gap-1 rounded-lg border border-[#e6e1d8] px-3 text-[12px] font-semibold text-gray-700 disabled:opacity-40"
                    >
                      {t("dues.next")}
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="divide-y divide-[#f4f1ec]">
              {customerSummaries.map((c) => {
                const oldestDue = [...c.orders]
                  .filter((o) => (Number(o.due_amount) || 0) > 0)
                  .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())[0];
                return (
                  <div key={c.customer_name} className="flex flex-col gap-3 px-4 py-3.5 md:flex-row md:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fbeae2] text-[13px] font-bold text-[#9a3f1e]">
                        {c.customer_name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <Link href={customerHref(c.customer_name)} className="block truncate text-sm font-semibold text-gray-900 hover:underline">
                          {c.customer_name}
                        </Link>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-gray-500">
                          <span>{t("dues.ordersCount", { count: c.order_count })}</span>
                          <span>{t("dues.lastOrder", { date: formatDate(c.last_order_date) })}</span>
                          {c.customer_mobile && (
                            <a href={`tel:${c.customer_mobile}`} className="inline-flex items-center gap-1 hover:text-gray-900">
                              <Phone className="h-3 w-3" />
                              {c.customer_mobile}
                            </a>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-4 text-right md:w-[300px]">
                      <div>
                        <p className="text-[10px] text-gray-500">{t("dues.bill")}</p>
                        <p className="text-[13px] font-semibold tabular-nums text-gray-800">৳{formatBDT(c.total_bill)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-500">{t("dues.paid")}</p>
                        <p className="text-[13px] font-semibold tabular-nums text-[#2f7d4f]">৳{formatBDT(c.total_paid)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-gray-500">{t("dues.due")}</p>
                        <p className={`text-[13px] font-bold tabular-nums ${c.total_due > 0 ? "text-[#c4552c]" : "text-gray-400"}`}>৳{formatBDT(c.total_due)}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-1.5 md:w-[230px]">
                      <Link
                        href={customerHref(c.customer_name)}
                        aria-label={t("dues.viewCustomer")}
                        title={t("dues.viewCustomer")}
                        className="flex h-[34px] w-[34px] items-center justify-center rounded-lg text-gray-500 hover:bg-[#f6f4f0] hover:text-gray-900"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </Link>
                      {oldestDue && collectButtons(oldestDue)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <CollectDueModal
        isOpen={isCollectModalOpen}
        onClose={() => {
          setIsCollectModalOpen(false);
          setSelectedOrderForDue(null);
        }}
        order={selectedOrderForDue}
        initialMode={collectMode}
        onSuccess={handlePaymentSuccess}
      />

      <ReceiptModal
        order={receiptOrder}
        onClose={() => setReceiptOrder(null)}
        title={t("dues.receiptTitle")}
        primaryActionLabel={t("dues.printReceipt")}
      />
    </div>
  );
}
