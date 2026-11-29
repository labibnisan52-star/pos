-- ============================================================================
-- 17_accounting_module.sql — Accounting & Financial Management module
-- Run this ONCE in the Supabase SQL Editor (safe to re-run).
--
-- ARCHITECTURE
--   * Every financial event is stored exactly ONCE, in one source table:
--       - existing POS tables: orders, order_items, payments, sales_returns,
--         returns, purchase_orders, expenses
--       - new accounting tables: fin_accounts (opening balances),
--         fin_transfers, fin_incomes, fin_investments, fin_owner_withdrawals,
--         fin_bills, fin_salaries
--   * The view fin_ledger_lines DERIVES balanced double-entry lines from those
--     source tables against a fixed chart of accounts. POS data is never
--     copied, so it cannot be double-counted, and POS edits/deletes are
--     reflected automatically.
--   * Accounting records are never hard-deleted: they are VOIDED with a reason.
--     Every insert/update/void/delete is written to the append-only
--     fin_audit_log by triggers (including UPDATE/DELETE on POS tables).
--   * All writes go through SECURITY DEFINER functions that require the
--     'owner' role, validate input, run atomically, and accept an
--     idempotency key to prevent duplicate submissions.
--   * All amounts are numeric(14,2) — never floating point.
--
-- CHART OF ACCOUNTS (coa_code)
--   1000 Cash & bank (per fin_accounts row; NULL account = unassigned method)
--   1100 Accounts receivable (customer dues)
--   1200 Inventory
--   2000 Bills payable          2100 Salaries payable
--   3000 Owner capital          3010 Capital — reinvested profit
--   3050 Opening balance equity 3100 Owner drawings
--   3200 Retained earnings
--   4000 Sales revenue (gross)  4010 Sales discounts (contra)
--   4020 Sales returns (contra) 4100 Service & other business income
--   4200 Other income
--   5000 Cost of goods sold
--   6000 Operating expenses     6900 Other expenses
-- ============================================================================

-- ── 0. Helpers ──────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fin_today()
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date
$$;

CREATE OR REPLACE FUNCTION public.fin_local_date(_ts timestamptz)
RETURNS date LANGUAGE sql IMMUTABLE AS $$
  SELECT (_ts AT TIME ZONE 'Asia/Dhaka')::date
$$;

-- Normalises POS payment method labels ("Cash", " cash ", NULL -> "cash")
CREATE OR REPLACE FUNCTION public.fin_method_key(_method text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(btrim(COALESCE(NULLIF(btrim(_method), ''), 'cash')))
$$;

CREATE OR REPLACE FUNCTION public.fin_is_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'owner'
  )
$$;

CREATE OR REPLACE FUNCTION public.fin_require_owner()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.fin_is_owner() THEN
    RAISE EXCEPTION 'FIN_FORBIDDEN' USING ERRCODE = '42501',
      HINT = 'Only the owner account can access accounting.';
  END IF;
END $$;

-- Validates a money amount: > 0, at most 2 decimals, below 1 trillion
CREATE OR REPLACE FUNCTION public.fin_check_amount(_amount numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF _amount IS NULL OR _amount <= 0 THEN
    RAISE EXCEPTION 'FIN_INVALID_AMOUNT' USING HINT = 'Amount must be greater than 0.';
  END IF;
  IF _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'FIN_INVALID_AMOUNT' USING HINT = 'Amount can have at most 2 decimal places.';
  END IF;
  IF _amount >= 1000000000000 THEN
    RAISE EXCEPTION 'FIN_INVALID_AMOUNT' USING HINT = 'Amount is too large.';
  END IF;
  RETURN _amount;
END $$;

-- Money-movement dates cannot be in the future
CREATE OR REPLACE FUNCTION public.fin_check_txn_date(_d date)
RETURNS date LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF _d IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Date is required.';
  END IF;
  IF _d > public.fin_today() THEN
    RAISE EXCEPTION 'FIN_FUTURE_DATE' USING HINT = 'Transaction date cannot be in the future.';
  END IF;
  IF _d < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Date is too far in the past.';
  END IF;
  RETURN _d;
END $$;

CREATE OR REPLACE FUNCTION public.fin_clean_text(_t text, _max integer DEFAULT 500)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(left(btrim(COALESCE(_t, '')), _max), '')
$$;

CREATE OR REPLACE FUNCTION public.fin_check_attachment(_path text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE _p text := NULLIF(btrim(COALESCE(_path, '')), '');
BEGIN
  IF _p IS NULL THEN RETURN NULL; END IF;
  IF _p !~ '^fin/[A-Za-z0-9/_.-]{1,200}$' OR _p LIKE '%..%' THEN
    RAISE EXCEPTION 'FIN_INVALID_ATTACHMENT' USING HINT = 'Invalid attachment path.';
  END IF;
  RETURN _p;
END $$;

-- ── 1. Settings ─────────────────────────────────────────────────────────────
-- books_start_date: POS money flows before this date are not applied to the
-- "unassigned" cash bucket (account opening balances represent the position).
CREATE TABLE IF NOT EXISTS public.fin_settings (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  books_start_date date NOT NULL DEFAULT public.fin_today(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES auth.users(id)
);
INSERT INTO public.fin_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ── 2. Financial accounts (cash, bank, mobile financial services) ──────────
CREATE TABLE IF NOT EXISTS public.fin_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  account_type    text NOT NULL CHECK (account_type IN ('cash', 'bank', 'mobile')),
  provider        text,
  account_number  text,
  opening_balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_date    date NOT NULL DEFAULT public.fin_today(),
  is_active       boolean NOT NULL DEFAULT true,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_accounts_name_uq ON public.fin_accounts (lower(btrim(name)));

-- Routes POS payment methods (Cash / Card / Mobile / ...) to an account
CREATE TABLE IF NOT EXISTS public.fin_payment_method_map (
  method_key text PRIMARY KEY CHECK (method_key = public.fin_method_key(method_key)),
  account_id uuid NOT NULL REFERENCES public.fin_accounts(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS fin_pmm_account_idx ON public.fin_payment_method_map (account_id);

-- ── 3. Income / expense categories ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fin_categories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('income', 'expense')),
  code         text NOT NULL CHECK (code ~ '^[a-z0-9_]{2,60}$'),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  pl_group     text NOT NULL CHECK (pl_group IN ('operating_income', 'other_income', 'operating_expense', 'other_expense')),
  is_system    boolean NOT NULL DEFAULT false,
  manual_entry boolean NOT NULL DEFAULT true,  -- false = derived from POS only (product sales)
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 100,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, code),
  CHECK ((kind = 'income' AND pl_group IN ('operating_income', 'other_income'))
      OR (kind = 'expense' AND pl_group IN ('operating_expense', 'other_expense')))
);

INSERT INTO public.fin_categories (kind, code, name, pl_group, is_system, manual_entry, sort_order) VALUES
  ('income',  'product_sales',          'Product Sales',            'operating_income',  true, false, 10),
  ('income',  'service_income',         'Service Income',           'operating_income',  true, true,  20),
  ('income',  'other_business_income',  'Other Business Income',    'operating_income',  true, true,  30),
  ('income',  'other_income',           'Other Income',             'other_income',      true, true,  40),
  ('expense', 'shop_rent',              'Shop Rent',                'operating_expense', true, true,  10),
  ('expense', 'electricity_bill',       'Electricity Bill',         'operating_expense', true, true,  20),
  ('expense', 'internet_bill',          'Internet Bill',            'operating_expense', true, true,  30),
  ('expense', 'water_bill',             'Water Bill',               'operating_expense', true, true,  40),
  ('expense', 'employee_salary',        'Employee Salary',          'operating_expense', true, true,  50),
  ('expense', 'transportation',         'Transportation',           'operating_expense', true, true,  60),
  ('expense', 'packaging',              'Packaging',                'operating_expense', true, true,  70),
  ('expense', 'marketing',              'Marketing',                'operating_expense', true, true,  80),
  ('expense', 'delivery_charges',       'Delivery Charges',         'operating_expense', true, true,  90),
  ('expense', 'maintenance',            'Maintenance',              'operating_expense', true, true, 100),
  ('expense', 'software_subscriptions', 'Software & Subscriptions', 'operating_expense', true, true, 110),
  ('expense', 'office_expenses',        'Office Expenses',          'operating_expense', true, true, 120),
  ('expense', 'other_expenses',         'Other Expenses',           'other_expense',     true, true, 130)
ON CONFLICT (kind, code) DO NOTHING;

-- ── 4. Extend existing expenses table (reused, not duplicated) ─────────────
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.fin_categories(id);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES public.fin_accounts(id);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS attachment_path text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id);
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS void_reason text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS idempotency_key text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_status_chk') THEN
    ALTER TABLE public.expenses ADD CONSTRAINT expenses_status_chk CHECK (status IN ('active', 'void'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_idem_uq ON public.expenses (idempotency_key);
CREATE INDEX IF NOT EXISTS expenses_date_idx ON public.expenses (expense_date);
CREATE INDEX IF NOT EXISTS expenses_account_idx ON public.expenses (account_id);

-- Map legacy free-text categories onto the category table where they match
UPDATE public.expenses e
SET category_id = c.id
FROM public.fin_categories c
WHERE e.category_id IS NULL
  AND c.kind = 'expense'
  AND (lower(btrim(e.category)) = c.code OR lower(btrim(e.category)) = lower(c.name));

-- ── 5. Accounting transaction tables ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fin_transfers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_type   text NOT NULL CHECK (transfer_type IN ('transfer', 'deposit', 'withdrawal')),
  from_account_id uuid NOT NULL REFERENCES public.fin_accounts(id),
  to_account_id   uuid NOT NULL REFERENCES public.fin_accounts(id),
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  txn_date        date NOT NULL,
  description     text,
  reference       text,
  notes           text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at       timestamptz,
  voided_by       uuid REFERENCES auth.users(id),
  void_reason     text,
  idempotency_key text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id),
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX IF NOT EXISTS fin_transfers_date_idx ON public.fin_transfers (txn_date);

CREATE TABLE IF NOT EXISTS public.fin_incomes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id     uuid NOT NULL REFERENCES public.fin_categories(id),
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  txn_date        date NOT NULL,
  account_id      uuid NOT NULL REFERENCES public.fin_accounts(id),
  description     text NOT NULL,
  notes           text,
  attachment_path text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at       timestamptz,
  voided_by       uuid REFERENCES auth.users(id),
  void_reason     text,
  idempotency_key text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id),
  updated_at      timestamptz
);
CREATE INDEX IF NOT EXISTS fin_incomes_date_idx ON public.fin_incomes (txn_date);

CREATE TABLE IF NOT EXISTS public.fin_investments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category        text NOT NULL CHECK (category IN ('initial', 'additional', 'reinvestment', 'capital_injection', 'other')),
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  txn_date        date NOT NULL,
  -- External capital must land in a real account. Reinvestment of profit that
  -- is already inside the business moves no money, so it has no account.
  account_id      uuid REFERENCES public.fin_accounts(id),
  source_of_funds text,
  description     text,
  notes           text,
  attachment_path text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at       timestamptz,
  voided_by       uuid REFERENCES auth.users(id),
  void_reason     text,
  idempotency_key text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id),
  CHECK ((category = 'reinvestment') = (account_id IS NULL))
);
CREATE INDEX IF NOT EXISTS fin_investments_date_idx ON public.fin_investments (txn_date);

CREATE TABLE IF NOT EXISTS public.fin_owner_withdrawals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  amount          numeric(14,2) NOT NULL CHECK (amount > 0),
  txn_date        date NOT NULL,
  account_id      uuid NOT NULL REFERENCES public.fin_accounts(id),
  purpose         text NOT NULL CHECK (purpose IN ('personal_use', 'personal_expense', 'other')),
  description     text,
  notes           text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at       timestamptz,
  voided_by       uuid REFERENCES auth.users(id),
  void_reason     text,
  idempotency_key text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS fin_withdrawals_date_idx ON public.fin_owner_withdrawals (txn_date);

-- ── 6. Salary & bills ───────────────────────────────────────────────────────
-- Salaries and bills are their OWN expense documents (accrued on the salary
-- month / bill date; payment clears the liability). They never create rows in
-- public.expenses, so they can never be double-counted there.
CREATE TABLE IF NOT EXISTS public.fin_employees (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  designation    text,
  phone          text,
  monthly_salary numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0),
  joined_on      date,
  is_active      boolean NOT NULL DEFAULT true,
  notes          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     uuid REFERENCES auth.users(id),
  updated_at     timestamptz
);

CREATE TABLE IF NOT EXISTS public.fin_salaries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id       uuid NOT NULL REFERENCES public.fin_employees(id),
  salary_month      date NOT NULL CHECK (extract(day FROM salary_month) = 1),
  amount            numeric(14,2) NOT NULL CHECK (amount > 0),
  status            text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'void')),
  paid_date         date,
  account_id        uuid REFERENCES public.fin_accounts(id),
  payment_reference text,
  notes             text,
  voided_at         timestamptz,
  voided_by         uuid REFERENCES auth.users(id),
  void_reason       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES auth.users(id),
  paid_by           uuid REFERENCES auth.users(id),
  CHECK (status <> 'paid' OR (paid_date IS NOT NULL AND account_id IS NOT NULL))
);
-- One live salary record per employee per month (prevents duplicate salaries)
CREATE UNIQUE INDEX IF NOT EXISTS fin_salaries_emp_month_uq
  ON public.fin_salaries (employee_id, salary_month) WHERE status <> 'void';

CREATE TABLE IF NOT EXISTS public.fin_recurring_bills (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  category_id  uuid NOT NULL REFERENCES public.fin_categories(id),
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  due_day      integer NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  start_month  date NOT NULL CHECK (extract(day FROM start_month) = 1),
  end_month    date CHECK (end_month IS NULL OR extract(day FROM end_month) = 1),
  is_active    boolean NOT NULL DEFAULT true,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES auth.users(id),
  updated_at   timestamptz,
  CHECK (end_month IS NULL OR end_month >= start_month)
);

CREATE TABLE IF NOT EXISTS public.fin_bills (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id       uuid NOT NULL REFERENCES public.fin_categories(id),
  title             text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  amount            numeric(14,2) NOT NULL CHECK (amount > 0),
  bill_date         date NOT NULL,
  due_date          date NOT NULL,
  status            text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'void')),
  paid_date         date,
  account_id        uuid REFERENCES public.fin_accounts(id),
  payment_reference text,
  attachment_path   text,
  notes             text,
  recurring_id      uuid REFERENCES public.fin_recurring_bills(id),
  period_month      date,
  voided_at         timestamptz,
  voided_by         uuid REFERENCES auth.users(id),
  void_reason       text,
  idempotency_key   text UNIQUE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES auth.users(id),
  paid_by           uuid REFERENCES auth.users(id),
  CHECK (due_date >= bill_date),
  CHECK (status <> 'paid' OR (paid_date IS NOT NULL AND account_id IS NOT NULL))
);
-- A recurring template generates at most one bill per month, ever
CREATE UNIQUE INDEX IF NOT EXISTS fin_bills_recurring_period_uq
  ON public.fin_bills (recurring_id, period_month) WHERE recurring_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fin_bills_due_idx ON public.fin_bills (status, due_date);

-- ── 7. Audit log (append-only) ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fin_audit_log (
  id          bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor       uuid,
  table_name  text NOT NULL,
  record_id   text,
  action      text NOT NULL CHECK (action IN ('insert', 'update', 'void', 'delete')),
  old_data    jsonb,
  new_data    jsonb,
  reason      text
);
CREATE INDEX IF NOT EXISTS fin_audit_table_record_idx ON public.fin_audit_log (table_name, record_id);
CREATE INDEX IF NOT EXISTS fin_audit_time_idx ON public.fin_audit_log (occurred_at DESC);

CREATE OR REPLACE FUNCTION public.fin_audit_write(
  _table text, _op text, _old jsonb, _new jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _action text;
  _id text := COALESCE(_new->>'id', _old->>'id', _new->>'method_key', _old->>'method_key');
BEGIN
  _action := CASE
    WHEN _op = 'INSERT' THEN 'insert'
    WHEN _op = 'DELETE' THEN 'delete'
    WHEN _new ? 'status' AND _new->>'status' = 'void' AND COALESCE(_old->>'status', '') <> 'void' THEN 'void'
    ELSE 'update'
  END;
  INSERT INTO public.fin_audit_log (actor, table_name, record_id, action, old_data, new_data, reason)
  VALUES (auth.uid(), _table, _id, _action, _old, _new,
          NULLIF(current_setting('fin.reason', true), ''));
END $$;

-- Strict audit for accounting tables (failure aborts the change)
CREATE OR REPLACE FUNCTION public.fin_audit_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) = to_jsonb(NEW) THEN
    RETURN NEW;
  END IF;
  PERFORM public.fin_audit_write(
    TG_TABLE_NAME, TG_OP,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
  );
  RETURN COALESCE(NEW, OLD);
END $$;

-- Best-effort audit for POS tables: logs UPDATE/DELETE but can NEVER break a
-- POS operation. FIFO bookkeeping (remaining_quantity) changes are skipped.
CREATE OR REPLACE FUNCTION public.fin_pos_audit_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      IF (to_jsonb(OLD) - 'remaining_quantity') = (to_jsonb(NEW) - 'remaining_quantity') THEN
        RETURN NEW;
      END IF;
    END IF;
    PERFORM public.fin_audit_write(
      TG_TABLE_NAME, TG_OP, to_jsonb(OLD),
      CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fin_pos_audit_trigger skipped: %', SQLERRM;
  END;
  RETURN COALESCE(NEW, OLD);
END $$;

-- Accounting documents are voided, never deleted; the audit log is immutable
CREATE OR REPLACE FUNCTION public.fin_block_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FIN_IMMUTABLE' USING HINT = 'Accounting records cannot be deleted. Void them instead.';
END $$;

CREATE OR REPLACE FUNCTION public.fin_block_audit_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'FIN_IMMUTABLE' USING HINT = 'The audit log is append-only.';
END $$;

DROP TRIGGER IF EXISTS fin_audit_log_immutable ON public.fin_audit_log;
CREATE TRIGGER fin_audit_log_immutable BEFORE UPDATE OR DELETE ON public.fin_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.fin_block_audit_change();

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['fin_accounts', 'fin_payment_method_map', 'fin_categories', 'fin_settings',
                            'fin_transfers', 'fin_incomes', 'fin_investments', 'fin_owner_withdrawals',
                            'fin_employees', 'fin_salaries', 'fin_recurring_bills', 'fin_bills', 'expenses']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS fin_audit ON public.%I', _t);
    EXECUTE format('CREATE TRIGGER fin_audit AFTER INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.fin_audit_trigger()', _t);
  END LOOP;

  FOREACH _t IN ARRAY ARRAY['fin_accounts', 'fin_transfers', 'fin_incomes', 'fin_investments',
                            'fin_owner_withdrawals', 'fin_employees', 'fin_salaries', 'fin_bills',
                            'fin_recurring_bills', 'fin_categories']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS fin_no_delete ON public.%I', _t);
    EXECUTE format('CREATE TRIGGER fin_no_delete BEFORE DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.fin_block_delete()', _t);
  END LOOP;

  FOREACH _t IN ARRAY ARRAY['orders', 'order_items', 'payments', 'sales_returns', 'purchase_orders']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS fin_pos_audit ON public.%I', _t);
    EXECUTE format('CREATE TRIGGER fin_pos_audit AFTER UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.fin_pos_audit_trigger()', _t);
  END LOOP;
END $$;

-- ── 8. Security: RLS + privileges ───────────────────────────────────────────
-- Owners can READ accounting tables directly; every WRITE goes through the
-- SECURITY DEFINER functions below.
DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['fin_settings', 'fin_accounts', 'fin_payment_method_map', 'fin_categories',
                            'fin_transfers', 'fin_incomes', 'fin_investments', 'fin_owner_withdrawals',
                            'fin_employees', 'fin_salaries', 'fin_recurring_bills', 'fin_bills', 'fin_audit_log']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', _t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', _t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', _t);
    EXECUTE format('DROP POLICY IF EXISTS fin_owner_read ON public.%I', _t);
    EXECUTE format('CREATE POLICY fin_owner_read ON public.%I FOR SELECT TO authenticated USING (public.fin_is_owner())', _t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.fin_audit_log_id_seq FROM PUBLIC, anon, authenticated;

-- Tighten the existing expenses table: owner-only. Inserts/updates go through
-- RPCs (add_expense / fin_* functions). Owner DELETE stays allowed so the
-- existing Settings → "reset sales" tool keeps working (deletes are audited).
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_expenses_anon" ON public.expenses;
DROP POLICY IF EXISTS fin_expenses_owner_read ON public.expenses;
DROP POLICY IF EXISTS fin_expenses_owner_delete ON public.expenses;
CREATE POLICY fin_expenses_owner_read ON public.expenses FOR SELECT TO authenticated USING (public.fin_is_owner());
CREATE POLICY fin_expenses_owner_delete ON public.expenses FOR DELETE TO authenticated USING (public.fin_is_owner());
REVOKE ALL ON TABLE public.expenses FROM anon;
REVOKE INSERT, UPDATE, TRUNCATE ON TABLE public.expenses FROM authenticated;
GRANT SELECT, DELETE ON TABLE public.expenses TO authenticated;

-- Private storage bucket for receipts / invoices / investment proofs
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('finance_attachments', 'finance_attachments', false, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS fin_attachments_owner_read ON storage.objects;
DROP POLICY IF EXISTS fin_attachments_owner_insert ON storage.objects;
CREATE POLICY fin_attachments_owner_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'finance_attachments' AND public.fin_is_owner());
CREATE POLICY fin_attachments_owner_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'finance_attachments' AND public.fin_is_owner() AND name LIKE 'fin/%');

-- ── 9. The derived double-entry ledger ──────────────────────────────────────
CREATE OR REPLACE VIEW public.fin_ledger_lines AS
WITH
ob AS (
  SELECT
    o.id, o.created_at, o.customer_name, o.payment_method,
    ROUND(CASE WHEN COALESCE(o.grand_total, 0) > 0 OR COALESCE(o.subtotal, 0) > 0
               THEN COALESCE(o.grand_total, 0) ELSE COALESCE(o.total_amount, 0) END, 2) AS net_total,
    ROUND(CASE WHEN COALESCE(o.subtotal, 0) > 0
               THEN COALESCE(o.discount_amount, 0) ELSE COALESCE(o.discount, 0) END, 2) AS discount_amt,
    COALESCE(o.paid_amount, 0) AS paid_amount,
    COALESCE(o.due_amount, 0) AS due_amount
  FROM public.orders o
  WHERE COALESCE(o.status, 'Completed') <> 'Cancelled'
),
pay AS (
  SELECT p.id::text AS pid, 'payments'::text AS src, p.order_id, p.created_at, p.payment_method,
         ROUND(COALESCE(p.paid_amount, 0), 2) AS amt,
         row_number() OVER (PARTITION BY p.order_id ORDER BY p.created_at, p.id) AS rn
  FROM public.payments p
  JOIN ob ON ob.id = p.order_id
  UNION ALL
  -- Legacy orders created before the payments table existed
  SELECT ob.id::text, 'orders', ob.id, ob.created_at, ob.payment_method,
         ROUND(CASE WHEN ob.paid_amount > 0 THEN LEAST(ob.paid_amount, ob.net_total)
                    ELSE GREATEST(ob.net_total - ob.due_amount, 0) END, 2),
         1
  FROM ob
  WHERE NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = ob.id)
),
salary_cat AS (
  SELECT id FROM public.fin_categories WHERE kind = 'expense' AND code = 'employee_salary'
),
lines AS (
  -- Opening balances: Dr Cash/Bank, Cr Opening balance equity
  SELECT 'OPEN-' || a.id::text AS entry_id, a.created_at AS entry_ts, a.opening_date AS entry_date,
         'opening_balance'::text AS txn_type, 'fin_accounts'::text AS source_table, a.id::text AS source_id,
         a.name AS memo, l.coa AS coa_code, l.acct AS account_id, NULL::uuid AS category_id,
         l.dr AS debit, l.cr AS credit, a.created_by, a.notes
  FROM public.fin_accounts a
  CROSS JOIN LATERAL (VALUES ('1000', a.id, a.opening_balance, 0::numeric),
                             ('3050', NULL::uuid, 0::numeric, a.opening_balance)) l(coa, acct, dr, cr)

  UNION ALL
  -- Sale: Dr Receivable (net), Dr Discounts, Cr Sales revenue (gross)
  SELECT 'SALE-' || ob.id::text, ob.created_at, public.fin_local_date(ob.created_at),
         'sale', 'orders', ob.id::text, ob.customer_name, l.coa, NULL::uuid, NULL::uuid,
         l.dr, l.cr, NULL::uuid, NULL::text
  FROM ob
  CROSS JOIN LATERAL (VALUES ('4000', 0::numeric, ob.net_total + ob.discount_amt),
                             ('4010', ob.discount_amt, 0::numeric),
                             ('1100', ob.net_total, 0::numeric)) l(coa, dr, cr)

  UNION ALL
  -- Customer money received: Dr Cash/Bank (by payment method), Cr Receivable
  SELECT 'PAY-' || pay.pid, pay.created_at, public.fin_local_date(pay.created_at),
         CASE WHEN pay.rn = 1 AND pay.created_at <= ob.created_at + interval '15 minutes'
              THEN 'sale_receipt' ELSE 'customer_payment' END,
         pay.src, pay.pid, ob.customer_name, l.coa, l.acct, NULL::uuid,
         l.dr, l.cr, NULL::uuid, pay.payment_method
  FROM pay
  JOIN ob ON ob.id = pay.order_id
  LEFT JOIN public.fin_payment_method_map m ON m.method_key = public.fin_method_key(pay.payment_method)
  CROSS JOIN LATERAL (VALUES ('1000', m.account_id, pay.amt, 0::numeric),
                             ('1100', NULL::uuid, 0::numeric, pay.amt)) l(coa, acct, dr, cr)

  UNION ALL
  -- COGS at sale (actual per-item cost recorded by the POS FIFO engine)
  SELECT 'COGS-' || ob.id::text, ob.created_at, public.fin_local_date(ob.created_at),
         'cogs', 'orders', ob.id::text, ob.customer_name, l.coa, NULL::uuid, NULL::uuid,
         l.dr, l.cr, NULL::uuid, NULL::text
  FROM ob
  JOIN (SELECT order_id, ROUND(SUM(COALESCE(unit_cost_price, 0) * COALESCE(quantity, 0)), 2) AS cost
        FROM public.order_items GROUP BY order_id) oi ON oi.order_id = ob.id
  CROSS JOIN LATERAL (VALUES ('5000', oi.cost, 0::numeric),
                             ('1200', 0::numeric, oi.cost)) l(coa, dr, cr)

  UNION ALL
  -- Customer refund: Dr Sales returns, Cr Cash/Bank (by refund method)
  SELECT 'RET-' || sr.id::text, sr.created_at, public.fin_local_date(sr.created_at),
         'sales_return', 'sales_returns', sr.id::text, sr.customer_name, l.coa, l.acct, NULL::uuid,
         l.dr, l.cr, NULL::uuid, sr.reason
  FROM public.sales_returns sr
  LEFT JOIN public.fin_payment_method_map m ON m.method_key = public.fin_method_key(sr.refund_method)
  CROSS JOIN LATERAL (VALUES ('4020', NULL::uuid, ROUND(COALESCE(sr.refund_amount, 0), 2), 0::numeric),
                             ('1000', m.account_id, 0::numeric, ROUND(COALESCE(sr.refund_amount, 0), 2))) l(coa, acct, dr, cr)

  UNION ALL
  -- Restocked returns put the original cost back into inventory
  SELECT 'RETC-' || r.id::text, COALESCE(r.returned_at, ob.created_at),
         public.fin_local_date(COALESCE(r.returned_at, ob.created_at)),
         'return_cogs', 'returns', r.id::text, ob.customer_name, l.coa, NULL::uuid, NULL::uuid,
         l.dr, l.cr, NULL::uuid, r.reason
  FROM public.returns r
  JOIN public.order_items oi ON oi.id = r.order_item_id
  JOIN ob ON ob.id = oi.order_id
  CROSS JOIN LATERAL (SELECT ROUND(COALESCE(oi.unit_cost_price, 0) * r.quantity_returned, 2) AS cost) c
  CROSS JOIN LATERAL (VALUES ('1200', c.cost, 0::numeric),
                             ('5000', 0::numeric, c.cost)) l(coa, dr, cr)
  WHERE COALESCE((SELECT bool_and(COALESCE(sr.restocked, true))
                  FROM public.sales_returns sr WHERE sr.order_id = oi.order_id), true)

  UNION ALL
  -- Inventory purchase (paid at purchase time in this POS): Dr Inventory, Cr Cash/Bank
  SELECT 'PUR-' || po.id::text, po.created_at, public.fin_local_date(po.created_at),
         'purchase', 'purchase_orders', po.id::text,
         concat_ws(' — ', NULLIF(po.product_name, ''), NULLIF(po.supplier_name, '')),
         l.coa, l.acct, NULL::uuid, l.dr, l.cr, NULL::uuid, po.payment_method
  FROM public.purchase_orders po
  LEFT JOIN public.fin_payment_method_map m ON m.method_key = public.fin_method_key(po.payment_method)
  CROSS JOIN LATERAL (VALUES ('1200', NULL::uuid, ROUND(COALESCE(po.total_cost, 0), 2), 0::numeric),
                             ('1000', m.account_id, 0::numeric, ROUND(COALESCE(po.total_cost, 0), 2))) l(coa, acct, dr, cr)
  WHERE COALESCE(po.status, 'Received') <> 'Cancelled'

  UNION ALL
  -- Expense: Dr Expense, Cr Cash/Bank
  SELECT 'EXP-' || e.id::text, e.created_at, COALESCE(e.expense_date, public.fin_local_date(e.created_at)),
         'expense', 'expenses', e.id::text, e.description, l.coa, l.acct, e.category_id,
         l.dr, l.cr, e.created_by, e.notes
  FROM public.expenses e
  LEFT JOIN public.fin_categories c ON c.id = e.category_id
  CROSS JOIN LATERAL (VALUES (CASE WHEN c.pl_group = 'other_expense' THEN '6900' ELSE '6000' END,
                              NULL::uuid, ROUND(e.amount, 2), 0::numeric),
                             ('1000', e.account_id, 0::numeric, ROUND(e.amount, 2))) l(coa, acct, dr, cr)
  WHERE COALESCE(e.status, 'active') = 'active'

  UNION ALL
  -- Manual income: Dr Cash/Bank, Cr Income
  SELECT 'INC-' || i.id::text, i.created_at, i.txn_date, 'income', 'fin_incomes', i.id::text,
         i.description, l.coa, l.acct, i.category_id, l.dr, l.cr, i.created_by, i.notes
  FROM public.fin_incomes i
  JOIN public.fin_categories c ON c.id = i.category_id
  CROSS JOIN LATERAL (VALUES ('1000', i.account_id, i.amount, 0::numeric),
                             (CASE WHEN c.pl_group = 'other_income' THEN '4200' ELSE '4100' END,
                              NULL::uuid, 0::numeric, i.amount)) l(coa, acct, dr, cr)
  WHERE i.status = 'active'

  UNION ALL
  -- Transfers / deposits / withdrawals between own accounts (never income/expense)
  SELECT 'TRF-' || t.id::text, t.created_at, t.txn_date, t.transfer_type, 'fin_transfers', t.id::text,
         t.description, l.coa, l.acct, NULL::uuid, l.dr, l.cr, t.created_by, t.notes
  FROM public.fin_transfers t
  CROSS JOIN LATERAL (VALUES ('1000', t.to_account_id, t.amount, 0::numeric),
                             ('1000', t.from_account_id, 0::numeric, t.amount)) l(coa, acct, dr, cr)
  WHERE t.status = 'active'

  UNION ALL
  -- External capital: Dr Cash/Bank, Cr Owner capital
  SELECT 'INV-' || v.id::text, v.created_at, v.txn_date, 'investment', 'fin_investments', v.id::text,
         COALESCE(v.description, v.source_of_funds), l.coa, l.acct, NULL::uuid, l.dr, l.cr, v.created_by, v.notes
  FROM public.fin_investments v
  CROSS JOIN LATERAL (VALUES ('1000', v.account_id, v.amount, 0::numeric),
                             ('3000', NULL::uuid, 0::numeric, v.amount)) l(coa, acct, dr, cr)
  WHERE v.status = 'active' AND v.category <> 'reinvestment'

  UNION ALL
  -- Reinvestment of retained profit: no money moves (Dr Retained earnings, Cr Capital)
  SELECT 'INV-' || v.id::text, v.created_at, v.txn_date, 'reinvestment', 'fin_investments', v.id::text,
         COALESCE(v.description, v.source_of_funds), l.coa, NULL::uuid, NULL::uuid, l.dr, l.cr, v.created_by, v.notes
  FROM public.fin_investments v
  CROSS JOIN LATERAL (VALUES ('3200', v.amount, 0::numeric),
                             ('3010', 0::numeric, v.amount)) l(coa, dr, cr)
  WHERE v.status = 'active' AND v.category = 'reinvestment'

  UNION ALL
  -- Owner withdrawal: Dr Owner drawings (equity, NOT an expense), Cr Cash/Bank
  SELECT 'WDR-' || w.id::text, w.created_at, w.txn_date, 'owner_withdrawal', 'fin_owner_withdrawals', w.id::text,
         w.description, l.coa, l.acct, NULL::uuid, l.dr, l.cr, w.created_by, w.notes
  FROM public.fin_owner_withdrawals w
  CROSS JOIN LATERAL (VALUES ('3100', NULL::uuid, w.amount, 0::numeric),
                             ('1000', w.account_id, 0::numeric, w.amount)) l(coa, acct, dr, cr)
  WHERE w.status = 'active'

  UNION ALL
  -- Bill accrued: Dr Expense, Cr Bills payable
  SELECT 'BILL-' || b.id::text, b.created_at, b.bill_date, 'bill', 'fin_bills', b.id::text,
         b.title, l.coa, NULL::uuid, b.category_id, l.dr, l.cr, b.created_by, b.notes
  FROM public.fin_bills b
  JOIN public.fin_categories c ON c.id = b.category_id
  CROSS JOIN LATERAL (VALUES (CASE WHEN c.pl_group = 'other_expense' THEN '6900' ELSE '6000' END, b.amount, 0::numeric),
                             ('2000', 0::numeric, b.amount)) l(coa, dr, cr)
  WHERE b.status <> 'void'

  UNION ALL
  -- Bill paid: Dr Bills payable, Cr Cash/Bank
  SELECT 'BILLP-' || b.id::text, b.created_at, b.paid_date, 'bill_payment', 'fin_bills', b.id::text,
         b.title, l.coa, l.acct, NULL::uuid, l.dr, l.cr, COALESCE(b.paid_by, b.created_by), b.payment_reference
  FROM public.fin_bills b
  CROSS JOIN LATERAL (VALUES ('2000', NULL::uuid, b.amount, 0::numeric),
                             ('1000', b.account_id, 0::numeric, b.amount)) l(coa, acct, dr, cr)
  WHERE b.status = 'paid'

  UNION ALL
  -- Salary accrued for its month: Dr Salary expense, Cr Salaries payable
  SELECT 'SAL-' || s.id::text, s.created_at, s.salary_month, 'salary', 'fin_salaries', s.id::text,
         emp.name, l.coa, NULL::uuid, (SELECT id FROM salary_cat), l.dr, l.cr, s.created_by, s.notes
  FROM public.fin_salaries s
  JOIN public.fin_employees emp ON emp.id = s.employee_id
  CROSS JOIN LATERAL (VALUES ('6000', s.amount, 0::numeric),
                             ('2100', 0::numeric, s.amount)) l(coa, dr, cr)
  WHERE s.status <> 'void'

  UNION ALL
  -- Salary paid: Dr Salaries payable, Cr Cash/Bank
  SELECT 'SALP-' || s.id::text, s.created_at, s.paid_date, 'salary_payment', 'fin_salaries', s.id::text,
         emp.name, l.coa, l.acct, NULL::uuid, l.dr, l.cr, COALESCE(s.paid_by, s.created_by), s.payment_reference
  FROM public.fin_salaries s
  JOIN public.fin_employees emp ON emp.id = s.employee_id
  CROSS JOIN LATERAL (VALUES ('2100', NULL::uuid, s.amount, 0::numeric),
                             ('1000', s.account_id, 0::numeric, s.amount)) l(coa, acct, dr, cr)
  WHERE s.status = 'paid'
)
SELECT * FROM lines WHERE debit <> 0 OR credit <> 0;

-- The ledger is only reachable through the owner-checked functions below
REVOKE ALL ON public.fin_ledger_lines FROM PUBLIC, anon, authenticated;

-- ── 10. Calculation core (internal; callers must check ownership) ──────────

-- Whether a cash line counts toward an account's current balance
CREATE OR REPLACE FUNCTION public.fin_counted_cash_lines()
RETURNS TABLE (entry_id text, entry_date date, txn_type text, account_id uuid, debit numeric, credit numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.entry_id, l.entry_date, l.txn_type, l.account_id, l.debit, l.credit
  FROM public.fin_ledger_lines l
  LEFT JOIN public.fin_accounts a ON a.id = l.account_id
  CROSS JOIN public.fin_settings s
  WHERE l.coa_code = '1000'
    AND ((l.account_id IS NOT NULL AND l.entry_date >= a.opening_date)
      OR (l.account_id IS NULL AND l.entry_date >= s.books_start_date))
$$;

CREATE OR REPLACE FUNCTION public.fin_balance_of(_account_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(SUM(debit - credit), 0) FROM public.fin_counted_cash_lines() WHERE account_id = _account_id
$$;

CREATE OR REPLACE FUNCTION public.fin_pl_core(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _f date := COALESCE(_from, '-infinity'::date);
  _t date := COALESCE(_to, 'infinity'::date);
  r record;
  _net_revenue numeric; _gross_profit numeric; _operating_profit numeric; _net_profit numeric;
  _total_revenue numeric;
  _missing_cost integer := 0;
  _by_cat jsonb;
BEGIN
  SELECT
    COALESCE(SUM(credit - debit) FILTER (WHERE coa_code = '4000'), 0) AS gross_sales,
    COALESCE(SUM(debit - credit) FILTER (WHERE coa_code = '4010'), 0) AS discounts,
    COALESCE(SUM(debit - credit) FILTER (WHERE coa_code = '4020'), 0) AS returns,
    COALESCE(SUM(credit - debit) FILTER (WHERE coa_code = '4100'), 0) AS operating_income,
    COALESCE(SUM(credit - debit) FILTER (WHERE coa_code = '4200'), 0) AS other_income,
    COALESCE(SUM(debit - credit) FILTER (WHERE coa_code = '5000'), 0) AS cogs,
    COALESCE(SUM(debit - credit) FILTER (WHERE coa_code = '6000'), 0) AS opex,
    COALESCE(SUM(debit - credit) FILTER (WHERE coa_code = '6900'), 0) AS other_expenses,
    COALESCE(SUM(debit) FILTER (WHERE coa_code = '6000' AND txn_type = 'salary'), 0) AS salary_expense,
    COALESCE(SUM(debit) FILTER (WHERE coa_code IN ('6000', '6900') AND txn_type = 'bill'), 0) AS bills_expense,
    COALESCE(SUM(debit) FILTER (WHERE coa_code = '2100' AND txn_type = 'salary_payment'), 0) AS salary_paid,
    COALESCE(SUM(debit) FILTER (WHERE coa_code = '2000' AND txn_type = 'bill_payment'), 0) AS bills_paid,
    COALESCE(SUM(credit) FILTER (WHERE coa_code = '3000'), 0) AS investment,
    COALESCE(SUM(credit) FILTER (WHERE coa_code = '3010'), 0) AS reinvestment,
    COALESCE(SUM(debit) FILTER (WHERE coa_code = '3100'), 0) AS withdrawals,
    COUNT(DISTINCT source_id) FILTER (WHERE txn_type = 'sale') AS order_count
  INTO r
  FROM public.fin_ledger_lines
  WHERE entry_date BETWEEN _f AND _t;

  _total_revenue := r.gross_sales + r.operating_income;
  _net_revenue := _total_revenue - r.discounts - r.returns;
  _gross_profit := _net_revenue - r.cogs;
  _operating_profit := _gross_profit - r.opex;
  _net_profit := _operating_profit - r.other_expenses + r.other_income;

  SELECT COUNT(*) INTO _missing_cost
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE COALESCE(o.status, 'Completed') <> 'Cancelled'
    AND COALESCE(oi.unit_cost_price, 0) <= 0
    AND COALESCE(oi.quantity, 0) > 0
    AND public.fin_local_date(o.created_at) BETWEEN _f AND _t;

  SELECT COALESCE(jsonb_agg(x ORDER BY x.amount DESC), '[]'::jsonb) INTO _by_cat
  FROM (
    SELECT l.category_id, c.code, c.name, c.pl_group,
           ROUND(SUM(l.debit - l.credit), 2) AS amount
    FROM public.fin_ledger_lines l
    LEFT JOIN public.fin_categories c ON c.id = l.category_id
    WHERE l.coa_code IN ('6000', '6900') AND l.entry_date BETWEEN _f AND _t
    GROUP BY l.category_id, c.code, c.name, c.pl_group
    HAVING SUM(l.debit - l.credit) <> 0
  ) x;

  RETURN jsonb_build_object(
    'from', _from, 'to', _to,
    'gross_sales', ROUND(r.gross_sales, 2),
    'operating_income', ROUND(r.operating_income, 2),
    'total_revenue', ROUND(_total_revenue, 2),
    'discounts', ROUND(r.discounts, 2),
    'returns', ROUND(r.returns, 2),
    'net_revenue', ROUND(_net_revenue, 2),
    'net_sales', ROUND(r.gross_sales - r.discounts - r.returns, 2),
    'cogs', ROUND(r.cogs, 2),
    'gross_profit', ROUND(_gross_profit, 2),
    'operating_expenses', ROUND(r.opex, 2),
    'operating_profit', ROUND(_operating_profit, 2),
    'other_expenses', ROUND(r.other_expenses, 2),
    'other_income', ROUND(r.other_income, 2),
    'total_expenses', ROUND(r.opex + r.other_expenses, 2),
    'net_profit', ROUND(_net_profit, 2),
    'gross_margin_pct', CASE WHEN _net_revenue <> 0 THEN ROUND(_gross_profit * 100 / _net_revenue, 2) END,
    'net_margin_pct', CASE WHEN _net_revenue <> 0 THEN ROUND(_net_profit * 100 / _net_revenue, 2) END,
    'salary_expense', ROUND(r.salary_expense, 2),
    'bills_expense', ROUND(r.bills_expense, 2),
    'salary_paid', ROUND(r.salary_paid, 2),
    'bills_paid', ROUND(r.bills_paid, 2),
    'investment', ROUND(r.investment, 2),
    'reinvestment', ROUND(r.reinvestment, 2),
    'withdrawals', ROUND(r.withdrawals, 2),
    'order_count', r.order_count,
    'items_missing_cost', _missing_cost,
    'expenses_by_category', _by_cat
  );
END $$;

CREATE OR REPLACE FUNCTION public.fin_balances_core()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _accounts jsonb;
  _unassigned numeric;
  _unassigned_methods jsonb;
BEGIN
  WITH cl AS (SELECT * FROM public.fin_counted_cash_lines())
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', a.id, 'name', a.name, 'account_type', a.account_type, 'provider', a.provider,
           'account_number', a.account_number, 'opening_balance', a.opening_balance,
           'opening_date', a.opening_date, 'is_active', a.is_active, 'notes', a.notes,
           'money_in', ROUND(COALESCE(b.money_in, 0), 2),
           'money_out', ROUND(COALESCE(b.money_out, 0), 2),
           'balance', ROUND(COALESCE(b.balance, 0), 2),
           'methods', COALESCE((SELECT jsonb_agg(m.method_key ORDER BY m.method_key)
                                FROM public.fin_payment_method_map m WHERE m.account_id = a.id), '[]'::jsonb)
         ) ORDER BY a.is_active DESC, a.account_type, a.name), '[]'::jsonb)
  INTO _accounts
  FROM public.fin_accounts a
  LEFT JOIN (
    SELECT account_id,
           SUM(debit) FILTER (WHERE txn_type <> 'opening_balance') AS money_in,
           SUM(credit) AS money_out,
           SUM(debit - credit) AS balance
    FROM cl WHERE account_id IS NOT NULL GROUP BY account_id
  ) b ON b.account_id = a.id;

  SELECT COALESCE(SUM(debit - credit), 0) INTO _unassigned
  FROM public.fin_counted_cash_lines() WHERE account_id IS NULL;

  -- Every POS payment method seen in the data, and where it is routed
  SELECT COALESCE(jsonb_agg(jsonb_build_object('method_key', k.method_key, 'account_id', m.account_id)
                            ORDER BY k.method_key), '[]'::jsonb)
  INTO _unassigned_methods
  FROM (
    SELECT public.fin_method_key(payment_method) AS method_key FROM public.payments
    UNION SELECT public.fin_method_key(payment_method) FROM public.orders
    UNION SELECT public.fin_method_key(payment_method) FROM public.purchase_orders
    UNION SELECT public.fin_method_key(refund_method) FROM public.sales_returns
    UNION SELECT method_key FROM public.fin_payment_method_map
    UNION SELECT unnest(ARRAY['cash', 'card', 'mobile'])
  ) k
  LEFT JOIN public.fin_payment_method_map m ON m.method_key = k.method_key;

  RETURN jsonb_build_object(
    'accounts', _accounts,
    'unassigned_balance', ROUND(_unassigned, 2),
    'methods', _unassigned_methods,
    'books_start_date', (SELECT books_start_date FROM public.fin_settings)
  );
END $$;

CREATE OR REPLACE FUNCTION public.fin_inventory_core(_low_stock_threshold integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _res jsonb;
  _ledger_inventory numeric;
BEGIN
  -- Costing: remaining FIFO purchase batches (the same layers the POS consumes
  -- at sale time) value the stock they cover; any stock not covered by a batch
  -- is valued at the product's weighted-average purchase cost (falling back to
  -- its cost price). Selling price is NEVER used for inventory value.
  WITH layers AS (
    SELECT product_id,
           SUM(GREATEST(COALESCE(remaining_quantity, 0), 0)) AS rem_qty,
           SUM(GREATEST(COALESCE(remaining_quantity, 0), 0) * COALESCE(total_cost, 0) / NULLIF(quantity, 0)) AS rem_value,
           SUM(COALESCE(total_cost, 0)) AS tot_cost,
           SUM(COALESCE(quantity, 0)) AS tot_qty
    FROM public.purchase_orders
    WHERE product_id IS NOT NULL AND COALESCE(quantity, 0) > 0
      AND COALESCE(status, 'Received') <> 'Cancelled'
    GROUP BY product_id
  ),
  calc AS (
    SELECT p.id, p.name, p.category, GREATEST(COALESCE(p.stock, 0), 0)::numeric AS stock,
           COALESCE(p.price, 0) AS price,
           COALESCE(l.rem_qty, 0) AS rem_qty, COALESCE(l.rem_value, 0) AS rem_value,
           COALESCE(l.tot_cost / NULLIF(l.tot_qty, 0), NULLIF(p.cost_price, 0), 0) AS wac
    FROM public.products p
    LEFT JOIN layers l ON l.product_id = p.id
  ),
  inv AS (
    SELECT c.id, c.name, c.category, c.stock, c.price,
           CASE WHEN c.stock > 0 THEN ROUND(v.val / c.stock, 2) ELSE ROUND(c.wac, 2) END AS unit_cost,
           ROUND(v.val, 2) AS cost_value,
           ROUND(c.stock * c.price, 2) AS sell_value,
           CASE WHEN f.fifo_qty = 0 THEN 'wac' WHEN f.fifo_qty < c.stock THEN 'fifo_wac' ELSE 'fifo' END AS costing
    FROM calc c
    CROSS JOIN LATERAL (SELECT LEAST(c.stock, c.rem_qty) AS fifo_qty) f
    CROSS JOIN LATERAL (
      SELECT (CASE WHEN c.rem_qty > 0 THEN c.rem_value * f.fifo_qty / c.rem_qty ELSE 0 END)
             + (c.stock - f.fifo_qty) * c.wac AS val
    ) v
  )
  SELECT jsonb_build_object(
    'total_products', COUNT(*),
    'total_stock_qty', COALESCE(SUM(stock), 0),
    'cost_value', ROUND(COALESCE(SUM(cost_value), 0), 2),
    'selling_value', ROUND(COALESCE(SUM(sell_value), 0), 2),
    'potential_gross_profit', ROUND(COALESCE(SUM(sell_value), 0) - COALESCE(SUM(cost_value), 0), 2),
    'low_stock_value', ROUND(COALESCE(SUM(cost_value) FILTER (WHERE stock > 0 AND stock <= _low_stock_threshold), 0), 2),
    'low_stock_count', COUNT(*) FILTER (WHERE stock > 0 AND stock <= _low_stock_threshold),
    'out_of_stock_count', COUNT(*) FILTER (WHERE stock = 0),
    'missing_cost_count', COUNT(*) FILTER (WHERE stock > 0 AND unit_cost <= 0),
    'low_stock_threshold', _low_stock_threshold,
    'products', COALESCE(jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'category', category, 'stock', stock, 'price', price,
        'unit_cost', unit_cost, 'cost_value', cost_value, 'sell_value', sell_value,
        'potential_profit', ROUND(sell_value - cost_value, 2), 'costing', costing)
      ORDER BY cost_value DESC, name), '[]'::jsonb)
  ) INTO _res
  FROM inv;

  SELECT COALESCE(SUM(debit - credit), 0) INTO _ledger_inventory
  FROM public.fin_ledger_lines WHERE coa_code = '1200';

  RETURN _res || jsonb_build_object(
    'ledger_inventory', ROUND(_ledger_inventory, 2),
    'unrecorded_adjustments', ROUND((_res->>'cost_value')::numeric - _ledger_inventory, 2)
  );
END $$;

CREATE OR REPLACE FUNCTION public.fin_position_core()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _bal jsonb := public.fin_balances_core();
  _inv jsonb := public.fin_inventory_core(5);
  _all jsonb := public.fin_pl_core(NULL, NULL);
  _cash numeric; _bank numeric; _mobile numeric; _unassigned numeric;
  _receivable numeric := 0; _unpaid_bills numeric := 0; _unpaid_salaries numeric := 0;
  _investor_owed numeric := 0;
  _assets numeric; _liabilities numeric;
  _ext_capital numeric; _reinvested numeric; _opening_equity numeric; _withdrawn numeric; _personal_exp numeric;
  _book_equity numeric;
BEGIN
  SELECT COALESCE(SUM((a->>'balance')::numeric) FILTER (WHERE a->>'account_type' = 'cash'), 0),
         COALESCE(SUM((a->>'balance')::numeric) FILTER (WHERE a->>'account_type' = 'bank'), 0),
         COALESCE(SUM((a->>'balance')::numeric) FILTER (WHERE a->>'account_type' = 'mobile'), 0)
  INTO _cash, _bank, _mobile
  FROM jsonb_array_elements(_bal->'accounts') a;
  _unassigned := (_bal->>'unassigned_balance')::numeric;

  SELECT COALESCE(SUM(due_amount), 0) INTO _receivable
  FROM public.orders
  WHERE COALESCE(due_amount, 0) > 0 AND COALESCE(status, 'Completed') NOT IN ('Refunded', 'Cancelled');

  SELECT COALESCE(SUM(amount), 0) INTO _unpaid_bills FROM public.fin_bills WHERE status = 'unpaid';
  SELECT COALESCE(SUM(amount), 0) INTO _unpaid_salaries FROM public.fin_salaries WHERE status = 'unpaid';

  BEGIN
    SELECT COALESCE(SUM(CASE WHEN type = 'Investment' THEN amount ELSE -amount END), 0)
    INTO _investor_owed FROM public.investor_transactions;
  EXCEPTION WHEN undefined_table THEN _investor_owed := 0;
  END;
  _investor_owed := GREATEST(_investor_owed, 0);

  SELECT COALESCE(SUM(amount) FILTER (WHERE category <> 'reinvestment'), 0),
         COALESCE(SUM(amount) FILTER (WHERE category = 'reinvestment'), 0)
  INTO _ext_capital, _reinvested
  FROM public.fin_investments WHERE status = 'active';
  SELECT COALESCE(SUM(opening_balance), 0) INTO _opening_equity FROM public.fin_accounts;
  SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(amount) FILTER (WHERE purpose = 'personal_expense'), 0)
  INTO _withdrawn, _personal_exp FROM public.fin_owner_withdrawals WHERE status = 'active';

  _assets := _cash + _bank + _mobile + _unassigned + _receivable + (_inv->>'cost_value')::numeric;
  _liabilities := _unpaid_bills + _unpaid_salaries + _investor_owed;
  _book_equity := _ext_capital + _opening_equity + (_all->>'net_profit')::numeric - _withdrawn;

  RETURN jsonb_build_object(
    'cash_in_hand', ROUND(_cash, 2),
    'bank_balance', ROUND(_bank, 2),
    'mobile_balance', ROUND(_mobile, 2),
    'unassigned_balance', ROUND(_unassigned, 2),
    'available_money', ROUND(_cash + _bank + _mobile + _unassigned, 2),
    'inventory_value', (_inv->>'cost_value')::numeric,
    'receivables', ROUND(_receivable, 2),
    'total_assets', ROUND(_assets, 2),
    'unpaid_bills', ROUND(_unpaid_bills, 2),
    'unpaid_salaries', ROUND(_unpaid_salaries, 2),
    'investor_payable', ROUND(_investor_owed, 2),
    'supplier_payables', 0,
    'total_liabilities', ROUND(_liabilities, 2),
    'net_worth', ROUND(_assets - _liabilities, 2),
    'equity', jsonb_build_object(
      'external_capital', ROUND(_ext_capital, 2),
      'reinvested', ROUND(_reinvested, 2),
      'capital_account', ROUND(_ext_capital + _reinvested, 2),
      'opening_balance_equity', ROUND(_opening_equity, 2),
      'net_profit_all_time', (_all->>'net_profit')::numeric,
      'retained_earnings', ROUND((_all->>'net_profit')::numeric - _reinvested, 2),
      'withdrawals', ROUND(_withdrawn, 2),
      'personal_expenses', ROUND(_personal_exp, 2),
      'owner_equity', ROUND(_book_equity, 2),
      'unreconciled_difference', ROUND((_assets - _liabilities) - _book_equity, 2)
    ),
    'inventory_missing_cost_count', (_inv->>'missing_cost_count')::integer,
    'inventory_unrecorded_adjustments', (_inv->>'unrecorded_adjustments')::numeric,
    'account_count', jsonb_array_length(_bal->'accounts'),
    'unmapped_methods', (SELECT COALESCE(jsonb_agg(m->>'method_key'), '[]'::jsonb)
                         FROM jsonb_array_elements(_bal->'methods') m WHERE m->>'account_id' IS NULL),
    'books_start_date', _bal->>'books_start_date'
  );
END $$;

CREATE OR REPLACE FUNCTION public.fin_series_core(_from date, _to date, _bucket text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _b text := CASE WHEN _bucket = 'day' THEN 'day' ELSE 'month' END;
  _f date; _t date := COALESCE(_to, public.fin_today());
  _res jsonb;
BEGIN
  _f := COALESCE(_from, (SELECT MIN(entry_date) FROM public.fin_ledger_lines), _t);
  IF _b = 'day' AND _t - _f > 400 THEN _b := 'month'; END IF;

  WITH buckets AS (
    SELECT generate_series(date_trunc(_b, _f::timestamp), date_trunc(_b, _t::timestamp),
                           ('1 ' || _b)::interval)::date AS bucket
  ),
  agg AS (
    SELECT date_trunc(_b, entry_date::timestamp)::date AS bucket,
      SUM(CASE WHEN coa_code IN ('4000', '4010', '4020') THEN credit - debit ELSE 0 END) AS net_sales,
      SUM(CASE WHEN coa_code IN ('4100', '4200') THEN credit - debit ELSE 0 END) AS other_revenue,
      SUM(CASE WHEN coa_code = '5000' THEN debit - credit ELSE 0 END) AS cogs,
      SUM(CASE WHEN coa_code IN ('6000', '6900') THEN debit - credit ELSE 0 END) AS expenses,
      SUM(CASE WHEN coa_code = '1000' AND txn_type NOT IN ('transfer', 'deposit', 'withdrawal', 'opening_balance') THEN debit ELSE 0 END) AS cash_in,
      SUM(CASE WHEN coa_code = '1000' AND txn_type NOT IN ('transfer', 'deposit', 'withdrawal', 'opening_balance') THEN credit ELSE 0 END) AS cash_out
    FROM public.fin_ledger_lines
    WHERE entry_date BETWEEN _f AND _t
    GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'bucket', b.bucket,
    'net_sales', ROUND(COALESCE(a.net_sales, 0), 2),
    'income', ROUND(COALESCE(a.net_sales, 0) + COALESCE(a.other_revenue, 0), 2),
    'cogs', ROUND(COALESCE(a.cogs, 0), 2),
    'gross_profit', ROUND(COALESCE(a.net_sales, 0) - COALESCE(a.cogs, 0), 2),
    'expenses', ROUND(COALESCE(a.expenses, 0), 2),
    'net_profit', ROUND(COALESCE(a.net_sales, 0) + COALESCE(a.other_revenue, 0) - COALESCE(a.cogs, 0) - COALESCE(a.expenses, 0), 2),
    'cash_in', ROUND(COALESCE(a.cash_in, 0), 2),
    'cash_out', ROUND(COALESCE(a.cash_out, 0), 2),
    'net_cash', ROUND(COALESCE(a.cash_in, 0) - COALESCE(a.cash_out, 0), 2)
  ) ORDER BY b.bucket), '[]'::jsonb)
  INTO _res
  FROM buckets b LEFT JOIN agg a ON a.bucket = b.bucket;

  RETURN jsonb_build_object('bucket', _b, 'series', _res);
END $$;

CREATE OR REPLACE FUNCTION public.fin_cash_flow_core(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _f date := COALESCE(_from, '-infinity'::date);
  _t date := COALESCE(_to, 'infinity'::date);
  _opening numeric; _closing numeric;
  _by_type jsonb; _by_account jsonb;
BEGIN
  SELECT COALESCE(SUM(debit - credit) FILTER (WHERE entry_date < _f), 0),
         COALESCE(SUM(debit - credit) FILTER (WHERE entry_date <= _t), 0)
  INTO _opening, _closing
  FROM public.fin_counted_cash_lines();

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'txn_type', txn_type,
           'section', CASE
             WHEN txn_type IN ('investment', 'owner_withdrawal') THEN 'financing'
             WHEN txn_type IN ('transfer', 'deposit', 'withdrawal') THEN 'internal'
             WHEN txn_type = 'opening_balance' THEN 'opening'
             ELSE 'operating' END,
           'money_in', ROUND(money_in, 2), 'money_out', ROUND(money_out, 2),
           'net', ROUND(money_in - money_out, 2)) ORDER BY txn_type), '[]'::jsonb)
  INTO _by_type
  FROM (
    SELECT txn_type, SUM(debit) AS money_in, SUM(credit) AS money_out
    FROM public.fin_counted_cash_lines()
    WHERE entry_date BETWEEN _f AND _t
    GROUP BY txn_type
  ) x;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'account_id', account_id, 'name', COALESCE(name, ''), 'account_type', account_type,
           'opening', ROUND(opening, 2), 'money_in', ROUND(money_in, 2),
           'money_out', ROUND(money_out, 2), 'closing', ROUND(opening + money_in - money_out, 2))
           ORDER BY name NULLS LAST), '[]'::jsonb)
  INTO _by_account
  FROM (
    SELECT cl.account_id, a.name, a.account_type,
           COALESCE(SUM(cl.debit - cl.credit) FILTER (WHERE cl.entry_date < _f), 0) AS opening,
           COALESCE(SUM(cl.debit) FILTER (WHERE cl.entry_date BETWEEN _f AND _t), 0) AS money_in,
           COALESCE(SUM(cl.credit) FILTER (WHERE cl.entry_date BETWEEN _f AND _t), 0) AS money_out
    FROM public.fin_counted_cash_lines() cl
    LEFT JOIN public.fin_accounts a ON a.id = cl.account_id
    WHERE cl.entry_date <= _t
    GROUP BY cl.account_id, a.name, a.account_type
  ) y;

  RETURN jsonb_build_object(
    'from', _from, 'to', _to,
    'opening', ROUND(_opening, 2), 'closing', ROUND(_closing, 2),
    'net_change', ROUND(_closing - _opening, 2),
    'by_type', _by_type, 'by_account', _by_account
  );
END $$;

-- ── 11. Public read API (owner only) ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fin_get_overview(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN jsonb_build_object(
    'position', public.fin_position_core(),
    'performance', public.fin_pl_core(_from, _to)
  );
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_profit_loss(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_pl_core(_from, _to);
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_series(_from date, _to date, _bucket text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_series_core(_from, _to, _bucket);
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_balances()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_balances_core();
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_inventory(_low_stock_threshold integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_inventory_core(GREATEST(COALESCE(_low_stock_threshold, 5), 0));
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_position()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_position_core();
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_cash_flow(_from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN public.fin_cash_flow_core(_from, _to);
END $$;

-- Paginated, filterable ledger. _cash_only limits to money-account lines.
CREATE OR REPLACE FUNCTION public.fin_get_ledger(
  _from date DEFAULT NULL, _to date DEFAULT NULL,
  _types text[] DEFAULT NULL, _account text DEFAULT NULL,
  _search text DEFAULT NULL, _cash_only boolean DEFAULT false,
  _sort text DEFAULT 'date_desc', _limit integer DEFAULT 50, _offset integer DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _lim integer := LEAST(GREATEST(COALESCE(_limit, 50), 1), 1000);
  _off integer := GREATEST(COALESCE(_offset, 0), 0);
  _q text := NULLIF(btrim(COALESCE(_search, '')), '');
  _res jsonb;
BEGIN
  PERFORM public.fin_require_owner();

  WITH f AS (
    SELECT l.*, a.name AS account_name, u.email AS created_by_email
    FROM public.fin_ledger_lines l
    LEFT JOIN public.fin_accounts a ON a.id = l.account_id
    LEFT JOIN auth.users u ON u.id = l.created_by
    WHERE l.entry_date BETWEEN COALESCE(_from, '-infinity'::date) AND COALESCE(_to, 'infinity'::date)
      AND (_types IS NULL OR cardinality(_types) = 0 OR l.txn_type = ANY(_types))
      AND (NOT COALESCE(_cash_only, false) OR l.coa_code = '1000')
      AND (_account IS NULL OR _account = ''
           OR (_account = 'unassigned' AND l.coa_code = '1000' AND l.account_id IS NULL)
           OR l.account_id::text = _account)
      AND (_q IS NULL OR l.entry_id ILIKE '%' || _q || '%' OR COALESCE(l.memo, '') ILIKE '%' || _q || '%'
           OR COALESCE(l.notes, '') ILIKE '%' || _q || '%' OR l.source_id ILIKE '%' || _q || '%')
  ),
  page AS (
    SELECT * FROM f
    ORDER BY
      CASE WHEN _sort = 'date_asc' THEN f.entry_date END ASC,
      CASE WHEN _sort = 'date_asc' THEN f.entry_ts END ASC,
      CASE WHEN _sort = 'amount_desc' THEN GREATEST(f.debit, f.credit) END DESC,
      CASE WHEN _sort = 'amount_asc' THEN GREATEST(f.debit, f.credit) END ASC,
      f.entry_date DESC, f.entry_ts DESC, f.entry_id, f.debit DESC
    LIMIT _lim OFFSET _off
  )
  SELECT jsonb_build_object(
    'total', (SELECT COUNT(*) FROM f),
    'total_debit', (SELECT ROUND(COALESCE(SUM(debit), 0), 2) FROM f),
    'total_credit', (SELECT ROUND(COALESCE(SUM(credit), 0), 2) FROM f),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'entry_id', entry_id, 'entry_ts', entry_ts, 'entry_date', entry_date, 'txn_type', txn_type,
      'source_table', source_table, 'source_id', source_id, 'memo', memo, 'coa_code', coa_code,
      'account_id', account_id, 'account_name', account_name, 'debit', debit, 'credit', credit,
      'created_by_email', created_by_email, 'notes', notes)) FROM page), '[]'::jsonb)
  ) INTO _res;

  RETURN _res;
END $$;

-- Trial balance: proves every derived entry balances (debits = credits)
CREATE OR REPLACE FUNCTION public.fin_get_trial_balance(_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _rows jsonb; _unbalanced integer; _entries integer;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT COALESCE(jsonb_agg(jsonb_build_object('coa_code', coa_code,
           'debit', ROUND(d, 2), 'credit', ROUND(c, 2), 'balance', ROUND(d - c, 2)) ORDER BY coa_code), '[]'::jsonb)
  INTO _rows
  FROM (SELECT coa_code, SUM(debit) d, SUM(credit) c FROM public.fin_ledger_lines
        WHERE entry_date <= COALESCE(_to, 'infinity'::date) GROUP BY coa_code) x;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE d <> c) INTO _entries, _unbalanced FROM (
    SELECT entry_id, SUM(debit) d, SUM(credit) c FROM public.fin_ledger_lines
    WHERE entry_date <= COALESCE(_to, 'infinity'::date) GROUP BY entry_id
  ) u;
  RETURN jsonb_build_object('accounts', _rows, 'unbalanced_entries', _unbalanced, 'entry_count', _entries);
END $$;

CREATE OR REPLACE FUNCTION public.fin_get_audit_log(_table text DEFAULT NULL, _record_id text DEFAULT NULL, _limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'occurred_at', a.occurred_at, 'actor_email', u.email,
             'table_name', a.table_name, 'record_id', a.record_id, 'action', a.action,
             'old_data', a.old_data, 'new_data', a.new_data, 'reason', a.reason) ORDER BY a.id DESC)
    FROM (SELECT * FROM public.fin_audit_log
          WHERE (_table IS NULL OR table_name = _table) AND (_record_id IS NULL OR record_id = _record_id)
          ORDER BY id DESC LIMIT LEAST(GREATEST(COALESCE(_limit, 100), 1), 500)) a
    LEFT JOIN auth.users u ON u.id = a.actor
  ), '[]'::jsonb);
END $$;

-- ── 12. Write API (owner only, atomic, idempotent) ─────────────────────────

CREATE OR REPLACE FUNCTION public.fin_require_active_account(_id uuid)
RETURNS public.fin_accounts LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _a public.fin_accounts;
BEGIN
  SELECT * INTO _a FROM public.fin_accounts WHERE id = _id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_ACCOUNT_NOT_FOUND' USING HINT = 'Account not found.';
  END IF;
  IF NOT _a.is_active THEN
    RAISE EXCEPTION 'FIN_ACCOUNT_INACTIVE' USING HINT = 'This account is inactive.';
  END IF;
  RETURN _a;
END $$;

CREATE OR REPLACE FUNCTION public.fin_require_funds(_account_id uuid, _amount numeric)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE _bal numeric;
BEGIN
  -- Serialise concurrent withdrawals from the same account
  PERFORM 1 FROM public.fin_accounts WHERE id = _account_id FOR UPDATE;
  _bal := public.fin_balance_of(_account_id);
  IF _bal < _amount THEN
    RAISE EXCEPTION 'FIN_INSUFFICIENT_FUNDS' USING HINT = format('Available balance is %s.', ROUND(_bal, 2));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fin_save_account(
  _id uuid, _name text, _account_type text, _provider text, _account_number text,
  _opening_balance numeric, _opening_date date, _notes text, _is_active boolean DEFAULT true
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _old public.fin_accounts;
BEGIN
  PERFORM public.fin_require_owner();
  IF public.fin_clean_text(_name, 80) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Account name is required.';
  END IF;
  IF _account_type NOT IN ('cash', 'bank', 'mobile') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Invalid account type.';
  END IF;
  IF COALESCE(_opening_balance, 0) < 0 OR COALESCE(_opening_balance, 0) <> round(COALESCE(_opening_balance, 0), 2) THEN
    RAISE EXCEPTION 'FIN_INVALID_AMOUNT' USING HINT = 'Opening balance must be 0 or more, with at most 2 decimals.';
  END IF;
  PERFORM public.fin_check_txn_date(COALESCE(_opening_date, public.fin_today()));

  IF _id IS NULL THEN
    INSERT INTO public.fin_accounts (name, account_type, provider, account_number, opening_balance, opening_date, notes, is_active, created_by)
    VALUES (public.fin_clean_text(_name, 80), _account_type, public.fin_clean_text(_provider, 80),
            public.fin_clean_text(_account_number, 60), COALESCE(_opening_balance, 0),
            COALESCE(_opening_date, public.fin_today()), public.fin_clean_text(_notes), true, auth.uid())
    RETURNING id INTO _rid;
  ELSE
    SELECT * INTO _old FROM public.fin_accounts WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FIN_ACCOUNT_NOT_FOUND' USING HINT = 'Account not found.'; END IF;
    IF _old.is_active AND NOT COALESCE(_is_active, true) THEN
      IF public.fin_balance_of(_id) <> 0 THEN
        RAISE EXCEPTION 'FIN_ACCOUNT_HAS_BALANCE' USING HINT = 'Move the balance to another account before deactivating.';
      END IF;
      IF EXISTS (SELECT 1 FROM public.fin_payment_method_map WHERE account_id = _id) THEN
        RAISE EXCEPTION 'FIN_ACCOUNT_MAPPED' USING HINT = 'Re-route the POS payment methods linked to this account first.';
      END IF;
    END IF;
    UPDATE public.fin_accounts SET
      name = public.fin_clean_text(_name, 80), account_type = _account_type,
      provider = public.fin_clean_text(_provider, 80), account_number = public.fin_clean_text(_account_number, 60),
      opening_balance = COALESCE(_opening_balance, 0), opening_date = COALESCE(_opening_date, _old.opening_date),
      notes = public.fin_clean_text(_notes), is_active = COALESCE(_is_active, true), updated_at = now()
    WHERE id = _id RETURNING id INTO _rid;
  END IF;
  RETURN _rid;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'FIN_DUPLICATE_NAME' USING HINT = 'An account with this name already exists.';
END $$;

CREATE OR REPLACE FUNCTION public.fin_set_method_account(_method text, _account_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _key text := public.fin_method_key(_method);
BEGIN
  PERFORM public.fin_require_owner();
  IF _account_id IS NULL THEN
    DELETE FROM public.fin_payment_method_map WHERE method_key = _key;
    RETURN;
  END IF;
  PERFORM public.fin_require_active_account(_account_id);
  INSERT INTO public.fin_payment_method_map (method_key, account_id, updated_by)
  VALUES (_key, _account_id, auth.uid())
  ON CONFLICT (method_key) DO UPDATE SET account_id = EXCLUDED.account_id, updated_at = now(), updated_by = auth.uid();
END $$;

CREATE OR REPLACE FUNCTION public.fin_set_books_start(_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_txn_date(_date);
  UPDATE public.fin_settings SET books_start_date = _date, updated_at = now(), updated_by = auth.uid() WHERE id;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_transfer(
  _transfer_type text, _from_account uuid, _to_account uuid, _amount numeric, _txn_date date,
  _description text, _reference text, _notes text, _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _from public.fin_accounts; _to public.fin_accounts;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.fin_transfers WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  IF _from_account IS NULL OR _to_account IS NULL OR _from_account = _to_account THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Choose two different accounts.';
  END IF;
  _from := public.fin_require_active_account(_from_account);
  _to := public.fin_require_active_account(_to_account);
  IF _transfer_type = 'deposit' AND NOT (_from.account_type = 'cash' AND _to.account_type <> 'cash') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'A deposit moves cash in hand into a bank or mobile account.';
  ELSIF _transfer_type = 'withdrawal' AND NOT (_from.account_type <> 'cash' AND _to.account_type = 'cash') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'A withdrawal moves money from a bank or mobile account into cash in hand.';
  ELSIF _transfer_type NOT IN ('transfer', 'deposit', 'withdrawal') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Invalid transfer type.';
  END IF;
  PERFORM public.fin_require_funds(_from_account, _amount);

  INSERT INTO public.fin_transfers (transfer_type, from_account_id, to_account_id, amount, txn_date,
                                    description, reference, notes, idempotency_key, created_by)
  VALUES (_transfer_type, _from_account, _to_account, _amount, _txn_date,
          public.fin_clean_text(_description), public.fin_clean_text(_reference, 120),
          public.fin_clean_text(_notes, 2000), _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_transfers WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_investment(
  _category text, _amount numeric, _txn_date date, _account_id uuid, _source_of_funds text,
  _description text, _notes text, _attachment_path text, _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _available numeric; _pos jsonb;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.fin_investments WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  IF _category NOT IN ('initial', 'additional', 'reinvestment', 'capital_injection', 'other') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Invalid investment category.';
  END IF;

  IF _category = 'reinvestment' THEN
    -- Reinvestment re-labels profit that is already inside the business as
    -- capital. It can never exceed the undistributed profit available.
    _pos := public.fin_position_core();
    _available := (_pos->'equity'->>'net_profit_all_time')::numeric
                - (_pos->'equity'->>'reinvested')::numeric
                - (_pos->'equity'->>'withdrawals')::numeric;
    IF _amount > _available THEN
      RAISE EXCEPTION 'FIN_REINVEST_EXCEEDS_PROFIT'
        USING HINT = format('Only %s of undistributed profit is available to reinvest.', ROUND(GREATEST(_available, 0), 2));
    END IF;
    _account_id := NULL;
  ELSE
    IF _account_id IS NULL THEN
      RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Choose the account that received the money.';
    END IF;
    PERFORM public.fin_require_active_account(_account_id);
  END IF;

  INSERT INTO public.fin_investments (category, amount, txn_date, account_id, source_of_funds, description,
                                      notes, attachment_path, idempotency_key, created_by)
  VALUES (_category, _amount, _txn_date, _account_id, public.fin_clean_text(_source_of_funds, 200),
          public.fin_clean_text(_description), public.fin_clean_text(_notes, 2000),
          public.fin_check_attachment(_attachment_path), _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_investments WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_withdrawal(
  _amount numeric, _txn_date date, _account_id uuid, _purpose text, _description text,
  _notes text, _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.fin_owner_withdrawals WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  IF _purpose NOT IN ('personal_use', 'personal_expense', 'other') THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Invalid purpose.';
  END IF;
  PERFORM public.fin_require_active_account(_account_id);
  PERFORM public.fin_require_funds(_account_id, _amount);

  INSERT INTO public.fin_owner_withdrawals (amount, txn_date, account_id, purpose, description, notes, idempotency_key, created_by)
  VALUES (_amount, _txn_date, _account_id, _purpose, public.fin_clean_text(_description),
          public.fin_clean_text(_notes, 2000), _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_owner_withdrawals WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_require_category(_id uuid, _kind text)
RETURNS public.fin_categories LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _c public.fin_categories;
BEGIN
  SELECT * INTO _c FROM public.fin_categories WHERE id = _id AND kind = _kind AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_INVALID_CATEGORY' USING HINT = 'Choose a valid category.';
  END IF;
  IF NOT _c.manual_entry THEN
    RAISE EXCEPTION 'FIN_CATEGORY_POS_ONLY' USING HINT = 'Product sales are recorded automatically from the POS.';
  END IF;
  RETURN _c;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_income(
  _category_id uuid, _amount numeric, _txn_date date, _account_id uuid, _description text,
  _notes text, _attachment_path text, _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.fin_incomes WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  PERFORM public.fin_require_category(_category_id, 'income');
  PERFORM public.fin_require_active_account(_account_id);
  IF public.fin_clean_text(_description) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Description is required.';
  END IF;

  INSERT INTO public.fin_incomes (category_id, amount, txn_date, account_id, description, notes,
                                  attachment_path, idempotency_key, created_by)
  VALUES (_category_id, _amount, _txn_date, _account_id, public.fin_clean_text(_description),
          public.fin_clean_text(_notes, 2000), public.fin_check_attachment(_attachment_path),
          _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_incomes WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_update_income(
  _id uuid, _category_id uuid, _amount numeric, _txn_date date, _account_id uuid,
  _description text, _notes text, _attachment_path text, _reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  PERFORM public.fin_require_category(_category_id, 'income');
  PERFORM public.fin_require_active_account(_account_id);
  IF public.fin_clean_text(_description) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Description is required.';
  END IF;
  PERFORM set_config('fin.reason', COALESCE(public.fin_clean_text(_reason), ''), true);
  UPDATE public.fin_incomes SET category_id = _category_id, amount = _amount, txn_date = _txn_date,
    account_id = _account_id, description = public.fin_clean_text(_description),
    notes = public.fin_clean_text(_notes, 2000), attachment_path = public.fin_check_attachment(_attachment_path),
    updated_at = now()
  WHERE id = _id AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'Record not found or already voided.';
  END IF;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_expense(
  _category_id uuid, _amount numeric, _txn_date date, _account_id uuid, _description text,
  _notes text, _attachment_path text, _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _c public.fin_categories;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.expenses WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  _c := public.fin_require_category(_category_id, 'expense');
  PERFORM public.fin_require_active_account(_account_id);
  IF public.fin_clean_text(_description) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Description is required.';
  END IF;

  INSERT INTO public.expenses (amount, category, category_id, description, expense_date, account_id,
                               notes, attachment_path, status, idempotency_key, created_by)
  VALUES (_amount, _c.name, _category_id, public.fin_clean_text(_description), _txn_date, _account_id,
          public.fin_clean_text(_notes, 2000), public.fin_check_attachment(_attachment_path), 'active',
          _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.expenses WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_update_expense(
  _id uuid, _category_id uuid, _amount numeric, _txn_date date, _account_id uuid,
  _description text, _notes text, _attachment_path text, _reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _c public.fin_categories;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  _c := public.fin_require_category(_category_id, 'expense');
  PERFORM public.fin_require_active_account(_account_id);
  IF public.fin_clean_text(_description) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Description is required.';
  END IF;
  PERFORM set_config('fin.reason', COALESCE(public.fin_clean_text(_reason), ''), true);
  UPDATE public.expenses SET category_id = _category_id, category = _c.name, amount = _amount,
    expense_date = _txn_date, account_id = _account_id, description = public.fin_clean_text(_description),
    notes = public.fin_clean_text(_notes, 2000), attachment_path = public.fin_check_attachment(_attachment_path),
    updated_at = now()
  WHERE id = _id AND COALESCE(status, 'active') = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'Record not found or already voided.';
  END IF;
  RETURN _id;
END $$;

-- Generic void (reversal) for accounting documents. History is kept.
CREATE OR REPLACE FUNCTION public.fin_void_record(_kind text, _id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _table text; _reason_clean text := public.fin_clean_text(_reason, 500); _n integer;
BEGIN
  PERFORM public.fin_require_owner();
  IF _reason_clean IS NULL OR length(_reason_clean) < 3 THEN
    RAISE EXCEPTION 'FIN_REASON_REQUIRED' USING HINT = 'A reason is required to void a record.';
  END IF;
  _table := CASE _kind
    WHEN 'income' THEN 'fin_incomes'
    WHEN 'expense' THEN 'expenses'
    WHEN 'transfer' THEN 'fin_transfers'
    WHEN 'investment' THEN 'fin_investments'
    WHEN 'withdrawal' THEN 'fin_owner_withdrawals'
    WHEN 'bill' THEN 'fin_bills'
    WHEN 'salary' THEN 'fin_salaries'
  END;
  IF _table IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Unknown record type.';
  END IF;
  PERFORM set_config('fin.reason', _reason_clean, true);
  EXECUTE format(
    'UPDATE public.%I SET status = ''void'', voided_at = now(), voided_by = auth.uid(), void_reason = $1
     WHERE id = $2 AND COALESCE(status, ''active'') <> ''void''', _table)
  USING _reason_clean, _id;
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 THEN
    RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'Record not found or already voided.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fin_save_category(_id uuid, _kind text, _name text, _pl_group text, _is_active boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _code text;
BEGIN
  PERFORM public.fin_require_owner();
  IF public.fin_clean_text(_name, 80) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Category name is required.';
  END IF;
  IF _id IS NULL THEN
    _code := 'custom_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    INSERT INTO public.fin_categories (kind, code, name, pl_group, is_system, manual_entry, sort_order)
    VALUES (_kind, _code, public.fin_clean_text(_name, 80), _pl_group, false, true, 500)
    RETURNING id INTO _rid;
  ELSE
    UPDATE public.fin_categories SET name = public.fin_clean_text(_name, 80), is_active = COALESCE(_is_active, true)
    WHERE id = _id AND NOT is_system RETURNING id INTO _rid;
    IF _rid IS NULL THEN
      RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'System categories cannot be changed.';
    END IF;
  END IF;
  RETURN _rid;
END $$;

-- Employees & salaries
CREATE OR REPLACE FUNCTION public.fin_save_employee(
  _id uuid, _name text, _designation text, _phone text, _monthly_salary numeric,
  _joined_on date, _notes text, _is_active boolean DEFAULT true
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid;
BEGIN
  PERFORM public.fin_require_owner();
  IF public.fin_clean_text(_name, 80) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Employee name is required.';
  END IF;
  IF COALESCE(_monthly_salary, 0) < 0 OR COALESCE(_monthly_salary, 0) <> round(COALESCE(_monthly_salary, 0), 2) THEN
    RAISE EXCEPTION 'FIN_INVALID_AMOUNT' USING HINT = 'Invalid salary amount.';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.fin_employees (name, designation, phone, monthly_salary, joined_on, notes, created_by)
    VALUES (public.fin_clean_text(_name, 80), public.fin_clean_text(_designation, 80), public.fin_clean_text(_phone, 30),
            COALESCE(_monthly_salary, 0), _joined_on, public.fin_clean_text(_notes, 2000), auth.uid())
    RETURNING id INTO _rid;
  ELSE
    UPDATE public.fin_employees SET name = public.fin_clean_text(_name, 80),
      designation = public.fin_clean_text(_designation, 80), phone = public.fin_clean_text(_phone, 30),
      monthly_salary = COALESCE(_monthly_salary, 0), joined_on = _joined_on,
      notes = public.fin_clean_text(_notes, 2000), is_active = COALESCE(_is_active, true), updated_at = now()
    WHERE id = _id RETURNING id INTO _rid;
    IF _rid IS NULL THEN RAISE EXCEPTION 'FIN_NOT_FOUND' USING HINT = 'Employee not found.'; END IF;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_create_salary(_employee_id uuid, _salary_month date, _amount numeric, _notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid; _m date := date_trunc('month', _salary_month)::date;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  IF _m IS NULL OR _m > date_trunc('month', public.fin_today() + 31)::date THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Invalid salary month.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fin_employees WHERE id = _employee_id AND is_active) THEN
    RAISE EXCEPTION 'FIN_NOT_FOUND' USING HINT = 'Employee not found or inactive.';
  END IF;
  INSERT INTO public.fin_salaries (employee_id, salary_month, amount, notes, created_by)
  VALUES (_employee_id, _m, _amount, public.fin_clean_text(_notes, 2000), auth.uid())
  RETURNING id INTO _rid;
  RETURN _rid;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'FIN_DUPLICATE_SALARY' USING HINT = 'A salary for this employee and month already exists.';
END $$;

-- Creates unpaid salary rows for every active employee for a month (idempotent)
CREATE OR REPLACE FUNCTION public.fin_generate_salaries(_salary_month date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m date := date_trunc('month', _salary_month)::date; _n integer;
BEGIN
  PERFORM public.fin_require_owner();
  IF _m IS NULL OR _m > date_trunc('month', public.fin_today() + 31)::date THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Invalid salary month.';
  END IF;
  INSERT INTO public.fin_salaries (employee_id, salary_month, amount, created_by)
  SELECT e.id, _m, e.monthly_salary, auth.uid()
  FROM public.fin_employees e
  WHERE e.is_active AND e.monthly_salary > 0
    AND (e.joined_on IS NULL OR date_trunc('month', e.joined_on)::date <= _m)
    AND NOT EXISTS (SELECT 1 FROM public.fin_salaries s
                    WHERE s.employee_id = e.id AND s.salary_month = _m AND s.status <> 'void')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION public.fin_pay_salary(_id uuid, _account_id uuid, _paid_date date, _reference text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _amount numeric;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_txn_date(_paid_date);
  PERFORM public.fin_require_active_account(_account_id);
  SELECT amount INTO _amount FROM public.fin_salaries WHERE id = _id AND status = 'unpaid' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_ALREADY_PAID' USING HINT = 'This salary is already paid or voided.';
  END IF;
  UPDATE public.fin_salaries SET status = 'paid', paid_date = _paid_date, account_id = _account_id,
    payment_reference = public.fin_clean_text(_reference, 120), paid_by = auth.uid()
  WHERE id = _id AND status = 'unpaid';
END $$;

-- Bills & recurring bills
CREATE OR REPLACE FUNCTION public.fin_create_bill(
  _category_id uuid, _title text, _amount numeric, _bill_date date, _due_date date,
  _attachment_path text, _notes text, _pay_now boolean, _account_id uuid, _paid_date date,
  _idempotency_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid;
BEGIN
  PERFORM public.fin_require_owner();
  SELECT id INTO _rid FROM public.fin_bills WHERE idempotency_key = _idempotency_key;
  IF _rid IS NOT NULL THEN RETURN _rid; END IF;

  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_require_category(_category_id, 'expense');
  IF public.fin_clean_text(_title, 120) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Bill type/title is required.';
  END IF;
  IF _bill_date IS NULL OR _due_date IS NULL OR _due_date < _bill_date THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Due date must be on or after the bill date.';
  END IF;
  IF COALESCE(_pay_now, false) THEN
    PERFORM public.fin_check_txn_date(_paid_date);
    PERFORM public.fin_require_active_account(_account_id);
  END IF;

  INSERT INTO public.fin_bills (category_id, title, amount, bill_date, due_date, attachment_path, notes,
                                status, paid_date, account_id, paid_by, idempotency_key, created_by)
  VALUES (_category_id, public.fin_clean_text(_title, 120), _amount, _bill_date, _due_date,
          public.fin_check_attachment(_attachment_path), public.fin_clean_text(_notes, 2000),
          CASE WHEN COALESCE(_pay_now, false) THEN 'paid' ELSE 'unpaid' END,
          CASE WHEN COALESCE(_pay_now, false) THEN _paid_date END,
          CASE WHEN COALESCE(_pay_now, false) THEN _account_id END,
          CASE WHEN COALESCE(_pay_now, false) THEN auth.uid() END,
          _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_bills WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_pay_bill(_id uuid, _account_id uuid, _paid_date date, _reference text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_txn_date(_paid_date);
  PERFORM public.fin_require_active_account(_account_id);
  PERFORM 1 FROM public.fin_bills WHERE id = _id AND status = 'unpaid' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIN_ALREADY_PAID' USING HINT = 'This bill is already paid or voided.';
  END IF;
  UPDATE public.fin_bills SET status = 'paid', paid_date = _paid_date, account_id = _account_id,
    payment_reference = public.fin_clean_text(_reference, 120), paid_by = auth.uid()
  WHERE id = _id AND status = 'unpaid';
END $$;

CREATE OR REPLACE FUNCTION public.fin_save_recurring_bill(
  _id uuid, _title text, _category_id uuid, _amount numeric, _due_day integer,
  _start_month date, _end_month date, _notes text, _is_active boolean DEFAULT true
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _rid uuid;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_require_category(_category_id, 'expense');
  IF public.fin_clean_text(_title, 80) IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Title is required.';
  END IF;
  IF _due_day IS NULL OR _due_day NOT BETWEEN 1 AND 28 THEN
    RAISE EXCEPTION 'FIN_INVALID_INPUT' USING HINT = 'Due day must be between 1 and 28.';
  END IF;
  IF _start_month IS NULL THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'Start month is required.';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.fin_recurring_bills (title, category_id, amount, due_day, start_month, end_month, notes, created_by)
    VALUES (public.fin_clean_text(_title, 80), _category_id, _amount, _due_day,
            date_trunc('month', _start_month)::date, date_trunc('month', _end_month)::date,
            public.fin_clean_text(_notes, 2000), auth.uid())
    RETURNING id INTO _rid;
  ELSE
    UPDATE public.fin_recurring_bills SET title = public.fin_clean_text(_title, 80), category_id = _category_id,
      amount = _amount, due_day = _due_day, start_month = date_trunc('month', _start_month)::date,
      end_month = date_trunc('month', _end_month)::date, notes = public.fin_clean_text(_notes, 2000),
      is_active = COALESCE(_is_active, true), updated_at = now()
    WHERE id = _id RETURNING id INTO _rid;
    IF _rid IS NULL THEN RAISE EXCEPTION 'FIN_NOT_FOUND' USING HINT = 'Recurring bill not found.'; END IF;
  END IF;
  RETURN _rid;
END $$;

-- Generates unpaid bills for every active template up to the given month.
-- Each (template, month) is generated at most once ever (voided ones stay voided).
CREATE OR REPLACE FUNCTION public.fin_generate_recurring_bills(_through_month date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _through date := date_trunc('month', COALESCE(_through_month, public.fin_today()))::date; _n integer;
BEGIN
  PERFORM public.fin_require_owner();
  IF _through > date_trunc('month', public.fin_today() + 31)::date THEN
    RAISE EXCEPTION 'FIN_INVALID_DATE' USING HINT = 'You can generate at most one month ahead.';
  END IF;
  INSERT INTO public.fin_bills (category_id, title, amount, bill_date, due_date, recurring_id, period_month, notes, created_by)
  SELECT r.category_id, r.title, r.amount, m.month, m.month + (r.due_day - 1), r.id, m.month, r.notes, auth.uid()
  FROM public.fin_recurring_bills r
  CROSS JOIN LATERAL (
    SELECT generate_series(r.start_month, LEAST(_through, COALESCE(r.end_month, _through)), interval '1 month')::date AS month
  ) m
  WHERE r.is_active
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- ── 13. Keep existing POS functions consistent with the accounting rules ────

-- Dashboard quick "Add Expense": owner only; mapped to a category and paid
-- from the account routed to the "cash" payment method (if configured).
CREATE OR REPLACE FUNCTION public.add_expense(
  _amount numeric, _category text, _description text, _expense_date date
) RETURNS void AS $$
DECLARE _cat uuid; _acct uuid;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(round(_amount, 2));
  SELECT id INTO _cat FROM public.fin_categories
  WHERE kind = 'expense' AND (code = lower(btrim(_category)) OR lower(name) = lower(btrim(_category))) LIMIT 1;
  SELECT account_id INTO _acct FROM public.fin_payment_method_map WHERE method_key = 'cash';
  INSERT INTO public.expenses (amount, category, category_id, description, expense_date, account_id, status, created_by)
  VALUES (round(_amount, 2), _category, _cat, _description, _expense_date, _acct, 'active', auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Existing dashboard summary: exclude voided expenses and include accrued
-- bills & salaries so the dashboard's net profit matches the accounting P&L.
CREATE OR REPLACE FUNCTION public.get_summary(_date_from timestamptz, _date_to timestamptz)
RETURNS json AS $$
DECLARE
  _gross_sales numeric := 0;
  _gross_cogs numeric := 0;
  _returns_selling_value numeric := 0;
  _returns_cost_value numeric := 0;
  _net_sales numeric := 0;
  _cogs numeric := 0;
  _gross_profit numeric := 0;
  _total_expenses numeric := 0;
  _net_profit numeric := 0;
  _net_purchases numeric := 0;
  _outstanding_dues numeric := 0;
  _d_from date := (_date_from AT TIME ZONE 'UTC')::date;
  _d_to date := (_date_to AT TIME ZONE 'UTC')::date;
BEGIN
  SELECT COALESCE(SUM(
    CASE
      WHEN o.grand_total IS NOT NULL AND (o.grand_total > 0 OR o.subtotal > 0) THEN o.grand_total
      ELSE COALESCE(o.total_amount, 0)
    END
  ), 0)
  INTO _gross_sales
  FROM public.orders o
  WHERE o.created_at >= _date_from
    AND o.created_at <= _date_to
    AND COALESCE(o.status, 'Completed') <> 'Cancelled';

  SELECT COALESCE(SUM(oi.unit_cost_price * oi.quantity), 0)
  INTO _gross_cogs
  FROM public.orders o
  JOIN public.order_items oi ON o.id = oi.order_id
  WHERE o.created_at >= _date_from
    AND o.created_at <= _date_to
    AND COALESCE(o.status, 'Completed') <> 'Cancelled';

  SELECT COALESCE(SUM(sr.refund_amount), 0)
  INTO _returns_selling_value
  FROM public.sales_returns sr
  WHERE sr.created_at >= _date_from AND sr.created_at <= _date_to;

  IF _returns_selling_value = 0 THEN
    SELECT COALESCE(SUM(
      CASE
        WHEN oi.net_amount > 0 AND oi.quantity > 0 THEN (oi.net_amount / oi.quantity) * r.quantity_returned
        ELSE oi.unit_selling_price * r.quantity_returned
      END
    ), 0)
    INTO _returns_selling_value
    FROM public.returns r
    JOIN public.order_items oi ON r.order_item_id = oi.id
    WHERE r.returned_at >= _date_from AND r.returned_at <= _date_to;
  END IF;

  SELECT COALESCE(SUM(oi.unit_cost_price * r.quantity_returned), 0)
  INTO _returns_cost_value
  FROM public.returns r
  JOIN public.order_items oi ON r.order_item_id = oi.id
  WHERE r.returned_at >= _date_from AND r.returned_at <= _date_to;

  _net_sales := _gross_sales - _returns_selling_value;
  _cogs := GREATEST(0, _gross_cogs - _returns_cost_value);
  _gross_profit := _net_sales - _cogs;

  SELECT COALESCE(SUM(amount), 0)
  INTO _total_expenses
  FROM public.expenses
  WHERE expense_date >= _d_from AND expense_date <= _d_to
    AND COALESCE(status, 'active') = 'active';

  _total_expenses := _total_expenses
    + COALESCE((SELECT SUM(amount) FROM public.fin_bills
                WHERE status <> 'void' AND bill_date BETWEEN _d_from AND _d_to), 0)
    + COALESCE((SELECT SUM(amount) FROM public.fin_salaries
                WHERE status <> 'void' AND salary_month BETWEEN _d_from AND _d_to), 0);

  _net_profit := _gross_profit - _total_expenses;

  SELECT COALESCE(SUM(total_cost), 0)
  INTO _net_purchases
  FROM public.purchase_orders
  WHERE created_at >= _date_from AND created_at <= _date_to;

  SELECT COALESCE(SUM(o.due_amount), 0)
  INTO _outstanding_dues
  FROM public.orders o
  WHERE COALESCE(o.due_amount, 0) > 0
    AND COALESCE(o.status, 'Completed') NOT IN ('Refunded', 'Cancelled');

  RETURN json_build_object(
    'gross_sales', ROUND(_gross_sales, 2),
    'returns_selling_value', ROUND(_returns_selling_value, 2),
    'returns_cost_value', ROUND(_returns_cost_value, 2),
    'net_sales', ROUND(_net_sales, 2),
    'cogs', ROUND(_cogs, 2),
    'gross_profit', ROUND(_gross_profit, 2),
    'total_expenses', ROUND(_total_expenses, 2),
    'net_profit', ROUND(_net_profit, 2),
    'net_purchases', ROUND(_net_purchases, 2),
    'outstanding_dues', ROUND(_outstanding_dues, 2)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ── 14. Seed a default "Cash in Hand" account routed to POS cash ───────────
DO $$
DECLARE _id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_accounts) THEN
    INSERT INTO public.fin_accounts (name, account_type, opening_balance, opening_date)
    VALUES ('Cash in Hand', 'cash', 0, public.fin_today())
    RETURNING id INTO _id;
    INSERT INTO public.fin_payment_method_map (method_key, account_id) VALUES ('cash', _id)
    ON CONFLICT (method_key) DO NOTHING;
  END IF;
END $$;

-- ── 15. Function privileges ─────────────────────────────────────────────────
-- Internal helpers/cores: not callable by API roles at all.
DO $$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY[
    'fin_counted_cash_lines()', 'fin_balance_of(uuid)', 'fin_pl_core(date, date)', 'fin_balances_core()',
    'fin_inventory_core(integer)', 'fin_position_core()', 'fin_series_core(date, date, text)',
    'fin_cash_flow_core(date, date)', 'fin_require_active_account(uuid)', 'fin_require_funds(uuid, numeric)',
    'fin_require_category(uuid, text)', 'fin_audit_write(text, text, jsonb, jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', _f);
  END LOOP;

  -- Owner-checked API: callable by signed-in users (the owner check is inside)
  FOREACH _f IN ARRAY ARRAY[
    'fin_get_overview(date, date)', 'fin_get_profit_loss(date, date)', 'fin_get_series(date, date, text)',
    'fin_get_balances()', 'fin_get_inventory(integer)', 'fin_get_position()', 'fin_get_cash_flow(date, date)',
    'fin_get_ledger(date, date, text[], text, text, boolean, text, integer, integer)',
    'fin_get_trial_balance(date)', 'fin_get_audit_log(text, text, integer)',
    'fin_save_account(uuid, text, text, text, text, numeric, date, text, boolean)',
    'fin_set_method_account(text, uuid)', 'fin_set_books_start(date)',
    'fin_create_transfer(text, uuid, uuid, numeric, date, text, text, text, text)',
    'fin_create_investment(text, numeric, date, uuid, text, text, text, text, text)',
    'fin_create_withdrawal(numeric, date, uuid, text, text, text, text)',
    'fin_create_income(uuid, numeric, date, uuid, text, text, text, text)',
    'fin_update_income(uuid, uuid, numeric, date, uuid, text, text, text, text)',
    'fin_create_expense(uuid, numeric, date, uuid, text, text, text, text)',
    'fin_update_expense(uuid, uuid, numeric, date, uuid, text, text, text, text)',
    'fin_void_record(text, uuid, text)', 'fin_save_category(uuid, text, text, text, boolean)',
    'fin_save_employee(uuid, text, text, text, numeric, date, text, boolean)',
    'fin_create_salary(uuid, date, numeric, text)', 'fin_generate_salaries(date)',
    'fin_pay_salary(uuid, uuid, date, text)',
    'fin_create_bill(uuid, text, numeric, date, date, text, text, boolean, uuid, date, text)',
    'fin_pay_bill(uuid, uuid, date, text)',
    'fin_save_recurring_bill(uuid, text, uuid, numeric, integer, date, date, text, boolean)',
    'fin_generate_recurring_bills(date)', 'add_expense(numeric, text, text, date)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', _f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', _f);
  END LOOP;
END $$;
