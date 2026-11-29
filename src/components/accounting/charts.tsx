"use client";

import React, { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Table2 } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { formatTaka, formatTakaCompact } from "@/lib/accounting/money";
import { EmptyState, tdClass, thClass } from "./ui";

/** Validated categorical slots (light surface): blue, orange, aqua. */
export const SERIES = ["#257de0", "#f47230", "#00b894"] as const;
const GRID = "#eef0f2";
const AXIS_TEXT = "#6b7280";

const DAY_FMT = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
const MONTH_FMT = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

export function bucketLabel(bucket: string, kind: "day" | "month"): string {
  const d = new Date(`${bucket.slice(0, 10)}T00:00:00Z`);
  return kind === "day" ? DAY_FMT.format(d) : MONTH_FMT.format(d);
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}

type Row = Record<string, string | number>;

function MoneyTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2 shadow-lg text-xs">
      <p className="font-bold text-gray-900 mb-1">{label}</p>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2 py-0.5">
          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: p.color }} />
          <span className="text-gray-600">{p.name}</span>
          <span className="ml-auto pl-3 font-semibold text-gray-900 tabular-nums">{formatTaka(p.value ?? 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** Chart card with a table-view toggle (relief for low-contrast hues + accessibility). */
export function ChartCard({
  title,
  rows,
  xKey,
  series,
  children,
}: {
  title: string;
  rows: Row[];
  xKey: string;
  series: ChartSeries[];
  children: React.ReactNode;
}) {
  const { t } = useTranslation("en");
  const [asTable, setAsTable] = useState(false);
  const hasData = rows.some((r) => series.some((s) => Number(r[s.key]) !== 0));
  return (
    <section className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-5 flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-bold text-gray-900">{title}</h3>
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-gray-500 hover:bg-gray-100 inline-flex items-center gap-1 print:hidden"
        >
          {asTable ? <BarChart3 className="w-3.5 h-3.5" /> : <Table2 className="w-3.5 h-3.5" />}
          {asTable ? t("accounting.common.showChart") : t("accounting.common.showTable")}
        </button>
      </div>
      {!hasData ? (
        <EmptyState title={t("accounting.common.noDataForPeriod")} />
      ) : asTable ? (
        <div className="overflow-auto max-h-[260px]">
          <table className="w-full">
            <thead>
              <tr>
                <th className={thClass}>{t("accounting.common.period")}</th>
                {series.map((s) => (
                  <th key={s.key} className={`${thClass} text-right`}>{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className={tdClass}>{String(r[xKey])}</td>
                  {series.map((s) => (
                    <td key={s.key} className={`${tdClass} text-right tabular-nums`}>{formatTaka(Number(r[s.key]))}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-[240px] sm:h-[260px]">{children}</div>
      )}
    </section>
  );
}

const axisProps = {
  tick: { fill: AXIS_TEXT, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

function legendFormatter(value: string) {
  return <span style={{ color: "#374151", fontSize: 12 }}>{value}</span>;
}

export function GroupedBars({ rows, xKey, series }: { rows: Row[]; xKey: string; series: ChartSeries[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} barGap={2} barCategoryGap="22%" margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey={xKey} {...axisProps} minTickGap={8} />
        <YAxis {...axisProps} width={56} tickFormatter={formatTakaCompact} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
        <Legend iconType="square" iconSize={10} formatter={legendFormatter} />
        <ReferenceLine y={0} stroke="#d1d5db" />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={28} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Lines({ rows, xKey, series }: { rows: Row[]; xKey: string; series: ChartSeries[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey={xKey} {...axisProps} minTickGap={8} />
        <YAxis {...axisProps} width={56} tickFormatter={formatTakaCompact} />
        <Tooltip content={<MoneyTooltip />} cursor={{ stroke: "#9ca3af", strokeDasharray: "3 3" }} />
        {series.length > 1 && <Legend iconType="plainline" formatter={legendFormatter} />}
        <ReferenceLine y={0} stroke="#d1d5db" />
        {series.map((s) => (
          <Line
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stroke={s.color}
            strokeWidth={2}
            dot={rows.length <= 14 ? { r: 4, strokeWidth: 2, stroke: "#fff", fill: s.color } : false}
            activeDot={{ r: 5, strokeWidth: 2, stroke: "#fff" }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Single-series horizontal bars with direct value labels (e.g. expense categories). */
export function RankedBars({ rows, labelKey, valueKey, name }: { rows: Row[]; labelKey: string; valueKey: string; name: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 72, bottom: 0, left: 0 }} barCategoryGap="24%">
        <XAxis type="number" hide />
        <YAxis type="category" dataKey={labelKey} {...axisProps} width={120} />
        <Tooltip content={<MoneyTooltip />} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
        <Bar dataKey={valueKey} name={name} radius={[0, 4, 4, 0]} maxBarSize={22}>
          {rows.map((_, i) => (
            <Cell key={i} fill={SERIES[0]} />
          ))}
          <LabelList
            dataKey={valueKey}
            position="right"
            formatter={(v: unknown) => formatTakaCompact(Number(v))}
            style={{ fill: "#374151", fontSize: 11, fontWeight: 600 }}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
