/**
 * Report exporters (no external dependencies):
 *  - CSV  (UTF-8 with BOM so Excel shows Bengali text correctly)
 *  - Excel (SpreadsheetML 2003 .xls — opens natively in Excel/LibreOffice,
 *    one worksheet per report section, numeric cells stay numeric)
 *  - PDF is produced by the browser's print dialog ("Save as PDF").
 */

export type CellValue = string | number | null | undefined;

export interface ReportColumn {
  key: string;
  label: string;
  /** "money" cells are exported as numbers with 2 decimals */
  type?: "text" | "money" | "number" | "date" | "percent";
}

export interface ReportSection {
  title: string;
  columns: ReportColumn[];
  rows: Array<Record<string, CellValue>>;
  /** Optional footer row (e.g. totals) */
  footer?: Record<string, CellValue>;
}

export interface ReportDocument {
  title: string;
  subtitle?: string;
  generatedAt: string;
  sections: ReportSection[];
}

function csvEscape(value: CellValue): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "number" ? String(value) : value;
  // Neutralise spreadsheet formula injection in text cells
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function cellOut(col: ReportColumn, value: CellValue): CellValue {
  if ((col.type === "money" || col.type === "number" || col.type === "percent") && value !== null && value !== undefined && value !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return col.type === "money" ? n.toFixed(2) : String(n);
  }
  return value;
}

export function toCsv(doc: ReportDocument): string {
  const lines: string[] = [];
  lines.push(csvEscape(doc.title));
  if (doc.subtitle) lines.push(csvEscape(doc.subtitle));
  lines.push(csvEscape(doc.generatedAt));
  for (const section of doc.sections) {
    lines.push("");
    lines.push(csvEscape(section.title));
    lines.push(section.columns.map((c) => csvEscape(c.label)).join(","));
    const rows = section.footer ? [...section.rows, section.footer] : section.rows;
    for (const row of rows) {
      lines.push(section.columns.map((c) => csvEscape(cellOut(c, row[c.key]))).join(","));
    }
  }
  return "﻿" + lines.join("\r\n");
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Strip characters that are illegal in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function sheetName(title: string, used: Set<string>): string {
  const base = title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28).trim() || "Sheet";
  let name = base;
  let i = 2;
  while (used.has(name)) name = `${base.slice(0, 25)} ${i++}`;
  used.add(name);
  return name;
}

function xmlCell(col: ReportColumn, value: CellValue, style?: string): string {
  const styleAttr = style ? ` ss:StyleID="${style}"` : "";
  if (value === null || value === undefined || value === "") return `<Cell${styleAttr}/>`;
  const numeric = col.type === "money" || col.type === "number" || col.type === "percent";
  const n = Number(value);
  if (numeric && Number.isFinite(n)) {
    const s = style ?? (col.type === "money" ? "money" : undefined);
    return `<Cell${s ? ` ss:StyleID="${s}"` : ""}><Data ss:Type="Number">${n}</Data></Cell>`;
  }
  return `<Cell${styleAttr}><Data ss:Type="String">${xmlEscape(String(value))}</Data></Cell>`;
}

export function toSpreadsheetXml(doc: ReportDocument): string {
  const used = new Set<string>();
  const sheets = doc.sections
    .map((section) => {
      const header = `<Row>${section.columns
        .map((c) => `<Cell ss:StyleID="header"><Data ss:Type="String">${xmlEscape(c.label)}</Data></Cell>`)
        .join("")}</Row>`;
      const body = section.rows
        .map((row) => `<Row>${section.columns.map((c) => xmlCell(c, row[c.key])).join("")}</Row>`)
        .join("");
      const footer = section.footer
        ? `<Row>${section.columns
            .map((c) => xmlCell(c, section.footer![c.key], c.type === "money" ? "moneyTotal" : "total"))
            .join("")}</Row>`
        : "";
      const title = `<Row><Cell ss:StyleID="title"><Data ss:Type="String">${xmlEscape(
        `${doc.title} — ${section.title}`
      )}</Data></Cell></Row>${
        doc.subtitle ? `<Row><Cell><Data ss:Type="String">${xmlEscape(doc.subtitle)}</Data></Cell></Row>` : ""
      }<Row/>`;
      return `<Worksheet ss:Name="${xmlEscape(sheetName(section.title, used))}"><Table>${title}${header}${body}${footer}</Table></Worksheet>`;
    })
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n` +
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
    `<Styles>` +
    `<Style ss:ID="header"><Font ss:Bold="1"/><Interior ss:Color="#F3F0EA" ss:Pattern="Solid"/></Style>` +
    `<Style ss:ID="title"><Font ss:Bold="1" ss:Size="13"/></Style>` +
    `<Style ss:ID="money"><NumberFormat ss:Format="#,##0.00"/></Style>` +
    `<Style ss:ID="total"><Font ss:Bold="1"/></Style>` +
    `<Style ss:ID="moneyTotal"><Font ss:Bold="1"/><NumberFormat ss:Format="#,##0.00"/></Style>` +
    `</Styles>${sheets}</Workbook>`
  );
}

export function safeFileName(title: string, ext: string): string {
  const base = title.replace(/[^\p{L}\p{N}_ -]+/gu, "").trim().replace(/\s+/g, "-") || "report";
  return `${base}.${ext}`;
}

/** Browser download helper. */
export function downloadText(content: string, fileName: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
