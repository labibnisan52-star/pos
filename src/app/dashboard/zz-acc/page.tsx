"use client";
// TEMPORARY visual check — deleted after verification.
import Target from "@/app/dashboard/accounting/page";

const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const inv = (id: string, who: string, amt: number, d: string, note: string) => ({ id, category: "additional", amount: amt, txn_date: d, account_id: "a1", source_of_funds: who, description: "Product stock", notes: note, attachment_path: null, status: "active", created_at: d + "T08:00:00Z" });
const investments = [inv("i1","Me (owner)",2500,"2026-12-04","Owner paid for stock purchases"),inv("i2","Me (owner)",594914,"2026-11-29","Owner paid for stock bought before opening balances")];
const series = { series: ["2026-07-01","2026-08-01","2026-09-01","2026-10-01","2026-11-01","2026-12-01"].map((b, i) => ({ bucket: b, net_profit: [0,0,0,0,4091,1614][i] })) };
const acc: Record<string, unknown> = {
  balances: { accounts: [{ id: "a1", name: "Cash in hand", account_type: "cash", balance: 14480, is_active: true }, { id: "a2", name: "Ashraful", account_type: "mobile", balance: 0, is_active: true }], unassigned_balance: 0 },
  categories: [], investments, withdrawals: [], expenses: [], series,
  position: { available_money: 14480, receivables: 0, equity: { owner_equity: 603119, external_capital: 597414, net_profit_all_time: 5705, withdrawals: 0, reinvested: 0 } },
  "profit-loss": { gross_sales: 39155, order_count: 73, discounts: 2000, returns: 1146, net_sales: 36009, operating_income: 0, cogs: 30304, gross_profit: 5705, total_expenses: 0, net_profit: 5705 },
  ledger: { total_credit: 597414, total: 189 },
  inventory: { cost_value: 577040, selling_value: 771015, potential_gross_profit: 193975, total_stock_qty: 2857 },
};
const names = [["Doms Geometry","Stationery",13],["Slime","Stationery",12],["Ring","Ornaments",5],["B fresh 1080","Stationery",4],["Mukta pensil","Stationery",4],["FASHION","Shoes",6],["AB 520","Shoes",4],["Socks","Men's socks",2],["Tote","Bag",2]];
const orders = Array.from({ length: 30 }, (_, i) => ({ id: "o" + i, created_at: day(i % 7), subtotal: 600, grand_total: 400 + (i * 137) % 900, total_amount: 600, status: "Completed", customer_name: ["Rahim","Karim","Salma","Walk-in"][i % 4], customer_mobile: "0171" + (100000 + i), paid_amount: i % 3 ? 300 : 0, due_amount: i < 6 ? 200 + i * 50 : 0, payment_status: i < 6 ? (i % 3 ? "Partial" : "Unpaid") : "Paid", payment_method: "Cash" }));
const items = names.map(([name, category, q]) => ({ quantity: q, products: { name, category } }));

if (typeof window !== "undefined" && !(window as unknown as { __m?: boolean }).__m) {
  (window as unknown as { __m?: boolean }).__m = true;
  const user = { id: "00000000-0000-0000-0000-00000000000a", email: "owner@rizq.shop", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01" };
  const session = { access_token: "x.eyJleHAiOjQxMDI0NDQ4MDB9.x", refresh_token: "r", token_type: "bearer", expires_in: 999999, expires_at: 4102444800, user };
  const b64 = btoa(JSON.stringify(session)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  document.cookie = `sb-dummy-auth-token=base64-${b64}; path=/`;
  localStorage.setItem("rizq_cached_auth_v1", JSON.stringify({ user, role: "owner" }));
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const real = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
    if (url.includes("/api/accounting/")) {
      const r = url.split("/api/accounting/")[1].split("?")[0];
      return json({ data: acc[r] ?? null });
    }
    if (!url.includes("dummy.supabase.co")) return real(input, init);
    if (url.includes("/profiles")) return json({ role: "owner" });
    if (url.includes("/order_items")) return json(items);
    if (url.includes("/orders")) return json(orders);
    if (url.includes("/products")) return json([...names.map(([, c]) => ({ category: c })), { category: "Cosmetic" }, { category: "Wallet" }, { category: "Electronics" }, { category: "Toys" }]);
    return json([]);
  }) as typeof fetch;
}
export default function Page() { return <Target />; }
