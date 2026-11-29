"use client";

import React, { useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, Pencil, Plus, RefreshCw } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { dhakaToday, monthStart } from "@/lib/accounting/periods";
import { parseAmount, sumMoney } from "@/lib/accounting/money";
import type {
  BalancesResult,
  BillRecord,
  Category,
  EmployeeRecord,
  ProfitLoss,
  RecurringBillRecord,
  SalaryRecord,
} from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { AccountSelect, CategorySelect } from "@/components/accounting/selects";
import { AttachmentField, AttachmentLink } from "@/components/accounting/AttachmentField";
import { categoryLabel } from "@/components/accounting/labels";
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
  formatMonth,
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

type Tab = "salaries" | "bills" | "employees" | "recurring";

function useSubmit(onDone: () => void) {
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function FormFooter({ busy, onClose, onSave }: { busy: boolean; onClose: () => void; onSave: () => void }) {
  const { t } = useTranslation("en");
  return (
    <>
      <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
      <Btn variant="primary" loading={busy} onClick={onSave}>{t("accounting.common.save")}</Btn>
    </>
  );
}

function EmployeeForm({ employee, onClose, onSaved }: { employee: EmployeeRecord | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const [name, setName] = useState(employee?.name ?? "");
  const [designation, setDesignation] = useState(employee?.designation ?? "");
  const [phone, setPhone] = useState(employee?.phone ?? "");
  const [salary, setSalary] = useState(employee ? String(employee.monthly_salary) : "");
  const [joined, setJoined] = useState(employee?.joined_on ?? "");
  const [notes, setNotes] = useState(employee?.notes ?? "");
  const [active, setActive] = useState(employee?.is_active ?? true);
  const { busy, error, setError, run } = useSubmit(() => {
    onSaved();
    onClose();
  });
  const save = () => {
    const amt = salary.trim() === "" ? "0.00" : parseAmount(salary, { allowZero: true });
    if (!name.trim()) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    void run(() =>
      accPost("save-employee", {
        id: employee?.id ?? null,
        name,
        designation,
        phone,
        monthly_salary: amt,
        joined_on: joined || null,
        notes,
        is_active: active,
      })
    );
  };
  return (
    <Modal open title={employee ? t("accounting.salaryBills.editEmployee") : t("accounting.salaryBills.addEmployee")} onClose={onClose} footer={<FormFooter busy={busy} onClose={onClose} onSave={save} />}>
      <Field label={t("accounting.common.name")}>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.salaryBills.designation")} optional>
          <input className={inputClass} value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={80} />
        </Field>
        <Field label={t("accounting.common.phone")} optional>
          <input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} inputMode="tel" />
        </Field>
        <Field label={t("accounting.salaryBills.monthlySalary")}>
          <AmountInput value={salary} onChange={setSalary} />
        </Field>
        <Field label={t("accounting.salaryBills.joinedOn")} optional>
          <input type="date" className={inputClass} value={joined} onChange={(e) => setJoined(e.target.value)} />
        </Field>
      </div>
      <Field label={t("accounting.common.notes")} optional>
        <textarea className={`${inputClass} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      {employee && (
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="w-4 h-4" />
          {t("accounting.common.active")}
        </label>
      )}
      <InlineError message={error} />
    </Modal>
  );
}

function SalaryForm({ employees, month, onClose, onSaved }: { employees: EmployeeRecord[]; month: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const [employeeId, setEmployeeId] = useState("");
  const [salaryMonth, setSalaryMonth] = useState(month.slice(0, 7));
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const { busy, error, setError, run } = useSubmit(() => {
    onSaved();
    onClose();
  });
  const pickEmployee = (id: string) => {
    setEmployeeId(id);
    const emp = employees.find((e) => e.id === id);
    if (emp && emp.monthly_salary > 0) setAmount(String(emp.monthly_salary));
  };
  const save = () => {
    const amt = parseAmount(amount);
    if (!employeeId || !salaryMonth) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    void run(() => accPost("create-salary", { employee_id: employeeId, salary_month: salaryMonth, amount: amt, notes }));
  };
  return (
    <Modal open title={t("accounting.salaryBills.addSalary")} onClose={onClose} footer={<FormFooter busy={busy} onClose={onClose} onSave={save} />}>
      <Field label={t("accounting.salaryBills.employee")}>
        <select className={inputClass} value={employeeId} onChange={(e) => pickEmployee(e.target.value)}>
          <option value="">—</option>
          {employees.filter((e) => e.is_active).map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.salaryBills.salaryMonth")}>
          <input type="month" className={inputClass} value={salaryMonth} onChange={(e) => setSalaryMonth(e.target.value)} />
        </Field>
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} />
        </Field>
      </div>
      <Field label={t("accounting.common.notes")} optional>
        <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      <InlineError message={error} />
    </Modal>
  );
}

function PayForm({
  kind,
  id,
  title,
  amount,
  balances,
  onClose,
  onSaved,
}: {
  kind: "salary" | "bill";
  id: string;
  title: string;
  amount: number;
  balances: BalancesResult;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation("en");
  const [account, setAccount] = useState("");
  const [date, setDate] = useState(dhakaToday());
  const [reference, setReference] = useState("");
  const { busy, error, setError, run } = useSubmit(() => {
    onSaved();
    onClose();
  });
  const save = () => {
    if (!account) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    void run(() => accPost(kind === "salary" ? "pay-salary" : "pay-bill", { id, account_id: account, paid_date: date, reference }));
  };
  return (
    <Modal
      open
      title={kind === "salary" ? t("accounting.salaryBills.paySalary") : t("accounting.salaryBills.payBill")}
      onClose={onClose}
      footer={<FormFooter busy={busy} onClose={onClose} onSave={save} />}
    >
      <div className="rounded-xl bg-gray-50 px-4 py-3 flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-gray-800">{title}</span>
        <Money value={amount} className="text-lg font-black" />
      </div>
      <Field label={t("accounting.salaryBills.paymentAccount")}>
        <AccountSelect accounts={balances.accounts} value={account} onChange={setAccount} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.salaryBills.paidDate")}>
          <input type="date" className={inputClass} value={date} max={dhakaToday()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t("accounting.common.reference")} optional>
          <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
        </Field>
      </div>
      <InlineError message={error} />
    </Modal>
  );
}

const BILL_CATEGORY_EXCLUDE = ["employee_salary"];

function BillForm({ categories, balances, onClose, onSaved }: { categories: Category[]; balances: BalancesResult; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const [idem] = useState(newIdempotencyKey);
  const today = dhakaToday();
  const [categoryId, setCategoryId] = useState("");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [billDate, setBillDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const [payNow, setPayNow] = useState(false);
  const [account, setAccount] = useState("");
  const [paidDate, setPaidDate] = useState(today);
  const [attachment, setAttachment] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const { busy, error, setError, run } = useSubmit(() => {
    onSaved();
    onClose();
  });
  const pickCategory = (id: string) => {
    setCategoryId(id);
    const c = categories.find((x) => x.id === id);
    if (c && !title.trim()) setTitle(categoryLabel(t, c));
  };
  const save = () => {
    const amt = parseAmount(amount);
    if (!categoryId || !title.trim() || (payNow && !account)) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    void run(() =>
      accPost("create-bill", {
        category_id: categoryId,
        title,
        amount: amt,
        bill_date: billDate,
        due_date: dueDate,
        attachment_path: attachment,
        notes,
        pay_now: payNow,
        account_id: payNow ? account : null,
        paid_date: payNow ? paidDate : null,
        idempotency_key: idem,
      })
    );
  };
  return (
    <Modal open title={t("accounting.salaryBills.addBill")} onClose={onClose} footer={<FormFooter busy={busy} onClose={onClose} onSave={save} />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.category")}>
          <CategorySelect categories={categories} kind="expense" value={categoryId} onChange={pickCategory} exclude={BILL_CATEGORY_EXCLUDE} />
        </Field>
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} />
        </Field>
      </div>
      <Field label={t("accounting.salaryBills.billType")}>
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.salaryBills.billDate")}>
          <input type="date" className={inputClass} value={billDate} onChange={(e) => setBillDate(e.target.value)} />
        </Field>
        <Field label={t("accounting.salaryBills.dueDate")}>
          <input type="date" className={inputClass} value={dueDate} min={billDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
        <input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} className="w-4 h-4" />
        {t("accounting.salaryBills.payNow")}
      </label>
      {payNow && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t("accounting.salaryBills.paymentAccount")}>
            <AccountSelect accounts={balances.accounts} value={account} onChange={setAccount} />
          </Field>
          <Field label={t("accounting.salaryBills.paidDate")}>
            <input type="date" className={inputClass} value={paidDate} max={today} onChange={(e) => setPaidDate(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label={t("accounting.common.notes")} optional>
        <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      <AttachmentField folder="bill" value={attachment} onChange={setAttachment} />
      <InlineError message={error} />
    </Modal>
  );
}

function RecurringForm({ item, categories, onClose, onSaved }: { item: RecurringBillRecord | null; categories: Category[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const [title, setTitle] = useState(item?.title ?? "");
  const [categoryId, setCategoryId] = useState(item?.category_id ?? "");
  const [amount, setAmount] = useState(item ? String(item.amount) : "");
  const [dueDay, setDueDay] = useState(String(item?.due_day ?? 10));
  const [start, setStart] = useState((item?.start_month ?? monthStart(dhakaToday())).slice(0, 7));
  const [end, setEnd] = useState(item?.end_month?.slice(0, 7) ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [active, setActive] = useState(item?.is_active ?? true);
  const { busy, error, setError, run } = useSubmit(() => {
    onSaved();
    onClose();
  });
  const save = () => {
    const amt = parseAmount(amount);
    const day = Number(dueDay);
    if (!title.trim() || !categoryId || !start || !Number.isInteger(day) || day < 1 || day > 28) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    void run(() =>
      accPost("save-recurring-bill", {
        id: item?.id ?? null,
        title,
        category_id: categoryId,
        amount: amt,
        due_day: day,
        start_month: start,
        end_month: end || null,
        notes,
        is_active: active,
      })
    );
  };
  return (
    <Modal open title={item ? t("accounting.salaryBills.editRecurring") : t("accounting.salaryBills.addRecurring")} onClose={onClose} footer={<FormFooter busy={busy} onClose={onClose} onSave={save} />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.category")}>
          <CategorySelect categories={categories} kind="expense" value={categoryId} onChange={setCategoryId} exclude={BILL_CATEGORY_EXCLUDE} />
        </Field>
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} />
        </Field>
      </div>
      <Field label={t("accounting.salaryBills.billType")}>
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label={t("accounting.salaryBills.dueDay")}>
          <input type="number" min={1} max={28} className={inputClass} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
        </Field>
        <Field label={t("accounting.salaryBills.startMonth")}>
          <input type="month" className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t("accounting.salaryBills.endMonth")} optional>
          <input type="month" className={inputClass} value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      <Field label={t("accounting.common.notes")} optional>
        <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      {item && (
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="w-4 h-4" />
          {t("accounting.common.active")}
        </label>
      )}
      <InlineError message={error} />
    </Modal>
  );
}

function StatusBadge({ status, dueDate }: { status: string; dueDate?: string }) {
  const { t } = useTranslation("en");
  if (status === "paid") return <Badge tone="green"><CheckCircle2 className="w-3 h-3" />{t("accounting.common.paid")}</Badge>;
  if (status === "void") return <Badge>{t("accounting.common.voided")}</Badge>;
  if (dueDate && dueDate < dhakaToday()) return <Badge tone="red">{t("accounting.common.overdue")}</Badge>;
  return <Badge tone="amber"><CalendarClock className="w-3 h-3" />{t("accounting.common.unpaid")}</Badge>;
}

export default function SalaryBillsPage() {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [flash, setFlash] = useFlash();
  const [tab, setTab] = useState<Tab>("salaries");
  const { period, setPeriod, range } = usePeriod("month");
  const [month, setMonth] = useState(dhakaToday().slice(0, 7));
  const [showVoided, setShowVoided] = useState(false);
  const [modal, setModal] = useState<
    | { type: "employee"; item: EmployeeRecord | null }
    | { type: "salary" }
    | { type: "bill" }
    | { type: "recurring"; item: RecurringBillRecord | null }
    | { type: "pay"; kind: "salary" | "bill"; id: string; title: string; amount: number }
    | null
  >(null);
  const [voiding, setVoiding] = useState<{ kind: "salary" | "bill"; id: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const employees = useAccData<EmployeeRecord[]>("employees");
  const salaries = useAccData<SalaryRecord[]>("salaries", { includeVoid: showVoided });
  const bills = useAccData<BillRecord[]>("bills", { includeVoid: showVoided });
  const recurring = useAccData<RecurringBillRecord[]>("recurring-bills");
  const categories = useAccData<Category[]>("categories");
  const balances = useAccData<BalancesResult>("balances");
  const pl = useAccData<ProfitLoss>("profit-loss", { from: range.from, to: range.to });

  const today = dhakaToday();
  const allSalaries = useMemo(() => salaries.data ?? [], [salaries.data]);
  const allBills = useMemo(() => bills.data ?? [], [bills.data]);
  const pendingSalaries = allSalaries.filter((s) => s.status === "unpaid");
  const upcomingBills = allBills.filter((b) => b.status === "unpaid" && b.due_date >= today);
  const overdueBills = allBills.filter((b) => b.status === "unpaid" && b.due_date < today);
  const monthSalaries = allSalaries.filter((s) => s.salary_month.slice(0, 7) === month);
  const sortedBills = useMemo(
    () =>
      [...allBills].sort((a, b) => {
        const rank = (x: BillRecord) => (x.status === "unpaid" ? 0 : x.status === "paid" ? 1 : 2);
        return rank(a) - rank(b) || (rank(a) === 0 ? a.due_date.localeCompare(b.due_date) : b.due_date.localeCompare(a.due_date));
      }),
    [allBills]
  );
  const empName = (id: string) => employees.data?.find((e) => e.id === id)?.name ?? "—";
  const accName = (id: string | null) => (id ? balances.data?.accounts.find((a) => a.id === id)?.name ?? "—" : "—");
  const catById = new Map((categories.data ?? []).map((c) => [c.id, c]));

  const refresh = () => {
    employees.reload();
    salaries.reload();
    bills.reload();
    recurring.reload();
    balances.reload();
    pl.reload();
  };

  const generate = async (action: "generate-salaries" | "generate-recurring-bills") => {
    setGenerating(true);
    setActionError(null);
    try {
      const n =
        action === "generate-salaries"
          ? await accPost<number>(action, { salary_month: month })
          : await accPost<number>(action, { through_month: today.slice(0, 7) });
      setFlash(
        action === "generate-salaries"
          ? t("accounting.salaryBills.generatedCount", { count: Number(n) || 0 })
          : t("accounting.salaryBills.generatedBills", { count: Number(n) || 0 })
      );
      refresh();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setGenerating(false);
    }
  };

  const ready = Boolean(balances.data && categories.data);
  const loadError = salaries.error || bills.error || employees.error;

  return (
    <PageShell title={t("accounting.salaryBills.title")} subtitle={t("accounting.salaryBills.subtitle")} actions={<PeriodPicker value={period} onChange={setPeriod} />}>
      <StatGrid cols={5}>
        <StatCard label={t("accounting.salaryBills.totalSalaryPaid")} value={pl.data?.salary_paid} plain={pl.data ? undefined : "—"} />
        <StatCard
          label={t("accounting.salaryBills.pendingSalaries")}
          value={sumMoney(pendingSalaries.map((s) => s.amount))}
          hint={t("accounting.salaryBills.countItems", { count: pendingSalaries.length })}
        />
        <StatCard label={t("accounting.salaryBills.totalBillsPaid")} value={pl.data?.bills_paid} plain={pl.data ? undefined : "—"} />
        <StatCard
          label={t("accounting.salaryBills.upcomingBills")}
          value={sumMoney(upcomingBills.map((b) => b.amount))}
          hint={t("accounting.salaryBills.countItems", { count: upcomingBills.length })}
        />
        <StatCard
          label={t("accounting.salaryBills.unpaidBills")}
          value={sumMoney(overdueBills.map((b) => b.amount))}
          colored={false}
          hint={t("accounting.salaryBills.countItems", { count: overdueBills.length })}
        />
      </StatGrid>

      <Notice tone="gray">{t("accounting.salaryBills.accrualNote")}</Notice>
      {loadError && <ErrorBox error={loadError} onRetry={refresh} />}
      <InlineError message={actionError} />

      <Card
        title={
          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            items={[
              { value: "salaries", label: t("accounting.salaryBills.salariesTab") },
              { value: "bills", label: t("accounting.salaryBills.billsTab") },
              { value: "employees", label: t("accounting.salaryBills.employeesTab") },
              { value: "recurring", label: t("accounting.salaryBills.recurringTab") },
            ]}
          />
        }
        actions={
          <>
            {(tab === "salaries" || tab === "bills") && (
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 px-1">
                <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />
                {t("accounting.common.showVoided")}
              </label>
            )}
            {tab === "salaries" && (
              <>
                <input type="month" className={`${inputClass} min-h-[34px] w-auto`} value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t("accounting.salaryBills.salaryMonth")} />
                <Btn size="sm" loading={generating} onClick={() => void generate("generate-salaries")} icon={<RefreshCw className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.generateSalaries")}</Btn>
                <Btn size="sm" variant="primary" disabled={!employees.data?.length} onClick={() => setModal({ type: "salary" })} icon={<Plus className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.addSalary")}</Btn>
              </>
            )}
            {tab === "bills" && (
              <>
                <Btn size="sm" loading={generating} onClick={() => void generate("generate-recurring-bills")} icon={<RefreshCw className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.generateBills")}</Btn>
                <Btn size="sm" variant="primary" disabled={!ready} onClick={() => setModal({ type: "bill" })} icon={<Plus className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.addBill")}</Btn>
              </>
            )}
            {tab === "employees" && (
              <Btn size="sm" variant="primary" onClick={() => setModal({ type: "employee", item: null })} icon={<Plus className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.addEmployee")}</Btn>
            )}
            {tab === "recurring" && (
              <Btn size="sm" variant="primary" disabled={!categories.data} onClick={() => setModal({ type: "recurring", item: null })} icon={<Plus className="w-3.5 h-3.5" />}>{t("accounting.salaryBills.addRecurring")}</Btn>
            )}
          </>
        }
      >
        {tab === "salaries" &&
          (!salaries.data ? (
            <SkeletonRows />
          ) : monthSalaries.length === 0 ? (
            <EmptyState title={t("accounting.common.noDataForPeriod")} description={employees.data?.length ? undefined : t("accounting.salaryBills.noEmployees")} />
          ) : (
            <TableWrap>
              <table className="w-full min-w-[720px]">
                <thead>
                  <tr>
                    <th className={thClass}>{t("accounting.salaryBills.employee")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.salaryMonth")}</th>
                    <th className={thClass}>{t("accounting.common.status")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.paidDate")}</th>
                    <th className={thClass}>{t("accounting.common.account")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                    <th className={thClass}></th>
                  </tr>
                </thead>
                <tbody>
                  {monthSalaries.map((s) => (
                    <tr key={s.id} className={s.status === "void" ? "opacity-50" : ""}>
                      <td className={`${tdClass} font-medium`}>
                        {empName(s.employee_id)}
                        {s.status === "void" && <span className="block text-[11px] text-red-600">{s.void_reason}</span>}
                      </td>
                      <td className={tdClass}>{formatMonth(s.salary_month)}</td>
                      <td className={tdClass}><StatusBadge status={s.status} /></td>
                      <td className={tdClass}>{formatDate(s.paid_date)}</td>
                      <td className={tdClass}>{accName(s.account_id)}</td>
                      <td className={`${tdClass} text-right font-semibold`}><Money value={s.amount} /></td>
                      <td className={`${tdClass} text-right whitespace-nowrap`}>
                        {s.status === "unpaid" && balances.data && (
                          <Btn size="sm" variant="primary" onClick={() => setModal({ type: "pay", kind: "salary", id: s.id, title: `${empName(s.employee_id)} · ${formatMonth(s.salary_month)}`, amount: s.amount })}>
                            {t("accounting.salaryBills.paySalary")}
                          </Btn>
                        )}
                        {s.status !== "void" && <Btn size="sm" variant="ghost" onClick={() => setVoiding({ kind: "salary", id: s.id })}>{t("accounting.common.void")}</Btn>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ))}

        {tab === "bills" &&
          (!bills.data ? (
            <SkeletonRows />
          ) : sortedBills.length === 0 ? (
            <EmptyState title={t("accounting.common.noData")} />
          ) : (
            <TableWrap>
              <table className="w-full min-w-[820px]">
                <thead>
                  <tr>
                    <th className={thClass}>{t("accounting.salaryBills.billType")}</th>
                    <th className={thClass}>{t("accounting.common.category")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.dueDate")}</th>
                    <th className={thClass}>{t("accounting.common.status")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.paidDate")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                    <th className={thClass}></th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBills.map((b) => (
                    <tr key={b.id} className={b.status === "void" ? "opacity-50" : ""}>
                      <td className={`${tdClass} font-medium`}>
                        {b.title}
                        {b.attachment_path && <span className="block mt-1"><AttachmentLink path={b.attachment_path} /></span>}
                        {b.status === "void" && <span className="block text-[11px] text-red-600">{b.void_reason}</span>}
                      </td>
                      <td className={tdClass}>{categoryLabel(t, catById.get(b.category_id) ?? null)}</td>
                      <td className={`${tdClass} whitespace-nowrap`}>{formatDate(b.due_date)}</td>
                      <td className={tdClass}><StatusBadge status={b.status} dueDate={b.due_date} /></td>
                      <td className={tdClass}>
                        {formatDate(b.paid_date)}
                        {b.account_id && <span className="block text-[11px] text-gray-500">{accName(b.account_id)}</span>}
                      </td>
                      <td className={`${tdClass} text-right font-semibold`}><Money value={b.amount} /></td>
                      <td className={`${tdClass} text-right whitespace-nowrap`}>
                        {b.status === "unpaid" && balances.data && (
                          <Btn size="sm" variant="primary" onClick={() => setModal({ type: "pay", kind: "bill", id: b.id, title: b.title, amount: b.amount })}>
                            {t("accounting.salaryBills.payBill")}
                          </Btn>
                        )}
                        {b.status !== "void" && <Btn size="sm" variant="ghost" onClick={() => setVoiding({ kind: "bill", id: b.id })}>{t("accounting.common.void")}</Btn>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ))}

        {tab === "employees" &&
          (!employees.data ? (
            <SkeletonRows />
          ) : employees.data.length === 0 ? (
            <EmptyState title={t("accounting.salaryBills.noEmployees")} action={<Btn variant="primary" onClick={() => setModal({ type: "employee", item: null })}>{t("accounting.salaryBills.addEmployee")}</Btn>} />
          ) : (
            <TableWrap>
              <table className="w-full min-w-[640px]">
                <thead>
                  <tr>
                    <th className={thClass}>{t("accounting.common.name")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.designation")}</th>
                    <th className={thClass}>{t("accounting.common.phone")}</th>
                    <th className={thClass}>{t("accounting.common.status")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.salaryBills.monthlySalary")}</th>
                    <th className={thClass}></th>
                  </tr>
                </thead>
                <tbody>
                  {employees.data.map((e) => (
                    <tr key={e.id} className={e.is_active ? "" : "opacity-50"}>
                      <td className={`${tdClass} font-medium`}>{e.name}</td>
                      <td className={tdClass}>{e.designation || "—"}</td>
                      <td className={tdClass}>{e.phone || "—"}</td>
                      <td className={tdClass}>{e.is_active ? <Badge tone="green">{t("accounting.common.active")}</Badge> : <Badge>{t("accounting.common.inactive")}</Badge>}</td>
                      <td className={`${tdClass} text-right font-semibold`}><Money value={e.monthly_salary} /></td>
                      <td className={`${tdClass} text-right`}>
                        <Btn size="sm" variant="ghost" onClick={() => setModal({ type: "employee", item: e })} icon={<Pencil className="w-3.5 h-3.5" />}>{t("accounting.common.edit")}</Btn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ))}

        {tab === "recurring" &&
          (!recurring.data ? (
            <SkeletonRows />
          ) : recurring.data.length === 0 ? (
            <EmptyState title={t("accounting.common.noData")} description={t("accounting.incomeExpenses.recurringHint")} />
          ) : (
            <TableWrap>
              <table className="w-full min-w-[640px]">
                <thead>
                  <tr>
                    <th className={thClass}>{t("accounting.salaryBills.billType")}</th>
                    <th className={thClass}>{t("accounting.common.category")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.dueDay")}</th>
                    <th className={thClass}>{t("accounting.salaryBills.startMonth")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                    <th className={thClass}></th>
                  </tr>
                </thead>
                <tbody>
                  {recurring.data.map((r) => (
                    <tr key={r.id} className={r.is_active ? "" : "opacity-50"}>
                      <td className={`${tdClass} font-medium`}>{r.title}</td>
                      <td className={tdClass}>{categoryLabel(t, catById.get(r.category_id) ?? null)}</td>
                      <td className={tdClass}>{r.due_day}</td>
                      <td className={tdClass}>
                        {formatMonth(r.start_month)}
                        {r.end_month ? ` – ${formatMonth(r.end_month)}` : ""}
                      </td>
                      <td className={`${tdClass} text-right font-semibold`}><Money value={r.amount} /></td>
                      <td className={`${tdClass} text-right`}>
                        <Btn size="sm" variant="ghost" onClick={() => setModal({ type: "recurring", item: r })} icon={<Pencil className="w-3.5 h-3.5" />}>{t("accounting.common.edit")}</Btn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ))}
      </Card>

      {modal?.type === "employee" && <EmployeeForm employee={modal.item} onClose={() => setModal(null)} onSaved={() => { setFlash(t("accounting.common.savedSuccess")); refresh(); }} />}
      {modal?.type === "salary" && employees.data && (
        <SalaryForm employees={employees.data} month={`${month}-01`} onClose={() => setModal(null)} onSaved={() => { setFlash(t("accounting.common.savedSuccess")); refresh(); }} />
      )}
      {modal?.type === "bill" && categories.data && balances.data && (
        <BillForm categories={categories.data} balances={balances.data} onClose={() => setModal(null)} onSaved={() => { setFlash(t("accounting.common.savedSuccess")); refresh(); }} />
      )}
      {modal?.type === "recurring" && categories.data && (
        <RecurringForm item={modal.item} categories={categories.data} onClose={() => setModal(null)} onSaved={() => { setFlash(t("accounting.common.savedSuccess")); refresh(); }} />
      )}
      {modal?.type === "pay" && balances.data && (
        <PayForm
          kind={modal.kind}
          id={modal.id}
          title={modal.title}
          amount={modal.amount}
          balances={balances.data}
          onClose={() => setModal(null)}
          onSaved={() => { setFlash(t("accounting.common.savedSuccess")); refresh(); }}
        />
      )}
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
