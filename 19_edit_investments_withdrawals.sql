-- ============================================================================
-- 19_edit_investments_withdrawals.sql — "Edit" for investments, reinvestments
-- and owner withdrawals on the Accounts page.
-- Run this ONCE in the Supabase SQL Editor after 17_accounting_module.sql
-- (safe to re-run).
--
-- Edits are atomic, owner-only, and recorded in fin_audit_log with the old
-- and new values plus the reason. The same rules as when creating apply:
--   * a withdrawal can never take more than the account holds
--   * a reinvestment can never exceed the undistributed profit
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fin_update_investment(
  _id uuid, _amount numeric, _txn_date date, _account_id uuid,
  _source_of_funds text, _description text, _notes text, _reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _old public.fin_investments; _pos jsonb; _available numeric;
BEGIN
  PERFORM public.fin_require_owner();
  PERFORM public.fin_check_amount(_amount);
  PERFORM public.fin_check_txn_date(_txn_date);

  SELECT * INTO _old FROM public.fin_investments WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _old.status <> 'active' THEN
    RAISE EXCEPTION 'FIN_NOT_EDITABLE' USING HINT = 'Record not found or already removed.';
  END IF;

  IF _old.category = 'reinvestment' THEN
    -- This row is already counted as reinvested, so add it back before checking
    _pos := public.fin_position_core();
    _available := (_pos->'equity'->>'net_profit_all_time')::numeric
                - (_pos->'equity'->>'reinvested')::numeric
                - (_pos->'equity'->>'withdrawals')::numeric
                + _old.amount;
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

  PERFORM set_config('fin.reason', COALESCE(public.fin_clean_text(_reason), ''), true);
  UPDATE public.fin_investments SET
    amount = _amount,
    txn_date = _txn_date,
    account_id = _account_id,
    source_of_funds = public.fin_clean_text(_source_of_funds, 200),
    description = public.fin_clean_text(_description),
    notes = public.fin_clean_text(_notes, 2000)
  WHERE id = _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.fin_update_withdrawal(
  _id uuid, _amount numeric, _txn_date date, _account_id uuid,
  _description text, _notes text, _reason text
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
    notes = public.fin_clean_text(_notes, 2000)
  WHERE id = _id;
  RETURN _id;
END $$;

REVOKE ALL ON FUNCTION public.fin_update_investment(uuid, numeric, date, uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fin_update_withdrawal(uuid, numeric, date, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fin_update_investment(uuid, numeric, date, uuid, text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fin_update_withdrawal(uuid, numeric, date, uuid, text, text, text) TO authenticated, service_role;
