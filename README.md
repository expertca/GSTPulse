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
