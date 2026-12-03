/**
 * Zero-dependency TSPL/TSPL2 command builder for label printers such as the
 * Xprinter XP-365B (203 DPI = 8 dots/mm).
 *
 * Everything is printed as a 1-bit BITMAP rendered from a canvas, so Bangla
 * text, logos and barcodes look identical to the on-screen preview and no
 * printer fonts/code pages are needed.
 *
 * Bitmap polarity: in TSPL a 0 bit prints a black dot and a 1 bit leaves the
 * paper white. `invert` flips this for firmware that behaves the other way.
 */

const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

function ascii(text: string): number[] {
  if (encoder) return Array.from(encoder.encode(text));
  return Array.from(text, (c) => c.charCodeAt(0) & 0x7f);
}

function fmt(n: number): string {
  // TSPL accepts decimals for mm; keep at most 1 decimal and never "-0"
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? "0" : String(r);
}

export interface MonoBitmap {
  /** Bytes per row (width / 8, rounded up) */
  widthBytes: number;
  height: number;
  /** Row-major, MSB = left-most dot, 1 = BLACK */
  data: Uint8Array;
}

/**
 * Packs RGBA pixels into a 1-bit bitmap (1 = black). Transparent pixels are
 * composited over white.
 */
export function packMonochrome(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 160
): MonoBitmap {
  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      const r = rgba[i] * a + 255 * (1 - a);
      const g = rgba[i + 1] * a + 255 * (1 - a);
      const b = rgba[i + 2] * a + 255 * (1 - a);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < threshold) {
        data[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return { widthBytes, height, data };
}

export class TsplEncoder {
  private bytes: number[] = [];

  private cmd(line: string): this {
    this.bytes.push(...ascii(`${line}\r\n`));
    return this;
  }

  /** SIZE w mm,h mm — label (or receipt) dimensions */
  size(widthMm: number, heightMm: number): this {
    return this.cmd(`SIZE ${fmt(widthMm)} mm,${fmt(heightMm)} mm`);
  }

  /** GAP g mm,0 mm — gap between labels; 0,0 = continuous paper */
  gap(gapMm: number, offsetMm = 0): this {
    return this.cmd(`GAP ${fmt(gapMm)} mm,${fmt(offsetMm)} mm`);
  }

  /** DIRECTION n,0 — 0/1 rotates the output by 180° */
  direction(rotate180: boolean): this {
    return this.cmd(`DIRECTION ${rotate180 ? 0 : 1},0`);
  }

  reference(xDots = 0, yDots = 0): this {
    return this.cmd(`REFERENCE ${Math.round(xDots)},${Math.round(yDots)}`);
  }

  /** SHIFT n — vertical fine-tune in dots (positive = down) */
  shift(dots: number): this {
    return this.cmd(`SHIFT ${Math.round(dots)}`);
  }

  /** DENSITY 0..15 */
  density(level: number): this {
    return this.cmd(`DENSITY ${Math.max(0, Math.min(15, Math.round(level)))}`);
  }

  /** SPEED 1..6 inch/s */
  speed(ips: number): this {
    return this.cmd(`SPEED ${Math.max(1, Math.min(6, Math.round(ips)))}`);
  }

  /** SET TEAR ON — feed the finished label to the tear bar */
  tear(on: boolean): this {
    return this.cmd(`SET TEAR ${on ? "ON" : "OFF"}`);
  }

  /** SET CUTTER OFF/1 — cut after every label (only on printers with a cutter) */
  cutter(on: boolean): this {
    return this.cmd(`SET CUTTER ${on ? "1" : "OFF"}`);
  }

  cls(): this {
    return this.cmd("CLS");
  }

  /** BITMAP x,y,widthBytes,height,0,<raw bytes> */
  bitmap(xDots: number, yDots: number, bmp: MonoBitmap, invert = false): this {
    this.bytes.push(
      ...ascii(`BITMAP ${Math.max(0, Math.round(xDots))},${Math.max(0, Math.round(yDots))},${bmp.widthBytes},${bmp.height},0,`)
    );
    // TSPL: 0 = print (black). Our bitmap uses 1 = black, so flip unless inverted.
    for (let i = 0; i < bmp.data.length; i++) {
      this.bytes.push(invert ? bmp.data[i] : ~bmp.data[i] & 0xff);
    }
    this.bytes.push(0x0d, 0x0a);
    return this;
  }

  /** PRINT sets,copies */
  print(copies = 1): this {
    return this.cmd(`PRINT 1,${Math.max(1, Math.min(9999, Math.round(copies)))}`);
  }

  /** Calibrates the gap sensor (feeds a few labels) */
  gapDetect(): this {
    return this.cmd("GAPDETECT");
  }

  /** Feeds exactly one label */
  formFeed(): this {
    return this.cmd("FORMFEED");
  }

  /** Opens the cash drawer connected to the printer's RJ11 port */
  cashDrawer(): this {
    return this.cmd("CASHDRAWER 0,25,250");
  }

  /** Appends raw bytes (e.g. an ESC/POS job) */
  raw(bytes: Uint8Array): this {
    for (let i = 0; i < bytes.length; i++) this.bytes.push(bytes[i]);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

export interface TsplJobOptions {
  widthMm: number;
  heightMm: number;
  gapMm: number;
  density: number;
  speed: number;
  rotate180: boolean;
  /** Vertical fine-tune (TSPL SHIFT). Horizontal offset is applied when rendering the canvas. */
  offsetYMm: number;
  invert: boolean;
  copies: number;
  cut?: boolean;
  cashDrawer?: boolean;
}

/** Builds a complete TSPL job that prints one bitmap `copies` times. */
export function buildTsplBitmapJob(bmp: MonoBitmap, o: TsplJobOptions): Uint8Array {
  const dotsPerMm = 8;
  const enc = new TsplEncoder()
    .size(o.widthMm, o.heightMm)
    .gap(o.gapMm, 0)
    .direction(o.rotate180)
    .reference(0, 0)
    .shift(o.offsetYMm * dotsPerMm)
    .density(o.density)
    .speed(o.speed)
    .tear(true)
    .cutter(Boolean(o.cut))
    .cls()
    .bitmap(0, 0, bmp, o.invert)
    .print(o.copies);
  if (o.cashDrawer) enc.cashDrawer();
  return enc.build();
}
