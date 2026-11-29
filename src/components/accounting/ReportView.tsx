"use client";

import React from "react";
import { FileSpreadsheet, FileText, Printer } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { formatTaka } from "@/lib/accounting/money";
import { downloadText, safeFileName, toCsv, toSpreadsheetXml, type ReportDocument } from "@/lib/accounting/export";
import { Btn, formatDate, tdClass, thClass } from "./ui";

export function ExportBar({ doc }: { doc: ReportDocument | null }) {
  const { t } = useTranslation("en");
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Btn size="sm" disabled={!doc} onClick={() => window.print()} icon={<Printer className="w-3.5 h-3.5" />}>
        {t("accounting.common.print")}
      </Btn>
      <Btn
        size="sm"
        disabled={!doc}
        onClick={() => doc && downloadText(toSpreadsheetXml(doc), safeFileName(doc.title, "xls"), "application/vnd.ms-excel")}
        icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
      >
        {t("accounting.common.excel")}
      </Btn>
      <Btn
        size="sm"
        disabled={!doc}
        onClick={() => doc && downloadText(toCsv(doc), safeFileName(doc.title, "csv"), "text/csv;charset=utf-8")}
        icon={<FileText className="w-3.5 h-3.5" />}
      >
        {t("accounting.common.csv")}
      </Btn>
    </div>
  );
}

/** Printable rendering of a report document (same data as the exports). */
export function ReportView({ doc }: { doc: ReportDocument }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200/80 p-4 sm:p-6 space-y-6 print:border-0 print:p-0">
      <header>
        <h2 className="text-xl font-black text-gray-900">{doc.title}</h2>
        {doc.subtitle && <p className="text-sm text-gray-600 mt-0.5">{doc.subtitle}</p>}
        <p className="text-[11px] text-gray-400 mt-0.5">{doc.generatedAt}</p>
      </header>
      {doc.sections.map((s, si) => (
        <section key={si} className="space-y-2 break-inside-avoid-page">
          <h3 className="text-sm font-bold text-gray-900">{s.title}</h3>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  {s.columns.map((c) => (
                    <th key={c.key} className={`${thClass} ${c.type === "money" || c.type === "number" ? "text-right" : ""}`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.rows.length === 0 ? (
                  <tr>
                    <td className={`${tdClass} text-gray-400`} colSpan={s.columns.length}>—</td>
                  </tr>
                ) : (
                  s.rows.map((r, ri) => (
                    <tr key={ri}>
                      {s.columns.map((c) => (
                        <td key={c.key} className={`${tdClass} ${c.type === "money" || c.type === "number" ? "text-right tabular-nums" : ""}`}>
                          {renderCell(c.type, r[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
              {s.footer && (
                <tfoot>
                  <tr>
                    {s.columns.map((c) => (
                      <td key={c.key} className={`${tdClass} font-black ${c.type === "money" || c.type === "number" ? "text-right tabular-nums" : ""}`}>
                        {renderCell(c.type, s.footer![c.key])}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

function renderCell(type: string | undefined, v: string | number | null | undefined): React.ReactNode {
  if (v === null || v === undefined || v === "") return "";
  if (type === "money" && typeof v === "number") return formatTaka(v);
  if (type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return formatDate(v);
  return String(v);
}
