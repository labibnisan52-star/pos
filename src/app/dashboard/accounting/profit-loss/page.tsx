"use client";

import React, { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { formatPercent, formatTaka } from "@/lib/accounting/money";
import type { ReportDocument } from "@/lib/accounting/export";
import type { ProfitLoss } from "@/lib/accounting/types";
import { useAccData } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { ExportBar } from "@/components/accounting/ReportView";
import { profitLossLines, profitLossSections } from "@/components/accounting/reports";
import { categoryLabel } from "@/components/accounting/labels";
import { Card, ErrorBox, formatDate, formatDateTime, Money, Notice, PageShell, SkeletonRows, StatCard, StatGrid } from "@/components/accounting/ui";

export default function ProfitLossPage() {
  const { t } = useTranslation("en");
  const { period, setPeriod, range } = usePeriod("month");
  const pl = useAccData<ProfitLoss>("profit-loss", { from: range.from, to: range.to });

  const periodText = range.from
    ? t("accounting.reports.periodLabel", { from: formatDate(range.from), to: formatDate(range.to) })
    : t("accounting.reports.allTime");

  const doc: ReportDocument | null = useMemo(
    () =>
      pl.data
        ? {
            title: t("accounting.reports.profitLoss"),
            subtitle: periodText,
            generatedAt: t("accounting.reports.generatedAt", { date: formatDateTime(new Date().toISOString()) }),
            sections: profitLossSections(t, pl.data),
          }
        : null,
    [pl.data, periodText, t]
  );

  const data = pl.data;
  return (
    <PageShell
      title={t("accounting.profitLoss.title")}
      subtitle={t("accounting.profitLoss.subtitle")}
      actions={
        <>
          <PeriodPicker value={period} onChange={setPeriod} />
          <ExportBar doc={doc} />
        </>
      }
    >
      {pl.error && <ErrorBox error={pl.error} onRetry={pl.reload} />}
      {!data ? (
        !pl.error && <SkeletonRows rows={10} />
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard label={t("accounting.profitLoss.totalRevenue")} value={data.total_revenue} />
            <StatCard label={t("accounting.overview.cogs")} value={data.cogs} />
            <StatCard label={t("accounting.profitLoss.totalExpenses")} value={data.total_expenses} />
            <StatCard label={t("accounting.profitLoss.netProfit")} value={data.net_profit} colored emphasis />
            <StatCard label={t("accounting.profitLoss.grossMargin")} plain={formatPercent(data.gross_margin_pct)} />
            <StatCard label={t("accounting.profitLoss.netMargin")} plain={formatPercent(data.net_margin_pct)} />
          </StatGrid>

          {data.items_missing_cost > 0 && (
            <Notice tone="amber" icon={<AlertTriangle className="w-4 h-4" />}>
              {t("accounting.warnings.missingCost", { count: data.items_missing_cost })}
            </Notice>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            <Card className="lg:col-span-3" title={t("accounting.profitLoss.title")} hint={`${periodText} · ${t("accounting.profitLoss.orders", { count: data.order_count })}`}>
              <dl className="divide-y divide-gray-100">
                {profitLossLines(t, data).map((l) => (
                  <div
                    key={l.key}
                    className={`flex items-center justify-between gap-4 py-2.5 ${
                      l.kind === "total" ? "bg-gray-900 text-white -mx-4 sm:-mx-5 px-4 sm:px-5 rounded-xl mt-2" : ""
                    }`}
                  >
                    <dt className={`text-sm ${l.kind === "line" ? "text-gray-600 pl-3" : "font-bold"} ${l.kind === "total" ? "text-white" : "text-gray-900"}`}>
                      {l.label}
                    </dt>
                    <dd className={`tabular-nums ${l.kind === "line" ? "text-sm text-gray-700" : "text-base font-black"}`}>
                      {l.kind === "total" ? (
                        <span className={data.net_profit < 0 ? "text-red-300" : "text-white"}>{formatTaka(l.value)}</span>
                      ) : l.kind === "subtotal" ? (
                        <Money value={l.value} colored />
                      ) : (
                        formatTaka(l.value)
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-[11px] text-gray-500 mt-4">
                {t("accounting.profitLoss.notIncluded", {
                  investment: formatTaka(data.investment),
                  reinvestment: formatTaka(data.reinvestment),
                  withdrawals: formatTaka(data.withdrawals),
                })}
              </p>
            </Card>

            <Card className="lg:col-span-2" title={t("accounting.profitLoss.expenseBreakdown")}>
              {data.expenses_by_category.length === 0 ? (
                <p className="text-sm text-gray-500">{t("accounting.common.noDataForPeriod")}</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.expenses_by_category.map((c) => {
                    const pct = data.total_expenses > 0 ? (c.amount / data.total_expenses) * 100 : 0;
                    return (
                      <li key={c.category_id ?? "none"}>
                        <div className="flex justify-between gap-2 text-sm">
                          <span className="text-gray-700 truncate">
                            {c.code ? categoryLabel(t, { code: c.code, name: c.name ?? c.code, is_system: true }) : t("accounting.categories.uncategorized")}
                          </span>
                          <Money value={c.amount} className="font-semibold" />
                        </div>
                        <div className="h-1.5 rounded-full bg-gray-100 mt-1 overflow-hidden">
                          <div className="h-full rounded-full bg-[#257de0]" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </PageShell>
  );
}
