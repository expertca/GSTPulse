package com.gstpulse.tracker;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.Dialog;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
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
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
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
import java.util.Locale;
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
    private static final String DEFAULT_BACKUP_FILENAME = "gstpulse-auto-backup.GSTPulse";
    private static final String LEGACY_BACKUP_FILENAME = "gstpulse-auto-backup.json";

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

    private void resetSecretKey() {
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
                keyStore.deleteEntry(KEYSTORE_ALIAS);
            }
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void saveSecret(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Missing key or value");
            return;
        }
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            byte[] encrypted;
            byte[] iv;
            try {
                SecretKey secretKey = getOrCreateSecretKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, secretKey);
                iv = cipher.getIV();
                encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            } catch (Exception firstErr) {
                // Regenerate invalidated Keystore key and retry once
                resetSecretKey();
                SecretKey freshKey = getOrCreateSecretKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, freshKey);
                iv = cipher.getIV();
                encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            }

            String payload = Base64.encodeToString(iv, Base64.NO_WRAP)
                + ":"
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);

            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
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
            // Stale entry from a prior Keystore key / reinstall: purge unreadable entry cleanly
            try {
                Context ctx = getContext();
                if (ctx != null) {
                    ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().remove(key).apply();
                }
            } catch (Exception ignored) {}
            JSObject ret = new JSObject();
            ret.put("value", JSObject.NULL);
            call.resolve(ret);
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
            cm.setCookie("https://payment.gst.gov.in", cookieVal);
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
    public void clearAuthTokenCookie(PluginCall call) {
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            String expired = "AuthToken=; Path=/; Domain=.gst.gov.in; Max-Age=0; Secure";
            cm.setCookie("https://services.gst.gov.in", expired);
            cm.setCookie("https://return.gst.gov.in", expired);
            cm.setCookie("https://payment.gst.gov.in", expired);
            cm.setCookie("https://www.gst.gov.in", expired);
            cm.flush();
            JSObject ret = new JSObject();
            ret.put("cleared", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("cleared", false);
            call.resolve(ret);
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

                Button browserBtn = new Button(activity);
                browserBtn.setText("Browser");
                browserBtn.setTextColor(Color.WHITE);
                browserBtn.setBackgroundColor(Color.parseColor("#334155"));
                browserBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
                LinearLayout.LayoutParams brwParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 34)
                );
                brwParams.setMargins(0, 0, dp(activity, 6), 0);
                browserBtn.setLayoutParams(brwParams);

                Button reloadBtn = new Button(activity);
                reloadBtn.setText("Reload");
                reloadBtn.setTextColor(Color.WHITE);
                reloadBtn.setBackgroundColor(Color.parseColor("#1E293B"));
                reloadBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
                LinearLayout.LayoutParams btnParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 34)
                );
                btnParams.setMargins(0, 0, dp(activity, 6), 0);
                reloadBtn.setLayoutParams(btnParams);

                Button closeBtn = new Button(activity);
                closeBtn.setText("Close");
                closeBtn.setTextColor(Color.WHITE);
                closeBtn.setBackgroundColor(Color.parseColor("#2563EB"));
                closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
                closeBtn.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 34)
                ));

                toolbar.addView(titleView);
                toolbar.addView(browserBtn);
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

                webView.addJavascriptInterface(new Object() {
                    @JavascriptInterface
                    public void onBlobData(String dataUrl, String suggestedName, String mimeType) {
                        handleWebViewDataUrlDownload(activity, dataUrl, suggestedName, mimeType);
                    }
                }, "GSTPulseBlobBridge");

                webView.setDownloadListener(new DownloadListener() {
                    @Override
                    public void onDownloadStart(String dlUrl, String userAgent, String contentDisposition, String mimeType, long contentLength) {
                        if (dlUrl == null || dlUrl.isEmpty()) return;
                        String guessedName = URLUtil.guessFileName(dlUrl, contentDisposition, mimeType);
                        if (dlUrl.startsWith("data:")) {
                            handleWebViewDataUrlDownload(activity, dlUrl, guessedName, mimeType);
                            return;
                        }
                        if (dlUrl.startsWith("blob:")) {
                            String safeJsUrl = dlUrl.replace("\\", "\\\\").replace("'", "\\'");
                            String safeJsName = guessedName.replace("\\", "\\\\").replace("'", "\\'");
                            String safeJsMime = (mimeType != null ? mimeType : "application/pdf").replace("'", "\\'");
                            String js = "(function(){" +
                                "fetch('" + safeJsUrl + "').then(function(r){return r.blob();}).then(function(b){" +
                                "var fr=new FileReader();fr.onloadend=function(){GSTPulseBlobBridge.onBlobData(fr.result,'" + safeJsName + "',b.type||'" + safeJsMime + "');};fr.readAsDataURL(b);" +
                                "}).catch(function(e){console.error(e);});" +
                                "})();";
                            webView.evaluateJavascript(js, null);
                            return;
                        }
                        String cookies = CookieManager.getInstance().getCookie(dlUrl);
                        downloadAuthenticatedWebViewFile(activity, dlUrl, cookies, userAgent, guessedName, mimeType);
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

                browserBtn.setOnClickListener(v -> {
                    try {
                        String cur = webView.getUrl();
                        Intent extIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(cur != null && !cur.isEmpty() ? cur : url));
                        extIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(extIntent);
                    } catch (Exception ex) {
                        Toast.makeText(activity, "No external browser found", Toast.LENGTH_SHORT).show();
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



    private void openTempExportedFile(Activity activity, File file, String mimeType) {
        activity.runOnUiThread(() -> {
            try {
                Uri contentUri = FileProvider.getUriForFile(
                    activity,
                    activity.getPackageName() + ".fileprovider",
                    file
                );
                String effectiveMime = (mimeType != null && !mimeType.isEmpty() && !"application/octet-stream".equals(mimeType))
                    ? mimeType
                    : "application/pdf";
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, effectiveMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    activity.startActivity(viewIntent);
                } catch (Exception noViewer) {
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType(effectiveMime);
                    sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                    sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(sendIntent, file.getName());
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(chooser);
                }
            } catch (Exception e) {
                Toast.makeText(activity, "Downloaded to cache: " + file.getName(), Toast.LENGTH_SHORT).show();
            }
        });
    }

    private File writeTempExportBytes(Context context, String rawName, byte[] bytes) throws Exception {
        String safeName = (rawName == null || rawName.trim().isEmpty())
            ? "GSTPortal-File.pdf"
            : rawName.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        File exportDir = new File(context.getCacheDir(), "exports");
        if (!exportDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            exportDir.mkdirs();
        }
        File outFile = new File(exportDir, safeName);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(bytes);
            fos.flush();
        }
        return outFile;
    }

    private void handleWebViewDataUrlDownload(Activity activity, String dataUrl, String suggestedName, String mimeType) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                int commaIdx = dataUrl.indexOf(',');
                if (commaIdx < 0) return;
                String meta = dataUrl.substring(5, commaIdx);
                String payload = dataUrl.substring(commaIdx + 1);
                byte[] bytes = meta.contains(";base64")
                    ? Base64.decode(payload, Base64.DEFAULT)
                    : payload.getBytes(StandardCharsets.UTF_8);
                File f = writeTempExportBytes(activity, suggestedName, bytes);
                openTempExportedFile(activity, f, mimeType);
            } catch (Exception e) {
                activity.runOnUiThread(() ->
                    Toast.makeText(activity, "Download failed: " + e.getMessage(), Toast.LENGTH_SHORT).show()
                );
            }
        });
    }

    private void downloadAuthenticatedWebViewFile(Activity activity, String dlUrl, String cookies, String userAgent, String suggestedName, String mimeType) {
        activity.runOnUiThread(() ->
            Toast.makeText(activity, "Downloading " + suggestedName + "...", Toast.LENGTH_SHORT).show()
        );
        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(dlUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(25000);
                conn.setInstanceFollowRedirects(true);
                if (cookies != null && !cookies.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookies);
                }
                if (userAgent != null && !userAgent.isEmpty()) {
                    conn.setRequestProperty("User-Agent", userAgent);
                }
                conn.setRequestProperty("Referer", "https://www.gst.gov.in/");

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new Exception("HTTP " + code);
                }
                String ct = conn.getContentType();
                String finalMime = (ct != null && !ct.isEmpty()) ? ct.split(";")[0].trim() : mimeType;

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        baos.write(buf, 0, n);
                    }
                }
                File f = writeTempExportBytes(activity, suggestedName, baos.toByteArray());
                openTempExportedFile(activity, f, finalMime);
            } catch (Exception e) {
                activity.runOnUiThread(() ->
                    Toast.makeText(activity, "Portal download failed: " + e.getMessage(), Toast.LENGTH_LONG).show()
                );
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void openExternalBrowser(PluginCall call) {
        String url = call.getString("url", "https://www.gst.gov.in/");
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to open browser: " + e.getMessage());
        }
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

    private static final String FIXED_BACKUP_FOLDER_LABEL = "Download/GSTPulse";

    private static class MediaStoreBackupEntry {
        Uri uri;
        long lastModifiedMs;
        long sizeBytes;
    }

    private MediaStoreBackupEntry findMediaStoreBackup(Context context, String fileName) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null;
        try {
            ContentResolver resolver = context.getContentResolver();
            String[] projection = new String[]{
                MediaStore.Downloads._ID,
                MediaStore.Downloads.DISPLAY_NAME,
                MediaStore.Downloads.RELATIVE_PATH,
                MediaStore.Downloads.DATE_MODIFIED,
                MediaStore.Downloads.SIZE
            };
            boolean isDefaultGstPulse = DEFAULT_BACKUP_FILENAME.equals(fileName);
            String selection = (isDefaultGstPulse
                ? MediaStore.Downloads.DISPLAY_NAME + " LIKE ? AND "
                : MediaStore.Downloads.DISPLAY_NAME + "=? AND ")
                + MediaStore.Downloads.RELATIVE_PATH + " LIKE ?";
            String[] selectionArgs = new String[]{
                isDefaultGstPulse ? "gstpulse-auto-backup%.GSTPulse" : fileName,
                "%Download/GSTPulse%"
            };
            try (Cursor cursor = resolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                MediaStore.Downloads.DATE_MODIFIED + " DESC"
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    long id = cursor.getLong(0);
                    long modSec = cursor.getLong(3);
                    long size = cursor.getLong(4);
                    MediaStoreBackupEntry entry = new MediaStoreBackupEntry();
                    entry.uri = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id);
                    entry.lastModifiedMs = modSec > 0 ? modSec * 1000L : System.currentTimeMillis();
                    entry.sizeBytes = size;
                    return entry;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    @PluginMethod
    public void pickBackupFolder(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("selected", true);
        ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
        ret.put("hasExistingBackup", false);
        ret.put("lastModified", 0L);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPhoneBackupStatus(PluginCall call) {
        Context context = getContext();
        JSObject ret = new JSObject();
        ret.put("hasFolder", true);
        ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);

        if (context == null) {
            ret.put("hasBackup", false);
            call.resolve(ret);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaStoreBackupEntry entry = findMediaStoreBackup(context, DEFAULT_BACKUP_FILENAME);
            if (entry == null) {
                entry = findMediaStoreBackup(context, LEGACY_BACKUP_FILENAME);
            }
            ret.put("hasBackup", entry != null);
            ret.put("lastModified", entry != null ? entry.lastModifiedMs : 0L);
            ret.put("sizeBytes", entry != null ? entry.sizeBytes : 0L);
            call.resolve(ret);
            return;
        }

        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "GSTPulse");
        File f = new File(dir, DEFAULT_BACKUP_FILENAME);
        if (!f.exists()) {
            f = new File(dir, LEGACY_BACKUP_FILENAME);
        }
        ret.put("hasBackup", f.exists());
        ret.put("lastModified", f.exists() ? f.lastModified() : 0L);
        ret.put("sizeBytes", f.exists() ? f.length() : 0L);
        call.resolve(ret);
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
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            byte[] data = jsonStr.getBytes(StandardCharsets.UTF_8);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                MediaStoreBackupEntry existing = findMediaStoreBackup(context, fileName);
                boolean wrote = false;
                if (existing != null && existing.uri != null) {
                    try (OutputStream os = resolver.openOutputStream(existing.uri, "wt")) {
                        if (os != null) {
                            os.write(data);
                            os.flush();
                            wrote = true;
                        }
                    } catch (Exception ignored) {
                        try {
                            resolver.delete(existing.uri, null, null);
                        } catch (Exception ignored2) {}
                    }
                }
                if (!wrote) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    values.put(MediaStore.Downloads.MIME_TYPE, fileName.toLowerCase(Locale.US).endsWith(".json") ? "application/json" : "application/octet-stream");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GSTPulse");
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        call.reject("Unable to create backup file in Download/GSTPulse");
                        return;
                    }
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os == null) {
                            call.reject("Unable to write backup stream");
                            return;
                        }
                        os.write(data);
                        os.flush();
                    }
                }
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "GSTPulse");
                if (!dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                File f = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(data);
                    fos.flush();
                }
            }

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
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
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStoreBackupEntry existing = findMediaStoreBackup(context, fileName);
                if (existing == null && DEFAULT_BACKUP_FILENAME.equals(fileName)) {
                    existing = findMediaStoreBackup(context, LEGACY_BACKUP_FILENAME);
                }
                if (existing != null && existing.uri != null) {
                    try (InputStream in = context.getContentResolver().openInputStream(existing.uri)) {
                        if (in != null) {
                            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                            byte[] chunk = new byte[8192];
                            int len;
                            while ((len = in.read(chunk)) != -1) {
                                buffer.write(chunk, 0, len);
                            }
                            JSObject ret = new JSObject();
                            ret.put("found", true);
                            ret.put("json", buffer.toString(StandardCharsets.UTF_8.name()));
                            ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
                            ret.put("lastModified", existing.lastModifiedMs);
                            call.resolve(ret);
                            return;
                        }
                    } catch (Exception ignored) {}
                }

                Intent pickIntent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pickIntent.addCategory(Intent.CATEGORY_OPENABLE);
                pickIntent.setType("*/*");
                pickIntent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "*/*"});
                Uri initialDir = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2FGSTPulse");
                pickIntent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, initialDir);
                startActivityForResult(call, pickIntent, "handlePickBackupJsonResult");
                return;
            }

            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "GSTPulse");
            File f = new File(dir, fileName);
            if (!f.exists() && DEFAULT_BACKUP_FILENAME.equals(fileName)) {
                f = new File(dir, LEGACY_BACKUP_FILENAME);
            }
            if (!f.exists()) {
                JSObject ret = new JSObject();
                ret.put("found", false);
                ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
                call.resolve(ret);
                return;
            }
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = new java.io.FileInputStream(f)) {
                byte[] chunk = new byte[8192];
                int len;
                while ((len = in.read(chunk)) != -1) {
                    buffer.write(chunk, 0, len);
                }
            }
            JSObject ret = new JSObject();
            ret.put("found", true);
            ret.put("json", buffer.toString(StandardCharsets.UTF_8.name()));
            ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
            ret.put("lastModified", f.lastModified());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read phone backup: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handlePickBackupJsonResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("found", false);
            ret.put("cancelled", true);
            ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
            call.resolve(ret);
            return;
        }
        Uri docUri = result.getData().getData();
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = context.getContentResolver().openInputStream(docUri)) {
                if (in == null) {
                    call.reject("Unable to read selected backup file");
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
            ret.put("folderName", FIXED_BACKUP_FOLDER_LABEL);
            ret.put("lastModified", System.currentTimeMillis());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to open selected backup: " + e.getMessage());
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


    private static final String DUE_CHANNEL_ID = "gstpulse_due_reminders";
    private static final String PREF_DUE_ALARMS_KEY = "scheduled_due_alarm_ids";

    public static class DueReminderReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (context == null || intent == null) return;
            int notifId = intent.getIntExtra("notifId", 9001);
            String title = intent.getStringExtra("title");
            String body = intent.getStringExtra("body");
            if (title == null || title.isEmpty()) title = "GSTPulse Due Date Reminder";
            if (body == null || body.isEmpty()) body = "You have pending GST returns due.";

            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    NotificationChannel ch = new NotificationChannel(
                        DUE_CHANNEL_ID,
                        "GST Return Due Date Alerts",
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    ch.setDescription("Reminders for upcoming and due GST return filings");
                    nm.createNotificationChannel(ch);
                }

                Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
                if (launchIntent == null) {
                    launchIntent = new Intent(context, MainActivity.class);
                }
                launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent contentPi = PendingIntent.getActivity(
                    context,
                    notifId,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );

                NotificationCompat.Builder builder = new NotificationCompat.Builder(context, DUE_CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(contentPi);

                nm.notify(notifId, builder.build());
            } catch (Exception ignored) {}
        }
    }

    private void cancelExistingDueAlarms(Context context) {
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String rawIds = prefs.getString(PREF_DUE_ALARMS_KEY, "");
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am != null && rawIds != null && !rawIds.isEmpty()) {
                for (String part : rawIds.split(",")) {
                    String trimmed = part.trim();
                    if (trimmed.isEmpty()) continue;
                    try {
                        int id = Integer.parseInt(trimmed);
                        Intent i = new Intent(context, DueReminderReceiver.class);
                        PendingIntent pi = PendingIntent.getBroadcast(
                            context,
                            id,
                            i,
                            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
                        );
                        if (pi != null) {
                            am.cancel(pi);
                            pi.cancel();
                        }
                    } catch (Exception ignored) {}
                }
            }
            prefs.edit().remove(PREF_DUE_ALARMS_KEY).apply();
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            int status = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS);
            if (status != PackageManager.PERMISSION_GRANTED && activity != null) {
                ActivityCompat.requestPermissions(
                    activity,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    4102
                );
                JSObject ret = new JSObject();
                ret.put("granted", false);
                ret.put("requested", true);
                call.resolve(ret);
                return;
            }
            JSObject ret = new JSObject();
            ret.put("granted", status == PackageManager.PERMISSION_GRANTED);
            call.resolve(ret);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncDueNotifications(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        Boolean enabledObj = call.getBoolean("enabled", false);
        boolean enabled = enabledObj != null && enabledObj;
        cancelExistingDueAlarms(context);

        if (!enabled) {
            JSObject ret = new JSObject();
            ret.put("scheduled", 0);
            call.resolve(ret);
            return;
        }

        try {
            org.json.JSONArray items = call.getArray("items");
            if (items == null || items.length() == 0) {
                JSObject ret = new JSObject();
                ret.put("scheduled", 0);
                call.resolve(ret);
                return;
            }

            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) {
                JSObject ret = new JSObject();
                ret.put("scheduled", 0);
                call.resolve(ret);
                return;
            }

            long now = System.currentTimeMillis();
            StringBuilder savedIds = new StringBuilder();
            int count = 0;

            for (int i = 0; i < items.length(); i++) {
                org.json.JSONObject obj = items.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", 5000 + i);
                long triggerAt = obj.optLong("triggerAtMs", 0L);
                String title = obj.optString("title", "GST Return Due Reminder");
                String body = obj.optString("body", "");
                if (triggerAt <= now + 5000L) continue;

                Intent intent = new Intent(context, DueReminderReceiver.class);
                intent.putExtra("notifId", id);
                intent.putExtra("title", title);
                intent.putExtra("body", body);

                PendingIntent pi = PendingIntent.getBroadcast(
                    context,
                    id,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi);
                }
                if (savedIds.length() > 0) savedIds.append(",");
                savedIds.append(id);
                count++;
            }

            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(PREF_DUE_ALARMS_KEY, savedIds.toString()).apply();

            JSObject ret = new JSObject();
            ret.put("scheduled", count);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to schedule due notifications: " + e.getMessage());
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
