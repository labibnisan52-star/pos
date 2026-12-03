"use client";

import JsBarcode from "jsbarcode";
import { EscPosEncoder } from "./escpos";
import { bengaliFontStack, canvasToEscPosRaster, canvasToMonoBitmap, ensureFontsReady } from "./raster";
import {
  DOTS_PER_MM,
  getPaperWidthDots,
  isTsplPrinter,
  loadUsbPrinterSettings,
  type UsbPrinterSettings,
} from "./settings";
import { buildTsplBitmapJob, TsplEncoder } from "./tspl";
import { write } from "./transport";


export interface LabelPrintData {
  productName: string;
  price: number;
  barcode: string;
  sku?: string;
}

/**
 * Renders a product label at the given size (dots, 8 dots = 1mm).
 * Wide labels (e.g. 50x20mm) keep the original RIZQ layout; taller labels
 * (e.g. 30x40mm on the Xprinter XP-365B) use a stacked layout.
 * `offsetXDots` shifts everything horizontally for fine alignment.
 */
export function buildLabelCanvas(
  data: LabelPrintData,
  widthDots: number,
  heightDots: number,
  offsetXDots = 0
): HTMLCanvasElement {
  const canvas =
    widthDots / Math.max(1, heightDots) >= 1.8
      ? buildWideLabelCanvas(data, widthDots, heightDots)
      : buildStackedLabelCanvas(data, widthDots, heightDots);
  return offsetXDots ? shiftCanvas(canvas, offsetXDots) : canvas;
}

function shiftCanvas(src: HTMLCanvasElement, dx: number): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext("2d");
  if (!ctx) return src;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, Math.round(dx), 0);
  return out;
}

function padBarcode(code: string): string {
  return code && code.length < 8 ? code.padStart(8, "0") : code || "00000000";
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

/**
 * Draws a CODE128 barcode with every bar an exact whole number of printer
 * dots (no anti-aliasing), which is what makes small labels scan reliably.
 * Returns the drawn width.
 */
function drawCrispBarcode(
  ctx: CanvasRenderingContext2D,
  code: string,
  centerX: number,
  y: number,
  maxWidth: number,
  height: number
): number {
  const tmp = document.createElement("canvas");
  JsBarcode(tmp, code, { format: "CODE128", width: 1, height: 1, margin: 0, displayValue: false });
  const modules = tmp.width;
  const row = tmp.getContext("2d")?.getImageData(0, 0, modules, 1).data;
  if (!row || modules === 0) throw new Error("Barcode render failed");
  // Prefer room for a 10-moduleDots quiet zone on each side
  let moduleDots = Math.floor(maxWidth / (modules + 20));
  if (moduleDots < 1) moduleDots = Math.floor(maxWidth / modules);
  if (moduleDots < 1) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, Math.round(centerX - maxWidth / 2), y, maxWidth, height);
    return maxWidth;
  }
  const total = modules * moduleDots;
  const x0 = Math.round(centerX - total / 2);
  ctx.fillStyle = "#000000";
  for (let i = 0; i < modules; i++) {
    if (row[i * 4] < 128) ctx.fillRect(x0 + i * moduleDots, y, moduleDots, height);
  }
  return total;
}

function buildStackedLabelCanvas(data: LabelPrintData, widthDots: number, heightDots: number): HTMLCanvasElement {
  const W = Math.max(96, Math.ceil(widthDots / 8) * 8);
  const H = Math.max(96, Math.round(heightDots));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  // Scale typography with the label (reference: 30x40mm = 240x320 dots)
  const s = Math.min(W / 240, H / 320) * 1.0;
  const pad = Math.round(8 * Math.max(0.75, s));
  const innerW = W - pad * 2;
  const cx = W / 2;

  const brandPx = Math.max(16, Math.round(30 * s));
  const namePx = Math.max(12, Math.round(19 * s));
  const digitsPx = Math.max(11, Math.round(16 * s));
  const pricePx = Math.max(16, Math.round(34 * s));

  let y = pad - 2;
  ctx.font = `italic 900 ${brandPx}px 'Arial Black', Impact, sans-serif`;
  ctx.fillText("RIZQ", cx, y, innerW);
  y += brandPx + Math.round(4 * s);

  ctx.font = `700 ${namePx}px ${bengaliFontStack()}`;
  const nameLines = wrapLines(ctx, data.productName || "", innerW, 2);
  for (const line of nameLines) {
    ctx.fillText(line, cx, y, innerW);
    y += Math.round(namePx * 1.3);
  }
  y += Math.round(4 * s);

  // Price is anchored to the bottom; the barcode fills the space in between
  const priceY = H - pad - pricePx;
  const barcodeH = Math.max(28, priceY - y - digitsPx - Math.round(12 * s));
  const code = padBarcode(data.barcode);
  try {
    drawCrispBarcode(ctx, code, cx, y, innerW, barcodeH);
    y += barcodeH + Math.round(3 * s);
    ctx.font = `700 ${digitsPx}px 'Courier New', Courier, monospace`;
    ctx.fillText(code, cx, y, innerW);
  } catch {
    ctx.font = `700 ${digitsPx}px monospace`;
    ctx.fillText(code, cx, y + barcodeH / 2, innerW);
  }

  ctx.font = `900 ${pricePx}px Arial, Helvetica, sans-serif`;
  ctx.fillText(`TK ${data.price.toFixed(2)}`, cx, priceY, innerW);
  return canvas;
}

function buildWideLabelCanvas(
  data: LabelPrintData,
  widthDots: number,
  heightDots: number
): HTMLCanvasElement {
  // Match the exact 50x20mm (384x160 dots) NIIMBOT label style & layout
  const W = Math.max(160, Math.ceil(widthDots / 8) * 8);
  const H = Math.max(96, Math.round(heightDots));
  const scaleX = W / 384;
  const scaleY = H / 160;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#000000";

  // Top Center: Brand Name "RIZQ"
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `italic 900 ${Math.round(32 * scaleY)}px 'Arial Black', Impact, sans-serif`;
  ctx.fillText("RIZQ", W / 2, Math.round(6 * scaleY));

  // Middle: Code128 Barcode with number below
  const effectiveCode =
    data.barcode && data.barcode.length < 8
      ? data.barcode.padStart(8, "0")
      : data.barcode || "00000000";

  const barcodeCanvas = document.createElement("canvas");
  try {
    JsBarcode(barcodeCanvas, effectiveCode, {
      format: "CODE128",
      width: 1.8,
      height: 55,
      displayValue: true,
      fontSize: 12,
      margin: 4,
      background: "#ffffff",
      lineColor: "#000000",
    });

    const targetW = Math.round(280 * scaleX);
    const targetH = Math.round(75 * scaleY);
    const barcodeX = Math.round((W - targetW) / 2);
    const barcodeY = Math.round(40 * scaleY);
    ctx.drawImage(barcodeCanvas, barcodeX, barcodeY, targetW, targetH);
  } catch {
    ctx.font = "bold 16px monospace";
    ctx.fillText(effectiveCode, W / 2, Math.round(52 * scaleY), W - 24);
  }

  // Bottom Left: Product Name (up to 2 lines)
  ctx.textAlign = "left";
  ctx.font = `bold ${Math.round(16 * scaleY)}px ${bengaliFontStack()}`;
  const maxTextWidth = W * 0.65;
  const words = data.productName.split(" ");
  let lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width > maxTextWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  lines = lines.slice(0, 2);

  const textStartY = Math.round(122 * scaleY);
  const lineHeight = Math.round(18 * scaleY);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(
      lines[i],
      Math.round(12 * scaleX),
      textStartY + i * lineHeight,
      maxTextWidth
    );
  }

  // Bottom Right: Price ("TK 500.00")
  ctx.textAlign = "right";
  ctx.font = `bold ${Math.round(26 * scaleY)}px Arial, Helvetica, sans-serif`;
  ctx.fillText(
    `TK ${data.price.toFixed(2)}`,
    W - Math.round(12 * scaleX),
    Math.round(126 * scaleY)
  );

  return canvas;
}

/** Label size in printer dots for the current settings (width rounded to 8). */
export function labelSizeDots(settings: UsbPrinterSettings) {
  const tspl = isTsplPrinter(settings);
  const maxW = tspl ? 640 : getPaperWidthDots(settings.paperWidthMm);
  return {
    width: Math.min(maxW, Math.ceil((settings.labelWidthMm * DOTS_PER_MM) / 8) * 8),
    height: Math.round(settings.labelHeightMm * DOTS_PER_MM),
  };
}

function tsplJob(settings: UsbPrinterSettings, canvas: HTMLCanvasElement, copies: number): Uint8Array {
  return buildTsplBitmapJob(canvasToMonoBitmap(canvas), {
    widthMm: settings.labelWidthMm,
    heightMm: settings.labelHeightMm,
    gapMm: settings.labelGapMm,
    density: settings.density,
    speed: settings.labelSpeed,
    rotate180: settings.labelRotate180,
    offsetYMm: settings.labelOffsetYMm,
    invert: settings.invertBitmap,
    copies,
    cut: settings.cutAfterPrint,
  });
}

export async function printLabelEscPos(
  data: LabelPrintData,
  copies?: number
): Promise<void> {
  await ensureFontsReady();

  const settings = loadUsbPrinterSettings();
  const count = Math.max(
    1,
    Math.min(1000, Math.round(copies ?? settings.defaultCopies))
  );

  if (isTsplPrinter(settings)) {
    const { width, height } = labelSizeDots(settings);
    const canvas = buildLabelCanvas(data, width, height, settings.labelOffsetXMm * DOTS_PER_MM);
    // One bitmap + PRINT 1,n: the printer repeats it n times, gap-to-gap
    await write(tsplJob(settings, canvas, count));
    return;
  }

  const paperMaxDots = getPaperWidthDots(settings.paperWidthMm);
  const labelWidthDots = Math.min(
    paperMaxDots,
    Math.ceil((settings.labelWidthMm * DOTS_PER_MM) / 8) * 8
  );
  const labelHeightDots = Math.round(settings.labelHeightMm * DOTS_PER_MM);
  const feedDots = Math.round(settings.labelFeedMm * DOTS_PER_MM);

  const canvas = buildLabelCanvas(data, labelWidthDots, labelHeightDots);
  const raster = canvasToEscPosRaster(canvas, { bandHeight: 128, threshold: 175 });

  const encoder = new EscPosEncoder().init().density(settings.density);

  for (let i = 0; i < count; i++) {
    encoder.raw(raster);
    if (feedDots > 0) {
      encoder.feedDots(feedDots);
    }
  }

  if (settings.cutAfterPrint) {
    encoder.cut(true);
  }

  await write(encoder.build());
}

/**
 * Prints a calibration border + 5mm tick ruler matching the configured labelWidthMm x labelHeightMm
 * so the user can tune label size and fixed feed on printers without a gap sensor.
 */
export async function printCalibrationLabelEscPos(): Promise<void> {
  await ensureFontsReady();

  const settings = loadUsbPrinterSettings();
  const tspl = isTsplPrinter(settings);
  const size = labelSizeDots(settings);
  const W = size.width;
  const H = tspl ? size.height : Math.max(96, size.height);
  const feedDots = Math.round(settings.labelFeedMm * DOTS_PER_MM);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#000000";
  ctx.fillStyle = "#000000";
  ctx.lineWidth = 2;

  // Outer border box
  ctx.strokeRect(2, 2, W - 4, H - 4);

  // 5mm ruler ticks along top & left
  const tickStep = 5 * DOTS_PER_MM; // 40 dots = 5mm
  for (let x = tickStep; x < W - 4; x += tickStep) {
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x, 12);
    ctx.stroke();
  }
  for (let y = tickStep; y < H - 4; y += tickStep) {
    ctx.beginPath();
    ctx.moveTo(2, y);
    ctx.lineTo(12, y);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 16px Arial, Helvetica, sans-serif";
  ctx.fillText(
    `${settings.labelWidthMm}x${settings.labelHeightMm}mm`,
    W / 2,
    H / 2 - 12
  );
  ctx.font = "bold 13px Arial, Helvetica, sans-serif";
  ctx.fillText(
    tspl ? `Gap: ${settings.labelGapMm}mm` : `Feed: ${settings.labelFeedMm}mm`,
    W / 2,
    H / 2 + 12
  );

  if (tspl) {
    const shifted = settings.labelOffsetXMm ? shiftCanvas(canvas, settings.labelOffsetXMm * DOTS_PER_MM) : canvas;
    await write(tsplJob(settings, shifted, 1));
    return;
  }

  const raster = canvasToEscPosRaster(canvas, { bandHeight: 128, threshold: 175 });
  const encoder = new EscPosEncoder()
    .init()
    .density(settings.density)
    .raw(raster)
    .feedDots(feedDots);

  await write(encoder.build());
}


/**
 * TSPL only: makes the printer measure the label + gap length with its
 * sensor (feeds 1–3 labels). Run after loading a new roll.
 */
export async function calibrateLabelGap(): Promise<void> {
  const settings = loadUsbPrinterSettings();
  if (!isTsplPrinter(settings)) return;
  const job = new TsplEncoder()
    .size(settings.labelWidthMm, settings.labelHeightMm)
    .gap(settings.labelGapMm, 0)
    .gapDetect()
    .build();
  await write(job);
}

/** TSPL only: feeds one blank label. */
export async function feedOneLabel(): Promise<void> {
  const settings = loadUsbPrinterSettings();
  if (!isTsplPrinter(settings)) return;
  await write(
    new TsplEncoder().size(settings.labelWidthMm, settings.labelHeightMm).gap(settings.labelGapMm, 0).formFeed().build()
  );
}
