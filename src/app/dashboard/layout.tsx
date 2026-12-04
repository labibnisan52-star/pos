"use client";

import React, { useState, useEffect } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Store,
  Package,
  Users,
  History,
  BarChart2,
  Settings,
  LogOut,
  RotateCcw,
  ShoppingCart,
  Menu,
  X,
  Globe,
  Coins,
  MessageSquarePlus,
  Loader2,
  WifiOff,
  RefreshCw,
  AlertCircle,
  Calculator,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/utils/supabase/client";
import { loadStoreSettings } from "@/components/ReceiptModal";
import VisualSearchSyncBoot from "@/components/VisualSearchSyncBoot";
import { TablePageSkeleton } from "@/components/ui/skeleton";
import { OfflineStatusBanner } from "@/components/ui/data-loader";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import PendingSalesSheet from "@/components/offline/PendingSalesSheet";

/** Language of the navigation labels (matches the English mockup). */
const NAV_LOCALE = "en" as const;
const ACCENT = "#c4552c";

type NavGroup = "sell" | "stock" | "money" | "bottom";

interface NavItem {
  /** Stable id (used for the salesman filter) */
  name: string;
  href: string;
  icon: React.ElementType;
  labelKey: TranslationKey;
  group: NavGroup;
  external?: boolean;
}

const ALL_NAV_ITEMS: NavItem[] = [
  { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard, labelKey: "home.navDashboard", group: "sell" },
  { name: "POS", href: "/dashboard/pos", icon: Store, labelKey: "home.navPos", group: "sell" },
  { name: "Returns", href: "/dashboard/returns", icon: RotateCcw, labelKey: "home.navReturns", group: "sell" },
  { name: "History", href: "/dashboard/history", icon: History, labelKey: "home.navHistory", group: "sell" },
  { name: "Products", href: "/dashboard/products", icon: Package, labelKey: "home.navProducts", group: "stock" },
  { name: "Quick Add", href: "/quick-add", icon: MessageSquarePlus, labelKey: "home.navQuickAdd", group: "stock" },
  { name: "Purchases", href: "/dashboard/purchases", icon: ShoppingCart, labelKey: "home.navPurchases", group: "stock" },
  { name: "Public Catalog", href: "/catalog", icon: Globe, labelKey: "home.navCatalog", group: "stock", external: true },
  { name: "Customers", href: "/dashboard/customers", icon: Users, labelKey: "home.navCustomers", group: "money" },
  { name: "Dues", href: "/dashboard/dues", icon: Coins, labelKey: "home.navDues", group: "money" },
  { name: "Accounting", href: "/dashboard/accounting", icon: Calculator, labelKey: "home.navAccounting", group: "money" },
  { name: "Analytics", href: "/dashboard/analytics", icon: BarChart2, labelKey: "home.navAnalytics", group: "money" },
  { name: "Settings", href: "/dashboard/settings", icon: Settings, labelKey: "home.navSettings", group: "bottom" },
];

const SALESMAN_ITEMS = ["POS", "Returns", "Customers", "Dues", "History", "Settings", "Public Catalog"];

const GROUPS: Array<{ id: Exclude<NavGroup, "bottom">; labelKey: TranslationKey }> = [
  { id: "sell", labelKey: "home.navSell" },
  { id: "stock", labelKey: "home.navStock" },
  { id: "money", labelKey: "home.navMoney" },
];

function NavLinkSpinner({ forcePending = false, className = "" }: { forcePending?: boolean; className?: string }) {
  const { pending } = useLinkStatus();
  if (!pending && !forcePending) return null;
  return <Loader2 aria-hidden="true" className={`w-3.5 h-3.5 animate-spin shrink-0 ${className}`} />;
}

function isActive(pathname: string, href: string) {
  return pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
}

function BrandMark({ logo, name, size = 36 }: { logo: string; name: string; size?: number }) {
  if (logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={logo} alt={name} width={size} height={size} className="object-contain rounded-xl border border-gray-100 bg-white p-0.5 shrink-0" style={{ width: size, height: size }} />
    );
  }
  return (
    <span
      className="rounded-xl text-white font-display font-bold flex items-center justify-center shrink-0"
      style={{ width: size, height: size, background: ACCENT, fontSize: size * 0.45 }}
      aria-hidden
    >
      {(name || "R").trim().charAt(0).toUpperCase()}
    </span>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [pendingSheetOpen, setPendingSheetOpen] = useState(false);
  const { isOnline, pendingCount, failedCount, isSyncing } = useOnlineStatus();
  const { t } = useTranslation();
  const { t: tn } = useTranslation(NAV_LOCALE);
  const isOffline = !isOnline;
  const [shopLogo, setShopLogo] = useState("");
  const [shopName, setShopName] = useState("RIZQ");
  const supabase = createClient();
  const { user, role, loading } = useAuth();

  // Require authentication for all dashboard routes
  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, user, router]);

  // Load store settings (including logo)
  useEffect(() => {
    const id = setTimeout(() => {
      const s = loadStoreSettings();
      if (s.logoUrl) setShopLogo(s.logoUrl);
      if (s.shopName) setShopName(s.shopName);
    }, 0);
    return () => clearTimeout(id);
  }, [pathname]);

  // Close mobile drawer & clear pending nav state on route change
  useEffect(() => {
    const id = setTimeout(() => {
      setMobileMenuOpen(false);
      setPendingHref(null);
    }, 0);
    return () => clearTimeout(id);
  }, [pathname]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    window.location.href = "/";
  };

  // The POS screen keeps the slim icon rail so the sale area stays wide
  const compact = pathname.startsWith("/dashboard/pos");
  const wide = (cls: string) => (compact ? "" : cls);
  const navItems = role === "owner" ? ALL_NAV_ITEMS : ALL_NAV_ITEMS.filter((i) => SALESMAN_ITEMS.includes(i.name));
  const bottomItems = navItems.filter((i) => i.group === "bottom");
  const currentNav = ALL_NAV_ITEMS.find((i) => isActive(pathname, i.href));
  const roleLabel = role === "salesman" ? tn("home.roleSalesman") : tn("home.roleOwner");
  const roleSub = role === "salesman" ? tn("home.storeStaff") : tn("home.storeAdmin");

  const isRestrictedForSalesman =
    !loading &&
    role === "salesman" &&
    (pathname === "/dashboard" ||
      pathname.startsWith("/dashboard/analytics") ||
      pathname.startsWith("/dashboard/products") ||
      pathname.startsWith("/dashboard/purchases") ||
      pathname.startsWith("/dashboard/investors") ||
      pathname.startsWith("/dashboard/accounting"));

  if (loading || !user) {
    return (
      <div className="flex flex-col md:flex-row h-dvh bg-[#f6f4f0] overflow-hidden">
        <div className="md:hidden h-14 px-3 bg-white border-b border-[#ebe7e0] flex items-center justify-between shrink-0">
          <div className="h-5 w-24 rounded-lg bg-gray-200/80 animate-pulse" />
          <div className="h-9 w-16 rounded-xl bg-gray-200/80 animate-pulse" />
        </div>
        <div className="hidden md:flex w-[76px] lg:w-60 bg-white border-r border-[#ebe7e0] shrink-0" />
        <TablePageSkeleton statCount={4} rows={5} />
      </div>
    );
  }

  const renderLink = (item: NavItem, variant: "rail" | "drawer") => {
    const active = isActive(pathname, item.href);
    const pending = pendingHref === item.href;
    const Icon = item.icon;
    const label = tn(item.labelKey);
    return (
      <Link
        key={item.name}
        href={item.href}
        prefetch={!item.external}
        target={item.external ? "_blank" : undefined}
        rel={item.external ? "noopener noreferrer" : undefined}
        title={variant === "rail" ? label : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => {
          if (variant === "drawer") setMobileMenuOpen(false);
          if (!item.external && pathname !== item.href) setPendingHref(item.href);
        }}
        className={`group flex items-center gap-3 rounded-xl text-sm font-semibold transition-colors ${
          variant === "rail" ? `min-h-[40px] px-3 md:justify-center ${wide("lg:justify-start")}` : "min-h-[46px] px-3.5"
        } ${
          active
            ? "bg-[#fbeae2] text-[#b4441f]"
            : pending
              ? "bg-gray-100 text-gray-900 animate-pulse"
              : "text-gray-700 hover:bg-[#f6f4f0] hover:text-gray-900"
        }`}
      >
        <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? "text-[#c4552c]" : "text-gray-500 group-hover:text-gray-700"}`} />
        <span className={`flex-1 truncate ${variant === "rail" ? `hidden ${wide("lg:inline")}` : ""}`}>{label}</span>
        <NavLinkSpinner forcePending={pending} className={`text-gray-500 ${variant === "rail" ? `hidden ${wide("lg:block")}` : ""}`} />
      </Link>
    );
  };

  const renderGroups = (variant: "rail" | "drawer") =>
    GROUPS.map((g) => {
      const items = navItems.filter((i) => i.group === g.id);
      if (items.length === 0) return null;
      return (
        <div key={g.id} className="space-y-0.5">
          <p className={`px-3 pt-4 pb-1.5 text-[10px] font-bold text-gray-400 ${variant === "rail" ? `hidden ${wide("lg:block")}` : ""}`}>
            {tn(g.labelKey).toUpperCase()}
          </p>
          {variant === "rail" && <div className={`h-3 ${wide("lg:hidden")}`} />}
          {items.map((i) => renderLink(i, variant))}
        </div>
      );
    });

  const userCard = (variant: "rail" | "drawer") => (
    <div className={`flex items-center gap-3 rounded-xl bg-[#f6f4f0] p-2.5 ${variant === "rail" ? `md:justify-center ${wide("lg:justify-start")}` : ""}`}>
      <span className="w-9 h-9 rounded-full bg-gray-900 text-white font-bold text-sm flex items-center justify-center shrink-0">
        {roleLabel.charAt(0)}
      </span>
      <div className={`flex-1 min-w-0 ${variant === "rail" ? `hidden ${wide("lg:block")}` : ""}`}>
        <p className="text-sm font-bold text-gray-900 truncate">{roleLabel}</p>
        <p className="text-[11px] text-gray-500 truncate">{user?.email || roleSub}</p>
      </div>
      <button
        type="button"
        onClick={handleLogout}
        aria-label={tn("home.logOut")}
        title={tn("home.logOut")}
        className={`w-8 h-8 rounded-lg items-center justify-center text-[#c4552c] hover:bg-white shrink-0 ${variant === "rail" ? `hidden ${wide("lg:flex")}` : "flex"}`}
      >
        <LogOut className="w-4 h-4" />
      </button>
    </div>
  );

  return (
    <div className="flex flex-col md:flex-row h-dvh bg-[#f6f4f0] overflow-hidden font-sans">
      <VisualSearchSyncBoot />

      {/* Mobile top bar (< md) */}
      <header className="md:hidden h-14 px-3 bg-white border-b border-[#ebe7e0] flex items-center justify-between shrink-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark logo={shopLogo} name={shopName} size={32} />
          <span className="font-display text-base font-bold text-gray-900 truncate">
            {shopName.charAt(0).toUpperCase() + shopName.slice(1).toLowerCase()}
          </span>
          {currentNav && currentNav.name !== "Dashboard" && (
            <span className="text-xs font-semibold text-gray-500 truncate">/ {tn(currentNav.labelKey)}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(!isOnline || pendingCount > 0 || failedCount > 0 || isSyncing) && (
            <button
              type="button"
              onClick={() => setPendingSheetOpen(true)}
              style={{ fontFamily: "var(--font-noto-bengali), var(--font-geist-sans), sans-serif" }}
              className={`min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 border active:scale-95 transition-all ${
                failedCount > 0
                  ? "bg-red-50 text-red-700 border-red-200"
                  : isSyncing || (isOnline && pendingCount > 0)
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : "bg-amber-50 text-amber-800 border-amber-200"
              }`}
            >
              {failedCount > 0 ? (
                <>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("offline.badgeFailed", { count: failedCount })}</span>
                </>
              ) : isSyncing || (isOnline && pendingCount > 0) ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                  <span>{t("offline.badgeSyncing", { count: pendingCount })}</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3 h-3 shrink-0" />
                  <span>
                    {t("offline.badgeOffline")}
                    {pendingCount > 0 ? ` (${pendingCount})` : ""}
                  </span>
                </>
              )}
            </button>
          )}

          {pathname !== "/dashboard/pos" && (
            <Link
              href="/dashboard/pos"
              prefetch
              onClick={() => setPendingHref("/dashboard/pos")}
              className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 text-white active:scale-95 transition-all"
              style={{ background: ACCENT, opacity: pendingHref === "/dashboard/pos" ? 0.85 : 1 }}
            >
              <Store className="w-3.5 h-3.5" />
              <span>POS</span>
              <NavLinkSpinner forcePending={pendingHref === "/dashboard/pos"} />
            </Link>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label={tn("home.menu")}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-gray-800 hover:bg-gray-100 active:bg-gray-200"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Mobile drawer (< md) */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/45 backdrop-blur-2xs" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[84vw] bg-white h-full shadow-2xl flex flex-col z-10">
            <div className="h-16 px-4 border-b border-[#ebe7e0] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandMark logo={shopLogo} name={shopName} />
                <div className="min-w-0">
                  <p className="font-display text-base font-bold text-gray-900 truncate">{shopName}</p>
                  <p className="text-[11px] text-gray-500">{tn("home.storePos")}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={tn("home.menu")}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-gray-500 hover:bg-gray-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 pb-3">{renderGroups("drawer")}</nav>
            <div className="p-3 border-t border-[#ebe7e0] space-y-2 shrink-0">
              {bottomItems.map((i) => renderLink(i, "drawer"))}
              {userCard("drawer")}
            </div>
          </aside>
        </div>
      )}

      {/* Desktop & tablet sidebar (md+): icon rail on tablets, full sidebar on laptops */}
      <aside className={`hidden md:flex w-[76px] ${wide("lg:w-60")} bg-white border-r border-[#ebe7e0] flex-col shrink-0`}>
        <div className={`h-[72px] px-3 ${wide("lg:px-5 lg:justify-start")} flex items-center gap-3 md:justify-center shrink-0`}>
          <BrandMark logo={shopLogo} name={shopName} />
          <div className={`hidden ${wide("lg:block")} min-w-0`}>
            <p className="font-display text-[15px] font-bold text-gray-900 truncate leading-tight">{shopName}</p>
            <p className="text-[11px] text-gray-500">{tn("home.storePos")}</p>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto no-scrollbar px-3 pb-3">{renderGroups("rail")}</nav>
      </aside>

      {/* Main content */}
      <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col bg-[#f6f4f0]">
        {/* Desktop top appbar (md+) */}
        <header className="hidden md:flex h-14 px-5 bg-white border-b border-[#ebe7e0] items-center justify-between shrink-0 z-20">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-display text-base font-bold text-gray-900 truncate">
              {currentNav ? tn(currentNav.labelKey) : shopName}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {bottomItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  prefetch
                  onClick={() => {
                    if (pathname !== item.href) setPendingHref(item.href);
                  }}
                  className={`h-9 px-3 rounded-xl text-sm font-semibold flex items-center gap-2 transition-colors ${
                    active
                      ? "bg-[#fbeae2] text-[#b4441f]"
                      : "text-gray-700 hover:bg-[#f6f4f0] hover:text-gray-900"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      active ? "text-[#c4552c]" : "text-gray-500"
                    }`}
                  />
                  <span>{tn(item.labelKey)}</span>
                </Link>
              );
            })}

            <div className="flex items-center gap-2.5 rounded-xl bg-[#f6f4f0] pl-2 pr-1.5 py-1">
              <span className="w-7 h-7 rounded-full bg-gray-900 text-white font-bold text-xs flex items-center justify-center shrink-0">
                {roleLabel.charAt(0)}
              </span>
              <div className="min-w-0 max-w-[140px]">
                <p className="text-xs font-bold text-gray-900 leading-tight truncate">
                  {roleLabel}
                </p>
                <p className="text-[10px] text-gray-500 leading-tight truncate">
                  {user?.email || roleSub}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                aria-label={tn("home.logOut")}
                title={tn("home.logOut")}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#c4552c] hover:bg-white shrink-0 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>

        {isOffline && <OfflineStatusBanner />}
        {isRestrictedForSalesman ? (
          <div className="flex-1 flex items-center justify-center flex-col p-6 text-center">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-2">Access Restricted</h2>
            <p className="text-sm text-gray-500 mb-6 max-w-sm">Your account does not have permission to view owner management pages.</p>
            <Link
              href="/dashboard/pos"
              className="min-h-[46px] bg-black text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-gray-800 transition-colors flex items-center"
            >
              Go to POS
            </Link>
          </div>
        ) : (
          children
        )}
      </main>

      <PendingSalesSheet isOpen={pendingSheetOpen} isOnline={isOnline} onClose={() => setPendingSheetOpen(false)} />
    </div>
  );
}
