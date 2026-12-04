"use client";

import { useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

const LOCALE = "en" as const;

interface CategoryBarProps {
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  onAddCategory: (category: string) => void;
}

/** Compact category picker that lives inside the Quick add composer. */
export default function CategoryBar({
  categories,
  selectedCategory,
  onSelectCategory,
  onAddCategory,
}: CategoryBarProps) {
  const { t } = useTranslation(LOCALE);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === "__new__") {
      setDraft("");
      setAdding(true);
      return;
    }
    onSelectCategory(val);
  };

  const saveNew = () => {
    const clean = draft.trim();
    if (clean) {
      onAddCategory(clean);
      onSelectCategory(clean);
    }
    setAdding(false);
    setDraft("");
  };

  if (adding) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              saveNew();
            }
            if (e.key === "Escape") setAdding(false);
          }}
          placeholder={t("qa.newCategoryName")}
          aria-label={t("qa.newCategoryName")}
          autoFocus
          className="h-10 w-40 min-w-0 rounded-xl bg-[#fbeae2] px-3 text-[13px] font-semibold text-[#9a3f1e] outline-none placeholder:font-normal placeholder:text-[#c98f76] focus:ring-1 focus:ring-[#c4552c]"
        />
        <button
          type="button"
          onClick={saveNew}
          disabled={!draft.trim()}
          aria-label={t("qa.add")}
          className="flex h-10 w-9 items-center justify-center rounded-xl bg-[#c4552c] text-white disabled:opacity-40"
        >
          <Check className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setAdding(false)}
          aria-label={t("qa.cancel")}
          className="flex h-10 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative w-[140px] shrink-0">
    <select
      value={selectedCategory}
      onChange={handleChange}
      aria-label={t("qa.selectCategory")}
      className="h-10 w-full cursor-pointer appearance-none truncate rounded-xl bg-[#fbeae2] pl-3 pr-8 text-[13px] font-semibold text-[#9a3f1e] outline-none focus:ring-1 focus:ring-[#c4552c]"
    >
      <option value="">{t("qa.category")}</option>
      {categories.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
      <option value="__new__">{t("qa.newCategory")}</option>
    </select>
    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9a3f1e]" />
    </div>
  );
}
