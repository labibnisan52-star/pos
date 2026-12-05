-- ============================================================================
-- 23_variant_stock.sql — stock for each variant (size / colour / model).
-- Run ONCE in the Supabase SQL Editor (after 18 and 20). Safe to re-run.
--
--   * product_variants.stock: NULL = not tracked (older variants keep working)
--   * A sale of a variant takes its quantity off that variant's stock
--   * A restocked return puts it back
--   * Deleting a sale gives back the units that were not returned
--
-- The product's own stock is unchanged: it stays the total of all variants,
-- and the POS still checks and deducts it exactly as before.
-- ============================================================================

BEGIN;

ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS stock integer;

-- ── Sale: take the sold quantity off the variant ───────────────────────────
CREATE OR REPLACE FUNCTION public.variant_stock_on_sale()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.variant_id IS NOT NULL AND COALESCE(NEW.quantity, 0) > 0 THEN
    UPDATE public.product_variants
    SET stock = GREATEST(stock - NEW.quantity, 0)
    WHERE id = NEW.variant_id AND stock IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_variant_stock_on_sale ON public.order_items;
CREATE TRIGGER trg_variant_stock_on_sale
AFTER INSERT ON public.order_items
FOR EACH ROW EXECUTE FUNCTION public.variant_stock_on_sale();

-- ── Return: put restocked units back on the variant ────────────────────────
CREATE OR REPLACE FUNCTION public.variant_stock_on_return()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.restocked, true) AND COALESCE(NEW.quantity_returned, 0) > 0 THEN
    UPDATE public.product_variants pv
    SET stock = pv.stock + NEW.quantity_returned
    FROM public.order_items oi
    WHERE oi.id = NEW.order_item_id
      AND pv.id = oi.variant_id
      AND pv.stock IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_variant_stock_on_return ON public.returns;
CREATE TRIGGER trg_variant_stock_on_return
AFTER INSERT ON public.returns
FOR EACH ROW EXECUTE FUNCTION public.variant_stock_on_return();

REVOKE ALL ON FUNCTION public.variant_stock_on_sale() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.variant_stock_on_return() FROM PUBLIC, anon, authenticated;

-- ── Delete sale: same as 18, plus variant stock ────────────────────────────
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

    -- Per-variant stock (23): give back the units that were never returned
    IF _item.variant_id IS NOT NULL THEN
      UPDATE public.product_variants
      SET stock = stock + GREATEST(0, COALESCE(_item.quantity, 0) - COALESCE(_returned, 0))
      WHERE id = _item.variant_id AND stock IS NOT NULL;
    END IF;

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

COMMIT;

NOTIFY pgrst, 'reload schema';
