"use client";

import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, History, Search, XCircle } from "lucide-react";
import { useTranslation, type TranslationKey } from "@/lib/i18n";
import { LEDGER_TXN_TYPES, type AuditEntry, type BalancesResult, type LedgerResult, type TrialBalance } from "@/lib/accounting/types";
import { useAccData } from "@/components/accounting/api";
import { PeriodPicker, usePeriod } from "@/components/accounting/PeriodPicker";
import { coaLabel, txnLabel } from "@/components/accounting/labels";
import {
  Badge,
  Btn,
  Card,
  EmptyState,
  ErrorBox,
  formatDateTime,
  inputClass,
  Money,
  Notice,
  PageShell,
  SkeletonRows,
  TableWrap,
  tdClass,
  thClass,
} from "@/components/accounting/ui";

const PAGE_SIZE = 50;
type Sort = "date_desc" | "date_asc" | "amount_desc" | "amount_asc";

function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 14)}…` : id;
}

function AuditPanel() {
  const { t } = useTranslation("en");
  const audit = useAccData<AuditEntry[]>("audit", { limit: 100 });
  const actionTone = { insert: "green", update: "blue", void: "amber", delete: "red" } as const;
  if (audit.error) return <ErrorBox error={audit.error} onRetry={audit.reload} />;
  if (!audit.data) return <SkeletonRows />;
  if (audit.data.length === 0) return <EmptyState title={t("accounting.common.noData")} />;
  return (
    <TableWrap>
      <table className="w-full min-w-[720px]">
        <thead>
          <tr>
            <th className={thClass}>{t("accounting.common.dateTime")}</th>
            <th className={thClass}>{t("accounting.transactions.auditAction")}</th>
            <th className={thClass}>{t("accounting.transactions.auditRecord")}</th>
            <th className={thClass}>{t("accounting.transactions.auditBy")}</th>
            <th className={thClass}>{t("accounting.common.reason")}</th>
          </tr>
        </thead>
        <tbody>
          {audit.data.map((a) => (
            <tr key={a.id}>
              <td className={`${tdClass} whitespace-nowrap text-xs`}>{formatDateTime(a.occurred_at)}</td>
              <td className={tdClass}>
                <Badge tone={actionTone[a.action]}>{t(`accounting.transactions.auditActions.${a.action}` as TranslationKey)}</Badge>
              </td>
              <td className={`${tdClass} text-xs`}>
                <span className="font-semibold">{a.table_name}</span>
                <span className="block font-mono text-[11px] text-gray-500">{a.record_id}</span>
              </td>
              <td className={`${tdClass} text-xs`}>{a.actor_email ?? "—"}</td>
              <td className={`${tdClass} text-xs`}>{a.reason ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function TransactionsInner() {
  const { t } = useTranslation("en");
  const searchParams = useSearchParams();
  const { period, setPeriod, range } = usePeriod(searchParams.get("account") ? "all" : "month");
  const [type, setType] = useState("");
  const [account, setAccount] = useState(searchParams.get("account") ?? "");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [cashOnly, setCashOnly] = useState(Boolean(searchParams.get("account")));
  const [sort, setSort] = useState<Sort>("date_desc");
  const [page, setPage] = useState(0);
  const [showAudit, setShowAudit] = useState(false);

  const ledger = useAccData<LedgerResult>("ledger", {
    from: range.from,
    to: range.to,
    types: type,
    account,
    search,
    cashOnly,
    sort,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });
  const trial = useAccData<TrialBalance>("trial-balance");
  const balances = useAccData<BalancesResult>("balances");

  const resetPage = <V,>(setter: (v: V) => void) => (v: V) => {
    setter(v);
    setPage(0);
  };
  const pages = ledger.data ? Math.max(1, Math.ceil(ledger.data.total / PAGE_SIZE)) : 1;
  const entryCount = trial.data?.entry_count ?? 0;

  return (
    <PageShell
      title={t("accounting.transactions.title")}
      subtitle={t("accounting.transactions.subtitle")}
      actions={<PeriodPicker value={period} onChange={(v) => { setPeriod(v); setPage(0); }} />}
    >
      {trial.data &&
        (trial.data.unbalanced_entries === 0 ? (
          <Notice tone="gray" icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}>
            {t("accounting.transactions.balanced", { count: entryCount })}
          </Notice>
        ) : (
          <Notice tone="amber" icon={<XCircle className="w-4 h-4" />}>
            {t("accounting.transactions.unbalanced", { count: trial.data.unbalanced_entries })}
          </Notice>
        ))}

      <Card>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2">
          <form
            className="relative xl:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(searchInput.trim());
              setPage(0);
            }}
          >
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className={`${inputClass} pl-9`}
              placeholder={t("accounting.transactions.searchPlaceholder")}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onBlur={() => {
                if (searchInput.trim() !== search) {
                  setSearch(searchInput.trim());
                  setPage(0);
                }
              }}
            />
          </form>
          <select className={inputClass} value={type} onChange={(e) => resetPage(setType)(e.target.value)} aria-label={t("accounting.common.type")}>
            <option value="">{t("accounting.transactions.allTypes")}</option>
            {LEDGER_TXN_TYPES.map((ty) => (
              <option key={ty} value={ty}>{txnLabel(t, ty)}</option>
            ))}
          </select>
          <select className={inputClass} value={account} onChange={(e) => resetPage(setAccount)(e.target.value)} aria-label={t("accounting.common.account")}>
            <option value="">{t("accounting.transactions.allAccounts")}</option>
            {(balances.data?.accounts ?? []).map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
            <option value="unassigned">{t("accounting.common.unassigned")}</option>
          </select>
          <select className={inputClass} value={sort} onChange={(e) => resetPage(setSort)(e.target.value as Sort)} aria-label={t("accounting.common.period")}>
            <option value="date_desc">{t("accounting.transactions.sortNewest")}</option>
            <option value="date_asc">{t("accounting.transactions.sortOldest")}</option>
            <option value="amount_desc">{t("accounting.transactions.sortLargest")}</option>
            <option value="amount_asc">{t("accounting.transactions.sortSmallest")}</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
            <input type="checkbox" checked={cashOnly} onChange={(e) => resetPage(setCashOnly)(e.target.checked)} />
            {t("accounting.transactions.cashOnly")}
          </label>
          {ledger.data && <span className="text-xs text-gray-500">{t("accounting.transactions.results", { count: ledger.data.total })}</span>}
        </div>
      </Card>

      <Card padded>
        {ledger.error ? (
          <ErrorBox error={ledger.error} onRetry={ledger.reload} />
        ) : !ledger.data ? (
          <SkeletonRows rows={8} />
        ) : ledger.data.rows.length === 0 ? (
          <EmptyState title={t("accounting.common.noDataForPeriod")} />
        ) : (
          <>
            <TableWrap>
              <table className={`w-full min-w-[1100px] ${ledger.loading ? "opacity-60" : ""}`}>
                <thead>
                  <tr>
                    <th className={thClass}>{t("accounting.transactions.txnId")}</th>
                    <th className={thClass}>{t("accounting.common.dateTime")}</th>
                    <th className={thClass}>{t("accounting.common.type")}</th>
                    <th className={thClass}>{t("accounting.common.description")}</th>
                    <th className={thClass}>{t("accounting.transactions.ledgerAccount")}</th>
                    <th className={thClass}>{t("accounting.transactions.moneyAccount")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.transactions.debit")}</th>
                    <th className={`${thClass} text-right`}>{t("accounting.transactions.credit")}</th>
                    <th className={thClass}>{t("accounting.transactions.sourceRef")}</th>
                    <th className={thClass}>{t("accounting.common.createdBy")}</th>
                    <th className={thClass}>{t("accounting.common.notes")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.data.rows.map((r, i) => (
                    <tr key={`${r.entry_id}-${r.coa_code}-${i}`}>
                      <td className={`${tdClass} font-mono text-[11px] whitespace-nowrap`} title={r.entry_id}>{shortId(r.entry_id)}</td>
                      <td className={`${tdClass} text-xs whitespace-nowrap`}>{formatDateTime(r.entry_ts)}</td>
                      <td className={tdClass}><Badge>{txnLabel(t, r.txn_type)}</Badge></td>
                      <td className={`${tdClass} text-xs max-w-[220px]`}>{r.memo || "—"}</td>
                      <td className={`${tdClass} text-xs whitespace-nowrap`}>
                        <span className="text-gray-400 font-mono mr-1">{r.coa_code}</span>
                        {coaLabel(t, r.coa_code)}
                      </td>
                      <td className={`${tdClass} text-xs`}>
                        {r.coa_code === "1000" ? r.account_name ?? <Badge tone="amber">{t("accounting.common.unassigned")}</Badge> : "—"}
                      </td>
                      <td className={`${tdClass} text-right`}>{r.debit ? <Money value={r.debit} className="font-semibold" /> : ""}</td>
                      <td className={`${tdClass} text-right`}>{r.credit ? <Money value={r.credit} className="font-semibold" /> : ""}</td>
                      <td className={`${tdClass} font-mono text-[11px]`} title={r.source_id}>{shortId(r.source_id)}</td>
                      <td className={`${tdClass} text-xs`}>{r.created_by_email ?? "—"}</td>
                      <td className={`${tdClass} text-xs max-w-[160px]`}>{r.notes || "—"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className={`${tdClass} font-bold`} colSpan={6}>{t("accounting.transactions.totals")}</td>
                    <td className={`${tdClass} text-right font-black`}><Money value={ledger.data.total_debit} /></td>
                    <td className={`${tdClass} text-right font-black`}><Money value={ledger.data.total_credit} /></td>
                    <td className={tdClass} colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </TableWrap>
            <div className="flex items-center justify-between gap-2 mt-4">
              <Btn size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t("accounting.common.prev")}</Btn>
              <span className="text-xs text-gray-500">{t("accounting.common.pageOf", { page: page + 1, pages })}</span>
              <Btn size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>{t("accounting.common.next")}</Btn>
            </div>
          </>
        )}
      </Card>

      <Card
        title={t("accounting.transactions.auditTitle")}
        actions={
          <Btn size="sm" onClick={() => setShowAudit((v) => !v)} icon={<History className="w-3.5 h-3.5" />}>
            {showAudit ? t("accounting.transactions.auditHide") : t("accounting.transactions.auditShow")}
          </Btn>
        }
      >
        {showAudit ? <AuditPanel /> : null}
      </Card>
    </PageShell>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={<div className="p-6"><SkeletonRows rows={8} /></div>}>
      <TransactionsInner />
    </Suspense>
  );
}
