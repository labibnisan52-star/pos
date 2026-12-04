"use client";

/**
 * Simple "Accounts" screen for shop owners with no accounting background.
 * Everything here is read from / written to the same audited accounting
 * engine (17_accounting_module.sql) — this page only hides the jargon.
 */

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Banknote, FileText, Landmark, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { useTranslation, type Locale, type TranslationKey } from "@/lib/i18n";
import { addMonths, dhakaToday, monthStart, resolvePeriod, type PeriodPreset } from "@/lib/accounting/periods";
import { formatTaka, fromPaisa, parseAmount, subtractMoney, sumMoney, toPaisa } from "@/lib/accounting/money";
import { downloadText, toCsv } from "@/lib/accounting/export";
import type {
  AccountBalance,
  AccountType,
  BalancesResult,
  Category,
  ExpenseRecord,
  InventoryValuation,
  InvestmentRecord,
  LedgerResult,
  Position,
  ProfitLoss,
  SeriesResult,
  WithdrawalRecord,
} from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { categoryLabel } from "@/components/accounting/labels";
import { formatDate, formatMonth, inputClass, Modal } from "@/components/accounting/ui";

type T = (key: TranslationKey, vars?: Record<string, string | number>) => string;
type Kind = "invest" | "withdraw" | "reinvest" | "expense";
type Period = Extract<PeriodPreset, "month" | "year" | "all">;

const LANG_KEY = "rizq_accounts_lang";
const tk = (k: string) => k as TranslationKey;

/* ───────────────────────── small presentational pieces ───────────────────────── */

function Money({ v, tone }: { v: number | null | undefined; tone?: "green" | "red" | "auto" }) {
  const p = toPaisa(v ?? 0);
  const cls =
    p === 0
      ? "text-gray-400"
      : tone === "green"
        ? "text-emerald-700"
        : tone === "red" || (tone === "auto" && p < 0)
          ? "text-red-700"
          : "";
  return <span className={`tabular-nums whitespace-nowrap ${cls}`}>{formatTaka(v ?? 0)}</span>;
}

function Panel({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`bg-white rounded-2xl border border-gray-200/80 overflow-hidden ${className}`}>
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-gray-100">
        <h2 className="text-base font-bold text-gray-900">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Row({ label, value, strong, sub }: { label: string; value: React.ReactNode; strong?: boolean; sub?: string }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 px-5 py-2.5 ${strong ? "bg-gray-50 border-t border-gray-100" : ""}`}>
      <span className={`text-sm ${strong ? "font-bold text-gray-900" : "text-gray-600"}`}>
        {label}
        {sub && <span className="block text-[11px] text-gray-400 font-normal">{sub}</span>}
      </span>
      <span className={`text-sm ${strong ? "font-black text-gray-900" : "font-semibold text-gray-800"}`}>{value}</span>
    </div>
  );
}

const ACCOUNT_ICON: Record<AccountType, React.ElementType> = { cash: Banknote, bank: Landmark, mobile: Smartphone };

/* ───────────────────────── forms ───────────────────────── */

/** Existing entry being edited (fields mapped back to what the form shows). */
interface EditDraft {
  id: string;
  amount: number;
  date: string;
  accountId: string | null;
  who: string;
  usedFor: string;
  note: string;
  categoryId: string | null;
  /** Kept as-is so editing here never wipes data added on the detailed pages */
  extraNotes: string | null;
  attachment: string | null;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-bold text-gray-700">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-gray-500">{hint}</span>}
    </label>
  );
}

function AccountPicker({ accounts, value, onChange, t }: { accounts: AccountBalance[]; value: string; onChange: (v: string) => void; t: T }) {
  return (
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      {accounts.filter((a) => a.is_active).map((a) => (
        <option key={a.id} value={a.id}>
          {a.name} — {formatTaka(a.balance)}
        </option>
      ))}
      {accounts.length === 0 && <option value="">{t("accounting.common.selectAccount")}</option>}
    </select>
  );
}

function EntryForm({
  kind,
  t,
  accounts,
  categories,
  investorNames,
  availableProfit,
  hasInvestments,
  initial,
  onClose,
  onSaved,
}: {
  kind: Kind;
  initial?: EditDraft;
  t: T;
  accounts: AccountBalance[];
  categories: Category[];
  investorNames: string[];
  availableProfit: number;
  hasInvestments: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const errorText = useErrorText();
  const editing = Boolean(initial);
  const [idem] = useState(newIdempotencyKey);
  const firstCash = accounts.find((a) => a.is_active && a.account_type === "cash") ?? accounts.find((a) => a.is_active);
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [who, setWho] = useState(initial?.who ?? "");
  const [usedFor, setUsedFor] = useState(initial?.usedFor ?? "");
  const [account, setAccount] = useState(initial?.accountId ?? firstCash?.id ?? "");
  const [date, setDate] = useState(initial?.date ?? dhakaToday());
  const [note, setNote] = useState(initial?.note ?? "");
  const expenseCats = categories.filter((c) => c.kind === "expense" && c.is_active && c.manual_entry);
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? expenseCats[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = accounts.find((a) => a.id === account);

  const titles: Record<Kind, TranslationKey> = {
    invest: "accounting.simple.investTitle",
    withdraw: "accounting.simple.withdrawTitle",
    reinvest: "accounting.simple.reinvestTitle",
    expense: "accounting.simple.expenseTitle",
  };
  const hints: Partial<Record<Kind, TranslationKey>> = {
    invest: "accounting.simple.investHint",
    withdraw: "accounting.simple.withdrawHint",
    reinvest: "accounting.simple.reinvestHint",
  };

  const save = async () => {
    const amt = parseAmount(amount);
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    if (kind !== "reinvest" && !account) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    setBusy(true);
    setError(null);
    try {
      if (initial) {
        const reason = t("accounting.simple.editReason");
        if (kind === "invest" || kind === "reinvest") {
          await accPost("update-investment", {
            id: initial.id,
            amount: amt,
            txn_date: date,
            account_id: kind === "reinvest" ? null : account,
            source_of_funds: kind === "reinvest" ? t("accounting.simple.reinvestment") : who.trim() || t("accounting.simple.me"),
            description: usedFor,
            notes: note,
            reason,
          });
        } else if (kind === "withdraw") {
          await accPost("update-withdrawal", {
            id: initial.id,
            amount: amt,
            txn_date: date,
            account_id: account,
            description: note,
            notes: initial.extraNotes ?? "",
            reason,
            owner_name: who.trim() || t("accounting.simple.me"),
          });
        } else {
          const cat = expenseCats.find((c) => c.id === categoryId);
          if (!categoryId) return setError(t("accounting.errors.FIN_INVALID_CATEGORY"));
          await accPost("update-expense", {
            id: initial.id,
            category_id: categoryId,
            amount: amt,
            txn_date: date,
            account_id: account,
            description: note.trim() || categoryLabel(t, cat),
            notes: initial.extraNotes ?? "",
            attachment_path: initial.attachment,
            reason,
          });
        }
        onSaved();
        onClose();
        return;
      }
      if (kind === "invest") {
        await accPost("create-investment", {
          category: hasInvestments ? "additional" : "initial",
          amount: amt,
          txn_date: date,
          account_id: account,
          source_of_funds: who.trim() || t("accounting.simple.me"),
          description: usedFor,
          notes: note,
          idempotency_key: idem,
        });
      } else if (kind === "reinvest") {
        await accPost("create-investment", {
          category: "reinvestment",
          amount: amt,
          txn_date: date,
          source_of_funds: t("accounting.simple.reinvestment"),
          description: usedFor,
          notes: note,
          idempotency_key: idem,
        });
      } else if (kind === "withdraw") {
        await accPost("create-withdrawal", {
          amount: amt,
          txn_date: date,
          account_id: account,
          purpose: "personal_use",
          description: note,
          idempotency_key: idem,
          owner_name: who.trim() || t("accounting.simple.me"),
        });
      } else {
        const cat = expenseCats.find((c) => c.id === categoryId);
        await accPost("create-expense", {
          category_id: categoryId,
          amount: amt,
          txn_date: date,
          account_id: account,
          description: note.trim() || categoryLabel(t, cat),
          idempotency_key: idem,
        });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={
        editing
          ? `${t("accounting.simple.editTitle")} · ${t(
              kind === "invest"
                ? "accounting.simple.typeInvest"
                : kind === "reinvest"
                  ? "accounting.simple.typeReinvest"
                  : kind === "withdraw"
                    ? "accounting.simple.typeWithdraw"
                    : "accounting.simple.typeExpense"
            )}`
          : t(titles[kind])
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-xl border border-gray-200 text-sm font-bold text-gray-700 hover:bg-gray-50">
            {t("accounting.simple.cancel")}
          </button>
          <button type="button" disabled={busy} onClick={() => void save()} className="min-h-[44px] px-5 rounded-xl bg-black text-white text-sm font-bold hover:bg-gray-800 disabled:opacity-50">
            {busy ? t("accounting.common.saving") : t("accounting.simple.save")}
          </button>
        </>
      }
    >
      {hints[kind] && <p className="text-xs text-gray-600 bg-gray-50 rounded-xl px-3 py-2.5">{t(hints[kind]!)}</p>}
      {kind === "reinvest" && (
        <p className="text-xs font-bold text-gray-800">
          {t("accounting.simple.available", { amount: formatTaka(availableProfit) })}
        </p>
      )}

      <Field label={t("accounting.simple.amount")}>
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-400">৳</span>
          <input autoFocus inputMode="decimal" className={`${inputClass} pl-7 text-lg font-bold tabular-nums`} placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
      </Field>

      {kind === "invest" && (
        <Field label={t("accounting.simple.fromWhom")}>
          <input list="investor-names" className={inputClass} placeholder={t("accounting.simple.fromWhomPlaceholder")} value={who} onChange={(e) => setWho(e.target.value)} maxLength={120} />
          <datalist id="investor-names">
            {investorNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </Field>
      )}

      {kind === "withdraw" && (
        <Field label={t("accounting.simple.takenBy")}>
          <input list="owner-names" className={inputClass} placeholder={t("accounting.simple.takenByPlaceholder")} value={who} onChange={(e) => setWho(e.target.value)} maxLength={120} />
          <datalist id="owner-names">
            {investorNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </Field>
      )}

      {(kind === "invest" || kind === "reinvest") && (
        <Field label={t("accounting.simple.usedFor")}>
          <input
            className={inputClass}
            placeholder={t("accounting.simple.usedForPlaceholder")}
            value={usedFor}
            onChange={(e) => setUsedFor(e.target.value)}
            maxLength={200}
          />
          <span className="flex flex-wrap gap-1.5 pt-1">
            {(["useStock", "useShop", "useRent", "useEquipment", "useMarketing", "useOther"] as const).map((k) => {
              const label = t(tk(`accounting.simple.${k}`));
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setUsedFor(label)}
                  className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold ${
                    usedFor === label ? "bg-black text-white border-black" : "border-gray-200 text-gray-700 hover:bg-gray-50"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </span>
        </Field>
      )}

      {kind === "expense" && (
        <Field label={t("accounting.simple.category")}>
          <select className={inputClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {expenseCats.map((c) => (
              <option key={c.id} value={c.id}>
                {categoryLabel(t, c)}
              </option>
            ))}
          </select>
        </Field>
      )}

      {kind !== "reinvest" && (
        <Field
          label={
            kind === "invest" ? t("accounting.simple.intoAccount") : kind === "withdraw" ? t("accounting.simple.fromAccount") : t("accounting.simple.paidFrom")
          }
          hint={kind !== "invest" && selected ? t("accounting.simple.available", { amount: formatTaka(selected.balance) }) : undefined}
        >
          <AccountPicker accounts={accounts} value={account} onChange={setAccount} t={t} />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={t("accounting.simple.date")}>
          <input type="date" className={inputClass} value={date} max={dhakaToday()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t("accounting.simple.note")}>
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
      </div>

      {error && <p role="alert" className="text-sm font-semibold text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
    </Modal>
  );
}

function AddAccountForm({ t, balances, onClose, onSaved }: { t: T; balances: BalancesResult; onClose: () => void; onSaved: () => void }) {
  const errorText = useErrorText();
  const [type, setType] = useState<AccountType>("mobile");
  const [name, setName] = useState("bKash");
  const [opening, setOpening] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickType = (ty: AccountType) => {
    setType(ty);
    setName(ty === "mobile" ? "bKash" : ty === "bank" ? "Bank account" : "Cash in hand");
  };

  const save = async () => {
    const amt = opening.trim() ? parseAmount(opening, { allowZero: true }) : "0.00";
    if (!name.trim()) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    setBusy(true);
    setError(null);
    try {
      const id = await accPost<string>("save-account", {
        name,
        account_type: type,
        provider: type === "cash" ? null : name,
        opening_balance: amt,
        opening_date: dhakaToday(),
      });
      // Route POS card / mobile payments to the first matching account automatically
      const unmapped = new Set(balances.methods.filter((m) => !m.account_id).map((m) => m.method_key));
      const routes = type === "mobile" ? ["mobile", "mobile banking"] : type === "bank" ? ["card"] : [];
      for (const method of routes) {
        if (unmapped.has(method)) await accPost("set-method-account", { method, account_id: id });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={t("accounting.simple.addAccount").replace("+ ", "")}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-xl border border-gray-200 text-sm font-bold text-gray-700">
            {t("accounting.simple.cancel")}
          </button>
          <button type="button" disabled={busy} onClick={() => void save()} className="min-h-[44px] px-5 rounded-xl bg-black text-white text-sm font-bold disabled:opacity-50">
            {busy ? t("accounting.common.saving") : t("accounting.simple.save")}
          </button>
        </>
      }
    >
      <Field label={t("accounting.simple.accountType")}>
        <div className="grid grid-cols-3 gap-2">
          {(["cash", "mobile", "bank"] as AccountType[]).map((ty) => {
            const Icon = ACCOUNT_ICON[ty];
            const label = ty === "cash" ? t("accounting.simple.typeCash") : ty === "bank" ? t("accounting.simple.typeBank") : t("accounting.simple.typeMobile");
            return (
              <button
                key={ty}
                type="button"
                onClick={() => pickType(ty)}
                className={`min-h-[52px] rounded-xl border px-2 text-[11px] font-bold flex flex-col items-center justify-center gap-1 ${
                  type === ty ? "bg-black text-white border-black" : "border-gray-200 text-gray-700"
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label={t("accounting.simple.accountName")}>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      <Field label={t("accounting.simple.startingBalance")}>
        <input inputMode="decimal" className={`${inputClass} tabular-nums`} placeholder="0" value={opening} onChange={(e) => setOpening(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-sm font-semibold text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
    </Modal>
  );
}

function RemoveDialog({ t, onClose, onConfirm }: { t: T; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const errorText = useErrorText();
  const [reason, setReason] = useState(t("accounting.simple.removeDefaultReason"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      title={t("accounting.simple.removeTitle")}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="min-h-[44px] px-4 rounded-xl border border-gray-200 text-sm font-bold text-gray-700">
            {t("accounting.simple.cancel")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(reason);
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
            className="min-h-[44px] px-5 rounded-xl bg-red-600 text-white text-sm font-bold disabled:opacity-50"
          >
            {t("accounting.simple.remove")}
          </button>
        </>
      }
    >
      <p className="text-sm text-gray-600">{t("accounting.simple.removeDesc")}</p>
      <Field label={t("accounting.simple.removeReason")}>
        <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </Field>
      {error && <p role="alert" className="text-sm font-semibold text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
    </Modal>
  );
}

/* ───────────────────────── page ───────────────────────── */

interface OwnerEntry {
  id: string;
  kind: "in" | "out";
  date: string;
  created: string;
  amount: number;
  accountId: string | null;
  text: string;
}

interface OwnerSummary {
  key: string;
  name: string;
  inPaisa: number;
  outPaisa: number;
  entries: OwnerEntry[];
}

/** One owner's window: put in, taken out, equity and every entry. */
function OwnerDialog({
  t,
  owner,
  sharePct,
  accName,
  onClose,
}: {
  t: T;
  owner: OwnerSummary;
  sharePct: number;
  accName: (id: string | null) => string;
  onClose: () => void;
}) {
  const equity = fromPaisa(owner.inPaisa - owner.outPaisa);
  return (
    <Modal open wide title={owner.name} onClose={onClose}>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-emerald-50 px-3 py-2.5">
          <p className="text-[11px] font-semibold text-emerald-800">{t("accounting.simple.ownerInvested")}</p>
          <p className="text-base font-black text-emerald-800 tabular-nums">{formatTaka(fromPaisa(owner.inPaisa))}</p>
        </div>
        <div className="rounded-xl bg-red-50 px-3 py-2.5">
          <p className="text-[11px] font-semibold text-red-700">{t("accounting.simple.ownerTaken")}</p>
          <p className="text-base font-black text-red-700 tabular-nums">{formatTaka(fromPaisa(owner.outPaisa))}</p>
        </div>
        <div className="rounded-xl bg-gray-900 px-3 py-2.5 text-white">
          <p className="text-[11px] font-semibold text-gray-300">{t("accounting.simple.ownerEquity")}</p>
          <p className="text-base font-black tabular-nums">{formatTaka(equity)}</p>
        </div>
      </div>
      <p className="text-[11px] text-gray-500">
        {sharePct > 0 && <span className="font-semibold text-gray-700">{t("accounting.simple.ownerShare", { pct: sharePct })} · </span>}
        {t("accounting.simple.ownerEquityNote")}
      </p>
      {owner.entries.length === 0 ? (
        <p className="text-sm text-gray-500">{t("accounting.simple.ownerNoEntries")}</p>
      ) : (
        <div className="rounded-xl border border-gray-100 divide-y divide-gray-50 max-h-[50dvh] overflow-y-auto">
          {owner.entries.map((e) => (
            <div key={`${e.kind}-${e.id}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  <span className={`mr-1.5 inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold ${e.kind === "in" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                    {t(e.kind === "in" ? "accounting.simple.ownerInvested" : "accounting.simple.ownerTaken")}
                  </span>
                  {formatDate(e.date)}
                </p>
                <p className="text-[11px] text-gray-500 truncate">{[accName(e.accountId), e.text].filter((x) => x && x !== "—").join(" · ")}</p>
              </div>
              <span className={`text-sm font-black tabular-nums whitespace-nowrap ${e.kind === "in" ? "text-emerald-700" : "text-red-700"}`}>
                {e.kind === "in" ? "+" : "−"}
                {formatTaka(e.amount)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

interface HistoryRow {
  id: string;
  kind: Kind;
  date: string;
  created: string;
  amount: number;
  text: string;
  accountId: string | null;
  draft: EditDraft;
}

export default function SimpleAccountsPage() {
  const [locale, setLocale] = useState<Locale>("en");
  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem(LANG_KEY) : null;
    if (saved === "bn" || saved === "en") {
      const id = setTimeout(() => setLocale(saved), 0);
      return () => clearTimeout(id);
    }
  }, []);
  const { t } = useTranslation(locale);
  const switchLocale = (l: Locale) => {
    setLocale(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      // ignore
    }
  };

  const [period, setPeriod] = useState<Period>("all");
  const range = useMemo(() => resolvePeriod(period), [period]);
  const today = dhakaToday();
  const seriesFrom = addMonths(monthStart(today), -5);

  const position = useAccData<Position>("position");
  const balances = useAccData<BalancesResult>("balances");
  const pl = useAccData<ProfitLoss>("profit-loss", { from: range.from, to: range.to });
  const purchases = useAccData<LedgerResult>("ledger", { from: range.from, to: range.to, types: "purchase", cashOnly: true, limit: 1 });
  const inventory = useAccData<InventoryValuation>("inventory", { threshold: 5 });
  const series = useAccData<SeriesResult>("series", { from: seriesFrom, to: today, bucket: "month" });
  const investments = useAccData<InvestmentRecord[]>("investments");
  const withdrawals = useAccData<WithdrawalRecord[]>("withdrawals");
  const expenses = useAccData<ExpenseRecord[]>("expenses", { limit: 2000 });
  const categories = useAccData<Category[]>("categories");

  const [form, setForm] = useState<Kind | "account" | null>(null);
  const [removing, setRemoving] = useState<HistoryRow | null>(null);
  const [editingRow, setEditingRow] = useState<HistoryRow | null>(null);
  const [historyType, setHistoryType] = useState<Kind | "all">("all");
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 3000);
    return () => clearTimeout(id);
  }, [flash]);

  const reloadAll = () => {
    for (const r of [position, balances, pl, purchases, inventory, series, investments, withdrawals, expenses]) r.reload();
  };

  const accounts = useMemo(() => balances.data?.accounts ?? [], [balances.data]);
  const accName = (id: string | null) => (id ? accounts.find((a) => a.id === id)?.name ?? "—" : "—");
  const eq = position.data?.equity;
  const availableProfit = eq
    ? Math.max(0, subtractMoney(subtractMoney(eq.net_profit_all_time, eq.reinvested), eq.withdrawals))
    : 0;

  const activeInvestments = useMemo(() => (investments.data ?? []).filter((i) => i.status !== "void"), [investments.data]);

  /** Per owner: money put in (investments) vs taken out (withdrawals). */
  const owners = useMemo(() => {
    const me = t("accounting.simple.me");
    const map = new Map<string, OwnerSummary>();
    const get = (raw: string | null | undefined) => {
      const name = (raw || "").trim() || me;
      const key = name.toLowerCase();
      let o = map.get(key);
      if (!o) {
        o = { key, name, inPaisa: 0, outPaisa: 0, entries: [] };
        map.set(key, o);
      }
      return o;
    };
    for (const i of activeInvestments) {
      if (i.category === "reinvestment") continue;
      const o = get(i.source_of_funds);
      o.inPaisa += toPaisa(i.amount);
      o.entries.push({ id: i.id, kind: "in", date: i.txn_date, created: i.created_at, amount: i.amount, accountId: i.account_id, text: [i.description, i.notes].filter(Boolean).join(" · ") });
    }
    for (const w of withdrawals.data ?? []) {
      if (w.status === "void") continue;
      const o = get(w.owner_name);
      o.outPaisa += toPaisa(w.amount);
      o.entries.push({ id: w.id, kind: "out", date: w.txn_date, created: w.created_at, amount: w.amount, accountId: w.account_id, text: w.description ?? "" });
    }
    const list = Array.from(map.values());
    for (const o of list) o.entries.sort((a, b) => b.date.localeCompare(a.date) || (b.created || "").localeCompare(a.created || ""));
    return list.sort((a, b) => b.inPaisa - b.outPaisa - (a.inPaisa - a.outPaisa));
  }, [activeInvestments, withdrawals.data, t]);
  const totalCapitalPaisa = owners.reduce((s, o) => s + o.inPaisa, 0);
  const ownerNames = useMemo(() => owners.map((o) => o.name), [owners]);
  const [ownerOpen, setOwnerOpen] = useState<string | null>(null);
  const openOwner = owners.find((o) => o.key === ownerOpen) ?? null;

  const uses = useMemo(() => {
    const map = new Map<string, { name: string; paisa: number }>();
    for (const i of activeInvestments) {
      const name = (i.description || "").trim() || t("accounting.simple.notSpecified");
      const key = name.toLowerCase();
      const cur = map.get(key) ?? { name, paisa: 0 };
      cur.paisa += toPaisa(i.amount);
      map.set(key, cur);
    }
    return Array.from(map.values())
      .map((x) => ({ name: x.name, amount: fromPaisa(x.paisa) }))
      .sort((a, b) => b.amount - a.amount);
  }, [activeInvestments, t]);

  const history: HistoryRow[] = useMemo(() => {
    const rows: HistoryRow[] = [];
    for (const i of activeInvestments) {
      rows.push({
        id: i.id,
        kind: i.category === "reinvestment" ? "reinvest" : "invest",
        date: i.txn_date,
        created: i.created_at,
        amount: i.amount,
        text: [i.category === "reinvestment" ? "" : i.source_of_funds, i.description, i.notes].filter(Boolean).join(" · "),
        accountId: i.account_id,
        draft: {
          id: i.id,
          amount: i.amount,
          date: i.txn_date,
          accountId: i.account_id,
          who: i.category === "reinvestment" ? "" : i.source_of_funds ?? "",
          usedFor: i.description ?? "",
          note: i.notes ?? "",
          categoryId: null,
          extraNotes: null,
          attachment: i.attachment_path,
        },
      });
    }
    for (const w of withdrawals.data ?? []) {
      if (w.status === "void") continue;
      rows.push({
        id: w.id,
        kind: "withdraw",
        date: w.txn_date,
        created: w.created_at,
        amount: w.amount,
        text: [w.owner_name?.trim() || t("accounting.simple.me"), w.description].filter(Boolean).join(" · "),
        accountId: w.account_id,
        draft: {
          id: w.id,
          amount: w.amount,
          date: w.txn_date,
          accountId: w.account_id,
          who: w.owner_name ?? "",
          usedFor: "",
          note: w.description ?? "",
          categoryId: null,
          extraNotes: w.notes,
          attachment: null,
        },
      });
    }
    for (const e of expenses.data ?? []) {
      if ((e.status ?? "active") === "void") continue;
      const cat = (categories.data ?? []).find((c) => c.id === e.category_id);
      rows.push({
        id: e.id,
        kind: "expense",
        date: e.expense_date,
        created: e.created_at,
        amount: e.amount,
        text: [categoryLabel(t, cat ?? null, e.category), e.description].filter(Boolean).join(" · "),
        accountId: e.account_id,
        draft: {
          id: e.id,
          amount: e.amount,
          date: e.expense_date,
          accountId: e.account_id,
          who: "",
          usedFor: "",
          note: e.description ?? "",
          categoryId: e.category_id,
          extraNotes: e.notes,
          attachment: e.attachment_path,
        },
      });
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date) || (b.created || "").localeCompare(a.created || ""));
  }, [activeInvestments, withdrawals.data, expenses.data, categories.data, t]);

  const shownHistory = history.filter((h) => historyType === "all" || h.kind === historyType).slice(0, 100);

  const monthly = useMemo(() => {
    const byMonth = new Map<string, { w: number; r: number }>();
    for (const h of history) {
      if (h.kind !== "withdraw" && h.kind !== "reinvest") continue;
      const m = h.date.slice(0, 7);
      const cur = byMonth.get(m) ?? { w: 0, r: 0 };
      if (h.kind === "withdraw") cur.w += toPaisa(h.amount);
      else cur.r += toPaisa(h.amount);
      byMonth.set(m, cur);
    }
    return (series.data?.series ?? [])
      .map((p) => {
        const m = p.bucket.slice(0, 7);
        const x = byMonth.get(m) ?? { w: 0, r: 0 };
        return {
          month: p.bucket,
          profit: p.net_profit,
          withdrawal: fromPaisa(x.w),
          reinvest: fromPaisa(x.r),
          retained: fromPaisa(toPaisa(p.net_profit) - x.w),
        };
      })
      .reverse();
  }, [series.data, history]);

  const kindLabel = (k: Kind) =>
    t(tk(`accounting.simple.${k === "invest" ? "typeInvest" : k === "withdraw" ? "typeWithdraw" : k === "reinvest" ? "typeReinvest" : "typeExpense"}`));

  const exportCsv = () => {
    const csv = toCsv({
      title: t("accounting.simple.historyTitle"),
      generatedAt: new Date().toISOString(),
      sections: [
        {
          title: t("accounting.simple.historyTitle"),
          columns: [
            { key: "date", label: t("accounting.simple.date") },
            { key: "type", label: t("accounting.common.type") },
            { key: "text", label: t("accounting.simple.note") },
            { key: "account", label: t("accounting.common.account") },
            { key: "amount", label: t("accounting.simple.amount"), type: "money" },
          ],
          rows: history.map((h) => ({ date: h.date, type: kindLabel(h.kind), text: h.text, account: accName(h.accountId), amount: h.amount })),
        },
      ],
    });
    downloadText(csv, `accounts-${today}.csv`, "text/csv;charset=utf-8");
  };

  const ready = Boolean(balances.data && categories.data);
  const p = pl.data;
  const inv = inventory.data;
  const firstError = [position, balances, pl, inventory].find((r) => r.error)?.error;
  const errorText = useErrorText();

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto w-full space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-gray-900">{t("accounting.simple.title")}</h1>
          <p className="text-sm text-gray-500 mt-1">{t("accounting.simple.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full border border-gray-200 bg-white p-1" role="group" aria-label={t("accounting.simple.language")}>
            {(["bn", "en"] as Locale[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => switchLocale(l)}
                className={`min-h-[34px] px-3 rounded-full text-xs font-bold ${locale === l ? "bg-black text-white" : "text-gray-600"}`}
              >
                {l === "bn" ? "বাং" : "EN"}
              </button>
            ))}
          </div>
          <button type="button" onClick={exportCsv} className="min-h-[42px] px-4 rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-800 hover:bg-gray-50">
            {t("accounting.simple.exportCsv")}
          </button>
        </div>
      </div>

      {firstError && (
        <p role="alert" className="rounded-xl bg-red-50 border border-red-100 px-4 py-3 text-sm font-semibold text-red-800">
          {errorText(firstError)}
        </p>
      )}

      {/* Equity + actions */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.4fr_1fr] gap-4">
        <section className="bg-white rounded-2xl border border-gray-200/80 overflow-hidden">
          <div className="px-6 py-5">
            <p className="text-sm text-gray-500">{t("accounting.simple.ownersEquity")}</p>
            <p className="text-4xl font-black text-gray-900 mt-1">{eq ? <Money v={eq.owner_equity} tone="auto" /> : "—"}</p>
            <p className="text-[11px] text-gray-400 mt-1">{t("accounting.simple.ownersEquityHint")}</p>
          </div>
          <div className="grid grid-cols-2 border-t border-gray-100">
            <div className="px-6 py-4 border-r border-gray-100">
              <p className="text-sm text-gray-500">{t("accounting.simple.withdrawableProfit")}</p>
              <p className="text-xl font-black text-emerald-700 mt-1">{eq ? <Money v={availableProfit} /> : "—"}</p>
            </div>
            <div className="px-6 py-4">
              <p className="text-sm text-gray-500">{t("accounting.simple.totalNetProfit")}</p>
              <p className="text-xl font-black mt-1">{eq ? <Money v={eq.net_profit_all_time} tone="auto" /> : "—"}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 border-t border-gray-100 bg-gray-50/60">
            {[
              { label: t("accounting.simple.totalInvested"), v: eq?.external_capital, tone: undefined },
              { label: t("accounting.simple.totalWithdrawn"), v: eq?.withdrawals, tone: "red" as const },
              { label: t("accounting.simple.reinvestment"), v: eq?.reinvested, tone: "green" as const },
            ].map((c, i) => (
              <div key={i} className={`px-6 py-3.5 ${i < 2 ? "border-r border-gray-100" : ""}`}>
                <p className="text-xs text-gray-500">{c.label}</p>
                <p className="text-base font-bold mt-0.5">{eq ? <Money v={c.v} tone={c.tone} /> : "—"}</p>
              </div>
            ))}
          </div>
        </section>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <button type="button" disabled={!ready} onClick={() => setForm("invest")} className="min-h-[56px] rounded-2xl bg-black text-white text-base font-bold hover:bg-gray-800 disabled:opacity-50">
              {t("accounting.simple.invest")}
            </button>
            <button type="button" disabled={!ready} onClick={() => setForm("expense")} className="min-h-[56px] rounded-2xl bg-white border border-gray-200 text-base font-bold text-gray-900 hover:bg-gray-50 disabled:opacity-50">
              {t("accounting.simple.addExpense")}
            </button>
            <button type="button" disabled={!ready} onClick={() => setForm("withdraw")} className="min-h-[56px] rounded-2xl bg-white border border-gray-200 text-base font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">
              {t("accounting.simple.withdraw")}
            </button>
            <button type="button" disabled={!ready} onClick={() => setForm("reinvest")} className="min-h-[56px] rounded-2xl bg-white border border-gray-200 text-base font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
              {t("accounting.simple.reinvest")}
            </button>
          </div>

          <Panel title={t("accounting.simple.ownersTitle")}>
            {owners.length === 0 ? (
              <p className="px-5 py-4 text-sm text-gray-500">{t("accounting.simple.ownersEmpty")}</p>
            ) : (
              <>
                <p className="px-5 pt-3 text-[11px] text-gray-500">{t("accounting.simple.ownersHint")}</p>
                <div className="divide-y divide-gray-50">
                  {owners.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      onClick={() => setOwnerOpen(o.key)}
                      className="w-full text-left px-5 py-3 hover:bg-gray-50 transition-colors"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-bold text-gray-900 truncate">{o.name}</span>
                        <span className="text-sm font-black text-gray-900">
                          <Money v={fromPaisa(o.inPaisa - o.outPaisa)} tone="auto" />
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-3 text-[11px] text-gray-500">
                        <span>
                          {t("accounting.simple.ownerInvested")} <Money v={fromPaisa(o.inPaisa)} /> · {t("accounting.simple.ownerTaken")}{" "}
                          <Money v={fromPaisa(o.outPaisa)} tone="red" />
                        </span>
                        <span className="font-semibold text-gray-700 shrink-0">{t("accounting.simple.ownerView")} ›</span>
                      </div>
                    </button>
                  ))}
                </div>
                {owners.length > 1 && (
                  <Row
                    strong
                    label={t("accounting.simple.ownersTotal")}
                    value={<Money v={fromPaisa(owners.reduce((s, o) => s + o.inPaisa - o.outPaisa, 0))} tone="auto" />}
                  />
                )}
              </>
            )}
          </Panel>

          <Panel title={t("accounting.simple.whereTitle")}>
            {uses.length === 0 ? (
              <p className="px-5 py-4 text-sm text-gray-500">{t("accounting.simple.investorsEmpty")}</p>
            ) : (
              <div className="divide-y divide-gray-50">
                {uses.map((x) => (
                  <Row key={x.name} label={x.name} value={<Money v={x.amount} />} />
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* The four simple accounts */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex bg-white border border-gray-200 rounded-xl p-1 gap-1">
          {(["month", "year", "all"] as Period[]).map((pp) => (
            <button
              key={pp}
              type="button"
              onClick={() => setPeriod(pp)}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold ${period === pp ? "bg-black text-white" : "text-gray-600 hover:bg-gray-100"}`}
            >
              {t(tk(`accounting.simple.period${pp === "month" ? "Month" : pp === "year" ? "Year" : "All"}`))}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <Panel title={t("accounting.simple.sellingTitle")}>
          <Row label={t("accounting.simple.sellingSales")} value={p ? <Money v={p.gross_sales} /> : "—"} sub={p ? t("accounting.simple.sellingOrders", { count: p.order_count }) : undefined} />
          <Row label={t("accounting.simple.sellingLess")} value={p ? <Money v={-sumMoney([p.discounts, p.returns])} tone="red" /> : "—"} />
          <Row label={t("accounting.simple.sellingNet")} value={p ? <Money v={p.net_sales} /> : "—"} strong />
          <Row label={t("accounting.simple.sellingDues")} value={position.data ? <Money v={position.data.receivables} /> : "—"} />
        </Panel>

        <Panel title={t("accounting.simple.purchaseTitle")}>
          <Row
            label={t("accounting.simple.purchaseTotal")}
            value={purchases.data ? <Money v={purchases.data.total_credit} /> : "—"}
            sub={purchases.data ? t("accounting.simple.purchaseCount", { count: purchases.data.total }) : undefined}
            strong
          />
          <p className="px-5 py-3 text-[11px] text-gray-500">{t("accounting.simple.purchaseNote")}</p>
        </Panel>

        <Panel title={t("accounting.simple.profitTitle")}>
          <Row label={t("accounting.simple.sellingNet")} value={p ? <Money v={sumMoney([p.net_sales, p.operating_income])} /> : "—"} />
          <Row label={t("accounting.simple.profitCost")} value={p ? <Money v={-p.cogs} tone="red" /> : "—"} />
          <Row label={t("accounting.simple.profitGross")} value={p ? <Money v={p.gross_profit} tone="auto" /> : "—"} />
          <Row label={t("accounting.simple.profitExpenses")} value={p ? <Money v={-p.total_expenses} tone="red" /> : "—"} />
          <Row label={t("accounting.simple.profitNet")} value={p ? <Money v={p.net_profit} tone="auto" /> : "—"} strong />
        </Panel>

        <Panel title={t("accounting.simple.stockTitle")}>
          <Row label={t("accounting.simple.stockValue")} value={inv ? <Money v={inv.selling_value} /> : "—"} />
          <Row label={t("accounting.simple.stockCost")} value={inv ? <Money v={-inv.cost_value} tone="red" /> : "—"} />
          <Row
            label={t("accounting.simple.stockProfit")}
            value={inv ? <Money v={inv.potential_gross_profit} tone="green" /> : "—"}
            sub={inv ? t("accounting.simple.stockItems", { qty: Number(inv.total_stock_qty).toLocaleString("en-US") }) : undefined}
            strong
          />
        </Panel>
      </div>

      {/* Balances + monthly */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel
          title={t("accounting.simple.balanceTitle")}
          right={
            <div className="flex items-center gap-3">
              <span className="text-base font-black">{position.data ? <Money v={position.data.available_money} tone="auto" /> : "—"}</span>
              <button type="button" disabled={!balances.data} onClick={() => setForm("account")} className="min-h-[34px] px-3 rounded-lg border border-gray-200 text-xs font-bold text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1 disabled:opacity-50">
                <Plus className="w-3.5 h-3.5" />
                {t("accounting.simple.addAccount").replace("+ ", "")}
              </button>
            </div>
          }
        >
          <div className="divide-y divide-gray-50">
            {accounts.filter((a) => a.is_active).map((a) => {
              const Icon = ACCOUNT_ICON[a.account_type];
              return (
                <div key={a.id} className="flex items-center gap-3 px-5 py-3.5">
                  <span className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center shrink-0">
                    <Icon className="w-4.5 h-4.5 text-gray-600" />
                  </span>
                  <span className="flex-1 text-sm font-semibold text-gray-900">{a.name}</span>
                  <span className="text-base font-bold"><Money v={a.balance} tone="auto" /></span>
                </div>
              );
            })}
          </div>
          {balances.data && toPaisa(balances.data.unassigned_balance) !== 0 && (
            <p className="px-5 py-3 text-[11px] text-amber-800 bg-amber-50 border-t border-amber-100">
              {t("accounting.simple.unassignedNote", { amount: formatTaka(balances.data.unassigned_balance) })}
            </p>
          )}
        </Panel>

        <Panel title={t("accounting.simple.monthlyTitle")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="text-xs text-gray-500">
                  <th className="text-left font-semibold px-5 py-2.5">{t("accounting.simple.month")}</th>
                  <th className="text-right font-semibold px-3 py-2.5">{t("accounting.simple.netProfit")}</th>
                  <th className="text-right font-semibold px-3 py-2.5">{t("accounting.simple.withdrawal")}</th>
                  <th className="text-right font-semibold px-3 py-2.5">{t("accounting.simple.reinv")}</th>
                  <th className="text-right font-semibold px-5 py-2.5">{t("accounting.simple.retained")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {monthly.map((m) => (
                  <tr key={m.month}>
                    <td className="px-5 py-3 font-medium text-gray-800">{formatMonth(m.month)}</td>
                    <td className="px-3 py-3 text-right font-semibold"><Money v={m.profit} tone="auto" /></td>
                    <td className="px-3 py-3 text-right"><Money v={m.withdrawal} tone="red" /></td>
                    <td className="px-3 py-3 text-right"><Money v={m.reinvest} tone="green" /></td>
                    <td className="px-5 py-3 text-right font-semibold"><Money v={m.retained} tone={toPaisa(m.retained) < 0 ? "red" : "green"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {/* History */}
      <Panel
        title={t("accounting.simple.historyTitle")}
        right={
          <select className="min-h-[38px] px-3 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-800" value={historyType} onChange={(e) => setHistoryType(e.target.value as Kind | "all")} aria-label={t("accounting.simple.allTypes")}>
            <option value="all">{t("accounting.simple.allTypes")}</option>
            <option value="invest">{t("accounting.simple.typeInvest")}</option>
            <option value="expense">{t("accounting.simple.typeExpense")}</option>
            <option value="withdraw">{t("accounting.simple.typeWithdraw")}</option>
            <option value="reinvest">{t("accounting.simple.typeReinvest")}</option>
          </select>
        }
      >
        {shownHistory.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-gray-500">{t("accounting.simple.empty")}</p>
        ) : (
          <div className="divide-y divide-gray-50">
            {shownHistory.map((h) => {
              const sign = h.kind === "invest" || h.kind === "reinvest" ? 1 : -1;
              const badge = {
                invest: "bg-gray-900 text-white",
                reinvest: "bg-emerald-50 text-emerald-800",
                withdraw: "bg-red-50 text-red-700",
                expense: "bg-amber-50 text-amber-800",
              }[h.kind];
              return (
                <div key={`${h.kind}-${h.id}`} className="flex items-center gap-3 px-5 py-3">
                  <span className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold ${badge}`}>{kindLabel(h.kind)}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{h.text || "—"}</p>
                    <p className="text-[11px] text-gray-500">
                      {formatDate(h.date)}
                      {h.accountId ? ` · ${accName(h.accountId)}` : ""}
                    </p>
                  </div>
                  <span className={`text-sm font-bold ${sign > 0 ? "text-gray-900" : "text-red-700"}`}>
                    {sign > 0 ? "+" : "−"}
                    {formatTaka(h.amount)}
                  </span>
                  <button
                    type="button"
                    disabled={!ready}
                    onClick={() => setEditingRow(h)}
                    aria-label={t("accounting.simple.edit")}
                    title={t("accounting.simple.edit")}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-900 hover:bg-gray-100 disabled:opacity-40"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(h)}
                    aria-label={t("accounting.simple.remove")}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <div className="flex justify-center pb-4">
        <Link href="/dashboard/accounting/overview" className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-gray-900">
          <FileText className="w-3.5 h-3.5" />
          {t("accounting.simple.details")}
        </Link>
      </div>

      {form && form !== "account" && balances.data && categories.data && (
        <EntryForm
          kind={form}
          t={t}
          accounts={accounts}
          categories={categories.data}
          investorNames={ownerNames}
          availableProfit={availableProfit}
          hasInvestments={activeInvestments.some((i) => i.category !== "reinvestment")}
          onClose={() => setForm(null)}
          onSaved={() => {
            setFlash(t("accounting.simple.saved"));
            reloadAll();
          }}
        />
      )}
      {editingRow && balances.data && categories.data && (
        <EntryForm
          key={`${editingRow.kind}-${editingRow.id}`}
          kind={editingRow.kind}
          t={t}
          accounts={accounts}
          categories={categories.data}
          investorNames={ownerNames}
          availableProfit={
            editingRow.kind === "reinvest" ? fromPaisa(toPaisa(availableProfit) + toPaisa(editingRow.amount)) : availableProfit
          }
          hasInvestments
          initial={editingRow.draft}
          onClose={() => setEditingRow(null)}
          onSaved={() => {
            setFlash(t("accounting.simple.saved"));
            reloadAll();
          }}
        />
      )}
      {form === "account" && balances.data && (
        <AddAccountForm
          t={t}
          balances={balances.data}
          onClose={() => setForm(null)}
          onSaved={() => {
            setFlash(t("accounting.simple.saved"));
            reloadAll();
          }}
        />
      )}
      {openOwner && (
        <OwnerDialog
          t={t}
          owner={openOwner}
          sharePct={totalCapitalPaisa > 0 ? Math.round((openOwner.inPaisa / totalCapitalPaisa) * 1000) / 10 : 0}
          accName={accName}
          onClose={() => setOwnerOpen(null)}
        />
      )}
      {removing && (
        <RemoveDialog
          t={t}
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            const kind = removing.kind === "invest" || removing.kind === "reinvest" ? "investment" : removing.kind === "withdraw" ? "withdrawal" : "expense";
            await accPost("void-record", { kind, id: removing.id, reason });
            setFlash(t("accounting.simple.removed"));
            reloadAll();
          }}
        />
      )}
      {flash && (
        <div role="status" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] bg-gray-900 text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-xl">
          {flash}
        </div>
      )}
    </div>
  );
}
