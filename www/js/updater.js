(function (global) {
  'use strict';

  const DEFAULT_REPO = 'expertca/GSTPulse';
  let progressListenerAttached = false;
  let lastBgAttemptAt = 0;
  let updateSheetVisible = false;

  function parseSemver(verStr) {
    const clean = String(verStr || '').trim().replace(/^v/i, '').split('-')[0];
    const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  }

  function isNewerVersion(remoteVer, localVer) {
    const r = parseSemver(remoteVer);
    const l = parseSemver(localVer);
    for (let i = 0; i < 3; i++) {
      if (r[i] > l[i]) return true;
      if (r[i] < l[i]) return false;
    }
    return false;
  }

  function formatBytes(bytes) {
    const b = Number(bytes || 0);
    if (b <= 0) return '';
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatReleaseNotes(body) {
    const raw = String(body || '').trim();
    if (!raw) return '• UI improvised\n• Bug fixes and performance improvements';
    const cleaned = raw
      .replace(/^#{1,3}\s+.*$/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\n{2,}/g, '\n')
      .trim();
    return cleaned ? cleaned.slice(0, 500) : '• UI improvised\n• Bug fixes and performance improvements';
  }

  async function fetchLatestRelease(repoSlug) {
    const repo = String(repoSlug || (global.GSTConfig && GSTConfig.GITHUB_REPO) || DEFAULT_REPO).trim() || DEFAULT_REPO;
    const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
    const plugins = GSTHttp.getPlugins();

    let data = null;
    if (GSTHttp.isNativeCapacitor() && plugins.CapacitorHttp && typeof plugins.CapacitorHttp.request === 'function') {
      const res = await plugins.CapacitorHttp.request({
        url: apiUrl,
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'GSTPulse-Android',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        connectTimeout: 12000,
        readTimeout: 12000,
        responseType: 'text',
      });
      const st = Number(res.status || 0);
      if (st === 404) {
        throw new Error('No GitHub release published yet.');
      }
      if (st < 200 || st >= 300) {
        throw new Error(`GitHub update check failed (HTTP ${st})`);
      }
      data = typeof res.data === 'object' ? res.data : JSON.parse(String(res.data || '{}'));
    } else {
      const res = await fetch(apiUrl, {
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          'Cache-Control': 'no-cache',
        },
      });
      if (res.status === 404) {
        throw new Error('No GitHub release published yet.');
      }
      if (!res.ok) {
        throw new Error(`GitHub update check failed (HTTP ${res.status})`);
      }
      data = await res.json();
    }

    const tag = String(data.tag_name || '').trim();
    const version = tag.replace(/^v/i, '');
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const apkAsset =
      assets.find((a) => String(a.name || '').toLowerCase().endsWith('.apk')) || null;

    return {
      repo,
      tag,
      version,
      name: String(data.name || tag || 'New Update').trim(),
      notes: formatReleaseNotes(data.body),
      htmlUrl: String(data.html_url || `https://github.com/${repo}/releases`),
      apkUrl: apkAsset ? String(apkAsset.browser_download_url || '') : '',
      apkName: apkAsset ? String(apkAsset.name || `GSTPulse-v${version}.apk`) : '',
      apkSize: apkAsset ? Number(apkAsset.size || 0) : 0,
      publishedAt: String(data.published_at || ''),
    };
  }

  function attachNativeProgressListener() {
    if (progressListenerAttached) return;
    const plugin = (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTVault) || null;
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.addListener === 'function') {
      progressListenerAttached = true;
      plugin.addListener('apkDownloadProgress', (info) => {
        const bar = document.getElementById('upd-progress-fill');
        const lbl = document.getElementById('upd-progress-label');
        const pct = Math.max(0, Math.min(100, Number(info.progress || 0)));
        if (bar) bar.style.width = `${pct}%`;
        if (lbl) {
          const dl = formatBytes(info.downloadedBytes);
          const tot = formatBytes(info.totalBytes);
          lbl.textContent = tot ? `Downloading APK... ${pct}% (${dl} / ${tot})` : `Downloading APK... ${pct}%`;
        }
      });
    }
  }

  function openUpdatePrompt(release) {
    updateSheetVisible = true;
    const localVer = GSTConfig.APP_VERSION;
    const sizeNote = release.apkSize ? ` · ${formatBytes(release.apkSize)}` : '';

    GSTUI.openSheet(
      `Update Available · v${release.version}`,
      `
        <div class="preview-box" style="margin-top:0">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
            <strong style="font-size:14px; color:var(--emerald)">${GSTUI.esc(release.name)}</strong>
            <span class="type-badge type-regular tabular">v${GSTUI.esc(localVer)} → v${GSTUI.esc(release.version)}</span>
          </div>
          <div style="font-size:11.5px; color:var(--text-secondary)">
            Repository: <span class="mono">${GSTUI.esc(release.repo)}</span>${GSTUI.esc(sizeNote)}
          </div>
        </div>

        <div class="auth-card" style="margin-bottom:12px">
          <div class="meta-cell-label" style="margin-bottom:4px">Release Notes</div>
          <div style="font-size:12px; color:var(--text-secondary); white-space:pre-line; line-height:1.45">${GSTUI.esc(release.notes)}</div>
        </div>

        <div id="upd-progress-wrap" class="hidden" style="margin-bottom:12px">
          <div id="upd-progress-label" style="font-size:11.5px; font-weight:700; color:var(--primary); margin-bottom:5px">Preparing download...</div>
          <div class="progress-track" style="background:var(--border); height:6px">
            <div class="progress-fill" id="upd-progress-fill" style="width:4%; background:var(--primary)"></div>
          </div>
        </div>

        <div id="upd-status-msg" style="font-size:12px; margin-bottom:10px"></div>

        <div style="display:flex; flex-direction:column; gap:8px">
          <button type="button" class="btn btn-primary btn-full" id="btn-upd-install">
            ${GSTUI.ICONS.download} ${release.apkUrl ? 'Download & Install Update' : 'Open GitHub Release'}
          </button>
          <button type="button" class="btn btn-sm btn-full" id="btn-upd-later">Later</button>
        </div>
      `
    );

    document.getElementById('btn-upd-later').onclick = () => { updateSheetVisible = false; GSTUI.closeSheet(); };

    document.getElementById('btn-upd-install').onclick = async () => {
      if (!release.apkUrl) {
        window.open(release.htmlUrl, '_blank', 'noopener');
        return;
      }

      const plugin = (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTVault) || null;
      if (!GSTHttp.isNativeCapacitor() || !plugin || typeof plugin.downloadAndInstallApk !== 'function') {
        window.open(release.apkUrl, '_blank', 'noopener');
        return;
      }

      attachNativeProgressListener();
      const btn = document.getElementById('btn-upd-install');
      const progWrap = document.getElementById('upd-progress-wrap');
      const msgEl = document.getElementById('upd-status-msg');

      btn.disabled = true;
      btn.textContent = 'Downloading...';
      progWrap.classList.remove('hidden');
      msgEl.innerHTML = '';

      try {
        const res = await plugin.downloadAndInstallApk({
          url: release.apkUrl,
          fileName: release.apkName || `GSTPulse-v${release.version}.apk`,
        });

        if (res && res.needsPermission) {
          progWrap.classList.add('hidden');
          msgEl.innerHTML =
            '<span style="color:var(--amber); font-weight:700">Enable "Allow from this source" in Android Settings, then tap Download &amp; Install Update again.</span>';
          btn.disabled = false;
          btn.innerHTML = `${GSTUI.ICONS.download} Download &amp; Install Update`;
          return;
        }

        msgEl.innerHTML =
          '<span style="color:var(--emerald); font-weight:700">Installer launched! Tap Update when Android prompts.</span>';
        btn.disabled = false;
        btn.innerHTML = `${GSTUI.ICONS.download} Re-launch Installer`;
      } catch (err) {
        progWrap.classList.add('hidden');
        msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(err.message || 'Update download failed.')}</span>`;
        btn.disabled = false;
        btn.innerHTML = `${GSTUI.ICONS.download} Retry Update`;
      }
    };
  }

  async function checkForUpdates(settings, options = {}) {
    const manual = Boolean(options.manual);
    const repo = (global.GSTConfig && GSTConfig.GITHUB_REPO) || DEFAULT_REPO;

    if (!manual) {
      if (settings && settings.autoCheckUpdates === false) return null;
      if (updateSheetVisible && GSTUI.hasOpenModal()) return null;
      if (Date.now() - lastBgAttemptAt < 30 * 1000) {
        return null;
      }
      lastBgAttemptAt = Date.now();
    }

    const release = await fetchLatestRelease(repo);
    await GSTDB.saveSetting('lastUpdateCheck', Date.now());
    if (settings) settings.lastUpdateCheck = Date.now();

    if (release.version && isNewerVersion(release.version, GSTConfig.APP_VERSION)) {
      if (!manual && GSTUI.hasOpenModal()) {
        // Defer popup until active modal/sheet is closed
        setTimeout(() => {
          if (!GSTUI.hasOpenModal()) openUpdatePrompt(release);
        }, 4000);
        return { updateAvailable: true, release, deferred: true };
      }
      openUpdatePrompt(release);
      return { updateAvailable: true, release };
    }

    if (manual) {
      GSTUI.toast(`GSTPulse v${GSTConfig.APP_VERSION} is up to date.`, 'success');
    }
    return { updateAvailable: false, release };
  }

  global.GSTUpdater = {
    isNewerVersion,
    fetchLatestRelease,
    openUpdatePrompt,
    checkForUpdates,
  };
})(window);
