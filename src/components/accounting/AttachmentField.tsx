"use client";

import React, { useMemo, useRef, useState } from "react";
import { ExternalLink, Loader2, Paperclip, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useTranslation } from "@/lib/i18n";

const BUCKET = "finance_attachments";
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Opens a private attachment through a short-lived signed URL. */
export async function openAttachment(path: string) {
  const supabase = createClient();
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener,noreferrer");
}

export function AttachmentLink({ path }: { path: string | null | undefined }) {
  const { t } = useTranslation("en");
  if (!path) return null;
  return (
    <button
      type="button"
      onClick={() => void openAttachment(path)}
      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
    >
      <Paperclip className="w-3.5 h-3.5" />
      {t("accounting.common.viewAttachment")}
    </button>
  );
}

/**
 * Uploads a receipt/invoice to the private finance bucket (owner-only storage
 * policy) and reports the stored path. Files are never public.
 */
export function AttachmentField({
  folder,
  value,
  onChange,
}: {
  folder: string;
  value: string | null;
  onChange: (path: string | null) => void;
}) {
  const { t } = useTranslation("en");
  const supabase = useMemo(() => createClient(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const upload = async (file: File) => {
    setError(false);
    if (file.size > MAX_BYTES || !ALLOWED.includes(file.type)) {
      setError(true);
      return;
    }
    setBusy(true);
    const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1].replace("jpeg", "jpg");
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now());
    const path = `fin/${folder}/${new Date().getFullYear()}/${id}.${ext}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    setBusy(false);
    if (upErr) {
      setError(true);
      return;
    }
    onChange(path);
  };

  return (
    <div className="space-y-1.5">
      <span className="text-xs font-bold text-gray-700">
        {t("accounting.common.attachment")} <span className="font-medium text-gray-400">{t("accounting.common.optional")}</span>
      </span>
      {value ? (
        <div className="flex items-center gap-3 min-h-[44px] px-3 rounded-xl border border-gray-200 bg-gray-50">
          <Paperclip className="w-4 h-4 text-gray-500 shrink-0" />
          <span className="text-xs text-gray-700 truncate flex-1">{value.split("/").pop()}</span>
          <button type="button" onClick={() => void openAttachment(value)} className="text-gray-500 hover:text-gray-900" aria-label={t("accounting.common.viewAttachment")}>
            <ExternalLink className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => onChange(null)} className="text-gray-500 hover:text-red-600" aria-label={t("accounting.common.removeAttachment")}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="w-full min-h-[44px] px-3 rounded-xl border border-dashed border-gray-300 text-xs font-semibold text-gray-600 hover:bg-gray-50 flex items-center justify-center gap-2"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
          {busy ? t("accounting.common.uploading") : t("accounting.common.attachFile")}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED.join(",")}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void upload(f);
        }}
      />
      {error && <p className="text-[11px] text-red-600">{t("accounting.common.uploadFailed")}</p>}
    </div>
  );
}
