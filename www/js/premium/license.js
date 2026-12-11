(function (global) {
  'use strict';

  const DEV_LIC_KEY = 'gstpulse_v2_dev_license_token';
  const DEV_FP_KEY = 'gstpulse_v2_dev_fingerprint';
  const LIC_FILE_NAME = 'gstpulse-license.lic';

  let state = {
    fingerprint: 'GP-0000-0000-0000',
    active: false,
    name: '',
    maxFy: 0,
    issued: '',
    token: '',
  };

  function getPlugin() {
    return (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTPremium) || null;
  }

  function getDevFingerprint() {
    try {
      let fp = localStorage.getItem(DEV_FP_KEY);
      if (!fp || !/^GP-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(fp)) {
        const rnd = () => Math.floor(Math.random() * 0x10000).toString(16).toUpperCase().padStart(4, '0');
        fp = `GP-${rnd()}-${rnd()}-${rnd()}`;
        localStorage.setItem(DEV_FP_KEY, fp);
      }
      return fp;
    } catch {
      return 'GP-DEV0-0001-TEST';
    }
  }

  function decodePayloadDev(token) {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 3 || parts[0] !== 'GP2') throw new Error('Invalid GP2 key format.');
    const pad = parts[1].length % 4 === 0 ? '' : '='.repeat(4 - (parts[1].length % 4));
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/') + pad;
    return JSON.parse(atob(b64));
  }

  async function refreshStatus() {
    const plugin = getPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.getLicenseStatus === 'function') {
      try {
        const res = await plugin.getLicenseStatus();
        state = {
          fingerprint: String((res && res.fingerprint) || 'GP-0000-0000-0000'),
          active: Boolean(res && res.active),
          name: String((res && res.name) || ''),
          maxFy: Number((res && res.maxFy) || 0),
          issued: String((res && res.issued) || ''),
          token: String((res && res.token) || ''),
        };
        return state;
      } catch (e) {
        console.warn('GSTPremium getLicenseStatus warning:', e);
      }
    }

    const fp = getDevFingerprint();
    try {
      const saved = localStorage.getItem(DEV_LIC_KEY) || '';
      if (saved) {
        const p = decodePayloadDev(saved);
        if (p && p.v === 2 && p.fp === fp && Number(p.maxFy) > 0 && p.name) {
          state = {
            fingerprint: fp,
            active: true,
            name: String(p.name),
            maxFy: Number(p.maxFy),
            issued: String(p.issued || ''),
            token: saved,
          };
          return state;
        }
      }
    } catch {}
    state = { fingerprint: fp, active: false, name: '', maxFy: 0, issued: '', token: '' };
    return state;
  }

  function getStatus() {
    return Object.assign({}, state);
  }

  function getActiveToken() {
    return state.active ? state.token : '';
  }

  function isFyUnlocked(fy) {
    if (!state.active) return false;
    const reqFy = parseInt(String(fy || '0'), 10);
    if (!Number.isFinite(reqFy) || reqFy <= 0) return true;
    return Number(state.maxFy) >= reqFy;
  }

  function formatFyLabel(fy) {
    const y = parseInt(String(fy || 0), 10);
    if (!y) return '';
    return `${y}-${String(y + 1).slice(-2)}`;
  }

  async function persistLicenseToPhoneFolder(token) {
    if (!token || !global.GSTVault || typeof global.GSTVault.writePhoneBackup !== 'function') return;
    try {
      const st = await global.GSTVault.getPhoneBackupStatus();
      if (st && st.hasFolder) {
        await global.GSTVault.writePhoneBackup(String(token), LIC_FILE_NAME);
      }
    } catch {}
  }

  async function tryRecoverLicenseFromPhoneFolder() {
    if (state.active) return false;
    if (!global.GSTVault || typeof global.GSTVault.readPhoneBackup !== 'function') return false;
    try {
      const res = await global.GSTVault.readPhoneBackup(LIC_FILE_NAME);
      if (res && res.found && res.json) {
        const out = await activateWithKey({ token: String(res.json).trim(), silent: true });
        return Boolean(out && out.active);
      }
    } catch {}
    return false;
  }

  async function tryRecoverLicenseFromToken(token) {
    if (!token) return false;
    try {
      const out = await activateWithKey({ token: String(token).trim(), silent: true });
      return Boolean(out && out.active);
    } catch {
      return false;
    }
  }

  async function activateWithKey({ token, expectedName = '', selectedFy = 0, silent = false }) {
    const cleanToken = String(token || '').trim();
    const plugin = getPlugin();

    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.verifyAndActivateLicense === 'function') {
      const res = await plugin.verifyAndActivateLicense({
        token: cleanToken,
        expectedName: String(expectedName || '').trim(),
        selectedFy: Number(selectedFy || 0),
      });
      if (!res || !res.active) {
        throw new Error((res && res.error) || 'Invalid activation key.');
      }
      state = {
        fingerprint: String(res.fingerprint || state.fingerprint),
        active: true,
        name: String(res.name || ''),
        maxFy: Number(res.maxFy || 0),
        issued: String(res.issued || ''),
        token: String(res.token || cleanToken),
      };
      await persistLicenseToPhoneFolder(state.token);
      if (!silent) {
        GSTUI.toast(`Activated GSTPulse Pro for ${state.name}!`, 'success', 3200);
      }
      return state;
    }

    // Browser dev fallback verification
    const p = decodePayloadDev(cleanToken);
    if (p.v !== 2 || !p.name || !p.maxFy) throw new Error('Invalid GP2 payload.');
    if (p.fp !== state.fingerprint) throw new Error(`Device ID mismatch (${p.fp}).`);
    if (expectedName && p.name.trim().toLowerCase() !== expectedName.trim().toLowerCase()) {
      throw new Error(`Name mismatch (licensed to ${p.name}).`);
    }
    if (selectedFy && Number(p.maxFy) < Number(selectedFy)) {
      throw new Error(`Key covers up to FY ${formatFyLabel(p.maxFy)} only.`);
    }
    localStorage.setItem(DEV_LIC_KEY, cleanToken);
    state = {
      fingerprint: state.fingerprint,
      active: true,
      name: String(p.name),
      maxFy: Number(p.maxFy),
      issued: String(p.issued || ''),
      token: cleanToken,
    };
    await persistLicenseToPhoneFolder(state.token);
    if (!silent) {
      GSTUI.toast(`Activated GSTPulse Pro for ${state.name}!`, 'success', 3200);
    }
    return state;
  }

  function openActivationSheet(defaultFy, onActivated) {
    const fyOptions = GSTConfig.getFYOptions();
    const initialFy = String(defaultFy || GSTConfig.getCurrentFY());

    GSTUI.openSheet(
      state.active ? 'GSTPulse Pro License' : 'Activate GSTPulse Pro',
      `
        <div class="preview-box" style="margin-top:0">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
            <div>
              <div class="meta-cell-label">Your Device Fingerprint</div>
              <div class="mono" style="font-size:13.5px; font-weight:800; color:var(--text); margin-top:2px">${GSTUI.esc(state.fingerprint)}</div>
            </div>
            <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${GSTUI.esc(state.fingerprint)}">
              Copy ${GSTUI.ICONS.copy}
            </button>
          </div>
          <div style="font-size:11px; color:var(--text-muted); margin-top:5px">
            Share this Device ID, your Name, and required FY to receive your activation key. Activating an FY automatically unlocks all earlier FYs.
          </div>
        </div>

        ${
          state.active
            ? `<div class="auth-card" style="border-color:var(--emerald-border); background:var(--emerald-bg)">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
                  <div>
                    <div style="font-size:11px; font-weight:700; color:var(--emerald)">ACTIVE PRO LICENSE</div>
                    <div style="font-size:15px; font-weight:800; color:var(--text); margin-top:1px">${GSTUI.esc(state.name)}</div>
                    <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px">
                      Unlocked through <strong>FY ${GSTUI.esc(formatFyLabel(state.maxFy))}</strong> &amp; all prior FYs
                    </div>
                  </div>
                  <span class="pro-badge">PRO</span>
                </div>
              </div>`
            : ''
        }

        <div class="field">
          <label for="pro-act-fy">Select Financial Year *</label>
          <select class="input" id="pro-act-fy">
            ${fyOptions
              .map(
                (o) =>
                  `<option value="${o.value}" ${o.value === initialFy ? 'selected' : ''}>FY ${GSTUI.esc(o.full)} (includes all prior FYs)</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <label for="pro-act-name">Licensed Name / Firm Name *</label>
          <input type="text" class="input" id="pro-act-name" value="${GSTUI.esc(state.name)}" placeholder="Enter exact licensed name" />
        </div>

        <div class="field">
          <label for="pro-act-key">Activation Key (GP2...) *</label>
          <textarea class="input mono" id="pro-act-key" rows="3" style="height:auto; padding:9px 11px; font-size:12px" placeholder="Paste GP2... activation key"></textarea>
        </div>

        <div class="settings-stack">
          <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-pro-activate">
            ${GSTUI.ICONS.key} ${state.active ? 'Update / Renew License' : 'Activate Pro'}
          </button>
          <button type="button" class="btn btn-lg btn-full" id="btn-pro-import-lic">
            ${GSTUI.ICONS.upload} Import .lic File
          </button>
        </div>
        <input type="file" id="pro-lic-file-input" accept=".lic,.txt,text/plain" class="hidden" />
      `
    );

    document.getElementById('btn-pro-activate').onclick = async () => {
      const chosenFy = parseInt(document.getElementById('pro-act-fy').value, 10);
      const enteredName = document.getElementById('pro-act-name').value.trim();
      const enteredKey = document.getElementById('pro-act-key').value.trim();

      if (!enteredName) {
        GSTUI.toast('Enter the licensed name.', 'warning');
        return;
      }
      if (!enteredKey) {
        GSTUI.toast('Paste the activation key.', 'warning');
        return;
      }

      const btn = document.getElementById('btn-pro-activate');
      btn.disabled = true;
      try {
        await activateWithKey({
          token: enteredKey,
          expectedName: enteredName,
          selectedFy: chosenFy,
        });
        GSTUI.closeSheet();
        if (typeof onActivated === 'function') onActivated(state);
      } catch (err) {
        GSTUI.toast(err.message || 'Activation failed.', 'error', 4000);
      } finally {
        btn.disabled = false;
      }
    };

    const licInput = document.getElementById('pro-lic-file-input');
    document.getElementById('btn-pro-import-lic').onclick = () => licInput.click();
    licInput.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const text = (await f.text()).trim();
        await activateWithKey({ token: text });
        GSTUI.closeSheet();
        if (typeof onActivated === 'function') onActivated(state);
      } catch (err) {
        GSTUI.toast(err.message || 'Invalid .lic file.', 'error', 4000);
      } finally {
        e.target.value = '';
      }
    };
  }

  function ensureProForFy(fy, onUnlocked) {
    if (isFyUnlocked(fy)) {
      if (typeof onUnlocked === 'function') onUnlocked(state);
      return true;
    }
    openActivationSheet(fy, onUnlocked);
    return false;
  }

  global.GSTPremiumLicense = {
    refreshStatus,
    getStatus,
    getActiveToken,
    isFyUnlocked,
    formatFyLabel,
    activateWithKey,
    persistLicenseToPhoneFolder,
    tryRecoverLicenseFromPhoneFolder,
    tryRecoverLicenseFromToken,
    openActivationSheet,
    ensureProForFy,
  };
})(window);
