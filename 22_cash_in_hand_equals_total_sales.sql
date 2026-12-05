-- ============================================================================
-- 22_cash_in_hand_equals_total_sales.sql — ONE-TIME adjustment.
--
-- Makes the "Cash in Hand" balance equal to total sales (all time, after
-- discounts and returns) RIGHT NOW, by setting its opening balance.
--
-- After this, Cash in Hand moves normally again: new sales and customer
-- payments add to it; purchases, expenses, withdrawals and refunds cut it.
--
-- Run in the Supabase SQL Editor:
--   STEP 1 — run only the PREVIEW query and check the numbers.
--   STEP 2 — run the APPLY block.
-- Running STEP 2 again later re-syncs Cash in Hand to total sales at that time.
-- ============================================================================

-- ── STEP 1: PREVIEW (changes nothing) ───────────────────────────────────────
WITH acct AS (
  SELECT id, opening_balance FROM public.fin_accounts
  WHERE lower(btrim(name)) = 'cash in hand' LIMIT 1
),
sales AS (
  SELECT ROUND(COALESCE(SUM(credit - debit), 0), 2) AS total_sales
  FROM public.fin_ledger_lines WHERE coa_code IN ('4000', '4010', '4020')
)
SELECT
  sales.total_sales                                         AS total_sales_target,
  public.fin_balance_of(acct.id)                            AS cash_in_hand_now,
  acct.opening_balance                                      AS opening_balance_now,
  sales.total_sales - (public.fin_balance_of(acct.id) - acct.opening_balance) AS new_opening_balance
FROM acct, sales;


-- ── STEP 2: APPLY ───────────────────────────────────────────────────────────
DO $$
DECLARE
  _id uuid; _open numeric; _target numeric; _new_open numeric;
BEGIN
  SELECT id, opening_balance INTO _id, _open FROM public.fin_accounts
  WHERE lower(btrim(name)) = 'cash in hand' LIMIT 1 FOR UPDATE;
  IF _id IS NULL THEN RAISE EXCEPTION 'No account named "Cash in Hand" found.'; END IF;

  SELECT ROUND(COALESCE(SUM(credit - debit), 0), 2) INTO _target
  FROM public.fin_ledger_lines WHERE coa_code IN ('4000', '4010', '4020');

  -- balance = opening + everything else  →  new opening = target − everything else
  _new_open := _target - (public.fin_balance_of(_id) - _open);
  IF _new_open < 0 THEN
    RAISE EXCEPTION 'Cannot do this: purchases/expenses already exceed total sales by %. Record the missing investment first.', -_new_open;
  END IF;

  UPDATE public.fin_accounts
  SET opening_balance = _new_open,
      notes = concat_ws(E'\n', NULLIF(notes, ''), format('Opening set on %s so Cash in Hand = total sales (%s).', public.fin_today(), _target)),
      updated_at = now()
  WHERE id = _id;

  RAISE NOTICE 'Cash in Hand is now % (total sales). Opening balance % -> %.', public.fin_balance_of(_id), _open, _new_open;
END $$;
