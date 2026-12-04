"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Search,
  Share2,
  Package,
  Check,
  Phone,
  MessageCircle,
  X,
  Sparkles,
  ChevronRight,
} from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { createClient } from "@/utils/supabase/client";
import { formatBDT } from "@/lib/calculations";
import { loadStoreSettings } from "@/components/ReceiptModal";

const LOCALE = "en" as const;
const ALL = "__all__";

type ProductVariant = {
  id: string;
  product_id: string;
  variant_name: string;
  variant_value: string;
  price?: number | null;
  sku?: string | null;
};

type Product = {
  id: string;
  name: string;
  price: number;
  stock: number;
  category: string;
  barcode?: string;
  image_color?: string;
  image_url?: string;
  unit?: string;
  brand?: string;
  description?: string;
  warranty?: string;
};

export default function PublicCatalogPage() {
  const { t } = useTranslation(LOCALE);
  const supabase = useMemo(() => createClient(), []);
  const [products, setProducts] = useState<Product[]>([]);
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(ALL);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(
    null
  );
  const [copiedLink, setCopiedLink] = useState(false);

  const [storeSettings, setStoreSettings] = useState({
    shopName: "RIZQ",
    shopTagline: "Store Management",
    shopPhone: "",
    shopAddress: "",
    logoUrl: "",
  });

  useEffect(() => {
    const id = setTimeout(() => {
      const s = loadStoreSettings();
      setStoreSettings({
        shopName: s.shopName || "RIZQ",
        shopTagline: s.shopTagline || "Store Management",
        shopPhone: s.shopPhone || "",
        shopAddress: s.shopAddress || "",
        logoUrl: s.logoUrl || "",
      });
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const [prodRes, varRes] = await Promise.all([
        supabase
          .from("products")
          .select(
            "id, name, price, stock, category, barcode, image_color, image_url, unit, brand, description, warranty"
          )
          .order("created_at", { ascending: false }),
        supabase
          .from("product_variants")
          .select("id, product_id, variant_name, variant_value, price, sku")
          .order("created_at", { ascending: true }),
      ]);

      if (prodRes.data) setProducts(prodRes.data as Product[]);
      if (varRes.data) setVariants(varRes.data as ProductVariant[]);
    } catch (err) {
      console.error("Failed to load catalog:", err);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void fetchCatalog(), 0);
    return () => clearTimeout(id);
  }, [fetchCatalog]);

  const variantsByProduct = useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    for (const v of variants) {
      const list = map.get(v.product_id) || [];
      list.push(v);
      map.set(v.product_id, list);
    }
    return map;
  }, [variants]);

  const categories = useMemo(() => {
    return [
      ALL,
      ...Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    ];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.toLowerCase().trim();
    return products.filter((p) => {
      const matchCat =
        selectedCategory === ALL || p.category === selectedCategory;
      if (!matchCat) return false;
      if (!q) return true;

      const prodVariants = variantsByProduct.get(p.id) || [];
      const variantMatch = prodVariants.some((v) =>
        v.variant_value.toLowerCase().includes(q)
      );

      return (
        p.name.toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q)) ||
        variantMatch
      );
    });
  }, [products, search, selectedCategory, variantsByProduct]);

  const handleShare = async () => {
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    if (navigator.share) {
      try {
        await navigator.share({
          title: t("cat.shareTitle", { shop: storeSettings.shopName }),
          text: t("cat.shareText", { shop: storeSettings.shopName }),
          url: shareUrl,
        });
        return;
      } catch {
        // Fall back to clipboard
      }
    }

    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const priceOf = (product: Product, variant?: ProductVariant | null) =>
    variant?.price && Number(variant.price) > 0 ? Number(variant.price) : product.price;

  const getWhatsAppLink = (product: Product, variant?: ProductVariant | null) => {
    const phone = storeSettings.shopPhone.replace(/[^\d+]/g, "");
    const message = encodeURIComponent(
      t("cat.waMessage", {
        shop: storeSettings.shopName,
        product: product.name,
        variant: variant ? t("cat.waVariant", { value: variant.variant_value }) : "",
        price: formatBDT(priceOf(product, variant)),
      })
    );
    return phone ? `https://wa.me/${phone}?text=${message}` : `https://wa.me/?text=${message}`;
  };

  const openProduct = (product: Product) => {
    const prodVariants = variantsByProduct.get(product.id) || [];
    setSelectedProduct(product);
    setSelectedVariant(prodVariants.length > 0 ? prodVariants[0] : null);
  };

  const shopInitial = storeSettings.shopName.trim().charAt(0).toUpperCase() || "R";

  return (
    <div className="min-h-screen bg-[#f6f4f0] text-gray-900 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-[#ebe7e0]">
        <div className="max-w-[1000px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {storeSettings.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={storeSettings.logoUrl}
                alt={storeSettings.shopName}
                className="w-10 h-10 object-contain rounded-xl border border-[#ebe7e0] p-0.5 bg-white shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#c4552c] text-white flex items-center justify-center font-display text-lg font-bold shrink-0">
                {shopInitial}
              </div>
            )}
            <div className="min-w-0">
              <p className="font-display text-base font-bold leading-tight text-gray-900 truncate">{storeSettings.shopName}</p>
              <p className="text-[12px] text-gray-500">{t("cat.tagline")}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleShare}
            aria-label={t("cat.share")}
            className="h-11 w-11 sm:w-auto sm:h-10 sm:px-3.5 rounded-xl bg-white border border-[#e6e1d8] text-gray-900 hover:bg-[#f6f4f0] active:scale-95 transition-all text-[13px] font-semibold flex items-center justify-center gap-2 shrink-0"
          >
            {copiedLink ? <Check className="w-4 h-4 text-[#2f7d4f]" /> : <Share2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{copiedLink ? t("cat.copied") : t("cat.share")}</span>
          </button>
        </div>
      </header>

      <main className="max-w-[1000px] mx-auto px-4 sm:px-6 pt-5 sm:pt-10 pb-6 flex-1 w-full">
        {/* Search & categories */}
        <div className="relative sm:max-w-[600px]">
          <Search className="w-4 h-4 text-gray-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder={t("cat.searchShort")}
            aria-label={t("cat.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:hidden w-full h-12 pl-11 pr-4 bg-white border border-[#e6e1d8] rounded-xl text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#c4552c]"
          />
          <input
            type="text"
            placeholder={t("cat.searchPlaceholder")}
            aria-label={t("cat.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="hidden sm:block w-full h-12 pl-11 pr-4 bg-white border border-[#e6e1d8] rounded-xl text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-[#c4552c]"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-4 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`h-9 px-3.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active ? "bg-[#c4552c] text-white" : "bg-white border border-[#e6e1d8] text-gray-800 hover:bg-[#f6f4f0]"
                }`}
              >
                {cat === ALL ? t("cat.all") : cat}
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="py-24 text-center">
            <div className="w-12 h-12 rounded-2xl bg-white border border-[#ebe7e0] flex items-center justify-center mx-auto mb-3 animate-pulse">
              <Package className="w-6 h-6 text-gray-400" />
            </div>
            <p className="text-sm font-medium text-gray-500">{t("cat.loading")}</p>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="py-24 text-center max-w-sm mx-auto">
            <div className="w-16 h-16 rounded-3xl bg-[#fbeae2] flex items-center justify-center mx-auto mb-4">
              <Package className="w-8 h-8 text-[#c4552c]" />
            </div>
            <h3 className="text-base font-bold text-gray-900 mb-1">{t("cat.emptyTitle")}</h3>
            <p className="text-xs text-gray-500 mb-4">{t("cat.emptyBody")}</p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSelectedCategory(ALL);
              }}
              className="px-4 py-2 bg-[#c4552c] text-white rounded-xl text-xs font-semibold"
            >
              {t("cat.reset")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5">
            {filteredProducts.map((product) => {
              const prodVariants = variantsByProduct.get(product.id) || [];
              const inStock = (Number(product.stock) || 0) > 0;

              return (
                <button
                  type="button"
                  key={product.id}
                  onClick={() => openProduct(product)}
                  className="text-left bg-white rounded-2xl border border-[#ebe7e0] overflow-hidden flex flex-col hover:shadow-[0_6px_24px_rgba(0,0,0,0.07)] transition-shadow active:scale-[0.99] group"
                >
                  <div className="aspect-[6/5] sm:aspect-[6/5] bg-[#f1eee8] relative overflow-hidden flex items-center justify-center w-full">
                    {product.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.image_url}
                        alt={product.name}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    ) : (
                      <Package className="w-12 h-12 stroke-[1.5] text-gray-300" />
                    )}

                    <span
                      className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold shadow-sm ${
                        inStock ? "text-[#2f7d4f]" : "text-red-700"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${inStock ? "bg-[#4c9a64]" : "bg-red-500"}`} />
                      {inStock ? t("cat.inStock") : t("cat.soldOut")}
                    </span>

                    {prodVariants.length > 0 && (
                      <span className="absolute bottom-2 right-2 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-gray-700 shadow-sm">
                        {t("cat.sizes", { count: prodVariants.length })}
                      </span>
                    )}
                  </div>

                  <div className="p-3 sm:p-4 flex flex-col flex-1 gap-1 w-full">
                    {product.category && (
                      <p className="hidden sm:block text-[11px] font-semibold text-gray-500 truncate">{product.category}</p>
                    )}
                    <h3 className="text-sm sm:text-[15px] font-semibold text-gray-900 line-clamp-2 leading-snug">{product.name}</h3>
                    <div className="mt-auto flex items-center justify-between gap-2 pt-1 sm:pt-2">
                      <span className="font-display text-base sm:text-lg font-bold tabular-nums text-gray-900">
                        ৳{formatBDT(product.price)}
                      </span>
                      <span className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-[#fbeae2] px-3 py-1.5 text-[12px] font-semibold text-[#9a3f1e]">
                        {t("cat.view")}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Footer */}
        <footer className="mt-8 border-t border-[#e6e1d8] pt-4 text-[12px] text-gray-600 sm:flex sm:items-start sm:justify-between sm:gap-6">
          <div>
            <p>
              {t("cat.prices")}{" "}
              {storeSettings.shopPhone && (
                <>
                  <span className="hidden sm:inline">{t("cat.order", { phone: storeSettings.shopPhone })}</span>
                  <span className="sm:hidden">{t("cat.orderShort", { phone: storeSettings.shopPhone })}</span>
                </>
              )}
            </p>
            <Link href="/" className="mt-1 inline-block text-[11px] text-gray-400 hover:text-gray-700">
              {t("cat.staffLogin")}
            </Link>
          </div>
          {storeSettings.shopAddress && <p className="mt-1 sm:mt-0 sm:text-right">{storeSettings.shopAddress}</p>}
        </footer>
      </main>

      {/* Product details */}
      {selectedProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSelectedProduct(null)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#f0ece5] flex items-center justify-between">
              <span className="text-xs font-semibold text-gray-500">{t("cat.details")}</span>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                aria-label={t("cat.close")}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-gray-500 hover:bg-gray-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              <div className="aspect-4/3 sm:aspect-video bg-[#f1eee8] rounded-2xl overflow-hidden flex items-center justify-center relative">
                {selectedProduct.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selectedProduct.image_url} alt={selectedProduct.name} className="w-full h-full object-contain" />
                ) : (
                  <Package className="w-16 h-16 text-gray-300" />
                )}
                <span
                  className={`absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-semibold shadow-sm ${
                    (Number(selectedProduct.stock) || 0) > 0 ? "text-[#2f7d4f]" : "text-red-700"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${(Number(selectedProduct.stock) || 0) > 0 ? "bg-[#4c9a64]" : "bg-red-500"}`} />
                  {(Number(selectedProduct.stock) || 0) > 0 ? t("cat.inStock") : t("cat.soldOut")}
                </span>
              </div>

              <div>
                {(selectedProduct.brand || selectedProduct.category) && (
                  <p className="text-xs font-semibold text-gray-500 mb-0.5">
                    {[selectedProduct.brand, selectedProduct.category].filter(Boolean).join(" · ")}
                  </p>
                )}
                <h2 className="font-display text-xl sm:text-2xl font-bold text-gray-900 leading-tight">{selectedProduct.name}</h2>
                <p className="font-display mt-2 text-2xl sm:text-3xl font-bold tabular-nums text-gray-900">
                  ৳{formatBDT(priceOf(selectedProduct, selectedVariant))}
                </p>
              </div>

              {(variantsByProduct.get(selectedProduct.id) || []).length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-600">{t("cat.chooseOption")}</p>
                  <div className="flex flex-wrap gap-2">
                    {(variantsByProduct.get(selectedProduct.id) || []).map((v) => {
                      const active = selectedVariant?.id === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVariant(v)}
                          className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${
                            active
                              ? "bg-[#fbeae2] text-[#9a3f1e] border-[#f3cdbd]"
                              : "bg-white text-gray-700 border-[#e6e1d8] hover:border-gray-400"
                          }`}
                        >
                          <span>{v.variant_value}</span>
                          {v.price && Number(v.price) > 0 && (
                            <span className="ml-1.5 opacity-70">(৳{formatBDT(Number(v.price))})</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedProduct.description && (
                <div className="space-y-1.5 pt-2 border-t border-[#f0ece5]">
                  <h4 className="text-xs font-semibold text-gray-600">{t("cat.description")}</h4>
                  <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{selectedProduct.description}</p>
                </div>
              )}

              {selectedProduct.warranty && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs font-semibold text-amber-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{t("cat.warranty", { warranty: selectedProduct.warranty })}</span>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-[#f0ece5] bg-[#faf8f5] flex flex-col sm:flex-row gap-2.5">
              <a
                href={getWhatsAppLink(selectedProduct, selectedVariant)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[48px] py-3 px-4 rounded-xl bg-[#2f7d4f] hover:bg-[#276942] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <MessageCircle className="w-5 h-5" />
                <span>{t("cat.whatsapp")}</span>
              </a>
              {storeSettings.shopPhone && (
                <a
                  href={`tel:${storeSettings.shopPhone}`}
                  className="min-h-[48px] py-3 px-5 rounded-xl bg-white border border-[#e6e1d8] text-gray-800 hover:bg-gray-100 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span>{t("cat.call")}</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
