"use client";

import React, { useMemo, useState } from "react";
import { Pencil, Plus, Tag } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { dhakaToday } from "@/lib/accounting/periods";
import { parseAmount, sumMoney } from "@/lib/accounting/money";
import type { BalancesResult, Category, ExpenseRecord, IncomeRecord, ProfitLoss } from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { AccountSelect, CategorySelect } from "@/components/accounting/selects";
import { AttachmentField, AttachmentLink } from "@/components/accounting/AttachmentField";
import { categoryLabel, plGroupLabel } from "@/components/accounting/labels";
import {
  AmountInput,
  Badge,
  Btn,
  Card,
  EmptyState,
  ErrorBox,
  Field,
  Flash,
  formatDate,
  InlineError,
  inputClass,
  Modal,
  Money,
  Notice,
  PageShell,
  SkeletonRows,
  StatCard,
  StatGrid,
  TableWrap,
  Tabs,
  tdClass,
  thClass,
  useFlash,
  VoidDialog,
} from "@/components/accounting/ui";

type Kind = "expense" | "income";

interface EntryDraft {
  id?: string;
  category_id: string;
  amount: string;
  txn_date: string;
  account_id: string;
  description: string;
  notes: string;
  attachment_path: string | null;
}

function EntryForm({
  kind,
  initial,
  categories,
  balances,
  onClose,
  onSaved,
}: {
  kind: Kind;
  initial: EntryDraft;
  categories: Category[];
  balances: BalancesResult;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [idem] = useState(newIdempotencyKey);
  const [d, setD] = useState<EntryDraft>(initial);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = Boolean(initial.id);
  const set = <K extends keyof EntryDraft>(k: K, v: EntryDraft[K]) => setD((prev) => ({ ...prev, [k]: v }));
  const selectedCat = categories.find((c) => c.id === d.category_id);
  const isBillLike = selectedCat && ["shop_rent", "electricity_bill", "internet_bill", "water_bill"].includes(selectedCat.code);

  const submit = async () => {
    const amount = parseAmount(d.amount);
    if (!amount) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    if (!d.category_id || !d.account_id || !d.description.trim()) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    setBusy(true);
    setError(null);
    try {
      const payload = {
        category_id: d.category_id,
        amount,
        txn_date: d.txn_date,
        account_id: d.account_id,
        description: d.description,
        notes: d.notes,
        attachment_path: d.attachment_path,
      };
      if (editing) {
        await accPost(kind === "expense" ? "update-expense" : "update-income", { ...payload, id: initial.id, reason });
      } else {
        await accPost(kind === "expense" ? "create-expense" : "create-income", { ...payload, idempotency_key: idem });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const title = editing
    ? t(kind === "expense" ? "accounting.incomeExpenses.editExpense" : "accounting.incomeExpenses.editIncome")
    : t(kind === "expense" ? "accounting.incomeExpenses.addExpense" : "accounting.incomeExpenses.addIncome");

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit}>{t("accounting.common.save")}</Btn>
        </>
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.category")}>
          <CategorySelect
            categories={categories}
            kind={kind}
            value={d.category_id}
            onChange={(v) => set("category_id", v)}
            exclude={kind === "expense" ? ["employee_salary"] : []}
          />
        </Field>
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={d.amount} onChange={(v) => set("amount", v)} autoFocus />
        </Field>
      </div>
      {kind === "expense" && (
        <p className="text-[11px] text-gray-500 -mt-2">
          {isBillLike ? t("accounting.incomeExpenses.billHint") : t("accounting.incomeExpenses.salaryHint")}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.date")}>
          <input type="date" className={inputClass} value={d.txn_date} max={dhakaToday()} onChange={(e) => set("txn_date", e.target.value)} />
        </Field>
        <Field label={kind === "expense" ? t("accounting.incomeExpenses.paidFrom") : t("accounting.incomeExpenses.receivedIn")}>
          <AccountSelect accounts={balances.accounts} value={d.account_id} onChange={(v) => set("account_id", v)} />
        </Field>
      </div>
      <Field label={t("accounting.common.description")}>
        <input className={inputClass} value={d.description} onChange={(e) => set("description", e.target.value)} maxLength={500} />
      </Field>
      <Field label={t("accounting.common.notes")} optional>
        <textarea className={`${inputClass} min-h-[64px]`} value={d.notes} onChange={(e) => set("notes", e.target.value)} maxLength={2000} />
      </Field>
      <AttachmentField folder={kind} value={d.attachment_path} onChange={(p) => set("attachment_path", p)} />
      {editing && (
        <Field label={t("accounting.common.reasonForChange")} optional>
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
      )}
      <InlineError message={error} />
    </Modal>
  );
}

function CategoryForm({ kind, onClose, onSaved }: { kind: Kind; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const groups = kind === "expense" ? ["operating_expense", "other_expense"] : ["operating_income", "other_income"];
  const [name, setName] = useState("");
  const [group, setGroup] = useState(groups[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await accPost("save-category", { kind, name, pl_group: group });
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
      title={t("accounting.incomeExpenses.addCategory")}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit} disabled={!name.trim()}>{t("accounting.common.save")}</Btn>
        </>
      }
    >
      <Field label={t("accounting.incomeExpenses.categoryName")}>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
      </Field>
      <Field label={t("accounting.incomeExpenses.categoryGroup")}>
        <select className={inputClass} value={group} onChange={(e) => setGroup(e.target.value)}>
          {groups.map((g) => (
            <option key={g} value={g}>{plGroupLabel(t, g)}</option>
          ))}
        </select>
      </Field>
      <InlineError message={error} />
    </Modal>
  );
}

export default function IncomeExpensesPage() {
  const { t } = useTranslation("en");
  const [flash, setFlash] = useFlash();
  const { period, setPeriod, range } = usePeriod("month");
  const [tab, setTab] = useState<Kind>("expense");
  const [showVoided, setShowVoided] = useState(false);
  const [form, setForm] = useState<EntryDraft | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [voiding, setVoiding] = useState<{ kind: Kind; id: string } | null>(null);

  const listParams = { from: range.from, to: range.to, includeVoid: showVoided };
  const expenses = useAccData<ExpenseRecord[]>(tab === "expense" ? "expenses" : null, listParams);
  const incomes = useAccData<IncomeRecord[]>(tab === "income" ? "incomes" : null, listParams);
  const categories = useAccData<Category[]>("categories");
  const balances = useAccData<BalancesResult>("balances");
  const pl = useAccData<ProfitLoss>("profit-loss", { from: range.from, to: range.to });

  const cats = useMemo(() => categories.data ?? [], [categories.data]);
  const catById = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);
  const accName = (id: string | null) => balances.data?.accounts.find((a) => a.id === id)?.name ?? null;

  const rows = useMemo(() => {
    if (tab === "expense") {
      return (expenses.data ?? []).map((e) => ({
        id: e.id,
        date: e.expense_date,
        category: categoryLabel(t, catById.get(e.category_id ?? "") ?? null, e.category),
        description: e.description,
        notes: e.notes,
        account_id: e.account_id,
        amount: e.amount,
        attachment: e.attachment_path,
        status: e.status ?? "active",
        void_reason: e.void_reason,
        draft: {
          id: e.id,
          category_id: e.category_id ?? "",
          amount: String(e.amount),
          txn_date: e.expense_date,
          account_id: e.account_id ?? "",
          description: e.description ?? "",
          notes: e.notes ?? "",
          attachment_path: e.attachment_path,
        } as EntryDraft,
      }));
    }
    return (incomes.data ?? []).map((i) => ({
      id: i.id,
      date: i.txn_date,
      category: categoryLabel(t, catById.get(i.category_id) ?? null),
      description: i.description,
      notes: i.notes,
      account_id: i.account_id as string | null,
      amount: i.amount,
      attachment: i.attachment_path,
      status: i.status,
      void_reason: i.void_reason,
      draft: {
        id: i.id,
        category_id: i.category_id,
        amount: String(i.amount),
        txn_date: i.txn_date,
        account_id: i.account_id,
        description: i.description,
        notes: i.notes ?? "",
        attachment_path: i.attachment_path,
      } as EntryDraft,
    }));
  }, [tab, expenses.data, incomes.data, catById, t]);

  const list = tab === "expense" ? expenses : incomes;
  const activeTotal = sumMoney(rows.filter((r) => r.status !== "void").map((r) => r.amount));

  const openNew = () =>
    setForm({ category_id: "", amount: "", txn_date: dhakaToday(), account_id: "", description: "", notes: "", attachment_path: null });

  const refresh = () => {
    expenses.reload();
    incomes.reload();
    balances.reload();
    pl.reload();
  };

  return (
    <PageShell
      title={t("accounting.incomeExpenses.title")}
      subtitle={t("accounting.incomeExpenses.subtitle")}
      actions={<PeriodPicker value={period} onChange={setPeriod} />}
    >
      <StatGrid cols={3}>
        <StatCard label={t("accounting.incomeExpenses.totalExpenses")} value={pl.data ? pl.data.total_expenses : undefined} plain={pl.data ? undefined : "—"} />
        <StatCard label={t("accounting.incomeExpenses.totalIncome")} value={pl.data ? sumMoney([pl.data.operating_income, pl.data.other_income]) : undefined} plain={pl.data ? undefined : "—"} />
        <StatCard label={t("accounting.incomeExpenses.posSales")} value={pl.data?.net_sales} plain={pl.data ? undefined : "—"} />
      </StatGrid>

      <Card
        title={
          <Tabs<Kind>
            value={tab}
            onChange={setTab}
            items={[
              { value: "expense", label: t("accounting.incomeExpenses.expensesTab") },
              { value: "income", label: t("accounting.incomeExpenses.incomeTab") },
            ]}
          />
        }
        actions={
          <>
            <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 px-1">
              <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />
              {t("accounting.common.showVoided")}
            </label>
            <Btn size="sm" onClick={() => setAddingCategory(true)} icon={<Tag className="w-3.5 h-3.5" />}>{t("accounting.incomeExpenses.addCategory")}</Btn>
            <Btn size="sm" variant="primary" onClick={openNew} disabled={!balances.data || !categories.data} icon={<Plus className="w-3.5 h-3.5" />}>
              {tab === "expense" ? t("accounting.incomeExpenses.addExpense") : t("accounting.incomeExpenses.addIncome")}
            </Btn>
          </>
        }
      >
        {tab === "expense" && (
          <div className="mb-3">
            <Notice tone="gray">{t("accounting.incomeExpenses.recurringHint")}</Notice>
          </div>
        )}
        {list.error ? (
          <ErrorBox error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <SkeletonRows />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t("accounting.common.noDataForPeriod")}
            action={<Btn variant="primary" onClick={openNew} disabled={!balances.data || !categories.data}>{tab === "expense" ? t("accounting.incomeExpenses.addExpense") : t("accounting.incomeExpenses.addIncome")}</Btn>}
          />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[760px]">
              <thead>
                <tr>
                  <th className={thClass}>{t("accounting.common.date")}</th>
                  <th className={thClass}>{t("accounting.common.category")}</th>
                  <th className={thClass}>{t("accounting.common.description")}</th>
                  <th className={thClass}>{t("accounting.common.account")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                  <th className={thClass}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const voided = r.status === "void";
                  const acct = accName(r.account_id);
                  return (
                    <tr key={r.id} className={voided ? "opacity-50" : ""}>
                      <td className={`${tdClass} whitespace-nowrap`}>{formatDate(r.date)}</td>
                      <td className={tdClass}><Badge>{r.category}</Badge></td>
                      <td className={tdClass}>
                        <span className="font-medium">{r.description}</span>
                        {r.notes && <span className="block text-[11px] text-gray-500">{r.notes}</span>}
                        {r.attachment && <span className="block mt-1"><AttachmentLink path={r.attachment} /></span>}
                        {voided && <span className="block text-[11px] text-red-600">{t("accounting.common.voided")}: {r.void_reason}</span>}
                      </td>
                      <td className={tdClass}>
                        {acct ?? <Badge tone="amber">{t("accounting.common.unassigned")}</Badge>}
                        {!acct && !voided && <span className="block text-[11px] text-amber-700 mt-1 max-w-[200px]">{t("accounting.incomeExpenses.noAccountWarning")}</span>}
                      </td>
                      <td className={`${tdClass} text-right font-semibold ${voided ? "line-through" : ""}`}><Money value={r.amount} /></td>
                      <td className={`${tdClass} text-right whitespace-nowrap`}>
                        {!voided && (
                          <>
                            <Btn size="sm" variant="ghost" onClick={() => setForm(r.draft)} icon={<Pencil className="w-3.5 h-3.5" />}>{t("accounting.common.edit")}</Btn>
                            <Btn size="sm" variant="ghost" onClick={() => setVoiding({ kind: tab, id: r.id })}>{t("accounting.common.void")}</Btn>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className={`${tdClass} font-bold`} colSpan={4}>{t("accounting.common.total")}</td>
                  <td className={`${tdClass} text-right font-black`}><Money value={activeTotal} /></td>
                  <td className={tdClass}></td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}
      </Card>

      {form && balances.data && (
        <EntryForm
          kind={tab}
          initial={form}
          categories={cats}
          balances={balances.data}
          onClose={() => setForm(null)}
          onSaved={() => {
            setFlash(t("accounting.common.savedSuccess"));
            refresh();
          }}
        />
      )}
      {addingCategory && <CategoryForm kind={tab} onClose={() => setAddingCategory(false)} onSaved={categories.reload} />}
      <VoidDialog
        open={Boolean(voiding)}
        onClose={() => setVoiding(null)}
        onConfirm={async (reason) => {
          if (!voiding) return;
          await accPost("void-record", { kind: voiding.kind, id: voiding.id, reason });
          setFlash(t("accounting.common.voidSuccess"));
          refresh();
        }}
      />
      <Flash message={flash} />
    </PageShell>
  );
}
