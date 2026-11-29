"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Banknote, History, Landmark, Pencil, Plus, Smartphone } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { dhakaToday } from "@/lib/accounting/periods";
import { formatTaka, parseAmount, sumMoney, toPaisa } from "@/lib/accounting/money";
import type { AccountBalance, AccountType, BalancesResult, TransferRecord } from "@/lib/accounting/types";
import { accPost, newIdempotencyKey, useAccData, useErrorText } from "@/components/accounting/api";
import { AccountSelect } from "@/components/accounting/selects";
import { accountTypeLabel, methodLabel, txnLabel } from "@/components/accounting/labels";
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

const TYPE_ICON: Record<AccountType, React.ElementType> = { cash: Banknote, bank: Landmark, mobile: Smartphone };
const MOBILE_PROVIDERS = ["bKash", "Nagad", "Rocket", "Upay"];

function AccountForm({ account, onClose, onSaved }: { account: AccountBalance | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.account_type ?? "bank");
  const [provider, setProvider] = useState(account?.provider ?? "");
  const [number, setNumber] = useState(account?.account_number ?? "");
  const [opening, setOpening] = useState(account ? String(account.opening_balance) : "");
  const [openingDate, setOpeningDate] = useState(account?.opening_date ?? dhakaToday());
  const [notes, setNotes] = useState(account?.notes ?? "");
  const [active, setActive] = useState(account?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const openingAmount = opening.trim() === "" ? "0.00" : parseAmount(opening, { allowZero: true });
    if (!name.trim()) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!openingAmount) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    setBusy(true);
    setError(null);
    try {
      await accPost("save-account", {
        id: account?.id ?? null,
        name,
        account_type: type,
        provider,
        account_number: number,
        opening_balance: openingAmount,
        opening_date: openingDate,
        notes,
        is_active: active,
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
      title={account ? t("accounting.cashBank.editAccount") : t("accounting.cashBank.addAccount")}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit}>
            {t("accounting.common.save")}
          </Btn>
        </>
      }
    >
      <Field label={t("accounting.cashBank.accountType")}>
        <div className="grid grid-cols-3 gap-2">
          {(["cash", "bank", "mobile"] as AccountType[]).map((ty) => {
            const Icon = TYPE_ICON[ty];
            return (
              <button
                key={ty}
                type="button"
                onClick={() => setType(ty)}
                className={`min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                  type === ty ? "bg-gray-900 text-white border-gray-900" : "border-gray-200 text-gray-700 hover:bg-gray-50"
                }`}
              >
                <Icon className="w-4 h-4" />
                {accountTypeLabel(t, ty)}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label={t("accounting.cashBank.accountName")}>
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
      </Field>
      {type !== "cash" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t("accounting.cashBank.provider")} optional>
            {type === "mobile" ? (
              <select className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="">—</option>
                {MOBILE_PROVIDERS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
                <option value={t("accounting.cashBank.providerOther")}>{t("accounting.cashBank.providerOther")}</option>
              </select>
            ) : (
              <input className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={80} />
            )}
          </Field>
          <Field label={t("accounting.cashBank.accountNumber")} optional>
            <input className={inputClass} value={number} onChange={(e) => setNumber(e.target.value)} maxLength={60} inputMode="numeric" />
          </Field>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.cashBank.openingBalance")}>
          <AmountInput value={opening} onChange={setOpening} />
        </Field>
        <Field label={t("accounting.cashBank.openingDate")}>
          <input type="date" className={inputClass} value={openingDate} max={dhakaToday()} onChange={(e) => setOpeningDate(e.target.value)} />
        </Field>
      </div>
      <p className="text-[11px] text-gray-500 -mt-2">{t("accounting.cashBank.openingDateHint")}</p>
      <Field label={t("accounting.common.notes")} optional>
        <textarea className={`${inputClass} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </Field>
      {account && (
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="w-4 h-4" />
          {t("accounting.common.active")}
          <span className="text-[11px] font-normal text-gray-500">({t("accounting.cashBank.deactivateHint")})</span>
        </label>
      )}
      <InlineError message={error} />
    </Modal>
  );
}

type MoveKind = "transfer" | "deposit" | "withdrawal";

function TransferForm({
  kind,
  accounts,
  onClose,
  onSaved,
}: {
  kind: MoveKind;
  accounts: AccountBalance[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [idem] = useState(newIdempotencyKey);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(dhakaToday());
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromFilter = (a: AccountBalance) =>
    kind === "deposit" ? a.account_type === "cash" : kind === "withdrawal" ? a.account_type !== "cash" : true;
  const toFilter = (a: AccountBalance) =>
    kind === "deposit" ? a.account_type !== "cash" : kind === "withdrawal" ? a.account_type === "cash" : true;
  const fromAccount = accounts.find((a) => a.id === from);
  const title =
    kind === "deposit" ? t("accounting.cashBank.depositTitle") : kind === "withdrawal" ? t("accounting.cashBank.withdrawTitle") : t("accounting.cashBank.transferTitle");

  const submit = async () => {
    const amt = parseAmount(amount);
    if (!from || !to) return setError(t("accounting.errors.FIN_INVALID_INPUT"));
    if (!amt) return setError(t("accounting.errors.FIN_INVALID_AMOUNT"));
    setBusy(true);
    setError(null);
    try {
      await accPost("create-transfer", {
        transfer_type: kind,
        from_account: from,
        to_account: to,
        amount: amt,
        txn_date: date,
        description,
        reference,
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
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>{t("accounting.common.cancel")}</Btn>
          <Btn variant="primary" loading={busy} onClick={submit}>
            {t("accounting.common.save")}
          </Btn>
        </>
      }
    >
      <Notice tone="blue">{t("accounting.cashBank.transferHint")}</Notice>
      <Field
        label={t("accounting.cashBank.fromAccount")}
        hint={fromAccount ? t("accounting.common.balanceAvailable", { amount: formatTaka(fromAccount.balance) }) : undefined}
      >
        <AccountSelect accounts={accounts} value={from} onChange={setFrom} exclude={to} filter={fromFilter} />
      </Field>
      <Field label={t("accounting.cashBank.toAccount")}>
        <AccountSelect accounts={accounts} value={to} onChange={setTo} exclude={from} filter={toFilter} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.amount")}>
          <AmountInput value={amount} onChange={setAmount} />
        </Field>
        <Field label={t("accounting.common.date")}>
          <input type="date" className={inputClass} value={date} max={dhakaToday()} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label={t("accounting.common.description")} optional>
        <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={t("accounting.common.reference")} optional>
          <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
        </Field>
        <Field label={t("accounting.common.notes")} optional>
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>
      </div>
      <InlineError message={error} />
    </Modal>
  );
}

export default function CashBankPage() {
  const { t } = useTranslation("en");
  const errorText = useErrorText();
  const [flash, setFlash] = useFlash();
  const [showVoided, setShowVoided] = useState(false);
  const balances = useAccData<BalancesResult>("balances");
  const transfers = useAccData<TransferRecord[]>("transfers", { includeVoid: showVoided, limit: 200 });
  const [editing, setEditing] = useState<AccountBalance | null | "new">(null);
  const [moving, setMoving] = useState<MoveKind | null>(null);
  const [voiding, setVoiding] = useState<TransferRecord | null>(null);
  const [routingError, setRoutingError] = useState<string | null>(null);
  const [booksStart, setBooksStart] = useState<string | null>(null);

  const accounts = useMemo(() => balances.data?.accounts ?? [], [balances.data]);
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? "—";
  const totals = useMemo(() => {
    const by = (ty: AccountType) => sumMoney(accounts.filter((a) => a.account_type === ty).map((a) => a.balance));
    return { cash: by("cash"), bank: by("bank"), mobile: by("mobile") };
  }, [accounts]);
  const unassigned = balances.data?.unassigned_balance ?? 0;

  const refresh = () => {
    balances.reload();
    transfers.reload();
  };

  const setRoute = async (method: string, accountId: string) => {
    setRoutingError(null);
    try {
      await accPost("set-method-account", { method, account_id: accountId || null });
      setFlash(t("accounting.common.savedSuccess"));
      balances.reload();
    } catch (e) {
      setRoutingError(errorText(e));
    }
  };

  const saveBooksStart = async () => {
    if (!booksStart) return;
    setRoutingError(null);
    try {
      await accPost("set-books-start", { date: booksStart });
      setBooksStart(null);
      setFlash(t("accounting.common.savedSuccess"));
      balances.reload();
    } catch (e) {
      setRoutingError(errorText(e));
    }
  };

  return (
    <PageShell
      title={t("accounting.cashBank.title")}
      subtitle={t("accounting.cashBank.subtitle")}
      actions={
        <>
          <Btn onClick={() => setMoving("deposit")} icon={<ArrowDownToLine className="w-4 h-4" />}>{t("accounting.cashBank.deposit")}</Btn>
          <Btn onClick={() => setMoving("withdrawal")} icon={<ArrowUpFromLine className="w-4 h-4" />}>{t("accounting.cashBank.withdraw")}</Btn>
          <Btn onClick={() => setMoving("transfer")} icon={<ArrowLeftRight className="w-4 h-4" />}>{t("accounting.cashBank.transfer")}</Btn>
          <Btn variant="primary" onClick={() => setEditing("new")} icon={<Plus className="w-4 h-4" />}>{t("accounting.cashBank.addAccount")}</Btn>
        </>
      }
    >
      {balances.error && <ErrorBox error={balances.error} onRetry={balances.reload} />}
      {!balances.data ? (
        !balances.error && <SkeletonStats count={4} />
      ) : (
        <>
          <StatGrid cols={4}>
            <StatCard label={t("accounting.overview.cashInHand")} value={totals.cash} colored />
            <StatCard label={t("accounting.overview.bankBalance")} value={totals.bank} colored />
            <StatCard label={t("accounting.overview.mobileBalance")} value={totals.mobile} colored />
            <StatCard
              label={t("accounting.overview.availableMoney")}
              value={sumMoney([totals.cash, totals.bank, totals.mobile, unassigned])}
              colored
              emphasis
            />
          </StatGrid>

          {toPaisa(unassigned) !== 0 && (
            <Notice tone="amber">
              <p className="font-bold">
                {t("accounting.cashBank.unassignedTitle")}: <Money value={unassigned} />
              </p>
              <p>{t("accounting.cashBank.unassignedDesc")}</p>
            </Notice>
          )}

          <Card title={t("accounting.cashBank.accountsTitle")}>
            {accounts.length === 0 ? (
              <EmptyState
                title={t("accounting.cashBank.noAccounts")}
                action={<Btn variant="primary" onClick={() => setEditing("new")}>{t("accounting.cashBank.addAccount")}</Btn>}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {accounts.map((a) => {
                  const Icon = TYPE_ICON[a.account_type];
                  return (
                    <div key={a.id} className={`rounded-2xl border p-4 space-y-3 ${a.is_active ? "border-gray-200" : "border-dashed border-gray-200 opacity-60"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-[#f3f0ea] flex items-center justify-center shrink-0">
                            <Icon className="w-5 h-5 text-gray-700" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-gray-900 truncate">{a.name}</p>
                            <p className="text-[11px] text-gray-500 truncate">
                              {accountTypeLabel(t, a.account_type)}
                              {a.provider ? ` · ${a.provider}` : ""}
                              {a.account_number ? ` · ${a.account_number}` : ""}
                            </p>
                          </div>
                        </div>
                        {!a.is_active && <Badge>{t("accounting.common.inactive")}</Badge>}
                      </div>
                      <p className="text-2xl font-black"><Money value={a.balance} colored /></p>
                      <div className="grid grid-cols-3 gap-2 text-[11px]">
                        <div>
                          <p className="text-gray-500">{t("accounting.cashBank.openingBalance")}</p>
                          <p className="font-semibold text-gray-800"><Money value={a.opening_balance} /></p>
                          <p className="text-gray-400">{formatDate(a.opening_date)}</p>
                        </div>
                        <div>
                          <p className="text-gray-500">{t("accounting.common.moneyIn")}</p>
                          <p className="font-semibold text-emerald-700"><Money value={a.money_in} /></p>
                        </div>
                        <div>
                          <p className="text-gray-500">{t("accounting.common.moneyOut")}</p>
                          <p className="font-semibold text-red-600"><Money value={a.money_out} /></p>
                        </div>
                      </div>
                      {a.methods.length > 0 && (
                        <p className="text-[11px] text-gray-500">
                          {t("accounting.cashBank.linkedMethods", { methods: a.methods.map(methodLabel).join(", ") })}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <Btn size="sm" onClick={() => setEditing(a)} icon={<Pencil className="w-3.5 h-3.5" />}>{t("accounting.common.edit")}</Btn>
                        <Link
                          href={`/dashboard/accounting/transactions?account=${a.id}`}
                          className="min-h-[34px] px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border border-gray-200 text-gray-800 hover:bg-gray-50"
                        >
                          <History className="w-3.5 h-3.5" />
                          {t("accounting.common.viewHistory")}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="lg:col-span-2" title={t("accounting.cashBank.routingTitle")} hint={t("accounting.cashBank.routingDesc")}>
              <div className="space-y-2">
                {balances.data.methods.map((m) => (
                  <div key={m.method_key} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                    <span className="sm:w-40 text-sm font-semibold text-gray-800">{methodLabel(m.method_key)}</span>
                    <select
                      className={`${inputClass} sm:max-w-sm`}
                      value={m.account_id ?? ""}
                      onChange={(e) => void setRoute(m.method_key, e.target.value)}
                    >
                      <option value="">{t("accounting.cashBank.routingNone")}</option>
                      {accounts.filter((a) => a.is_active).map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    {!m.account_id && <Badge tone="amber">{t("accounting.common.unassigned")}</Badge>}
                  </div>
                ))}
              </div>
              <div className="mt-3"><InlineError message={routingError} /></div>
            </Card>
            <Card title={t("accounting.cashBank.booksStartTitle")} hint={t("accounting.cashBank.booksStartDesc")}>
              <div className="flex gap-2">
                <input
                  type="date"
                  className={inputClass}
                  max={dhakaToday()}
                  value={booksStart ?? balances.data.books_start_date}
                  onChange={(e) => setBooksStart(e.target.value)}
                />
                <Btn variant="primary" disabled={!booksStart} onClick={saveBooksStart}>{t("accounting.common.save")}</Btn>
              </div>
            </Card>
          </div>
        </>
      )}

      <Card
        title={t("accounting.cashBank.historyTitle")}
        actions={
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
            <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} />
            {t("accounting.common.showVoided")}
          </label>
        }
      >
        {transfers.error ? (
          <ErrorBox error={transfers.error} onRetry={transfers.reload} />
        ) : !transfers.data ? (
          <SkeletonRows />
        ) : transfers.data.length === 0 ? (
          <EmptyState title={t("accounting.common.noData")} />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[720px]">
              <thead>
                <tr>
                  <th className={thClass}>{t("accounting.common.date")}</th>
                  <th className={thClass}>{t("accounting.common.type")}</th>
                  <th className={thClass}>{t("accounting.cashBank.fromAccount")}</th>
                  <th className={thClass}>{t("accounting.cashBank.toAccount")}</th>
                  <th className={thClass}>{t("accounting.common.description")}</th>
                  <th className={`${thClass} text-right`}>{t("accounting.common.amount")}</th>
                  <th className={thClass}></th>
                </tr>
              </thead>
              <tbody>
                {transfers.data.map((tr) => {
                  const voided = tr.status === "void";
                  return (
                    <tr key={tr.id} className={voided ? "opacity-50" : ""}>
                      <td className={tdClass}>{formatDate(tr.txn_date)}</td>
                      <td className={tdClass}>{txnLabel(t, tr.transfer_type)}</td>
                      <td className={tdClass}>{nameOf(tr.from_account_id)}</td>
                      <td className={tdClass}>{nameOf(tr.to_account_id)}</td>
                      <td className={tdClass}>
                        {tr.description || "—"}
                        {tr.reference && <span className="block text-[11px] text-gray-400">{tr.reference}</span>}
                        {voided && <span className="block text-[11px] text-red-600">{t("accounting.common.voided")}: {tr.void_reason}</span>}
                      </td>
                      <td className={`${tdClass} text-right font-semibold ${voided ? "line-through" : ""}`}><Money value={tr.amount} /></td>
                      <td className={`${tdClass} text-right`}>
                        {!voided && <Btn size="sm" variant="ghost" onClick={() => setVoiding(tr)}>{t("accounting.common.void")}</Btn>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {editing && (
        <AccountForm
          account={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setFlash(t("accounting.common.savedSuccess"));
            refresh();
          }}
        />
      )}
      {moving && (
        <TransferForm
          kind={moving}
          accounts={accounts}
          onClose={() => setMoving(null)}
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
          await accPost("void-record", { kind: "transfer", id: voiding.id, reason });
          setFlash(t("accounting.common.voidSuccess"));
          refresh();
        }}
      />
      <Flash message={flash} />
    </PageShell>
  );
}
