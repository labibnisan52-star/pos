"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Search,
  ChevronDown,
  ChevronRight,
  Download,
  Package,
  RefreshCw,
  Calendar,
  ReceiptText,
  Trash2,
  Clock,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { Z_INDEX } from "@/lib/z-index";
import {
  calculateLineTotal,
  DiscountType,
  formatBDT,
  PaymentStatus,
  roundMoney,
} from "@/lib/calculations";
import ReceiptModal, { ReceiptOrderData } from "@/components/ReceiptModal";
import CollectDueModal, { CollectDueOrder } from "@/components/CollectDueModal";

/** UI language for this screen (the mockup is English; switch to "bn" for Bangla). */
const LOCALE = "en" as const;
const ACCENT = "#c4552c";
const PAGE_SIZE = 20;

type SaleOrder = {
  id: string;
  created_at: string;
  customer_name: string;
  customer_mobile: string;
  subtotal?: number;
  discount_type?: string;
  discount_value?: number;
  discount_amount?: number;
  discount?: number;
  grand_total?: number;
  total_amount: number;
  amount_received?: number;
  paid_amount?: number;
  change?: number;
  due_amount?: number;
  payment_status?: string;
  payment_method: string;
  status: string;
  item_count: number;
  product_names: string;
};

type PurchaseOrder = {
  id: string;
  created_at: string;
  product_id?: string | null;
  supplier_name: string;
  product_name: string;
  quantity: number;
  total_cost: number;
  payment_method: string;
  received_by: string;
  status: string;
};

type SalesReturn = {
  id: string;
  created_at: string;
  customer_name: string;
  customer_mobile: string;
  refund_amount: number;
  refund_method: string;
  reason: string;
  item_count: number;
  restocked: boolean;
};

type DetailItem = {
  name: string;
  sub: string;
  qty: number;
  unitPrice: number;
  cost: number;
  revenue: number;
};

type DatePeriod = "All Time" | "Today" | "This Week" | "This Month";
type Tab = "sales" | "returns" | "purchase";

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
const shortId = (id: string) => "#" + id.replace(/-/g, "").slice(0, 8).toUpperCase();
const taka = (n: number) => `৳${formatBDT(n)}`;

const getOrderTotal = (o: SaleOrder): number => {
  if (o.grand_total !== undefined && o.grand_total !== null && (Number(o.grand_total) > 0 || Number(o.subtotal) > 0)) {
    return Number(o.grand_total);
  }
  return Number(o.total_amount) || 0;
};

const getOrderDiscount = (o: SaleOrder): number => Number(o.discount_amount ?? o.discount ?? 0) || 0;

function localDay(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="w-8 h-8 rounded-full bg-[#f1efea] text-gray-700 text-xs font-bold flex items-center justify-center shrink-0">
      {(name || "W").trim().charAt(0).toUpperCase()}
    </span>
  );
}

export default function HistoryPage() {
  const supabase = useMemo(() => createClient(), []);
  const { role } = useAuth();
  const { t } = useTranslation();
  const { t: tt } = useTranslation(LOCALE);
  const tk = (k: string, vars?: Record<string, string | number>) => tt(k as TranslationKey, vars);
  const isOwner = role !== "salesman";

  const [activeTab, setActiveTab] = useState<Tab>("sales");
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("All Payments");
  const [datePeriod, setDatePeriod] = useState<DatePeriod>("All Time");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DetailItem[] | "loading">>({});

  // Deep link from the dashboard search box: ?q=…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (!q) return;
    const id = setTimeout(() => setSearch(q), 0);
    return () => clearTimeout(id);
  }, []);

  const [salesOrders, setSalesOrders] = useState<SaleOrder[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [salesReturns, setSalesReturns] = useState<SalesReturn[]>([]);
  const [loading, setLoading] = useState(true);
  const [receiptOrder, setReceiptOrder] = useState<ReceiptOrderData | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);

  // Delete Sale State
  const [orderToDelete, setOrderToDelete] = useState<SaleOrder | null>(null);
  const [isDeletingOrder, setIsDeletingOrder] = useState(false);
  const [deleteToast, setDeleteToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Collect Due Modal State
  const [selectedOrderForDue, setSelectedOrderForDue] = useState<CollectDueOrder | null>(null);
  const [collectMode, setCollectMode] = useState<"partial" | "full">("partial");
  const [isCollectDueOpen, setIsCollectDueOpen] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: ordersData } = await supabase.from("orders").select("*").order("created_at", { ascending: false });

      if (ordersData && ordersData.length > 0) {
        const orderIds = ordersData.map((o) => o.id);
        const { data: itemsData } = await supabase
          .from("order_items")
          .select("order_id, quantity, products ( name )")
          .in("order_id", orderIds);

        const countMap: Record<string, number> = {};
        const namesMap: Record<string, string[]> = {};
        for (const item of itemsData || []) {
          countMap[item.order_id] = (countMap[item.order_id] ?? 0) + (Number(item.quantity) || 0);
          const prod = item.products as unknown as { name?: string } | null;
          if (prod?.name) (namesMap[item.order_id] ||= []).push(prod.name);
        }

        // Exclude legacy ৳0 customer-seed rows that have 0 items
        const enriched = (ordersData as SaleOrder[])
          .map((o) => ({
            ...o,
            status: o.status ?? "Completed",
            item_count: countMap[o.id] ?? 0,
            product_names: (namesMap[o.id] || []).join(" "),
          }))
          .filter((o) => o.item_count > 0 || getOrderTotal(o) > 0 || Number(o.subtotal || 0) > 0);

        setSalesOrders(enriched);
      } else {
        setSalesOrders([]);
      }

      const { data: returnsData } = await supabase.from("sales_returns").select("*").order("created_at", { ascending: false });
      if (returnsData) setSalesReturns(returnsData as SalesReturn[]);

      const { data: purchasesData } = await supabase.from("purchase_orders").select("*").order("created_at", { ascending: false });
      if (purchasesData) {
        // Ignore orphan purchase rows from deleted products (product_id === null) or 0-qty rows
        setPurchaseOrders(
          (purchasesData as PurchaseOrder[]).filter((po) => po.product_id !== null && (Number(po.quantity) || 0) > 0)
        );
      }
      setDetails({});
    } catch (err) {
      console.error("Failed to fetch history:", err);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void fetchData(), 0);
    return () => clearTimeout(id);
  }, [fetchData]);

  const handleConfirmDeleteSale = async () => {
    if (!orderToDelete || isDeletingOrder) return;
    setIsDeletingOrder(true);
    try {
      const res = await fetch(`/api/sales/${encodeURIComponent(orderToDelete.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("deleteSale.failed"));
      setSalesOrders((prev) => prev.filter((o) => o.id !== orderToDelete.id));
      setOrderToDelete(null);
      setDeleteToast({ type: "success", text: t("deleteSale.success") });
      setTimeout(() => setDeleteToast(null), 4000);
      await fetchData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("deleteSale.failed");
      setDeleteToast({ type: "error", text: msg });
      setTimeout(() => setDeleteToast(null), 5000);
    } finally {
      setIsDeletingOrder(false);
    }
  };

  const handleOpenCollectDue = (order: SaleOrder, mode: "partial" | "full" = "partial") => {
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
    setIsCollectDueOpen(true);
  };

  const handleOpenReceipt = async (order: SaleOrder) => {
    setLoadingReceiptId(order.id);
    try {
      const { data: orderItems } = await supabase
        .from("order_items")
        .select("quantity, price, line_total, variant_label, products ( name )")
        .eq("order_id", order.id);

      const mappedItems = (orderItems || []).map((oi: Record<string, unknown>) => {
        const prod = oi.products as { name?: string } | null;
        const qty = Number(oi.quantity) || 1;
        const unitPrice = Number(oi.price) || 0;
        const lineTotal =
          oi.line_total !== undefined && oi.line_total !== null && Number(oi.line_total) > 0
            ? Number(oi.line_total)
            : calculateLineTotal(unitPrice, qty);
        return {
          name: prod?.name || "Product",
          variant_label: oi.variant_label ? String(oi.variant_label) : null,
          quantity: qty,
          unit_price: unitPrice,
          line_total: lineTotal,
        };
      });

      const computedSubtotal = roundMoney(mappedItems.reduce((s, it) => s + (it.line_total || 0), 0));
      const subtotal = Number(order.subtotal) > 0 ? Number(order.subtotal) : computedSubtotal;
      const discountAmount = getOrderDiscount(order);
      const grandTotal = getOrderTotal(order);
      const paidAmount = order.paid_amount !== undefined && order.paid_amount !== null ? Number(order.paid_amount) : grandTotal;
      const amountReceived =
        order.amount_received !== undefined && order.amount_received !== null && Number(order.amount_received) > 0
          ? Number(order.amount_received)
          : paidAmount;
      const paymentStatus: PaymentStatus =
        order.payment_status === "Partial" || order.payment_status === "Unpaid" ? order.payment_status : "Paid";
      const discountType: DiscountType = order.discount_type === "percentage" ? "percentage" : "fixed";

      setReceiptOrder({
        id: order.id,
        created_at: order.created_at,
        customer_name: order.customer_name || "Walk-in Customer",
        customer_mobile: order.customer_mobile || "",
        payment_method: order.payment_method || "Cash",
        subtotal,
        discount_type: discountType,
        discount_value: Number(order.discount_value) || discountAmount,
        discount_amount: discountAmount,
        grand_total: grandTotal,
        amount_received: amountReceived,
        paid_amount: paidAmount,
        change: Number(order.change) || 0,
        due_amount: Number(order.due_amount) || 0,
        payment_status: paymentStatus,
        items: mappedItems,
      });
    } finally {
      setLoadingReceiptId(null);
    }
  };

  /** Loads the line items of one sale the first time its row is opened. */
  const toggleExpand = async (order: SaleOrder) => {
    if (expanded === order.id) {
      setExpanded(null);
      return;
    }
    setExpanded(order.id);
    if (details[order.id]) return;
    setDetails((prev) => ({ ...prev, [order.id]: "loading" }));
    const { data } = await supabase
      .from("order_items")
      .select("quantity, price, line_total, net_amount, unit_cost_price, variant_label, products ( name, unit )")
      .eq("order_id", order.id);
    const items: DetailItem[] = (data || []).map((oi: Record<string, unknown>) => {
      const prod = oi.products as { name?: string; unit?: string | null } | null;
      const qty = Number(oi.quantity) || 0;
      const price = Number(oi.price) || 0;
      const net = Number(oi.net_amount);
      const line = Number(oi.line_total);
      const revenue = Number.isFinite(net) && net > 0 ? net : Number.isFinite(line) && line > 0 ? line : calculateLineTotal(price, qty);
      return {
        name: prod?.name || "Product",
        sub: oi.variant_label ? String(oi.variant_label) : prod?.unit || "",
        qty,
        unitPrice: price,
        cost: roundMoney((Number(oi.unit_cost_price) || 0) * qty),
        revenue: roundMoney(revenue),
      };
    });
    setDetails((prev) => ({ ...prev, [order.id]: items }));
  };

  const matchesDatePeriod = useCallback(
    (iso: string) => {
      if (datePeriod === "All Time") return true;
      const d = new Date(iso);
      const now = new Date();
      if (datePeriod === "Today") {
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      }
      if (datePeriod === "This Week") {
        const start = new Date();
        start.setDate(now.getDate() - 6);
        start.setHours(0, 0, 0, 0);
        return d >= start;
      }
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    },
    [datePeriod]
  );

  const completedSales = useMemo(
    () => salesOrders.filter((o) => (o.status ?? "Completed").toLowerCase() !== "refunded" && matchesDatePeriod(o.created_at)),
    [salesOrders, matchesDatePeriod]
  );

  const refundedOrders = useMemo(
    () => salesOrders.filter((o) => (o.status ?? "").toLowerCase() === "refunded" && matchesDatePeriod(o.created_at)),
    [salesOrders, matchesDatePeriod]
  );

  const allReturns: SalesReturn[] = useMemo(
    () =>
      salesReturns.length > 0
        ? salesReturns.filter((r) => matchesDatePeriod(r.created_at))
        : refundedOrders.map((o) => ({
            id: o.id,
            created_at: o.created_at,
            customer_name: o.customer_name,
            customer_mobile: o.customer_mobile,
            refund_amount: getOrderTotal(o),
            refund_method: o.payment_method,
            reason: "",
            item_count: o.item_count,
            restocked: false,
          })),
    [salesReturns, refundedOrders, matchesDatePeriod]
  );

  const dateFilteredPurchases = useMemo(() => purchaseOrders.filter((p) => matchesDatePeriod(p.created_at)), [purchaseOrders, matchesDatePeriod]);

  const totalSalesAmount = useMemo(() => roundMoney(completedSales.reduce((a, o) => a + getOrderTotal(o), 0)), [completedSales]);
  const totalPurchasesAmount = useMemo(
    () => roundMoney(dateFilteredPurchases.reduce((a, o) => a + (Number(o.total_cost) || 0), 0)),
    [dateFilteredPurchases]
  );
  const totalRefundsAmount = useMemo(() => roundMoney(allReturns.reduce((a, o) => a + (Number(o.refund_amount) || 0), 0)), [allReturns]);
  const sellingDays = useMemo(() => new Set(completedSales.map((o) => localDay(o.created_at))).size, [completedSales]);
  const dailyAverage = sellingDays > 0 ? roundMoney(totalSalesAmount / sellingDays) : 0;

  const paymentMethods = useMemo(
    () => Array.from(new Set(salesOrders.map((o) => (o.payment_method || "").trim()).filter(Boolean))).sort(),
    [salesOrders]
  );

  const q = search.toLowerCase().trim();
  const filteredSales = useMemo(
    () =>
      completedSales.filter((o) => {
        const matchSearch =
          !q ||
          o.customer_name?.toLowerCase().includes(q) ||
          o.customer_mobile?.toLowerCase().includes(q) ||
          shortId(o.id).toLowerCase().includes(q) ||
          o.product_names.toLowerCase().includes(q);
        const matchPayment = paymentFilter === "All Payments" || o.payment_method?.toLowerCase() === paymentFilter.toLowerCase();
        return matchSearch && matchPayment;
      }),
    [completedSales, q, paymentFilter]
  );

  const filteredReturns = useMemo(
    () =>
      allReturns.filter(
        (o) =>
          (!q || o.customer_name?.toLowerCase().includes(q) || shortId(o.id).toLowerCase().includes(q)) &&
          (paymentFilter === "All Payments" || o.refund_method?.toLowerCase() === paymentFilter.toLowerCase())
      ),
    [allReturns, q, paymentFilter]
  );

  const filteredPurchases = useMemo(
    () =>
      dateFilteredPurchases.filter(
        (o) =>
          (!q ||
            o.supplier_name?.toLowerCase().includes(q) ||
            o.product_name?.toLowerCase().includes(q) ||
            shortId(o.id).toLowerCase().includes(q)) &&
          (paymentFilter === "All Payments" || o.payment_method?.toLowerCase() === paymentFilter.toLowerCase())
      ),
    [dateFilteredPurchases, q, paymentFilter]
  );

  const activeList: Array<{ id: string; created_at: string }> =
    activeTab === "sales" ? filteredSales : activeTab === "returns" ? filteredReturns : filteredPurchases;
  const shown = activeList.slice(0, visible);

  const resetPaging = () => {
    setVisible(PAGE_SIZE);
    setExpanded(null);
  };

  const handleTabChange = (tab: Tab) => {
    setActiveTab(tab);
    setSearch("");
    setPaymentFilter("All Payments");
    resetPaging();
  };

  const handleExportCSV = () => {
    let rows: string[][] = [];
    if (activeTab === "sales") {
      rows = [
        ["Order ID", "Date", "Customer", "Phone", "Items", "Discount (BDT)", "Grand Total (BDT)", "Due (BDT)", "Payment Method", "Payment Status"],
        ...filteredSales.map((o) => [
          shortId(o.id),
          new Date(o.created_at).toISOString(),
          `"${(o.customer_name || "Walk-in").replace(/"/g, '""')}"`,
          o.customer_mobile || "",
          String(o.item_count),
          getOrderDiscount(o).toFixed(2),
          getOrderTotal(o).toFixed(2),
          (Number(o.due_amount) || 0).toFixed(2),
          o.payment_method || "",
          o.payment_status || "Paid",
        ]),
      ];
    } else if (activeTab === "returns") {
      rows = [
        ["Return ID", "Date", "Customer", "Items", "Refund Amount (BDT)", "Method"],
        ...filteredReturns.map((r) => [
          shortId(r.id),
          new Date(r.created_at).toISOString(),
          `"${(r.customer_name || "Walk-in").replace(/"/g, '""')}"`,
          String(r.item_count),
          (Number(r.refund_amount) || 0).toFixed(2),
          r.refund_method || "",
        ]),
      ];
    } else {
      rows = [
        ["PO ID", "Date", "Supplier", "Product", "Quantity", "Total Cost (BDT)", "Status"],
        ...filteredPurchases.map((p) => [
          shortId(p.id),
          new Date(p.created_at).toISOString(),
          `"${(p.supplier_name || "").replace(/"/g, '""')}"`,
          `"${(p.product_name || "").replace(/"/g, '""')}"`,
          String(p.quantity),
          (Number(p.total_cost) || 0).toFixed(2),
          p.status || "",
        ]),
      ];
    }
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rizq-${activeTab}-history.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ── helpers for rendering ── */
  const todayKey = localDay(new Date().toISOString());
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = localDay(yesterday.toISOString());

  const dayLabel = (iso: string) => {
    const key = localDay(iso);
    const d = new Date(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    const pretty = d
      .toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", ...(sameYear ? {} : { year: "numeric" }) })
      .replace(/,/g, "")
      .replace(/^(\w+)\s/, "$1, ");
    const prefix = key === todayKey ? tt("orders.today") : key === yesterdayKey ? tt("orders.yesterday") : "";
    return (prefix ? `${prefix} · ${pretty}` : pretty).toUpperCase();
  };

  const groups = useMemo(() => {
    const out: Array<{ key: string; label: string; rows: typeof shown }> = [];
    for (const row of shown) {
      const key = localDay(row.created_at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(row);
      else out.push({ key, label: "", rows: [row] });
    }
    return out;
  }, [shown]);

  const itemsLabel = (n: number) => (n === 1 ? tt("orders.itemOne") : tt("orders.items", { count: n }));

  const statusOf = (o: SaleOrder) => {
    const due = Number(o.due_amount) || 0;
    if (o.payment_status === "Unpaid") return { dot: "bg-red-500", text: tt("orders.unpaid"), cls: "text-red-700", due };
    if (o.payment_status === "Partial" || due > 0) return { dot: "bg-amber-500", text: tt("orders.partial"), cls: "text-amber-700", due };
    return { dot: "bg-emerald-500", text: tt("orders.paid"), cls: "text-[#2f7d4f]", due };
  };

  const periodLabel = { "All Time": tt("orders.allTime"), Today: tt("orders.today"), "This Week": tt("orders.thisWeek"), "This Month": tt("orders.thisMonth") }[datePeriod];
  const what = activeTab === "sales" ? tt("orders.whatSales") : activeTab === "returns" ? tt("orders.whatReturns") : tt("orders.whatPurchases");
  const left = activeList.length - shown.length;

  const SaleDetail = ({ order }: { order: SaleOrder }) => {
    const items = details[order.id];
    const st = statusOf(order);
    const total = getOrderTotal(order);
    const costSum = Array.isArray(items) ? roundMoney(items.reduce((a, i) => a + i.cost, 0)) : 0;
    const profit = roundMoney(total - costSum);
    const discount = getOrderDiscount(order);

    const dueButtons = st.due > 0 && (
      <div className="flex gap-2">
        <button type="button" onClick={() => handleOpenCollectDue(order, "partial")} className="h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" />
          {tt("orders.collectPartial")}
        </button>
        <button type="button" onClick={() => handleOpenCollectDue(order, "full")} className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {tt("orders.collectFull")}
        </button>
      </div>
    );

    if (items === "loading" || !items) {
      return (
        <div className="px-4 py-4 text-xs text-gray-500 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {tt("orders.loadingItems")}
        </div>
      );
    }

    return (
      <>
        {/* Desktop detail table */}
        <div className="hidden md:block mx-3 mb-3 rounded-xl bg-white border border-[#ebe7e0] overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[11px] font-bold text-gray-500 border-b border-[#f1efea]">
                <th className="text-left px-4 py-2.5">{tt("orders.product")}</th>
                <th className="text-right px-3 py-2.5">{tt("orders.qty")}</th>
                <th className="text-right px-3 py-2.5">{tt("orders.unitPrice")}</th>
                {isOwner && <th className="text-right px-3 py-2.5">{tt("orders.cost")}</th>}
                {isOwner && <th className="text-right px-3 py-2.5">{tt("orders.profit")}</th>}
                <th className="text-right px-4 py-2.5">{tt("orders.revenue")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f1efea]">
              {items.map((it, i) => (
                <tr key={i}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-lg bg-[#f1efea] flex items-center justify-center shrink-0">
                        <Package className="w-4 h-4 text-gray-500" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-gray-900 truncate">{it.name}</p>
                        {it.sub && <p className="text-[11px] text-gray-500">{tt("orders.perUnit", { unit: it.sub })}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{it.qty}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{taka(it.unitPrice)}</td>
                  {isOwner && <td className="px-3 py-3 text-right tabular-nums text-gray-700">{taka(it.cost)}</td>}
                  {isOwner && <td className={`px-3 py-3 text-right tabular-nums font-semibold ${it.revenue - it.cost < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{taka(roundMoney(it.revenue - it.cost))}</td>}
                  <td className="px-4 py-3 text-right tabular-nums font-semibold">{taka(it.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#f1efea] text-xs text-gray-600">
            <div>{dueButtons}</div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span>{tt("orders.discount")} <b className="text-gray-900 tabular-nums">−{taka(discount)}</b></span>
              {isOwner && <span>{tt("orders.cost")} <b className="text-gray-900 tabular-nums">{taka(costSum)}</b></span>}
              {isOwner && <span>{tt("orders.profit")} <b className={`tabular-nums ${profit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{taka(profit)}</b></span>}
              <span>{tt("orders.total")} <b className="text-gray-900 tabular-nums">{taka(total)}</b></span>
            </div>
          </div>
        </div>

        {/* Mobile detail card */}
        <div className="md:hidden mx-3 mb-3 space-y-3">
          <div className="rounded-xl bg-white border border-[#ebe7e0] p-3.5 space-y-3">
            {items.map((it, i) => (
              <div key={i} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900 truncate">{it.name}</p>
                  <p className="text-[11px] text-gray-500 tabular-nums">{it.qty} × {taka(it.unitPrice)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold tabular-nums">{taka(it.revenue)}</p>
                  {isOwner && <p className="text-[11px] text-[#2f7d4f] tabular-nums">{tt("orders.profit").toLowerCase()} {taka(roundMoney(it.revenue - it.cost))}</p>}
                </div>
              </div>
            ))}
            <div className="border-t border-[#f1efea] pt-3 space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-gray-600">{tt("orders.discount")}</span><span className="tabular-nums">−{taka(discount)}</span></div>
              {isOwner && <div className="flex justify-between"><span className="text-gray-600">{tt("orders.cost")}</span><span className="tabular-nums">{taka(costSum)}</span></div>}
              {isOwner && <div className="flex justify-between"><span className="text-gray-600">{tt("orders.profit")}</span><span className={`tabular-nums font-semibold ${profit < 0 ? "text-red-700" : "text-[#2f7d4f]"}`}>{taka(profit)}</span></div>}
            </div>
          </div>
          {dueButtons}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-gray-600 truncate">{order.customer_name || tt("orders.walkIn")} · {order.payment_method || "Cash"}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={() => handleOpenReceipt(order)} disabled={loadingReceiptId === order.id} className="h-9 px-3 rounded-lg bg-white border border-[#ebe7e0] text-xs font-bold inline-flex items-center gap-1.5">
                {loadingReceiptId === order.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ReceiptText className="w-3.5 h-3.5" />}
                {tt("orders.receipt")}
              </button>
              <button type="button" aria-label={tt("orders.delete")} onClick={() => setOrderToDelete(order)} className="h-9 w-9 rounded-lg bg-white border border-[#ebe7e0] text-red-600 flex items-center justify-center">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </>
    );
  };

  const SaleRow = ({ order }: { order: SaleOrder }) => {
    const open = expanded === order.id;
    const st = statusOf(order);
    const name = order.customer_name && order.customer_name.toLowerCase() !== "walk-in customer" ? order.customer_name : tt("orders.walkIn");
    return (
      <div className={`rounded-xl ${open ? "bg-[#fbeae2]" : "hover:bg-[#faf8f5]"} transition-colors`}>
        {/* Desktop row */}
        <div className="hidden md:grid grid-cols-[28px_150px_90px_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-3 cursor-pointer" onClick={() => toggleExpand(order)}>
          <span className="text-gray-500">{open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</span>
          <div>
            <p className="font-mono text-[13px] font-bold text-gray-900">{shortId(order.id)}</p>
            <p className="text-[11px] text-gray-500">{formatTime(order.created_at)}</p>
          </div>
          <span className="text-sm text-gray-700">{itemsLabel(order.item_count)}</span>
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar name={name} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900 truncate">{name}</p>
              <p className={`text-[11px] ${st.cls} flex items-center gap-1`}>
                <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                {st.text}
                {st.due > 0 ? ` · ${tt("orders.due", { amount: taka(st.due) })}` : ""} · <span className="text-gray-500">{order.payment_method || "Cash"}</span>
              </p>
            </div>
          </div>
          <span className="font-display text-base font-bold tabular-nums text-gray-900 text-right">{taka(getOrderTotal(order))}</span>
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button type="button" title={tt("orders.receipt")} aria-label={tt("orders.receipt")} onClick={() => handleOpenReceipt(order)} disabled={loadingReceiptId === order.id} className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-600 hover:bg-white">
              {loadingReceiptId === order.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <ReceiptText className="w-4 h-4" />}
            </button>
            <button type="button" title={tt("orders.delete")} aria-label={tt("orders.delete")} onClick={() => setOrderToDelete(order)} className="w-8 h-8 rounded-lg flex items-center justify-center text-red-600 hover:bg-white">
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile row */}
        <button type="button" onClick={() => toggleExpand(order)} className="md:hidden w-full flex items-center gap-3 px-3 py-3 text-left">
          <div className="flex-1 min-w-0">
            <p className="font-mono text-[13px] font-bold text-gray-900">{shortId(order.id)}</p>
            <p className="text-[11px] text-gray-500">{formatTime(order.created_at)} · {itemsLabel(order.item_count)}</p>
          </div>
          <div className="text-right">
            <p className="font-display text-base font-bold tabular-nums">{taka(getOrderTotal(order))}</p>
            <p className={`text-[11px] font-semibold ${st.cls}`}>{st.due > 0 ? tt("orders.due", { amount: taka(st.due) }) : st.text}</p>
          </div>
          <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>

        {open && <SaleDetail order={order} />}
      </div>
    );
  };

  const ReturnRow = ({ r }: { r: SalesReturn }) => (
    <div className="flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-[#faf8f5]">
      <div className="w-[140px] md:w-[150px] shrink-0">
        <p className="font-mono text-[13px] font-bold text-gray-900">{shortId(r.id)}</p>
        <p className="text-[11px] text-gray-500">{formatTime(r.created_at)} <span className="md:hidden">· {itemsLabel(r.item_count)}</span></p>
      </div>
      <span className="hidden md:block w-[90px] text-sm text-gray-700">{itemsLabel(r.item_count)}</span>
      <div className="hidden md:flex items-center gap-2.5 flex-1 min-w-0">
        <Avatar name={r.customer_name || "W"} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900 truncate">{r.customer_name || tt("orders.walkIn")}</p>
          <p className="text-[11px] text-gray-500">
            {tt("orders.refundTo", { method: r.refund_method || "Cash" })} · {r.restocked ? tt("orders.restocked") : tt("orders.notRestocked")}
          </p>
        </div>
      </div>
      <span className="ml-auto font-display text-base font-bold tabular-nums text-red-700">−{taka(Number(r.refund_amount) || 0)}</span>
    </div>
  );

  const PurchaseRow = ({ p }: { p: PurchaseOrder }) => {
    const status = (p.status || "Received").toLowerCase();
    const statusText = status === "pending" ? tt("orders.pending") : status === "cancelled" ? tt("orders.cancelled") : tt("orders.received");
    const supplier = p.supplier_name && p.supplier_name !== "Direct Intake" ? p.supplier_name : tt("orders.directIntake");
    return (
      <div className="flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-[#faf8f5]">
        <div className="w-[140px] md:w-[150px] shrink-0">
          <p className="font-mono text-[13px] font-bold text-gray-900">{shortId(p.id)}</p>
          <p className="text-[11px] text-gray-500">{formatTime(p.created_at)}</p>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 truncate">{p.quantity} × {p.product_name}</p>
          <p className="text-[11px] text-gray-500 truncate">
            {supplier} · {p.payment_method || "Cash"} · {statusText}
          </p>
        </div>
        <span className="font-display text-base font-bold tabular-nums text-gray-900">{taka(Number(p.total_cost) || 0)}</span>
      </div>
    );
  };

  const emptyText = activeTab === "sales" ? tt("orders.emptySales") : activeTab === "returns" ? tt("orders.emptyReturns") : tt("orders.emptyPurchases");

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-4 sm:space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold text-gray-900 leading-tight">{tt("orders.title")}</h1>
            <p className="hidden sm:block text-[13px] text-gray-500 mt-0.5">{tt("orders.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={fetchData} title={tt("orders.refresh")} aria-label={tt("orders.refresh")} className="hidden sm:flex h-10 w-10 rounded-xl bg-white border border-[#ebe7e0] items-center justify-center text-gray-700 hover:bg-gray-50">
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={activeList.length === 0}
              aria-label={tt("orders.export")}
              className="h-10 w-10 sm:w-auto sm:px-4 rounded-xl text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
              style={{ background: ACCENT }}
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">{tt("orders.export")}</span>
            </button>
          </div>
        </div>

        {/* Summary */}
        {isOwner && (
          <>
            <div className="hidden md:grid grid-cols-4 bg-white rounded-2xl border border-[#ebe7e0] overflow-hidden">
              <button type="button" onClick={() => handleTabChange("sales")} className="text-left p-5 bg-[#fbeae2]">
                <p className="text-xs font-semibold text-[#9a3f1e]">{tt("orders.salesRevenue")}</p>
                <p className="font-display text-2xl font-bold text-gray-900 mt-2">{loading ? "—" : taka(totalSalesAmount)}</p>
                <p className="text-[11px] text-[#9a3f1e] mt-1">{completedSales.length === 1 ? tt("orders.orderOne") : tt("orders.ordersCount", { count: completedSales.length })}</p>
              </button>
              <div className="p-5 border-l border-[#ebe7e0]">
                <p className="text-xs font-semibold text-gray-500">{tt("orders.dailyAverage")}</p>
                <p className="font-display text-2xl font-bold text-gray-900 mt-2">{loading ? "—" : tt("orders.perDay", { amount: taka(dailyAverage) })}</p>
                <p className="text-[11px] text-gray-500 mt-1">{sellingDays === 1 ? tt("orders.avgHintOne") : tt("orders.avgHint", { days: sellingDays })}</p>
              </div>
              <button type="button" onClick={() => handleTabChange("returns")} className="text-left p-5 border-l border-[#ebe7e0] hover:bg-[#faf8f5]">
                <p className="text-xs font-semibold text-gray-500">{tt("orders.refunds")}</p>
                <p className="font-display text-2xl font-bold text-gray-900 mt-2">{loading ? "—" : taka(totalRefundsAmount)}</p>
                <p className="text-[11px] text-gray-500 mt-1">{allReturns.length === 1 ? tt("orders.orderOne") : tt("orders.ordersCount", { count: allReturns.length })}</p>
              </button>
              <button type="button" onClick={() => handleTabChange("purchase")} className="text-left p-5 border-l border-[#ebe7e0] hover:bg-[#faf8f5]">
                <p className="text-xs font-semibold text-gray-500">{tt("orders.purchaseCost")}</p>
                <p className="font-display text-2xl font-bold text-gray-900 mt-2">{loading ? "—" : taka(totalPurchasesAmount)}</p>
                <p className="text-[11px] text-gray-500 mt-1">{dateFilteredPurchases.length === 1 ? tt("orders.batchOne") : tt("orders.batches", { count: dateFilteredPurchases.length })}</p>
              </button>
            </div>

            <div className="md:hidden bg-white rounded-2xl border border-[#ebe7e0] overflow-hidden">
              <div className="bg-[#fbeae2] p-4 flex items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#9a3f1e]">{tt("orders.salesRevenue")}</p>
                  <p className="font-display text-[26px] font-bold text-gray-900 mt-1 leading-tight">{loading ? "—" : taka(totalSalesAmount)}</p>
                </div>
                <div className="text-right text-[11px] text-[#9a3f1e]">
                  <p>{tt("orders.ordersCount", { count: completedSales.length })}</p>
                  <p>{tt("orders.perDay", { amount: taka(dailyAverage) })}</p>
                </div>
              </div>
              <div className="grid grid-cols-2">
                <div className="p-4">
                  <p className="text-xs text-gray-500">{tt("orders.refunds")}</p>
                  <p className="font-display text-lg font-bold">{loading ? "—" : taka(totalRefundsAmount)}</p>
                </div>
                <div className="p-4 border-l border-[#ebe7e0]">
                  <p className="text-xs text-gray-500">{tt("orders.purchaseCost")}</p>
                  <p className="font-display text-lg font-bold">{loading ? "—" : taka(totalPurchasesAmount)}</p>
                </div>
              </div>
            </div>
          </>
        )}

        {/* List card */}
        <section className="bg-white rounded-2xl border border-[#ebe7e0]">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4">
            <div className={`grid ${isOwner ? "grid-cols-3" : "grid-cols-2"} lg:inline-flex bg-[#f1efea] rounded-xl p-1 gap-1`}>
              {(["sales", "returns", "purchase"] as Tab[])
                .filter((tab) => tab !== "purchase" || isOwner)
                .map((tab) => {
                  const count = tab === "sales" ? completedSales.length : tab === "returns" ? allReturns.length : dateFilteredPurchases.length;
                  const label = tab === "sales" ? tt("orders.tabSales") : tab === "returns" ? tt("orders.tabReturns") : tt("orders.tabPurchases");
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => handleTabChange(tab)}
                      className={`h-9 px-3.5 rounded-lg text-xs font-bold whitespace-nowrap ${activeTab === tab ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
                    >
                      {label} <span className={activeTab === tab ? "text-gray-500" : "text-gray-400"}>{count}</span>
                    </button>
                  );
                })}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 lg:flex-none">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    resetPaging();
                  }}
                  placeholder={tk("orders.searchPlaceholder")}
                  className="h-10 w-full lg:w-64 pl-9 pr-3 rounded-xl bg-[#f6f4f0] border border-transparent text-sm placeholder:text-gray-400 outline-none focus:bg-white focus:border-gray-300"
                />
              </div>
              <div className="relative hidden sm:block">
                <select
                  value={paymentFilter}
                  onChange={(e) => {
                    setPaymentFilter(e.target.value);
                    resetPaging();
                  }}
                  aria-label={tt("orders.allPayments")}
                  className="h-10 appearance-none pl-3 pr-8 rounded-xl bg-white border border-[#ebe7e0] text-sm font-semibold text-gray-800 outline-none cursor-pointer"
                >
                  <option value="All Payments">{tt("orders.allPayments")}</option>
                  {paymentMethods.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              <div className="relative">
                <Calendar className="sm:hidden w-4 h-4 text-gray-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={datePeriod}
                  onChange={(e) => {
                    setDatePeriod(e.target.value as DatePeriod);
                    resetPaging();
                  }}
                  aria-label={periodLabel}
                  className="h-10 appearance-none pl-9 sm:pl-3 pr-8 rounded-xl bg-white border border-[#ebe7e0] text-sm font-semibold text-gray-800 outline-none cursor-pointer"
                >
                  <option value="All Time">{tt("orders.allTime")}</option>
                  <option value="Today">{tt("orders.today")}</option>
                  <option value="This Week">{tt("orders.thisWeek")}</option>
                  <option value="This Month">{tt("orders.thisMonth")}</option>
                </select>
                <ChevronDown className="w-4 h-4 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="px-2 sm:px-3 pb-3">
            {loading && salesOrders.length === 0 ? (
              <div className="space-y-2 p-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-gray-100 animate-pulse" />
                ))}
              </div>
            ) : shown.length === 0 ? (
              <p className="py-12 text-center text-sm text-gray-500">{emptyText}</p>
            ) : (
              groups.map((g) => (
                <div key={g.key} className="mb-1">
                  <p className="px-3 pt-3 pb-1.5 text-[11px] font-bold text-gray-500">{dayLabel(g.rows[0].created_at)}</p>
                  <div className="space-y-0.5">
                    {g.rows.map((row) =>
                      activeTab === "sales" ? (
                        <SaleRow key={row.id} order={row as SaleOrder} />
                      ) : activeTab === "returns" ? (
                        <ReturnRow key={row.id} r={row as SalesReturn} />
                      ) : (
                        <PurchaseRow key={row.id} p={row as PurchaseOrder} />
                      )
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {shown.length > 0 && (
            <div className={`${left > 0 ? "flex" : "hidden sm:flex"} items-center justify-between gap-3 px-4 sm:px-5 py-4 border-t border-[#f1efea]`}>
              <p className="hidden sm:block text-xs text-gray-500">{tt("orders.showing", { shown: shown.length, total: activeList.length, what })}</p>
              {left > 0 && (
                <button
                  type="button"
                  onClick={() => setVisible((v) => v + PAGE_SIZE)}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl border border-[#ebe7e0] bg-white text-sm font-bold text-gray-900 hover:bg-gray-50"
                >
                  <span className="hidden sm:inline">{tt("orders.loadMore")}</span>
                  <span className="sm:hidden">{tt("orders.loadMoreLeft", { count: left })}</span>
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Receipt Viewer / Thermal Reprint Modal */}
      <ReceiptModal order={receiptOrder} onClose={() => setReceiptOrder(null)} title="Order Receipt" primaryActionLabel="Done" />

      {/* Collect Due Modal */}
      <CollectDueModal
        isOpen={isCollectDueOpen}
        onClose={() => {
          setIsCollectDueOpen(false);
          setSelectedOrderForDue(null);
        }}
        order={selectedOrderForDue}
        initialMode={collectMode}
        onSuccess={(updatedOrder) => {
          fetchData();
          setReceiptOrder(updatedOrder);
        }}
      />

      {/* Delete Sale Toast */}
      {deleteToast && (
        <div
          style={{ zIndex: Z_INDEX.toast, fontFamily: "var(--font-noto-bengali), var(--font-geist-sans), sans-serif" }}
          className={`fixed bottom-5 right-5 max-w-sm px-4 py-3 rounded-2xl shadow-lg border text-xs font-bold ${
            deleteToast.type === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {deleteToast.text}
        </div>
      )}

      {/* Delete Sale Confirmation Modal */}
      {orderToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          style={{ zIndex: Z_INDEX.bottomSheet, fontFamily: "var(--font-noto-bengali), var(--font-geist-sans), sans-serif" }}
          className="fixed inset-0 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-gray-100 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-gray-900">{t("deleteSale.confirmTitle")}</h3>
                <p className="text-xs text-gray-500 mt-1">
                  {shortId(orderToDelete.id)} • {orderToDelete.customer_name || "Walk-in"} • ৳{formatBDT(getOrderTotal(orderToDelete))}
                </p>
              </div>
            </div>
            <p className="text-xs text-gray-700 leading-relaxed bg-red-50/70 border border-red-100 rounded-xl p-3">{t("deleteSale.confirmDesc")}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOrderToDelete(null)}
                disabled={isDeletingOrder}
                className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-sm font-bold text-gray-700 transition-colors disabled:opacity-50"
              >
                {t("deleteSale.cancel")}
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteSale}
                disabled={isDeletingOrder}
                className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-sm font-bold text-white transition-colors disabled:opacity-50"
              >
                {isDeletingOrder ? t("deleteSale.deleting") : t("deleteSale.confirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
