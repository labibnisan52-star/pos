/**
 * Money helpers for the accounting module.
 *
 * - Amounts sent to the server are canonical decimal STRINGS ("1250.50"), so
 *   Postgres `numeric` receives them exactly — no floating point on the way in.
 * - All financial aggregation happens in Postgres. The few client-side sums
 *   (e.g. report footers) go through integer paisa to avoid float drift.
 * - Display always uses English digits (0-9) per the project's i18n rules.
 */

const BENGALI_DIGITS = "০১২৩৪৫৬৭৮৯";

export const MAX_AMOUNT_DIGITS = 12;
const AMOUNT_RE = /^\d{1,12}(\.\d{1,2})?$/;

/** Converts Bengali digits to English digits so either keyboard works. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const idx = BENGALI_DIGITS.indexOf(ch);
    out += idx >= 0 ? String(idx) : ch;
  }
  return out;
}

/**
 * Parses user input into a canonical amount string with 2 decimals.
 * Returns null when invalid. Rejects 0 unless `allowZero` is set.
 */
export function parseAmount(
  input: unknown,
  options: { allowZero?: boolean } = {}
): string | null {
  let raw: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    raw = String(input);
  } else if (typeof input === "string") {
    raw = input;
  } else {
    return null;
  }
  raw = normalizeDigits(raw).replace(/[,\s৳]/g, "");
  if (!AMOUNT_RE.test(raw)) return null;
  const [whole, frac = ""] = raw.split(".");
  const canonical = `${whole.replace(/^0+(?=\d)/, "")}.${frac.padEnd(2, "0")}`;
  if (!options.allowZero && /^0\.00$/.test(canonical)) return null;
  return canonical;
}

/** Converts an amount (number from the API, or decimal string) to integer paisa. */
export function toPaisa(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "string") {
    const s = value.trim();
    const m = /^(-)?(\d+)(?:\.(\d{1,}))?$/.exec(s);
    if (!m) {
      const n = Number(s);
      return Number.isFinite(n) ? Math.round(n * 100) : 0;
    }
    const frac = (m[3] || "").padEnd(2, "0");
    const paisa =
      Number(m[2]) * 100 +
      Number(frac.slice(0, 2)) +
      (Number(frac[2] || "0") >= 5 ? 1 : 0);
    return m[1] ? -paisa : paisa;
  }
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

export function fromPaisa(paisa: number): number {
  return paisa / 100;
}

/** Exact sum of money values via integer paisa. */
export function sumMoney(values: Array<number | string | null | undefined>): number {
  let total = 0;
  for (const v of values) total += toPaisa(v);
  return fromPaisa(total);
}

export function subtractMoney(a: number | string, b: number | string): number {
  return fromPaisa(toPaisa(a) - toPaisa(b));
}

const NUMBER_FORMAT = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "৳1,250.00" / "-৳1,250.00" with English digits. */
export function formatTaka(
  value: number | string | null | undefined,
  options: { signed?: boolean } = {}
): string {
  const paisa = toPaisa(value);
  const abs = NUMBER_FORMAT.format(Math.abs(paisa) / 100);
  if (paisa < 0) return `-৳${abs}`;
  if (options.signed && paisa > 0) return `+৳${abs}`;
  return `৳${abs}`;
}

/** Compact axis labels for charts: ৳1.2K, ৳3.4M (English digits). */
export function formatTakaCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 10_000_000) return `${sign}৳${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}৳${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}৳${(abs / 1_000).toFixed(1)}K`;
  return `${sign}৳${abs.toFixed(0)}`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${Number(value).toFixed(2)}%`;
}

export type MoneyTone = "positive" | "negative" | "neutral";

export function toneOf(value: number | string | null | undefined): MoneyTone {
  const p = toPaisa(value);
  return p > 0 ? "positive" : p < 0 ? "negative" : "neutral";
}
