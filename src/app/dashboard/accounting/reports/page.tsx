"use client";

import React, { useMemo, useState } from "react";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { dhakaToday, monthEnd, type DateRange } from "@/lib/accounting/periods";
import type { ReportDocument, ReportSection } from "@/lib/accounting/export";
import type {
  BalancesResult,
  BillRecord,
  CashFlowResult,
  Category,
  EmployeeRecord,
  InventoryValuation,
  InvestmentRecord,
  LedgerResult,
  Position,
  ProfitLoss,
  SalaryRecord,
  WithdrawalRecord,
} from "@/lib/accounting/types";
import { useAccData, AccountingError } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { ExportBar, ReportView } from "@/components/accounting/ReportView";
import {
  cashFlowSections,
  expenseCategorySection,
  inventorySections,
  investmentSection,
  ledgerSection,
  positionSection,
  profitLossSections,
  salaryBillSections,
  withdrawalSection,
} from "@/components/accounting/reports";
import { Card, ErrorBox, Field, formatDate, formatDateTime, inputClass, Notice, PageShell, SkeletonRows } from "@/components/accounting/ui";

const REPORTS = [
  "daily",
  "monthly",
  "annual",
  "incomeExpense",
  "profitLoss",
  "cashFlow",
  "investment",
  "withdrawal",
  "inventory",
  "accountTxns",
  "salaryBills",
] as const;
type ReportKind = (typeof REPORTS)[number];

const LEDGER_LIMIT = 1000;
const MIN = (a: string, b: string) => (a < b ? a : b);

export default function ReportsPage() {
  const { t } = useTranslation("en");
  const today = dhakaToday();
  const [kind, setKind] = useState<ReportKind>("monthly");
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(today.slice(0, 4));
  const [accountId, setAccountId] = useState("");
  const { period, setPeriod, range: pickedRange } = usePeriod("month");

  const range: DateRange = useMemo(() => {
    if (kind === "daily") return { from: day, to: day };
    if (kind === "monthly") return { from: `${month}-01`, to: MIN(monthEnd(`${month}-01`), today) };
    if (kind === "annual") return { from: `${year}-01-01`, to: MIN(`${year}-12-31`, today) };
    if (kind === "inventory") return { from: null, to: null };
    return pickedRange;
  }, [kind, day, month, year, pickedRange, today]);

  const needs = {
    pl: ["daily", "monthly", "annual", "incomeExpense", "profitLoss"].includes(kind),
    cf: ["daily", "monthly", "annual", "cashFlow", "accountTxns"].includes(kind),
    ledger: ["daily", "incomeExpense", "accountTxns"].includes(kind),
    position: ["daily", "monthly", "annual"].includes(kind) && range.to === today,
    balances: ["investment", "withdrawal", "accountTxns", "salaryBills"].includes(kind),
  };
  const rangeParams = { from: range.from, to: range.to };

  const pl = useAccData<ProfitLoss>(needs.pl ? "profit-loss" : null, rangeParams);
  const cf = useAccData<CashFlowResult>(needs.cf ? "cash-flow" : null, rangeParams);
  const position = useAccData<Position>(needs.position ? "position" : null);
  const balances = useAccData<BalancesResult>(needs.balances ? "balances" : null);
  const ledger = useAccData<LedgerResult>(
    needs.ledger && (kind !== "accountTxns" || accountId) ? "ledger" : null,
    {
      ...rangeParams,
      cashOnly: kind !== "incomeExpense",
      types: kind === "incomeExpense" ? "income,expense,bill,salary" : "",
      account: kind === "accountTxns" ? accountId : "",
      sort: "date_asc",
      limit: LEDGER_LIMIT,
    }
  );
  const inventory = useAccData<InventoryValuation>(kind === "inventory" ? "inventory" : null, { threshold: 5 });
  const investments = useAccData<InvestmentRecord[]>(kind === "investment" ? "investments" : null, rangeParams);
  const withdrawals = useAccData<WithdrawalRecord[]>(kind === "withdrawal" ? "withdrawals" : null, rangeParams);
  const salaries = useAccData<SalaryRecord[]>(kind === "salaryBills" ? "salaries" : null, rangeParams);
  const bills = useAccData<BillRecord[]>(kind === "salaryBills" ? "bills" : null, rangeParams);
  const employees = useAccData<EmployeeRecord[]>(kind === "salaryBills" ? "employees" : null);
  const categories = useAccData<Category[]>(kind === "salaryBills" ? "categories" : null);

  const sources = [pl, cf, position, balances, ledger, inventory, investments, withdrawals, salaries, bills, employees, categories];
  const error = sources.find((s) => s.error)?.error as AccountingError | undefined;

  const subtitle =
    kind === "inventory"
      ? t("accounting.overview.positionHint")
      : range.from
        ? t("accounting.reports.periodLabel", { from: formatDate(range.from), to: formatDate(range.to) })
        : t("accounting.reports.allTime");

  const doc: ReportDocument | null = useMemo(() => {
    const sections: ReportSection[] = [];
    const ledgerTruncated = ledger.data && ledger.data.total > ledger.data.rows.length;
    switch (kind) {
      case "daily":
      case "monthly":
      case "annual":
        if (!pl.data || !cf.data || (needs.ledger && !ledger.data) || (needs.position && !position.data)) return null;
        sections.push(...profitLossSections(t, pl.data));
        sections.push(...cashFlowSections(t, cf.data));
        if (position.data) sections.push(positionSection(t, position.data));
        if (ledger.data) sections.push(ledgerSection(t, ledger.data.rows, t("accounting.reports.lines")));
        break;
      case "incomeExpense":
        if (!pl.data || !ledger.data) return null;
        sections.push(profitLossSections(t, pl.data)[0]);
        sections.push(expenseCategorySection(t, pl.data));
        sections.push(
          ledgerSection(
            t,
            ledger.data.rows.filter((r) => ["4100", "4200", "6000", "6900"].includes(r.coa_code)),
            t("accounting.reports.lines")
          )
        );
        break;
      case "profitLoss":
        if (!pl.data) return null;
        sections.push(...profitLossSections(t, pl.data));
        break;
      case "cashFlow":
        if (!cf.data) return null;
        sections.push(...cashFlowSections(t, cf.data));
        break;
      case "investment":
        if (!investments.data || !balances.data) return null;
        sections.push(investmentSection(t, investments.data, balances.data.accounts));
        break;
      case "withdrawal":
        if (!withdrawals.data || !balances.data) return null;
        sections.push(withdrawalSection(t, withdrawals.data, balances.data.accounts));
        break;
      case "inventory":
        if (!inventory.data) return null;
        sections.push(...inventorySections(t, inventory.data));
        break;
      case "accountTxns": {
        if (!accountId || !ledger.data || !cf.data) return null;
        const acc = cf.data.by_account.find((a) => (accountId === "unassigned" ? a.account_id === null : a.account_id === accountId));
        sections.push({
          title: t("accounting.reports.cashFlowSummary"),
          columns: [
            { key: "item", label: t("accounting.reports.item") },
            { key: "value", label: t("accounting.reports.value"), type: "money" },
          ],
          rows: [
            { item: t("accounting.common.opening"), value: acc?.opening ?? 0 },
            { item: t("accounting.common.moneyIn"), value: acc?.money_in ?? 0 },
            { item: t("accounting.common.moneyOut"), value: acc?.money_out ?? 0 },
            { item: t("accounting.common.closing"), value: acc?.closing ?? 0 },
          ],
        });
        sections.push(ledgerSection(t, ledger.data.rows, t("accounting.reports.lines")));
        break;
      }
      case "salaryBills":
        if (!salaries.data || !bills.data || !employees.data || !categories.data || !balances.data) return null;
        sections.push(...salaryBillSections(t, salaries.data, bills.data, employees.data, categories.data, balances.data.accounts));
        break;
    }
    const accountName =
      kind === "accountTxns"
        ? accountId === "unassigned"
          ? t("accounting.common.unassigned")
          : balances.data?.accounts.find((a) => a.id === accountId)?.name
        : null;
    return {
      title: `${t(`accounting.reports.${kind}` as TranslationKey)}${accountName ? ` — ${accountName}` : ""}`,
      subtitle: `${subtitle}${ledgerTruncated ? ` · ${t("accounting.reports.truncated", { count: LEDGER_LIMIT })}` : ""}`,
      generatedAt: t("accounting.reports.generatedAt", { date: formatDateTime(new Date().toISOString()) }),
      sections,
    };
  }, [kind, pl.data, cf.data, ledger.data, position.data, inventory.data, investments.data, withdrawals.data, salaries.data, bills.data, employees.data, categories.data, balances.data, accountId, needs.ledger, needs.position, subtitle, t]);

  const years = Array.from({ length: 6 }, (_, i) => String(Number(today.slice(0, 4)) - i));

  return (
    <PageShell title={t("accounting.reports.title")} subtitle={t("accounting.reports.subtitle")} actions={<ExportBar doc={doc} />}>
      <Card title={t("accounting.reports.chooseReport")} className="print:hidden">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {REPORTS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setKind(r)}
              className={`min-h-[48px] text-left px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                kind === r ? "bg-gray-900 border-gray-900 text-white" : "border-gray-200 text-gray-800 hover:bg-gray-50"
              }`}
            >
              {t(`accounting.reports.${r}` as TranslationKey)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3 mt-4">
          {kind === "daily" && (
            <Field label={t("accounting.reports.day")}>
              <input type="date" className={`${inputClass} w-auto`} value={day} max={today} onChange={(e) => setDay(e.target.value)} />
            </Field>
          )}
          {kind === "monthly" && (
            <Field label={t("accounting.common.month")}>
              <input type="month" className={`${inputClass} w-auto`} value={month} max={today.slice(0, 7)} onChange={(e) => setMonth(e.target.value)} />
            </Field>
          )}
          {kind === "annual" && (
            <Field label={t("accounting.reports.year")}>
              <select className={`${inputClass} w-auto`} value={year} onChange={(e) => setYear(e.target.value)}>
                {years.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </Field>
          )}
          {!["daily", "monthly", "annual", "inventory"].includes(kind) && <PeriodPicker value={period} onChange={setPeriod} />}
          {kind === "accountTxns" && (
            <Field label={t("accounting.common.account")}>
              <select className={`${inputClass} w-auto min-w-[220px]`} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">{t("accounting.common.selectAccount")}</option>
                {(balances.data?.accounts ?? []).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
                <option value="unassigned">{t("accounting.common.unassigned")}</option>
              </select>
            </Field>
          )}
        </div>
      </Card>

      {error && <ErrorBox error={error} />}
      {kind === "accountTxns" && !accountId ? (
        <Notice tone="gray">{t("accounting.common.selectAccount")}</Notice>
      ) : doc ? (
        <ReportView doc={doc} />
      ) : (
        !error && <SkeletonRows rows={8} />
      )}
    </PageShell>
  );
}
