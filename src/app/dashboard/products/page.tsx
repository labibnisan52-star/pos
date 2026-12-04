"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Barcode,
  Boxes,
  Camera,
  ChevronDown,
  Edit2,
  Globe,
  ImageIcon,
  Loader2,
  Minus,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useAuth } from "@/context/AuthContext";
import AddProductModal from "@/components/AddProductModal";
import NiimbotLabelPrint from "@/components/NiimbotLabelPrint";
import { formatBDT, roundMoney } from "@/lib/calculations";
import { generateMissingProductEmbeddings, type BatchEmbeddingProgress } from "@/lib/visual-search/generate";
import { useDataLoadState, SlowLoadingNotice } from "@/components/ui/data-loader";
import { useTranslation } from "@/lib/i18n";
import { readOfflineCatalog } from "@/lib/offline/sync";

const BarcodeScanner = dynamic(() => import("@/components/BarcodeScanner"), { ssr: false });

/** UI language for this screen (the mockup is English; switch to "bn" for Bangla). */
const LOCALE = "en" as const;
const ACCENT = "#c4552c";
const PAGE_SIZE = 30;
const LOW_STOCK = 5;
const STOCK_SAVE_DELAY = 600;

type Product = {
  id: string;
  name: string;
  price: number;
  stock: number;
  category: string;
  barcode: string;
  image_color: string;
  image_url?: string;
  unit?: string;
  product_type?: string;
  brand?: string;
  description?: string;
  warranty?: string;
  cost_price?: number;
};

type StatusFilter = "All" | "In Stock" | "Low Stock" | "Out of Stock";

const taka = (n: number) => `৳${formatBDT(n)}`;
const statusOf = (stock: number): "in" | "low" | "out" => (stock <= 0 ? "out" : stock <= LOW_STOCK ? "low" : "in");

export default function InventoryPage() {
  const router = useRouter();
  const { role } = useAuth();
  const { t } = useTranslation();
  const { t: tt } = useTranslation(LOCALE);
  const supabase = useMemo(() => createClient(), []);

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const { showSkeleton, isSlow } = useDataLoadState(loading);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [stockEditProduct, setStockEditProduct] = useState<Product | null>(null);
  const [stockInput, setStockInput] = useState("");
  const [savingStock, setSavingStock] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchEmbeddingProgress | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState("All Categories");
  const [filterStatus, setFilterStatus] = useState<StatusFilter>("All");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Inline stock stepper: optimistic, saved shortly after the last tap
  const stockTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const savedStock = useRef<Map<string, number>>(new Map());

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const offline = await readOfflineCatalog();
      if (offline.products.length > 0) {
        setProducts(
          offline.products.map((p) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            stock: p.stock,
            category: p.category,
            barcode: p.barcode || "",
            image_color: p.image_color || "bg-gray-100",
            image_url: p.image_url,
            unit: p.unit,
            cost_price: p.cost_price,
          }))
        );
      }
      setLoading(false);
      return;
    }

    const { data, error } = await supabase.from("products").select("*").order("created_at", { ascending: false });
    if (!error && data) {
      setProducts(data);
      savedStock.current = new Map(data.map((p: Product) => [p.id, Number(p.stock) || 0]));
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void fetchProducts(), 0);
    return () => clearTimeout(id);
  }, [fetchProducts]);

  // Deep links from the dashboard: ?q=search, ?status=Low Stock, ?add=1
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    const status = params.get("status");
    const add = params.get("add") === "1";
    if (!q && !status && !add) return;
    const id = setTimeout(() => {
      if (q) setSearch(q);
      if (status && ["In Stock", "Low Stock", "Out of Stock"].includes(status)) setFilterStatus(status as StatusFilter);
      if (add) {
        setProductToEdit(null);
        setIsModalOpen(true);
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  // Flush pending stock saves when leaving the page
  useEffect(() => {
    const timers = stockTimers.current;
    return () => timers.forEach((tm) => clearTimeout(tm));
  }, []);

  const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

  const handleDelete = async (id: string) => {
    if (isOffline()) {
      alert(t("offline.internetRequired"));
      return;
    }
    if (confirm(tt("prod.confirmDelete"))) {
      await supabase.from("purchase_orders").delete().eq("product_id", id);
      await supabase.from("products").delete().eq("id", id);
      fetchProducts();
    }
  };

  const adjustStock = (product: Product, delta: number) => {
    if (isOffline()) {
      setNotice(tt("prod.offline"));
      return;
    }
    const next = Math.max(0, (Number(product.stock) || 0) + delta);
    if (next === product.stock) return;
    setProducts((prev) => prev.map((p) => (p.id === product.id ? { ...p, stock: next } : p)));

    const timers = stockTimers.current;
    const existing = timers.get(product.id);
    if (existing) clearTimeout(existing);
    timers.set(
      product.id,
      setTimeout(async () => {
        timers.delete(product.id);
        const { error } = await supabase.from("products").update({ stock: next }).eq("id", product.id);
        if (error) {
          const before = savedStock.current.get(product.id) ?? product.stock;
          setProducts((prev) => prev.map((p) => (p.id === product.id ? { ...p, stock: before } : p)));
          setNotice(tt("prod.stockSaveFailed", { message: error.message }));
        } else {
          savedStock.current.set(product.id, next);
        }
      }, STOCK_SAVE_DELAY)
    );
  };

  const openStockModal = (product: Product) => {
    if (isOffline()) {
      alert(t("offline.internetRequired"));
      return;
    }
    setStockEditProduct(product);
    setStockInput(String(product.stock ?? 0));
    setStockError(null);
  };

  const handleSaveStock = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!stockEditProduct || savingStock) return;
    const normalized = stockInput.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).trim();
    const parsed = parseInt(normalized, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setStockError(tt("prod.stockInvalid"));
      return;
    }
    setSavingStock(true);
    setStockError(null);
    const { error } = await supabase.from("products").update({ stock: parsed }).eq("id", stockEditProduct.id);
    setSavingStock(false);
    if (error) {
      setStockError(error.message || tt("prod.stockSaveFailed", { message: "" }));
      return;
    }
    savedStock.current.set(stockEditProduct.id, parsed);
    setProducts((prev) => prev.map((p) => (p.id === stockEditProduct.id ? { ...p, stock: parsed } : p)));
    setStockEditProduct(null);
  };

  const handleGenerateEmbeddings = async () => {
    if (batchRunning) return;
    setBatchRunning(true);
    setBatchError(null);
    try {
      const result = await generateMissingProductEmbeddings(supabase, (prog) => setBatchProgress(prog), { batchSize: 5 });
      setBatchProgress(result);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : tt("prod.indexError"));
    } finally {
      setBatchRunning(false);
    }
  };

  const totalProducts = products.length;
  const lowStockItems = products.filter((p) => statusOf(p.stock) === "low").length;
  const outOfStock = products.filter((p) => statusOf(p.stock) === "out").length;
  const inStock = totalProducts - lowStockItems - outOfStock;
  const totalValue = roundMoney(products.reduce((sum, p) => sum + (Number(p.cost_price) || 0) * Math.max(0, Number(p.stock) || 0), 0));

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase().trim();
    return products.filter((p) => {
      const matchSearch = !q || p.name.toLowerCase().includes(q) || (p.barcode || "").toLowerCase().includes(q);
      const matchCategory = filterCategory === "All Categories" || p.category === filterCategory;
      const st = statusOf(p.stock);
      const matchStatus =
        filterStatus === "All" ||
        (filterStatus === "In Stock" && st === "in") ||
        (filterStatus === "Low Stock" && st === "low") ||
        (filterStatus === "Out of Stock" && st === "out");
      return matchSearch && matchCategory && matchStatus;
    });
  }, [products, search, filterCategory, filterStatus]);

  const categories = useMemo(() => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(), [products]);
  const shown = filteredProducts.slice(0, visible);
  const left = filteredProducts.length - shown.length;

  const statusTabs: Array<{ id: StatusFilter; label: string; short: string; count: number }> = [
    { id: "All", label: tt("prod.all"), short: tt("prod.all"), count: totalProducts },
    { id: "In Stock", label: tt("prod.inStock"), short: tt("prod.inStock"), count: inStock },
    { id: "Low Stock", label: tt("prod.low"), short: tt("prod.low"), count: lowStockItems },
    { id: "Out of Stock", label: tt("prod.out"), short: tt("prod.out"), count: outOfStock },
  ];

  const resetPaging = () => setVisible(PAGE_SIZE);

  const StatusBadge = ({ stock }: { stock: number }) => {
    const st = statusOf(stock);
    const map = {
      in: { cls: "bg-[#e7f3ea] text-[#2f7d4f] border-[#cfe6d6]", label: tt("prod.statusIn") },
      low: { cls: "bg-amber-50 text-amber-800 border-amber-200", label: tt("prod.statusLow") },
      out: { cls: "bg-red-50 text-red-700 border-red-200", label: tt("prod.statusOut") },
    }[st];
    return <span className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap ${map.cls}`}>{map.label.toUpperCase()}</span>;
  };

  const Thumb = ({ p, size = 40 }: { p: Product; size?: number }) => (
    <span className="rounded-xl bg-[#eef0f8] flex items-center justify-center overflow-hidden shrink-0" style={{ width: size, height: size }}>
      {p.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image_url} alt="" className="w-full h-full object-cover" loading="lazy" />
      ) : (
        <ImageIcon className="w-4 h-4 text-[#5b6bb5]" />
      )}
    </span>
  );

  const Stepper = ({ p }: { p: Product }) => (
    <div className="inline-flex items-center rounded-lg border border-[#ebe7e0] bg-white">
      <button type="button" aria-label={tt("prod.decrease")} onClick={() => adjustStock(p, -1)} disabled={p.stock <= 0} className="w-8 h-9 flex items-center justify-center text-gray-600 hover:text-gray-900 disabled:opacity-30">
        <Minus className="w-3.5 h-3.5" />
      </button>
      <button type="button" onClick={() => openStockModal(p)} title={tt("prod.editStock")} className="min-w-[44px] h-9 px-1 text-sm font-bold tabular-nums text-gray-900">
        {p.stock}
        {p.unit && p.unit !== "Piece" && <span className="ml-0.5 text-[10px] font-medium text-gray-400">{p.unit.toLowerCase()}</span>}
      </button>
      <button type="button" aria-label={tt("prod.increase")} onClick={() => adjustStock(p, 1)} className="w-8 h-9 flex items-center justify-center text-gray-600 hover:text-gray-900">
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  const Actions = ({ p }: { p: Product }) => (
    <div className="flex items-center gap-0.5">
      <NiimbotLabelPrint productName={p.name} productPrice={p.price} barcodeValue={p.barcode}>
        {(triggerPrint, printStatus) => (
          <button
            type="button"
            onClick={() => triggerPrint()}
            disabled={printStatus.isConnecting || printStatus.isPrinting}
            title={tt("prod.printLabel")}
            aria-label={tt("prod.printLabel")}
            className="w-9 h-9 flex items-center justify-center rounded-lg text-gray-600 hover:text-gray-900 hover:bg-gray-100"
          >
            {printStatus.isConnecting || printStatus.isPrinting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
          </button>
        )}
      </NiimbotLabelPrint>
      <button type="button" onClick={() => openStockModal(p)} title={tt("prod.editStock")} aria-label={tt("prod.editStock")} className="w-9 h-9 flex items-center justify-center rounded-lg text-gray-600 hover:text-gray-900 hover:bg-gray-100">
        <Boxes className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => {
          setProductToEdit(p);
          setIsModalOpen(true);
        }}
        title={tt("prod.edit")}
        aria-label={tt("prod.edit")}
        className="w-9 h-9 flex items-center justify-center rounded-lg text-gray-600 hover:text-gray-900 hover:bg-gray-100"
      >
        <Edit2 className="w-4 h-4" />
      </button>
      <button type="button" onClick={() => handleDelete(p.id)} title={tt("prod.delete")} aria-label={tt("prod.delete")} className="w-9 h-9 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50">
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  );

  const addButton = (short: boolean) => (
    <button
      type="button"
      onClick={() => {
        setProductToEdit(null);
        setIsModalOpen(true);
      }}
      className="h-11 px-4 rounded-xl text-white text-sm font-bold inline-flex items-center gap-1.5 shadow-sm hover:brightness-95"
      style={{ background: ACCENT }}
    >
      <Plus className="w-4 h-4" />
      {short ? tt("prod.add") : tt("prod.addProduct")}
    </button>
  );

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#f6f4f0] no-scrollbar">
      <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 space-y-4 sm:space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[28px] sm:text-[30px] font-bold text-gray-900 leading-tight">{tt("prod.title")}</h1>
            <p className="hidden sm:block text-[13px] text-gray-500 mt-0.5">{tt("prod.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            {role === "owner" && (
              <button
                type="button"
                onClick={handleGenerateEmbeddings}
                disabled={batchRunning}
                title={tt("prod.visualIndex")}
                aria-label={tt("prod.visualIndex")}
                className="hidden sm:flex h-11 w-11 rounded-xl bg-white border border-[#ebe7e0] items-center justify-center text-gray-700 hover:bg-gray-50 disabled:opacity-60"
              >
                {batchRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
              </button>
            )}
            <a
              href="/catalog"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex h-11 px-4 rounded-xl bg-white border border-[#ebe7e0] text-sm font-bold text-gray-900 items-center gap-2 hover:bg-gray-50"
            >
              <Globe className="w-4 h-4" />
              {tt("prod.publicCatalog")}
            </a>
            <span className="hidden sm:inline-flex">{addButton(false)}</span>
            <span className="sm:hidden">{addButton(true)}</span>
          </div>
        </div>

        {/* Visual index progress */}
        {(batchProgress || batchError) && (
          <div className="p-4 bg-white rounded-2xl border border-[#ebe7e0] space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2 font-bold text-gray-900">
              <span>
                {batchError
                  ? tt("prod.indexError")
                  : batchRunning
                    ? tt("prod.indexing", { name: batchProgress?.currentName || "…" })
                    : batchProgress && batchProgress.total === 0
                      ? tt("prod.indexNothing")
                      : tt("prod.indexDone", { ok: batchProgress?.succeeded ?? 0 }) +
                        (batchProgress && batchProgress.failed > 0 ? tt("prod.indexFailedPart", { count: batchProgress.failed }) : "")}
              </span>
              {batchProgress && batchProgress.total > 0 && (
                <span className="text-xs font-mono text-gray-500">
                  {batchProgress.processed} / {batchProgress.total}
                </span>
              )}
            </div>
            {batchError && <p className="text-xs text-red-600">{batchError}</p>}
            {batchProgress && batchProgress.total > 0 && (
              <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                <div className="h-full bg-[#4c9a64] transition-all" style={{ width: `${Math.round((batchProgress.processed / batchProgress.total) * 100)}%` }} />
              </div>
            )}
          </div>
        )}

        {/* Summary (desktop) */}
        <div className="hidden md:grid grid-cols-4 bg-white rounded-2xl border border-[#ebe7e0] overflow-hidden">
          <button type="button" onClick={() => { setFilterStatus("All"); resetPaging(); }} className="text-left p-5 hover:bg-[#faf8f5]">
            <p className="text-xs font-semibold text-gray-500">{tt("prod.totalProducts")}</p>
            <p className="font-display text-[26px] font-bold text-gray-900 mt-1.5">{loading ? "—" : totalProducts}</p>
          </button>
          <button type="button" onClick={() => { setFilterStatus("Low Stock"); resetPaging(); }} className="text-left p-5 border-l border-[#ebe7e0] hover:bg-[#faf8f5]">
            <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-[#d0882a]" />{tt("prod.lowStock")}</p>
            <p className="font-display text-[26px] font-bold text-[#a8641a] mt-1.5 flex items-center gap-1.5">
              {loading ? "—" : lowStockItems}
              {lowStockItems > 0 && <AlertTriangle className="w-4 h-4 text-[#d0882a]" />}
            </p>
          </button>
          <button type="button" onClick={() => { setFilterStatus("Out of Stock"); resetPaging(); }} className="text-left p-5 border-l border-[#ebe7e0] hover:bg-[#faf8f5]">
            <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-[#c0473a]" />{tt("prod.outOfStock")}</p>
            <p className="font-display text-[26px] font-bold text-[#c0473a] mt-1.5">{loading ? "—" : outOfStock}</p>
          </button>
          <div className="p-5 bg-[#fbeae2]">
            <p className="text-xs font-semibold text-[#9a3f1e]">{tt("prod.inventoryValue")}</p>
            <p className="font-display text-[26px] font-bold text-gray-900 mt-1.5">{loading ? "—" : taka(totalValue)}</p>
          </div>
        </div>

        {/* Summary (mobile) */}
        <div className="md:hidden bg-white rounded-2xl border border-[#ebe7e0] overflow-hidden">
          <div className="bg-[#fbeae2] px-4 py-3.5 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-[#9a3f1e]">{tt("prod.inventoryValueShort")}</p>
            <p className="font-display text-xl font-bold text-gray-900">{loading ? "—" : taka(totalValue)}</p>
          </div>
          <div className="grid grid-cols-3">
            <div className="p-3.5">
              <p className="text-[11px] text-gray-500">{tt("prod.products")}</p>
              <p className="font-display text-lg font-bold">{loading ? "—" : totalProducts}</p>
            </div>
            <button type="button" onClick={() => { setFilterStatus("Low Stock"); resetPaging(); }} className="text-left p-3.5 border-l border-[#ebe7e0]">
              <p className="text-[11px] text-gray-500 flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-[#d0882a]" />{tt("prod.lowStock")}</p>
              <p className="font-display text-lg font-bold text-[#a8641a]">{loading ? "—" : lowStockItems}</p>
            </button>
            <button type="button" onClick={() => { setFilterStatus("Out of Stock"); resetPaging(); }} className="text-left p-3.5 border-l border-[#ebe7e0]">
              <p className="text-[11px] text-gray-500 flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-[#c0473a]" />{tt("prod.out")}</p>
              <p className="font-display text-lg font-bold text-[#c0473a]">{loading ? "—" : outOfStock}</p>
            </button>
          </div>
        </div>

        {/* Mobile search + filters (outside the list card, as in the mockup) */}
        <div className="md:hidden space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); resetPaging(); }}
                placeholder={tt("prod.searchShort")}
                className="h-12 w-full pl-10 pr-3 rounded-xl bg-white border border-[#ebe7e0] text-sm outline-none focus:border-gray-400"
              />
            </div>
            <button type="button" onClick={() => setScannerOpen(true)} aria-label={tt("prod.scan")} className="w-12 h-12 rounded-xl bg-white border border-[#ebe7e0] flex items-center justify-center text-gray-800">
              <Barcode className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-label={tt("prod.filters")}
              aria-expanded={filtersOpen}
              className={`w-12 h-12 rounded-xl border flex items-center justify-center ${filtersOpen || filterCategory !== "All Categories" ? "bg-gray-900 text-white border-gray-900" : "bg-white border-[#ebe7e0] text-gray-800"}`}
            >
              <SlidersHorizontal className="w-5 h-5" />
            </button>
          </div>
          {filtersOpen && (
            <div className="relative">
              <select
                value={filterCategory}
                onChange={(e) => { setFilterCategory(e.target.value); resetPaging(); }}
                aria-label={tt("prod.allCategories")}
                className="h-11 w-full appearance-none pl-3.5 pr-9 rounded-xl bg-white border border-[#ebe7e0] text-sm font-semibold"
              >
                <option value="All Categories">{tt("prod.allCategories")}</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          )}
          <div className="grid grid-cols-4 gap-1 bg-[#ebe7e0]/70 rounded-xl p-1">
            {statusTabs.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => { setFilterStatus(s.id); resetPaging(); }}
                className={`h-10 rounded-lg text-xs font-bold ${filterStatus === s.id ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"}`}
              >
                {s.short}
              </button>
            ))}
          </div>
        </div>

        {/* List card */}
        <section className="bg-white rounded-2xl border border-[#ebe7e0]">
          {/* Desktop toolbar */}
          <div className="hidden md:flex items-center justify-between gap-3 p-4">
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); resetPaging(); }}
                  placeholder={tt("prod.searchPlaceholder")}
                  className="h-10 w-72 pl-9 pr-10 rounded-xl bg-[#f6f4f0] border border-transparent text-sm placeholder:text-gray-400 outline-none focus:bg-white focus:border-gray-300"
                />
                <button type="button" onClick={() => setScannerOpen(true)} title={tt("prod.scan")} aria-label={tt("prod.scan")} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-gray-500 hover:bg-white">
                  <Barcode className="w-4 h-4" />
                </button>
              </div>
              <div className="relative">
                <select
                  value={filterCategory}
                  onChange={(e) => { setFilterCategory(e.target.value); resetPaging(); }}
                  aria-label={tt("prod.allCategories")}
                  className="h-10 appearance-none pl-3 pr-8 rounded-xl bg-white border border-[#ebe7e0] text-sm font-semibold text-gray-800 outline-none cursor-pointer"
                >
                  <option value="All Categories">{tt("prod.allCategories")}</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
            <div className="inline-flex bg-[#f1efea] rounded-xl p-1 gap-1">
              {statusTabs.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => { setFilterStatus(s.id); resetPaging(); }}
                  className={`h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap ${filterStatus === s.id ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"}`}
                >
                  {s.label} {s.id !== "In Stock" && <span className="text-gray-400 font-semibold">{s.count}</span>}
                </button>
              ))}
            </div>
          </div>

          {showSkeleton ? (
            <div className="p-4 space-y-2">
              {isSlow && <SlowLoadingNotice onRetry={fetchProducts} />}
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-gray-100 animate-pulse" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <p className="py-14 text-center text-sm text-gray-500">{products.length === 0 ? tt("prod.emptyAll") : tt("prod.empty")}</p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[11px] font-bold text-gray-500 border-y border-[#f1efea]">
                      <th className="text-left px-5 py-2.5">{tt("prod.colItem").toUpperCase()}</th>
                      <th className="text-left px-3 py-2.5">{tt("prod.colName").toUpperCase()}</th>
                      <th className="text-left px-3 py-2.5">{tt("prod.colBarcode").toUpperCase()}</th>
                      <th className="text-left px-3 py-2.5">{tt("prod.colCategory").toUpperCase()}</th>
                      <th className="text-right px-3 py-2.5">{tt("prod.colPrice").toUpperCase()}</th>
                      <th className="text-right px-3 py-2.5">{tt("prod.colStock").toUpperCase()}</th>
                      <th className="text-left px-3 py-2.5">{tt("prod.colStatus").toUpperCase()}</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f1efea]">
                    {shown.map((p) => (
                      <tr key={p.id} className="hover:bg-[#faf8f5]">
                        <td className="px-5 py-3">
                          <Link href={`/dashboard/products/${p.id}`} aria-label={p.name}>
                            <Thumb p={p} />
                          </Link>
                        </td>
                        <td className="px-3 py-3">
                          <Link href={`/dashboard/products/${p.id}`} className="font-bold text-gray-900 hover:underline">
                            {p.name}
                          </Link>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-gray-600">{p.barcode || "—"}</td>
                        <td className="px-3 py-3 text-gray-700">{p.category || tt("prod.uncategorized")}</td>
                        <td className="px-3 py-3 text-right font-display font-bold tabular-nums">{taka(p.price)}</td>
                        <td className="px-3 py-3 text-right"><Stepper p={p} /></td>
                        <td className="px-3 py-3"><StatusBadge stock={p.stock} /></td>
                        <td className="px-4 py-3"><div className="flex justify-end"><Actions p={p} /></div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-[#f1efea]">
                {shown.map((p) => (
                  <div key={p.id} className="p-3.5 space-y-2.5">
                    <button type="button" onClick={() => router.push(`/dashboard/products/${p.id}`)} className="w-full flex items-start gap-3 text-left">
                      <Thumb p={p} size={48} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-gray-900 leading-snug">{p.name}</p>
                          <p className="font-display text-sm font-bold tabular-nums shrink-0">{taka(p.price)}</p>
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5 truncate">
                          {p.category || tt("prod.uncategorized")} · <span className="font-mono">{p.barcode || "—"}</span>
                        </p>
                        <div className="mt-1.5"><StatusBadge stock={p.stock} /></div>
                      </div>
                    </button>
                    <div className="flex items-center justify-between gap-2">
                      <Stepper p={p} />
                      <Actions p={p} />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {shown.length > 0 && (
            <div className={`${left > 0 ? "flex" : "hidden sm:flex"} items-center justify-between gap-3 px-4 sm:px-5 py-4 border-t border-[#f1efea]`}>
              <p className="hidden sm:block text-xs text-gray-500">{tt("prod.showing", { shown: shown.length, total: filteredProducts.length })}</p>
              {left > 0 && (
                <button type="button" onClick={() => setVisible((v) => v + PAGE_SIZE)} className="w-full sm:w-auto h-10 px-4 rounded-xl border border-[#ebe7e0] bg-white text-sm font-bold text-gray-900 hover:bg-gray-50">
                  <span className="hidden sm:inline">{tt("prod.loadMore")}</span>
                  <span className="sm:hidden">{tt("prod.loadMoreLeft", { count: left })}</span>
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {notice && (
        <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-xl">
          {notice}
        </div>
      )}

      {scannerOpen && (
        <BarcodeScanner
          onScan={(code) => {
            setSearch(code.trim());
            setFilterStatus("All");
            resetPaging();
            setScannerOpen(false);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}

      <AddProductModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setProductToEdit(null);
        }}
        onSuccess={() => {
          setProductToEdit(null);
          fetchProducts();
        }}
        productToEdit={productToEdit}
      />

      {/* Quick Edit Stock Modal */}
      {stockEditProduct && (
        <div onClick={() => !savingStock && setStockEditProduct(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <form onSubmit={handleSaveStock} onClick={(e) => e.stopPropagation()} className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-gray-100 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-gray-400">{tt("prod.stockTitle")}</p>
                <h3 className="font-display text-base font-bold text-gray-900 truncate">{stockEditProduct.name}</h3>
                <p className="text-xs text-gray-500">{tt("prod.currentStock", { stock: stockEditProduct.stock, unit: stockEditProduct.unit || "" })}</p>
              </div>
              <button type="button" onClick={() => setStockEditProduct(null)} disabled={savingStock} aria-label={tt("prod.close")} className="w-10 h-10 rounded-xl flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-center gap-2 bg-gray-50 p-2 rounded-xl border border-gray-200">
              <button
                type="button"
                onClick={() => setStockInput(String(Math.max(0, (parseInt(stockInput, 10) || 0) - 1)))}
                aria-label={tt("prod.decrease")}
                className="w-11 h-11 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-100"
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={stockInput}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setStockInput(e.target.value.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/[^0-9]/g, ""))}
                className="w-24 min-h-[44px] text-center text-xl font-extrabold text-gray-900 bg-transparent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setStockInput(String(Math.max(0, parseInt(stockInput, 10) || 0) + 1))}
                aria-label={tt("prod.increase")}
                className="w-11 h-11 rounded-lg bg-white border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-100"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              {[1, 5, 10, 20].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => setStockInput(String(Math.max(0, parseInt(stockInput, 10) || 0) + delta))}
                  className="flex-1 min-h-[38px] rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-bold text-gray-700"
                >
                  +{delta}
                </button>
              ))}
            </div>

            {stockError && <p className="text-xs font-semibold text-red-600">{stockError}</p>}

            <div className="flex items-center gap-2 pt-1">
              <button type="button" onClick={() => setStockEditProduct(null)} disabled={savingStock} className="flex-1 min-h-[44px] rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-100">
                {tt("prod.cancel")}
              </button>
              <button
                type="submit"
                disabled={savingStock}
                className="flex-1 min-h-[44px] rounded-xl text-sm font-bold text-white disabled:opacity-50 flex items-center justify-center gap-2"
                style={{ background: ACCENT }}
              >
                {savingStock ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {tt("prod.saving")}
                  </>
                ) : (
                  tt("prod.saveStock")
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
