"use client";

import { useRef, useState } from "react";
import { Camera, ImagePlus, Plus } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

const LOCALE = "en" as const;

const CAMERA_MAX_DIM = 640;
const CAMERA_JPEG_QUALITY = 0.45;

async function compressCameraImage(file: File): Promise<File> {
  if (typeof window === "undefined" || !file.type.startsWith("image/")) {
    return file;
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const scale = Math.min(
          1,
          CAMERA_MAX_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const w = Math.max(1, Math.round((img.naturalWidth || CAMERA_MAX_DIM) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || CAMERA_MAX_DIM) * scale));

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[^.]+$/, "") || "camera";
            resolve(new File([blob], `${baseName}.jpg`, { type: "image/jpeg" }));
          },
          "image/jpeg",
          CAMERA_JPEG_QUALITY
        );
      } catch {
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };

    img.src = url;
  });
}

interface InputBarProps {
  onPickImages: (files: FileList | File[]) => void;
  onSend: (text: string) => "ok" | "invalid";
  text: string;
  onTextChange: (text: string) => void;
  /** Category picker rendered at the start of the composer. */
  category: React.ReactNode;
}

/** Floating composer: category, camera, gallery, one-line input and Add. */
export default function InputBar({ onPickImages, onSend, text, onTextChange, category }: InputBarProps) {
  const { t } = useTranslation(LOCALE);
  const [isCapturing, setIsCapturing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const handlePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      onPickImages(files);
    }
    e.target.value = "";
  };

  const handleCameraCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) {
      e.target.value = "";
      return;
    }
    const captured = Array.from(files);
    e.target.value = "";

    setIsCapturing(true);
    try {
      const compressed = await Promise.all(captured.map(compressCameraImage));
      onPickImages(compressed);
    } finally {
      setIsCapturing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    onSend(value);
    onTextChange("");
  };

  const iconBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-gray-600 hover:bg-[#f6f4f0] disabled:opacity-40";

  const mediaButtons = (
    <>
      <button
        type="button"
        onClick={() => cameraRef.current?.click()}
        disabled={isCapturing}
        aria-label={t("qa.camera")}
        title={t("qa.camera")}
        className={iconBtn}
      >
        <Camera className="h-[18px] w-[18px]" />
      </button>
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        aria-label={t("qa.gallery")}
        title={t("qa.gallery")}
        className={iconBtn}
      >
        <ImagePlus className="h-[18px] w-[18px]" />
      </button>
    </>
  );

  return (
    <div className="shrink-0 px-0 pb-[env(safe-area-inset-bottom)] md:px-6 md:pb-6">
      <form
        onSubmit={handleSubmit}
        className="mx-auto w-full max-w-[600px] border-t border-[#ebe7e0] bg-white p-2.5 md:rounded-2xl md:border md:shadow-[0_8px_30px_rgba(0,0,0,0.08)]"
      >
        <input ref={fileRef} type="file" accept="image/*" multiple onChange={handlePick} className="hidden" />
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleCameraCapture}
          className="hidden"
        />

        {/* Mobile: category + media on top row */}
        <div className="mb-2 flex items-center justify-between gap-2 md:hidden">
          {category}
          <div className="flex items-center gap-1">{mediaButtons}</div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-1.5 md:flex">
            {category}
            {mediaButtons}
          </div>
          <input
            type="text"
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder={t("qa.placeholder")}
            aria-label={t("qa.placeholder")}
            autoComplete="off"
            enterKeyHint="send"
            className="h-11 min-w-0 flex-1 rounded-xl bg-[#f6f4f0] px-3.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:ring-1 focus:ring-[#c4552c] md:h-10"
          />
          <button
            type="submit"
            disabled={!text.trim()}
            aria-label={t("qa.add")}
            className="flex h-11 w-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-[#c4552c] text-sm font-semibold text-white transition-colors hover:bg-[#ad4823] disabled:bg-[#e8b8a3] md:h-10 md:w-auto md:px-4"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden md:inline">{t("qa.add")}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
