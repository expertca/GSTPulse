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

  async function cacheSessionToken(gstin) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return false;
    setLastSessionGstin(cleanGstin);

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
    return false;
  }

  async function restoreCachedSessionToken(gstin) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return false;

    const plugin = getVaultPlugin();
    if (!GSTHttp.isNativeCapacitor() || !plugin || typeof plugin.setAuthTokenCookie !== 'function') {
      return false;
    }

    try {
      const raw = await getRawSecret(sessionKeyFor(cleanGstin));
      if (!raw) return false;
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
      return true;
    } catch {
      return false;
    }
  }

  async function clearSessionToken(gstin) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return;
    if (getLastSessionGstin() === cleanGstin) {
      setLastSessionGstin('');
    }
    await removeRawSecret(sessionKeyFor(cleanGstin));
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

  const DEV_PHONE_BACKUP_KEY = 'gstpulse_dev_phone_backup';
  const DEV_PHONE_FOLDER_KEY = 'gstpulse_dev_phone_folder';

  async function pickBackupFolder() {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.pickBackupFolder === 'function') {
      return plugin.pickBackupFolder();
    }
    try {
      localStorage.setItem(DEV_PHONE_FOLDER_KEY, 'Documents/GSTPulse');
      const existing = localStorage.getItem(DEV_PHONE_BACKUP_KEY);
      let lastModified = 0;
      if (existing) {
        try {
          const parsed = JSON.parse(existing);
          lastModified = parsed && parsed.exportedAt ? Date.parse(parsed.exportedAt) || Date.now() : Date.now();
        } catch {}
      }
      return {
        selected: true,
        folderName: 'Documents/GSTPulse',
        hasExistingBackup: Boolean(existing),
        lastModified,
      };
    } catch {
      return { cancelled: true };
    }
  }

  async function getPhoneBackupStatus() {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.getPhoneBackupStatus === 'function') {
      return plugin.getPhoneBackupStatus();
    }
    try {
      const folderName = localStorage.getItem(DEV_PHONE_FOLDER_KEY) || '';
      const raw = localStorage.getItem(DEV_PHONE_BACKUP_KEY) || '';
      let lastModified = 0;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          lastModified = parsed && parsed.exportedAt ? Date.parse(parsed.exportedAt) || 0 : 0;
        } catch {}
      }
      return {
        hasFolder: Boolean(folderName),
        folderName,
        hasBackup: Boolean(raw),
        lastModified,
        sizeBytes: raw.length,
      };
    } catch {
      return { hasFolder: false, hasBackup: false };
    }
  }

  async function writePhoneBackup(jsonStr, fileName = 'gstpulse-auto-backup.json') {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.writePhoneBackup === 'function') {
      return plugin.writePhoneBackup({ json: String(jsonStr), fileName });
    }
    const folderName = localStorage.getItem(DEV_PHONE_FOLDER_KEY) || '';
    if (!folderName) {
      throw new Error('NO_BACKUP_FOLDER');
    }
    localStorage.setItem(DEV_PHONE_BACKUP_KEY, String(jsonStr));
    return { saved: true, folderName, savedAt: Date.now() };
  }

  async function readPhoneBackup(fileName = 'gstpulse-auto-backup.json') {
    const plugin = getVaultPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.readPhoneBackup === 'function') {
      return plugin.readPhoneBackup({ fileName });
    }
    const folderName = localStorage.getItem(DEV_PHONE_FOLDER_KEY) || '';
    if (!folderName) {
      return { found: false, needsFolder: true };
    }
    const raw = localStorage.getItem(DEV_PHONE_BACKUP_KEY) || '';
    if (!raw) {
      return { found: false, needsFolder: false, folderName };
    }
    let lastModified = 0;
    try {
      const parsed = JSON.parse(raw);
      lastModified = parsed && parsed.exportedAt ? Date.parse(parsed.exportedAt) || 0 : 0;
    } catch {}
    return { found: true, json: raw, folderName, lastModified };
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
      const res = await plugin.encryptWithPassphrase({ plainText: String(plainText), passphrase: String(passphrase) });
      return res && res.blob ? String(res.blob) : '';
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
      const res = await plugin.decryptWithPassphrase({ blob: String(blob), passphrase: String(passphrase) });
      return res && res.plainText ? String(res.plainText) : '';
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
    if (!pin) return '';
    const map = {};
    for (const g of gstinList || []) {
      const pwd = await getPassword(g);
      if (pwd) map[String(g).toUpperCase()] = pwd;
    }
    if (Object.keys(map).length === 0) return '';
    return encryptWithPassphrase(JSON.stringify(map), pin);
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

  global.GSTVault = {
    authenticateUser,
    savePassword,
    getPassword,
    removePassword,
    getLastSessionGstin,
    setLastSessionGstin,
    cacheSessionToken,
    restoreCachedSessionToken,
    clearSessionToken,
    openPortalWebView,
    pickBackupFolder,
    getPhoneBackupStatus,
    writePhoneBackup,
    readPhoneBackup,
    saveVaultPassphrase,
    getVaultPassphrase,
    exportEncryptedVaultBlob,
    importEncryptedVaultBlob,
  };
})(window);
