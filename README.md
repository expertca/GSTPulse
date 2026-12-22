# GSTPulse v2.0.20

Offline-first mobile GST Return, Ledger & ARN Application Tracker built with **Vanilla HTML/CSS/JS**, **Dexie.js v4**, and **Capacitor 9**.

## Build / Update Android APK

Copy `www/`, `resources/`, `scripts/`, `package.json`, `capacitor.config.json`, and `dev-proxy.js` into your project folder, then run:

```powershell
npm run sync
cd android
.\gradlew assembleDebug
```

Output APK: `android\app\build\outputs\apk\debug\GSTPulse-v2.0.20-debug.apk`

### v2.0.20 Local Build Notes
- Fixed GSTR-2B host routing (`https://gstr2b.gst.gov.in`) in `config.js` and `http.js`.
- Refined GSTR-2B workspace: single top row (`GSTR-2B` | FY | Refresh), fixed-height scrollable table, bottom `Select Multiple` / `Back`, and modal with `Select All` + per-period checkboxes.
- Unified historical `GSTR-4` (FY 2017-18 / 2018-19) under `CMP-08` and enabled `CMP-08` card for scheme-switched Regular clients using `allHistReturns`.
- Added smooth workspace enter transition (`wsEnter`) and removed `sub_pay_mod` from Challan list view.

### v2.0.21
- **CMP-08 Matrix:** Removed `G4` override for FY 2017-18/2018-19 (filed returns show `✓`), and replaced `N/A` with `REG` for Regular-scheme quarters.
- **Regular Matrix (`GSTR-1` / `GSTR-3B`):** Replaced `N/A` with `CMP` for Composition-scheme periods.
- **Matrix Toolbar:** Positioned `Refresh` on the left and `Full Refresh` on the right (`justify-content: space-between`).
- **GSTR-2B Workspace:** Switched downloads to `GSTHttp.exportFile` for Android save/share, updated rows in place on Refresh (no flash/scroll jump), and replaced `GTR2B-002` with `Not Available`.
- **GSTR-2B Select Multiple Modal:** Automatically hides `Not Available` rows, updates checkbox/count state in place, and renames buttons to `Save Selected JSON`, `Save Selected Excel`, and `Close`.

### v2.0.22
- **Version Sync Fix:** Bumped `APP_VERSION` across `package.json`, `www/js/config.js`, `www/index.html`, and `scripts/copy-vendor.js` to `2.0.22` to stop false update prompts.
- **GSTR-2B Real Excel Export:** Implemented zero-dependency SpreadsheetML `.xls` export with Summary, B2B, B2BA, CDNR, CDNRA, ISD, IMPG, and IMPGSEZ worksheets directly from GSTR-2B JSON payloads.
- **GSTR-2B Organized Folder ZIP:** Added pure-JS ZIP builder (STORE + CRC-32) bundling selected periods into `FY_<YYYY-YY>/<MMYYYY>/` folders.
- **Dedicated Save & Share:** Added separate Save and Share actions for single-period JSON/Excel and batch ZIP exports.

### v2.0.23
- **GSTR-2B Workspace Redesign:** 3-card layout (`JSON`, `Excel`, `Advanced (Soon)`), login gate when not signed in, clean state before `Refresh`, symbol-based `↑` (Share) / `↓` (Save) buttons per row, and `Multiple` enabled only when >1 available period exists.
- **Native Binary ZIP Save & Share:** Added `GSTHttp.exportBinaryFile` using Capacitor `Filesystem` + `Share` (base64) so batch ZIP Share & Save work reliably on Android WebView.
- **Mid-Quarter Scheme Switch Fix:** Evaluated `GSTR-1` / `GSTR-3B` months individually when a quarter has both `CMP-08` and Regular filings (e.g., `FY 2023-24 Q1` shows `CMP` for April instead of false Pending).
- **CMP-08 Matrix (2017-18 / 2018-19):** Treated pre-CMP-08 years cleanly so unfiled `2017-18`/`2018-19` quarters don't show false Pending dots.

### v2.0.24
- **Unified Export Path (`Download/GSTPulse/Saved/`):** Routed all saved PDF, JSON, Excel, TXT, and ZIP exports through `GSTPremiumPlugin` `MediaStore.Downloads` (`Download/GSTPulse/Saved/`). Removed `/0/Documents` usage from `http.js`. Auto-backups remain unchanged in `Download/GSTPulse/`.
- **Revocation Handling (Cancelled → Active):** Cleared stale `cancelledOn` dates across `gst-api.js`, `sync.js`, and manual profile refreshes whenever status is no longer Cancelled; guarded `engine.js` and matrices against stale `cancelledOn` values and notified on `Cancelled → Active` transitions.
- **Matrix Alignment & Full FY Range:** Added bordered `.m-cell.m-reg` chip matching `.m-cell.m-cmp`; restored Tracker / Main Matrix FY options back to `2017-18`; normalized FY labels to `YYYY-YY` (fixing `2026-2027`); kept `CMP`-only FYs visible in `GSTR-1` / `GSTR-3B`; added `CMP` & `REG` to matrix legends.
- **Mid-Quarter Scheme Switch Fix:** Evaluated `monthMap` and earlier Regular months within each quarter so unfiled post-switch months (e.g., `Jun` after a `May` switch to Regular) show Pending / `ND` instead of falsely showing `CMP`.
- **GSTR-2B Login Gate & IndexedDB Caching:** Fixed `#g2b-login-btn` to invoke `openPortalLoginSheet(tp, 'gstr2b', fy)` and return directly into GSTR-2B after login; cached fetched period payloads locally in IndexedDB for instant JSON/Excel switching and re-exports.
- **File & Action Symbols:** Added `fileJson`, `fileExcel`, `filePdf`, `share`, `arrowUp`, and `arrowDown` inline SVG icons to `GSTUI.ICONS` and applied them across GSTR-2B, return PDF pills, ledger exports, and GSTR-1/3B actions.
- **Dedicated Error Log View & Toggle Switch:** Replaced the Settings checkbox with the `.switch-track` toggle switch; captured full scrubbed stack traces, source location, view, and version (plus recursion-guarded `console.error` and render errors); added a cardless full-screen Error Log view with filter chips, Copy All, Export `.txt`, and Clear.
- **Space-Insensitive Search:** Added `GSTUI.matchesSearch` (direct, stripped-space/punctuation, and multi-token AND matching) across Tracker, Clients, and ARNs (e.g., `"ab"` matches `"cba ba"`).
- **Version Sync:** Bumped to `2.0.24` across `package.json`, `config.js`, `index.html`, `copy-vendor.js`, and `README.md`.

### v2.0.25
- **GSTR-4 Treated as Filed (FY 2017-18 & 2018-19):** Updated `CMP-08` workspace lookup, `GSTR-1`/`GSTR-3B` client matrix fallback, and Tracker evaluation to treat filed `GSTR4` / `GSTR4X` quarterly returns (by `Q1`–`Q4` or quarter-end month) as `Filed (GSTR-4)` (`✓`) instead of `N/A`. Unfiled pre-CMP-08 quarters remain `N/A`.
- **Mid-Quarter CMP / REG Switch Fix (Tracker & Main Matrix):** Fixed `evaluateTaxpayerPeriod()` in `engine.js` so quarters containing both `CMP-08` (or `GSTR-4` in `2017-18`/`2018-19`) and `GSTR-1`/`GSTR-3B` filings mark pre-switch months (e.g., April when May/June are filed as Regular) as Not Applicable (`Comp (CMP-08)`) instead of false `R1/R3B` Overdue/Pending.
- **Improved File Symbols (`JSON`, `Excel`, `PDF`):** Replaced curly-bracket and grid icons with offline folded-corner document SVG badges — blue `JSON`, emerald green `X` spreadsheet (`file-excel`), and crimson `PDF`. Scaled icon sizing cleanly for hub cards and action buttons.
- **Toast Overflow Fix:** Added `box-sizing`, `max-width`, and `overflow-wrap: anywhere` wrapping rules with a `min-width: 0` inner text span so long file paths and ZIP names wrap cleanly inside mobile viewports.
- **Version Sync:** Bumped to `2.0.25` across `package.json`, `config.js`, `index.html`, `copy-vendor.js`, and `README.md`.
