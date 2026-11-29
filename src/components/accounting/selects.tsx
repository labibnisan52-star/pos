"use client";

import React from "react";
import { useTranslation } from "@/lib/i18n";
import { formatTaka } from "@/lib/accounting/money";
import type { AccountBalance, Category } from "@/lib/accounting/types";
import { accountTypeLabel, categoryLabel } from "./labels";
import { inputClass } from "./ui";

export function AccountSelect({
  accounts,
  value,
  onChange,
  exclude,
  filter,
}: {
  accounts: AccountBalance[];
  value: string;
  onChange: (id: string) => void;
  exclude?: string;
  filter?: (a: AccountBalance) => boolean;
}) {
  const { t } = useTranslation("en");
  const options = accounts.filter((a) => a.is_active && a.id !== exclude && (!filter || filter(a)));
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("accounting.common.selectAccount")}</option>
      {options.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name} · {accountTypeLabel(t, a.account_type)} · {formatTaka(a.balance)}
        </option>
      ))}
    </select>
  );
}

export function CategorySelect({
  categories,
  kind,
  value,
  onChange,
  exclude = [],
}: {
  categories: Category[];
  kind: "income" | "expense";
  value: string;
  onChange: (id: string) => void;
  exclude?: string[];
}) {
  const { t } = useTranslation("en");
  const options = categories.filter(
    (c) => c.kind === kind && c.is_active && c.manual_entry && !exclude.includes(c.code)
  );
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("accounting.common.selectCategory")}</option>
      {options.map((c) => (
        <option key={c.id} value={c.id}>
          {categoryLabel(t, c)}
        </option>
      ))}
    </select>
  );
}
