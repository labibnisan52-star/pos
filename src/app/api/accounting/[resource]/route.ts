import { NextRequest, NextResponse } from "next/server";
import { apiError, dbError, requireOwner } from "@/lib/accounting/server";
import { buildRpcArgs } from "@/lib/accounting/actions";
import { isIsoDate } from "@/lib/accounting/periods";
import { LEDGER_TXN_TYPES } from "@/lib/accounting/types";

type ReadArgs = Record<string, string | number | boolean | string[] | null>;

function dateParam(q: URLSearchParams, key: string): string | null {
  const v = q.get(key);
  return v && isIsoDate(v) ? v : null;
}

function intParam(q: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const n = Number(q.get(key));
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

const LEDGER_SORTS = new Set(["date_desc", "date_asc", "amount_desc", "amount_asc"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUDIT_TABLES = new Set([
  "fin_accounts", "fin_payment_method_map", "fin_categories", "fin_settings", "fin_transfers",
  "fin_incomes", "fin_investments", "fin_owner_withdrawals", "fin_employees", "fin_salaries",
  "fin_recurring_bills", "fin_bills", "expenses", "orders", "order_items", "payments",
  "sales_returns", "purchase_orders",
]);

/** Computed reports: each maps to one owner-checked Postgres function. */
const RPC_READS: Record<string, { rpc: string; args: (q: URLSearchParams) => ReadArgs }> = {
  overview: { rpc: "fin_get_overview", args: (q) => ({ _from: dateParam(q, "from"), _to: dateParam(q, "to") }) },
  "profit-loss": { rpc: "fin_get_profit_loss", args: (q) => ({ _from: dateParam(q, "from"), _to: dateParam(q, "to") }) },
  series: {
    rpc: "fin_get_series",
    args: (q) => ({
      _from: dateParam(q, "from"),
      _to: dateParam(q, "to"),
      _bucket: q.get("bucket") === "day" ? "day" : "month",
    }),
  },
  balances: { rpc: "fin_get_balances", args: () => ({}) },
  position: { rpc: "fin_get_position", args: () => ({}) },
  inventory: {
    rpc: "fin_get_inventory",
    args: (q) => ({ _low_stock_threshold: intParam(q, "threshold", 5, 0, 100000) }),
  },
  "cash-flow": { rpc: "fin_get_cash_flow", args: (q) => ({ _from: dateParam(q, "from"), _to: dateParam(q, "to") }) },
  "trial-balance": { rpc: "fin_get_trial_balance", args: (q) => ({ _to: dateParam(q, "to") }) },
  ledger: {
    rpc: "fin_get_ledger",
    args: (q) => {
      const types = (q.get("types") || "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => (LEDGER_TXN_TYPES as readonly string[]).includes(s));
      const account = q.get("account") || "";
      const sort = q.get("sort") || "date_desc";
      return {
        _from: dateParam(q, "from"),
        _to: dateParam(q, "to"),
        _types: types.length ? types : null,
        _account: account === "unassigned" || UUID_RE.test(account) ? account : null,
        _search: (q.get("search") || "").slice(0, 100) || null,
        _cash_only: q.get("cashOnly") === "1",
        _sort: LEDGER_SORTS.has(sort) ? sort : "date_desc",
        _limit: intParam(q, "limit", 50, 1, 1000),
        _offset: intParam(q, "offset", 0, 0, 10_000_000),
      };
    },
  },
  audit: {
    rpc: "fin_get_audit_log",
    args: (q) => {
      const table = q.get("table") || "";
      const record = q.get("record") || "";
      return {
        _table: AUDIT_TABLES.has(table) ? table : null,
        _record_id: /^[0-9a-zA-Z-]{1,64}$/.test(record) ? record : null,
        _limit: intParam(q, "limit", 100, 1, 500),
      };
    },
  },
};

/** Plain record lists, read under owner-only RLS. */
const LISTS: Record<string, { table: string; dateColumn?: string; order: string; ascending?: boolean; voidable?: boolean }> = {
  categories: { table: "fin_categories", order: "sort_order", ascending: true },
  incomes: { table: "fin_incomes", dateColumn: "txn_date", order: "txn_date", voidable: true },
  expenses: { table: "expenses", dateColumn: "expense_date", order: "expense_date", voidable: true },
  transfers: { table: "fin_transfers", dateColumn: "txn_date", order: "txn_date", voidable: true },
  investments: { table: "fin_investments", dateColumn: "txn_date", order: "txn_date", voidable: true },
  withdrawals: { table: "fin_owner_withdrawals", dateColumn: "txn_date", order: "txn_date", voidable: true },
  employees: { table: "fin_employees", order: "name", ascending: true },
  salaries: { table: "fin_salaries", dateColumn: "salary_month", order: "salary_month", voidable: true },
  bills: { table: "fin_bills", dateColumn: "due_date", order: "due_date", voidable: true },
  "recurring-bills": { table: "fin_recurring_bills", order: "title", ascending: true },
  settings: { table: "fin_settings", order: "id", ascending: true },
};

export async function GET(request: NextRequest, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;
  const q = request.nextUrl.searchParams;

  const read = RPC_READS[resource];
  if (read) {
    const { data, error } = await guard.supabase.rpc(read.rpc, read.args(q));
    if (error) return dbError(error);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
  }

  const list = LISTS[resource];
  if (list) {
    let query = guard.supabase.from(list.table).select("*");
    const from = dateParam(q, "from");
    const to = dateParam(q, "to");
    if (list.dateColumn && from) query = query.gte(list.dateColumn, from);
    if (list.dateColumn && to) query = query.lte(list.dateColumn, to);
    if (list.voidable && q.get("includeVoid") !== "1") query = query.neq("status", "void");
    query = query.order(list.order, { ascending: list.ascending ?? false });
    if (list.dateColumn) query = query.order("created_at", { ascending: false });
    const { data, error } = await query.limit(intParam(q, "limit", 1000, 1, 5000));
    if (error) return dbError(error);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
  }

  return apiError(404, "FIN_UNKNOWN_RESOURCE");
}

export async function POST(request: NextRequest, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  const guard = await requireOwner();
  if (!guard.ok) return guard.response;

  const body = await request.json().catch(() => null);
  const built = buildRpcArgs(resource, body);
  if (!built.ok) {
    return apiError(built.code === "FIN_UNKNOWN_ACTION" ? 404 : 400, built.code, undefined, built.field);
  }

  const { data, error } = await guard.supabase.rpc(built.rpc, built.args);
  if (error) return dbError(error);
  return NextResponse.json({ data: data ?? null });
}
