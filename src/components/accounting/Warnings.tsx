"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { formatTaka, toPaisa } from "@/lib/accounting/money";
import type { Position, ProfitLoss } from "@/lib/accounting/types";
import { methodLabel } from "./labels";
import { formatDate, Notice } from "./ui";

/**
 * Surfaces data gaps instead of silently showing misleading figures:
 * unrouted payment methods, items sold without cost, unvalued stock, and any
 * unexplained difference between net worth and recorded equity.
 */
export function FinancialWarnings({ position, performance }: { position: Position; performance?: ProfitLoss }) {
  const { t } = useTranslation("en");
  const items: React.ReactNode[] = [];

  if (position.account_count === 0) {
    items.push(t("accounting.warnings.noAccounts"));
  }
  if (position.unmapped_methods.length > 0) {
    items.push(
      <>
        {t("accounting.warnings.unmappedMethods", {
          methods: position.unmapped_methods.map(methodLabel).join(", "),
        })}{" "}
        <Link href="/dashboard/accounting/cash-bank" className="font-bold underline">
          {t("accounting.warnings.fixInCashBank")}
        </Link>
      </>
    );
  }
  if (performance && performance.items_missing_cost > 0) {
    items.push(t("accounting.warnings.missingCost", { count: performance.items_missing_cost }));
  }
  if (position.inventory_missing_cost_count > 0) {
    items.push(t("accounting.warnings.inventoryMissingCost", { count: position.inventory_missing_cost_count }));
  }
  if (Math.abs(toPaisa(position.equity.unreconciled_difference)) >= 100) {
    items.push(
      <>
        {t("accounting.warnings.unreconciled", { amount: formatTaka(position.equity.unreconciled_difference) })}{" "}
        <Link href="/dashboard/accounting/inventory" className="font-bold underline">
          {t("accounting.nav.inventory")}
        </Link>
      </>
    );
  }

  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <Notice tone="amber" icon={<AlertTriangle className="w-4 h-4" />}>
          <p className="font-bold mb-1">{t("accounting.warnings.title")}</p>
          <ul className="list-disc pl-4 space-y-1">
            {items.map((it, i) => (
              <li key={i}>{it}</li>
            ))}
          </ul>
        </Notice>
      )}
      <Notice tone="gray" icon={<Info className="w-4 h-4" />}>
        {t("accounting.warnings.booksStart", { date: formatDate(position.books_start_date) })}
      </Notice>
    </div>
  );
}
