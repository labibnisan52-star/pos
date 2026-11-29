"use client";

import React, { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { dhakaToday } from "@/lib/accounting/periods";
import { formatTaka, parseAmount, sumMoney } from "@/lib/accounting/money";
import { WITHDRAWAL_PURPOSES } from "@/lib/accounting/actions";
import type { BalancesResult, Position, WithdrawalRecord } from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { AccountSelect } from "@/components/accounting/selects";
import { withdrawalPurposeLabel } from "@/components/accounting/labels";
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
  SkeletonStats,
  StatCard,
  StatGrid,
  TableWrap,
  tdClass,
  thClass,
  useFlash,
  VoidDialog,
} from "@/components/accounting/ui";

type Purpose = (typeof WITHDRAWAL_PURPOSES)[number];

function WithdrawalForm({ balances, onClose, onSaved }: { balances: BalancesResult; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [idem] = useState(newIdempotencyKey);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(dhakaToday());
  const [account, setAccount] = useState("");
  const [purpose, setPurpose] = useState<Purpose>("personal_use");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = balances.accounts.find((a) => a.id === account);

  const submit = async () => {
    const amt = parseAmount(amount);
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    if (!account) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    setBusy(true);
    setError(null);
    try {
      await accPost("create-withdrawal", {
        amount: amt,
        txn_date: date,
        account_id: account,
        purpose,
        description,
        notes,
        idempotency_key: idem,
      });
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
      title={t("accounting.withdrawals.addWithdrawal")}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit}>{t("accounting.common.save")}</Btn>
        </>
      }
    >
      <Notice tone="blue">{t("accounting.withdrawals.explainer")}</Notice>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        <Field label={t("accounting.common.date")}>
          <input type="date" className={inputClass} value={date} max={dhakaToday()} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field
        label={t("accounting.withdrawals.sourceAccount")}
        hint={selected ? t("accounting.common.balanceAvailable", { amount: formatTaka(selected.balance) }) : undefined}
      >
        <AccountSelect accounts={balances.accounts} value={account} onChange={setAccount} />
      </Field>
      <Field label={t("accounting.withdrawals.purpose")}>
        <select className={inputClass} value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)}>
          {WITHDRAWAL_PURPOSES.map((p) => (
            <option key={p} value={p}>{withdrawalPurposeLabel(t, p)}</option>
          ))}
        </select>
      </Field>
      <Field label={t("accounting.common.description")} optional>
        <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      </Field>
      <Field label={t("accounting.common.notes")} optional>
        <textarea className={`${inputClass} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      <InlineError message={error} />
    </Modal>
  );
}

export default function WithdrawalsPage() {
  const { t } = useTranslation("en");
  const [flash, setFlash] = useFlash();
  const { period, setPeriod, range } = usePeriod("all");
  const [showVoided, setShowVoided] = useState(false);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<string | null>(null);
  const list = useAccData<WithdrawalRecord[]>("withdrawals", { from: range.from, to: range.to, includeVoid: showVoided });
  const position = useAccData<Position>("position");
  const balances = useAccData<BalancesResult>("balances");

  const periodTotal = useMemo(
    () => sumMoney((list.data ?? []).filter((w) => w.status !== "void").map((w) => w.amount)),
    [list.data]
  );
  const accName = (id: string) => balances.data?.accounts.find((a) => a.id === id)?.name ?? "—";
  const refresh = () => {
    list.reload();
    position.reload();
    balances.reload();
  };
  const eq = position.data?.equity;

  return (
    <PageShell
      title={t("accounting.withdrawals.title")}
      subtitle={t("accounting.withdrawals.subtitle")}
      actions={
        <Btn variant="primary" onClick={() => setAdding(true)} disabled={!balances.data} icon={<Plus className="w-4 h-4" />}>
          {t("accounting.withdrawals.addWithdrawal")}
        </Btn>
      }
    >
      {position.error && <ErrorBox error={position.error} onRetry={position.reload} />}
      {!eq ? (
        !position.error && <SkeletonStats count={4} />
      ) : (
        <StatGrid cols={4}>
          <StatCard label={t("accounting.withdrawals.totalWithdrawn")} value={eq.withdrawals} />
          <StatCard label={t("accounting.withdrawals.periodWithdrawn")} value={periodTotal} />
          <StatCard label={t("accounting.withdrawals.personalExpenses")} value={eq.personal_expenses} />
          <StatCard label={t("accounting.withdrawals.remainingEquity")} value={eq.owner_equity} colored emphasis hint={t("accounting.equity.ownerEquityHint")} />
        </StatGrid>
      )}
      <Notice tone="blue">{t("accounting.withdrawals.explainer")}</Notice>

      <Card
        title={t("accounting.withdrawals.historyTitle")}
        actions={
          <>
            <PeriodPicker value={period} onChange={setPeriod} />
            <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
              <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />
              {t("accounting.common.showVoided")}
            </label>
          </>
        }
      >
        {list.error ? (
          <ErrorBox error={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <SkeletonRows />
        ) : list.data.length === 0 ? (
          <EmptyState title={t("accounting.common.noDataForPeriod")} />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[680px]">
              <thead>
                <tr>
                  <th className={thClass}>{t("accounting.common.date")}</th>
                  <th className={thClass}>{t("accounting.withdrawals.purpose")}</th>
                  <th className={thClass}>{t("accounting.common.description")}</th>
                  <th className={thClass}>{t("accounting.withdrawals.sourceAccount")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                  <th className={thClass}></th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((w) => {
                  const voided = w.status === "void";
                  return (
                    <tr key={w.id} className={voided ? "opacity-50" : ""}>
                      <td className={`${tdClass} whitespace-nowrap`}>{formatDate(w.txn_date)}</td>
                      <td className={tdClass}><Badge>{withdrawalPurposeLabel(t, w.purpose)}</Badge></td>
                      <td className={tdClass}>
                        {w.description || "—"}
                        {w.notes && <span className="block text-[11px] text-gray-500">{w.notes}</span>}
                        {voided && <span className="block text-[11px] text-red-600">{t("accounting.common.voided")}: {w.void_reason}</span>}
                      </td>
                      <td className={tdClass}>{accName(w.account_id)}</td>
                      <td className={`${tdClass} text-right font-semibold ${voided ? "line-through" : ""}`}><Money value={w.amount} /></td>
                      <td className={`${tdClass} text-right`}>
                        {!voided && <Btn size="sm" variant="ghost" onClick={() => setVoiding(w.id)}>{t("accounting.common.void")}</Btn>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className={`${tdClass} font-bold`} colSpan={4}>{t("accounting.common.total")}</td>
                  <td className={`${tdClass} text-right font-black`}><Money value={periodTotal} /></td>
                  <td className={tdClass}></td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}
      </Card>

      {adding && balances.data && (
        <WithdrawalForm
          balances={balances.data}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setFlash(t("accounting.common.savedSuccess"));
            refresh();
          }}
        />
      )}
      <VoidDialog
        open={Boolean(voiding)}
        onClose={() => setVoiding(null)}
        onConfirm={async (reason) => {
          if (!voiding) return;
          await accPost("void-record", { kind: "withdrawal", id: voiding, reason });
          setFlash(t("accounting.common.voidSuccess"));
          refresh();
        }}
      />
      <Flash message={flash} />
    </PageShell>
  );
}
