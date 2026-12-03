# Direct USB Thermal Printing (WebUSB ESC/POS)

Rizq POS prints receipts and product barcode labels directly from **Chrome / Edge** to USB ESC/POS thermal printers (such as **Model 587CII** / *Artery CMD:ESCPO USB Printer*, 58mm, ~203 dpi / 384 dots) using **WebUSB**, bypassing macOS CUPS and avoiding paused/infinite print jobs.

---

## 1. Requirements
- **Browser**: Google Chrome or Microsoft Edge (desktop or Android). Safari and Firefox do not support WebUSB.
- **Origin**: Must be served over `https://` (Vercel) or `http://localhost`.

---

## 2. macOS Setup (Important!)
On macOS, if the printer is added to **System Settings > Printers & Scanners**, CUPS claims the USB interface in the background and Chrome will fail with *"প্রিন্টার ইন্টারফেস দখল করা যায়নি" (Unable to claim interface)*.

1. Open **System Settings > Printers & Scanners**.
2. Select your 58mm thermal printer (e.g., *Generic* / *587CII* / *Artery*) and click **Remove Printer**.
3. Unplug the USB cable from your Mac and plug it back in.
4. Close any other apps or browser tabs that might be holding the printer.

---

## 3. Connecting & Testing
1. Go to **Dashboard → Settings → USB থার্মাল প্রিন্টার (ESC/POS)**.
2. Click **প্রিন্টার সংযোগ করুন** (*Connect Printer*).
3. Select your printer (e.g., *Artery CMD:ESCPO USB Printer*) in Chrome's USB picker and click **Connect**.
   - Once permitted, the app auto-reconnects on future visits without prompting.
4. Click **টেস্ট প্রিন্ট** (*Test Print*) to verify Bangla + English raster printing.

---

## 4. Calibrating Label Size & Feed (No Gap Sensor)
Because Model 587CII is a receipt printer without a label gap sensor or auto-cutter:
1. In **Settings → USB থার্মাল প্রিন্টার (ESC/POS)**, set:
   - **Paper Width**: `58mm` (`384` dots) or `80mm` (`576` dots)
   - **Label Width (mm)** & **Label Height (mm)** (e.g. `48` × `25`)
   - **Feed After Each Label (mm)** (e.g. `4` mm)
2. Click **ক্যালিব্রেশন বক্স** (*Calibration Box*). It prints a border box with `5mm` ruler ticks.
3. Measure where the next label starts and adjust **Feed After Each Label (mm)** up or down by `0.5–1mm` until multi-copy labels align cleanly.

---

## Xprinter XP-365B (labels 30 × 40 mm + receipts)

The XP-365B is a 203 DPI label printer with a gap sensor. RIZQ talks to it in
**TSPL** (its native label language), so every label stops exactly on the
next label — no manual feed tuning. Everything (Bangla text, barcode, price)
is sent as a 1-bit image, so no printer fonts or drivers are needed.

### One-time setup
1. **Dashboard → Settings → printer card → Printer model: _Xprinter XP-365B_.**
   This applies the preset: 30 mm wide × 40 mm tall labels, 2 mm gap, density 8, speed 4.
   (If your rolls are 40 mm wide × 30 mm tall, just swap the two numbers — the layout adapts.)
2. Load the 30 × 40 mm label roll, close the lid, press **FEED** once: it should stop at the next label.
3. Choose **Connection: USB cable** (recommended) or **Bluetooth**, press **Connect Printer** and pick the XP-365B.
4. Press **Gap Calibration** once (the printer feeds 1–3 labels to measure them).
5. Press **Test Print**. If the label is upside down, tick **Rotate 180°**. If it is off-centre,
   use **Move Left/Right** / **Move Up/Down** (0.5 mm steps). Only if a label prints as a solid black
   block, tick **Invert colors**.

After that, every **Print label** button (Products, Quick Add) and the **Print** button on the
sale receipt go straight to the XP-365B.

### USB notes per computer
- **Windows**: Chrome can't open a USB printer that is owned by the Windows printer driver.
  Either install the driver and use the label dialog's *System Print* fallback (it prints the same
  design at the configured size), or — for one-click direct printing — use **Zadig**
  (zadig.akeo.ie) once: *Options → List All Devices → XP-365B (Interface 0) → WinUSB → Replace Driver*.
- **macOS**: remove the printer from *System Settings → Printers & Scanners*, unplug/replug.
- **Android**: Chrome + USB-OTG cable works directly.

### Bluetooth notes
- Browsers can only use **Bluetooth Low Energy**. Chrome/Edge on Android, Windows, macOS and ChromeOS work;
  iPhone/iPad do not (no Web Bluetooth). If the picker shows two names for the printer, choose the BLE one.
- Bluetooth is slower than USB (a receipt takes a few seconds). Labels are small and print quickly.

### Receipts on the XP-365B
The XP-365B prints whatever roll is loaded. For receipts, load a continuous 58/80 mm thermal roll and
set **Paper Width**. The default *Label mode (TSPL)* prints each receipt as one continuous page that
stops at the tear bar — no mode switching needed. Choose *Receipt mode (ESC/POS)* only if you have
switched the printer itself into receipt mode. **Run Gap Calibration after switching between a label
roll and a receipt roll.** The cash-drawer port (24 V) is supported via *Open cash drawer after each receipt*.

---

## 5. Troubleshooting
- **"Unable to claim interface" / "প্রিন্টার ইন্টারফেস দখল করা যায়নি"**:
  - Remove the printer from macOS **System Settings > Printers & Scanners**, unplug & replug USB, and close other tabs/apps.
- **Browser does not support WebUSB**:
  - Switch to Chrome or Edge, or use the **সিস্টেম প্রিন্ট ব্যবহার করুন (ফলব্যাক)** (`window.print()`) button shown in the print dialog.
- **Print looks too light or too dark**:
  - Adjust **প্রিন্ট ঘনত্ব** (*Print Density*, `0–15`) in Settings.
- **Bangla text looks missing or broken**:
  - Ensure the page has finished loading fonts (`Noto Sans Bengali`); the rasterizer automatically waits for `document.fonts.ready` before drawing to canvas.

