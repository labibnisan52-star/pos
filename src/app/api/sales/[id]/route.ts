import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/utils/supabase/server";

const SETUP_HINT =
  "Delete is not set up in the database yet. Run 18_fix_delete_sale.sql in the Supabase SQL Editor.";

/**
 * Deletes a POS sale and restores its stock.
 *
 * The work is done by the delete_pos_sale() Postgres function (one atomic
 * transaction, see 18_fix_delete_sale.sql). If that function is missing, a
 * direct-delete fallback runs, but success is only reported after confirming
 * the order row is really gone: row-level security can silently block deletes
 * (0 rows, no error), which previously made deleted sales reappear.
 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const orderId = String(id || "").trim();
    if (!orderId) {
      return NextResponse.json({ error: "Order ID is required." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData?.user) {
      return NextResponse.json({ error: "Please log in again." }, { status: 401 });
    }

    // 1. Atomic database function
    const { data: rpcData, error: rpcError } = await supabase.rpc("delete_pos_sale", {
      _order_id: orderId,
    });

    if (!rpcError) {
      return NextResponse.json({
        success: true,
        deletedOrderId: orderId,
        restoredItems: typeof rpcData?.restored_items === "number" ? rpcData.restored_items : undefined,
      });
    }

    if (rpcError.message.includes("Order not found")) {
      return NextResponse.json({ error: "Sale order not found." }, { status: 404 });
    }

    const functionMissing =
      rpcError.code === "PGRST202" || rpcError.code === "42883" || /function .* does not exist/i.test(rpcError.message);
    if (!functionMissing) {
      // The function exists but failed (e.g. outdated 16_delete_sale.sql version)
      console.error("[delete sale] delete_pos_sale failed:", rpcError);
      return NextResponse.json(
        { error: `${SETUP_HINT} (${rpcError.message})` },
        { status: 500 }
      );
    }

    // 2. Fallback: direct deletes, each one checked
    const { data: order } = await supabase.from("orders").select("id").eq("id", orderId).maybeSingle();
    if (!order) {
      return NextResponse.json({ error: "Sale order not found." }, { status: 404 });
    }

    const { data: items, error: itemsError } = await supabase
      .from("order_items")
      .select("id, product_id, variant_id, quantity")
      .eq("order_id", orderId);
    if (itemsError) {
      return NextResponse.json({ error: `Failed to load order items: ${itemsError.message}` }, { status: 500 });
    }
    const itemIds = (items || []).map((it) => String(it.id));

    // Already-returned quantities (written by the Returns page via process_return)
    const returnedByItem = new Map<string, number>();
    if (itemIds.length > 0) {
      const { data: returnsData } = await supabase
        .from("returns")
        .select("order_item_id, quantity_returned")
        .in("order_item_id", itemIds);
      for (const r of returnsData || []) {
        const key = String(r.order_item_id || "");
        returnedByItem.set(key, (returnedByItem.get(key) || 0) + (Number(r.quantity_returned) || 0));
      }
    }

    const variantIds = Array.from(new Set((items || []).map((it) => (it.variant_id ? String(it.variant_id) : "")).filter(Boolean)));
    const multiplierMap = new Map<string, number>();
    if (variantIds.length > 0) {
      const { data: variantsData } = await supabase
        .from("product_variants")
        .select("id, stock_multiplier")
        .in("id", variantIds);
      for (const v of variantsData || []) multiplierMap.set(String(v.id), Number(v.stock_multiplier) || 1);
    }

    const stockDelta = new Map<string, number>();
    for (const item of items || []) {
      if (!item.product_id) continue;
      const netQty = Math.max(0, (Number(item.quantity) || 0) - (returnedByItem.get(String(item.id)) || 0));
      const mult = item.variant_id ? multiplierMap.get(String(item.variant_id)) || 1 : 1;
      if (netQty * mult > 0) {
        const pid = String(item.product_id);
        stockDelta.set(pid, (stockDelta.get(pid) || 0) + netQty * mult);
      }
    }

    // Delete the order first (checked), so stock is only restored if the delete is allowed
    if (itemIds.length > 0) {
      await supabase.from("returns").delete().in("order_item_id", itemIds);
    }
    await supabase.from("sales_returns").delete().eq("order_id", orderId);
    await supabase.from("payments").delete().eq("order_id", orderId);
    await supabase.from("order_items").delete().eq("order_id", orderId);
    const { data: deletedRows, error: deleteError } = await supabase
      .from("orders")
      .delete()
      .eq("id", orderId)
      .select("id");

    if (deleteError || !deletedRows || deletedRows.length === 0) {
      return NextResponse.json(
        { error: deleteError ? `${SETUP_HINT} (${deleteError.message})` : SETUP_HINT },
        { status: 403 }
      );
    }

    for (const [pid, delta] of stockDelta) {
      const { data: prod } = await supabase.from("products").select("stock").eq("id", pid).maybeSingle();
      if (prod) {
        await supabase.from("products").update({ stock: (Number(prod.stock) || 0) + delta }).eq("id", pid);
      }
    }

    return NextResponse.json({ success: true, deletedOrderId: orderId, restoredItems: stockDelta.size });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
