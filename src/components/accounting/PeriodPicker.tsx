"use client";

import React, { useMemo, useState } from "react";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { PERIOD_PRESETS, dhakaToday, resolvePeriod, type DateRange, type PeriodPreset } from "@/lib/accounting/periods";
import { inputClass } from "./ui";

export interface PeriodState {
  preset: PeriodPreset;
  custom: { from: string; to: string };
}

export function usePeriod(initial: PeriodPreset = "month") {
  const today = dhakaToday();
  const [state, setState] = useState<PeriodState>({
    preset: initial,
    custom: { from: `${today.slice(0, 7)}-01`, to: today },
  });
  const range: DateRange = useMemo(
    () => resolvePeriod(state.preset, state.custom),
    [state.preset, state.custom]
  );
  return { period: state, setPeriod: setState, range };
}

export function PeriodPicker({
  value,
  onChange,
  presets = PERIOD_PRESETS,
}: {
  value: PeriodState;
  onChange: (v: PeriodState) => void;
  presets?: PeriodPreset[];
}) {
  const { t } = useTranslation("en");
  const today = dhakaToday();
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 print:hidden">
      <div className="inline-flex bg-white border border-gray-200 rounded-xl p-1 gap-1 overflow-x-auto max-w-full no-scrollbar">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange({ ...value, preset: p })}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
              value.preset === p ? "bg-gray-900 text-white" : "text-gray-600 hover:bg-gray-100"
            }`}
          >
            {t(`accounting.periods.${p}` as TranslationKey)}
          </button>
        ))}
      </div>
      {value.preset === "custom" && (
        <div className="flex items-center gap-2">
          <input
            type="date"
            aria-label={t("accounting.common.from")}
            className={`${inputClass} min-h-[40px] w-auto`}
            value={value.custom.from}
            max={today}
            onChange={(e) => onChange({ ...value, custom: { ...value.custom, from: e.target.value } })}
          />
          <span className="text-xs text-gray-400">–</span>
          <input
            type="date"
            aria-label={t("accounting.common.to")}
            className={`${inputClass} min-h-[40px] w-auto`}
            value={value.custom.to}
            max={today}
            onChange={(e) => onChange({ ...value, custom: { ...value.custom, to: e.target.value } })}
          />
        </div>
      )}
    </div>
  );
}
