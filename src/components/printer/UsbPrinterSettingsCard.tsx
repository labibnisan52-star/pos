"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bluetooth,
  Check,
  Crosshair,
  Loader2,
  MoveDown,
  Printer,
  Ruler,
  Unplug,
  Usb,
} from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import {
  autoReconnectPrinter,
  calibrateLabelGap,
  connectPrinter,
  disconnectPrinter,
  feedOneLabel,
  getStatus,
  printCalibrationLabel,
  subscribeStatus,
  testPrint,
  type PrinterStatus,
} from "@/lib/printer";
import {
  DOTS_PER_MM,
  GENERIC_ESCPOS_PRESET,
  XP365B_PRESET,
  isTsplPrinter,
  loadUsbPrinterSettings,
  saveUsbPrinterSettings,
  type PrinterConnection,
  type PrinterModel,
  type UsbPrinterSettings,
} from "@/lib/printer/settings";

type BusyAction = "connect" | "test" | "calibrate" | "gap" | "feed" | null;

const inputCls =
  "w-full min-h-[42px] px-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-bold text-gray-900";

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: React.ReactNode }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid gap-1.5 bg-gray-100 p-1 rounded-xl" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={`min-h-[38px] px-2 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
            value === o.value ? "bg-black text-white" : "text-gray-700 hover:text-gray-900"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <label className="block text-xs font-bold text-gray-600 mb-1">{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={inputCls}
      />
    </div>
  );
}

function LabelPreview({ settings }: { settings: UsbPrinterSettings }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { buildLabelCanvas, labelSizeDots } = await import("@/lib/printer/label");
      const { ensureFontsReady } = await import("@/lib/printer/raster");
      await ensureFontsReady();
      if (cancelled || !ref.current) return;
      const { width, height } = labelSizeDots(settings);
      const src = buildLabelCanvas(
        { productName: "Premium Cotton T-Shirt", price: 850, barcode: "48213790" },
        width,
        height,
        isTsplPrinter(settings) ? settings.labelOffsetXMm * DOTS_PER_MM : 0
      );
      const out = ref.current;
      out.width = src.width;
      out.height = src.height;
      out.getContext("2d")?.drawImage(src, 0, 0);
    })();
    return () => {
      cancelled = true;
    };
  }, [settings]);
  const scale = 1.25;
  return (
    <canvas
      ref={ref}
      aria-hidden
      className="bg-white border border-gray-300 rounded-md shadow-sm [image-rendering:pixelated]"
      style={{
        width: settings.labelWidthMm * DOTS_PER_MM * scale * 0.5,
        height: settings.labelHeightMm * DOTS_PER_MM * scale * 0.5,
      }}
    />
  );
}

export default function UsbPrinterSettingsCard() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<PrinterStatus>(() => getStatus());
  const [settings, setSettings] = useState<UsbPrinterSettings>(() => loadUsbPrinterSettings());
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    const unsub = subscribeStatus(setStatus);
    void autoReconnectPrinter();
    return unsub;
  }, []);

  const tspl = isTsplPrinter(settings);

  const update = (patch: Partial<UsbPrinterSettings>) => {
    setSettings(saveUsbPrinterSettings(patch));
  };

  const selectModel = (model: PrinterModel) => {
    update(model === "xprinter-xp365b" ? XP365B_PRESET : GENERIC_ESCPOS_PRESET);
  };

  const selectConnection = async (connection: PrinterConnection) => {
    if (connection === settings.connection) return;
    await disconnectPrinter();
    update({ connection });
    setStatus(getStatus());
    setFeedback(null);
  };

  const run = async (action: Exclude<BusyAction, null>, fn: () => Promise<unknown>, successMsg: string) => {
    setBusyAction(action);
    setFeedback(null);
    try {
      await fn();
      setFeedback({ type: "success", message: successMsg });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : t("usbPrinter.deviceDisconnected"),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const ensureConnected = async () => {
    if (!getStatus().connected && !(await autoReconnectPrinter())) {
      await connectPrinter();
    }
  };

  const handleConnect = () => run("connect", () => connectPrinter(), t("usbPrinter.connected"));

  const ConnIcon = settings.connection === "bluetooth" ? Bluetooth : Usb;
  const actionBtn =
    "min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 disabled:opacity-50";
  const disabled = !status.supported || busyAction !== null || status.busy;

  return (
    <div
      className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 space-y-5 shadow-2xs"
      style={{ fontFamily: "var(--font-noto-bengali), var(--font-geist-sans), sans-serif" }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <ConnIcon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-gray-900">{t("usbPrinter.sectionTitle")}</h2>
            <p className="text-xs text-gray-500 mt-0.5">{t("usbPrinter.sectionDesc")}</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border self-start sm:self-auto shrink-0 ${
            status.connected ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-gray-100 text-gray-600 border-gray-200"
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${status.connected ? "bg-emerald-500" : "bg-gray-400"}`} />
          {status.connected
            ? `${t("usbPrinter.connected")}${status.deviceName ? ` (${status.deviceName})` : ""}`
            : t("usbPrinter.disconnected")}
        </span>
      </div>

      {/* Model & connection */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-bold text-gray-600 mb-1">{t("usbPrinter.printerModel")}</label>
          <Segmented<PrinterModel>
            value={settings.printerModel}
            onChange={selectModel}
            options={[
              { value: "xprinter-xp365b", label: t("usbPrinter.modelXp365b") },
              { value: "generic-escpos", label: t("usbPrinter.modelGeneric") },
            ]}
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-gray-600 mb-1">{t("usbPrinter.connection")}</label>
          <Segmented<PrinterConnection>
            value={settings.connection}
            onChange={(c) => void selectConnection(c)}
            options={[
              { value: "usb", label: <><Usb className="w-3.5 h-3.5" />{t("usbPrinter.connectionUsb")}</> },
              { value: "bluetooth", label: <><Bluetooth className="w-3.5 h-3.5" />{t("usbPrinter.connectionBluetooth")}</> },
            ]}
          />
        </div>
      </div>

      {!status.supported && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{settings.connection === "bluetooth" ? t("usbPrinter.bleUnsupported") : t("usbPrinter.unsupported")}</span>
        </div>
      )}

      {tspl && (
        <div className="p-3.5 rounded-xl bg-[#faf9f6] border border-gray-200 text-xs text-gray-700 space-y-1">
          <p className="font-extrabold text-gray-900">{t("usbPrinter.xp365bSetupTitle")}</p>
          <p>1. {t("usbPrinter.xp365bStep1")}</p>
          <p>2. {t("usbPrinter.xp365bStep2")}</p>
          <p>3. {t("usbPrinter.xp365bStep3")}</p>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
            feedback.type === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {feedback.type === "success" ? <Check className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2.5">
        {!status.connected ? (
          <button type="button" disabled={!status.supported || busyAction !== null} onClick={() => void handleConnect()} className={`${actionBtn} bg-black text-white hover:bg-gray-800`}>
            {busyAction === "connect" ? <Loader2 className="w-4 h-4 animate-spin" /> : <ConnIcon className="w-4 h-4" />}
            <span>{t("usbPrinter.connect")}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => {
              setFeedback(null);
              void disconnectPrinter();
            }}
            className={`${actionBtn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}
          >
            <Unplug className="w-4 h-4" />
            <span>{t("usbPrinter.disconnect")}</span>
          </button>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => void run("test", async () => { await ensureConnected(); await testPrint(); }, t("usbPrinter.printSuccess"))}
          className={`${actionBtn} bg-[#f3f0ea] text-gray-900 hover:bg-gray-200`}
        >
          {busyAction === "test" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
          <span>{t("usbPrinter.testPrint")}</span>
        </button>

        {tspl && (
          <>
            <button
              type="button"
              disabled={disabled}
              onClick={() => void run("gap", async () => { await ensureConnected(); await calibrateLabelGap(); }, t("usbPrinter.calibrateGapDone"))}
              className={`${actionBtn} border border-gray-200 bg-white text-gray-800 hover:bg-gray-50`}
            >
              {busyAction === "gap" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
              <span>{t("usbPrinter.calibrateGap")}</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => void run("feed", async () => { await ensureConnected(); await feedOneLabel(); }, t("usbPrinter.printSuccess"))}
              className={`${actionBtn} border border-gray-200 bg-white text-gray-800 hover:bg-gray-50`}
            >
              {busyAction === "feed" ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoveDown className="w-4 h-4" />}
              <span>{t("usbPrinter.feedLabel")}</span>
            </button>
          </>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => void run("calibrate", async () => { await ensureConnected(); await printCalibrationLabel(); }, t("usbPrinter.printSuccess"))}
          className={`${actionBtn} border border-gray-200 bg-white text-gray-800 hover:bg-gray-50`}
        >
          {busyAction === "calibrate" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ruler className="w-4 h-4" />}
          <span>{t("usbPrinter.calibrationPrint")}</span>
        </button>
      </div>

      {/* Label settings + preview */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-5 pt-2 border-t border-gray-100">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <NumberField label={t("usbPrinter.labelWidthMm")} value={settings.labelWidthMm} min={20} max={80} onChange={(v) => update({ labelWidthMm: v })} />
          <NumberField label={t("usbPrinter.labelHeightMm")} value={settings.labelHeightMm} min={12} max={100} onChange={(v) => update({ labelHeightMm: v })} />
          {tspl ? (
            <NumberField label={t("usbPrinter.labelGapMm")} value={settings.labelGapMm} min={0} max={10} step={0.5} onChange={(v) => update({ labelGapMm: v })} />
          ) : (
            <NumberField label={t("usbPrinter.labelFeedMm")} value={settings.labelFeedMm} min={0} max={30} step={0.5} onChange={(v) => update({ labelFeedMm: v })} />
          )}

          <div>
            <label className="block text-xs font-bold text-gray-600 mb-1">
              {t("usbPrinter.density")} ({settings.density})
            </label>
            <input type="range" min={0} max={15} value={settings.density} onChange={(e) => update({ density: Number(e.target.value) })} className="w-full h-10 accent-black" />
          </div>
          {tspl && (
            <NumberField label={t("usbPrinter.labelSpeed")} value={settings.labelSpeed} min={1} max={6} onChange={(v) => update({ labelSpeed: v })} />
          )}
          <NumberField label={t("usbPrinter.defaultCopies")} value={settings.defaultCopies} min={1} max={100} onChange={(v) => update({ defaultCopies: v })} />

          {tspl && (
            <>
              <NumberField label={t("usbPrinter.offsetX")} value={settings.labelOffsetXMm} min={-10} max={10} step={0.5} onChange={(v) => update({ labelOffsetXMm: v })} />
              <NumberField label={t("usbPrinter.offsetY")} value={settings.labelOffsetYMm} min={-10} max={10} step={0.5} onChange={(v) => update({ labelOffsetYMm: v })} />
              <label className="sm:col-span-2 lg:col-span-1 flex items-center gap-2 text-xs font-bold text-gray-700 min-h-[42px]">
                <input type="checkbox" className="w-4 h-4 accent-black" checked={settings.labelRotate180} onChange={(e) => update({ labelRotate180: e.target.checked })} />
                {t("usbPrinter.rotate180")}
              </label>
            </>
          )}
        </div>

        <div className="flex flex-col items-center gap-2">
          <span className="text-xs font-bold text-gray-600">
            {t("usbPrinter.labelPreview")} · {settings.labelWidthMm}×{settings.labelHeightMm}mm
          </span>
          <div className="p-3 rounded-xl bg-gray-100 flex items-center justify-center min-w-[160px] min-h-[160px]">
            <LabelPreview settings={settings} />
          </div>
        </div>
      </div>

      {/* Receipt settings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-4 border-t border-gray-100">
        <div>
          <label className="block text-xs font-bold text-gray-600 mb-1">{t("usbPrinter.paperWidth")}</label>
          <Segmented<58 | 80>
            value={settings.paperWidthMm}
            onChange={(w) => update({ paperWidthMm: w })}
            options={[
              { value: 58, label: "58mm (384)" },
              { value: 80, label: "80mm (576)" },
            ]}
          />
        </div>
        <NumberField
          label={t("usbPrinter.receiptFeedLines")}
          value={settings.receiptExtraFeedLines}
          min={0}
          max={12}
          onChange={(v) => update({ receiptExtraFeedLines: v })}
        />
        {tspl && (
          <div>
            <label className="block text-xs font-bold text-gray-600 mb-1">{t("usbPrinter.receiptMode")}</label>
            <Segmented
              value={settings.receiptCommandSet}
              onChange={(v) => update({ receiptCommandSet: v })}
              options={[
                { value: "tspl", label: t("usbPrinter.receiptTspl") },
                { value: "escpos", label: t("usbPrinter.receiptEscpos") },
              ]}
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-xs font-bold text-gray-700 min-h-[42px]">
          <input type="checkbox" className="w-4 h-4 accent-black" checked={settings.openCashDrawer} onChange={(e) => update({ openCashDrawer: e.target.checked })} />
          {t("usbPrinter.openCashDrawer")}
        </label>
        {tspl && (
          <label className="flex items-center gap-2 text-xs font-bold text-gray-700 min-h-[42px] sm:col-span-2">
            <input type="checkbox" className="w-4 h-4 accent-black" checked={settings.invertBitmap} onChange={(e) => update({ invertBitmap: e.target.checked })} />
            {t("usbPrinter.invertBitmap")}
          </label>
        )}
        {tspl && <p className="text-[11px] text-gray-500 sm:col-span-2 lg:col-span-3">{t("usbPrinter.receiptHint")}</p>}
      </div>
    </div>
  );
}
