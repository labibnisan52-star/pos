"use client";

/**
 * Web Bluetooth (BLE GATT) transport for thermal printers.
 *
 * Xprinter and most Chinese thermal printers expose a "serial over BLE"
 * service with a writable characteristic. The UUID differs between chips, so
 * we request access to all common ones and pick the first characteristic that
 * accepts writes. Works in Chrome/Edge on Android, Windows, macOS, ChromeOS.
 * (Classic Bluetooth SPP is not available to browsers; iOS has no Web Bluetooth.)
 */

import { translate } from "@/lib/i18n";
import type { PrinterStatus } from "./webusb";

const PRINTER_SERVICES: BluetoothServiceUUID[] = [
  "000018f0-0000-1000-8000-00805f9b34fb", // common Xprinter / Gprinter
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "0000fee7-0000-1000-8000-00805f9b34fb",
  "0000ae30-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Microchip/ISSC transparent UART
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // generic "printer" service
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e", // Nordic UART
];

/** Bytes per BLE write. 100 fits the MTU most printers negotiate. */
const CHUNK_SIZE = 100;
/** Pause between unacknowledged writes so the printer buffer never overflows */
const CHUNK_DELAY_MS = 12;
const SAVED_ID_KEY = "rizq_ble_printer_id";

let device: BluetoothDevice | null = null;
let characteristic: BluetoothRemoteGATTCharacteristic | null = null;
let busy = false;
let lastError: string | null = null;
let queue: Promise<void> = Promise.resolve();
const listeners = new Set<(s: PrinterStatus) => void>();

export function isSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "bluetooth" in navigator &&
    Boolean(navigator.bluetooth) &&
    typeof window !== "undefined" &&
    window.isSecureContext
  );
}

export function getPrinterStatus(): PrinterStatus {
  return {
    supported: isSupported(),
    connected: Boolean(device?.gatt?.connected && characteristic),
    deviceName: device ? device.name || "Bluetooth Printer" : null,
    busy,
    lastError,
  };
}

function notify() {
  const s = getPrinterStatus();
  listeners.forEach((fn) => fn(s));
}

export function subscribePrinterStatus(fn: (s: PrinterStatus) => void): () => void {
  listeners.add(fn);
  fn(getPrinterStatus());
  return () => {
    listeners.delete(fn);
  };
}

export function toFriendlyBleError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (!isSupported()) return translate("usbPrinter.bleUnsupported");
  if (name === "NotFoundError" || name === "NotAllowedError" || /cancel/i.test(msg)) {
    return translate("usbPrinter.permissionDenied");
  }
  if (/no writable|unsupported service|no services/i.test(msg)) {
    return translate("usbPrinter.bleNoService");
  }
  return translate("usbPrinter.bleDisconnected");
}

async function findWritableCharacteristic(server: BluetoothRemoteGATTServer) {
  const services = await server.getPrimaryServices().catch(() => [] as BluetoothRemoteGATTService[]);
  if (services.length === 0) throw new Error("No services");
  let fallback: BluetoothRemoteGATTCharacteristic | null = null;
  for (const service of services) {
    const chars = await service.getCharacteristics().catch(() => [] as BluetoothRemoteGATTCharacteristic[]);
    for (const c of chars) {
      if (c.properties.writeWithoutResponse) return c;
      if (c.properties.write && !fallback) fallback = c;
    }
  }
  if (fallback) return fallback;
  throw new Error("No writable characteristic");
}

async function attach(dev: BluetoothDevice): Promise<void> {
  if (!dev.gatt) throw new Error("No GATT server");
  const server = dev.gatt.connected ? dev.gatt : await dev.gatt.connect();
  characteristic = await findWritableCharacteristic(server);
  if (device !== dev) {
    dev.addEventListener("gattserverdisconnected", () => {
      characteristic = null;
      notify();
    });
  }
  device = dev;
  lastError = null;
  try {
    localStorage.setItem(SAVED_ID_KEY, dev.id);
  } catch {
    // ignore
  }
  notify();
}

/** Shows Chrome's Bluetooth picker (must run from a user click). */
export async function connect(): Promise<PrinterStatus> {
  if (!isSupported()) throw new Error(translate("usbPrinter.bleUnsupported"));
  try {
    const dev = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICES,
    });
    await attach(dev);
    return getPrinterStatus();
  } catch (err) {
    characteristic = null;
    lastError = toFriendlyBleError(err);
    notify();
    throw new Error(lastError);
  }
}

/** Reconnects to the last printer without a picker when the browser allows it. */
export async function autoReconnect(): Promise<boolean> {
  if (!isSupported()) return false;
  if (device?.gatt?.connected && characteristic) return true;
  try {
    if (device) {
      await attach(device);
      return true;
    }
    const savedId = localStorage.getItem(SAVED_ID_KEY);
    const bt = navigator.bluetooth as Bluetooth & { getDevices?: () => Promise<BluetoothDevice[]> };
    if (!savedId || typeof bt.getDevices !== "function") return false;
    const known = (await bt.getDevices()).find((d) => d.id === savedId);
    if (!known) return false;
    await attach(known);
    return true;
  } catch {
    return false;
  }
}

export async function disconnect(): Promise<void> {
  try {
    device?.gatt?.disconnect();
  } catch {
    // ignore
  }
  device = null;
  characteristic = null;
  notify();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends raw printer bytes in small paced chunks; jobs never overlap. */
export function write(bytes: Uint8Array): Promise<void> {
  const run = async () => {
    if (!characteristic || !device?.gatt?.connected) {
      const ok = await autoReconnect();
      if (!ok || !characteristic) throw new Error(translate("usbPrinter.bleDisconnected"));
    }
    busy = true;
    lastError = null;
    notify();
    try {
      const c = characteristic!;
      const noResponse = c.properties.writeWithoutResponse;
      for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
        const chunk = bytes.slice(offset, offset + CHUNK_SIZE);
        if (noResponse) {
          await c.writeValueWithoutResponse(chunk);
          await sleep(CHUNK_DELAY_MS);
        } else {
          await c.writeValueWithResponse(chunk);
        }
      }
    } catch (err) {
      lastError = toFriendlyBleError(err);
      characteristic = null;
      throw new Error(lastError);
    } finally {
      busy = false;
      notify();
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}
