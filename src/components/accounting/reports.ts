import type { TranslationKey } from "@/lib/i18n";
import { sumMoney } from "@/lib/accounting/money";
import type { ReportSection } from "@/lib/accounting/export";
import type {
  AccountBalance,
  BillRecord,
  CashFlowResult,
  Category,
  EmployeeRecord,
  InventoryValuation,
  InvestmentRecord,
  LedgerRow,
  Position,
  ProfitLoss,
  SalaryRecord,
  WithdrawalRecord,
} from "@/lib/accounting/types";
import {
  accountTypeLabel,
  categoryLabel,
  coaLabel,
  investmentCategoryLabel,
  txnLabel,
  withdrawalPurposeLabel,
} from "./labels";

type T = (key: TranslationKey, vars?: Record<string, string | number>) => string;

const itemValueCols = (t: T) => [
  { key: "item", label: t("accounting.reports.item") },
  { key: "value", label: t("accounting.reports.value"), type: "money" as const },
];

export interface PlLine {
  key: string;
  label: string;
  value: number;
  kind: "line" | "subtotal" | "total";
}

/** Profit & Loss in the prescribed order. */
export function profitLossLines(t: T, pl: ProfitLoss): PlLine[] {
  return [
    { key: "sales", label: t("accounting.profitLoss.salesRevenue"), value: pl.gross_sales, kind: "line" },
    { key: "service", label: t("accounting.profitLoss.serviceIncome"), value: pl.operating_income, kind: "line" },
    { key: "revenue", label: t("accounting.profitLoss.totalRevenue"), value: pl.total_revenue, kind: "subtotal" },
    { key: "discounts", label: t("accounting.profitLoss.lessDiscounts"), value: -pl.discounts, kind: "line" },
    { key: "returns", label: t("accounting.profitLoss.lessReturns"), value: -pl.returns, kind: "line" },
    { key: "net_revenue", label: t("accounting.profitLoss.netRevenue"), value: pl.net_revenue, kind: "subtotal" },
    { key: "cogs", label: t("accounting.profitLoss.lessCogs"), value: -pl.cogs, kind: "line" },
    { key: "gross_profit", label: t("accounting.profitLoss.grossProfit"), value: pl.gross_profit, kind: "subtotal" },
    { key: "opex", label: t("accounting.profitLoss.lessOpex"), value: -pl.operating_expenses, kind: "line" },
    { key: "operating_profit", label: t("accounting.profitLoss.operatingProfit"), value: pl.operating_profit, kind: "subtotal" },
    { key: "other_exp", label: t("accounting.profitLoss.lessOther"), value: -pl.other_expenses, kind: "line" },
    { key: "other_inc", label: t("accounting.profitLoss.plusOtherIncome"), value: pl.other_income, kind: "line" },
    { key: "net_profit", label: t("accounting.profitLoss.netProfit"), value: pl.net_profit, kind: "total" },
  ];
}

export function profitLossSections(t: T, pl: ProfitLoss): ReportSection[] {
  const lines = profitLossLines(t, pl);
  return [
    {
      title: t("accounting.reports.profitLoss"),
      columns: itemValueCols(t),
      rows: [
        ...lines.map((l) => ({ item: l.label, value: l.value })),
        { item: t("accounting.profitLoss.grossMargin"), value: pl.gross_margin_pct === null ? "—" : `${pl.gross_margin_pct}%` },
        { item: t("accounting.profitLoss.netMargin"), value: pl.net_margin_pct === null ? "—" : `${pl.net_margin_pct}%` },
      ],
    },
    expenseCategorySection(t, pl),
  ];
}

export function expenseCategorySection(t: T, pl: ProfitLoss): ReportSection {
  return {
    title: t("accounting.profitLoss.expenseBreakdown"),
    columns: [
      { key: "category", label: t("accounting.common.category") },
      { key: "amount", label: t("accounting.common.amount"), type: "money" },
    ],
    rows: pl.expenses_by_category.map((c) => ({
      category: c.code ? categoryLabel(t, { code: c.code, name: c.name ?? c.code, is_system: true }) : t("accounting.categories.uncategorized"),
      amount: c.amount,
    })),
    footer: { category: t("accounting.common.total"), amount: pl.total_expenses },
  };
}

export function positionSection(t: T, p: Position): ReportSection {
  return {
    title: t("accounting.overview.positionTitle"),
    columns: itemValueCols(t),
    rows: [
      { item: t("accounting.overview.cashInHand"), value: p.cash_in_hand },
      { item: t("accounting.overview.bankBalance"), value: p.bank_balance },
      { item: t("accounting.overview.mobileBalance"), value: p.mobile_balance },
      { item: t("accounting.common.unassigned"), value: p.unassigned_balance },
      { item: t("accounting.overview.availableMoney"), value: p.available_money },
      { item: t("accounting.overview.inventoryValue"), value: p.inventory_value },
      { item: t("accounting.overview.receivables"), value: p.receivables },
      { item: t("accounting.overview.totalAssets"), value: p.total_assets },
      { item: t("accounting.overview.totalLiabilities"), value: p.total_liabilities },
      { item: t("accounting.overview.netWorth"), value: p.net_worth },
      { item: t("accounting.equity.ownerEquity"), value: p.equity.owner_equity },
    ],
  };
}

export function cashFlowSections(t: T, cf: CashFlowResult): ReportSection[] {
  const sectionName: Record<string, string> = {
    operating: t("accounting.reports.sectionOperating"),
    financing: t("accounting.reports.sectionFinancing"),
    internal: t("accounting.reports.sectionInternal"),
    opening: t("accounting.reports.sectionOpening"),
  };
  const order = ["operating", "financing", "internal", "opening"];
  const rows = [...cf.by_type]
    .sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section))
    .map((r) => ({
      section: sectionName[r.section],
      type: txnLabel(t, r.txn_type),
      money_in: r.money_in,
      money_out: r.money_out,
      net: r.net,
    }));
  return [
    {
      title: t("accounting.reports.cashFlowSummary"),
      columns: itemValueCols(t),
      rows: [
        { item: t("accounting.common.opening"), value: cf.opening },
        { item: t("accounting.common.net"), value: cf.net_change },
        { item: t("accounting.common.closing"), value: cf.closing },
      ],
    },
    {
      title: t("accounting.reports.cashFlow"),
      columns: [
        { key: "section", label: t("accounting.common.category") },
        { key: "type", label: t("accounting.common.type") },
        { key: "money_in", label: t("accounting.common.moneyIn"), type: "money" },
        { key: "money_out", label: t("accounting.common.moneyOut"), type: "money" },
        { key: "net", label: t("accounting.common.net"), type: "money" },
      ],
      rows,
      footer: {
        section: t("accounting.common.total"),
        money_in: sumMoney(cf.by_type.map((r) => r.money_in)),
        money_out: sumMoney(cf.by_type.map((r) => r.money_out)),
        net: cf.net_change,
      },
    },
    {
      title: t("accounting.reports.byAccount"),
      columns: [
        { key: "name", label: t("accounting.common.account") },
        { key: "type", label: t("accounting.common.type") },
        { key: "opening", label: t("accounting.common.opening"), type: "money" },
        { key: "money_in", label: t("accounting.common.moneyIn"), type: "money" },
        { key: "money_out", label: t("accounting.common.moneyOut"), type: "money" },
        { key: "closing", label: t("accounting.common.closing"), type: "money" },
      ],
      rows: cf.by_account.map((a) => ({
        name: a.name || t("accounting.common.unassigned"),
        type: a.account_type ? accountTypeLabel(t, a.account_type) : "—",
        opening: a.opening,
        money_in: a.money_in,
        money_out: a.money_out,
        closing: a.closing,
      })),
      footer: {
        name: t("accounting.common.total"),
        opening: cf.opening,
        money_in: sumMoney(cf.by_account.map((a) => a.money_in)),
        money_out: sumMoney(cf.by_account.map((a) => a.money_out)),
        closing: cf.closing,
      },
    },
  ];
}

export function ledgerSection(t: T, rows: LedgerRow[], title: string): ReportSection {
  return {
    title,
    columns: [
      { key: "date", label: t("accounting.common.date"), type: "date" },
      { key: "id", label: t("accounting.transactions.txnId") },
      { key: "type", label: t("accounting.common.type") },
      { key: "memo", label: t("accounting.common.description") },
      { key: "ledger", label: t("accounting.transactions.ledgerAccount") },
      { key: "account", label: t("accounting.transactions.moneyAccount") },
      { key: "debit", label: t("accounting.transactions.debit"), type: "money" },
      { key: "credit", label: t("accounting.transactions.credit"), type: "money" },
    ],
    rows: rows.map((r) => ({
      date: r.entry_date,
      id: r.entry_id,
      type: txnLabel(t, r.txn_type),
      memo: r.memo ?? "",
      ledger: coaLabel(t, r.coa_code),
      account: r.coa_code === "1000" ? r.account_name ?? t("accounting.common.unassigned") : "",
      debit: r.debit || null,
      credit: r.credit || null,
    })),
    footer: {
      date: t("accounting.common.total"),
      debit: sumMoney(rows.map((r) => r.debit)),
      credit: sumMoney(rows.map((r) => r.credit)),
    },
  };
}

export function inventorySections(t: T, inv: InventoryValuation): ReportSection[] {
  return [
    {
      title: t("accounting.reports.summary"),
      columns: itemValueCols(t),
      rows: [
        { item: t("accounting.inventory.totalProducts"), value: inv.total_products },
        { item: t("accounting.inventory.totalStock"), value: inv.total_stock_qty },
        { item: t("accounting.inventory.costValue"), value: inv.cost_value },
        { item: t("accounting.inventory.sellingValue"), value: inv.selling_value },
        { item: t("accounting.inventory.potentialProfit"), value: inv.potential_gross_profit },
        { item: t("accounting.inventory.lowStockValue"), value: inv.low_stock_value },
        { item: t("accounting.inventory.reconLedger"), value: inv.ledger_inventory },
        { item: t("accounting.inventory.reconDiff"), value: inv.unrecorded_adjustments },
      ],
    },
    {
      title: t("accounting.reports.inventory"),
      columns: [
        { key: "name", label: t("accounting.inventory.product") },
        { key: "category", label: t("accounting.common.category") },
        { key: "stock", label: t("accounting.inventory.stock"), type: "number" },
        { key: "unit_cost", label: t("accounting.inventory.unitCost"), type: "money" },
        { key: "cost_value", label: t("accounting.inventory.costValue"), type: "money" },
        { key: "price", label: t("accounting.inventory.price"), type: "money" },
        { key: "sell_value", label: t("accounting.inventory.sellingValue"), type: "money" },
        { key: "profit", label: t("accounting.inventory.potentialProfit"), type: "money" },
      ],
      rows: inv.products.map((p) => ({
        name: p.name,
        category: p.category ?? "",
        stock: p.stock,
        unit_cost: p.unit_cost,
        cost_value: p.cost_value,
        price: p.price,
        sell_value: p.sell_value,
        profit: p.potential_profit,
      })),
      footer: {
        name: t("accounting.common.total"),
        stock: inv.total_stock_qty,
        cost_value: inv.cost_value,
        sell_value: inv.selling_value,
        profit: inv.potential_gross_profit,
      },
    },
  ];
}

const accountName = (accounts: AccountBalance[], id: string | null) =>
  (id && accounts.find((a) => a.id === id)?.name) || "—";

export function investmentSection(t: T, list: InvestmentRecord[], accounts: AccountBalance[]): ReportSection {
  const active = list.filter((i) => i.status !== "void");
  return {
    title: t("accounting.reports.investment"),
    columns: [
      { key: "date", label: t("accounting.common.date"), type: "date" },
      { key: "category", label: t("accounting.common.category") },
      { key: "description", label: t("accounting.common.description") },
      { key: "source", label: t("accounting.investments.sourceOfFunds") },
      { key: "account", label: t("accounting.common.account") },
      { key: "amount", label: t("accounting.common.amount"), type: "money" },
    ],
    rows: active.map((i) => ({
      date: i.txn_date,
      category: investmentCategoryLabel(t, i.category),
      description: i.description ?? "",
      source: i.source_of_funds ?? "",
      account: accountName(accounts, i.account_id),
      amount: i.amount,
    })),
    footer: { date: t("accounting.common.total"), amount: sumMoney(active.map((i) => i.amount)) },
  };
}

export function withdrawalSection(t: T, list: WithdrawalRecord[], accounts: AccountBalance[]): ReportSection {
  const active = list.filter((w) => w.status !== "void");
  return {
    title: t("accounting.reports.withdrawal"),
    columns: [
      { key: "date", label: t("accounting.common.date"), type: "date" },
      { key: "purpose", label: t("accounting.withdrawals.purpose") },
      { key: "description", label: t("accounting.common.description") },
      { key: "account", label: t("accounting.common.account") },
      { key: "amount", label: t("accounting.common.amount"), type: "money" },
    ],
    rows: active.map((w) => ({
      date: w.txn_date,
      purpose: withdrawalPurposeLabel(t, w.purpose),
      description: w.description ?? "",
      account: accountName(accounts, w.account_id),
      amount: w.amount,
    })),
    footer: { date: t("accounting.common.total"), amount: sumMoney(active.map((w) => w.amount)) },
  };
}

export function salaryBillSections(
  t: T,
  salaries: SalaryRecord[],
  bills: BillRecord[],
  employees: EmployeeRecord[],
  categories: Category[],
  accounts: AccountBalance[]
): ReportSection[] {
  const status = (s: string) =>
    s === "paid" ? t("accounting.common.paid") : s === "void" ? t("accounting.common.voided") : t("accounting.common.unpaid");
  const sal = salaries.filter((s) => s.status !== "void");
  const bil = bills.filter((b) => b.status !== "void");
  return [
    {
      title: t("accounting.salaryBills.salariesTab"),
      columns: [
        { key: "month", label: t("accounting.salaryBills.salaryMonth") },
        { key: "employee", label: t("accounting.salaryBills.employee") },
        { key: "status", label: t("accounting.common.status") },
        { key: "paid_date", label: t("accounting.salaryBills.paidDate"), type: "date" },
        { key: "account", label: t("accounting.common.account") },
        { key: "amount", label: t("accounting.common.amount"), type: "money" },
      ],
      rows: sal.map((s) => ({
        month: s.salary_month.slice(0, 7),
        employee: employees.find((e) => e.id === s.employee_id)?.name ?? "—",
        status: status(s.status),
        paid_date: s.paid_date ?? "",
        account: accountName(accounts, s.account_id),
        amount: s.amount,
      })),
      footer: { month: t("accounting.common.total"), amount: sumMoney(sal.map((s) => s.amount)) },
    },
    {
      title: t("accounting.salaryBills.billsTab"),
      columns: [
        { key: "due", label: t("accounting.salaryBills.dueDate"), type: "date" },
        { key: "title", label: t("accounting.salaryBills.billType") },
        { key: "category", label: t("accounting.common.category") },
        { key: "status", label: t("accounting.common.status") },
        { key: "paid_date", label: t("accounting.salaryBills.paidDate"), type: "date" },
        { key: "account", label: t("accounting.common.account") },
        { key: "amount", label: t("accounting.common.amount"), type: "money" },
      ],
      rows: bil.map((b) => ({
        due: b.due_date,
        title: b.title,
        category: categoryLabel(t, categories.find((c) => c.id === b.category_id) ?? null),
        status: status(b.status),
        paid_date: b.paid_date ?? "",
        account: accountName(accounts, b.account_id),
        amount: b.amount,
      })),
      footer: { due: t("accounting.common.total"), amount: sumMoney(bil.map((b) => b.amount)) },
    },
  ];
}
