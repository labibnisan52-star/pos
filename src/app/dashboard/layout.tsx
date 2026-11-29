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
  User,
  LogOut,
  RotateCcw,
  ShoppingCart,
  Briefcase,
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
import { translate, useTranslation } from "@/lib/i18n";
import PendingSalesSheet from "@/components/offline/PendingSalesSheet";

function NavLinkSpinner({
  forcePending = false,
  className = "",
}: {
  forcePending?: boolean;
  className?: string;
}) {
  const { pending } = useLinkStatus();
  const isPending = pending || forcePending;
  if (!isPending) return null;
  return (
    <Loader2
      aria-hidden="true"
      className={`w-3.5 h-3.5 animate-spin shrink-0 ${className}`}
    />
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [isExpanded, setIsExpanded] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [pendingSheetOpen, setPendingSheetOpen] = useState(false);
  const { isOnline, pendingCount, failedCount, isSyncing } = useOnlineStatus();
  const { t } = useTranslation();
  const isOffline = !isOnline;
  const [shopLogo, setShopLogo] = useState("");
  const [shopName, setShopName] = useState("RIZQ");
  const supabase = createClient();
  const { user, role, loading } = useAuth();

  // Require authentication for all dashboard routes
  useEffect(() => {
    if (!loading && !user) {
      router.replace("/");
    }
  }, [loading, user, router]);

  // Load store settings (including logo)
  useEffect(() => {
    const t = setTimeout(() => {
      const s = loadStoreSettings();
      if (s.logoUrl) setShopLogo(s.logoUrl);
      if (s.shopName) setShopName(s.shopName);
    }, 0);
    return () => clearTimeout(t);
  }, [pathname]);

  // Close mobile drawer & clear pending nav state on route change
  useEffect(() => {
    const t = setTimeout(() => {
      setMobileMenuOpen(false);
      setPendingHref(null);
    }, 0);
    return () => clearTimeout(t);
  }, [pathname]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    window.location.href = "/";
  };

  const allNavItems: Array<{
    name: string;
    href: string;
    icon: React.ElementType;
    external?: boolean;
    label?: string;
  }> = [
    { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    { name: "POS", href: "/dashboard/pos", icon: Store },
    { name: "Returns", href: "/dashboard/returns", icon: RotateCcw },
    { name: "Products", href: "/dashboard/products", icon: Package },
    { name: "Quick Add", href: "/quick-add", icon: MessageSquarePlus },
    { name: "Purchases", href: "/dashboard/purchases", icon: ShoppingCart },
    { name: "Investors", href: "/dashboard/investors", icon: Briefcase },
    { name: "Customers", href: "/dashboard/customers", icon: Users },
    { name: "Dues", href: "/dashboard/dues", icon: Coins },
    { name: "History", href: "/dashboard/history", icon: History },
    { name: "Analytics", href: "/dashboard/analytics", icon: BarChart2 },
    {
      name: "Accounting",
      href: "/dashboard/accounting",
      icon: Calculator,
      label: translate("accounting.nav.title", undefined, "en"),
    },
    { name: "Settings", href: "/dashboard/settings", icon: Settings },
    {
      name: "Public Catalog",
      href: "/catalog",
      icon: Globe,
      external: true,
    },
  ];

  const navItems =
    role === "owner"
      ? allNavItems
      : allNavItems.filter((item) =>
          [
            "POS",
            "Returns",
            "Customers",
            "Dues",
            "History",
            "Settings",
            "Public Catalog",
          ].includes(item.name)
        );

  const currentNav = allNavItems.find(
    (item) =>
      pathname === item.href ||
      (pathname.startsWith(item.href) && item.href !== "/dashboard")
  );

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
      <div className="flex flex-col md:flex-row h-dvh bg-gray-50 overflow-hidden">
        <div className="md:hidden h-14 px-3 bg-white border-b border-gray-200 flex items-center justify-between shrink-0">
          <div className="h-5 w-24 rounded-lg bg-gray-200/80 animate-pulse" />
          <div className="h-9 w-16 rounded-xl bg-gray-200/80 animate-pulse" />
        </div>
        <div className="hidden md:flex w-20 bg-white border-r border-gray-200 shrink-0" />
        <TablePageSkeleton statCount={4} rows={5} />
      </div>
    );
  }

  return (
    <div className="flex flex-col md:flex-row h-dvh bg-gray-50 overflow-hidden font-sans">
      <VisualSearchSyncBoot />
      {/* Mobile Top Bar (< md) */}
      <header className="md:hidden h-14 px-3 bg-white border-b border-gray-200 flex items-center justify-between shrink-0 z-30">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-gray-800 hover:bg-gray-100 active:bg-gray-200 transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex items-baseline gap-2">
            <span className="text-base font-black tracking-tight text-gray-900">
              RIZQ
            </span>
            {currentNav && (
              <span className="text-xs font-semibold text-gray-500">
                / {currentNav.label ?? currentNav.name}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {(!isOnline || pendingCount > 0 || failedCount > 0 || isSyncing) && (
            <button
              type="button"
              onClick={() => setPendingSheetOpen(true)}
              style={{
                fontFamily:
                  "var(--font-noto-bengali), var(--font-geist-sans), sans-serif",
              }}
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

          <Link
            href="/dashboard/pos"
            prefetch
            onClick={() => {
              if (pathname !== "/dashboard/pos") setPendingHref("/dashboard/pos");
            }}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all ${
              pathname === "/dashboard/pos"
                ? "bg-[#f3f0ea] text-gray-900"
                : pendingHref === "/dashboard/pos"
                ? "bg-gray-800 text-white opacity-90"
                : "bg-black text-white"
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>POS</span>
            <NavLinkSpinner forcePending={pendingHref === "/dashboard/pos"} />
          </Link>
        </div>
      </header>

      {/* Mobile Hamburger Drawer (< md) */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-2xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[84vw] bg-white h-full shadow-2xl flex flex-col justify-between z-10 overflow-y-auto">
            <div>
              <div className="h-16 px-4 border-b border-gray-100 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  {shopLogo && (
                    <img
                      src={shopLogo}
                      alt={shopName}
                      className="w-8 h-8 object-contain rounded-lg border border-gray-100 p-0.5 bg-white shrink-0"
                    />
                  )}
                  <div>
                    <span className="text-lg font-black tracking-tight text-gray-900">
                      {shopName} POS
                    </span>
                    <p className="text-[11px] text-gray-500">
                      Store Management
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-gray-500 hover:bg-gray-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="p-3 space-y-1">
                {navItems.map((item) => {
                  const isActive =
                    pathname === item.href ||
                    (pathname.startsWith(item.href) &&
                      item.href !== "/dashboard");
                  const Icon = item.icon;
                  const isPending = pendingHref === item.href;
                  return (
                    <Link
                      key={item.name}
                      href={item.href}
                      prefetch={!item.external}
                      target={item.external ? "_blank" : undefined}
                      rel={item.external ? "noopener noreferrer" : undefined}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        if (!item.external && pathname !== item.href) {
                          setPendingHref(item.href);
                        }
                      }}
                      className={`min-h-[48px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold active:scale-95 transition-all ${
                        isActive
                          ? "bg-[#f3f0ea] text-gray-900"
                          : isPending
                          ? "bg-gray-100 text-gray-900 animate-pulse"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      }`}
                    >
                      <Icon
                        className={`w-5 h-5 shrink-0 ${
                          isActive || isPending ? "text-gray-900" : "text-gray-400"
                        }`}
                      />
                      <span className="flex-1">{item.label ?? item.name}</span>
                      <NavLinkSpinner forcePending={isPending} className="text-gray-600" />
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="p-4 border-t border-gray-100 space-y-3">
              <div className="flex items-center gap-3 px-1">
                <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center shrink-0">
                  <User className="w-5 h-5 text-gray-600" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-gray-900 capitalize truncate">
                    {role || "Staff"}
                  </p>
                  {user?.email && (
                    <p className="text-xs text-gray-500 truncate">
                      {user.email}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 text-sm font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Log Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop & Tablet Sidebar (md+) */}
      <aside
        className={`hidden md:flex bg-white border-r border-gray-200 transition-all duration-200 ease-in-out flex-col justify-between shrink-0 ${
          isExpanded ? "w-60" : "w-20"
        }`}
        onMouseEnter={() => setIsExpanded(true)}
        onMouseLeave={() => setIsExpanded(false)}
      >
        <div className="overflow-y-auto no-scrollbar">
          {/* Logo */}
          <div className="h-16 flex items-center px-4 border-b border-gray-100">
            {isExpanded ? (
              <div className="flex items-center gap-2.5 min-w-0">
                {shopLogo && (
                  <img
                    src={shopLogo}
                    alt={shopName}
                    className="w-8 h-8 object-contain rounded-lg border border-gray-100 p-0.5 bg-white shrink-0 shadow-2xs"
                  />
                )}
                <div className="flex flex-col min-w-0">
                  <span className="text-lg font-black tracking-tight text-gray-900 truncate">
                    {shopName}
                  </span>
                  <span className="text-[11px] font-medium text-gray-400">
                    Store POS
                  </span>
                </div>
              </div>
            ) : shopLogo ? (
              <img
                src={shopLogo}
                alt={shopName}
                className="w-8 h-8 object-contain rounded-lg border border-gray-100 p-0.5 bg-white mx-auto shrink-0 shadow-2xs"
              />
            ) : (
              <span className="text-xl font-black tracking-tight text-gray-900 mx-auto">
                RZ
              </span>
            )}
          </div>

          {/* Nav Links */}
          <nav className="p-3 space-y-1.5">
            {navItems.map((item) => {
              const isActive =
                pathname === item.href ||
                (pathname.startsWith(item.href) && item.href !== "/dashboard");
              const Icon = item.icon;
              const isPending = pendingHref === item.href;
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  prefetch={!item.external}
                  target={item.external ? "_blank" : undefined}
                  rel={item.external ? "noopener noreferrer" : undefined}
                  title={!isExpanded ? item.label ?? item.name : undefined}
                  onClick={() => {
                    if (!item.external && pathname !== item.href) {
                      setPendingHref(item.href);
                    }
                  }}
                  className={`min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl active:scale-95 transition-all ${
                    isActive
                      ? "bg-[#f3f0ea] text-gray-900"
                      : isPending
                      ? "bg-gray-100 text-gray-900 animate-pulse"
                      : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                  } ${!isExpanded ? "justify-center" : ""}`}
                >
                  <Icon
                    className={`w-5 h-5 shrink-0 ${
                      isActive || isPending ? "text-gray-900" : "text-gray-400"
                    }`}
                  />
                  {isExpanded && (
                    <span className="font-semibold text-sm truncate flex-1">
                      {item.label ?? item.name}
                    </span>
                  )}
                  <NavLinkSpinner forcePending={isPending} className="text-gray-600" />
                </Link>
              );
            })}
          </nav>
        </div>

        {/* User / Bottom */}
        <div className="p-3 border-t border-gray-100 shrink-0">
          <div
            className={`flex items-center gap-3 px-2 py-2 ${
              !isExpanded ? "justify-center" : ""
            }`}
          >
            <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center shrink-0">
              <User className="w-5 h-5 text-gray-500" />
            </div>
            {isExpanded && (
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-sm font-bold text-gray-900 truncate capitalize">
                  {role ? role : "Loading..."}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-xs text-left font-semibold text-red-600 hover:text-red-800 mt-0.5"
                >
                  Log out
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col bg-gray-50">
        {isOffline && <OfflineStatusBanner />}
        {isRestrictedForSalesman ? (
          <div className="flex-1 flex items-center justify-center flex-col p-6 text-center">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-2">
              Access Restricted
            </h2>
            <p className="text-sm text-gray-500 mb-6 max-w-sm">
              Your account does not have permission to view owner management
              pages.
            </p>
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

      <PendingSalesSheet
        isOpen={pendingSheetOpen}
        isOnline={isOnline}
        onClose={() => setPendingSheetOpen(false)}
      />
    </div>
  );
}
