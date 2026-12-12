package com.gstpulse.tracker;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Locale;
import java.util.zip.ZipEntry;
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

    private void saveToPublicDownloads(Context context, byte[] bytes, String fileName, String mimeType) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GSTPulse");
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
                    "GSTPulse"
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
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            String safeName = sanitizeFileName(fileName);
            if (saveToDownloads) {
                saveToPublicDownloads(context, bytes, safeName, mimeType);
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

        if (base64 == null || base64.isEmpty()) {
            call.reject("Missing base64 file payload");
            return;
        }
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            dispatchBinaryBytes(call, bytes, fileName, mimeType, share, saveToDownloads, title);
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
            dispatchBinaryBytes(call, baos.toByteArray(), zipFileName, "application/zip", share, saveToDownloads, title);
        } catch (Exception e) {
            call.reject("ZIP creation failed: " + e.getMessage());
        }
    }
}
