import type { TranslationKey } from "@/lib/i18n";
import type { Category } from "@/lib/accounting/types";

type T = (key: TranslationKey, vars?: Record<string, string | number>) => string;

function dyn(t: T, key: string, fallback: string): string {
  const k = key as TranslationKey;
  const v = t(k);
  return v === key ? fallback : v;
}

export const txnLabel = (t: T, type: string) => dyn(t, `accounting.txnTypes.${type}`, type);
export const coaLabel = (t: T, code: string) => dyn(t, `accounting.coa.${code}`, code);
export const accountTypeLabel = (t: T, type: string) => dyn(t, `accounting.accountTypes.${type}`, type);
export const investmentCategoryLabel = (t: T, c: string) => dyn(t, `accounting.investmentCategories.${c}`, c);
export const withdrawalPurposeLabel = (t: T, p: string) => dyn(t, `accounting.withdrawalPurposes.${p}`, p);
export const plGroupLabel = (t: T, g: string) => dyn(t, `accounting.plGroups.${g}`, g);

/** System categories are translated; owner-created ones show their own name. */
export function categoryLabel(
  t: T,
  cat: Pick<Category, "code" | "name" | "is_system"> | null | undefined,
  fallbackText?: string | null
): string {
  if (!cat) return fallbackText?.trim() || t("accounting.categories.uncategorized");
  return cat.is_system ? dyn(t, `accounting.categories.${cat.code}`, cat.name) : cat.name;
}

/** POS payment method keys ("cash", "mobile banking") → "Cash", "Mobile Banking". */
export function methodLabel(key: string): string {
  return key.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}
