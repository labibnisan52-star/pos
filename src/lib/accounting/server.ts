// Server-side only: imported exclusively from route handlers under /api/accounting.
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/utils/supabase/server";

export interface ApiErrorBody {
  error: { code: string; message?: string; field?: string };
}

export function apiError(status: number, code: string, message?: string, field?: string) {
  return NextResponse.json<ApiErrorBody>({ error: { code, message, field } }, { status });
}

/**
 * Verifies the session with Supabase Auth (not just the cookie) and that the
 * user's profile role is "owner". The database enforces the same rule again
 * via RLS and inside every accounting function.
 */
export async function requireOwner(): Promise<
  { ok: true; supabase: SupabaseClient; userId: string } | { ok: false; response: NextResponse }
> {
  const supabase = await createServerSupabaseClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) {
    return { ok: false, response: apiError(401, "FIN_UNAUTHENTICATED") };
  }
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userData.user.id)
    .single();
  if (profileError || profile?.role !== "owner") {
    return { ok: false, response: apiError(403, "FIN_FORBIDDEN") };
  }
  return { ok: true, supabase, userId: userData.user.id };
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
}

/** Maps database errors to stable codes the UI can translate. */
export function dbError(err: PostgrestLikeError) {
  const message = err.message || "";
  if (/^FIN_[A-Z_]+$/.test(message)) {
    const status = message === "FIN_FORBIDDEN" ? 403 : 400;
    return apiError(status, message, err.hint || undefined);
  }
  if (err.code === "42501") return apiError(403, "FIN_FORBIDDEN");
  if (err.code === "PGRST202" || err.code === "42883" || err.code === "42P01" || err.code === "PGRST205") {
    return apiError(503, "FIN_NOT_INSTALLED", "Run 17_accounting_module.sql in the Supabase SQL editor.");
  }
  if (err.code === "23505") return apiError(409, "FIN_DUPLICATE");
  if (err.code === "23514" || err.code === "22P02" || err.code === "22007" || err.code === "22008") {
    return apiError(400, "FIN_INVALID_INPUT");
  }
  console.error("[accounting] database error", err);
  return apiError(500, "FIN_SERVER_ERROR");
}
