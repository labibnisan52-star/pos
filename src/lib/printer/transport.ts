"use client";

/**
 * Routes printer bytes over the connection chosen in Settings (USB or
 * Bluetooth), so label/receipt renderers never care how the printer is attached.
 */

import { loadUsbPrinterSettings } from "./settings";
import * as ble from "./webbluetooth";
import * as usb from "./webusb";
import type { PrinterStatus } from "./webusb";

function active() {
  return loadUsbPrinterSettings().connection === "bluetooth" ? ble : usb;
}

export const isSupported = (): boolean => active().isSupported();
export const getPrinterStatus = (): PrinterStatus => active().getPrinterStatus();
export const connect = (): Promise<PrinterStatus> => active().connect();
export const autoReconnect = (): Promise<boolean> => active().autoReconnect();
export const write = (bytes: Uint8Array): Promise<void> => active().write(bytes);

/** Disconnects both transports (switching connection type leaves nothing open). */
export async function disconnect(): Promise<void> {
  await Promise.all([usb.disconnect(), ble.disconnect()]);
}

/** Listens to both transports and reports the one currently selected. */
export function subscribePrinterStatus(listener: (s: PrinterStatus) => void): () => void {
  const forward = () => listener(getPrinterStatus());
  const a = usb.subscribePrinterStatus(forward);
  const b = ble.subscribePrinterStatus(forward);
  return () => {
    a();
    b();
  };
}
