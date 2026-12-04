/** Shapes returned by the accounting API (see 17_accounting_module.sql). */

export const LEDGER_TXN_TYPES = [
  "sale",
  "sale_receipt",
  "customer_payment",
  "cogs",
  "sales_return",
  "return_cogs",
  "purchase",
  "income",
  "expense",
  "bill",
  "bill_payment",
  "salary",
  "salary_payment",
  "investment",
  "reinvestment",
  "owner_withdrawal",
  "transfer",
  "deposit",
  "withdrawal",
  "opening_balance",
] as const;

export type LedgerTxnType = (typeof LEDGER_TXN_TYPES)[number];

export const COA_CODES = [
  "1000", "1100", "1200", "2000", "2100", "3000", "3010", "3050", "3100", "3200",
  "4000", "4010", "4020", "4100", "4200", "5000", "6000", "6900",
] as const;

export type CoaCode = (typeof COA_CODES)[number];

export type AccountType = "cash" | "bank" | "mobile";

export interface AccountBalance {
  id: string;
  name: string;
  account_type: AccountType;
  provider: string | null;
  account_number: string | null;
  opening_balance: number;
  opening_date: string;
  is_active: boolean;
  notes: string | null;
  money_in: number;
  money_out: number;
  balance: number;
  methods: string[];
}

export interface BalancesResult {
  accounts: AccountBalance[];
  unassigned_balance: number;
  methods: Array<{ method_key: string; account_id: string | null }>;
  books_start_date: string;
}

export interface ExpenseByCategory {
  category_id: string | null;
  code: string | null;
  name: string | null;
  pl_group: string | null;
  amount: number;
}

export interface ProfitLoss {
  from: string | null;
  to: string | null;
  gross_sales: number;
  operating_income: number;
  total_revenue: number;
  discounts: number;
  returns: number;
  net_revenue: number;
  net_sales: number;
  cogs: number;
  gross_profit: number;
  operating_expenses: number;
  operating_profit: number;
  other_expenses: number;
  other_income: number;
  total_expenses: number;
  net_profit: number;
  gross_margin_pct: number | null;
  net_margin_pct: number | null;
  salary_expense: number;
  bills_expense: number;
  salary_paid: number;
  bills_paid: number;
  investment: number;
  reinvestment: number;
  withdrawals: number;
  order_count: number;
  items_missing_cost: number;
  expenses_by_category: ExpenseByCategory[];
}

export interface Position {
  cash_in_hand: number;
  bank_balance: number;
  mobile_balance: number;
  unassigned_balance: number;
  available_money: number;
  inventory_value: number;
  receivables: number;
  total_assets: number;
  unpaid_bills: number;
  unpaid_salaries: number;
  investor_payable: number;
  supplier_payables: number;
  total_liabilities: number;
  net_worth: number;
  equity: {
    external_capital: number;
    reinvested: number;
    capital_account: number;
    opening_balance_equity: number;
    net_profit_all_time: number;
    retained_earnings: number;
    withdrawals: number;
    personal_expenses: number;
    owner_equity: number;
    unreconciled_difference: number;
  };
  inventory_missing_cost_count: number;
  inventory_unrecorded_adjustments: number;
  account_count: number;
  unmapped_methods: string[];
  books_start_date: string;
}

export interface Overview {
  position: Position;
  performance: ProfitLoss;
}

export interface SeriesPoint {
  bucket: string;
  net_sales: number;
  income: number;
  cogs: number;
  gross_profit: number;
  expenses: number;
  net_profit: number;
  cash_in: number;
  cash_out: number;
  net_cash: number;
}

export interface SeriesResult {
  bucket: "day" | "month";
  series: SeriesPoint[];
}

export interface InventoryProduct {
  id: string;
  name: string;
  category: string | null;
  stock: number;
  price: number;
  unit_cost: number;
  cost_value: number;
  sell_value: number;
  potential_profit: number;
  costing: "fifo" | "fifo_wac" | "wac";
}

export interface InventoryValuation {
  total_products: number;
  total_stock_qty: number;
  cost_value: number;
  selling_value: number;
  potential_gross_profit: number;
  low_stock_value: number;
  low_stock_count: number;
  out_of_stock_count: number;
  missing_cost_count: number;
  low_stock_threshold: number;
  ledger_inventory: number;
  unrecorded_adjustments: number;
  products: InventoryProduct[];
}

export interface CashFlowRow {
  txn_type: LedgerTxnType;
  section: "operating" | "financing" | "internal" | "opening";
  money_in: number;
  money_out: number;
  net: number;
}

export interface CashFlowResult {
  from: string | null;
  to: string | null;
  opening: number;
  closing: number;
  net_change: number;
  by_type: CashFlowRow[];
  by_account: Array<{
    account_id: string | null;
    name: string;
    account_type: AccountType | null;
    opening: number;
    money_in: number;
    money_out: number;
    closing: number;
  }>;
}

export interface LedgerRow {
  entry_id: string;
  entry_ts: string;
  entry_date: string;
  txn_type: LedgerTxnType;
  source_table: string;
  source_id: string;
  memo: string | null;
  coa_code: CoaCode;
  account_id: string | null;
  account_name: string | null;
  debit: number;
  credit: number;
  created_by_email: string | null;
  notes: string | null;
}

export interface LedgerResult {
  total: number;
  total_debit: number;
  total_credit: number;
  rows: LedgerRow[];
}

export interface TrialBalance {
  accounts: Array<{ coa_code: CoaCode; debit: number; credit: number; balance: number }>;
  unbalanced_entries: number;
  entry_count: number;
}

export interface AuditEntry {
  id: number;
  occurred_at: string;
  actor_email: string | null;
  table_name: string;
  record_id: string | null;
  action: "insert" | "update" | "void" | "delete";
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  reason: string | null;
}

export interface Category {
  id: string;
  kind: "income" | "expense";
  code: string;
  name: string;
  pl_group: "operating_income" | "other_income" | "operating_expense" | "other_expense";
  is_system: boolean;
  manual_entry: boolean;
  is_active: boolean;
  sort_order: number;
}

interface Voidable {
  status: string;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface IncomeRecord extends Voidable {
  id: string;
  category_id: string;
  amount: number;
  txn_date: string;
  account_id: string;
  description: string;
  notes: string | null;
  attachment_path: string | null;
}

export interface ExpenseRecord extends Voidable {
  id: string;
  category_id: string | null;
  category: string | null;
  amount: number;
  expense_date: string;
  account_id: string | null;
  description: string;
  notes: string | null;
  attachment_path: string | null;
}

export interface TransferRecord extends Voidable {
  id: string;
  transfer_type: "transfer" | "deposit" | "withdrawal";
  from_account_id: string;
  to_account_id: string;
  amount: number;
  txn_date: string;
  description: string | null;
  reference: string | null;
  notes: string | null;
}

export interface InvestmentRecord extends Voidable {
  id: string;
  category: "initial" | "additional" | "reinvestment" | "capital_injection" | "other";
  amount: number;
  txn_date: string;
  account_id: string | null;
  source_of_funds: string | null;
  description: string | null;
  notes: string | null;
  attachment_path: string | null;
}

export interface WithdrawalRecord extends Voidable {
  id: string;
  amount: number;
  txn_date: string;
  account_id: string;
  purpose: "personal_use" | "personal_expense" | "other";
  description: string | null;
  notes: string | null;
  /** Which owner took the money (NULL on rows saved before 21_owner_withdrawals_by_owner.sql). */
  owner_name?: string | null;
}

export interface EmployeeRecord {
  id: string;
  name: string;
  designation: string | null;
  phone: string | null;
  monthly_salary: number;
  joined_on: string | null;
  is_active: boolean;
  notes: string | null;
}

export interface SalaryRecord extends Voidable {
  id: string;
  employee_id: string;
  salary_month: string;
  amount: number;
  paid_date: string | null;
  account_id: string | null;
  payment_reference: string | null;
  notes: string | null;
}

export interface BillRecord extends Voidable {
  id: string;
  category_id: string;
  title: string;
  amount: number;
  bill_date: string;
  due_date: string;
  paid_date: string | null;
  account_id: string | null;
  payment_reference: string | null;
  attachment_path: string | null;
  notes: string | null;
  recurring_id: string | null;
}

export interface RecurringBillRecord {
  id: string;
  title: string;
  category_id: string;
  amount: number;
  due_day: number;
  start_month: string;
  end_month: string | null;
  is_active: boolean;
  notes: string | null;
}
