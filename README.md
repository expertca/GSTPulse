# GSTPulse v1.3.11

Offline-first mobile GST Return, Ledger & ARN Application Tracker built with **Vanilla HTML/CSS/JS**, **Dexie.js v4**, and **Capacitor 9**.

## Build / Update Android APK

Copy `www/`, `resources/`, `scripts/`, `package.json`, `capacitor.config.json`, and `dev-proxy.js` into your project folder, then run:

```powershell
npm run sync
cd android
.\gradlew assembleDebug
```

Output APK: `android\app\build\outputs\apk\debug\GSTPulse-v1.3.11-debug.apk`
