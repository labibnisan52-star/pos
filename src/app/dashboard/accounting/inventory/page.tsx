"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, Info, Search } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { toPaisa } from "@/lib/accounting/money";
import type { ReportDocument } from "@/lib/accounting/export";
import type { InventoryValuation } from "@/lib/accounting/types";
import { useAccData } from "@/components/accounting/api";
import { ExportBar } from "@/components/accounting/ReportView";
import { inventorySections } from "@/components/accounting/reports";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  formatDateTime,
  inputClass,
  Money,
  Notice,
  PageShell,
  SkeletonRows,
  SkeletonStats,
  StatCard,
  StatGrid,
  TableWrap,
  tdClass,
  thClass,
} from "@/components/accounting/ui";

type SortKey = "cost_value" | "potential_profit" | "stock" | "name";

export default function InventoryValuationPage() {
  const { t } = useTranslation("en");
  const inv = useAccData<InventoryValuation>("inventory", { threshold: 5 });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("cost_value");

  const products = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (inv.data?.products ?? []).filter(
      (p) => !q || p.name.toLowerCase().includes(q) || (p.category ?? "").toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : Number(b[sort]) - Number(a[sort])));
  }, [inv.data, search, sort]);

  const doc: ReportDocument | null = useMemo(
    () =>
      inv.data
        ? {
            title: t("accounting.reports.inventory"),
            generatedAt: t("accounting.reports.generatedAt", { date: formatDateTime(new Date().toISOString()) }),
            sections: inventorySections(t, inv.data),
          }
        : null,
    [inv.data, t]
  );

  const d = inv.data;
  const costingBadge = (c: string) =>
    c === "fifo" ? (
      <Badge tone="green">{t("accounting.inventory.costingFifo")}</Badge>
    ) : c === "fifo_wac" ? (
      <Badge tone="blue">{t("accounting.inventory.costingMixed")}</Badge>
    ) : (
      <Badge>{t("accounting.inventory.costingWac")}</Badge>
    );

  return (
    <PageShell title={t("accounting.inventory.title")} subtitle={t("accounting.inventory.subtitle")} actions={<ExportBar doc={doc} />}>
      {inv.error && <ErrorBox error={inv.error} onRetry={inv.reload} />}
      {!d ? (
        !inv.error && <SkeletonStats count={6} />
      ) : (
        <>
          <StatGrid cols={3}>
            <StatCard label={t("accounting.inventory.totalProducts")} plain={d.total_products.toLocaleString("en-US")} />
            <StatCard label={t("accounting.inventory.totalStock")} plain={Number(d.total_stock_qty).toLocaleString("en-US")} />
            <StatCard label={t("accounting.inventory.costValue")} value={d.cost_value} emphasis />
            <StatCard label={t("accounting.inventory.sellingValue")} value={d.selling_value} />
            <StatCard label={t("accounting.inventory.potentialProfit")} value={d.potential_gross_profit} colored />
            <StatCard
              label={t("accounting.inventory.lowStockValue")}
              value={d.low_stock_value}
              hint={t("accounting.inventory.lowStockCount", { count: d.low_stock_count, threshold: d.low_stock_threshold })}
            />
          </StatGrid>

          {d.missing_cost_count > 0 && (
            <Notice tone="amber" icon={<AlertTriangle className="w-4 h-4" />}>
              {t("accounting.warnings.inventoryMissingCost", { count: d.missing_cost_count })}
            </Notice>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title={t("accounting.inventory.methodTitle")}>
              <Notice tone="gray" icon={<Info className="w-4 h-4" />}>{t("accounting.inventory.methodDesc")}</Notice>
            </Card>
            <Card title={t("accounting.inventory.reconTitle")} hint={t("accounting.inventory.reconHint")}>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-600">{t("accounting.inventory.reconLedger")}</dt>
                  <dd className="font-semibold"><Money value={d.ledger_inventory} /></dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-600">{t("accounting.inventory.reconPhysical")}</dt>
                  <dd className="font-semibold"><Money value={d.cost_value} /></dd>
                </div>
                <div className="flex justify-between gap-3 pt-2 border-t border-gray-100">
                  <dt className="font-bold text-gray-900">{t("accounting.inventory.reconDiff")}</dt>
                  <dd className="font-black">
                    {toPaisa(d.unrecorded_adjustments) === 0 ? <Money value={0} /> : <Money value={d.unrecorded_adjustments} colored signed />}
                  </dd>
                </div>
              </dl>
            </Card>
          </div>
        </>
      )}

      <Card
        title={t("accounting.reports.inventory")}
        actions={
          <div className="flex gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input className={`${inputClass} pl-9 min-h-[38px] w-56`} placeholder={t("accounting.inventory.searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className={`${inputClass} min-h-[38px] w-auto`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label={t("accounting.common.type")}>
              <option value="cost_value">{t("accounting.inventory.costValue")}</option>
              <option value="potential_profit">{t("accounting.inventory.potentialProfit")}</option>
              <option value="stock">{t("accounting.inventory.stock")}</option>
              <option value="name">{t("accounting.inventory.product")}</option>
            </select>
          </div>
        }
      >
        {!d ? (
          <SkeletonRows />
        ) : products.length === 0 ? (
          <EmptyState title={t("accounting.common.noData")} />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[860px]">
              <thead>
                <tr>
                  <th className={thClass}>{t("accounting.inventory.product")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.stock")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.unitCost")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.costValue")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.price")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.sellingValue")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.inventory.potentialProfit")}</th>
                  <th className={thClass}>{t("accounting.inventory.methodTitle")}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className={p.stock === 0 ? "opacity-50" : ""}>
                    <td className={tdClass}>
                      <span className="font-medium">{p.name}</span>
                      {p.category && <span className="block text-[11px] text-gray-500">{p.category}</span>}
                    </td>
                    <td className={`${tdClass} text-right tabular-nums ${p.stock > 0 && p.stock <= d.low_stock_threshold ? "text-amber-700 font-bold" : ""}`}>{p.stock}</td>
                    <td className={`${tdClass} text-right`}>
                      {p.stock > 0 && p.unit_cost <= 0 ? <Badge tone="red">—</Badge> : <Money value={p.unit_cost} />}
                    </td>
                    <td className={`${tdClass} text-right font-semibold`}><Money value={p.cost_value} /></td>
                    <td className={`${tdClass} text-right`}><Money value={p.price} /></td>
                    <td className={`${tdClass} text-right`}><Money value={p.sell_value} /></td>
                    <td className={`${tdClass} text-right`}><Money value={p.potential_profit} colored /></td>
                    <td className={tdClass}>{costingBadge(p.costing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </PageShell>
  );
}
