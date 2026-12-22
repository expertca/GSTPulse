(function (global) {
  'use strict';

  let activeCaptchaToken = '';

  function isNativeCapacitor() {
    return Boolean(
      global.Capacitor &&
        typeof global.Capacitor.isNativePlatform === 'function' &&
        global.Capacitor.isNativePlatform()
    );
  }

  function isLocalBrowserDev() {
    if (isNativeCapacitor()) return false;
    const h = (global.location && global.location.hostname) || '';
    return h === 'localhost' || h === '127.0.0.1' || h === '';
  }

  function getPlugins() {
    return (global.Capacitor && global.Capacitor.Plugins) || {};
  }

  function resolveEffectiveMode(settings) {
    if (isNativeCapacitor()) return 'capacitor';
    const mode = (settings && settings.transportMode) || 'auto';
    if (mode === 'auto') {
      return isLocalBrowserDev() ? 'proxy' : 'demo';
    }
    return mode;
  }

  function sanitizeProxyBase(url) {
    const raw = String(url || 'http://127.0.0.1:8787').trim();
    return raw.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
  }

  function getRemoteHost(hostType) {
    if (hostType === 'www') return GSTConfig.ENDPOINTS.WWW_BASE;
    if (hostType === 'public') return GSTConfig.ENDPOINTS.PUBLIC_BASE;
    if (hostType === 'return') return GSTConfig.ENDPOINTS.RETURN_BASE;
    if (hostType === 'payment') return GSTConfig.ENDPOINTS.PAYMENT_BASE;
    if (hostType === 'gstr2b') return GSTConfig.ENDPOINTS.GSTR2B_BASE;
    return GSTConfig.ENDPOINTS.SERVICES_BASE;
  }

  function buildTargetUrl(hostType, pathWithQuery, settings) {
    const mode = resolveEffectiveMode(settings);
    const remoteOrigin = getRemoteHost(hostType);
    if (mode === 'capacitor') {
      return remoteOrigin + pathWithQuery;
    }
    const base = sanitizeProxyBase(settings.proxyBaseUrl);
    return `${base}${pathWithQuery}`;
  }

  function getHeaderCaseInsensitive(headersObj, name) {
    if (!headersObj || typeof headersObj !== 'object') return '';
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headersObj)) {
      if (k.toLowerCase() === target) {
        return Array.isArray(v) ? v.join('; ') : String(v ?? '');
      }
    }
    return '';
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(
        url,
        ctrl ? Object.assign({}, options, { signal: ctrl.signal }) : options
      );
    } catch (err) {
      if (err && err.name === 'AbortError') {
        const toErr = new Error('GST portal timed out. Please retry in a moment.');
        toErr.isTimeout = true;
        toErr.status = 504;
        throw toErr;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function buildHttpError(status, json, fallbackMsg) {
    const rawSnippet = json && json.raw ? String(json.raw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    const st = Number(status || 0);
    const isTimeout = st === 408 || st === 504;
    const isRateLimit = st === 429;
    const isServerBusy = st === 502 || st === 503 || st === 504;
    const isAuthExpired = st === 401;
    let msg = fallbackMsg || '';
    if (isTimeout) {
      msg = `GST Portal timed out (HTTP ${st}). Please retry in a moment.`;
    } else if (isRateLimit) {
      msg = 'GST Portal rate-limited requests (HTTP 429). Please slow down and retry.';
    } else if (isAuthExpired) {
      msg = 'GST Portal session expired (HTTP 401). Please log in again.';
    } else if (isServerBusy) {
      msg = `GST Portal is temporarily busy (HTTP ${st}). Please retry.`;
    } else {
      msg =
        (json && (json.error && typeof json.error === 'object' ? json.error.message : json.error)) ||
        (json && (json.message || json.detail)) ||
        (rawSnippet ? `HTTP ${st}: ${rawSnippet}` : `HTTP ${st}`);
    }
    const err = new Error(msg);
    err.status = st;
    err.isTimeout = isTimeout;
    err.isRateLimit = isRateLimit;
    err.isServerBusy = isServerBusy;
    err.isAuthExpired = isAuthExpired;
    err.payload = json;
    return err;
  }

  function looksLikeHtmlLoginPage(path, json) {
    if (!json || typeof json.raw !== 'string') return false;
    if (!/\/auth\//i.test(String(path || ''))) return false;
    const low = json.raw.toLowerCase();
    return low.includes('<html') && (low.includes('login') || low.includes('session') || low.includes('sign in') || low.includes('access denied'));
  }

  async function requestJson({
    hostType = 'services',
    path,
    method = 'GET',
    body = null,
    useCaptchaCookie = false,
    extraHeaders = {},
    timeoutMs: customTimeoutMs = 0,
    settings,
  }) {
    const mode = resolveEffectiveMode(settings);
    if (mode === 'demo') {
      return { ok: false, isDemo: true, status: 0, data: null };
    }

    const url = buildTargetUrl(hostType, path, settings);
    const remoteOrigin = getRemoteHost(hostType);
    const strictReferer = hostType === 'public' || hostType === 'www' ? 'https://www.gst.gov.in/' : remoteOrigin;

    const headers = Object.assign(
      {
        Accept: 'application/json, text/plain, */*',
        Referer: strictReferer,
      },
      extraHeaders
    );

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json;charset=UTF-8';
      headers['Origin'] = hostType === 'public' ? 'https://www.gst.gov.in' : remoteOrigin;
    }

    const timeoutMs = Number(customTimeoutMs) > 0 ? Number(customTimeoutMs) : (hostType === 'public' ? 26000 : 18000);
    const plugins = getPlugins();

    // Direct native bridge call on Android: bypasses WebView _capacitor_http_interceptor_
    // so exact Referer, Origin, and cross-subdomain AuthToken cookies are preserved.
    if (mode === 'capacitor' && plugins.CapacitorHttp && typeof plugins.CapacitorHttp.request === 'function') {
      let nativeRes;
      try {
        nativeRes = await plugins.CapacitorHttp.request({
          url,
          method,
          headers,
          data: method === 'POST' && body !== null ? body : undefined,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs,
          responseType: 'text',
        });
      } catch (err) {
        const msg = (err && err.message) || 'Network request failed';
        const isTimeout = /timeout|timed out|sockettimeout|abort/i.test(msg);
        const netErr = new Error(isTimeout ? 'GST Portal timed out. Please retry in a moment.' : msg);
        netErr.isTimeout = isTimeout;
        netErr.status = isTimeout ? 504 : 0;
        throw netErr;
      }

      const status = Number(nativeRes.status || 0);
      const rawData = nativeRes.data;
      let json = null;

      if (rawData !== null && typeof rawData === 'object') {
        json = rawData;
      } else {
        const text = String(rawData ?? '');
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = { raw: text };
        }
      }

      if (status < 200 || status >= 300) {
        throw buildHttpError(status, json);
      }

      if (looksLikeHtmlLoginPage(path, json)) {
        const authErr = new Error('GST Portal session expired or redirected to login. Please sign in again.');
        authErr.status = 401;
        authErr.isAuthExpired = true;
        throw authErr;
      }

      return { ok: true, status, data: json };
    }

    // Local Windows Proxy / Browser Dev fallback
    headers['X-Target-Host'] = new URL(remoteOrigin).hostname;
    if (useCaptchaCookie && activeCaptchaToken) {
      headers['X-GST-Captcha-Token'] = activeCaptchaToken;
    }

    const res = await fetchWithTimeout(
      url,
      {
        method,
        headers,
        body: method === 'POST' && body !== null ? JSON.stringify(body) : undefined,
        credentials: 'omit',
      },
      timeoutMs
    );

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }

    if (!res.ok) {
      throw buildHttpError(res.status, json);
    }

    if (looksLikeHtmlLoginPage(path, json)) {
      const authErr = new Error('GST Portal session expired or redirected to login. Please sign in again.');
      authErr.status = 401;
      authErr.isAuthExpired = true;
      throw authErr;
    }

    return { ok: true, status: res.status, data: json };
  }

  async function requestCaptchaImage(settings) {
    const mode = resolveEffectiveMode(settings);
    if (mode === 'demo') {
      const svg = encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="172" height="54"><rect width="100%" height="100%" fill="#f1f5f9"/><text x="50%" y="56%" dominant-baseline="middle" text-anchor="middle" font-family="monospace" font-size="22" font-weight="700" fill="#1e3a8a" letter-spacing="5">482915</text></svg>`
      );
      activeCaptchaToken = 'CaptchaCookie=DEMO_TOKEN';
      return { dataUrl: `data:image/svg+xml;charset=utf-8,${svg}`, token: activeCaptchaToken };
    }

    const rnd = Math.random().toString();
    const path = `${GSTConfig.ENDPOINTS.CAPTCHA}?rnd=${rnd}`;
    const url = buildTargetUrl('services', path, settings);
    const plugins = getPlugins();

    if (mode === 'capacitor' && plugins.CapacitorHttp && typeof plugins.CapacitorHttp.request === 'function') {
      const nativeRes = await plugins.CapacitorHttp.request({
        url,
        method: 'GET',
        headers: {
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          Referer: GSTConfig.ENDPOINTS.SERVICES_BASE,
        },
        connectTimeout: 16000,
        readTimeout: 16000,
        responseType: 'blob',
      });

      const status = Number(nativeRes.status || 0);
      if (status < 200 || status >= 300) {
        throw new Error(`Captcha load failed (HTTP ${status})`);
      }

      const ct = getHeaderCaseInsensitive(nativeRes.headers, 'content-type').split(';')[0].trim() || 'image/png';
      const rawB64 = String(nativeRes.data || '').trim();
      const dataUrl = rawB64.startsWith('data:') ? rawB64 : `data:${ct};base64,${rawB64}`;
      return { dataUrl, token: '' };
    }

    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: { Referer: GSTConfig.ENDPOINTS.SERVICES_BASE },
        credentials: 'omit',
      },
      16000
    );

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Captcha load failed (HTTP ${res.status}): ${txt.slice(0, 120)}`);
    }

    const token = res.headers.get('X-GST-Captcha-Token') || '';
    if (token) activeCaptchaToken = token;

    const blob = await res.blob();
    const dataUrl = await blobToDataUrl(blob);
    return { dataUrl, token: activeCaptchaToken };
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function copyText(text) {
    const plugins = getPlugins();
    try {
      if (isNativeCapacitor() && plugins.Clipboard) {
        await plugins.Clipboard.write({ string: String(text) });
        return true;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text));
        return true;
      }
    } catch {
      // fallback
    }
    const ta = document.createElement('textarea');
    ta.value = String(text);
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  }

  function uint8ToBase64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function exportFile(filename, content, mimeType, options) {
    const plugins = getPlugins();
    const isBackupFile = /\.gstpulse$/i.test(String(filename || '').trim());
    if (!isBackupFile && isNativeCapacitor() && plugins.GSTPremium && typeof plugins.GSTPremium.saveAndShareFile === 'function') {
      try {
        const opts = options && typeof options === 'object' ? options : null;
        const share = opts ? Boolean(opts.share) : true;
        const saveToDownloads = opts && opts.saveToDownloads !== undefined ? Boolean(opts.saveToDownloads) : true;
        const openAfterSave = opts ? Boolean(opts.openAfterSave) : false;
        const bytes = new TextEncoder().encode(String(content ?? ''));
        return await plugins.GSTPremium.saveAndShareFile({
          base64: uint8ToBase64(bytes),
          fileName: filename,
          mimeType: mimeType || 'text/plain;charset=utf-8',
          share,
          saveToDownloads,
          openAfterSave,
          title: filename,
        });
      } catch (err) {
        console.error('Native GSTPremium export failed:', err);
      }
    }
    if (isNativeCapacitor() && plugins.Filesystem && plugins.Share) {
      try {
        const writeRes = await plugins.Filesystem.writeFile({
          path: filename,
          data: content,
          directory: 'CACHE',
          encoding: 'utf8',
        });
        await plugins.Share.share({
          title: filename,
          url: writeRes.uri,
          dialogTitle: `Share ${filename}`,
        });
        return { saved: true, fileName: filename, savedLocation: 'Temp Cache' };
      } catch (err) {
        console.error('Native share export failed:', err);
      }
    }
    const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, fileName: filename, savedLocation: 'Browser Downloads' };
  }

  async function exportBinaryFile(filename, uint8Array, mimeType, shareMode) {
    const plugins = getPlugins();
    const isShare = Boolean(shareMode);
    if (isNativeCapacitor() && plugins.GSTPremium && typeof plugins.GSTPremium.saveAndShareFile === 'function') {
      try {
        return await plugins.GSTPremium.saveAndShareFile({
          base64: uint8ToBase64(uint8Array),
          fileName: filename,
          mimeType: mimeType || 'application/octet-stream',
          share: isShare,
          saveToDownloads: !isShare,
          openAfterSave: false,
          title: filename,
        });
      } catch (err) {
        console.error('Native GSTPremium binary export failed:', err);
      }
    }
    if (isNativeCapacitor() && isShare && plugins.Filesystem && plugins.Share) {
      try {
        const writeRes = await plugins.Filesystem.writeFile({
          path: filename,
          data: uint8ToBase64(uint8Array),
          directory: 'CACHE',
        });
        await plugins.Share.share({
          title: filename,
          url: writeRes.uri,
          dialogTitle: `Share ${filename}`,
        });
        return { saved: true, fileName: filename, savedLocation: 'Temp Cache' };
      } catch (err) {
        console.error('Native binary share fallback failed:', err);
      }
    }
    const blob = new Blob([uint8Array], { type: mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, fileName: filename, savedLocation: 'Browser Downloads' };
  }

  function isDarkThemeActive(themeMode) {
    const mode = String(themeMode || 'system').toLowerCase();
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return Boolean(
      typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  }

  async function applyThemeChrome(themeMode) {
    const mode = String(themeMode || 'system').toLowerCase();
    try {
      localStorage.setItem('gstpulse_theme_mode', mode);
    } catch {}

    const dark = isDarkThemeActive(mode);
    if (typeof document !== 'undefined' && document.documentElement) {
      if (dark) {
        document.documentElement.setAttribute('data-theme', 'dark');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
    }

    const plugins = getPlugins();
    if (!isNativeCapacitor()) return dark;
    try {
      if (plugins.StatusBar) {
        await plugins.StatusBar.setOverlaysWebView({ overlay: false });
        await plugins.StatusBar.setBackgroundColor({ color: dark ? '#0F172A' : '#FFFFFF' });
        await plugins.StatusBar.setStyle({ style: dark ? 'DARK' : 'LIGHT' });
      }
    } catch (err) {
      console.warn('StatusBar theme update skipped:', err);
    }
    return dark;
  }

  async function initNativeChrome() {
    let savedMode = 'system';
    try {
      savedMode = localStorage.getItem('gstpulse_theme_mode') || 'system';
    } catch {}
    await applyThemeChrome(savedMode);
  }

  global.GSTHttp = {
    isNativeCapacitor,
    isLocalBrowserDev,
    getPlugins,
    resolveEffectiveMode,
    sanitizeProxyBase,
    requestJson,
    requestCaptchaImage,
    copyText,
    exportFile,
    exportBinaryFile,
    isDarkThemeActive,
    applyThemeChrome,
    initNativeChrome,
  };
})(window);
