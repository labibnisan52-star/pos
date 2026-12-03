-- ============================================================================
-- 18_fix_delete_sale.sql — makes "Delete sale" (History page) work.
-- Run this ONCE in the Supabase SQL Editor (safe to re-run).
--
-- Why: 16_delete_sale.sql read sales_returns.quantity / order_item_id and the
-- due_payments table. Those were never created by any migration (the Returns
-- page records per-item returns in public.returns), so the function failed on
-- every call. The API then fell back to plain deletes, which row-level
-- security silently blocked — the sale "deleted" and then reappeared.
--
-- This version only touches tables/columns the POS actually writes, runs as
-- one transaction, and restores stock correctly:
--   restored stock = (sold qty − already returned qty) × variant multiplier
-- (returned units were already restocked — or written off — by the return).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_pos_sale(_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _item record;
  _returned numeric;
  _mult numeric;
  _restore numeric;
  _restored integer := 0;
  _deleted integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found: %', _order_id;
  END IF;

  FOR _item IN
    SELECT id, product_id, variant_id, quantity
    FROM public.order_items
    WHERE order_id = _order_id
  LOOP
    SELECT COALESCE(SUM(r.quantity_returned), 0) INTO _returned
    FROM public.returns r
    WHERE r.order_item_id = _item.id;

    _mult := NULL;
    IF _item.variant_id IS NOT NULL THEN
      SELECT pv.stock_multiplier INTO _mult
      FROM public.product_variants pv
      WHERE pv.id = _item.variant_id;
    END IF;
    _mult := COALESCE(_mult, 1);

    _restore := GREATEST(0, COALESCE(_item.quantity, 0) - COALESCE(_returned, 0)) * _mult;

    IF _restore > 0 AND _item.product_id IS NOT NULL THEN
      UPDATE public.products SET stock = COALESCE(stock, 0) + _restore WHERE id = _item.product_id;
      IF FOUND THEN
        _restored := _restored + 1;
      END IF;
    END IF;
  END LOOP;

  -- Dependent rows (children first)
  DELETE FROM public.returns
  WHERE order_item_id IN (SELECT id FROM public.order_items WHERE order_id = _order_id);
  DELETE FROM public.sales_returns WHERE order_id = _order_id;
  DELETE FROM public.payments WHERE order_id = _order_id;

  -- Optional legacy table: only if it exists and has an order_id column
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'due_payments' AND column_name = 'order_id'
  ) THEN
    EXECUTE 'DELETE FROM public.due_payments WHERE order_id = $1' USING _order_id;
  END IF;

  DELETE FROM public.order_items WHERE order_id = _order_id;
  DELETE FROM public.orders WHERE id = _order_id;
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  IF _deleted = 0 THEN
    RAISE EXCEPTION 'Order not found: %', _order_id;
  END IF;

  RETURN jsonb_build_object('deleted_order_id', _order_id, 'restored_items', _restored);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_pos_sale(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_pos_sale(uuid) TO authenticated, service_role;
