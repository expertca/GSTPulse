// Syncs offline vendor files, versionName/versionCode, APK archive name, icons, permissions, and GSTVaultPlugin
const fs = require('fs');
const path = require('path');

const rootDir = path.join(__dirname, '..');

// 1. Copy local dexie.min.js into www/vendor/
const dexieSrc = path.join(rootDir, 'node_modules', 'dexie', 'dist', 'dexie.min.js');
const dexieDestDir = path.join(rootDir, 'www', 'vendor');
const dexieDest = path.join(dexieDestDir, 'dexie.min.js');

if (fs.existsSync(dexieSrc)) {
  fs.mkdirSync(dexieDestDir, { recursive: true });
  fs.copyFileSync(dexieSrc, dexieDest);
  console.log('[sync-meta] Copied dexie.min.js -> www/vendor/dexie.min.js');
} else {
  console.warn('[sync-meta] dexie.min.js not found in node_modules (run npm install first).');
}

// 1b. Copy local pdfmake.min.js & vfs_fonts.js into www/vendor/ for offline V2 PDFs
for (const pmFile of ['pdfmake.min.js', 'vfs_fonts.js']) {
  const pmSrc = path.join(rootDir, 'node_modules', 'pdfmake', 'build', pmFile);
  if (fs.existsSync(pmSrc)) {
    fs.mkdirSync(dexieDestDir, { recursive: true });
    fs.copyFileSync(pmSrc, path.join(dexieDestDir, pmFile));
    console.log(`[sync-meta] Copied ${pmFile} -> www/vendor/${pmFile}`);
  }
}

// 2. Sync versionName, versionCode & output APK filename (GSTPulse-v<version>-debug.apk) into android/app/build.gradle
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const versionName = String(pkg.version || '2.0.14').trim();
const parts = versionName.split('.').map((n) => parseInt(n, 10) || 0);
const versionCode = (parts[0] || 1) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
const archiveBase = `GSTPulse-v${versionName}`;

const buildGradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
    .replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);

  // Gradle 9+ compatible APK/AAB output naming (outputs GSTPulse-v1.3.3-debug.apk)
  const baseBlock = `base {\n    archivesName = "${archiveBase}"\n}`;
  if (/base\s*\{\s*archivesName\s*=\s*"[^"]*"\s*\}/.test(gradle)) {
    gradle = gradle.replace(/base\s*\{\s*archivesName\s*=\s*"[^"]*"\s*\}/, baseBlock);
  } else {
    gradle = gradle.trimEnd() + `\n\n${baseBlock}\n`;
  }

  // Enable R8 code & resource shrinking on debug + release builds for smaller APK & faster startup
  const buildTypesBlock = `buildTypes {
        debug {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
        release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }`;

  const btMatch = gradle.match(/buildTypes\s*\{/);
  if (btMatch && typeof btMatch.index === 'number') {
    const startIdx = btMatch.index;
    const openBraceIdx = gradle.indexOf('{', startIdx);
    let depth = 0;
    let endIdx = -1;
    for (let i = openBraceIdx; i < gradle.length; i++) {
      if (gradle[i] === '{') depth++;
      else if (gradle[i] === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx > openBraceIdx) {
      gradle = gradle.slice(0, startIdx) + buildTypesBlock + gradle.slice(endIdx + 1);
    }
  }

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log(`[sync-meta] Updated Android versionName="${versionName}", versionCode=${versionCode}, archivesName="${archiveBase}" (R8 enabled)`);
}

// 2a. Write Capacitor + GSTVaultPlugin + GSTPremiumPlugin ProGuard keep rules
const proguardPath = path.join(rootDir, 'android', 'app', 'proguard-rules.pro');
if (fs.existsSync(path.dirname(proguardPath))) {
  const proguardRules = `# GSTPulse R8 / ProGuard Keep Rules
-keep class com.gstpulse.tracker.** { *; }
-keepclassmembers class com.gstpulse.tracker.** { *; }

-keep @com.getcapacitor.annotation.CapacitorPlugin public class * extends com.getcapacitor.Plugin {
    <methods>;
}
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.annotation.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

-dontwarn org.apache.cordova.**
-dontwarn com.getcapacitor.**
`;
  fs.writeFileSync(proguardPath, proguardRules, 'utf8');
  console.log('[sync-meta] Wrote R8 keep rules -> android/app/proguard-rules.pro');
}

// 2b. Prepend Google's Maven Central GCS mirror ahead of mavenCentral() in android/build.gradle & settings.gradle
const gcsMirrorLine = '        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }';
for (const relGradle of ['build.gradle', 'settings.gradle']) {
  const gPath = path.join(rootDir, 'android', relGradle);
  if (fs.existsSync(gPath)) {
    let content = fs.readFileSync(gPath, 'utf8');
    if (!content.includes('maven-central.storage-download.googleapis.com') && content.includes('mavenCentral()')) {
      content = content.replace(/^[ \t]*mavenCentral\(\)/gm, `${gcsMirrorLine}
        mavenCentral()`);
      fs.writeFileSync(gPath, content, 'utf8');
      console.log(`[sync-meta] Added Maven Central GCS mirror to android/${relGradle}`);
    }
  }
}

// 3. Copy custom GSTPulse launcher & adaptive icons into android/app/src/main/res/
const resSrc = path.join(rootDir, 'resources', 'android-res');
const resDest = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');

if (fs.existsSync(resSrc) && fs.existsSync(resDest)) {
  for (const folder of fs.readdirSync(resSrc)) {
    const srcSub = path.join(resSrc, folder);
    if (!fs.statSync(srcSub).isDirectory()) continue;
    const destSub = path.join(resDest, folder);
    fs.mkdirSync(destSub, { recursive: true });
    for (const file of fs.readdirSync(srcSub)) {
      fs.copyFileSync(path.join(srcSub, file), path.join(destSub, file));
    }
  }
  const oldBgXml = path.join(resDest, 'drawable', 'ic_launcher_background.xml');
  if (fs.existsSync(oldBgXml)) {
    fs.unlinkSync(oldBgXml);
  }
  console.log('[sync-meta] Installed custom GSTPulse launcher & adaptive icons into Android res/');
}

// 4. Ensure USE_BIOMETRIC & USE_FINGERPRINT permissions exist in AndroidManifest.xml
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  let changed = false;
  const perms = [
    'android.permission.USE_BIOMETRIC',
    'android.permission.USE_FINGERPRINT',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.POST_NOTIFICATIONS',
  ];
  for (const p of perms) {
    if (!manifest.includes(p)) {
      manifest = manifest.replace(
        '<application',
        `    <uses-permission android:name="${p}" />\n\n    <application`
      );
      changed = true;
    }
  }
  if (!manifest.includes('GSTVaultPlugin$DueReminderReceiver')) {
    manifest = manifest.replace(
      '</application>',
      '        <receiver android:name="com.gstpulse.tracker.GSTVaultPlugin$DueReminderReceiver" android:exported="false" />\n    </application>'
    );
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('[sync-meta] Updated Android permissions & DueReminderReceiver in AndroidManifest.xml');
  }
}

// 5. Copy native GSTVaultPlugin.java & GSTPremiumPlugin.java and register in MainActivity.java
const javaPkgDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'java', 'com', 'gstpulse', 'tracker');
const vaultPluginSrc = path.join(rootDir, 'resources', 'android-native', 'GSTVaultPlugin.java');
const premiumPluginSrc = path.join(rootDir, 'resources', 'android-native', 'GSTPremiumPlugin.java');
if (fs.existsSync(javaPkgDir) && fs.existsSync(vaultPluginSrc)) {
  fs.copyFileSync(vaultPluginSrc, path.join(javaPkgDir, 'GSTVaultPlugin.java'));
  if (fs.existsSync(premiumPluginSrc)) {
    fs.copyFileSync(premiumPluginSrc, path.join(javaPkgDir, 'GSTPremiumPlugin.java'));
  }
  const mainActPath = path.join(javaPkgDir, 'MainActivity.java');
  if (fs.existsSync(mainActPath)) {
    const mainActContent = `package com.gstpulse.tracker;

import android.os.Bundle;
import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GSTVaultPlugin.class);
        registerPlugin(GSTPremiumPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onPause() {
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}
        super.onPause();
    }
}
`;
    fs.writeFileSync(mainActPath, mainActContent, 'utf8');
    console.log('[sync-meta] Installed & registered GSTVaultPlugin + GSTPremiumPlugin in MainActivity.java');
  }
}
