/**
 * Server-side whitelist of accounting write actions.
 *
 * Each action maps to exactly one SECURITY DEFINER Postgres function and
 * declares every accepted field. Unknown actions/fields are rejected, values
 * are validated and normalised here, and the database re-validates everything
 * (amounts, dates, ownership, balances) inside a single transaction.
 */
import { parseAmount } from "./money.ts";
import { isIsoDate } from "./periods.ts";

type FieldSpec =
  | { kind: "uuid"; required?: boolean }
  | { kind: "amount"; required?: boolean; allowZero?: boolean }
  | { kind: "date"; required?: boolean }
  | { kind: "month"; required?: boolean }
  | { kind: "text"; max: number; required?: boolean }
  | { kind: "enum"; values: readonly string[]; required?: boolean }
  | { kind: "bool"; defaultValue: boolean }
  | { kind: "int"; min: number; max: number; required?: boolean }
  | { kind: "idempotency" }
  | { kind: "attachment" };

interface ActionSpec {
  rpc: string;
  fields: Record<string, FieldSpec>;
}

const uuid = (required = true): FieldSpec => ({ kind: "uuid", required });
const amount = (required = true, allowZero = false): FieldSpec => ({ kind: "amount", required, allowZero });
const date = (required = true): FieldSpec => ({ kind: "date", required });
const text = (max: number, required = false): FieldSpec => ({ kind: "text", max, required });
const idem: FieldSpec = { kind: "idempotency" };
const attachment: FieldSpec = { kind: "attachment" };

export const ACCOUNT_TYPES = ["cash", "bank", "mobile"] as const;
export const TRANSFER_TYPES = ["transfer", "deposit", "withdrawal"] as const;
export const INVESTMENT_CATEGORIES = ["initial", "additional", "reinvestment", "capital_injection", "other"] as const;
export const WITHDRAWAL_PURPOSES = ["personal_use", "personal_expense", "other"] as const;
export const VOID_KINDS = ["income", "expense", "transfer", "investment", "withdrawal", "bill", "salary"] as const;
export const PL_GROUPS = ["operating_income", "other_income", "operating_expense", "other_expense"] as const;

export const ACTIONS = {
  "save-account": {
    rpc: "fin_save_account",
    fields: {
      id: uuid(false),
      name: text(80, true),
      account_type: { kind: "enum", values: ACCOUNT_TYPES, required: true },
      provider: text(80),
      account_number: text(60),
      opening_balance: amount(false, true),
      opening_date: date(false),
      notes: text(500),
      is_active: { kind: "bool", defaultValue: true },
    },
  },
  "set-method-account": {
    rpc: "fin_set_method_account",
    fields: { method: text(40, true), account_id: uuid(false) },
  },
  "set-books-start": {
    rpc: "fin_set_books_start",
    fields: { date: date(true) },
  },
  "create-transfer": {
    rpc: "fin_create_transfer",
    fields: {
      transfer_type: { kind: "enum", values: TRANSFER_TYPES, required: true },
      from_account: uuid(),
      to_account: uuid(),
      amount: amount(),
      txn_date: date(),
      description: text(500),
      reference: text(120),
      notes: text(2000),
      idempotency_key: idem,
    },
  },
  "create-investment": {
    rpc: "fin_create_investment",
    fields: {
      category: { kind: "enum", values: INVESTMENT_CATEGORIES, required: true },
      amount: amount(),
      txn_date: date(),
      account_id: uuid(false),
      source_of_funds: text(200),
      description: text(500),
      notes: text(2000),
      attachment_path: attachment,
      idempotency_key: idem,
    },
  },
  "update-investment": {
    rpc: "fin_update_investment",
    fields: {
      id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(false),
      source_of_funds: text(200),
      description: text(500),
      notes: text(2000),
      reason: text(500),
    },
  },
  "update-withdrawal": {
    rpc: "fin_update_withdrawal",
    fields: {
      id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      description: text(500),
      notes: text(2000),
      reason: text(500),
      owner_name: text(120),
    },
  },
  "create-withdrawal": {
    rpc: "fin_create_withdrawal",
    fields: {
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      purpose: { kind: "enum", values: WITHDRAWAL_PURPOSES, required: true },
      description: text(500),
      notes: text(2000),
      idempotency_key: idem,
      owner_name: text(120),
    },
  },
  "create-income": {
    rpc: "fin_create_income",
    fields: {
      category_id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      description: text(500, true),
      notes: text(2000),
      attachment_path: attachment,
      idempotency_key: idem,
    },
  },
  "update-income": {
    rpc: "fin_update_income",
    fields: {
      id: uuid(),
      category_id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      description: text(500, true),
      notes: text(2000),
      attachment_path: attachment,
      reason: text(500),
    },
  },
  "create-expense": {
    rpc: "fin_create_expense",
    fields: {
      category_id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      description: text(500, true),
      notes: text(2000),
      attachment_path: attachment,
      idempotency_key: idem,
    },
  },
  "update-expense": {
    rpc: "fin_update_expense",
    fields: {
      id: uuid(),
      category_id: uuid(),
      amount: amount(),
      txn_date: date(),
      account_id: uuid(),
      description: text(500, true),
      notes: text(2000),
      attachment_path: attachment,
      reason: text(500),
    },
  },
  "void-record": {
    rpc: "fin_void_record",
    fields: {
      kind: { kind: "enum", values: VOID_KINDS, required: true },
      id: uuid(),
      reason: text(500, true),
    },
  },
  "save-category": {
    rpc: "fin_save_category",
    fields: {
      id: uuid(false),
      kind: { kind: "enum", values: ["income", "expense"], required: true },
      name: text(80, true),
      pl_group: { kind: "enum", values: PL_GROUPS, required: true },
      is_active: { kind: "bool", defaultValue: true },
    },
  },
  "save-employee": {
    rpc: "fin_save_employee",
    fields: {
      id: uuid(false),
      name: text(80, true),
      designation: text(80),
      phone: text(30),
      monthly_salary: amount(false, true),
      joined_on: date(false),
      notes: text(2000),
      is_active: { kind: "bool", defaultValue: true },
    },
  },
  "create-salary": {
    rpc: "fin_create_salary",
    fields: {
      employee_id: uuid(),
      salary_month: { kind: "month", required: true },
      amount: amount(),
      notes: text(2000),
    },
  },
  "generate-salaries": {
    rpc: "fin_generate_salaries",
    fields: { salary_month: { kind: "month", required: true } },
  },
  "pay-salary": {
    rpc: "fin_pay_salary",
    fields: { id: uuid(), account_id: uuid(), paid_date: date(), reference: text(120) },
  },
  "create-bill": {
    rpc: "fin_create_bill",
    fields: {
      category_id: uuid(),
      title: text(120, true),
      amount: amount(),
      bill_date: date(),
      due_date: date(),
      attachment_path: attachment,
      notes: text(2000),
      pay_now: { kind: "bool", defaultValue: false },
      account_id: uuid(false),
      paid_date: date(false),
      idempotency_key: idem,
    },
  },
  "pay-bill": {
    rpc: "fin_pay_bill",
    fields: { id: uuid(), account_id: uuid(), paid_date: date(), reference: text(120) },
  },
  "save-recurring-bill": {
    rpc: "fin_save_recurring_bill",
    fields: {
      id: uuid(false),
      title: text(80, true),
      category_id: uuid(),
      amount: amount(),
      due_day: { kind: "int", min: 1, max: 28, required: true },
      start_month: { kind: "month", required: true },
      end_month: { kind: "month" },
      notes: text(2000),
      is_active: { kind: "bool", defaultValue: true },
    },
  },
  "generate-recurring-bills": {
    rpc: "fin_generate_recurring_bills",
    fields: { through_month: { kind: "month", required: true } },
  },
} as const satisfies Record<string, ActionSpec>;

export type AccountingAction = keyof typeof ACTIONS;

export interface ValidationFailure {
  ok: false;
  code: "FIN_UNKNOWN_ACTION" | "FIN_INVALID_INPUT" | "FIN_INVALID_AMOUNT" | "FIN_INVALID_DATE";
  field?: string;
}

export interface ValidationSuccess {
  ok: true;
  rpc: string;
  args: Record<string, string | number | boolean | null>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEM_RE = /^[A-Za-z0-9_-]{8,80}$/;
const ATTACHMENT_RE = /^fin\/[A-Za-z0-9/_.-]{1,200}$/;
const MONTH_RE = /^(\d{4})-(\d{2})(?:-\d{2})?$/;

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

export function isAccountingAction(name: string): name is AccountingAction {
  return Object.prototype.hasOwnProperty.call(ACTIONS, name);
}

/**
 * Validates a request body for `action` and builds the RPC arguments
 * (`field` -> `_field`). Extra fields are rejected.
 */
export function buildRpcArgs(action: string, body: unknown): ValidationSuccess | ValidationFailure {
  if (!isAccountingAction(action)) return { ok: false, code: "FIN_UNKNOWN_ACTION" };
  const spec: ActionSpec = ACTIONS[action];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "FIN_INVALID_INPUT" };
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!(key in spec.fields)) return { ok: false, code: "FIN_INVALID_INPUT", field: key };
  }

  const args: ValidationSuccess["args"] = {};
  for (const [field, f] of Object.entries(spec.fields)) {
    const raw = input[field];
    const required = "required" in f && f.required === true;
    const fail = (code: ValidationFailure["code"] = "FIN_INVALID_INPUT"): ValidationFailure => ({
      ok: false,
      code,
      field,
    });
    let value: string | number | boolean | null = null;

    switch (f.kind) {
      case "uuid":
        if (isBlank(raw)) {
          if (required) return fail();
        } else if (typeof raw !== "string" || !UUID_RE.test(raw)) {
          return fail();
        } else value = raw.toLowerCase();
        break;
      case "amount":
        if (isBlank(raw)) {
          if (required) return fail("FIN_INVALID_AMOUNT");
          value = f.allowZero ? "0.00" : null;
        } else {
          const parsed = parseAmount(raw, { allowZero: f.allowZero });
          if (!parsed) return fail("FIN_INVALID_AMOUNT");
          value = parsed;
        }
        break;
      case "date":
        if (isBlank(raw)) {
          if (required) return fail("FIN_INVALID_DATE");
        } else if (!isIsoDate(raw)) {
          return fail("FIN_INVALID_DATE");
        } else value = raw;
        break;
      case "month": {
        if (isBlank(raw)) {
          if (required) return fail("FIN_INVALID_DATE");
          break;
        }
        const m = typeof raw === "string" ? MONTH_RE.exec(raw.trim()) : null;
        if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return fail("FIN_INVALID_DATE");
        value = `${m[1]}-${m[2]}-01`;
        break;
      }
      case "text":
        if (isBlank(raw)) {
          if (required) return fail();
        } else if (typeof raw !== "string") {
          return fail();
        } else {
          const trimmed = raw.trim();
          if (trimmed.length > f.max) return fail();
          value = trimmed;
        }
        break;
      case "enum":
        if (isBlank(raw)) {
          if (required) return fail();
        } else if (typeof raw !== "string" || !f.values.includes(raw)) {
          return fail();
        } else value = raw;
        break;
      case "bool":
        if (isBlank(raw)) value = f.defaultValue;
        else if (typeof raw === "boolean") value = raw;
        else return fail();
        break;
      case "int":
        if (isBlank(raw)) {
          if (required) return fail();
        } else {
          const n = typeof raw === "number" ? raw : Number(raw);
          if (!Number.isInteger(n) || n < f.min || n > f.max) return fail();
          value = n;
        }
        break;
      case "idempotency":
        if (!isBlank(raw)) {
          if (typeof raw !== "string" || !IDEM_RE.test(raw)) return fail();
          value = raw;
        }
        break;
      case "attachment":
        if (!isBlank(raw)) {
          if (typeof raw !== "string" || !ATTACHMENT_RE.test(raw) || raw.includes("..")) return fail();
          value = raw;
        }
        break;
    }
    args[`_${field}`] = value;
  }
  return { ok: true, rpc: spec.rpc, args };
}
