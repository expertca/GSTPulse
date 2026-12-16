(function (global) {
  'use strict';

  const LAST_SESSION_KEY = 'gstpulse_last_session_gstin';
  const SESSION_TTL_MS = 25 * 60 * 1000; // 25 minutes

  function getVaultPlugin() {
    return (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTVault) || null;
  }

  function secretKeyFor(gstin) {
    return `gst_pwd_${String(gstin || '').trim().toUpperCase()}`;
  }

  function sessionKeyFor(gstin) {
    return `gst_sess_${String(gstin || '').trim().toUpperCase()}`;
  }

  async function saveRawSecret(key, value) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.saveSecret === 'function') {
      await plugin.saveSecret({ key, value: String(value) });
      return true;
    }
    try {
      localStorage.setItem(`gstpulse_dev_${key}`, btoa(unescape(encodeURIComponent(String(value)))));
    } catch {
      // ignore
    }
    return true;
  }

  async function getRawSecret(key) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.getSecret === 'function') {
      const res = await plugin.getSecret({ key });
      return res && res.value ? String(res.value) : null;
    }
    try {
      const raw = localStorage.getItem(`gstpulse_dev_${key}`);
      return raw ? decodeURIComponent(escape(atob(raw))) : null;
    } catch {
      return null;
    }
  }

  async function removeRawSecret(key) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.removeSecret === 'function') {
      await plugin.removeSecret({ key });
      return true;
    }
    try {
      localStorage.removeItem(`gstpulse_dev_${key}`);
    } catch {
      // ignore
    }
    return true;
  }

  async function authenticateUser(reasonText) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.authenticate === 'function') {
      const res = await plugin.authenticate({
        title: 'GSTPulse Security',
        subtitle: reasonText || 'Verify fingerprint, face, or device PIN',
      });
      return Boolean(res && res.verified);
    }
    return GSTUI.confirmDialog({
      title: 'Verify Device Lock',
      message: reasonText || 'Confirm access to GST portal credentials.',
      confirmText: 'Unlock',
    });
  }

  async function savePassword(gstin, password) {
    return saveRawSecret(secretKeyFor(gstin), password);
  }

  async function getPassword(gstin) {
    return getRawSecret(secretKeyFor(gstin));
  }

  async function removePassword(gstin) {
    await removeRawSecret(secretKeyFor(gstin));
    await clearSessionToken(gstin);
    return true;
  }

  const SESSION_INDEX_KEY = 'gstpulse_session_index_v1';

  function readSessionIndex() {
    try {
      const raw = localStorage.getItem(SESSION_INDEX_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeSessionIndex(mapObj) {
    try {
      localStorage.setItem(SESSION_INDEX_KEY, JSON.stringify(mapObj || {}));
    } catch {
      // ignore
    }
  }

  function getCachedSessionsList() {
    const map = readSessionIndex();
    const now = Date.now();
    const valid = [];
    let dirty = false;
    for (const [g, info] of Object.entries(map)) {
      if (!info || now - Number(info.savedAt || 0) > SESSION_TTL_MS) {
        delete map[g];
        dirty = true;
      } else {
        valid.push(info);
      }
    }
    if (dirty) writeSessionIndex(map);
    valid.sort((a, b) => Number(b.savedAt || 0) - Number(a.savedAt || 0));
    return valid;
  }

  function getLastSessionGstin() {
    try {
      return String(localStorage.getItem(LAST_SESSION_KEY) || '').trim().toUpperCase();
    } catch {
      return '';
    }
  }

  function setLastSessionGstin(gstin) {
    try {
      if (gstin) localStorage.setItem(LAST_SESSION_KEY, String(gstin).trim().toUpperCase());
      else localStorage.removeItem(LAST_SESSION_KEY);
    } catch {
      // ignore
    }
  }

  async function cacheSessionToken(gstin, meta = {}) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return false;
    setLastSessionGstin(cleanGstin);

    const map = readSessionIndex();
    const prev = map[cleanGstin] || {};
    map[cleanGstin] = {
      gstin: cleanGstin,
      bname: String(meta.bname || prev.bname || '').trim(),
      Llogin: String(meta.Llogin || prev.Llogin || new Date().toLocaleString('en-IN')),
      savedAt: Date.now(),
    };
    writeSessionIndex(map);

    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.getAuthTokenCookie === 'function') {
      try {
        const res = await plugin.getAuthTokenCookie();
        if (res && res.token) {
          const payload = JSON.stringify({
            token: String(res.token),
            gstin: cleanGstin,
            savedAt: Date.now(),
          });
          await saveRawSecret(sessionKeyFor(cleanGstin), payload);
          return true;
        }
      } catch {
        // non-blocking
      }
    }
    return true;
  }

  async function restoreCachedSessionToken(gstin) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return false;

    const plugin = getVaultPlugin();
    if (!GSTHttp.isNativeCapacitor() || !plugin || typeof plugin.setAuthTokenCookie !== 'function') {
      const idx = readSessionIndex();
      return Boolean(idx[cleanGstin] && Date.now() - Number(idx[cleanGstin].savedAt || 0) <= SESSION_TTL_MS);
    }

    try {
      const raw = await getRawSecret(sessionKeyFor(cleanGstin));
      if (!raw) {
        const map = readSessionIndex();
        if (map[cleanGstin]) {
          delete map[cleanGstin];
          writeSessionIndex(map);
        }
        return false;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.token || parsed.gstin !== cleanGstin) {
        await clearSessionToken(cleanGstin);
        return false;
      }
      if (Date.now() - Number(parsed.savedAt || 0) > SESSION_TTL_MS) {
        await clearSessionToken(cleanGstin);
        return false;
      }
      await plugin.setAuthTokenCookie({ token: parsed.token });
      setLastSessionGstin(cleanGstin);
      return true;
    } catch {
      return false;
    }
  }

  async function clearAuthTokenCookie() {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.clearAuthTokenCookie === 'function') {
      try {
        await plugin.clearAuthTokenCookie();
      } catch {}
    }
  }

  async function clearSessionToken(gstin) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return;
    const map = readSessionIndex();
    delete map[cleanGstin];
    writeSessionIndex(map);

    if (getLastSessionGstin() === cleanGstin) {
      const remaining = getCachedSessionsList();
      setLastSessionGstin(remaining.length > 0 ? remaining[0].gstin : '');
    }
    await removeRawSecret(sessionKeyFor(cleanGstin));
  }

  async function clearAllSessionTokens() {
    const map = readSessionIndex();
    for (const g of Object.keys(map)) {
      await removeRawSecret(sessionKeyFor(g));
    }
    writeSessionIndex({});
    setLastSessionGstin('');
    await clearAuthTokenCookie();
  }

  async function openPortalWebView(url, title) {
    const targetUrl = url || GSTConfig.ENDPOINTS.PORTAL_DASHBOARD;
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.openPortalWebView === 'function') {
      return plugin.openPortalWebView({
        url: targetUrl,
        title: title || 'GST Portal',
      });
    }
    window.open(targetUrl, '_blank', 'noopener');
    return { closed: true };
  }

  async function openExternalBrowser(url) {
    const targetUrl = url || 'https://www.gst.gov.in/';
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.openExternalBrowser === 'function') {
      try {
        return await plugin.openExternalBrowser({ url: targetUrl });
      } catch {}
    }
    window.open(targetUrl, '_blank', 'noopener');
    return { opened: true };
  }

  const DEV_PHONE_BACKUP_KEY = 'gstpulse_dev_phone_backup';
  const FIXED_BACKUP_FOLDER = 'Download/GSTPulse';

  async function pickBackupFolder() {
    return {
      selected: true,
      folderName: FIXED_BACKUP_FOLDER,
      hasExistingBackup: false,
      lastModified: 0,
    };
  }

  async function getPhoneBackupStatus() {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.getPhoneBackupStatus === 'function') {
      try {
        return await plugin.getPhoneBackupStatus();
      } catch {}
    }
    try {
      const raw = localStorage.getItem(DEV_PHONE_BACKUP_KEY) || '';
      let lastModified = 0;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          lastModified = parsed && parsed.exportedAt ? Date.parse(parsed.exportedAt) || 0 : 0;
        } catch {}
      }
      return {
        hasFolder: true,
        folderName: FIXED_BACKUP_FOLDER,
        hasBackup: Boolean(raw),
        lastModified,
        sizeBytes: raw.length,
      };
    } catch {
      return { hasFolder: true, folderName: FIXED_BACKUP_FOLDER, hasBackup: false };
    }
  }

  async function writePhoneBackup(jsonStr, fileName = 'gstpulse-auto-backup.GSTPulse') {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.writePhoneBackup === 'function') {
      return plugin.writePhoneBackup({ json: String(jsonStr), fileName });
    }
    localStorage.setItem(DEV_PHONE_BACKUP_KEY, String(jsonStr));
    return { saved: true, folderName: FIXED_BACKUP_FOLDER, savedAt: Date.now() };
  }

  async function readPhoneBackup(fileName = 'gstpulse-auto-backup.GSTPulse') {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.readPhoneBackup === 'function') {
      return plugin.readPhoneBackup({ fileName });
    }
    const raw = localStorage.getItem(DEV_PHONE_BACKUP_KEY) || '';
    if (!raw) {
      return { found: false, folderName: FIXED_BACKUP_FOLDER };
    }
    let lastModified = 0;
    try {
      const parsed = JSON.parse(raw);
      lastModified = parsed && parsed.exportedAt ? Date.parse(parsed.exportedAt) || 0 : 0;
    } catch {}
    return { found: true, json: raw, folderName: FIXED_BACKUP_FOLDER, lastModified };
  }

  const VAULT_PASSPHRASE_KEY = 'gst_vault_backup_pin';

  async function saveVaultPassphrase(pin) {
    if (!pin) {
      await removeRawSecret(VAULT_PASSPHRASE_KEY);
      return true;
    }
    return saveRawSecret(VAULT_PASSPHRASE_KEY, String(pin));
  }

  async function getVaultPassphrase() {
    return getRawSecret(VAULT_PASSPHRASE_KEY);
  }

  async function encryptWithPassphrase(plainText, passphrase) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.encryptWithPassphrase === 'function') {
      try {
        const res = await plugin.encryptWithPassphrase({ plainText: String(plainText), passphrase: String(passphrase) });
        if (res && res.blob) return String(res.blob);
      } catch {
        // Fall through to WebCrypto PBKDF2 + AES-256-GCM
      }
    }
    // WebCrypto PBKDF2 + AES-GCM fallback for browser dev
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 65536, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plainText)));
    const toB64 = (u8) => btoa(String.fromCharCode(...u8));
    return `${toB64(salt)}:${toB64(iv)}:${toB64(new Uint8Array(cipherBuf))}`;
  }

  async function decryptWithPassphrase(blob, passphrase) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.decryptWithPassphrase === 'function') {
      try {
        const res = await plugin.decryptWithPassphrase({ blob: String(blob), passphrase: String(passphrase) });
        if (res && res.plainText) return String(res.plainText);
      } catch (err) {
        if (err && /Wrong Vault Passphrase/i.test(String(err.message || ''))) {
          throw err;
        }
        // Fall through to WebCrypto PBKDF2 + AES-256-GCM
      }
    }
    const parts = String(blob || '').split(':');
    if (parts.length !== 3) throw new Error('Malformed vault blob');
    const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const salt = fromB64(parts[0]);
    const iv = fromB64(parts[1]);
    const cipherBytes = fromB64(parts[2]);
    const enc = new TextEncoder();
    const keyMat = await crypto.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 65536, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return new TextDecoder().decode(plainBuf);
  }

  async function exportEncryptedVaultBlob(gstinList) {
    const pin = await getVaultPassphrase();
    if (!pin) return { blob: '', count: 0 };
    const map = {};
    for (const g of gstinList || []) {
      const pwd = await getPassword(g);
      if (pwd) map[String(g).toUpperCase()] = pwd;
    }
    const keys = Object.keys(map);
    if (keys.length === 0) return { blob: '', count: 0 };
    const blob = await encryptWithPassphrase(JSON.stringify(map), pin);
    return { blob, count: keys.length };
  }

  async function importEncryptedVaultBlob(blob, passphrase) {
    if (!blob) return 0;
    const plain = await decryptWithPassphrase(blob, passphrase);
    const map = JSON.parse(plain);
    let count = 0;
    for (const [gstin, pwd] of Object.entries(map || {})) {
      if (gstin && pwd) {
        await savePassword(gstin, String(pwd));
        count++;
      }
    }
    await saveVaultPassphrase(passphrase);
    return count;
  }

  async function requestNotificationPermission() {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.requestNotificationPermission === 'function') {
      try {
        return await plugin.requestNotificationPermission();
      } catch {}
    }
    return { granted: true };
  }

  async function syncDueNotifications(enabled, items) {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.syncDueNotifications === 'function') {
      try {
        return await plugin.syncDueNotifications({
          enabled: Boolean(enabled),
          items: Array.isArray(items) ? items : [],
        });
      } catch {}
    }
    return { scheduled: 0 };
  }

  global.GSTVault = {
    authenticateUser,
    savePassword,
    getPassword,
    removePassword,
    getCachedSessionsList,
    getLastSessionGstin,
    setLastSessionGstin,
    cacheSessionToken,
    restoreCachedSessionToken,
    clearSessionToken,
    clearAllSessionTokens,
    clearAuthTokenCookie,
    openPortalWebView,
    openExternalBrowser,
    pickBackupFolder,
    getPhoneBackupStatus,
    writePhoneBackup,
    readPhoneBackup,
    saveVaultPassphrase,
    getVaultPassphrase,
    exportEncryptedVaultBlob,
    importEncryptedVaultBlob,
    requestNotificationPermission,
    syncDueNotifications,
  };
})(window);
