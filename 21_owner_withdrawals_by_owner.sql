-- ============================================================================
-- 21_owner_withdrawals_by_owner.sql — record WHICH owner took money out.
--
-- Run once in the Supabase SQL Editor (after 17, 18, 19 and 20).
--
--   * fin_owner_withdrawals gets an owner_name column
--   * fin_create_withdrawal / fin_update_withdrawal accept _owner_name
--     (default NULL, so older callers keep working)
--   * Old rows keep owner_name = NULL; the app shows them under "Me (owner)"
--
-- Accounting is unchanged: a withdrawal is still Dr 3100 Owner drawings /
-- Cr Cash-Bank. The name only tells you whose drawing it was.
-- ============================================================================

BEGIN;

ALTER TABLE public.fin_owner_withdrawals ADD COLUMN IF NOT EXISTS owner_name text;
CREATE INDEX IF NOT EXISTS fin_withdrawals_owner_idx ON public.fin_owner_withdrawals (lower(owner_name));

-- Replace the old signatures so PostgREST never sees two overloads.
DROP FUNCTION IF EXISTS public.fin_create_withdrawal(numeric, date, uuid, text, text, text, text);
DROP FUNCTION IF EXISTS public.fin_update_withdrawal(uuid, numeric, date, uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.fin_create_withdrawal(
  _amount numeric, _txn_date date, _account_id uuid, _purpose text, _description text,
  _notes text, _idempotency_key text, _owner_name text DEFAULT NULL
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

  INSERT INTO public.fin_owner_withdrawals
    (amount, txn_date, account_id, purpose, description, notes, owner_name, idempotency_key, created_by)
  VALUES (_amount, _txn_date, _account_id, _purpose, public.fin_clean_text(_description),
          public.fin_clean_text(_notes, 2000), public.fin_clean_text(_owner_name),
          _idempotency_key, auth.uid())
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO _rid;
  IF _rid IS NULL THEN
    SELECT id INTO _rid FROM public.fin_owner_withdrawals WHERE idempotency_key = _idempotency_key;
  END IF;
  RETURN _rid;
END $$;

CREATE OR REPLACE FUNCTION public.fin_update_withdrawal(
  _id uuid, _amount numeric, _txn_date date, _account_id uuid,
  _description text, _notes text, _reason text, _owner_name text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _old public.fin_owner_withdrawals; _bal numeric;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);
  PERFORM public.fin_require_active_account(_account_id);

  SELECT * INTO _old FROM public.fin_owner_withdrawals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _old.status <> 'active' THEN
    RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'Record not found or already removed.';
  END IF;

  -- Balance check, treating the current withdrawal as already given back
  PERFORM 1 FROM public.fin_accounts WHERE id = _account_id FOR UPDATE;
  _bal := public.fin_balance_of(_account_id);
  IF _account_id = _old.account_id THEN
    _bal := _bal + _old.amount;
  END IF;
  IF _bal < _amount THEN
    RAISE EXCEPTION 'FIN_INSUFFICIENT_FUNDS' USING HINT = format('Available balance is %s.', ROUND(_bal, 2));
  END IF;

  PERFORM set_config('fin.reason', COALESCE(public.fin_clean_text(_reason), ''), true);
  UPDATE public.fin_owner_withdrawals SET
    amount = _amount,
    txn_date = _txn_date,
    account_id = _account_id,
    description = public.fin_clean_text(_description),
    notes = public.fin_clean_text(_notes, 2000),
    owner_name = public.fin_clean_text(_owner_name)
  WHERE id = _id;
  RETURN _id;
END $$;

REVOKE ALL ON FUNCTION public.fin_create_withdrawal(numeric, date, uuid, text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fin_update_withdrawal(uuid, numeric, date, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_create_withdrawal(numeric, date, uuid, text, text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fin_update_withdrawal(uuid, numeric, date, uuid, text, text, text, text) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
