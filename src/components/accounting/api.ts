"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation, type TranslationKey } from "@/lib/i18n";

export class AccountingError extends Error {
  code: string;
  hint?: string;
  field?: string;
  constructor(code: string, hint?: string, field?: string) {
    super(code);
    this.code = code;
    this.hint = hint;
    this.field = field;
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

function toQuery(params?: Params): string {
  if (!params) return "";
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "" || v === false) continue;
    q.set(k, v === true ? "1" : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

async function handle<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error;
    throw new AccountingError(err?.code || "generic", err?.message, err?.field);
  }
  return body?.data as T;
}

export async function accGet<T>(resource: string, params?: Params, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/accounting/${resource}${toQuery(params)}`, { cache: "no-store", signal });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new AccountingError("network");
  }
  return handle<T>(res);
}

export async function accPost<T = unknown>(action: string, data: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/accounting/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch {
    throw new AccountingError("network");
  }
  return handle<T>(res);
}

/** One key per form opening, so a double-submit never creates two records. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
}

interface LoadState<T> {
  key: string;
  data: T | null;
  error: AccountingError | null;
}

/**
 * Loads an accounting resource. `loading` is derived (requested key differs
 * from the last settled key), so no state is set synchronously in effects.
 */
export function useAccData<T>(resource: string | null, params?: Params) {
  const [nonce, setNonce] = useState(0);
  const paramKey = JSON.stringify(params ?? {});
  const key = resource ? `${resource}|${paramKey}|${nonce}` : "";
  const [state, setState] = useState<LoadState<T>>({ key: "", data: null, error: null });

  useEffect(() => {
    if (!resource) return;
    const ctrl = new AbortController();
    accGet<T>(resource, JSON.parse(paramKey) as Params, ctrl.signal)
      .then((data) => setState({ key, data, error: null }))
      .catch((e: unknown) => {
        if ((e as Error)?.name === "AbortError") return;
        setState((prev) => ({
          key,
          data: prev.data,
          error: e instanceof AccountingError ? e : new AccountingError("generic"),
        }));
      });
    return () => ctrl.abort();
  }, [resource, paramKey, key]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return {
    data: state.data,
    error: state.key === key ? state.error : null,
    loading: Boolean(resource) && state.key !== key,
    reload,
  };
}

/** Translates API error codes (FIN_*) to the user's language. */
export function useErrorText() {
  const { t } = useTranslation("en");
  return useMemo(
    () => (err: unknown): string => {
      const code = err instanceof AccountingError ? err.code : "generic";
      const key = `accounting.errors.${code}` as TranslationKey;
      const text = t(key);
      if (text !== key) return text;
      return t("accounting.errors.generic");
    },
    [t]
  );
}
