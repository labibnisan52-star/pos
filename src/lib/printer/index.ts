"use client";

import type {
  ReceiptOrderData,
  StorePrintSettings,
} from "@/components/ReceiptModal";
import { EscPosEncoder } from "./escpos";
import {
  calibrateLabelGap,
  feedOneLabel,
  labelSizeDots,
  printCalibrationLabelEscPos,
  printLabelEscPos,
  type LabelPrintData,
} from "./label";
import { bengaliFontStack, canvasToEscPosRaster, canvasToMonoBitmap, ensureFontsReady } from "./raster";
import { printReceiptEscPos } from "./receipt";
import { DOTS_PER_MM, getPaperWidthDots, isTsplPrinter, loadUsbPrinterSettings } from "./settings";
import { buildTsplBitmapJob } from "./tspl";
import {
  autoReconnect,
  connect,
  disconnect,
  getPrinterStatus,
  isSupported,
  subscribePrinterStatus,
  write,
} from "./transport";
import type { PrinterStatus } from "./webusb";

export type { LabelPrintData, PrinterStatus };
export { calibrateLabelGap, feedOneLabel };

/** Whether the selected connection (USB or Bluetooth) works in this browser. */
export function isDirectPrintSupported(): boolean {
  return isSupported();
}

/** @deprecated kept for existing callers — same as isDirectPrintSupported */
export function isWebUsbSupported(): boolean {
  return isSupported();
}

export async function connectPrinter(): Promise<PrinterStatus> {
  return connect();
}

export async function autoReconnectPrinter(): Promise<boolean> {
  return autoReconnect();
}

export async function disconnectPrinter(): Promise<void> {
  return disconnect();
}

export function getStatus(): PrinterStatus {
  return getPrinterStatus();
}

export function subscribeStatus(
  listener: (status: PrinterStatus) => void
): () => void {
  return subscribePrinterStatus(listener);
}

export async function printReceipt(
  order: ReceiptOrderData,
  storeSettings: StorePrintSettings
): Promise<void> {
  return printReceiptEscPos(order, storeSettings);
}

export async function printLabel(
  data: LabelPrintData,
  copies?: number
): Promise<void> {
  return printLabelEscPos(data, copies);
}

export async function printCalibrationLabel(): Promise<void> {
  return printCalibrationLabelEscPos();
}

export async function testPrint(): Promise<void> {
  await ensureFontsReady();
  const settings = loadUsbPrinterSettings();

  if (isTsplPrinter(settings)) {
    // Label-sized test page with Bangla, English and size info
    const { width, height } = labelSizeDots(settings);
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    const g = c.getContext("2d");
    if (!g) throw new Error("Canvas context unavailable");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, width, height);
    g.fillStyle = "#000000";
    g.strokeStyle = "#000000";
    g.lineWidth = 2;
    g.strokeRect(3, 3, width - 6, height - 6);
    g.textAlign = "center";
    g.textBaseline = "middle";
    const lines: Array<[string, number]> = [
      ["RIZQ POS", 26],
      ["টেস্ট প্রিন্ট", 22],
      ["XP-365B · TSPL", 14],
      [`${settings.labelWidthMm}×${settings.labelHeightMm}mm`, 16],
      [`D${settings.density} S${settings.labelSpeed}`, 13],
    ];
    const step = height / (lines.length + 1);
    lines.forEach(([text, px], i) => {
      g.font = `800 ${px}px ${bengaliFontStack()}`;
      g.fillText(text, width / 2, step * (i + 1), width - 12);
    });
    const shifted = document.createElement("canvas");
    shifted.width = width;
    shifted.height = height;
    const sg = shifted.getContext("2d")!;
    sg.fillStyle = "#ffffff";
    sg.fillRect(0, 0, width, height);
    sg.drawImage(c, Math.round(settings.labelOffsetXMm * DOTS_PER_MM), 0);
    await write(
      buildTsplBitmapJob(canvasToMonoBitmap(shifted), {
        widthMm: settings.labelWidthMm,
        heightMm: settings.labelHeightMm,
        gapMm: settings.labelGapMm,
        density: settings.density,
        speed: settings.labelSpeed,
        rotate180: settings.labelRotate180,
        offsetYMm: settings.labelOffsetYMm,
        invert: settings.invertBitmap,
        copies: 1,
      })
    );
    return;
  }

  const W = getPaperWidthDots(settings.paperWidthMm);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = 170;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, 170);
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  ctx.font = `900 24px ${bengaliFontStack()}`;
  ctx.fillText("RIZQ POS — টেস্ট প্রিন্ট", W / 2, 14, W - 20);

  ctx.font = `600 15px ${bengaliFontStack()}`;
  ctx.fillText("WebUSB ESC/POS প্রিন্টার সংযুক্ত!", W / 2, 52, W - 20);
  ctx.fillText(
    `Paper: ${settings.paperWidthMm}mm (${W} dots) • Density: ${settings.density}`,
    W / 2,
    80,
    W - 20
  );
  ctx.fillText(new Date().toLocaleString(), W / 2, 110, W - 20);

  const raster = canvasToEscPosRaster(canvas, { bandHeight: 128, threshold: 175 });
  const encoder = new EscPosEncoder()
    .init()
    .density(settings.density)
    .raw(raster)
    .feedLines(settings.receiptExtraFeedLines);

  await write(encoder.build());
}

