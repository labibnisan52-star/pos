import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatTaka, parseAmount, subtractMoney, sumMoney, toPaisa } from "../accounting/money.ts";
import { chooseBucket, dhakaToday, isIsoDate, monthEnd, resolvePeriod } from "../accounting/periods.ts";
import { buildRpcArgs } from "../accounting/actions.ts";
import { toCsv, toSpreadsheetXml, type ReportDocument } from "../accounting/export.ts";

describe("accounting money", () => {
  it("parses amounts into canonical decimal strings (no floats sent to the DB)", () => {
    assert.equal(parseAmount("1250"), "1250.00");
    assert.equal(parseAmount("1,250.5"), "1250.50");
    assert.equal(parseAmount(" ৳ 99.99 "), "99.99");
    assert.equal(parseAmount("১২৫০.৫০"), "1250.50", "Bengali digits are accepted");
    assert.equal(parseAmount("007"), "7.00");
    assert.equal(parseAmount(12.5), "12.50");
  });

  it("rejects invalid, negative, zero and over-precise amounts", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1e5", "0", "0.00", "1.2.3", null, undefined, Number.NaN, 0.1 + 0.2]) {
      assert.equal(parseAmount(bad as unknown), null, `should reject ${String(bad)}`);
    }
    assert.equal(parseAmount("0", { allowZero: true }), "0.00");
    assert.equal(parseAmount("1234567890123"), null, "13 integer digits is too large");
  });

  it("sums money exactly via integer paisa", () => {
    assert.equal(0.1 + 0.2 === 0.3, false);
    assert.equal(sumMoney([0.1, 0.2]), 0.3);
    assert.equal(sumMoney(["1250.10", 0.05, null, undefined, "-0.15"]), 1250);
    assert.equal(subtractMoney(100, 33.33), 66.67);
    assert.equal(toPaisa("12.345"), 1235);
    assert.equal(toPaisa("-1.50"), -150);
  });

  it("formats BDT with English digits and explicit sign", () => {
    assert.equal(formatTaka(270000), "৳270,000.00");
    assert.equal(formatTaka(-7090), "-৳7,090.00");
    assert.equal(formatTaka(5, { signed: true }), "+৳5.00");
    assert.equal(formatTaka(null), "৳0.00");
    assert.match(formatTaka(1234567.891), /^৳1,234,567\.89$/);
  });
});

describe("accounting periods (Asia/Dhaka)", () => {
  // 2026-11-29 20:00 UTC = 2026-11-30 02:00 in Dhaka (Monday)
  const now = new Date("2026-11-29T20:00:00Z");

  it("uses the Dhaka calendar date, not UTC", () => {
    assert.equal(dhakaToday(now), "2026-11-30");
  });

  it("resolves presets to inclusive date ranges", () => {
    assert.deepEqual(resolvePeriod("today", undefined, now), { from: "2026-11-30", to: "2026-11-30" });
    assert.deepEqual(resolvePeriod("week", undefined, now), { from: "2026-11-28", to: "2026-11-30" }, "week starts Saturday");
    assert.deepEqual(resolvePeriod("month", undefined, now), { from: "2026-11-01", to: "2026-11-30" });
    assert.deepEqual(resolvePeriod("year", undefined, now), { from: "2026-01-01", to: "2026-11-30" });
    assert.deepEqual(resolvePeriod("all", undefined, now), { from: null, to: null });
  });

  it("validates and orders custom ranges", () => {
    assert.deepEqual(resolvePeriod("custom", { from: "2026-03-10", to: "2026-01-05" }), { from: "2026-01-05", to: "2026-03-10" });
    assert.deepEqual(resolvePeriod("custom", { from: "2026-02-30", to: "x" }), { from: null, to: null });
    assert.equal(isIsoDate("2024-02-29"), true);
    assert.equal(isIsoDate("2025-02-29"), false);
    assert.equal(monthEnd("2024-02-10"), "2024-02-29");
  });

  it("picks daily buckets for short ranges and monthly otherwise", () => {
    assert.equal(chooseBucket({ from: "2026-11-01", to: "2026-11-30" }), "day");
    assert.equal(chooseBucket({ from: "2026-01-01", to: "2026-11-30" }), "month");
    assert.equal(chooseBucket({ from: null, to: null }), "month");
  });
});

describe("accounting action validation (server-side whitelist)", () => {
  const acct = "6f1f6c1e-2b7a-4a7e-9d1a-0c5f6e7a8b9c";
  const acct2 = "7a2f6c1e-2b7a-4a7e-9d1a-0c5f6e7a8b9c";

  it("builds RPC args with canonical amounts", () => {
    const r = buildRpcArgs("create-transfer", {
      transfer_type: "deposit",
      from_account: acct,
      to_account: acct2.toUpperCase(),
      amount: "2,000",
      txn_date: "2026-11-30",
      idempotency_key: "k-abcdefgh",
    });
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.rpc, "fin_create_transfer");
      assert.equal(r.args._amount, "2000.00");
      assert.equal(r.args._to_account, acct2, "uuid normalised to lower case");
      assert.equal(r.args._description, null, "optional fields are explicit nulls");
    }
  });

  it("rejects unknown actions and unexpected fields", () => {
    assert.deepEqual(buildRpcArgs("drop-table", {}), { ok: false, code: "FIN_UNKNOWN_ACTION" });
    const r = buildRpcArgs("create-withdrawal", {
      amount: "10", txn_date: "2026-11-30", account_id: acct, purpose: "other", created_by: "someone-else",
    });
    assert.deepEqual(r, { ok: false, code: "FIN_INVALID_INPUT", field: "created_by" });
  });

  it("rejects invalid values", () => {
    const base = { amount: "10", txn_date: "2026-11-30", account_id: acct, purpose: "personal_use" };
    assert.equal(buildRpcArgs("create-withdrawal", { ...base, amount: "-10" }).ok, false);
    assert.equal(buildRpcArgs("create-withdrawal", { ...base, txn_date: "30/11/2026" }).ok, false);
    assert.equal(buildRpcArgs("create-withdrawal", { ...base, account_id: "1; drop" }).ok, false);
    assert.equal(buildRpcArgs("create-withdrawal", { ...base, purpose: "salary" }).ok, false);
    assert.equal(buildRpcArgs("create-withdrawal", base).ok, true);
    assert.equal(buildRpcArgs("create-income", { category_id: acct, amount: "5", txn_date: "2026-11-30", account_id: acct, description: "x", attachment_path: "../etc/passwd" }).ok, false);
    assert.equal(buildRpcArgs("void-record", { kind: "expense", id: acct }).ok, false, "reason required");
    assert.equal(buildRpcArgs("save-recurring-bill", { title: "Rent", category_id: acct, amount: "5", due_day: 31, start_month: "2026-11" }).ok, false);
  });

  it("normalises months to the first day", () => {
    const r = buildRpcArgs("generate-salaries", { salary_month: "2026-11" });
    assert.ok(r.ok && r.args._salary_month === "2026-11-01");
    assert.equal(buildRpcArgs("generate-salaries", { salary_month: "2026-13" }).ok, false);
  });
});

describe("accounting exports", () => {
  const doc: ReportDocument = {
    title: "লাভ-ক্ষতি",
    generatedAt: "now",
    sections: [
      {
        title: "P&L",
        columns: [
          { key: "item", label: "Item" },
          { key: "value", label: "Value", type: "money" },
        ],
        rows: [
          { item: 'Sales, "gross"', value: 1300 },
          { item: "=HYPERLINK(\"x\")", value: -30.5 },
        ],
        footer: { item: "Total", value: 1269.5 },
      },
    ],
  };

  it("writes CSV with BOM, escaping and formula-injection guard", () => {
    const csv = toCsv(doc);
    assert.ok(csv.startsWith("﻿"));
    assert.ok(csv.includes('"Sales, ""gross""",1300.00'));
    assert.ok(csv.includes(`"'=HYPERLINK(""x"")",-30.50`));
    assert.ok(csv.includes("Total,1269.50"));
  });

  it("writes SpreadsheetML with numeric money cells and escaped text", () => {
    const xml = toSpreadsheetXml(doc);
    assert.ok(xml.includes('<Data ss:Type="Number">1300</Data>'));
    assert.ok(xml.includes("Sales, &quot;gross&quot;"));
    assert.ok(xml.includes("লাভ-ক্ষতি"));
  });
});
