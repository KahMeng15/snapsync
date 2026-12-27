# SnapSync Virtual Printer (macOS)

A CUPS-backed **virtual printer** for testing SnapSync's print feature without a
physical printer. The OS lists it as a real printer (`VirtualBooth`), SnapSync
discovers it and sends jobs to it through the normal `lp` path, and instead of
printing it saves everything you need to verify the job — including a rendered
preview of what the printed page would look like.

No app code changes are needed: this tests the real end-to-end pipeline
(printer discovery → lp invocation → CUPS filtering → print queue /
pause-resume → dashboard print controls).

## What it produces

Every job sent to `VirtualBooth` is saved in `~/VirtualPrints/`:

| File | Content |
|---|---|
| `job-<id>.pdf` | The exact filtered PDF a real printer would receive. CUPS applies your paper size, margins, and fit options when rendering this, so it shows the final laid-out page. |
| `job-<id>.png` | Rasterized preview of page 1 (via `sips`) — what the printed page would look like. |
| `job-<id>.txt` | Resolved job metadata: copies, `media=` paper size, `ColorModel` (RGB/Gray), fit-to-page, user, title, full options string. |
| `index.html` | Visual print log — newest-first gallery of previews next to their metadata. **Open this to verify jobs.** |

Note on copies: copies are a job attribute (`-n N`), like a real printer
stacking N sheets from one job, so you'll see `copies: 3` in the metadata
rather than 3 separate PDFs.

## Install

Run once (needs sudo; from this directory):

```sh
sudo ./install-mac.sh
```

This:
1. Copies `virtualbooth-backend.sh` to `/usr/libexec/cups/backend/virtualbooth`
2. Restarts the CUPS daemon so it picks up the backend
3. Creates the `VirtualBooth` printer queue

## Verify the install

```sh
lpstat -p                     # → "printer VirtualBooth is idle"
echo hi > /tmp/t.txt
lp -d VirtualBooth /tmp/t.txt
open ~/VirtualPrints/index.html
```

## Use it with SnapSync

1. Open the booth client **Settings → Printing**, enable printing.
2. The printer dropdown should now list **VirtualBooth** — select it.
3. Pick a layout preset (4x6 / 2x6 strip / A4), set copies and color mode, save.
4. Capture a session → **Print** button on the post-session screen → choose copies.
5. Open `~/VirtualPrints/index.html` and verify:
   - The preview shows the **framed** photo at the right paper size
   - `colorModel: Gray` if you selected grayscale
   - `copies` matches what you chose
6. Dashboard checks (Event Control Panel → Printing section):
   - **Print Current Session** → new job appears in the log
   - Layout preset + copies selectors → reflected in `media=` and `copies:` metadata
   - **Pause/Resume Print Queue** → job stays queued while paused, prints on resume
   - Print-status log entries show success

### Advanced printer settings (quality / borderless / driver options)

The Printing sections (client Settings and dashboard Booth Settings) expose
three layers of finer control, all verifiable with VirtualBooth:

| Setting | Where | What you'll see in the job metadata |
|---|---|---|
| **Print quality** (Driver default / Draft / Normal / High) | Both UIs | `cupsPrintQuality=3` (draft) or `cupsPrintQuality=600` (high) in the options string |
| **Borderless printing** (ON/OFF) | Both UIs | `Borderless=On` and `media=...Fullbleed` in the options string |
| **Advanced driver options** (raw `KEY=value` lines) | Both UIs | Each pair appears verbatim as `-o KEY=value` in the options string |
| **Printer driver options** (dropdowns) | Both UIs, via *Load options* | Same as above — picking a value writes it into the advanced options list |

Notes on the driver-options dropdowns:

- **Load options** reads what the printer driver actually supports (paper type,
  colour matching, resolution, etc.) — on macOS via `lpoptions -p <name> -l`,
  on Windows via `Get-PrintConfiguration`. It requires a *named* printer, not
  "System default".
- VirtualBooth reports no driver options (it has none), so with VirtualBooth
  selected you'll get an empty result — use it to verify the *mechanism* works,
  then load options against your real printer (e.g. the Canon) to see and set
  its real options.
- Choosing "Driver default" on any dropdown removes that key from the advanced
  options, so the driver's own default applies.

### Testing other paths

- **Auto-print after upload**: enable the toggle in settings, capture a session,
  job appears without pressing Print.
- **Gallery reprint**: open Gallery → a past session → *Print Photos*.
- **Wrong printer resilience**: delete/rename the printer
  (`sudo lpadmin -x VirtualBooth`) and confirm the dashboard's printer dropdown
  falls back to "OS Default Printer".

## Uninstall

```sh
sudo lpadmin -x VirtualBooth
sudo rm /usr/libexec/cups/backend/virtualbooth
sudo launchctl stop org.cups.cupsd; sudo launchctl start org.cups.cupsd
rm -rf ~/VirtualPrints   # optional: delete saved jobs
```

## Windows

CUPS doesn't exist on Windows, so this backend doesn't apply there. The Windows
print path goes through Chromium's `webContents.print` (silent), so the
equivalent test is:

1. Set **Microsoft Print to PDF** as the Windows default printer (or use it via
   "OS Default Printer" mode in SnapSync settings).
2. Print a session — a *Save Print Output As* dialog appears with the
   laid-out PDF.
3. For a named-printer test, select "Microsoft Print to PDF" by name in
   SnapSync's printer dropdown.

This verifies the print pipeline, though copies/silent behavior differ slightly
from a real printer — do one physical test run on the actual booth printer
before an event (paper size, margins, and dye-sub media quirks like 2x6 strips
can only be confirmed on real hardware).

On Windows the advanced settings map differently: borderless → zero print
margins (Chromium), quality → Chromium's draft/high setting, and raw advanced
driver options are **best-effort only** (Chromium doesn't expose arbitrary
driver options the way CUPS `-o` does). Verify driver-specific options like
paper type on the real printer.
