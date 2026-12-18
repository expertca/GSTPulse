package com.gstpulse.tracker;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.util.TypedValue;
import android.graphics.drawable.GradientDrawable;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.net.SocketTimeoutException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

@CapacitorPlugin(name = "GSTPremium")
public class GSTPremiumPlugin extends Plugin {

    private static final String PREFS_NAME = "gstpulse_premium_lic";
    private static final String KEY_ACTIVE_TOKEN = "active_license_token";

    // Embedded ECDSA P-256 (secp256r1) SPKI Public Key
    private static final String EMBEDDED_PUBLIC_KEY_PEM =
        "-----BEGIN PUBLIC KEY-----\n" +
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY5NDsea+xT7zrHA4nkHulSbdhhBT\n" +
        "BgGHkCmrEnNI4agitkCZBhsvRfM1D6JgZFk9FisPTNMsoAygrvgDMDYg/Q==\n" +
        "-----END PUBLIC KEY-----";

    private String computeDeviceFingerprint(Context context) {
        try {
            String androidId = "";
            if (context != null) {
                androidId = Settings.Secure.getString(
                    context.getContentResolver(),
                    Settings.Secure.ANDROID_ID
                );
            }
            if (androidId == null) androidId = "unknown_android_id";
            String raw = "GSTPULSE_V2|" + androidId + "|" + Build.BRAND + "|" + Build.BOARD + "|" + Build.MANUFACTURER;
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 6; i++) {
                hex.append(String.format(Locale.US, "%02X", digest[i] & 0xFF));
            }
            String h = hex.toString();
            return "GP-" + h.substring(0, 4) + "-" + h.substring(4, 8) + "-" + h.substring(8, 12);
        } catch (Exception e) {
            return "GP-0000-0000-0000";
        }
    }

    private PublicKey loadEmbeddedPublicKey() throws Exception {
        String clean = EMBEDDED_PUBLIC_KEY_PEM
            .replace("-----BEGIN PUBLIC KEY-----", "")
            .replace("-----END PUBLIC KEY-----", "")
            .replaceAll("\\s+", "");
        byte[] keyBytes = Base64.decode(clean, Base64.DEFAULT);
        X509EncodedKeySpec spec = new X509EncodedKeySpec(keyBytes);
        KeyFactory kf = KeyFactory.getInstance("EC");
        return kf.generatePublic(spec);
    }

    private byte[] decodeBase64Url(String input) {
        String padded = input.replace('-', '+').replace('_', '/');
        int mod = padded.length() % 4;
        if (mod > 0) {
            padded += "====".substring(mod);
        }
        return Base64.decode(padded, Base64.DEFAULT);
    }

    // Support both ASN.1 DER signatures (default from keygen) and 64-byte IEEE P1363 signatures
    private byte[] ensureDerSignature(byte[] sigBytes) {
        if (sigBytes == null || sigBytes.length != 64) {
            return sigBytes;
        }
        byte[] r = new byte[32];
        byte[] s = new byte[32];
        System.arraycopy(sigBytes, 0, r, 0, 32);
        System.arraycopy(sigBytes, 32, s, 0, 32);

        byte[] rEnc = encodeDerInteger(r);
        byte[] sEnc = encodeDerInteger(s);
        byte[] out = new byte[2 + rEnc.length + sEnc.length];
        out[0] = 0x30;
        out[1] = (byte) (rEnc.length + sEnc.length);
        System.arraycopy(rEnc, 0, out, 2, rEnc.length);
        System.arraycopy(sEnc, 0, out, 2 + rEnc.length, sEnc.length);
        return out;
    }

    private byte[] encodeDerInteger(byte[] raw) {
        int start = 0;
        while (start < raw.length - 1 && raw[start] == 0) {
            start++;
        }
        int len = raw.length - start;
        boolean padZero = (raw[start] & 0x80) != 0;
        byte[] res = new byte[2 + (padZero ? 1 : 0) + len];
        res[0] = 0x02;
        res[1] = (byte) (len + (padZero ? 1 : 0));
        int offset = 2;
        if (padZero) {
            res[offset++] = 0x00;
        }
        System.arraycopy(raw, start, res, offset, len);
        return res;
    }

    private String normalizeName(String s) {
        if (s == null) return "";
        return s.trim().replaceAll("\\s+", " ").toLowerCase(Locale.US);
    }

    private static class VerifiedLicense {
        boolean valid;
        String error;
        String name;
        int maxFy;
        String fp;
        String issued;
        String token;
    }

    private VerifiedLicense verifyTokenInternal(Context context, String rawToken, String expectedName, int requiredMinFy) {
        VerifiedLicense out = new VerifiedLicense();
        if (rawToken == null || rawToken.trim().isEmpty()) {
            out.valid = false;
            out.error = "Activation key is empty.";
            return out;
        }
        String token = rawToken.trim();
        out.token = token;
        try {
            String[] parts = token.split("\\.");
            if (parts.length != 3 || !"GP2".equals(parts[0])) {
                out.valid = false;
                out.error = "Invalid activation key format (expected GP2...).";
                return out;
            }

            byte[] sigBytes = ensureDerSignature(decodeBase64Url(parts[2]));
            PublicKey pubKey = loadEmbeddedPublicKey();
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(pubKey);
            verifier.update(parts[1].getBytes(StandardCharsets.UTF_8));

            if (!verifier.verify(sigBytes)) {
                out.valid = false;
                out.error = "Invalid activation key signature.";
                return out;
            }

            String payloadJson = new String(decodeBase64Url(parts[1]), StandardCharsets.UTF_8);
            JSONObject obj = new JSONObject(payloadJson);

            int ver = obj.optInt("v", 0);
            String tokenFp = obj.optString("fp", "").trim().toUpperCase(Locale.US);
            int maxFy = obj.optInt("maxFy", 0);
            String licName = obj.optString("name", "").trim();
            String issued = obj.optString("issued", "").trim();

            if (ver != 2 || maxFy <= 0 || licName.isEmpty()) {
                out.valid = false;
                out.error = "Corrupted license payload.";
                return out;
            }

            String deviceFp = computeDeviceFingerprint(context);
            if (!deviceFp.equals(tokenFp)) {
                out.valid = false;
                out.error = "This key belongs to a different Device ID (" + tokenFp + ").";
                return out;
            }

            if (expectedName != null && !expectedName.trim().isEmpty()) {
                if (!normalizeName(licName).equals(normalizeName(expectedName))) {
                    out.valid = false;
                    out.error = "Entered Name does not match the licensed name (" + licName + ").";
                    return out;
                }
            }

            if (requiredMinFy > 0 && maxFy < requiredMinFy) {
                int nextYr = (maxFy + 1) % 100;
                out.valid = false;
                out.error = String.format(Locale.US, "Key covers up to FY %d-%02d only.", maxFy, nextYr);
                return out;
            }

            out.valid = true;
            out.name = licName;
            out.maxFy = maxFy;
            out.fp = deviceFp;
            out.issued = issued;
            return out;
        } catch (Exception e) {
            out.valid = false;
            out.error = "License verification failed: " + e.getMessage();
            return out;
        }
    }

    @PluginMethod
    public void getDeviceFingerprint(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("fingerprint", computeDeviceFingerprint(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void verifyAndActivateLicense(PluginCall call) {
        String token = call.getString("token", "");
        String expectedName = call.getString("expectedName", "");
        Integer selectedFyObj = call.getInt("selectedFy", 0);
        int selectedFy = selectedFyObj != null ? selectedFyObj : 0;

        Context context = getContext();
        VerifiedLicense res = verifyTokenInternal(context, token, expectedName, selectedFy);

        JSObject ret = new JSObject();
        ret.put("fingerprint", computeDeviceFingerprint(context));
        if (!res.valid) {
            ret.put("active", false);
            ret.put("error", res.error);
            call.resolve(ret);
            return;
        }

        if (context != null) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_ACTIVE_TOKEN, res.token).apply();
        }

        ret.put("active", true);
        ret.put("name", res.name);
        ret.put("maxFy", res.maxFy);
        ret.put("fp", res.fp);
        ret.put("issued", res.issued);
        ret.put("token", res.token);
        call.resolve(ret);
    }

    @PluginMethod
    public void getLicenseStatus(PluginCall call) {
        Context context = getContext();
        String fp = computeDeviceFingerprint(context);
        JSObject ret = new JSObject();
        ret.put("fingerprint", fp);

        if (context == null) {
            ret.put("active", false);
            call.resolve(ret);
            return;
        }

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String savedToken = prefs.getString(KEY_ACTIVE_TOKEN, null);
        if (savedToken == null || savedToken.isEmpty()) {
            ret.put("active", false);
            call.resolve(ret);
            return;
        }

        VerifiedLicense res = verifyTokenInternal(context, savedToken, null, 0);
        if (!res.valid) {
            ret.put("active", false);
            ret.put("error", res.error);
            call.resolve(ret);
            return;
        }

        ret.put("active", true);
        ret.put("name", res.name);
        ret.put("maxFy", res.maxFy);
        ret.put("fp", res.fp);
        ret.put("issued", res.issued);
        ret.put("token", res.token);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearLicense(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(KEY_ACTIVE_TOKEN).apply();
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    private String sanitizeFileName(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "GSTPulse-Document.pdf";
        return raw.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private String sanitizeSubFolder(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        String[] parts = raw.replace('\\', '/').split("/");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            String clean = p.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
            if (clean.isEmpty() || ".".equals(clean) || "..".equals(clean)) continue;
            if (sb.length() > 0) sb.append("/");
            sb.append(clean);
        }
        return sb.toString();
    }

    private void saveToPublicDownloads(Context context, byte[] bytes, String fileName, String mimeType) {
        saveToPublicDownloads(context, bytes, fileName, mimeType, "");
    }

    private void saveToPublicDownloads(Context context, byte[] bytes, String fileName, String mimeType, String subFolder) {
        try {
            String cleanSub = sanitizeSubFolder(subFolder);
            String relPath = cleanSub.isEmpty() ? "GSTPulse" : ("GSTPulse/" + cleanSub);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + relPath);
                ContentResolver resolver = context.getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    try (OutputStream os = resolver.openOutputStream(uri)) {
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                        }
                    }
                }
            } else {
                File dir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    relPath
                );
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(bytes);
                    fos.flush();
                }
            }
        } catch (Exception ignored) {
            // Cache FileProvider copy still succeeds even if Downloads write is restricted
        }
    }

    private void cleanupOldTempExports(File exportDir) {
        try {
            File[] files = exportDir.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - (24L * 60L * 60L * 1000L);
            for (File f : files) {
                if (f.isFile() && f.lastModified() < cutoff) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (Exception ignored) {}
    }

    private void dispatchBinaryBytes(PluginCall call, byte[] bytes, String fileName, String mimeType, boolean share, boolean saveToDownloads, String title) {
        dispatchBinaryBytes(call, bytes, fileName, mimeType, share, saveToDownloads, title, "");
    }

    private void dispatchBinaryBytes(PluginCall call, byte[] bytes, String fileName, String mimeType, boolean share, boolean saveToDownloads, String title, String subFolder) {
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            String safeName = sanitizeFileName(fileName);
            if (saveToDownloads) {
                saveToPublicDownloads(context, bytes, safeName, mimeType, subFolder);
            }

            File exportDir = new File(context.getCacheDir(), "exports");
            if (!exportDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                exportDir.mkdirs();
            }
            cleanupOldTempExports(exportDir);

            File cacheFile = new File(exportDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                fos.write(bytes);
                fos.flush();
            }

            Uri contentUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                cacheFile
            );

            if (share) {
                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType(mimeType);
                sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : safeName);
                sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(sendIntent, title != null ? title : "Share " + safeName);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(chooser);
            } else {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, mimeType);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(viewIntent);
                } catch (Exception noViewer) {
                    Intent chooser = Intent.createChooser(
                        new Intent(Intent.ACTION_SEND)
                            .setType(mimeType)
                            .putExtra(Intent.EXTRA_STREAM, contentUri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
                        safeName
                    );
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(chooser);
                }
            }

            JSObject ret = new JSObject();
            ret.put("saved", true);
            ret.put("fileName", safeName);
            ret.put("savedLocation", saveToDownloads ? ("Download/GSTPulse/" + safeName) : "Temp Cache");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("File export failed: " + e.getMessage());
        }
    }


    private int dp(Context ctx, int val) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            val,
            ctx.getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable makePillBg(int fillColor, int strokeColor, int strokePx, float radiusPx) {
        GradientDrawable gd = new GradientDrawable();
        gd.setShape(GradientDrawable.RECTANGLE);
        gd.setColor(fillColor);
        gd.setCornerRadius(radiusPx);
        if (strokePx > 0) {
            gd.setStroke(strokePx, strokeColor);
        }
        return gd;
    }

    private static class ZoomablePdfScrollView extends ScrollView {
        interface ZoomChangeListener {
            void onZoomChanged(float scale);
        }

        private float scaleFactor = 1.0f;
        private float minScale = 1.0f;
        private float maxScale = 4.0f;
        private float translateX = 0f;
        private float lastTouchX = 0f;
        private float lastTouchY = 0f;
        private boolean isDragging = false;
        private ScaleGestureDetector scaleDetector;
        private GestureDetector gestureDetector;
        private ZoomChangeListener zoomListener;

        ZoomablePdfScrollView(Context context) {
            super(context);
            scaleDetector = new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                @Override
                public boolean onScale(ScaleGestureDetector detector) {
                    float next = scaleFactor * detector.getScaleFactor();
                    setZoomScale(next, detector.getFocusX(), detector.getFocusY());
                    return true;
                }
            });
            gestureDetector = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
                @Override
                public boolean onDoubleTap(MotionEvent e) {
                    float target = scaleFactor > 1.25f ? 1.0f : 2.2f;
                    setZoomScale(target, e.getX(), e.getY());
                    return true;
                }
            });
        }

        void setZoomChangeListener(ZoomChangeListener listener) {
            this.zoomListener = listener;
        }

        float getZoomScale() {
            return scaleFactor;
        }

        void setZoomScale(float targetScale, float focusX, float focusY) {
            float clamped = Math.max(minScale, Math.min(maxScale, targetScale));
            if (Math.abs(clamped - scaleFactor) < 0.005f) return;
            float prevScale = scaleFactor;
            scaleFactor = clamped;

            View child = getChildCount() > 0 ? getChildAt(0) : null;
            if (child != null) {
                child.setPivotX(0f);
                child.setPivotY(0f);
                child.setScaleX(scaleFactor);
                child.setScaleY(scaleFactor);

                if (scaleFactor <= 1.01f) {
                    scaleFactor = 1.0f;
                    child.setScaleX(1.0f);
                    child.setScaleY(1.0f);
                    translateX = 0f;
                    child.setTranslationX(0f);
                } else {
                    float ratio = scaleFactor / prevScale;
                    translateX = focusX - (focusX - translateX) * ratio;
                    clampHorizontalTranslation(child);
                }
            }
            if (zoomListener != null) {
                zoomListener.onZoomChanged(scaleFactor);
            }
        }

        private void clampHorizontalTranslation(View child) {
            float scaledW = child.getWidth() * scaleFactor;
            float viewW = getWidth();
            if (scaledW <= viewW) {
                translateX = (viewW - scaledW) * 0.5f;
            } else {
                float minX = viewW - scaledW;
                if (translateX < minX) translateX = minX;
                if (translateX > 0f) translateX = 0f;
            }
            child.setTranslationX(translateX);
        }

        @Override
        public boolean onInterceptTouchEvent(MotionEvent ev) {
            scaleDetector.onTouchEvent(ev);
            gestureDetector.onTouchEvent(ev);
            if (ev.getPointerCount() > 1 || scaleFactor > 1.01f) {
                return true;
            }
            return super.onInterceptTouchEvent(ev);
        }

        @Override
        public boolean onTouchEvent(MotionEvent ev) {
            scaleDetector.onTouchEvent(ev);
            gestureDetector.onTouchEvent(ev);

            View child = getChildCount() > 0 ? getChildAt(0) : null;
            int action = ev.getActionMasked();

            if (scaleFactor <= 1.01f && ev.getPointerCount() == 1) {
                isDragging = false;
                return super.onTouchEvent(ev);
            }

            switch (action) {
                case MotionEvent.ACTION_DOWN:
                    lastTouchX = ev.getX();
                    lastTouchY = ev.getY();
                    isDragging = true;
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (!scaleDetector.isInProgress() && isDragging && ev.getPointerCount() == 1 && child != null) {
                        float dx = ev.getX() - lastTouchX;
                        float dy = ev.getY() - lastTouchY;
                        lastTouchX = ev.getX();
                        lastTouchY = ev.getY();

                        translateX += dx;
                        clampHorizontalTranslation(child);

                        int maxScrollY = Math.max(0, Math.round(child.getHeight() * scaleFactor) - getHeight());
                        int nextScrollY = Math.max(0, Math.min(maxScrollY, getScrollY() - Math.round(dy)));
                        scrollTo(0, nextScrollY);
                    }
                    break;
                case MotionEvent.ACTION_POINTER_UP:
                    if (ev.getPointerCount() > 1) {
                        int newIdx = ev.getActionIndex() == 0 ? 1 : 0;
                        lastTouchX = ev.getX(newIdx);
                        lastTouchY = ev.getY(newIdx);
                    }
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    isDragging = false;
                    break;
            }
            return true;
        }
    }

    @PluginMethod
    public void openPdfViewer(PluginCall call) {
        String base64 = call.getString("base64", "");
        String fileName = call.getString("fileName", "GSTPulse-Document.pdf");
        String title = call.getString("title", fileName);

        if (base64 == null || base64.isEmpty()) {
            call.reject("Missing base64 PDF payload");
            return;
        }

        Activity activity = getActivity();
        Context context = getContext();
        if (activity == null || context == null) {
            call.reject("Activity unavailable");
            return;
        }

        final byte[] pdfBytes;
        try {
            pdfBytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("Invalid base64 payload: " + e.getMessage());
            return;
        }

        final String safeName = sanitizeFileName(fileName);
        final String displayTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : safeName;

        activity.runOnUiThread(() -> {
            try {
                File exportDir = new File(context.getCacheDir(), "exports");
                if (!exportDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    exportDir.mkdirs();
                }
                cleanupOldTempExports(exportDir);

                File cacheFile = new File(exportDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                    fos.write(pdfBytes);
                    fos.flush();
                }

                Dialog dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
                dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

                Window dlgWindow = dialog.getWindow();
                if (dlgWindow != null) {
                    dlgWindow.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
                    dlgWindow.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    dlgWindow.setStatusBarColor(Color.parseColor("#0F172A"));
                    dlgWindow.setNavigationBarColor(Color.parseColor("#0F172A"));
                    WindowCompat.setDecorFitsSystemWindows(dlgWindow, false);
                    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(dlgWindow, dlgWindow.getDecorView());
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(false);
                        controller.setAppearanceLightNavigationBars(false);
                    }
                }

                LinearLayout root = new LinearLayout(activity);
                root.setOrientation(LinearLayout.VERTICAL);
                root.setBackgroundColor(Color.parseColor("#0F172A"));

                // Redefined Top Control Bar
                LinearLayout header = new LinearLayout(activity);
                header.setOrientation(LinearLayout.HORIZONTAL);
                header.setGravity(Gravity.CENTER_VERTICAL);
                header.setBackgroundColor(Color.parseColor("#0F172A"));
                header.setPadding(dp(activity, 10), dp(activity, 8), dp(activity, 10), dp(activity, 8));

                Button closeBtn = new Button(activity);
                closeBtn.setText("←");
                closeBtn.setAllCaps(false);
                closeBtn.setTextColor(Color.WHITE);
                closeBtn.setTextSize(17f);
                closeBtn.setTypeface(null, Typeface.BOLD);
                closeBtn.setBackground(makePillBg(Color.parseColor("#1E293B"), Color.parseColor("#334155"), dp(activity, 1), dp(activity, 10)));
                closeBtn.setPadding(0, 0, 0, 0);
                LinearLayout.LayoutParams closeLp = new LinearLayout.LayoutParams(dp(activity, 36), dp(activity, 36));
                closeLp.rightMargin = dp(activity, 10);
                closeBtn.setLayoutParams(closeLp);
                closeBtn.setOnClickListener(v -> dialog.dismiss());

                LinearLayout titleCol = new LinearLayout(activity);
                titleCol.setOrientation(LinearLayout.VERTICAL);
                LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                titleLp.rightMargin = dp(activity, 8);
                titleCol.setLayoutParams(titleLp);

                TextView titleTv = new TextView(activity);
                titleTv.setText(displayTitle);
                titleTv.setTextColor(Color.WHITE);
                titleTv.setTextSize(13.5f);
                titleTv.setTypeface(null, Typeface.BOLD);
                titleTv.setSingleLine(true);
                titleTv.setEllipsize(TextUtils.TruncateAt.END);

                TextView subTv = new TextView(activity);
                subTv.setText(safeName + " · 100%");
                subTv.setTextColor(Color.parseColor("#94A3B8"));
                subTv.setTextSize(10.5f);
                subTv.setSingleLine(true);
                subTv.setEllipsize(TextUtils.TruncateAt.MIDDLE);

                titleCol.addView(titleTv);
                titleCol.addView(subTv);

                Button dlBtn = new Button(activity);
                dlBtn.setText("Save");
                dlBtn.setAllCaps(false);
                dlBtn.setTextColor(Color.WHITE);
                dlBtn.setTextSize(11.5f);
                dlBtn.setTypeface(null, Typeface.BOLD);
                dlBtn.setBackground(makePillBg(Color.parseColor("#2563EB"), 0, 0, dp(activity, 18)));
                dlBtn.setPadding(dp(activity, 12), 0, dp(activity, 12), 0);
                LinearLayout.LayoutParams dlLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    dp(activity, 32)
                );
                dlLp.rightMargin = dp(activity, 6);
                dlBtn.setLayoutParams(dlLp);
                dlBtn.setOnClickListener(v -> {
                    saveToPublicDownloads(context, pdfBytes, safeName, "application/pdf");
                    Toast.makeText(activity, "Saved to Download/GSTPulse/" + safeName, Toast.LENGTH_LONG).show();
                });

                Button shareBtn = new Button(activity);
                shareBtn.setText("Share");
                shareBtn.setAllCaps(false);
                shareBtn.setTextColor(Color.WHITE);
                shareBtn.setTextSize(11.5f);
                shareBtn.setTypeface(null, Typeface.BOLD);
                shareBtn.setBackground(makePillBg(Color.parseColor("#059669"), 0, 0, dp(activity, 18)));
                shareBtn.setPadding(dp(activity, 12), 0, dp(activity, 12), 0);
                LinearLayout.LayoutParams shLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    dp(activity, 32)
                );
                shareBtn.setLayoutParams(shLp);
                shareBtn.setOnClickListener(v -> {
                    try {
                        Uri contentUri = FileProvider.getUriForFile(
                            context,
                            context.getPackageName() + ".fileprovider",
                            cacheFile
                        );
                        Intent sendIntent = new Intent(Intent.ACTION_SEND);
                        sendIntent.setType("application/pdf");
                        sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                        sendIntent.putExtra(Intent.EXTRA_SUBJECT, displayTitle);
                        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        Intent chooser = Intent.createChooser(sendIntent, "Share " + safeName);
                        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        context.startActivity(chooser);
                    } catch (Exception ex) {
                        Toast.makeText(activity, "Share failed: " + ex.getMessage(), Toast.LENGTH_SHORT).show();
                    }
                });

                header.addView(closeBtn);
                header.addView(titleCol);
                header.addView(dlBtn);
                header.addView(shareBtn);

                // Viewer Canvas + Floating Zoom Control Pill
                FrameLayout canvasWrap = new FrameLayout(activity);
                canvasWrap.setBackgroundColor(Color.parseColor("#CBD5E1"));
                canvasWrap.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1f
                ));

                ZoomablePdfScrollView scrollView = new ZoomablePdfScrollView(activity);
                scrollView.setBackgroundColor(Color.parseColor("#CBD5E1"));
                scrollView.setLayoutParams(new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));

                LinearLayout pagesContainer = new LinearLayout(activity);
                pagesContainer.setOrientation(LinearLayout.VERTICAL);
                pagesContainer.setPadding(dp(activity, 10), dp(activity, 12), dp(activity, 10), dp(activity, 64));
                scrollView.addView(pagesContainer);

                // Floating Zoom Pill (- | 100% | +)
                LinearLayout zoomPill = new LinearLayout(activity);
                zoomPill.setOrientation(LinearLayout.HORIZONTAL);
                zoomPill.setGravity(Gravity.CENTER_VERTICAL);
                zoomPill.setBackground(makePillBg(Color.parseColor("#E60F172A"), Color.parseColor("#334155"), dp(activity, 1), dp(activity, 22)));
                zoomPill.setPadding(dp(activity, 6), dp(activity, 4), dp(activity, 6), dp(activity, 4));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    zoomPill.setElevation(dp(activity, 6));
                }
                FrameLayout.LayoutParams zpLp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                zpLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
                zpLp.bottomMargin = dp(activity, 14);
                zoomPill.setLayoutParams(zpLp);

                Button zoomOutBtn = new Button(activity);
                zoomOutBtn.setText("−");
                zoomOutBtn.setAllCaps(false);
                zoomOutBtn.setTextColor(Color.WHITE);
                zoomOutBtn.setTextSize(15f);
                zoomOutBtn.setTypeface(null, Typeface.BOLD);
                zoomOutBtn.setBackground(makePillBg(Color.parseColor("#1E293B"), 0, 0, dp(activity, 16)));
                zoomOutBtn.setPadding(0, 0, 0, 0);
                zoomOutBtn.setLayoutParams(new LinearLayout.LayoutParams(dp(activity, 32), dp(activity, 30)));

                TextView zoomLabelTv = new TextView(activity);
                zoomLabelTv.setText("100%");
                zoomLabelTv.setTextColor(Color.WHITE);
                zoomLabelTv.setTextSize(11.5f);
                zoomLabelTv.setTypeface(null, Typeface.BOLD);
                zoomLabelTv.setGravity(Gravity.CENTER);
                zoomLabelTv.setPadding(dp(activity, 10), 0, dp(activity, 10), 0);

                Button zoomInBtn = new Button(activity);
                zoomInBtn.setText("+");
                zoomInBtn.setAllCaps(false);
                zoomInBtn.setTextColor(Color.WHITE);
                zoomInBtn.setTextSize(15f);
                zoomInBtn.setTypeface(null, Typeface.BOLD);
                zoomInBtn.setBackground(makePillBg(Color.parseColor("#1E293B"), 0, 0, dp(activity, 16)));
                zoomInBtn.setPadding(0, 0, 0, 0);
                zoomInBtn.setLayoutParams(new LinearLayout.LayoutParams(dp(activity, 32), dp(activity, 30)));

                zoomPill.addView(zoomOutBtn);
                zoomPill.addView(zoomLabelTv);
                zoomPill.addView(zoomInBtn);

                canvasWrap.addView(scrollView);
                canvasWrap.addView(zoomPill);

                ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
                    Insets sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                    v.setPadding(sysBars.left, sysBars.top, sysBars.right, sysBars.bottom);
                    return WindowInsetsCompat.CONSUMED;
                });

                root.addView(header);
                root.addView(canvasWrap);
                dialog.setContentView(root);
                dialog.show();

                // Render crisp high-DPI PDF pages via Android PdfRenderer
                int screenW = activity.getResources().getDisplayMetrics().widthPixels - dp(activity, 20);
                int targetWidth = Math.max(1200, Math.min(2600, Math.round(screenW * 2.5f)));

                ParcelFileDescriptor pfd = ParcelFileDescriptor.open(cacheFile, ParcelFileDescriptor.MODE_READ_ONLY);
                PdfRenderer renderer = new PdfRenderer(pfd);
                final int pageCount = renderer.getPageCount();
                final String baseSub = pageCount + (pageCount == 1 ? " page" : " pages");
                subTv.setText(baseSub + " · 100%");

                scrollView.setZoomChangeListener(scale -> {
                    int pct = Math.round(scale * 100f);
                    zoomLabelTv.setText(pct + "%");
                    subTv.setText(baseSub + " · " + pct + "%");
                });

                zoomOutBtn.setOnClickListener(v -> {
                    float cx = scrollView.getWidth() * 0.5f;
                    float cy = scrollView.getHeight() * 0.5f;
                    scrollView.setZoomScale(scrollView.getZoomScale() - 0.35f, cx, cy);
                });
                zoomInBtn.setOnClickListener(v -> {
                    float cx = scrollView.getWidth() * 0.5f;
                    float cy = scrollView.getHeight() * 0.5f;
                    scrollView.setZoomScale(scrollView.getZoomScale() + 0.35f, cx, cy);
                });
                zoomLabelTv.setOnClickListener(v -> {
                    scrollView.setZoomScale(1.0f, 0f, 0f);
                });

                for (int i = 0; i < pageCount; i++) {
                    PdfRenderer.Page page = renderer.openPage(i);
                    float aspect = (float) page.getHeight() / Math.max(1, page.getWidth());
                    int bmpW = targetWidth;
                    int bmpH = Math.max(1, Math.round(bmpW * aspect));
                    Bitmap bitmap = Bitmap.createBitmap(bmpW, bmpH, Bitmap.Config.ARGB_8888);
                    bitmap.eraseColor(Color.WHITE);
                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    page.close();

                    ImageView pageView = new ImageView(activity);
                    pageView.setAdjustViewBounds(true);
                    pageView.setScaleType(ImageView.ScaleType.FIT_CENTER);
                    pageView.setBackgroundColor(Color.WHITE);
                    pageView.setImageBitmap(bitmap);
                    LinearLayout.LayoutParams pvLp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    );
                    pvLp.bottomMargin = dp(activity, 10);
                    pageView.setLayoutParams(pvLp);
                    pagesContainer.addView(pageView);
                }
                renderer.close();
                pfd.close();

                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("fileName", safeName);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("In-app PDF preview failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveAndShareFile(PluginCall call) {
        String base64 = call.getString("base64", "");
        String fileName = call.getString("fileName", "GSTPulse-Return.pdf");
        String mimeType = call.getString("mimeType", "application/pdf");
        Boolean shareObj = call.getBoolean("share", false);
        boolean share = shareObj != null && shareObj;
        Boolean dlObj = call.getBoolean("saveToDownloads", false);
        boolean saveToDownloads = dlObj != null && dlObj;
        String title = call.getString("title", fileName);
        String subFolder = call.getString("subFolder", "");

        if (base64 == null || base64.isEmpty()) {
            call.reject("Missing base64 file payload");
            return;
        }
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            dispatchBinaryBytes(call, bytes, fileName, mimeType, share, saveToDownloads, title, subFolder);
        } catch (Exception e) {
            call.reject("Invalid base64 payload: " + e.getMessage());
        }
    }

    @PluginMethod
    public void createAndShareZip(PluginCall call) {
        JSArray entries = call.getArray("entries");
        String zipFileName = call.getString("zipFileName", "GSTPulse-Returns.zip");
        Boolean shareObj = call.getBoolean("share", true);
        boolean share = shareObj == null || shareObj;
        Boolean dlObj = call.getBoolean("saveToDownloads", !share);
        boolean saveToDownloads = dlObj != null && dlObj;
        String title = call.getString("title", zipFileName);
        final String subFolder = call.getString("subFolder", "");

        if (entries == null || entries.length() == 0) {
            call.reject("No files provided for ZIP archive");
            return;
        }
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            try (ZipOutputStream zos = new ZipOutputStream(baos)) {
                for (int i = 0; i < entries.length(); i++) {
                    JSONObject item = entries.getJSONObject(i);
                    String entryName = sanitizeFileName(item.optString("fileName", "doc_" + (i + 1) + ".pdf"));
                    String b64 = item.optString("base64", "");
                    if (b64.isEmpty()) continue;
                    byte[] data = Base64.decode(b64, Base64.DEFAULT);
                    ZipEntry ze = new ZipEntry(entryName);
                    zos.putNextEntry(ze);
                    zos.write(data);
                    zos.closeEntry();
                }
            }
            dispatchBinaryBytes(call, baos.toByteArray(), zipFileName, "application/zip", share, saveToDownloads, title, subFolder);
        } catch (Exception e) {
            call.reject("ZIP creation failed: " + e.getMessage());
        }
    }

    private void saveFileToPublicDownloads(Context context, File sourceFile, String fileName, String mimeType, String subFolder) {
        try {
            String cleanSub = sanitizeSubFolder(subFolder);
            String relPath = cleanSub.isEmpty() ? "GSTPulse" : ("GSTPulse/" + cleanSub);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + relPath);
                ContentResolver resolver = context.getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    try (InputStream is = new FileInputStream(sourceFile);
                         OutputStream os = resolver.openOutputStream(uri)) {
                        if (os != null) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = is.read(buf)) != -1) {
                                os.write(buf, 0, n);
                            }
                            os.flush();
                        }
                    }
                }
            } else {
                File dir = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    relPath
                );
                if (!dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                File out = new File(dir, fileName);
                try (InputStream is = new FileInputStream(sourceFile);
                     FileOutputStream fos = new FileOutputStream(out)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                    fos.flush();
                }
            }
        } catch (Exception ignored) {
            // Cache FileProvider copy still succeeds even if Downloads write is restricted
        }
    }

    private String getHeaderIgnoreCase(HttpURLConnection conn, String targetName) {
        if (conn == null || targetName == null) return null;
        Map<String, List<String>> hdrs = conn.getHeaderFields();
        if (hdrs == null) return null;
        for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(targetName)) {
                List<String> vals = e.getValue();
                if (vals != null && !vals.isEmpty()) {
                    return vals.get(0);
                }
            }
        }
        return null;
    }

    private void persistSetCookies(CookieManager cm, String url, HttpURLConnection conn) {
        if (cm == null || conn == null) return;
        Map<String, List<String>> hdrs = conn.getHeaderFields();
        if (hdrs == null) return;
        for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie") && e.getValue() != null) {
                for (String sc : e.getValue()) {
                    if (sc != null && !sc.trim().isEmpty()) {
                        cm.setCookie(url, sc);
                    }
                }
            }
        }
        cm.flush();
    }

    private final AtomicBoolean gstr1CancelRequested = new AtomicBoolean(false);

    private String resolveSystemUserAgent(Context context) {
        final AtomicReference<String> ref = new AtomicReference<>("");
        if (Looper.myLooper() == Looper.getMainLooper()) {
            try {
                String ua = WebSettings.getDefaultUserAgent(context);
                if (ua != null && !ua.trim().isEmpty()) return ua;
            } catch (Exception ignored) {}
        } else {
            final CountDownLatch latch = new CountDownLatch(1);
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    String ua = WebSettings.getDefaultUserAgent(context);
                    if (ua != null) ref.set(ua);
                } catch (Exception ignored) {
                } finally {
                    latch.countDown();
                }
            });
            try {
                latch.await(2, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {}
            String got = ref.get();
            if (got != null && !got.trim().isEmpty()) return got;
        }
        String fallback = System.getProperty("http.agent");
        return (fallback != null && !fallback.trim().isEmpty()) ? fallback : "Android";
    }

    private void drainQuietly(HttpURLConnection conn) {
        if (conn == null) return;
        try {
            InputStream es = conn.getErrorStream();
            if (es != null) {
                byte[] sink = new byte[1024];
                while (es.read(sink) != -1) {
                    // discard error body to free socket cleanly
                }
                es.close();
            }
        } catch (Exception ignored) {}
    }

    private void emitGstr1Progress(int current, int total, String rtnPrd, int fileNum, String status) {
        try {
            JSObject evt = new JSObject();
            evt.put("current", current);
            evt.put("total", total);
            evt.put("rtnPrd", rtnPrd);
            evt.put("fileNum", fileNum);
            evt.put("status", status);
            notifyListeners("gstr1DownloadProgress", evt);
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void cancelGstr1Download(PluginCall call) {
        gstr1CancelRequested.set(true);
        JSObject res = new JSObject();
        res.put("cancelled", true);
        call.resolve(res);
    }

    @PluginMethod
    public void downloadAndMergeGstr1Zips(PluginCall call) {
        final JSArray items = call.getArray("items");
        final String rtnTyp = call.getString("rtnTyp", "GSTR1");
        String zipFileName = sanitizeFileName(call.getString("zipFileName", "GSTR1_JSON_Bundle.zip"));
        if (!zipFileName.toLowerCase(Locale.ROOT).endsWith(".zip")) {
            zipFileName = zipFileName + ".zip";
        }
        final String finalZipName = zipFileName;
        Boolean shareObj = call.getBoolean("share", false);
        final boolean share = shareObj != null && shareObj;
        Boolean dlObj = call.getBoolean("saveToDownloads", !share);
        final boolean saveToDownloads = dlObj != null && dlObj;
        final String title = call.getString("title", finalZipName);
        final String subFolder = call.getString("subFolder", "");

        if (items == null || items.length() == 0) {
            call.reject("No GSTR-1 files selected for download.");
            return;
        }

        final Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        gstr1CancelRequested.set(false);
        final String systemUa = resolveSystemUserAgent(context);
        final int totalItems = items.length();

        Executors.newSingleThreadExecutor().execute(() -> {
            File exportDir = new File(context.getCacheDir(), "exports");
            if (!exportDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                exportDir.mkdirs();
            }
            cleanupOldTempExports(exportDir);
            File outFile = new File(exportDir, finalZipName);

            Set<String> usedEntryNames = new HashSet<>();
            JSArray failedArr = new JSArray();
            int filesMerged = 0;
            int jsonEntries = 0;
            boolean cancelled = false;

            CookieManager cm = CookieManager.getInstance();

            try (FileOutputStream fos = new FileOutputStream(outFile);
                 ZipOutputStream zos = new ZipOutputStream(fos)) {

                byte[] buf = new byte[16384];

                for (int i = 0; i < totalItems; i++) {
                    if (gstr1CancelRequested.get()) {
                        cancelled = true;
                        break;
                    }

                    JSONObject item = items.getJSONObject(i);
                    String rtnPrd = item.optString("rtnPrd", "").trim();
                    int fileNum = Math.max(1, item.optInt("fileNum", 1));
                    int totalParts = Math.max(1, item.optInt("totalParts", 1));
                    if (rtnPrd.isEmpty()) continue;

                    emitGstr1Progress(i + 1, totalItems, rtnPrd, fileNum, "Downloading " + rtnPrd + " (" + (i + 1) + "/" + totalItems + ")");

                    String hop1Url = "https://return.gst.gov.in/returns/auth/api/offline/download/url?rtn_prd="
                        + java.net.URLEncoder.encode(rtnPrd, "UTF-8")
                        + "&rtn_typ=" + java.net.URLEncoder.encode(rtnTyp, "UTF-8")
                        + "&file_num=" + fileNum;

                    boolean partSuccess = false;
                    Exception lastErr = null;

                    for (int attempt = 0; attempt < 2 && !partSuccess; attempt++) {
                        if (gstr1CancelRequested.get()) {
                            cancelled = true;
                            break;
                        }
                        if (attempt > 0) {
                            emitGstr1Progress(i + 1, totalItems, rtnPrd, fileNum, "Retrying " + rtnPrd + " after timeout...");
                            try {
                                Thread.sleep(2200);
                            } catch (InterruptedException ignored) {}
                        }

                        HttpURLConnection c1 = null;
                        HttpURLConnection c2 = null;
                        try {
                            String returnCookies = cm.getCookie("https://return.gst.gov.in");
                            c1 = (HttpURLConnection) new URL(hop1Url).openConnection();
                            c1.setRequestMethod("GET");
                            c1.setInstanceFollowRedirects(false);
                            c1.setConnectTimeout(15000);
                            c1.setReadTimeout(20000);
                            c1.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                            c1.setRequestProperty("Referer", "https://return.gst.gov.in/returns/auth/gstr/offlinedownload");
                            c1.setRequestProperty("User-Agent", systemUa);
                            if (returnCookies != null && !returnCookies.isEmpty()) {
                                c1.setRequestProperty("Cookie", returnCookies);
                            }

                            int code1 = c1.getResponseCode();
                            persistSetCookies(cm, "https://return.gst.gov.in", c1);

                            if (code1 == 401) {
                                drainQuietly(c1);
                                throw new Exception("AUTH_EXPIRED: Session expired (HTTP 401). Please log in again.");
                            }
                            if (code1 == 429 || code1 == 502 || code1 == 503 || code1 == 504) {
                                drainQuietly(c1);
                                throw new SocketTimeoutException("GST Portal busy (HTTP " + code1 + ")");
                            }
                            if (code1 != 301 && code1 != 302 && code1 != 303 && code1 != 307 && code1 != 308) {
                                drainQuietly(c1);
                                throw new Exception("Not available for download (HTTP " + code1 + "). Regenerate or refresh.");
                            }

                            String loc = getHeaderIgnoreCase(c1, "Location");
                            if (loc == null || loc.trim().isEmpty()) {
                                throw new Exception("Missing download redirect URL.");
                            }
                            loc = loc.trim();
                            URL hop2Url = new URL(loc);
                            String host2 = hop2Url.getHost() != null ? hop2Url.getHost().toLowerCase(Locale.ROOT) : "";
                            if (!"https".equalsIgnoreCase(hop2Url.getProtocol()) || (!host2.equals("gst.gov.in") && !host2.endsWith(".gst.gov.in"))) {
                                throw new Exception("Unexpected download host: " + host2);
                            }

                            // Hop 2: stream signed ZIP immediately from files.gst.gov.in without AuthToken cookies
                            c2 = (HttpURLConnection) hop2Url.openConnection();
                            c2.setRequestMethod("GET");
                            c2.setInstanceFollowRedirects(true);
                            c2.setConnectTimeout(15000);
                            c2.setReadTimeout(30000);
                            c2.setRequestProperty("Accept", "application/zip,application/octet-stream,*/*");
                            c2.setRequestProperty("Referer", "https://return.gst.gov.in/");
                            c2.setRequestProperty("User-Agent", systemUa);

                            int code2 = c2.getResponseCode();
                            if (code2 == 429 || code2 == 502 || code2 == 503 || code2 == 504) {
                                drainQuietly(c2);
                                throw new SocketTimeoutException("File server busy (HTTP " + code2 + ")");
                            }
                            if (code2 < 200 || code2 >= 300) {
                                drainQuietly(c2);
                                if (code2 == 410) {
                                    throw new Exception("Link expired (HTTP 410). Tap Refresh or Generate.");
                                }
                                throw new Exception("File server returned HTTP " + code2);
                            }

                            int extractedFromPart = 0;
                            try (InputStream rawIn = new BufferedInputStream(c2.getInputStream());
                                 ZipInputStream zis = new ZipInputStream(rawIn)) {
                                ZipEntry ze;
                                while ((ze = zis.getNextEntry()) != null) {
                                    if (gstr1CancelRequested.get()) {
                                        cancelled = true;
                                        break;
                                    }
                                    if (ze.isDirectory()) {
                                        zis.closeEntry();
                                        continue;
                                    }
                                    String rawEntryName = ze.getName() != null ? ze.getName() : "data.json";
                                    int slash = Math.max(rawEntryName.lastIndexOf('/'), rawEntryName.lastIndexOf('\\'));
                                    String baseName = sanitizeFileName(slash >= 0 ? rawEntryName.substring(slash + 1) : rawEntryName);
                                    if (baseName.isEmpty()) baseName = "data.json";

                                    String prefix = totalParts > 1 ? (rtnPrd + "_p" + fileNum + "_") : (rtnPrd + "_");
                                    String candidate = baseName.startsWith(rtnPrd) ? baseName : (prefix + baseName);
                                    String uniqueName = candidate;
                                    int dupIdx = 1;
                                    while (usedEntryNames.contains(uniqueName)) {
                                        int dot = candidate.lastIndexOf('.');
                                        if (dot > 0) {
                                            uniqueName = candidate.substring(0, dot) + "_" + dupIdx + candidate.substring(dot);
                                        } else {
                                            uniqueName = candidate + "_" + dupIdx;
                                        }
                                        dupIdx++;
                                    }
                                    usedEntryNames.add(uniqueName);

                                    zos.putNextEntry(new ZipEntry(uniqueName));
                                    int n;
                                    while ((n = zis.read(buf)) != -1) {
                                        if (gstr1CancelRequested.get()) {
                                            cancelled = true;
                                            break;
                                        }
                                        zos.write(buf, 0, n);
                                    }
                                    zos.closeEntry();
                                    zis.closeEntry();
                                    if (cancelled) break;
                                    extractedFromPart++;
                                    jsonEntries++;
                                }
                            }

                            if (cancelled) break;
                            if (extractedFromPart == 0) {
                                throw new Exception("Downloaded archive contained no files.");
                            }
                            filesMerged++;
                            partSuccess = true;
                        } catch (SocketTimeoutException toErr) {
                            lastErr = new Exception("Timed out contacting GST Portal (" + toErr.getMessage() + ")");
                        } catch (Exception itemErr) {
                            lastErr = itemErr;
                            if (itemErr.getMessage() != null && itemErr.getMessage().startsWith("AUTH_EXPIRED")) {
                                break;
                            }
                            break;
                        } finally {
                            if (c2 != null) c2.disconnect();
                            if (c1 != null) c1.disconnect();
                        }
                    }

                    if (cancelled) break;
                    if (!partSuccess && lastErr != null) {
                        JSObject errObj = new JSObject();
                        errObj.put("rtnPrd", rtnPrd);
                        errObj.put("fileNum", fileNum);
                        errObj.put("error", lastErr.getMessage() != null ? lastErr.getMessage() : "Download failed");
                        failedArr.put(errObj);
                        if (lastErr.getMessage() != null && lastErr.getMessage().startsWith("AUTH_EXPIRED")) {
                            break;
                        }
                    }
                    if (i < totalItems - 1 && !gstr1CancelRequested.get()) {
                        try {
                            Thread.sleep(650);
                        } catch (InterruptedException ignored) {}
                    }
                }
                zos.flush();
            } catch (Exception fatal) {
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                call.reject("ZIP merge failed: " + fatal.getMessage());
                return;
            }

            if (cancelled && jsonEntries == 0) {
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                call.reject("Download cancelled.");
                return;
            }

            if (jsonEntries == 0) {
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                String firstErr = "No GSTR-1 JSON files could be downloaded.";
                try {
                    if (failedArr.length() > 0) {
                        JSONObject fo = failedArr.getJSONObject(0);
                        firstErr = fo.optString("rtnPrd") + ": " + fo.optString("error");
                    }
                } catch (Exception ignored) {}
                call.reject(firstErr);
                return;
            }

            try {
                if (saveToDownloads) {
                    saveFileToPublicDownloads(context, outFile, finalZipName, "application/zip", subFolder);
                }
                boolean shared = false;
                if (share) {
                    Uri contentUri = FileProvider.getUriForFile(
                        context,
                        context.getPackageName() + ".fileprovider",
                        outFile
                    );
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType("application/zip");
                    sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                    sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
                    sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(sendIntent, title);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(chooser);
                    shared = true;
                }

                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("fileName", finalZipName);
                res.put("filesMerged", filesMerged);
                res.put("jsonCount", jsonEntries);
                res.put("cancelled", cancelled);
                res.put("failed", failedArr);
                res.put("savedToDownloads", saveToDownloads);
                res.put("shared", shared);
                call.resolve(res);
            } catch (Exception dispatchErr) {
                call.reject("Saved archive failed to open/share: " + dispatchErr.getMessage());
            }
        });
    }
}
