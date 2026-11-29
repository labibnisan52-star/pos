"use client";

import React, { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { dhakaToday } from "@/lib/accounting/periods";
import { fromPaisa, parseAmount, subtractMoney, sumMoney, toPaisa } from "@/lib/accounting/money";
import { INVESTMENT_CATEGORIES } from "@/lib/accounting/actions";
import type { BalancesResult, InvestmentRecord, Position } from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { AccountSelect } from "@/components/accounting/selects";
import { AttachmentField, AttachmentLink } from "@/components/accounting/AttachmentField";
import { investmentCategoryLabel } from "@/components/accounting/labels";
import { ChartCard, Lines, SERIES } from "@/components/accounting/charts";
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

type Cat = (typeof INVESTMENT_CATEGORIES)[number];

function InvestmentForm({
  balances,
  availableToReinvest,
  onClose,
  onSaved,
}: {
  balances: BalancesResult;
  availableToReinvest: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [idem] = useState(newIdempotencyKey);
  const [category, setCategory] = useState<Cat>("additional");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(dhakaToday());
  const [account, setAccount] = useState("");
  const [source, setSource] = useState("");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reinvest = category === "reinvestment";

  const submit = async () => {
    const amt = parseAmount(amount);
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    if (!reinvest && !account) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    setBusy(true);
    setError(null);
    try {
      await accPost("create-investment", {
        category,
        amount: amt,
        txn_date: date,
        account_id: reinvest ? null : account,
        source_of_funds: source,
        description,
        notes,
        attachment_path: attachment,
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
      title={t("accounting.investments.addInvestment")}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit}>{t("accounting.common.save")}</Btn>
        </>
      }
    >
      <Field label={t("accounting.common.category")}>
        <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as Cat)}>
          {INVESTMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{investmentCategoryLabel(t, c)}</option>
          ))}
        </select>
      </Field>
      {reinvest && (
        <Notice tone="blue">
          <p>{t("accounting.investments.reinvestNote")}</p>
          <p className="font-bold mt-1">
            {t("accounting.investments.availableToReinvest")}: <Money value={availableToReinvest} />
          </p>
        </Notice>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        <Field label={t("accounting.common.date")}>
          <input type="date" className={inputClass} value={date} max={dhakaToday()} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      {!reinvest && (
        <Field label={t("accounting.investments.receivedInAccount")}>
          <AccountSelect accounts={balances.accounts} value={account} onChange={setAccount} />
        </Field>
      )}
      <Field label={t("accounting.investments.sourceOfFunds")} optional>
        <input className={inputClass} value={source} onChange={(e) => setSource(e.target.value)} maxLength={200} />
      </Field>
      <Field label={t("accounting.common.description")} optional>
        <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      </Field>
      <Field label={t("accounting.common.notes")} optional>
        <textarea className={`${inputClass} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
      </Field>
      <AttachmentField folder="investment" value={attachment} onChange={setAttachment} />
      <InlineError message={error} />
    </Modal>
  );
}

export default function InvestmentsPage() {
  const { t } = useTranslation("en");
  const [flash, setFlash] = useFlash();
  const [showVoided, setShowVoided] = useState(false);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<string | null>(null);
  const list = useAccData<InvestmentRecord[]>("investments", { includeVoid: showVoided });
  const position = useAccData<Position>("position");
  const balances = useAccData<BalancesResult>("balances");

  const active = useMemo(() => (list.data ?? []).filter((i) => i.status !== "void"), [list.data]);
  const totalOf = (cats: Cat[]) => sumMoney(active.filter((i) => cats.includes(i.category)).map((i) => i.amount));
  const external = totalOf(["initial", "additional", "capital_injection", "other"]);
  const reinvested = totalOf(["reinvestment"]);

  const eq = position.data?.equity;
  const availableToReinvest = eq
    ? Math.max(0, subtractMoney(subtractMoney(eq.net_profit_all_time, eq.reinvested), eq.withdrawals))
    : 0;

  // Cumulative capital by date (integer paisa — no float drift)
  const growth = useMemo(() => {
    const byDate = new Map<string, { ext: number; re: number }>();
    for (const i of active) {
      const cur = byDate.get(i.txn_date) ?? { ext: 0, re: 0 };
      if (i.category === "reinvestment") cur.re += toPaisa(i.amount);
      else cur.ext += toPaisa(i.amount);
      byDate.set(i.txn_date, cur);
    }
    const out: Array<{ label: string; external: number; total: number }> = [];
    const running = { ext: 0, re: 0 };
    for (const d of Array.from(byDate.keys()).sort()) {
      const v = byDate.get(d)!;
      running.ext += v.ext;
      running.re += v.re;
      out.push({ label: formatDate(d), external: fromPaisa(running.ext), total: fromPaisa(running.ext + running.re) });
    }
    return out;
  }, [active]);

  const accName = (id: string | null) => (id ? balances.data?.accounts.find((a) => a.id === id)?.name ?? "—" : "—");
  const refresh = () => {
    list.reload();
    position.reload();
    balances.reload();
  };

  return (
    <PageShell
      title={t("accounting.investments.title")}
      subtitle={t("accounting.investments.subtitle")}
      actions={
        <Btn variant="primary" onClick={() => setAdding(true)} disabled={!balances.data} icon={<Plus className="w-4 h-4" />}>
          {t("accounting.investments.addInvestment")}
        </Btn>
      }
    >
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      {!list.data ? (
        !list.error && <SkeletonStats count={8} />
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard label={t("accounting.investments.totalInitial")} value={totalOf(["initial"])} />
            <StatCard label={t("accounting.investments.totalAdditional")} value={totalOf(["additional"])} />
            <StatCard label={t("accounting.investments.totalInjection")} value={totalOf(["capital_injection"])} />
            <StatCard label={t("accounting.investments.totalOther")} value={totalOf(["other"])} />
            <StatCard label={t("accounting.investments.totalCapital")} value={external} emphasis hint={t("accounting.investments.totalCapitalHint")} />
            <StatCard label={t("accounting.investments.totalReinvestment")} value={reinvested} hint={t("accounting.investments.totalReinvestmentHint")} />
            <StatCard label={t("accounting.investments.capitalAccount")} value={sumMoney([external, reinvested])} hint={t("accounting.investments.capitalAccountHint")} />
            <StatCard label={t("accounting.investments.availableToReinvest")} value={availableToReinvest} />
          </StatGrid>

          <Notice tone="blue">{t("accounting.investments.reinvestNote")}</Notice>

          <ChartCard
            title={t("accounting.investments.growthTitle")}
            rows={growth}
            xKey="label"
            series={[
              { key: "external", label: t("accounting.investments.seriesExternal"), color: SERIES[0] },
              { key: "total", label: t("accounting.investments.seriesTotal"), color: SERIES[2] },
            ]}
          >
            <Lines
              rows={growth}
              xKey="label"
              series={[
                { key: "external", label: t("accounting.investments.seriesExternal"), color: SERIES[0] },
                { key: "total", label: t("accounting.investments.seriesTotal"), color: SERIES[2] },
              ]}
            />
          </ChartCard>
        </>
      )}

      <Card
        title={t("accounting.investments.historyTitle")}
        actions={
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
            <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />
            {t("accounting.common.showVoided")}
          </label>
        }
      >
        {!list.data ? (
          <SkeletonRows />
        ) : list.data.length === 0 ? (
          <EmptyState title={t("accounting.common.noData")} action={<Btn variant="primary" onClick={() => setAdding(true)} disabled={!balances.data}>{t("accounting.investments.addInvestment")}</Btn>} />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[760px]">
              <thead>
                <tr>
                  <th className={thClass}>{t("accounting.common.date")}</th>
                  <th className={thClass}>{t("accounting.common.category")}</th>
                  <th className={thClass}>{t("accounting.common.description")}</th>
                  <th className={thClass}>{t("accounting.investments.sourceOfFunds")}</th>
                  <th className={thClass}>{t("accounting.common.account")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                  <th className={thClass}></th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((i) => {
                  const voided = i.status === "void";
                  return (
                    <tr key={i.id} className={voided ? "opacity-50" : ""}>
                      <td className={`${tdClass} whitespace-nowrap`}>{formatDate(i.txn_date)}</td>
                      <td className={tdClass}>
                        <Badge tone={i.category === "reinvestment" ? "blue" : "green"}>{investmentCategoryLabel(t, i.category)}</Badge>
                      </td>
                      <td className={tdClass}>
                        {i.description || "—"}
                        {i.notes && <span className="block text-[11px] text-gray-500">{i.notes}</span>}
                        {i.attachment_path && <span className="block mt-1"><AttachmentLink path={i.attachment_path} /></span>}
                        {voided && <span className="block text-[11px] text-red-600">{t("accounting.common.voided")}: {i.void_reason}</span>}
                      </td>
                      <td className={tdClass}>{i.source_of_funds || "—"}</td>
                      <td className={tdClass}>{accName(i.account_id)}</td>
                      <td className={`${tdClass} text-right font-semibold ${voided ? "line-through" : ""}`}><Money value={i.amount} /></td>
                      <td className={`${tdClass} text-right`}>
                        {!voided && <Btn size="sm" variant="ghost" onClick={() => setVoiding(i.id)}>{t("accounting.common.void")}</Btn>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {adding && balances.data && (
        <InvestmentForm
          balances={balances.data}
          availableToReinvest={availableToReinvest}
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
          await accPost("void-record", { kind: "investment", id: voiding, reason });
          setFlash(t("accounting.common.voidSuccess"));
          refresh();
        }}
      />
      <Flash message={flash} />
    </PageShell>
  );
}
