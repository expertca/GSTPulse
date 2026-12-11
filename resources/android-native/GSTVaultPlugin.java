package com.gstpulse.tracker;

import android.app.Activity;
import android.app.Dialog;
import android.app.KeyguardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

import java.security.SecureRandom;
import java.security.spec.KeySpec;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

@CapacitorPlugin(name = "GSTVault")
public class GSTVaultPlugin extends Plugin {

    private static final String KEYSTORE_ALIAS = "GSTPulseVaultMasterKey_v1";
    private static final String PREFS_NAME = "gstpulse_secure_vault";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final String PREF_BACKUP_TREE_URI = "saf_backup_tree_uri";
    private static final String DEFAULT_BACKUP_FILENAME = "gstpulse-auto-backup.json";

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(KEYSTORE_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGenerator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    @PluginMethod
    public void saveSecret(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Missing key or value");
            return;
        }
        try {
            SecretKey secretKey = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));

            String payload = Base64.encodeToString(iv, Base64.NO_WRAP)
                + ":"
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);

            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(key, payload).apply();

            JSObject ret = new JSObject();
            ret.put("saved", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Keystore encrypt failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Missing key");
            return;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String payload = prefs.getString(key, null);
            JSObject ret = new JSObject();
            if (payload == null || !payload.contains(":")) {
                ret.put("value", JSObject.NULL);
                call.resolve(ret);
                return;
            }
            String[] parts = payload.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(parts[1], Base64.NO_WRAP);

            SecretKey secretKey = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, iv));
            byte[] decrypted = cipher.doFinal(encrypted);

            ret.put("value", new String(decrypted, StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Keystore decrypt failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void removeSecret(PluginCall call) {
        String key = call.getString("key");
        if (key != null && !key.isEmpty()) {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(key).apply();
        }
        JSObject ret = new JSObject();
        ret.put("removed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title", "Unlock GST Credentials");
        String subtitle = call.getString("subtitle", "Verify fingerprint, face, or device PIN");

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        KeyguardManager km = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null || !km.isDeviceSecure()) {
            JSObject ret = new JSObject();
            ret.put("verified", true);
            ret.put("unsecuredDevice", true);
            call.resolve(ret);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            activity.runOnUiThread(() -> {
                try {
                    Executor executor = activity.getMainExecutor();
                    BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                        .setTitle(title)
                        .setSubtitle(subtitle);

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        builder.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK
                            | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        );
                    } else {
                        builder.setDeviceCredentialAllowed(true);
                    }

                    BiometricPrompt prompt = builder.build();
                    CancellationSignal cancelSignal = new CancellationSignal();

                    prompt.authenticate(cancelSignal, executor, new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            JSObject ret = new JSObject();
                            ret.put("verified", true);
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                                || errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                                || errorCode == 13) {
                                call.reject(errString != null ? errString.toString() : "Authentication cancelled");
                                return;
                            }
                            launchConfirmDeviceCredential(call, km, title, subtitle);
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            // System prompt handles retry feedback
                        }
                    });
                } catch (Exception e) {
                    launchConfirmDeviceCredential(call, km, title, subtitle);
                }
            });
        } else {
            launchConfirmDeviceCredential(call, km, title, subtitle);
        }
    }

    @SuppressWarnings("deprecation")
    private void launchConfirmDeviceCredential(PluginCall call, KeyguardManager km, String title, String subtitle) {
        try {
            Intent intent = km.createConfirmDeviceCredentialIntent(title, subtitle);
            if (intent != null) {
                startActivityForResult(call, intent, "handleDeviceCredentialResult");
            } else {
                call.reject("Device lock screen prompt unavailable.");
            }
        } catch (Exception e) {
            call.reject("Device unlock failed: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handleDeviceCredentialResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) {
            JSObject ret = new JSObject();
            ret.put("verified", true);
            call.resolve(ret);
        } else {
            call.reject("Authentication cancelled");
        }
    }


    @PluginMethod
    public void getAuthTokenCookie(PluginCall call) {
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.flush();
            String cookieHeader = cm.getCookie("https://services.gst.gov.in");
            String token = null;
            if (cookieHeader != null) {
                for (String part : cookieHeader.split(";")) {
                    String trimmed = part.trim();
                    if (trimmed.startsWith("AuthToken=")) {
                        String val = trimmed.substring("AuthToken=".length()).trim();
                        if (!val.isEmpty() && !"deleted".equalsIgnoreCase(val)) {
                            token = val;
                        }
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("token", token != null ? token : JSObject.NULL);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("token", JSObject.NULL);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setAuthTokenCookie(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.reject("Missing token");
            return;
        }
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            String cookieVal = "AuthToken=" + token + "; Path=/; Domain=.gst.gov.in; Secure";
            cm.setCookie("https://services.gst.gov.in", cookieVal);
            cm.setCookie("https://return.gst.gov.in", cookieVal);
            cm.setCookie("https://www.gst.gov.in", cookieVal);
            cm.flush();
            JSObject ret = new JSObject();
            ret.put("restored", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to restore cookie: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openPortalWebView(PluginCall call) {
        String url = call.getString("url", "https://www.gst.gov.in/");
        String titleText = call.getString("title", "GST Portal");

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                Dialog dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
                dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

                Window dlgWindow = dialog.getWindow();
                if (dlgWindow != null) {
                    dlgWindow.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
                    dlgWindow.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    dlgWindow.setStatusBarColor(Color.parseColor("#0F172A"));
                    dlgWindow.setNavigationBarColor(Color.WHITE);
                    WindowCompat.setDecorFitsSystemWindows(dlgWindow, false);
                    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(dlgWindow, dlgWindow.getDecorView());
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(false);
                        controller.setAppearanceLightNavigationBars(true);
                    }
                }

                // Outer frame colored #0F172A so the status bar area blends cleanly into the toolbar
                LinearLayout outerFrame = new LinearLayout(activity);
                outerFrame.setOrientation(LinearLayout.VERTICAL);
                outerFrame.setLayoutParams(new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));
                outerFrame.setBackgroundColor(Color.parseColor("#0F172A"));

                LinearLayout root = new LinearLayout(activity);
                root.setOrientation(LinearLayout.VERTICAL);
                root.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));
                root.setBackgroundColor(Color.WHITE);

                // Apply Android 15+ WindowInsets so status bar & gesture nav bar never overlap content
                ViewCompat.setOnApplyWindowInsetsListener(outerFrame, (v, windowInsets) -> {
                    int types = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
                    Insets insets = windowInsets.getInsets(types);
                    v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                    return new WindowInsetsCompat.Builder(windowInsets)
                        .setInsets(types, Insets.NONE)
                        .build();
                });

                LinearLayout toolbar = new LinearLayout(activity);
                toolbar.setOrientation(LinearLayout.HORIZONTAL);
                toolbar.setGravity(Gravity.CENTER_VERTICAL);
                toolbar.setBackgroundColor(Color.parseColor("#0F172A"));
                int padH = dp(activity, 12);
                int padV = dp(activity, 9);
                toolbar.setPadding(padH, padV, padH, padV);

                TextView titleView = new TextView(activity);
                titleView.setText(titleText);
                titleView.setTextColor(Color.WHITE);
                titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
                titleView.setSingleLine(true);
                LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f
                );
                titleView.setLayoutParams(titleParams);

                Button reloadBtn = new Button(activity);
                reloadBtn.setText("Reload");
                reloadBtn.setTextColor(Color.WHITE);
                reloadBtn.setBackgroundColor(Color.parseColor("#1E293B"));
                reloadBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 34)
                );
                btnParams.setMargins(0, 0, dp(activity, 8), 0);
                reloadBtn.setLayoutParams(btnParams);

                Button closeBtn = new Button(activity);
                closeBtn.setText("Close");
                closeBtn.setTextColor(Color.WHITE);
                closeBtn.setBackgroundColor(Color.parseColor("#2563EB"));
                closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
                closeBtn.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 34)
                ));

                toolbar.addView(titleView);
                toolbar.addView(reloadBtn);
                toolbar.addView(closeBtn);

                ProgressBar progressBar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
                progressBar.setMax(100);
                progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 3)
                ));

                WebView webView = new WebView(activity);
                webView.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.0f
                ));

                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                cookieManager.setAcceptThirdPartyCookies(webView, true);
                cookieManager.flush();

                WebSettings ws = webView.getSettings();
                ws.setJavaScriptEnabled(true);
                ws.setDomStorageEnabled(true);
                ws.setSupportZoom(true);
                ws.setBuiltInZoomControls(true);
                ws.setDisplayZoomControls(false);
                ws.setUseWideViewPort(true);
                ws.setLoadWithOverviewMode(true);
                // Match standard mobile Chrome UA (strip '; wv' WebView flag)
                String defaultUa = ws.getUserAgentString();
                if (defaultUa != null && defaultUa.contains("; wv")) {
                    ws.setUserAgentString(defaultUa.replace("; wv", ""));
                }

                webView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onProgressChanged(WebView view, int newProgress) {
                        progressBar.setProgress(newProgress);
                        progressBar.setVisibility(newProgress >= 100 ? ProgressBar.GONE : ProgressBar.VISIBLE);
                    }
                });

                webView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        return false;
                    }

                    @Override
                    public void onPageFinished(WebView view, String loadedUrl) {
                        CookieManager.getInstance().flush();
                    }
                });

                reloadBtn.setOnClickListener(v -> webView.reload());
                closeBtn.setOnClickListener(v -> {
                    CookieManager.getInstance().flush();
                    dialog.dismiss();
                });

                dialog.setOnKeyListener((d, keyCode, event) -> {
                    if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                        if (webView.canGoBack()) {
                            webView.goBack();
                            return true;
                        }
                    }
                    return false;
                });

                dialog.setOnDismissListener(d -> {
                    CookieManager.getInstance().flush();
                    webView.destroy();
                    JSObject ret = new JSObject();
                    ret.put("closed", true);
                    call.resolve(ret);
                });

                root.addView(toolbar);
                root.addView(progressBar);
                root.addView(webView);
                outerFrame.addView(root);

                dialog.setContentView(outerFrame);
                dialog.show();
                webView.loadUrl(url);
            } catch (Exception e) {
                call.reject("WebView launch failed: " + e.getMessage());
            }
        });
    }


    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String downloadUrl = call.getString("url");
        String rawName = call.getString("fileName", "GSTPulse-update.apk");
        if (downloadUrl == null || downloadUrl.isEmpty()) {
            call.reject("Missing APK download URL");
            return;
        }

        Context context = getContext();
        Activity activity = getActivity();
        if (context == null || activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!context.getPackageManager().canRequestPackageInstalls()) {
                try {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + context.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(permIntent);
                    JSObject ret = new JSObject();
                    ret.put("needsPermission", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("Cannot open install permission settings: " + e.getMessage());
                }
                return;
            }
        }

        String safeName = rawName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safeName.endsWith(".apk")) {
            safeName = safeName + ".apk";
        }
        final String finalFileName = safeName;

        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection conn = null;
            try {
                File updatesDir = new File(context.getCacheDir(), "updates");
                if (!updatesDir.exists()) {
                    updatesDir.mkdirs();
                }
                File apkFile = new File(updatesDir, finalFileName);
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                URL url = new URL(downloadUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setRequestProperty("User-Agent", "GSTPulse-Updater");
                conn.connect();

                int code = conn.getResponseCode();
                if (code >= 300 && code < 400) {
                    String redirect = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (redirect != null && !redirect.isEmpty()) {
                        conn = (HttpURLConnection) new URL(redirect).openConnection();
                        conn.setConnectTimeout(20000);
                        conn.setReadTimeout(60000);
                        conn.setRequestProperty("User-Agent", "GSTPulse-Updater");
                        conn.connect();
                        code = conn.getResponseCode();
                    }
                }

                if (code < 200 || code >= 300) {
                    call.reject("Download failed (HTTP " + code + ")");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                long downloadedBytes = 0;
                int lastPct = -1;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        out.write(buf, 0, len);
                        downloadedBytes += len;
                        if (totalBytes > 0) {
                            int pct = (int) ((downloadedBytes * 100L) / totalBytes);
                            if (pct != lastPct && (pct % 5 == 0 || pct == 100)) {
                                lastPct = pct;
                                JSObject prog = new JSObject();
                                prog.put("progress", pct);
                                prog.put("downloadedBytes", downloadedBytes);
                                prog.put("totalBytes", totalBytes);
                                notifyListeners("apkDownloadProgress", prog);
                            }
                        }
                    }
                    out.flush();
                }

                Uri apkUri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("APK update failed: " + e.getMessage());
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }


    private Uri getPersistedBackupTreeUri(Context context) {
        if (context == null) return null;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_BACKUP_TREE_URI, null);
        if (raw == null || raw.isEmpty()) return null;
        Uri treeUri = Uri.parse(raw);
        for (UriPermission perm : context.getContentResolver().getPersistedUriPermissions()) {
            if (perm.getUri().equals(treeUri) && perm.isReadPermission() && perm.isWritePermission()) {
                return treeUri;
            }
        }
        return null;
    }

    private String queryDocumentDisplayName(ContentResolver resolver, Uri docUri) {
        try (Cursor c = resolver.query(
            docUri,
            new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME},
            null, null, null
        )) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception ignored) {}
        return "Selected Folder";
    }

    private static class ChildDocInfo {
        Uri uri;
        long lastModified;
        long size;
    }

    private ChildDocInfo findChildDocument(ContentResolver resolver, Uri treeUri, String targetName) {
        String parentDocId = DocumentsContract.getTreeDocumentId(treeUri);
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] proj = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            DocumentsContract.Document.COLUMN_SIZE
        };
        try (Cursor c = resolver.query(childrenUri, proj, null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    String docId = c.getString(0);
                    String name = c.getString(1);
                    if (targetName.equals(name) && docId != null) {
                        ChildDocInfo info = new ChildDocInfo();
                        info.uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                        info.lastModified = c.isNull(2) ? 0L : c.getLong(2);
                        info.size = c.isNull(3) ? 0L : c.getLong(3);
                        return info;
                    }
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    @PluginMethod
    public void pickBackupFolder(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
            );
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Uri initialDocs = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADocuments");
                intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, initialDocs);
            }
            startActivityForResult(call, intent, "handlePickBackupFolderResult");
        } catch (Exception e) {
            call.reject("Cannot open folder picker: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handlePickBackupFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri treeUri = result.getData().getData();
        Context context = getContext();
        if (treeUri == null || context == null) {
            call.reject("No folder selected");
            return;
        }
        try {
            ContentResolver resolver = context.getContentResolver();
            int takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            resolver.takePersistableUriPermission(treeUri, takeFlags);

            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(PREF_BACKUP_TREE_URI, treeUri.toString()).apply();

            Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );
            String folderName = queryDocumentDisplayName(resolver, rootDocUri);
            ChildDocInfo existing = findChildDocument(resolver, treeUri, DEFAULT_BACKUP_FILENAME);

            JSObject ret = new JSObject();
            ret.put("selected", true);
            ret.put("folderName", folderName);
            ret.put("hasExistingBackup", existing != null);
            ret.put("lastModified", existing != null ? existing.lastModified : 0L);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to access selected folder: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPhoneBackupStatus(PluginCall call) {
        Context context = getContext();
        Uri treeUri = getPersistedBackupTreeUri(context);
        JSObject ret = new JSObject();
        if (treeUri == null) {
            ret.put("hasFolder", false);
            ret.put("hasBackup", false);
            call.resolve(ret);
            return;
        }
        try {
            ContentResolver resolver = context.getContentResolver();
            Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );
            String folderName = queryDocumentDisplayName(resolver, rootDocUri);
            ChildDocInfo existing = findChildDocument(resolver, treeUri, DEFAULT_BACKUP_FILENAME);

            ret.put("hasFolder", true);
            ret.put("folderName", folderName);
            ret.put("hasBackup", existing != null);
            ret.put("lastModified", existing != null ? existing.lastModified : 0L);
            ret.put("sizeBytes", existing != null ? existing.size : 0L);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("hasFolder", false);
            ret.put("hasBackup", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void writePhoneBackup(PluginCall call) {
        String jsonStr = call.getString("json");
        String fileName = call.getString("fileName", DEFAULT_BACKUP_FILENAME);
        if (jsonStr == null || jsonStr.isEmpty()) {
            call.reject("Missing backup JSON payload");
            return;
        }
        Context context = getContext();
        Uri treeUri = getPersistedBackupTreeUri(context);
        if (treeUri == null) {
            call.reject("NO_BACKUP_FOLDER");
            return;
        }
        try {
            ContentResolver resolver = context.getContentResolver();
            Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );
            String folderName = queryDocumentDisplayName(resolver, rootDocUri);

            ChildDocInfo existing = findChildDocument(resolver, treeUri, fileName);
            Uri targetDocUri = existing != null ? existing.uri : null;
            if (targetDocUri == null) {
                targetDocUri = DocumentsContract.createDocument(
                    resolver,
                    rootDocUri,
                    "application/json",
                    fileName
                );
            }
            if (targetDocUri == null) {
                call.reject("Could not create backup file in folder");
                return;
            }

            OutputStream out = null;
            try {
                out = resolver.openOutputStream(targetDocUri, "wt");
            } catch (Exception ignored) {}
            if (out == null) {
                out = resolver.openOutputStream(targetDocUri, "w");
            }
            if (out == null) {
                call.reject("Unable to open backup file for writing");
                return;
            }
            try (OutputStream stream = out) {
                stream.write(jsonStr.getBytes(StandardCharsets.UTF_8));
                stream.flush();
            }

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("folderName", folderName);
            ret.put("savedAt", System.currentTimeMillis());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Phone backup failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void readPhoneBackup(PluginCall call) {
        String fileName = call.getString("fileName", DEFAULT_BACKUP_FILENAME);
        Context context = getContext();
        Uri treeUri = getPersistedBackupTreeUri(context);
        if (treeUri == null) {
            JSObject ret = new JSObject();
            ret.put("found", false);
            ret.put("needsFolder", true);
            call.resolve(ret);
            return;
        }
        try {
            ContentResolver resolver = context.getContentResolver();
            Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(
                treeUri,
                DocumentsContract.getTreeDocumentId(treeUri)
            );
            String folderName = queryDocumentDisplayName(resolver, rootDocUri);
            ChildDocInfo existing = findChildDocument(resolver, treeUri, fileName);
            if (existing == null || existing.uri == null) {
                JSObject ret = new JSObject();
                ret.put("found", false);
                ret.put("needsFolder", false);
                ret.put("folderName", folderName);
                call.resolve(ret);
                return;
            }

            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = resolver.openInputStream(existing.uri)) {
                if (in == null) {
                    call.reject("Unable to open backup file");
                    return;
                }
                byte[] chunk = new byte[8192];
                int len;
                while ((len = in.read(chunk)) != -1) {
                    buffer.write(chunk, 0, len);
                }
            }

            JSObject ret = new JSObject();
            ret.put("found", true);
            ret.put("json", buffer.toString(StandardCharsets.UTF_8.name()));
            ret.put("folderName", folderName);
            ret.put("lastModified", existing.lastModified);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read phone backup: " + e.getMessage());
        }
    }


    private SecretKey derivePassphraseKey(String passphrase, byte[] salt) throws Exception {
        SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        KeySpec spec = new PBEKeySpec(passphrase.toCharArray(), salt, 65536, 256);
        byte[] keyBytes = factory.generateSecret(spec).getEncoded();
        return new SecretKeySpec(keyBytes, "AES");
    }

    @PluginMethod
    public void encryptWithPassphrase(PluginCall call) {
        String plainText = call.getString("plainText", "");
        String passphrase = call.getString("passphrase", "");
        if (plainText == null || plainText.isEmpty() || passphrase == null || passphrase.length() < 4) {
            call.reject("Passphrase must be at least 4 characters");
            return;
        }
        try {
            SecureRandom rng = new SecureRandom();
            byte[] salt = new byte[16];
            byte[] iv = new byte[12];
            rng.nextBytes(salt);
            rng.nextBytes(iv);

            SecretKey key = derivePassphraseKey(passphrase, salt);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            byte[] cipherBytes = cipher.doFinal(plainText.getBytes(StandardCharsets.UTF_8));

            String blob = Base64.encodeToString(salt, Base64.NO_WRAP)
                + ":" + Base64.encodeToString(iv, Base64.NO_WRAP)
                + ":" + Base64.encodeToString(cipherBytes, Base64.NO_WRAP);

            JSObject ret = new JSObject();
            ret.put("blob", blob);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Vault encryption failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void decryptWithPassphrase(PluginCall call) {
        String blob = call.getString("blob", "");
        String passphrase = call.getString("passphrase", "");
        if (blob == null || !blob.contains(":") || passphrase == null || passphrase.isEmpty()) {
            call.reject("Invalid encrypted vault blob or passphrase");
            return;
        }
        try {
            String[] parts = blob.split(":", 3);
            if (parts.length != 3) {
                call.reject("Malformed vault blob");
                return;
            }
            byte[] salt = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] iv = Base64.decode(parts[1], Base64.NO_WRAP);
            byte[] cipherBytes = Base64.decode(parts[2], Base64.NO_WRAP);

            SecretKey key = derivePassphraseKey(passphrase, salt);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            byte[] plainBytes = cipher.doFinal(cipherBytes);

            JSObject ret = new JSObject();
            ret.put("plainText", new String(plainBytes, StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Wrong Vault Passphrase or corrupted vault data.");
        }
    }

    private int dp(Context ctx, int val) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            val,
            ctx.getResources().getDisplayMetrics()
        ));
    }
}
