/**
 * Direct thermal printer settings (stored per browser in localStorage).
 *
 * Two printer profiles are supported:
 *  - "generic-escpos": ESC/POS receipt printers without a gap sensor
 *    (e.g. Model 587CII). Labels are fixed-length raster + fixed feed.
 *  - "xprinter-xp365b": Xprinter XP-365B thermal barcode/label printer
 *    (203 DPI, 20–80mm media, gap sensor). Labels use TSPL (SIZE/GAP/BITMAP)
 *    so the printer stops exactly on each label; receipts use TSPL on
 *    continuous paper (or ESC/POS if the printer is switched to receipt mode).
 */

export type PrinterModel = "generic-escpos" | "xprinter-xp365b";
export type PrinterConnection = "usb" | "bluetooth";
export type ReceiptCommandSet = "tspl" | "escpos";

export interface UsbPrinterSettings {
  printerModel: PrinterModel;
  connection: PrinterConnection;
  paperWidthMm: 58 | 80;
  /** 0 - 15 density level */
  density: number;
  labelWidthMm: number;
  labelHeightMm: number;
  receiptExtraFeedLines: number;
  /** Fixed feed in mm after each label (generic printers without a gap sensor) */
  labelFeedMm: number;
  defaultCopies: number;
  /** Disabled by default (587CII has no auto-cutter) */
  cutAfterPrint: boolean;
  /** Optional cash drawer kick pulse */
  openCashDrawer: boolean;
  /** TSPL: gap between labels (mm) */
  labelGapMm: number;
  /** TSPL: print speed 1–6 inch/s */
  labelSpeed: number;
  /** TSPL: rotate output 180° (DIRECTION 0 instead of 1) */
  labelRotate180: boolean;
  /** TSPL: fine horizontal / vertical position adjustment (mm) */
  labelOffsetXMm: number;
  labelOffsetYMm: number;
  /** TSPL: invert bitmap polarity (safety switch for firmware variants) */
  invertBitmap: boolean;
  /** XP-365B: how receipts are sent */
  receiptCommandSet: ReceiptCommandSet;
}

export const DOTS_PER_MM = 8; // ~203 DPI

export const DEFAULT_USB_PRINTER_SETTINGS: UsbPrinterSettings = {
  printerModel: "generic-escpos",
  connection: "usb",
  paperWidthMm: 58,
  density: 10,
  labelWidthMm: 50,
  labelHeightMm: 20,
  receiptExtraFeedLines: 4,
  labelFeedMm: 7,
  defaultCopies: 1,
  cutAfterPrint: false,
  openCashDrawer: false,
  labelGapMm: 2,
  labelSpeed: 4,
  labelRotate180: false,
  labelOffsetXMm: 0,
  labelOffsetYMm: 0,
  invertBitmap: false,
  receiptCommandSet: "tspl",
};

/** One-click preset for the Xprinter XP-365B with 30 × 40 mm labels. */
export const XP365B_PRESET: Partial<UsbPrinterSettings> = {
  printerModel: "xprinter-xp365b",
  paperWidthMm: 80,
  density: 8,
  labelWidthMm: 30,
  labelHeightMm: 40,
  labelGapMm: 2,
  labelSpeed: 4,
  labelRotate180: false,
  labelOffsetXMm: 0,
  labelOffsetYMm: 0,
  invertBitmap: false,
  receiptCommandSet: "tspl",
  cutAfterPrint: false,
};

/** Preset restoring the original 587CII ESC/POS behaviour. */
export const GENERIC_ESCPOS_PRESET: Partial<UsbPrinterSettings> = {
  printerModel: "generic-escpos",
  paperWidthMm: 58,
  density: 10,
  labelWidthMm: 50,
  labelHeightMm: 20,
  labelFeedMm: 7,
};

const STORAGE_KEY = "rizq_usb_printer_settings_v5";

export function getPaperWidthDots(paperWidthMm: 58 | 80): number {
  return paperWidthMm === 80 ? 576 : 384;
}

export function isTsplPrinter(s: UsbPrinterSettings): boolean {
  return s.printerModel === "xprinter-xp365b";
}

export function normalizePrinterSettings(parsed: Partial<UsbPrinterSettings>): UsbPrinterSettings {
  const d = DEFAULT_USB_PRINTER_SETTINGS;
  return {
    printerModel: parsed.printerModel === "xprinter-xp365b" ? "xprinter-xp365b" : "generic-escpos",
    connection: parsed.connection === "bluetooth" ? "bluetooth" : "usb",
    paperWidthMm: parsed.paperWidthMm === 80 ? 80 : 58,
    density: clampNumber(parsed.density, 0, 15, d.density),
    labelWidthMm: clampNumber(parsed.labelWidthMm, 20, 80, d.labelWidthMm),
    labelHeightMm: clampNumber(parsed.labelHeightMm, 12, 100, d.labelHeightMm),
    receiptExtraFeedLines: clampNumber(parsed.receiptExtraFeedLines, 0, 12, d.receiptExtraFeedLines),
    labelFeedMm: clampNumber(parsed.labelFeedMm, 0, 30, d.labelFeedMm),
    defaultCopies: clampNumber(parsed.defaultCopies, 1, 100, d.defaultCopies),
    cutAfterPrint: Boolean(parsed.cutAfterPrint),
    openCashDrawer: Boolean(parsed.openCashDrawer),
    labelGapMm: clampNumber(parsed.labelGapMm, 0, 10, d.labelGapMm),
    labelSpeed: Math.round(clampNumber(parsed.labelSpeed, 1, 6, d.labelSpeed)),
    labelRotate180: Boolean(parsed.labelRotate180),
    labelOffsetXMm: clampNumber(parsed.labelOffsetXMm, -10, 10, d.labelOffsetXMm),
    labelOffsetYMm: clampNumber(parsed.labelOffsetYMm, -10, 10, d.labelOffsetYMm),
    invertBitmap: Boolean(parsed.invertBitmap),
    receiptCommandSet: parsed.receiptCommandSet === "escpos" ? "escpos" : "tspl",
  };
}

export function loadUsbPrinterSettings(): UsbPrinterSettings {
  if (typeof window === "undefined") return DEFAULT_USB_PRINTER_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_USB_PRINTER_SETTINGS;
    return normalizePrinterSettings(JSON.parse(raw) as Partial<UsbPrinterSettings>);
  } catch {
    return DEFAULT_USB_PRINTER_SETTINGS;
  }
}

export function saveUsbPrinterSettings(next: Partial<UsbPrinterSettings>): UsbPrinterSettings {
  const merged = normalizePrinterSettings({ ...loadUsbPrinterSettings(), ...next });
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      window.dispatchEvent(new CustomEvent(PRINTER_SETTINGS_EVENT, { detail: merged }));
    } catch {
      // Ignore storage quota errors
    }
  }
  return merged;
}

export const PRINTER_SETTINGS_EVENT = "rizq-printer-settings-change";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
