-- ============================================================================
-- 20_sales_return_v2.sql — correct sales returns.
-- Run ONCE in the Supabase SQL Editor after 17 (safe to re-run).
--
-- Fixes:
--   1. Unpaid / partly paid orders: the returned value first cancels what the
--      customer still owes; only the rest is paid back as cash.
--   2. A partial return no longer marks the whole order "Refunded": the order
--      stays active (its remaining items can be returned later and any due can
--      still be collected). It becomes "Refunded" only when every unit is back.
--   3. Restocking puts back the right quantity for pack variants (× multiplier).
--   4. Profit: a returned item's cost is only recovered when it goes back into
--      stock (damaged / written-off items stay a cost) — on the dashboard too.
--   5. The whole return is ONE database transaction: either everything is saved
--      or nothing is, and errors reach the screen.
-- ============================================================================

ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS due_reduced numeric NOT NULL DEFAULT 0;
ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS items_value numeric;
ALTER TABLE public.sales_returns ADD COLUMN IF NOT EXISTS restocking_fee numeric NOT NULL DEFAULT 0;
ALTER TABLE public.returns ADD COLUMN IF NOT EXISTS restocked boolean;
ALTER TABLE public.returns ADD COLUMN IF NOT EXISTS refund_value numeric;

-- _items: [{"order_item_id": "...", "quantity": 1}, ...]
CREATE OR REPLACE FUNCTION public.process_sales_return(
  _order_id uuid,
  _items jsonb,
  _refund_method text DEFAULT 'Cash',
  _reason text DEFAULT '',
  _notes text DEFAULT '',
  _restock boolean DEFAULT true,
  _restocking_fee numeric DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _order public.orders%ROWTYPE;
  _req jsonb;
  _oi record;
  _qty integer;
  _already integer;
  _order_subtotal numeric;
  _order_discount numeric;
  _line numeric;
  _net_line numeric;
  _value numeric;
  _mult numeric;
  _items_value numeric := 0;
  _units integer := 0;
  _fee numeric;
  _credit numeric;
  _due numeric;
  _due_reduced numeric;
  _cash numeric;
  _new_due numeric;
  _paid numeric;
  _all_back boolean;
  _return_id uuid;
  _status text;
  _lines jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501';
  END IF;
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Select at least one item to return.';
  END IF;

  SELECT * INTO _order FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF COALESCE(_order.status, 'Completed') = 'Cancelled' THEN
    RAISE EXCEPTION 'This order was cancelled.';
  END IF;
  IF COALESCE(_order.status, 'Completed') = 'Refunded' THEN
    RAISE EXCEPTION 'Everything in this order has already been returned.';
  END IF;

  -- Order-level numbers for legacy items without a saved net amount
  SELECT COALESCE(SUM(COALESCE(NULLIF(line_total, 0), price * quantity)), 0) INTO _order_subtotal
  FROM public.order_items WHERE order_id = _order_id;
  _order_discount := CASE WHEN COALESCE(_order.discount_amount, 0) > 0 THEN _order.discount_amount
                          ELSE COALESCE(_order.discount, 0) END;

  FOR _req IN SELECT * FROM jsonb_array_elements(_items)
  LOOP
    _qty := (_req->>'quantity')::integer;
    SELECT * INTO _oi FROM public.order_items
    WHERE id = (_req->>'order_item_id')::uuid AND order_id = _order_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An item does not belong to this order.';
    END IF;

    SELECT COALESCE(SUM(quantity_returned), 0) INTO _already FROM public.returns WHERE order_item_id = _oi.id;
    IF _qty IS NULL OR _qty < 1 OR _qty > COALESCE(_oi.quantity, 0) - _already THEN
      RAISE EXCEPTION 'Only % of this item can still be returned.', GREATEST(COALESCE(_oi.quantity, 0) - _already, 0);
    END IF;

    -- What the customer actually paid for this line (after its share of the discount)
    _line := COALESCE(NULLIF(_oi.line_total, 0), _oi.price * _oi.quantity, 0);
    _net_line := CASE
      WHEN COALESCE(_oi.net_amount, 0) > 0 THEN _oi.net_amount
      WHEN _order_subtotal > 0 THEN _line - ROUND(_order_discount * _line / _order_subtotal, 2)
      ELSE _line
    END;
    _value := ROUND(GREATEST(_net_line, 0) * _qty / GREATEST(_oi.quantity, 1), 2);

    _mult := 1;
    IF _oi.variant_id IS NOT NULL THEN
      SELECT COALESCE(stock_multiplier, 1) INTO _mult FROM public.product_variants WHERE id = _oi.variant_id;
      _mult := COALESCE(_mult, 1);
    END IF;

    INSERT INTO public.returns (order_item_id, quantity_returned, reason, created_by, restocked, refund_value)
    VALUES (_oi.id, _qty, NULLIF(btrim(COALESCE(_reason, '')), ''), auth.uid(), COALESCE(_restock, true), _value);

    IF COALESCE(_restock, true) AND _oi.product_id IS NOT NULL THEN
      UPDATE public.products SET stock = COALESCE(stock, 0) + _qty * _mult WHERE id = _oi.product_id;
    END IF;

    _items_value := _items_value + _value;
    _units := _units + _qty;
    _lines := _lines || jsonb_build_array(jsonb_build_object('order_item_id', _oi.id, 'quantity', _qty, 'value', _value));
  END LOOP;

  -- Restocking fee (never more than the value returned)
  _fee := LEAST(GREATEST(ROUND(COALESCE(_restocking_fee, 0), 2), 0), _items_value);
  _credit := _items_value - _fee;

  -- Cancel what the customer still owes first, refund the rest in cash
  _due := GREATEST(COALESCE(_order.due_amount, 0), 0);
  _due_reduced := LEAST(_due, _credit);
  _cash := _credit - _due_reduced;
  _new_due := _due - _due_reduced;
  _paid := COALESCE(_order.paid_amount, 0);

  SELECT NOT EXISTS (
    SELECT 1 FROM public.order_items oi
    WHERE oi.order_id = _order_id
      AND COALESCE(oi.quantity, 0) > (SELECT COALESCE(SUM(r.quantity_returned), 0) FROM public.returns r WHERE r.order_item_id = oi.id)
  ) INTO _all_back;

  _status := CASE WHEN _all_back THEN 'Refunded' ELSE COALESCE(_order.status, 'Completed') END;

  UPDATE public.orders SET
    due_amount = _new_due,
    payment_status = CASE WHEN _new_due <= 0 THEN 'Paid' WHEN _paid > 0 THEN 'Partial' ELSE 'Unpaid' END,
    status = _status
  WHERE id = _order_id;

  INSERT INTO public.sales_returns (order_id, customer_name, customer_mobile, refund_amount, refund_method,
                                    reason, notes, restocked, item_count, due_reduced, items_value, restocking_fee)
  VALUES (_order_id, COALESCE(NULLIF(_order.customer_name, ''), 'Walk-in Customer'), COALESCE(_order.customer_mobile, ''),
          _cash, COALESCE(NULLIF(btrim(_refund_method), ''), 'Cash'), COALESCE(_reason, ''), COALESCE(_notes, ''),
          COALESCE(_restock, true), _units, _due_reduced, _items_value, _fee)
  RETURNING id INTO _return_id;

  RETURN jsonb_build_object(
    'return_id', _return_id,
    'items_value', _items_value,
    'restocking_fee', _fee,
    'due_reduced', _due_reduced,
    'cash_refund', _cash,
    'new_due', _new_due,
    'order_status', _status,
    'units', _units,
    'lines', _lines
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_sales_return(uuid, jsonb, text, text, text, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_sales_return(uuid, jsonb, text, text, text, boolean, numeric) TO authenticated, service_role;

-- ── Ledger: a return now credits cash (refunded) AND receivable (due cancelled);
--    returned cost goes back to inventory only for restocked items.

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
  -- Customer return: Dr Sales returns; Cr Cash/Bank (cash refunded) and Cr Receivable (due cancelled)
  SELECT 'RET-' || sr.id::text, sr.created_at, public.fin_local_date(sr.created_at),
         'sales_return', 'sales_returns', sr.id::text, sr.customer_name, l.coa, l.acct, NULL::uuid,
         l.dr, l.cr, NULL::uuid, sr.reason
  FROM public.sales_returns sr
  LEFT JOIN public.fin_payment_method_map m ON m.method_key = public.fin_method_key(sr.refund_method)
  CROSS JOIN LATERAL (VALUES ('4020', NULL::uuid, ROUND(COALESCE(sr.refund_amount, 0) + COALESCE(sr.due_reduced, 0), 2), 0::numeric),
                             ('1000', m.account_id, 0::numeric, ROUND(COALESCE(sr.refund_amount, 0), 2)),
                             ('1100', NULL::uuid, 0::numeric, ROUND(COALESCE(sr.due_reduced, 0), 2))) l(coa, acct, dr, cr)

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
  WHERE COALESCE(r.restocked,
                 (SELECT bool_and(COALESCE(sr.restocked, true))
                  FROM public.sales_returns sr WHERE sr.order_id = oi.order_id),
                 true)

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
REVOKE ALL ON public.fin_ledger_lines FROM PUBLIC, anon, authenticated;

-- ── Dashboard summary: returns include cancelled dues; cost recovered only when restocked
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

  SELECT COALESCE(SUM(COALESCE(sr.refund_amount, 0) + COALESCE(sr.due_reduced, 0)), 0)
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

  -- Only items put back in stock recover their cost; damaged/written-off ones stay a cost
  SELECT COALESCE(SUM(oi.unit_cost_price * r.quantity_returned), 0)
  INTO _returns_cost_value
  FROM public.returns r
  JOIN public.order_items oi ON r.order_item_id = oi.id
  WHERE r.returned_at >= _date_from AND r.returned_at <= _date_to
    AND COALESCE(r.restocked,
                 (SELECT bool_and(COALESCE(sr.restocked, true)) FROM public.sales_returns sr WHERE sr.order_id = oi.order_id),
                 true);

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
