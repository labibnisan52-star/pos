"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { ArrowLeftRight, Banknote, Landmark, PiggyBank, Receipt, Smartphone, Wallet } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { chooseBucket } from "@/lib/accounting/periods";
import { formatPercent, formatTaka, sumMoney, toPaisa } from "@/lib/accounting/money";
import type { Overview, SeriesResult } from "@/lib/accounting/types";
import { useAccData } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { FinancialWarnings } from "@/components/accounting/Warnings";
import { bucketLabel, ChartCard, GroupedBars, Lines, RankedBars, SERIES } from "@/components/accounting/charts";
import { categoryLabel } from "@/components/accounting/labels";
import { Card, ErrorBox, Money, PageShell, SkeletonStats, StatCard, StatGrid } from "@/components/accounting/ui";

export default function AccountingOverviewPage() {
  const { t } = useTranslation("en");
  const { period, setPeriod, range } = usePeriod("month");
  const bucket = chooseBucket(range);
  const overview = useAccData<Overview>("overview", { from: range.from, to: range.to });
  const series = useAccData<SeriesResult>("series", { from: range.from, to: range.to, bucket });

  const rows = useMemo(() => {
    const s = series.data;
    if (!s) return [];
    return s.series.map((p) => ({
      label: bucketLabel(p.bucket, s.bucket),
      income: p.income,
      expenses: sumMoney([p.cogs, p.expenses]),
      net_profit: p.net_profit,
      cash_in: p.cash_in,
      cash_out: p.cash_out,
      net_sales: p.net_sales,
      gross_profit: p.gross_profit,
    }));
  }, [series.data]);

  const pos = overview.data?.position;
  const perf = overview.data?.performance;

  const expenseRows = useMemo(() => {
    const list = perf?.expenses_by_category ?? [];
    const labelled = list.map((c) => ({
      label: c.code ? categoryLabel(t, { code: c.code, name: c.name ?? c.code, is_system: true }) : t("accounting.categories.uncategorized"),
      amount: c.amount,
    }));
    if (labelled.length <= 8) return labelled;
    const top = labelled.slice(0, 7);
    top.push({
      label: t("accounting.categories.other_expenses"),
      amount: sumMoney(labelled.slice(7).map((r) => r.amount)),
    });
    return top;
  }, [perf, t]);

  return (
    <PageShell
      title={t("accounting.overview.title")}
      subtitle={t("accounting.overview.subtitle")}
      actions={<PeriodPicker value={period} onChange={setPeriod} />}
    >
      {overview.error && <ErrorBox error={overview.error} onRetry={overview.reload} />}

      {!pos || !perf ? (
        !overview.error && (
          <>
            <SkeletonStats count={8} />
            <SkeletonStats count={8} />
          </>
        )
      ) : (
        <>
          <FinancialWarnings position={pos} performance={perf} />

          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-black text-gray-900">{t("accounting.overview.positionTitle")}</h2>
              <span className="text-xs text-gray-500">{t("accounting.overview.positionHint")}</span>
            </div>
            <StatGrid cols={4}>
              <StatCard label={t("accounting.overview.cashInHand")} value={pos.cash_in_hand} icon={<Banknote className="w-4 h-4" />} colored />
              <StatCard label={t("accounting.overview.bankBalance")} value={pos.bank_balance} icon={<Landmark className="w-4 h-4" />} colored />
              <StatCard label={t("accounting.overview.mobileBalance")} value={pos.mobile_balance} icon={<Smartphone className="w-4 h-4" />} colored />
              <StatCard
                label={t("accounting.overview.availableMoney")}
                value={pos.available_money}
                colored
                emphasis
                hint={
                  toPaisa(pos.unassigned_balance) !== 0
                    ? t("accounting.overview.unassignedNote", { amount: formatTaka(pos.unassigned_balance) })
                    : undefined
                }
              />
              <StatCard label={t("accounting.overview.inventoryValue")} value={pos.inventory_value} />
              <StatCard label={t("accounting.overview.receivables")} value={pos.receivables} />
              <StatCard label={t("accounting.overview.totalAssets")} value={pos.total_assets} />
              <StatCard
                label={t("accounting.overview.totalLiabilities")}
                value={pos.total_liabilities}
                hint={t("accounting.overview.liabilitiesDetail", {
                  bills: formatTaka(pos.unpaid_bills),
                  salaries: formatTaka(pos.unpaid_salaries),
                  investors: formatTaka(pos.investor_payable),
                })}
              />
            </StatGrid>
            <StatGrid cols={2}>
              <StatCard label={t("accounting.overview.netWorth")} value={pos.net_worth} colored emphasis />
              <StatCard
                label={t("accounting.equity.ownerEquity")}
                value={pos.equity.owner_equity}
                colored
                hint={`${t("accounting.equity.ownerEquityHint")} · ${t("accounting.equity.withdrawals")}: ${formatTaka(pos.equity.withdrawals)}`}
              />
            </StatGrid>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-gray-900">{t("accounting.overview.performanceTitle")}</h2>
            <StatGrid cols={5}>
              <StatCard label={t("accounting.overview.totalSales")} value={perf.net_sales} />
              <StatCard label={t("accounting.overview.cogs")} value={perf.cogs} />
              <StatCard
                label={t("accounting.overview.grossProfit")}
                value={perf.gross_profit}
                colored
                hint={t("accounting.overview.margin", { value: formatPercent(perf.gross_margin_pct) })}
              />
              <StatCard label={t("accounting.overview.operatingExpenses")} value={perf.operating_expenses} />
              <StatCard
                label={t("accounting.overview.netProfit")}
                value={perf.net_profit}
                colored
                emphasis
                hint={t("accounting.overview.margin", { value: formatPercent(perf.net_margin_pct) })}
              />
              <StatCard label={t("accounting.overview.salaryPaid")} value={perf.salary_paid} />
              <StatCard label={t("accounting.overview.billsPaid")} value={perf.bills_paid} />
              <StatCard label={t("accounting.overview.withdrawals")} value={perf.withdrawals} />
              <StatCard label={t("accounting.overview.investment")} value={perf.investment} />
              <StatCard label={t("accounting.overview.reinvestment")} value={perf.reinvestment} />
            </StatGrid>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCard
              title={t("accounting.overview.chartIncomeExpense")}
              rows={rows}
              xKey="label"
              series={[
                { key: "income", label: t("accounting.overview.seriesIncome"), color: SERIES[0] },
                { key: "expenses", label: t("accounting.overview.seriesExpenses"), color: SERIES[1] },
              ]}
            >
              <GroupedBars
                rows={rows}
                xKey="label"
                series={[
                  { key: "income", label: t("accounting.overview.seriesIncome"), color: SERIES[0] },
                  { key: "expenses", label: t("accounting.overview.seriesExpenses"), color: SERIES[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title={t("accounting.overview.chartProfitTrend")}
              rows={rows}
              xKey="label"
              series={[{ key: "net_profit", label: t("accounting.overview.seriesNetProfit"), color: SERIES[0] }]}
            >
              <Lines rows={rows} xKey="label" series={[{ key: "net_profit", label: t("accounting.overview.seriesNetProfit"), color: SERIES[0] }]} />
            </ChartCard>
            <ChartCard
              title={t("accounting.overview.chartCashFlow")}
              rows={rows}
              xKey="label"
              series={[
                { key: "cash_in", label: t("accounting.overview.seriesCashIn"), color: SERIES[0] },
                { key: "cash_out", label: t("accounting.overview.seriesCashOut"), color: SERIES[1] },
              ]}
            >
              <GroupedBars
                rows={rows}
                xKey="label"
                series={[
                  { key: "cash_in", label: t("accounting.overview.seriesCashIn"), color: SERIES[0] },
                  { key: "cash_out", label: t("accounting.overview.seriesCashOut"), color: SERIES[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title={t("accounting.overview.chartSalesProfit")}
              rows={rows}
              xKey="label"
              series={[
                { key: "net_sales", label: t("accounting.overview.seriesNetSales"), color: SERIES[0] },
                { key: "gross_profit", label: t("accounting.overview.seriesGrossProfit"), color: SERIES[2] },
              ]}
            >
              <Lines
                rows={rows}
                xKey="label"
                series={[
                  { key: "net_sales", label: t("accounting.overview.seriesNetSales"), color: SERIES[0] },
                  { key: "gross_profit", label: t("accounting.overview.seriesGrossProfit"), color: SERIES[2] },
                ]}
              />
            </ChartCard>
            <div className="lg:col-span-2">
              <ChartCard
                title={t("accounting.overview.chartExpenseCategories")}
                rows={expenseRows}
                xKey="label"
                series={[{ key: "amount", label: t("accounting.common.amount"), color: SERIES[0] }]}
              >
                <RankedBars rows={expenseRows} labelKey="label" valueKey="amount" name={t("accounting.common.amount")} />
              </ChartCard>
            </div>
          </section>

          <Card title={t("accounting.overview.quickActions")}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { href: "/dashboard/accounting/income-expenses", label: t("accounting.incomeExpenses.addExpense"), icon: Receipt },
                { href: "/dashboard/accounting/cash-bank", label: t("accounting.cashBank.transfer"), icon: ArrowLeftRight },
                { href: "/dashboard/accounting/investments", label: t("accounting.investments.addInvestment"), icon: PiggyBank },
                { href: "/dashboard/accounting/withdrawals", label: t("accounting.withdrawals.addWithdrawal"), icon: Wallet },
              ].map((a) => (
                <Link
                  key={a.href}
                  href={a.href}
                  className="min-h-[48px] rounded-xl border border-gray-200 px-3 py-2.5 text-xs sm:text-sm font-semibold text-gray-800 hover:bg-gray-50 flex items-center gap-2"
                >
                  <a.icon className="w-4 h-4 text-gray-500 shrink-0" />
                  {a.label}
                </Link>
              ))}
            </div>
            <p className="text-xs text-gray-500 mt-3">
              {t("accounting.equity.externalCapital")}: <Money value={pos.equity.external_capital} /> ·{" "}
              {t("accounting.equity.reinvested")}: <Money value={pos.equity.reinvested} /> ·{" "}
              {t("accounting.equity.netProfitAllTime")}: <Money value={pos.equity.net_profit_all_time} colored />
            </p>
          </Card>
        </>
      )}
      {series.error && <ErrorBox error={series.error} onRetry={series.reload} />}
    </PageShell>
  );
}
