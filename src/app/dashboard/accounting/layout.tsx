"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Boxes,
  FileText,
  Gauge,
  Landmark,
  ListOrdered,
  PiggyBank,
  Receipt,
  Wallet,
} from "lucide-react";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { BENGALI_FONT_STYLE } from "@/components/accounting/ui";

const BASE = "/dashboard/accounting";

const ACCOUNTING_TABS: Array<{ href: string; label: TranslationKey; icon: React.ElementType }> = [
  { href: `${BASE}/overview`, label: "accounting.nav.overview", icon: Gauge },
  { href: `${BASE}/cash-bank`, label: "accounting.nav.cashBank", icon: Landmark },
  { href: `${BASE}/income-expenses`, label: "accounting.nav.incomeExpenses", icon: Receipt },
  { href: `${BASE}/investments`, label: "accounting.nav.investments", icon: PiggyBank },
  { href: `${BASE}/profit-loss`, label: "accounting.nav.profitLoss", icon: BarChart3 },
  { href: `${BASE}/inventory`, label: "accounting.nav.inventory", icon: Boxes },
  { href: `${BASE}/salary-bills`, label: "accounting.nav.salaryBills", icon: Wallet },
  { href: `${BASE}/withdrawals`, label: "accounting.nav.withdrawals", icon: ArrowLeftRight },
  { href: `${BASE}/reports`, label: "accounting.nav.reports", icon: FileText },
  { href: `${BASE}/transactions`, label: "accounting.nav.transactions", icon: ListOrdered },
];

export default function AccountingLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useTranslation("en");

  // The main Accounts page is a single simple screen; the detailed pages keep
  // their tab bar plus a way back.
  if (pathname === BASE) {
    return (
      <div className="acc-print-root flex-1 min-h-0 flex flex-col bg-[#faf9f6] print:bg-white" style={BENGALI_FONT_STYLE}>
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">{children}</div>
      </div>
    );
  }

  return (
    <div className="acc-print-root flex-1 min-h-0 flex flex-col bg-[#faf9f6] print:bg-white" style={BENGALI_FONT_STYLE}>
      <nav
        aria-label={t("accounting.nav.title")}
        className="shrink-0 bg-white border-b border-gray-200 px-3 sm:px-6 print:hidden"
      >
        <div className="flex gap-1 overflow-x-auto no-scrollbar py-2">
          <Link
            href={BASE}
            className="min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap bg-black text-white hover:bg-gray-800"
          >
            <ArrowLeft className="w-4 h-4" />
            {t("accounting.simple.back")}
          </Link>
          {ACCOUNTING_TABS.map((tab) => {
            const active = pathname.startsWith(tab.href);
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                prefetch
                aria-current={active ? "page" : undefined}
                className={`min-h-[38px] shrink-0 inline-flex items-center gap-1.5 px-3 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                  active ? "bg-[#f3f0ea] text-gray-900" : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? "text-gray-900" : "text-gray-400"}`} />
                {t(tab.label)}
              </Link>
            );
          })}
        </div>
      </nav>
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">{children}</div>
    </div>
  );
}
