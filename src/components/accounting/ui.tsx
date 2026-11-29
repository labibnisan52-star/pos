"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Inbox, Loader2, RefreshCw, X } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { formatTaka, toneOf } from "@/lib/accounting/money";
import { useErrorText } from "./api";

export const BENGALI_FONT_STYLE: React.CSSProperties = {
  fontFamily: "var(--font-noto-bengali), var(--font-geist-sans), sans-serif",
};

export const inputClass =
  "w-full min-h-[44px] px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/10 focus:border-gray-400 disabled:bg-gray-50 disabled:text-gray-400";

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const MONTH_FMT = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const DATETIME_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Dhaka",
});

/** Date-only ISO (YYYY-MM-DD) → "30 Nov 2026" (English digits). */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : DATE_FMT.format(d);
}

export function formatMonth(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : MONTH_FMT.format(d);
}

export function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : DATETIME_FMT.format(d);
}

export function PageShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6 max-w-[1400px] mx-auto w-full">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-black text-gray-900">{title}</h1>
          {subtitle && <p className="text-xs sm:text-sm text-gray-500 font-medium mt-1 max-w-2xl">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 print:hidden">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function Card({
  title,
  hint,
  actions,
  children,
  className = "",
  padded = true,
}: {
  title?: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={`bg-white rounded-2xl border border-gray-200/80 ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-2 px-4 sm:px-5 pt-4 sm:pt-5">
          <div className="min-w-0">
            {title && <h2 className="text-base font-bold text-gray-900">{title}</h2>}
            {hint && <p className="text-xs text-gray-500 mt-0.5">{hint}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2 print:hidden">{actions}</div>}
        </div>
      )}
      <div className={padded ? "p-4 sm:p-5" : "pt-3"}>{children}</div>
    </section>
  );
}

const TONE_TEXT = {
  positive: "text-emerald-700",
  negative: "text-red-600",
  neutral: "text-gray-900",
} as const;

export function Money({
  value,
  signed = false,
  colored = false,
  className = "",
}: {
  value: number | string | null | undefined;
  signed?: boolean;
  colored?: boolean;
  className?: string;
}) {
  const tone = colored ? toneOf(value) : "neutral";
  return (
    <span className={`tabular-nums whitespace-nowrap ${colored ? TONE_TEXT[tone] : ""} ${className}`}>
      {formatTaka(value, { signed })}
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  colored = false,
  emphasis = false,
  plain,
}: {
  label: string;
  value?: number | string | null;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  colored?: boolean;
  emphasis?: boolean;
  /** Non-money value (e.g. a count) */
  plain?: React.ReactNode;
}) {
  const tone = colored ? toneOf(value) : "neutral";
  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 flex flex-col gap-1.5 min-w-0 ${
        emphasis ? "bg-gray-900 border-gray-900 text-white" : "bg-white border-gray-200/80"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={`text-xs font-semibold ${emphasis ? "text-gray-300" : "text-gray-500"}`}>{label}</p>
        {icon && <span className={emphasis ? "text-gray-400" : "text-gray-400"}>{icon}</span>}
      </div>
      <p
        className={`text-xl sm:text-2xl font-black tabular-nums truncate ${
          emphasis ? (tone === "negative" ? "text-red-300" : "text-white") : TONE_TEXT[tone]
        }`}
      >
        {plain !== undefined ? plain : formatTaka(value)}
      </p>
      {hint && <div className={`text-[11px] leading-snug ${emphasis ? "text-gray-400" : "text-gray-500"}`}>{hint}</div>}
    </div>
  );
}

export function StatGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 2 | 3 | 4 | 5 }) {
  const map = {
    2: "sm:grid-cols-2",
    3: "sm:grid-cols-2 lg:grid-cols-3",
    4: "sm:grid-cols-2 lg:grid-cols-4",
    5: "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5",
  } as const;
  return <div className={`grid grid-cols-2 ${map[cols]} gap-3 sm:gap-4`}>{children}</div>;
}

const BADGE_TONES = {
  gray: "bg-gray-100 text-gray-700",
  green: "bg-emerald-50 text-emerald-800 border border-emerald-100",
  red: "bg-red-50 text-red-700 border border-red-100",
  amber: "bg-amber-50 text-amber-800 border border-amber-100",
  blue: "bg-blue-50 text-blue-800 border border-blue-100",
} as const;

export function Badge({ tone = "gray", children }: { tone?: keyof typeof BADGE_TONES; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold whitespace-nowrap ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

type BtnVariant = "primary" | "secondary" | "danger" | "ghost";
const BTN = {
  primary: "bg-black text-white hover:bg-gray-800 disabled:bg-gray-400",
  secondary: "bg-white border border-gray-200 text-gray-800 hover:bg-gray-50 disabled:text-gray-400",
  danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
  ghost: "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
} as const;

export function Btn({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  children,
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: "sm" | "md";
  loading?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      className={`${size === "sm" ? "min-h-[34px] px-2.5 text-xs" : "min-h-[44px] px-4 text-xs sm:text-sm"} rounded-xl font-bold inline-flex items-center justify-center gap-1.5 transition-colors active:scale-[0.98] disabled:cursor-not-allowed ${BTN[variant]} ${className}`}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="w-12 h-12 rounded-2xl bg-gray-100 flex items-center justify-center mb-3">
        <Inbox className="w-6 h-6 text-gray-400" />
      </div>
      <p className="text-sm font-bold text-gray-800">{title}</p>
      {description && <p className="text-xs text-gray-500 mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
      <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
      <p className="text-sm text-red-800 font-medium flex-1">{errorText(error)}</p>
      {onRetry && (
        <Btn size="sm" onClick={onRetry} icon={<RefreshCw className="w-3.5 h-3.5" />}>
          {t("accounting.common.retry")}
        </Btn>
      )}
    </div>
  );
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-xl bg-red-50 border border-red-100 px-3 py-2 text-xs sm:text-sm text-red-700 font-medium">
      {message}
    </div>
  );
}

export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-[96px] rounded-2xl bg-white border border-gray-200/80 p-4 flex flex-col gap-3">
          <div className="h-3 w-24 rounded bg-gray-200/80 animate-pulse" />
          <div className="h-6 w-32 rounded bg-gray-200/80 animate-pulse" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 rounded-xl bg-gray-100 animate-pulse" />
      ))}
    </div>
  );
}

export function Notice({
  tone = "amber",
  children,
  icon,
}: {
  tone?: "amber" | "blue" | "gray";
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const cls = {
    amber: "bg-amber-50 border-amber-100 text-amber-900",
    blue: "bg-blue-50 border-blue-100 text-blue-900",
    gray: "bg-gray-50 border-gray-200 text-gray-700",
  }[tone];
  return (
    <div className={`rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm flex gap-2.5 items-start ${cls}`}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  const { t } = useTranslation("en");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4" style={BENGALI_FONT_STYLE}>
      <div className="absolute inset-0 bg-gray-900/50 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl w-full ${wide ? "sm:max-w-2xl" : "sm:max-w-lg"} max-h-[94dvh] sm:max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-gray-100">
          <h3 className="text-base sm:text-lg font-black text-gray-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("accounting.common.close")}
            className="w-10 h-10 -mr-2 rounded-xl flex items-center justify-center text-gray-500 hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-5 py-4 overflow-y-auto space-y-4 flex-1">{children}</div>
        {footer && <div className="px-5 py-3.5 border-t border-gray-100 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  optional = false,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  optional?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation("en");
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-bold text-gray-700">
        {label} {optional && <span className="font-medium text-gray-400">{t("accounting.common.optional")}</span>}
      </span>
      {children}
      {hint && <span className="block text-[11px] text-gray-500 leading-snug">{hint}</span>}
    </label>
  );
}

export function AmountInput({
  value,
  onChange,
  autoFocus,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-400">৳</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0.00"
        className={`${inputClass} pl-7 tabular-nums font-semibold`}
      />
    </div>
  );
}

/** Confirmation dialog for voiding (reversing) a record — reason required. */
export function VoidDialog({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setReason("");
    setError(null);
    onClose();
  };

  const submit = async () => {
    if (reason.trim().length < 3) {
      setError(t("accounting.errors.FIN_REASON_REQUIRED"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason("");
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t("accounting.common.voidTitle")}
      onClose={close}
      footer={
        <>
          <Btn onClick={close}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="danger" loading={busy} onClick={submit}>
            {t("accounting.common.voidConfirm")}
          </Btn>
        </>
      }
    >
      <p className="text-sm text-gray-600">{t("accounting.common.voidDesc")}</p>
      <Field label={t("accounting.common.reason")}>
        <textarea
          className={`${inputClass} min-h-[80px]`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("accounting.common.voidReasonPlaceholder")}
          maxLength={500}
        />
      </Field>
      <InlineError message={error} />
    </Modal>
  );
}

/** Small transient success message. */
export function useFlash(): [string | null, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(id);
  }, [msg]);
  return [msg, setMsg];
}

export function Flash({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] bg-gray-900 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-xl"
      style={BENGALI_FONT_STYLE}
    >
      {message}
    </div>
  );
}

export const thClass = "px-3 py-2.5 text-left text-[11px] font-bold text-gray-500 whitespace-nowrap bg-gray-50 border-b border-gray-100";
export const tdClass = "px-3 py-2.5 text-sm text-gray-800 border-b border-gray-50 align-top";

export function TableWrap({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto -mx-4 sm:-mx-5">
      <div className="px-4 sm:px-5 min-w-full inline-block align-middle">{children}</div>
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="inline-flex bg-gray-100 rounded-xl p-1 gap-1 overflow-x-auto max-w-full no-scrollbar">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          onClick={() => onChange(it.value)}
          className={`min-h-[36px] px-3.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-colors ${
            value === it.value ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-800"
          }`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
