import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildTsplBitmapJob, packMonochrome, TsplEncoder } from "../printer/tspl.ts";
import { normalizePrinterSettings, XP365B_PRESET } from "../printer/settings.ts";

function rgba(width: number, height: number, black: Array<[number, number]>): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x, y] of black) {
    const i = (y * width + x) * 4;
    px[i] = px[i + 1] = px[i + 2] = 0;
  }
  return px;
}

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

describe("TSPL encoder (Xprinter XP-365B)", () => {
  it("packs pixels MSB-first, 1 = black, rows padded to whole bytes", () => {
    const bmp = packMonochrome(rgba(9, 2, [[0, 0], [8, 0], [7, 1]]), 9, 2);
    assert.equal(bmp.widthBytes, 2);
    assert.deepEqual(Array.from(bmp.data), [0x80, 0x80, 0x01, 0x00]);
  });

  it("treats transparent pixels as white paper", () => {
    const px = new Uint8ClampedArray(8 * 4); // all zero = transparent black
    assert.deepEqual(Array.from(packMonochrome(px, 8, 1).data), [0x00]);
  });

  it("builds a complete 30x40mm label job with gap, bitmap and copies", () => {
    const bmp = packMonochrome(rgba(16, 2, [[0, 0]]), 16, 2);
    const job = buildTsplBitmapJob(bmp, {
      widthMm: 30, heightMm: 40, gapMm: 2, density: 8, speed: 4,
      rotate180: false, offsetYMm: 0.5, invert: false, copies: 3,
    });
    const s = text(job);
    assert.ok(s.startsWith("SIZE 30 mm,40 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1,0\r\n"));
    assert.ok(s.includes("SHIFT 4\r\nDENSITY 8\r\nSPEED 4\r\nSET TEAR ON\r\nSET CUTTER OFF\r\nCLS\r\n"));
    const header = "BITMAP 0,0,2,2,0,";
    const at = s.indexOf(header) + header.length;
    // TSPL prints 0 bits: black pixel (1) must be sent as 0
    assert.deepEqual(Array.from(job.slice(at, at + 4)), [0x7f, 0xff, 0xff, 0xff]);
    assert.ok(s.endsWith("\r\nPRINT 1,3\r\n"));
  });

  it("supports inverted polarity, rotation, continuous paper and the cash drawer", () => {
    const bmp = packMonochrome(rgba(8, 1, [[0, 0]]), 8, 1);
    const job = buildTsplBitmapJob(bmp, {
      widthMm: 80, heightMm: 123.46, gapMm: 0, density: 30, speed: 9,
      rotate180: true, offsetYMm: 0, invert: true, copies: 1, cashDrawer: true,
    });
    const s = text(job);
    assert.ok(s.includes("SIZE 80 mm,123.5 mm") && s.includes("GAP 0 mm,0 mm") && s.includes("DIRECTION 0,0"));
    assert.ok(s.includes("DENSITY 15") && s.includes("SPEED 6"), "values are clamped");
    assert.ok(s.includes("BITMAP 0,0,1,1,0,\x80\r\n"));
    assert.ok(s.endsWith("CASHDRAWER 0,25,250\r\n"));
  });

  it("encodes gap calibration and form feed", () => {
    assert.equal(text(new TsplEncoder().gapDetect().formFeed().build()), "GAPDETECT\r\nFORMFEED\r\n");
  });
});

describe("printer settings", () => {
  it("XP-365B preset targets 30x40mm TSPL labels", () => {
    const s = normalizePrinterSettings(XP365B_PRESET);
    assert.equal(s.printerModel, "xprinter-xp365b");
    assert.equal(s.labelWidthMm, 30);
    assert.equal(s.labelHeightMm, 40);
    assert.equal(s.receiptCommandSet, "tspl");
    assert.equal(s.connection, "usb");
  });

  it("clamps bad stored values and keeps old settings working", () => {
    const s = normalizePrinterSettings({ density: 99, labelSpeed: 0, labelOffsetXMm: -50, labelWidthMm: 5 } as never);
    assert.equal(s.density, 15);
    assert.equal(s.labelSpeed, 1);
    assert.equal(s.labelOffsetXMm, -10);
    assert.equal(s.labelWidthMm, 20);
    assert.equal(normalizePrinterSettings({}).printerModel, "generic-escpos", "existing users keep the 587CII profile");
  });
});
