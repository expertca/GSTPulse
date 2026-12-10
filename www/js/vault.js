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
  };
})(window);
