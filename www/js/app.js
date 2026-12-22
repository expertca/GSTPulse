(function (global) {
  'use strict';

  const defPeriod = GSTConfig.getDefaultPeriod();

  const AppState = global.AppState = {
    tab: 'tracker',
    fy: defPeriod.fy,
    monthKey: defPeriod.monthKey,
    kpiFilter: 'ALL',
    typeFilter: 'ALL',
    formFilter: 'ALL',
    search: '',
    sortBy: 'az', // 'az' | 'urgent' | 'recent'
    trackerControlsTucked: false,
    clientsFilter: 'ALL',
    clientsSearch: '',
    arnFilter: 'ALL',
    arnSearch: '',
    matrixReturnType: 'GSTR1',
    selectMode: false,
    selectedGstins: new Set(),
    selectedArns: new Set(),
    settings: Object.assign({}, GSTConfig.DEFAULT_SETTINGS),
    taxpayers: [],
    prefsMap: {},
    returns: [],
    retIndex: {},
    arns: [],
    evaluations: [],
    annualEvaluations: [],
    kpis: { all: 0, active: 0, filed: 0, pending: 0, overdue: 0 },
    activeSession: null, // { gstin, bname, utype, regType, Llogin }
    sessionBubbleMinimized: true,
    errorLogFilter: 'ALL',
    errorLogPrevTab: 'settings',
    clientDetail: null, // { gstin, activeTab, fy, prevTab, prevScrollTop }
    returnView: null, // { gstin, retRow, fy, uPref }
    ledgerView: null, // { gstin, ledgerType, fy }
    gstr1View: null, // { gstin, fy, activeTab, dropdown, rowsByFy, refreshedFys }
    gstr3bView: null, // { gstin, fy, activeTab, dropdown, statusByFy, selectedPrds, includeAutoPop, forcePull }
    cmp08View: null, // { gstin, fy, activeTab, dropdown, running, cancelRequested, progressText }
    gstr7View: null, // { gstin, fy, activeTab, dropdown, running, cancelRequested, progressText }
    settingsTab: 'general', // 'general' | 'backup' | 'pro'
  };

  let verTapCount = 0;
  // ------------------ OPTIONAL ERROR & CRASH LOG (SENSITIVE-DATA FILTERED) ------------------
  const ERROR_LOG_STORAGE_KEY = 'gstpulse_error_log_v1';

  function scrubSensitiveText(raw, maxLen = 600) {
    let s = String(raw || '');
    s = s.replace(/(password|passwd|pwd|passphrase|pin|token|authtoken|cookie|set-cookie|authorization|secret|captcha)["']?\s*[:=]\s*["']?[^\s"',;}{]+/gi, '$1=[FILTERED]');
    s = s.replace(/AuthToken=[^;\s]+/gi, 'AuthToken=[FILTERED]');
    s = s.replace(/CaptchaCookie=[^;\s]+/gi, 'CaptchaCookie=[FILTERED]');
    s = s.replace(/ak_bmsc=[^;\s]+/gi, 'ak_bmsc=[FILTERED]');
    return s.slice(0, maxLen);
  }

  let __recordingErrLog = false;
  function recordAppErrorLog(kind, message, meta = {}) {
    if (__recordingErrLog) return;
    __recordingErrLog = true;
    try {
      if (!AppState || !AppState.settings || !AppState.settings.errorLogEnabled) return;
      const list = JSON.parse(localStorage.getItem(ERROR_LOG_STORAGE_KEY) || '[]');
      const arr = Array.isArray(list) ? list : [];
      arr.unshift({
        ts: new Date().toISOString(),
        kind: String(kind || 'error'),
        msg: scrubSensitiveText(message, 800),
        stack: meta && meta.stack ? scrubSensitiveText(meta.stack, 4000) : '',
        source: meta && meta.source ? scrubSensitiveText(meta.source, 300) : '',
        view: (AppState && AppState.tab) || '',
        version: (global.GSTConfig && GSTConfig.APP_VERSION) || '',
      });
      localStorage.setItem(ERROR_LOG_STORAGE_KEY, JSON.stringify(arr.slice(0, 100)));
    } catch {} finally {
      __recordingErrLog = false;
    }
  }

  if (!global.__gstpulseErrHooked) {
    global.__gstpulseErrHooked = true;
    global.addEventListener('error', (ev) => {
      const src = ev && ev.filename ? `${ev.filename}:${ev.lineno || 0}:${ev.colno || 0}` : '';
      const stk = ev && ev.error && ev.error.stack ? ev.error.stack : '';
      recordAppErrorLog('error', (ev && ev.message) || 'Uncaught error', { stack: stk, source: src });
    });
    global.addEventListener('unhandledrejection', (ev) => {
      const reason = ev && ev.reason;
      const msg = (reason && reason.message) || String(reason || 'Unhandled rejection');
      const stk = reason && reason.stack ? reason.stack : '';
      recordAppErrorLog('rejection', msg, { stack: stk });
    });
    if (global.console && typeof global.console.error === 'function') {
      const origConsoleError = global.console.error.bind(global.console);
      global.console.error = (...args) => {
        origConsoleError(...args);
        if (!__recordingErrLog) {
          const msg = args.map((a) => (a instanceof Error ? a.message : (typeof a === 'object' ? (()=>{try{return JSON.stringify(a);}catch{return String(a);}})() : String(a)))).join(' ');
          const errObj = args.find((a) => a instanceof Error && a.stack);
          recordAppErrorLog('console', msg, { stack: errObj ? errObj.stack : '' });
        }
      };
    }
  }

  function isWorkspaceBusy() {
    return Boolean(
      (AppState.gstr1View && AppState.gstr1View.running) ||
      (AppState.gstr3bView && AppState.gstr3bView.running) ||
      (AppState.cmp08View && AppState.cmp08View.running) ||
      (AppState.gstr7View && AppState.gstr7View.running)
    );
  }

  let keepAliveTimer = null;
  let sessionAutoHideTimer = null;

  function scheduleSessionHandleAutoHide(ms = 4500) {
    if (sessionAutoHideTimer) clearTimeout(sessionAutoHideTimer);
    if (AppState.sessionBubbleMinimized || !AppState.activeSession) return;
    sessionAutoHideTimer = setTimeout(() => {
      if (AppState.activeSession && !AppState.sessionBubbleMinimized) {
        AppState.sessionBubbleMinimized = true;
        const b = document.getElementById('session-bubble');
        if (b && !b.classList.contains('hidden')) {
          b.classList.add('minimized');
        }
      }
    }, ms);
  }

  async function loadData() {
    AppState.settings = await GSTDB.getSettings();
    const [taxpayers, prefsMap, returns, rawArns] = await Promise.all([
      GSTDB.db.taxpayers.toArray(),
      GSTDB.getFilingPrefsForFY(AppState.fy),
      GSTDB.getReturnsForFY(AppState.fy),
      GSTDB.db.arns.toArray(),
    ]);

    taxpayers.sort((a, b) => (a.alias || a.tradeName || '').localeCompare(b.alias || b.tradeName || ''));
    rawArns.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

    AppState.taxpayers = taxpayers;
    AppState.prefsMap = prefsMap;
    AppState.returns = returns;
    AppState.arns = rawArns;

    if (Array.isArray(AppState.settings.cachedImpdts) && AppState.settings.cachedImpdts.length > 0) {
      GSTEngine.setImportantDates(AppState.settings.cachedImpdts);
    }

    const retIndex = GSTEngine.indexReturns(returns);
    AppState.retIndex = retIndex;
    recomputeTrackerState();
  }

  function recomputeTrackerState() {
    const taxpayers = AppState.taxpayers || [];
    const prefsMap = AppState.prefsMap || {};
    const retIndex = AppState.retIndex || {};
    const activeFormFilter = AppState.typeFilter === 'REGULAR' ? AppState.formFilter : 'ALL';

    const allPeriodEvals = taxpayers.map((tp) =>
      GSTEngine.evaluateTaxpayerPeriod(
        tp,
        AppState.fy,
        AppState.monthKey,
        prefsMap[tp.gstin],
        retIndex,
        activeFormFilter
      )
    );

    AppState.evaluations = allPeriodEvals;
    AppState.annualEvaluations =
      typeof GSTEngine.evaluateAnnualReturnsForFY === 'function'
        ? taxpayers.map((tp) => GSTEngine.evaluateAnnualReturnsForFY(tp, AppState.fy, retIndex))
        : [];

    const kpiScope =
      AppState.typeFilter === 'REGULAR' || AppState.typeFilter === 'COMPOSITION' || AppState.typeFilter === 'TDS'
        ? allPeriodEvals.filter((ev) => (ev.effectiveGstType || ev.taxpayer.gstType) === AppState.typeFilter)
        : allPeriodEvals;

    AppState.kpis = GSTEngine.computeKPIs(kpiScope);
  }

  function startSessionKeepAlive() {
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(async () => {
      if (!AppState.activeSession) return;
      const alive = await GSTApi.keepAliveSession(AppState.settings);
      if (!alive) {
        if (AppState.activeSession.gstin) {
          await GSTVault.clearSessionToken(AppState.activeSession.gstin);
        }
        AppState.activeSession = null;
        renderHeader();
        renderFloatingControls();
        if (AppState.tab === 'client' || AppState.tab === 'clients') {
          render();
        }
      }
    }, 4 * 60 * 1000);
  }

  async function ensureValidPortalSession(targetGstin = '') {
    const cleanTarget = String(targetGstin || '').trim().toUpperCase();

    // 1. Check live CookieManager session via /services/api/ustatus
    const directCheck = await GSTApi.checkUserStatus(AppState.settings);
    if (directCheck.loggedIn && directCheck.profile) {
      const liveGstin = String(directCheck.profile.gstin || '').trim().toUpperCase();
      if (!cleanTarget || liveGstin === cleanTarget) {
        AppState.activeSession = directCheck.profile;
        await GSTVault.cacheSessionToken(liveGstin, directCheck.profile);
        startSessionKeepAlive();
        renderFloatingControls();
        return { valid: true, profile: directCheck.profile };
      }
    }

    // 2. If not active in CookieManager, try restoring cached encrypted AuthToken for targetGstin
    if (cleanTarget) {
      const restored = await GSTVault.restoreCachedSessionToken(cleanTarget);
      if (restored) {
        const recheck = await GSTApi.checkUserStatus(AppState.settings);
        if (
          recheck.loggedIn &&
          recheck.profile &&
          String(recheck.profile.gstin || '').trim().toUpperCase() === cleanTarget
        ) {
          AppState.activeSession = recheck.profile;
          await GSTVault.cacheSessionToken(cleanTarget, recheck.profile);
          startSessionKeepAlive();
          renderFloatingControls();
          return { valid: true, profile: recheck.profile };
        }
        await GSTVault.clearSessionToken(cleanTarget);
        renderFloatingControls();
      }
    }

    return { valid: false, profile: null };
  }

  async function switchActivePortalSession(targetGstin) {
    const clean = String(targetGstin || '').trim().toUpperCase();
    if (!clean) return false;
    GSTUI.toast(`Switching session to ${clean}...`, 'info', 1400);
    const check = await ensureValidPortalSession(clean);
    if (!check.valid) {
      GSTUI.toast('Saved session expired on portal. Please log in again.', 'warning', 2800);
      renderHeader();
      renderFloatingControls();
      return false;
    }
    renderHeader();
    renderFloatingControls();
    if (AppState.tab === 'client' && AppState.clientDetail) {
      openClientDetailSheet(clean, AppState.clientDetail.activeTab || 'profile', AppState.clientDetail.fy || AppState.fy);
    } else {
      render();
    }
    GSTUI.toast(`Switched active session to ${getSessionDisplayName(AppState.activeSession)}.`, 'success', 2000);
    return true;
  }

  function getSessionDisplayName(session) {
    if (!session) return '';
    const gstin = String(session.gstin || '').trim().toUpperCase();
    const tracked = AppState.taxpayers.find((t) => t.gstin === gstin);
    const raw = (tracked && (tracked.alias || tracked.tradeName)) || session.bname || gstin;
    const words = String(raw).trim().split(/\s+/);
    return words.length > 2 ? `${words[0]} ${words[1]}` : raw;
  }

  function openSessionQuickSheet() {
    const sess = AppState.activeSession;
    if (!sess) return;
    const gstin = String(sess.gstin || '').trim().toUpperCase();
    const tracked = AppState.taxpayers.find((t) => t.gstin === gstin);
    const title = (tracked && (tracked.alias || tracked.tradeName)) || sess.bname || gstin;

    const allCached = GSTVault.getCachedSessionsList ? GSTVault.getCachedSessionsList() : [];
    const otherSessions = allCached.filter((s) => String(s.gstin || '').toUpperCase() !== gstin);

    const switcherHtml =
      otherSessions.length > 0
        ? `
          <div style="margin-bottom:10px">
            <div class="meta-cell-label" style="margin-bottom:6px">Switch Active Session (${otherSessions.length} other cached)</div>
            <div class="option-list">
              ${otherSessions
                .map((s) => {
                  const sg = String(s.gstin || '').toUpperCase();
                  const stp = AppState.taxpayers.find((t) => t.gstin === sg);
                  const sTitle = (stp && (stp.alias || stp.tradeName)) || s.bname || sg;
                  return `
                    <button type="button" class="option-row" data-switch-session-gstin="${GSTUI.esc(sg)}">
                      <span style="min-width:0; text-align:left">
                        <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(sTitle)}</strong>
                        <span class="mono" style="font-size:10.5px; color:var(--text-muted)">${GSTUI.esc(sg)}</span>
                      </span>
                      <span class="type-badge type-regular" style="flex-shrink:0">Switch</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    GSTUI.openSheet(
      'GST Portal Sessions',
      `
        <div class="preview-box" style="margin-top:0">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
            <div style="display:flex; align-items:center; gap:7px; min-width:0">
              <span class="mode-dot live"></span>
              <strong style="font-size:14px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(title)}</strong>
            </div>
            <span class="session-active-pill" style="padding:2px 8px; font-size:9.5px">Live</span>
          </div>
          <div class="mono" style="font-size:11.5px; color:var(--text-secondary)">${GSTUI.esc(gstin)}</div>
          ${sess.Llogin ? `<div style="font-size:11px; color:var(--text-muted); margin-top:2px">Logged in: ${GSTUI.esc(sess.Llogin)}</div>` : ''}
        </div>

        ${switcherHtml}

        <div class="settings-stack">
          ${
            tracked
              ? `<button type="button" class="btn btn-lg btn-primary btn-full" id="sb-open-client">
                  ${GSTUI.ICONS.key} Open Client View
                </button>`
              : ''
          }
          <button type="button" class="btn btn-lg btn-full" id="sb-open-portal">
            ${GSTUI.ICONS.globe} Open GST Portal
          </button>
          <button type="button" class="btn btn-lg btn-danger btn-full" id="sb-end-session">
            End Current Session
          </button>
          ${
            otherSessions.length > 0
              ? `<button type="button" class="btn btn-sm btn-full" id="sb-end-all-sessions" style="color:var(--rose)">
                  End All Sessions (${otherSessions.length + 1})
                </button>`
              : ''
          }
        </div>
      `
    );

    document.querySelectorAll('[data-switch-session-gstin]').forEach((btn) => {
      btn.onclick = async () => {
        const nextGstin = btn.dataset.switchSessionGstin;
        GSTUI.closeSheet();
        await switchActivePortalSession(nextGstin);
      };
    });

    const openClientBtn = document.getElementById('sb-open-client');
    if (openClientBtn && tracked) {
      openClientBtn.onclick = () => {
        GSTUI.closeSheet();
        openClientDetailSheet(tracked.gstin);
      };
    }

    document.getElementById('sb-open-portal').onclick = async () => {
      GSTUI.closeSheet();
      await GSTVault.openPortalWebView(
        GSTConfig.ENDPOINTS.PORTAL_DASHBOARD,
        `${title} · GST Portal`
      );
      const st = await GSTApi.checkUserStatus(AppState.settings);
      if (st.loggedIn && st.profile && st.profile.gstin) {
        const liveG = String(st.profile.gstin).trim().toUpperCase();
        AppState.activeSession = st.profile;
        await GSTVault.cacheSessionToken(liveG, st.profile);
        startSessionKeepAlive();
      } else {
        AppState.activeSession = null;
      }
      renderHeader();
      renderFloatingControls();
    };

    document.getElementById('sb-end-session').onclick = async () => {
      if (isWorkspaceBusy()) {
        const stopOk = await GSTUI.confirmDialog({
          title: 'Pull / Download Active',
          message: 'A pull or download is currently running. Stop it before ending this session?',
          confirmText: 'Stay Logged In',
          cancelText: 'End Anyway',
        });
        if (stopOk) return;
      }
      if (gstin) {
        await GSTVault.clearSessionToken(gstin);
      }
      await GSTVault.clearAuthTokenCookie();
      AppState.activeSession = null;
      AppState.sessionBubbleMinimized = false;
      GSTUI.closeSheet();

      // If another cached session exists, try activating it automatically
      const nextList = GSTVault.getCachedSessionsList ? GSTVault.getCachedSessionsList() : [];
      if (nextList.length > 0) {
        await ensureValidPortalSession(nextList[0].gstin);
      }
      renderHeader();
      renderFloatingControls();
      render();
      GSTUI.toast('Portal session ended.', 'info');
    };

    const endAllBtn = document.getElementById('sb-end-all-sessions');
    if (endAllBtn) {
      endAllBtn.onclick = async () => {
        if (isWorkspaceBusy()) {
          const stay = await GSTUI.confirmDialog({
            title: 'Pull / Download Active',
            message: 'A pull or download is currently running. Ending all sessions may interrupt it.',
            confirmText: 'Stay Logged In',
            cancelText: 'End All Anyway',
          });
          if (stay) return;
        }
        await GSTVault.clearAllSessionTokens();
        AppState.activeSession = null;
        AppState.sessionBubbleMinimized = false;
        GSTUI.closeSheet();
        renderHeader();
        renderFloatingControls();
        render();
        GSTUI.toast('All portal sessions ended.', 'info');
      };
    }
  }

  function renderHeader() {
    const effMode = GSTHttp.resolveEffectiveMode(AppState.settings);
    const brandWrap = document.querySelector('.topbar .brand');
    const actions = document.getElementById('topbar-actions');

    if (AppState.tab === 'gstr1_view' && AppState.gstr1View) {
      const gv = AppState.gstr1View;
      const tp = AppState.taxpayers.find((t) => t.gstin === gv.gstin);
      const clientTitle = (tp && (tp.alias || tp.tradeName)) || gv.gstin;
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-gstr1-back" aria-label="Back to More">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">GSTR-1 Workspace</div>
            <div class="brand-sub mono" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(clientTitle)} · ${GSTUI.esc(gv.gstin)}</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-gstr1-back');
        if (backBtn) backBtn.onclick = () => closeGstrWorkspace('gstr1');
      }
      actions.innerHTML = '';
      return;
    }

    if ((AppState.tab === 'cmp08_view' && AppState.cmp08View) || (AppState.tab === 'gstr7_view' && AppState.gstr7View)) {
      const isCmp = AppState.tab === 'cmp08_view';
      const gv = isCmp ? AppState.cmp08View : AppState.gstr7View;
      const tp = AppState.taxpayers.find((t) => t.gstin === gv.gstin);
      const clientTitle = (tp && (tp.alias || tp.tradeName)) || gv.gstin;
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-simple-ws-back" aria-label="Back to More">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${isCmp ? 'CMP-08 Workspace' : 'GSTR-7 Workspace'}</div>
            <div class="brand-sub mono" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(clientTitle)} · ${GSTUI.esc(gv.gstin)}</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-simple-ws-back');
        if (backBtn) backBtn.onclick = () => closeGstrWorkspace(isCmp ? 'cmp08' : 'gstr7');
      }
      actions.innerHTML = '';
      return;
    }

    if (AppState.tab === 'error_log_view') {
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-err-log-back" aria-label="Back to Settings">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">Error &amp; Crash Log</div>
            <div class="brand-sub" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">Local diagnostics · sensitive values filtered</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-err-log-back');
        if (backBtn) backBtn.onclick = () => switchTab(AppState.errorLogPrevTab || 'settings');
      }
      actions.innerHTML = '';
      return;
    }

    if (AppState.tab === 'gstr3b_view' && AppState.gstr3bView) {
      const gv = AppState.gstr3bView;
      const tp = AppState.taxpayers.find((t) => t.gstin === gv.gstin);
      const clientTitle = (tp && (tp.alias || tp.tradeName)) || gv.gstin;
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-gstr3b-back" aria-label="Back to More">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">GSTR-3B Workspace</div>
            <div class="brand-sub mono" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(clientTitle)} · ${GSTUI.esc(gv.gstin)}</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-gstr3b-back');
        if (backBtn) backBtn.onclick = () => closeGstrWorkspace('gstr3b');
      }
      actions.innerHTML = '';
      return;
    }

    if (AppState.tab === 'ledger_view' && AppState.ledgerView) {
      const lv = AppState.ledgerView;
      const tp = AppState.taxpayers.find((t) => t.gstin === lv.gstin);
      const clientTitle = (tp && (tp.alias || tp.tradeName)) || lv.gstin;
      const stmtTitle =
        lv.ledgerType === 'cash'
          ? 'Cash Ledger Statement'
          : lv.ledgerType === 'credit'
          ? 'Credit (ITC) Statement'
          : 'RCM Liability / ITC Statement';
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-ledger-view-back" aria-label="Back to Ledger">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(stmtTitle)}</div>
            <div class="brand-sub mono" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(clientTitle)} · ${GSTUI.esc(lv.gstin)}</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-ledger-view-back');
        if (backBtn) backBtn.onclick = () => closeLedgerStatementView();
      }
      actions.innerHTML = '';
      return;
    }

    if (AppState.tab === 'client' && AppState.clientDetail) {
      const cd = AppState.clientDetail;
      const tp = AppState.taxpayers.find((t) => t.gstin === cd.gstin);
      const clientTitle = (tp && (tp.alias || tp.tradeName)) || cd.gstin;
      const isLoggedThis = Boolean(
        AppState.activeSession &&
          String(AppState.activeSession.gstin || '').toUpperCase() === String(cd.gstin || '').toUpperCase()
      );
      if (brandWrap) {
        brandWrap.innerHTML = `
          <button type="button" class="hdr-back-btn" id="btn-client-back" aria-label="Back">
            ${GSTUI.ICONS.arrowLeft}
          </button>
          <div style="flex:1; min-width:0; overflow:hidden">
            <div class="brand-title" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(clientTitle)}</div>
            <div class="brand-sub mono" style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(cd.gstin)}</div>
          </div>
        `;
        const backBtn = document.getElementById('btn-client-back');
        if (backBtn) backBtn.onclick = () => closeClientDetail();
      }
      actions.innerHTML = isLoggedThis
        ? `<span class="session-active-pill"><span class="mode-dot live"></span>Live</span>`
        : '';
      return;
    }

    // Standard topbar across Tracker, Clients, ARNs, Matrix & Settings
    if (brandWrap) {
      let subHtml = 'GST Return &amp; ARN Tracker';
      if (effMode === 'proxy') {
        subHtml = '<span class="mode-dot proxy"></span><span>Local Proxy</span>';
      } else if (effMode === 'demo') {
        subHtml = '<span class="mode-dot demo"></span><span>Demo Mode</span>';
      }
      const proLic = global.GSTPremiumLicense ? GSTPremiumLicense.getStatus() : { active: false };
      const proPillHtml = proLic.active
        ? `<span class="pro-badge" data-action="open-pro-activation" title="GSTPulse Pro (${GSTUI.esc(proLic.name)})">PRO</span>`
        : '';
      brandWrap.innerHTML = `
        <img src="assets/icon-512.png" alt="GSTPulse" class="brand-mark" style="object-fit:cover; display:block;" />
        <div style="min-width:0">
          <div style="display:flex; align-items:center; gap:6px">
            <span class="brand-title">GSTPulse</span>
            ${proPillHtml}
          </div>
          <div class="brand-sub" id="mode-indicator">${subHtml}</div>
        </div>
      `;
    }

    if (AppState.tab === 'tracker' || AppState.tab === 'arn') {
      actions.innerHTML = `
        <button type="button" class="hdr-btn ${AppState.selectMode ? 'active' : ''}" id="btn-toggle-select">
          ${GSTUI.ICONS.checkSquare} ${AppState.selectMode ? 'Done' : 'Select'}
        </button>
        <button type="button" class="hdr-btn primary" id="btn-header-sync">
          ${GSTUI.ICONS.refresh} Sync
        </button>
      `;
      document.getElementById('btn-toggle-select').onclick = () => {
        AppState.selectMode = !AppState.selectMode;
        AppState.selectedGstins.clear();
        AppState.selectedArns.clear();
        render();
      };
      document.getElementById('btn-header-sync').onclick = () => openBatchSyncSheet();
    } else {
      actions.innerHTML = '';
    }
  }

  function renderFloatingControls() {
    const fab = document.getElementById('fab-btn');
    const batchBar = document.getElementById('batch-bar');
    const bubble = document.getElementById('session-bubble');

    const isSelectBarVisible =
      AppState.selectMode && (AppState.tab === 'tracker' || AppState.tab === 'arn');
    const cachedSessions = GSTVault.getCachedSessionsList ? GSTVault.getCachedSessionsList() : [];
    const hasMultipleSessions = cachedSessions.length > 1;
    const isViewingLoggedClient =
      AppState.tab === 'client' &&
      AppState.clientDetail &&
      AppState.activeSession &&
      AppState.clientDetail.gstin === String(AppState.activeSession.gstin || '').toUpperCase();

    const isSubWorkspace =
      AppState.tab === 'ledger_view' || AppState.tab === 'gstr1_view' || AppState.tab === 'gstr3b_view';

    if (bubble) {
      if (AppState.activeSession && !isSelectBarVisible && !isSubWorkspace && (!isViewingLoggedClient || hasMultipleSessions)) {
        const shortName = getSessionDisplayName(AppState.activeSession);
        const extraNum = cachedSessions.length - 1;
        const extraTag = hasMultipleSessions ? ` · +${extraNum}` : '';
        bubble.classList.remove('hidden');
        bubble.classList.toggle('minimized', Boolean(AppState.sessionBubbleMinimized));
        bubble.innerHTML = `
          <button type="button" class="session-bubble-main" id="sb-main-btn" title="Active Portal Session${hasMultipleSessions ? ' (Tap to switch)' : ''}">
            <span class="mode-dot live"></span>
            ${GSTUI.ICONS.key}
            <span class="session-bubble-label">${GSTUI.esc(shortName + extraTag)}</span>
          </button>
          <button type="button" class="session-bubble-min" id="sb-min-btn" aria-label="Hide session handle" title="Hide">${GSTUI.ICONS.chevLeft}</button>
          <button type="button" class="session-bubble-edge" id="sb-edge-btn" aria-label="Show active portal session" title="Show session">
            <span class="mode-dot live"></span>
            ${GSTUI.ICONS.chevRight}
            ${hasMultipleSessions ? `<span class="session-edge-count">+${extraNum}</span>` : ''}
          </button>
        `;

        document.getElementById('sb-main-btn').onclick = () => {
          if (sessionAutoHideTimer) clearTimeout(sessionAutoHideTimer);
          openSessionQuickSheet();
        };
        document.getElementById('sb-min-btn').onclick = (e) => {
          e.stopPropagation();
          if (sessionAutoHideTimer) clearTimeout(sessionAutoHideTimer);
          AppState.sessionBubbleMinimized = true;
          renderFloatingControls();
        };
        document.getElementById('sb-edge-btn').onclick = (e) => {
          e.stopPropagation();
          AppState.sessionBubbleMinimized = false;
          renderFloatingControls();
          scheduleSessionHandleAutoHide(4500);
        };

        let touchStartX = null;
        bubble.ontouchstart = (ev) => {
          if (ev.touches && ev.touches[0]) touchStartX = ev.touches[0].clientX;
          if (!AppState.sessionBubbleMinimized) scheduleSessionHandleAutoHide(4500);
        };
        bubble.ontouchend = (ev) => {
          if (touchStartX === null || !ev.changedTouches || !ev.changedTouches[0]) return;
          const dx = ev.changedTouches[0].clientX - touchStartX;
          touchStartX = null;
          if (!AppState.sessionBubbleMinimized && dx < -32) {
            if (sessionAutoHideTimer) clearTimeout(sessionAutoHideTimer);
            AppState.sessionBubbleMinimized = true;
            renderFloatingControls();
          } else if (AppState.sessionBubbleMinimized && dx > 24) {
            AppState.sessionBubbleMinimized = false;
            renderFloatingControls();
            scheduleSessionHandleAutoHide(4500);
          }
        };

        if (!AppState.sessionBubbleMinimized) {
          scheduleSessionHandleAutoHide(4500);
        }
      } else {
        if (sessionAutoHideTimer) clearTimeout(sessionAutoHideTimer);
        bubble.classList.add('hidden');
      }
    }

    if (isSelectBarVisible) {
      fab.classList.add('hidden');
      batchBar.classList.remove('hidden');
      const count = AppState.tab === 'tracker' ? AppState.selectedGstins.size : AppState.selectedArns.size;
      batchBar.innerHTML = `
        <span style="font-size:12.5px; font-weight:700" class="tabular">${count} selected</span>
        <div class="batch-actions">
          <button type="button" class="btn btn-sm" id="batch-select-all">All</button>
          <button type="button" class="btn btn-sm btn-primary" id="batch-sync-sel" ${count === 0 ? 'disabled' : ''}>Sync</button>
          <button type="button" class="btn btn-sm btn-danger" id="batch-del-sel" ${count === 0 ? 'disabled' : ''}>Delete</button>
        </div>
      `;
      document.getElementById('batch-select-all').onclick = toggleSelectAll;
      document.getElementById('batch-sync-sel').onclick = syncSelectedItems;
      document.getElementById('batch-del-sel').onclick = deleteSelectedItems;
      return;
    }

    batchBar.classList.add('hidden');
    if (AppState.tab === 'tracker' || AppState.tab === 'clients') {
      fab.classList.remove('hidden');
      fab.innerHTML = `${GSTUI.ICONS.plus} Add GSTIN`;
      fab.onclick = () => openAddGstinSheet();
    } else if (AppState.tab === 'arn') {
      fab.classList.remove('hidden');
      fab.innerHTML = `${GSTUI.ICONS.plus} Track ARN`;
      fab.onclick = () => openAddArnSheet();
    } else {
      fab.classList.add('hidden');
    }
  }

  function renderNav() {
    const activeNavTab =
      AppState.tab === 'client' ||
      AppState.tab === 'ledger_view' ||
      AppState.tab === 'gstr1_view' ||
      AppState.tab === 'gstr3b_view' ||
      AppState.tab === 'cmp08_view' ||
      AppState.tab === 'gstr7_view'
        ? ((AppState.clientDetail && AppState.clientDetail.prevTab) || 'tracker')
        : AppState.tab === 'error_log_view'
        ? (AppState.errorLogPrevTab || 'settings')
        : AppState.tab;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === activeNavTab);
    });
  }

  const TAB_ORDER = ['tracker', 'clients', 'arn', 'matrix', 'settings'];

  function switchTab(nextTab) {
    if (!nextTab) return;
    if (
      nextTab === AppState.tab &&
      AppState.tab !== 'client' &&
      AppState.tab !== 'ledger_view' &&
      AppState.tab !== 'gstr1_view' &&
      AppState.tab !== 'gstr3b_view'
    ) return;

    const currentLogical =
      AppState.tab === 'client'
        ? ((AppState.clientDetail && AppState.clientDetail.prevTab) || 'tracker')
        : AppState.tab;
    const prevIdx = TAB_ORDER.indexOf(currentLogical);
    const nextIdx = TAB_ORDER.indexOf(nextTab);
    const slideDir = AppState.tab === 'client' ? 'left' : (nextIdx >= prevIdx ? 'right' : 'left');

    AppState.clientDetail = null;
    AppState.ledgerView = null;
    AppState.gstr1View = null;
    AppState.gstr3bView = null;
    AppState.cmp08View = null;
    AppState.gstr7View = null;
    AppState.tab = nextTab;
    AppState.trackerControlsTucked = false;
    AppState.selectMode = false;
    AppState.selectedGstins.clear();
    AppState.selectedArns.clear();
    render(slideDir);
    const main = document.getElementById('main-view');
    if (main) main.scrollTop = 0;
  }

  function closeClientDetail() {
    const cd = AppState.clientDetail;
    const targetTab = (cd && cd.prevTab) || 'tracker';
    const restoreScroll = (cd && Number(cd.prevScrollTop)) || 0;
    AppState.clientDetail = null;
    AppState.tab = targetTab;
    render('left');
    const main = document.getElementById('main-view');
    if (main) main.scrollTop = restoreScroll;
  }

  function render(slideDir = '') {
    const shell = document.querySelector('.app-shell');
    if (shell) {
      shell.classList.toggle('matrix-mode', AppState.tab === 'matrix');
    }
    renderHeader();
    renderNav();
    renderFloatingControls();

    const main = document.getElementById('main-view');
    if (main) {
      main.classList.remove('tab-slide-right', 'tab-slide-left');
      if (slideDir === 'right' || slideDir === 'left') {
        void main.offsetWidth;
        main.classList.add(slideDir === 'right' ? 'tab-slide-right' : 'tab-slide-left');
      }
    }

    try {
      if (AppState.tab === 'gstr1_view' && AppState.gstr1View) {
        renderGstr1Workspace();
      } else if (AppState.tab === 'gstr3b_view' && AppState.gstr3bView) {
        renderGstr3bWorkspace();
      } else if (AppState.tab === 'cmp08_view' && AppState.cmp08View) {
        renderSimpleReturnWorkspace('CMP08');
      } else if (AppState.tab === 'gstr7_view' && AppState.gstr7View) {
        renderSimpleReturnWorkspace('GSTR7');
      } else if (AppState.tab === 'ledger_view' && AppState.ledgerView) {
        renderLedgerStatementWorkspace();
      } else if (AppState.tab === 'client' && AppState.clientDetail) {
        renderClientDetailSection();
      } else if (AppState.tab === 'tracker') {
        AppState.trackerControlsTucked = false;
        main.innerHTML = GSTUI.renderTrackerView(AppState);
        bindTrackerInputs();
      } else if (AppState.tab === 'clients') {
        main.innerHTML = GSTUI.renderClientsView(AppState);
        bindClientsInputs();
      } else if (AppState.tab === 'arn') {
        main.innerHTML = GSTUI.renderArnView(AppState);
        bindArnInputs();
      } else if (AppState.tab === 'matrix') {
        main.innerHTML = GSTUI.renderMatrixView(AppState);
      } else if (AppState.tab === 'error_log_view') {
        let logs = [];
        try { logs = JSON.parse(localStorage.getItem(ERROR_LOG_STORAGE_KEY) || '[]'); } catch {}
        main.innerHTML = GSTUI.renderErrorLogView({
          logs: Array.isArray(logs) ? logs : [],
          filter: AppState.errorLogFilter || 'ALL',
          appVersion: (global.GSTConfig && GSTConfig.APP_VERSION) || '',
        });
        main.querySelectorAll('[data-err-filter]').forEach((b) => {
          b.onclick = () => {
            AppState.errorLogFilter = b.dataset.errFilter || 'ALL';
            render();
          };
        });
        const fmtLogsText = (arr) => arr.map((l) => `[${l.ts || ''}] [${String(l.kind || 'error').toUpperCase()}]${l.view ? ` [view:${l.view}]` : ''}${l.version ? ` [v${l.version}]` : ''}\n${l.msg || ''}${l.source ? `\nSource: ${l.source}` : ''}${l.stack ? `\n${l.stack}` : ''}`).join('\n\n----------------------------------------\n\n');
        const cBtn = document.getElementById('btn-err-copy');
        if (cBtn) cBtn.onclick = async () => { await GSTHttp.copyText(fmtLogsText(logs)); GSTUI.toast('Error log copied.', 'success'); };
        const eBtn = document.getElementById('btn-err-export');
        if (eBtn) eBtn.onclick = async () => {
          const stamp = new Date().toISOString().slice(0, 10);
          const fn = `GSTPulse-Error-Log-${stamp}.txt`;
          await GSTHttp.exportFile(fn, fmtLogsText(logs), 'text/plain;charset=utf-8', { share: false, saveToDownloads: true, openAfterSave: false });
          GSTUI.toast(`Saved to Download/GSTPulse/Saved/${fn}`, 'success', 2800);
        };
        const clrBtn = document.getElementById('btn-err-clear');
        if (clrBtn) clrBtn.onclick = () => {
          localStorage.removeItem(ERROR_LOG_STORAGE_KEY);
          GSTUI.toast('Error log cleared.', 'success');
          render();
        };
      } else {
        main.innerHTML = GSTUI.renderSettingsView({
          settings: AppState.settings,
          settingsTab: AppState.settingsTab || 'general',
          proLicense: global.GSTPremiumLicense ? GSTPremiumLicense.getStatus() : { active: false },
          activeSession: AppState.activeSession,
          stats: {
            clients: AppState.taxpayers.length,
            arns: AppState.arns.length,
            returns: AppState.returns.length,
          },
        });
        bindSettingsInputs();
      }
    } catch (renderErr) {
      recordAppErrorLog('render', (renderErr && renderErr.message) || String(renderErr), { stack: renderErr && renderErr.stack });
      console.error('Render error:', renderErr);
      if (main) {
        main.innerHTML = GSTUI.renderTrackerView(AppState);
        bindTrackerInputs();
      }
    }
  }

  function bindTrackerInputs() {
    const search = document.getElementById('tracker-search');
    const btnPrev = document.getElementById('btn-prev-month');
    const btnNext = document.getElementById('btn-next-month');
    if (btnPrev) btnPrev.onclick = () => stepPeriod(-1);
    if (btnNext) btnNext.onclick = () => stepPeriod(1);

    if (search) {
      search.oninput = (e) => {
        AppState.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const el = document.getElementById('tracker-search');
        if (el) {
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      };
    }
  }

  function bindClientsInputs() {
    const search = document.getElementById('clients-search');
    if (search) {
      search.oninput = (e) => {
        AppState.clientsSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const el = document.getElementById('clients-search');
        if (el) {
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      };
    }
  }

  function bindArnInputs() {
    const search = document.getElementById('arn-search');
    if (search) {
      search.oninput = (e) => {
        AppState.arnSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const el = document.getElementById('arn-search');
        if (el) {
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      };
    }
  }

  function bindSettingsInputs() {
    const spaciousEl = document.getElementById('set-card-spacious');
    const spaciousCard = document.getElementById('card-density-toggle');
    if (spaciousEl) {
      spaciousEl.onchange = async () => {
        const density = spaciousEl.checked ? 'comfortable' : 'compact';
        if (spaciousCard) spaciousCard.classList.toggle('checked', spaciousEl.checked);
        await GSTDB.saveSetting('cardDensity', density);
        AppState.settings.cardDensity = density;
        GSTUI.toast(spaciousEl.checked ? 'Comfortable card spacing enabled.' : 'Compact card spacing enabled.', 'info', 1400);
      };
    }

    const autoHideEl = document.getElementById('set-autohide-filters');
    const autoHideCard = document.getElementById('card-autohide-toggle');
    if (autoHideEl) {
      autoHideEl.onchange = async () => {
        const val = Boolean(autoHideEl.checked);
        if (autoHideCard) autoHideCard.classList.toggle('checked', val);
        await GSTDB.saveSetting('autoHideFilters', val);
        AppState.settings.autoHideFilters = val;
        const wrap = document.getElementById('tracker-controls-collapse');
        if (!val) {
          AppState.trackerControlsTucked = false;
          if (wrap) {
            wrap.classList.remove('tucked');
            wrap.classList.add('pinned');
          }
        } else if (wrap) {
          wrap.classList.remove('pinned');
        }
        GSTUI.toast(val ? 'Filters auto-hide on scroll.' : 'Filters pinned.', 'info', 1400);
      };
    }

    document.querySelectorAll('[data-set-tab]').forEach((btn) => {
      btn.onclick = () => {
        const nextTab = btn.dataset.setTab || 'general';
        AppState.settingsTab = nextTab;
        document.querySelectorAll('[data-set-tab]').forEach((b) => {
          b.classList.toggle('active', b.dataset.setTab === nextTab);
        });
        ['general', 'backup', 'pro', 'about'].forEach((pane) => {
          const el = document.getElementById(`set-pane-${pane}`);
          if (el) el.classList.toggle('hidden', pane !== nextTab);
        });
      };
    });

    const dueNotifyEl = document.getElementById('set-due-notify');
    const dueNotifyCard = document.getElementById('card-due-notify');
    if (dueNotifyEl) {
      dueNotifyEl.onchange = async () => {
        const wantEnable = Boolean(dueNotifyEl.checked);
        if (!wantEnable) {
          if (dueNotifyCard) dueNotifyCard.classList.remove('checked');
          await GSTDB.saveSetting('dueNotifyEnabled', false);
          AppState.settings.dueNotifyEnabled = false;
          await GSTVault.syncDueNotifications(false, []);
          render();
          GSTUI.toast('Due date notifications disabled.', 'info', 1600);
          return;
        }
        const currFy = GSTConfig.getCurrentFY();
        if (!GSTPremiumLicense.isFyUnlocked(currFy)) {
          dueNotifyEl.checked = false;
          GSTPremiumLicense.openActivationSheet(currFy, async () => {
            const perm = await GSTVault.requestNotificationPermission();
            if (!perm || perm.granted === false) {
              dueNotifyEl.checked = false;
              GSTUI.toast('Notification permission denied in Android settings.', 'warning', 2600);
              return;
            }
            await GSTDB.saveSetting('dueNotifyEnabled', true);
            AppState.settings.dueNotifyEnabled = true;
            await scheduleAllDueNotifications();
            render();
          });
          return;
        }
        const perm = await GSTVault.requestNotificationPermission();
        if (!perm || perm.granted === false) {
          dueNotifyEl.checked = false;
          if (dueNotifyCard) dueNotifyCard.classList.remove('checked');
          await GSTDB.saveSetting('dueNotifyEnabled', false);
          AppState.settings.dueNotifyEnabled = false;
          GSTUI.toast('Please allow notification permission in Android Settings to enable alerts.', 'warning', 2800);
          return;
        }
        await GSTDB.saveSetting('dueNotifyEnabled', true);
        AppState.settings.dueNotifyEnabled = true;
        await scheduleAllDueNotifications();
        render();
        openNotifyConfigSheet();
      };
    }

    const notifyTimeEl = document.getElementById('set-notify-time');
    if (notifyTimeEl) {
      notifyTimeEl.onchange = async () => {
        const val = notifyTimeEl.value || '09:30';
        await GSTDB.saveSetting('dueNotifyTime', val);
        AppState.settings.dueNotifyTime = val;
        await scheduleAllDueNotifications();
        render();
        GSTUI.toast(`Reminder time set to ${val}.`, 'info', 1500);
      };
    }

    const autoSyncEl = document.getElementById('set-autosync');
    const autoSyncCard = document.getElementById('card-autosync');
    if (autoSyncEl) {
      autoSyncEl.onchange = async () => {
        const val = Boolean(autoSyncEl.checked);
        if (autoSyncCard) {
          autoSyncCard.classList.toggle('checked', val);
          const subEl = autoSyncCard.querySelector('.split-toggle-sub');
          const hrs = Number(AppState.settings.bgSyncHours ?? 24);
          const dly = Number(AppState.settings.batchDelayMs || 650);
          if (subEl) subEl.textContent = `${val ? 'On add: Enabled' : 'On add: Off'} · Stale: ${hrs > 0 ? `${hrs}h` : 'Off'} · ${dly}ms`;
        }
        await GSTDB.saveSetting('autoSyncOnAdd', val);
        AppState.settings.autoSyncOnAdd = val;
        GSTUI.toast(val ? 'Auto-sync enabled.' : 'Auto-sync disabled.', 'info', 1400);
      };
    }

    const autoUpdEl = document.getElementById('set-autoupdate');
    const autoUpdCard = document.getElementById('card-autoupdate');
    if (autoUpdEl) {
      autoUpdEl.onchange = async () => {
        const val = Boolean(autoUpdEl.checked);
        if (autoUpdCard) {
          autoUpdCard.classList.toggle('checked', val);
          const subEl = autoUpdCard.querySelector('.split-toggle-sub');
          if (subEl) subEl.textContent = `${val ? 'Auto-check: On' : 'Auto-check: Off'} · Tap to check GitHub releases`;
        }
        await GSTDB.saveSetting('autoCheckUpdates', val);
        AppState.settings.autoCheckUpdates = val;
        GSTUI.toast(val ? 'Auto-update check enabled.' : 'Auto-update check disabled.', 'info', 1400);
      };
    }

    const delaySlider = document.getElementById('set-delay');
    const delayLabel = document.getElementById('delay-label');
    if (delaySlider && delayLabel) {
      delaySlider.oninput = () => {
        delayLabel.textContent = `${delaySlider.value} ms`;
        document.querySelectorAll('[data-action="set-delay-preset"]').forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.ms) === Number(delaySlider.value));
        });
      };
      delaySlider.onchange = async () => {
        const ms = Number(delaySlider.value || 650);
        await GSTDB.saveSetting('batchDelayMs', ms);
        AppState.settings.batchDelayMs = ms;
        GSTUI.toast(`Batch delay set to ${ms} ms.`, 'info', 1400);
      };
    }

    const importInput = document.getElementById('import-json-input');
    if (importInput) {
      importInput.onchange = handleImportFile;
    }

    const verTap = document.getElementById('about-ver-tap');
    if (verTap) {
      verTap.onclick = async () => {
        verTapCount++;
        if (verTapCount >= 5) {
          verTapCount = 0;
          const next = !AppState.settings.devUnlocked;
          await GSTDB.saveSetting('devUnlocked', next);
          await loadData();
          render();
          GSTUI.toast(next ? 'Developer options unlocked.' : 'Developer options hidden.', 'info');
        }
      };
    }

    const errToggleEl = document.getElementById('toggle-error-log');
    if (errToggleEl) {
      errToggleEl.onchange = async () => {
        const checked = Boolean(errToggleEl.checked);
        AppState.settings.errorLogEnabled = checked;
        await GSTDB.saveSetting('errorLogEnabled', checked);
        GSTUI.toast(checked ? 'Error & crash logging enabled.' : 'Error & crash logging disabled.', 'info');
      };
    }
  }

  // ------------------ CUSTOM BOTTOM-SHEET PICKERS (NO NATIVE <SELECT>) ------------------
  function openFyPickerSheet() {
    const options = GSTConfig.getFYOptions();
    GSTUI.openSheet(
      'Select Financial Year',
      `
        <div class="option-list">
          ${options
            .map(
              (o) => `
              <button type="button" class="option-row ${o.value === AppState.fy ? 'active' : ''}" data-pick-fy="${o.value}">
                <span>FY ${GSTUI.esc(o.full)}</span>
                <span>${o.value === AppState.fy ? '✓' : ''}</span>
              </button>
            `
            )
            .join('')}
        </div>
      `
    );
    document.querySelectorAll('[data-pick-fy]').forEach((btn) => {
      btn.onclick = async () => {
        AppState.fy = btn.dataset.pickFy;
        GSTUI.closeSheet();
        await loadData();
        render();
      };
    });
  }

  function openMonthPickerSheet() {
    const groupsHtml = GSTConfig.QUARTERS.map((q) => {
      const months = GSTConfig.MONTHS_FY.filter((m) => m.quarter === q.key);
      return `
        <div class="q-grid-block">
          <div class="q-grid-label">${GSTUI.esc(q.label)}</div>
          <div class="m-grid-3">
            ${months
              .map((m) => {
                const yr = GSTEngine.calendarYearFor(AppState.fy, m.num);
                const isAct = m.key === AppState.monthKey;
                return `
                  <button type="button" class="m-tile ${isAct ? 'active' : ''}" data-pick-month="${m.key}">
                    ${GSTUI.esc(m.short)} ${yr}
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }).join('');

    GSTUI.openSheet(
      `Select Return Period (FY ${AppState.fy}-${String(Number(AppState.fy) + 1).slice(-2)})`,
      groupsHtml
    );

    document.querySelectorAll('[data-pick-month]').forEach((btn) => {
      btn.onclick = async () => {
        AppState.monthKey = btn.dataset.pickMonth;
        GSTUI.closeSheet();
        await loadData();
        render();
      };
    });
  }

  async function stepPeriod(delta) {
    const idx = GSTConfig.MONTHS_FY.findIndex((m) => m.key === AppState.monthKey);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < GSTConfig.MONTHS_FY.length) {
      AppState.monthKey = GSTConfig.MONTHS_FY[nextIdx].key;
    } else if (nextIdx < 0) {
      AppState.fy = String(Number(AppState.fy) - 1);
      AppState.monthKey = '03';
    } else {
      AppState.fy = String(Number(AppState.fy) + 1);
      AppState.monthKey = '04';
    }
    await loadData();
    render();
  }

  function toggleSelectAll() {
    if (AppState.tab === 'tracker') {
      if (AppState.selectedGstins.size === AppState.taxpayers.length) {
        AppState.selectedGstins.clear();
      } else {
        AppState.taxpayers.forEach((t) => AppState.selectedGstins.add(t.gstin));
      }
    } else if (AppState.tab === 'arn') {
      if (AppState.selectedArns.size === AppState.arns.length) {
        AppState.selectedArns.clear();
      } else {
        AppState.arns.forEach((a) => AppState.selectedArns.add(a.arn));
      }
    }
    render();
  }

  async function syncSelectedItems() {
    if (AppState.tab === 'tracker') {
      const list = AppState.taxpayers.filter((t) => AppState.selectedGstins.has(t.gstin));
      AppState.selectMode = false;
      AppState.selectedGstins.clear();
      render();
      await runTaxpayerBatchSync(list);
    } else if (AppState.tab === 'arn') {
      const list = AppState.arns.filter((a) => AppState.selectedArns.has(a.arn));
      AppState.selectMode = false;
      AppState.selectedArns.clear();
      render();
      await runArnBatchSync(list, { ignoreTerminal: true });
    }
  }

  async function deleteSelectedItems() {
    const isTracker = AppState.tab === 'tracker';
    const count = isTracker ? AppState.selectedGstins.size : AppState.selectedArns.size;
    const ok = await GSTUI.confirmDialog({
      title: `Delete ${count} item${count > 1 ? 's' : ''}?`,
      message: isTracker
        ? 'Selected taxpayers and their locally cached return statuses will be removed.'
        : 'Selected ARN applications will be removed from your tracker.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    if (isTracker) {
      for (const g of AppState.selectedGstins) await GSTDB.deleteTaxpayer(g);
      AppState.selectedGstins.clear();
    } else {
      for (const a of AppState.selectedArns) await GSTDB.deleteArn(a);
      AppState.selectedArns.clear();
    }
    AppState.selectMode = false;
    await loadData();
    render();
    GSTUI.toast(`Deleted ${count} item(s).`, 'success');
  }

  async function runTaxpayerBatchSync(list) {
    if (!list.length) {
      GSTUI.toast('No applicable clients to sync.', 'warning');
      return;
    }
    try {
      const res = await GSTSync.syncTaxpayersBatch(list, AppState.fy, AppState.settings, (p) => {
        GSTUI.renderSyncBanner(p);
      });
      await loadData();
      render();
      if (res.cancelled) {
        GSTUI.toast(`Sync stopped (${res.succeeded} synced).`, 'warning');
      } else if (res.failed > 0) {
        GSTUI.toast(`Synced ${res.succeeded}, failed ${res.failed}.`, 'warning');
      } else {
        GSTUI.toast(
          `Synced ${res.succeeded} client(s) for FY ${AppState.fy}-${String(Number(AppState.fy) + 1).slice(-2)}.`,
          'success'
        );
      }
    } catch (err) {
      GSTUI.toast(err.message || 'Sync error', 'error');
    }
  }

  async function runArnBatchSync(list, options = { ignoreTerminal: true }) {
    if (!list.length) {
      GSTUI.toast('No active ARNs to sync.', 'warning');
      return;
    }
    try {
      const res = await GSTSync.syncArnsBatch(
        list,
        AppState.settings,
        (p) => {
          GSTUI.renderSyncBanner(p);
        },
        options
      );
      await loadData();
      render();
      if (res.succeeded === 0 && res.failed === 0 && res.skipped > 0) {
        GSTUI.toast(`All ${res.skipped} ARN(s) are already Approved/Rejected.`, 'info');
      } else if (res.cancelled) {
        GSTUI.toast(`ARN sync stopped (${res.succeeded} updated).`, 'warning');
      } else if (res.failed > 0) {
        GSTUI.toast(`Updated ${res.succeeded} ARN(s), ${res.failed} timed out/failed.`, 'warning');
      } else {
        const skipNote = res.skipped > 0 ? ` (${res.skipped} completed skipped)` : '';
        GSTUI.toast(`Updated ${res.succeeded} ARN(s)${skipNote}.`, 'success');
      }
    } catch (err) {
      GSTUI.toast(err.message || 'ARN sync error', 'error');
    }
  }

  function openBatchSyncSheet() {
    if (AppState.tab === 'arn') {
      const activeArns = AppState.arns.filter((a) => !GSTEngine.isArnTerminal(a));
      const terminalCount = AppState.arns.length - activeArns.length;
      GSTUI.openSheet(
        'Batch Track ARNs',
        `
          <p style="margin:0 0 12px; font-size:13px; color:var(--text-secondary)">
            Already Approved or Rejected ARNs (${terminalCount}) are ignored automatically during batch checks.
          </p>
          <button type="button" class="btn btn-primary btn-full" id="bs-arn-active" ${activeArns.length === 0 ? 'disabled' : ''}>
            Sync Active ARNs (${activeArns.length})
          </button>
        `
      );
      document.getElementById('bs-arn-active').onclick = () => {
        GSTUI.closeSheet();
        runArnBatchSync(activeArns, { ignoreTerminal: true });
      };
      return;
    }

    const activePending = AppState.evaluations
      .filter((ev) => ev.overall === 'PENDING' || ev.overall === 'OVERDUE')
      .map((ev) => ev.taxpayer);
    const allApplicable = AppState.evaluations.filter((ev) => ev.overall !== 'NA').map((ev) => ev.taxpayer);

    GSTUI.openSheet(
      `Batch Sync Returns (FY ${AppState.fy}-${String(Number(AppState.fy) + 1).slice(-2)})`,
      `
        <p style="margin:0 0 12px; font-size:13px; color:var(--text-secondary)">
          Skips clients where this period is N/A. Sequential throttle: ${AppState.settings.batchDelayMs}ms per GSTIN.
        </p>
        <div style="display:flex; flex-direction:column; gap:8px">
          <button type="button" class="btn btn-primary btn-full" id="bs-pending">Sync Pending &amp; Overdue (${activePending.length})</button>
          <button type="button" class="btn btn-full" id="bs-applicable">Sync All Applicable Clients (${allApplicable.length})</button>
          <button type="button" class="btn btn-full" id="bs-all">Sync Every Client (${AppState.taxpayers.length})</button>
        </div>
      `
    );
    document.getElementById('bs-pending').onclick = () => {
      GSTUI.closeSheet();
      runTaxpayerBatchSync(activePending);
    };
    document.getElementById('bs-applicable').onclick = () => {
      GSTUI.closeSheet();
      runTaxpayerBatchSync(allApplicable);
    };
    document.getElementById('bs-all').onclick = () => {
      GSTUI.closeSheet();
      runTaxpayerBatchSync(AppState.taxpayers);
    };
  }

  // ------------------ ADD GSTIN SHEET (Portal Login Default + Optional Public Lookup / Quick Add) ------------------
  function openAddGstinSheet(prefillGstin = '', prefillName = '') {
    let fetchedProfile = null;
    let quickGstType = 'REGULAR';

    GSTUI.openSheet(
      'Add Taxpayer',
      `
        <div class="seg-tabs-3">
          <button type="button" class="seg-tab active" id="tab-add-login">Portal Login</button>
          <button type="button" class="seg-tab" id="tab-add-live">Public Lookup</button>
          <button type="button" class="seg-tab" id="tab-add-quick">Quick Add</button>
        </div>

        <div id="pane-login">
          <div class="field">
            <label for="al-user">GST Portal Username *</label>
            <input type="text" class="input mono" id="al-user" placeholder="Enter GST portal username" autocomplete="off" />
          </div>
          <div class="field">
            <label for="al-pass">GST Portal Password *</label>
            <input type="password" class="input" id="al-pass" placeholder="Saved encrypted in Android Keystore" autocomplete="new-password" />
          </div>
          <div class="field">
            <label>Login Captcha *</label>
            <div class="captcha-row">
              <div class="captcha-img-wrap" id="al-captcha-box"><span style="font-size:11.5px; color:var(--text-muted)">Loading...</span></div>
              <button type="button" class="btn btn-sm" id="btn-al-reload-cap">${GSTUI.ICONS.refresh} Refresh</button>
            </div>
            <input type="text" class="input mono" id="al-captcha" maxlength="8" inputmode="numeric" placeholder="Enter 6-digit captcha" />
          </div>
          <div id="al-status-msg" style="font-size:12.5px; margin-bottom:8px"></div>
          <button type="button" class="btn btn-primary btn-full" id="btn-save-login-add">Login &amp; Add Client</button>
        </div>

        <div id="pane-live" class="hidden">
          <div class="field">
            <label for="live-gstin">15-Character GSTIN</label>
            <input type="text" class="input mono" id="live-gstin" maxlength="15" value="${GSTUI.esc(prefillGstin)}" placeholder="e.g. 29ABCDE1234F1Z5" style="text-transform:uppercase" />
          </div>
          <div class="field">
            <label>GST Portal Captcha</label>
            <div class="captcha-row">
              <div class="captcha-img-wrap" id="captcha-box"><span style="font-size:11.5px; color:var(--text-muted)">Loading...</span></div>
              <button type="button" class="btn btn-sm" id="btn-reload-captcha">${GSTUI.ICONS.refresh} Refresh</button>
            </div>
            <div class="input-row">
              <input type="text" class="input mono" id="live-captcha" maxlength="8" inputmode="numeric" placeholder="Enter 6-digit captcha" />
              <button type="button" class="btn btn-primary" id="btn-fetch-tp">Fetch</button>
            </div>
          </div>
          <div id="live-preview"></div>
        </div>

        <div id="pane-quick" class="hidden">
          <div class="field">
            <label for="q-gstin">15-Character GSTIN *</label>
            <input type="text" class="input mono" id="q-gstin" maxlength="15" value="${GSTUI.esc(prefillGstin)}" placeholder="e.g. 29ABCDE1234F1Z5" style="text-transform:uppercase" />
          </div>
          <div class="field">
            <label for="q-name">Trade / Client Name *</label>
            <input type="text" class="input" id="q-name" value="${GSTUI.esc(prefillName)}" placeholder="Client display name" />
          </div>
          <div class="field">
            <label>GST Taxpayer Type</label>
            <div class="type-cards-3" id="q-type-cards">
              <button type="button" class="type-choice active" data-qtype="REGULAR">
                <span class="type-choice-title">Regular</span>
                <span class="type-choice-sub">GSTR-1 &amp; 3B</span>
              </button>
              <button type="button" class="type-choice" data-qtype="COMPOSITION">
                <span class="type-choice-title">Composition</span>
                <span class="type-choice-sub">CMP-08 (Q)</span>
              </button>
              <button type="button" class="type-choice" data-qtype="TDS">
                <span class="type-choice-title">TDS</span>
                <span class="type-choice-sub">GSTR-7 (M)</span>
              </button>
            </div>
          </div>
          <div class="btn-grid">
            <div class="field">
              <label for="q-active">Active From</label>
              <input type="date" class="input" id="q-active" />
            </div>
            <div class="field">
              <label for="q-cancel">Cancelled On (Optional)</label>
              <input type="date" class="input" id="q-cancel" />
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-full" id="btn-save-quick" style="margin-top:8px">Save &amp; Auto-Sync Returns</button>
        </div>
      `
    );

    const loadCaptchaInto = async (boxId) => {
      const box = document.getElementById(boxId);
      if (!box) return;
      box.innerHTML = '<span style="font-size:11.5px; color:var(--text-muted)">Loading...</span>';
      try {
        const res = await GSTApi.fetchCaptcha(AppState.settings);
        box.innerHTML = `<img src="${res.dataUrl}" alt="GST Captcha" />`;
      } catch (err) {
        box.innerHTML = '<span style="font-size:11px; color:var(--rose); padding:4px; text-align:center">Failed</span>';
        GSTUI.toast(err.message, 'error');
      }
    };

    const switchAddTab = (mode) => {
      document.getElementById('tab-add-login').classList.toggle('active', mode === 'login');
      document.getElementById('tab-add-live').classList.toggle('active', mode === 'live');
      document.getElementById('tab-add-quick').classList.toggle('active', mode === 'quick');
      document.getElementById('pane-login').classList.toggle('hidden', mode !== 'login');
      document.getElementById('pane-live').classList.toggle('hidden', mode !== 'live');
      document.getElementById('pane-quick').classList.toggle('hidden', mode !== 'quick');
      if (mode === 'login') loadCaptchaInto('al-captcha-box');
      if (mode === 'live') loadCaptchaInto('captcha-box');
    };

    document.getElementById('tab-add-login').onclick = () => switchAddTab('login');
    document.getElementById('tab-add-live').onclick = () => switchAddTab('live');
    document.getElementById('tab-add-quick').onclick = () => switchAddTab('quick');

    document.getElementById('btn-al-reload-cap').onclick = () => loadCaptchaInto('al-captcha-box');
    document.getElementById('btn-reload-captcha').onclick = () => loadCaptchaInto('captcha-box');

    document.querySelectorAll('[data-qtype]').forEach((btn) => {
      btn.onclick = () => {
        quickGstType = btn.dataset.qtype;
        document.querySelectorAll('[data-qtype]').forEach((b) => b.classList.toggle('active', b === btn));
      };
    });

    // 1. Default Portal Login + Add Client
    document.getElementById('btn-save-login-add').onclick = async () => {
      const username = document.getElementById('al-user').value.trim();
      const password = document.getElementById('al-pass').value;
      const cap = document.getElementById('al-captcha').value.trim();
      const msgEl = document.getElementById('al-status-msg');

      if (!username) {
        GSTUI.toast('Enter GST portal username.', 'warning');
        return;
      }
      if (!password) {
        GSTUI.toast('Enter GST portal password.', 'warning');
        return;
      }
      if (!cap) {
        GSTUI.toast('Enter the captcha shown above.', 'warning');
        return;
      }

      const btn = document.getElementById('btn-save-login-add');
      btn.disabled = true;
      btn.textContent = 'Authenticating...';
      msgEl.innerHTML = '<span style="color:var(--text-muted)">Signing into GST Portal...</span>';

      try {
        const authRes = await GSTApi.authenticatePortal(username, password, cap, AppState.settings);

        if (!authRes.ok) {
          if (authRes.status === 'INVALID_CAPTCHA') {
            msgEl.innerHTML = `<span style="color:var(--amber); font-weight:700">${GSTUI.esc(authRes.message)}</span>`;
            document.getElementById('al-captcha').value = '';
            loadCaptchaInto('al-captcha-box');
          } else if (authRes.status === 'PASSWORD_EXPIRED') {
            msgEl.innerHTML = `
              <div class="arn-error-note" style="flex-direction:column; align-items:flex-start">
                <span>${GSTUI.esc(authRes.message)} (${GSTUI.esc(authRes.errorCode)})</span>
                <button type="button" class="btn btn-sm btn-primary" id="btn-al-open-portal" style="margin-top:6px">Open GST Portal</button>
              </div>
            `;
            document.getElementById('btn-al-open-portal').onclick = () =>
              GSTVault.openPortalWebView(GSTConfig.ENDPOINTS.PORTAL_DASHBOARD, 'GST Portal');
          } else {
            msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(authRes.message)}</span>`;
            loadCaptchaInto('al-captcha-box');
          }
          return;
        }

        const prof = authRes.ustatus || {};
        const detectedGstin = String(prof.gstin || prefillGstin || '').trim().toUpperCase();
        if (!GSTConfig.GSTIN_REGEX.test(detectedGstin)) {
          msgEl.innerHTML = '<span style="color:var(--rose); font-weight:700">Logged in, but GSTIN could not be detected from portal session.</span>';
          return;
        }

        const uTypeRaw = String(prof.utype || prof.regType || '').toUpperCase();
        const initialType =
          uTypeRaw === 'TD' || uTypeRaw.includes('TDS')
            ? 'TDS'
            : uTypeRaw.includes('COMP')
            ? 'COMPOSITION'
            : 'REGULAR';
        const initialTrade = String(prof.bname || prof.tradeNam || prof.lgnm || detectedGstin).trim();
        const initialLegal = String(prof.lgnm || prof.bname || prof.tradeNam || '').trim();

        await GSTVault.cacheSessionToken(detectedGstin, { bname: initialTrade, Llogin: new Date().toLocaleString('en-IN') });
        await GSTVault.savePassword(detectedGstin, password);

        const saved = await GSTDB.upsertTaxpayer({
          gstin: detectedGstin,
          tradeName: initialTrade,
          legalName: initialLegal,
          alias: String(prefillName || '').trim(),
          gstType: initialType,
          status: 'Active',
          portalUsername: username,
          credStatus: 'SAVED',
        });

        AppState.activeSession = Object.assign({ gstin: detectedGstin, bname: saved.tradeName }, prof);
        AppState.sessionBubbleMinimized = false;
        startSessionKeepAlive();

        // Close sheet immediately and run full profile, returns, ledger & turnover sync in background
        GSTUI.closeSheet();
        await loadData();
        render();
        GSTUI.toast(`Added ${saved.tradeName} — syncing portal data in background...`, 'success');

        (async () => {
          try {
            const [fysRes, prefRes] = await Promise.allSettled([
              GSTApi.fetchDropdownFY(detectedGstin, AppState.settings),
              initialType !== 'TDS'
                ? GSTApi.fetchFilingPreference(detectedGstin, AppState.fy, AppState.settings)
                : Promise.resolve(null),
            ]);
            if (fysRes.status === 'fulfilled' && Array.isArray(fysRes.value) && fysRes.value.length > 0) {
              await GSTDB.upsertTaxpayer({ gstin: detectedGstin, availableFys: fysRes.value });
            }
            if (prefRes.status === 'fulfilled' && prefRes.value) {
              if (prefRes.value.isComposition) {
                await GSTDB.saveFilingPref(detectedGstin, AppState.fy, { Q1: 'C', Q2: 'C', Q3: 'C', Q4: 'C' });
              } else if (prefRes.value.prefs && Object.keys(prefRes.value.prefs).length > 0) {
                await GSTDB.saveFilingPref(detectedGstin, AppState.fy, prefRes.value.prefs);
              }
            }
            await GSTSync.syncAuthenticatedClientData(saved, AppState.fy, AppState.settings);
            await loadData();
            if (AppState.tab === 'client' && AppState.clientDetail && AppState.clientDetail.gstin === detectedGstin) {
              await updateClientDetailFyInPlace(detectedGstin, AppState.clientDetail.fy || AppState.fy);
            } else {
              render();
            }
          } catch (bgErr) {
            console.warn('Background add-client sync:', bgErr);
          }
        })();
      } catch (err) {
        msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(err.message || 'Login failed.')}</span>`;
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Login & Add Client';
        }
      }
    };

    // 2. Optional Public Lookup (Captcha)
    document.getElementById('btn-fetch-tp').onclick = async () => {
      const gstin = document.getElementById('live-gstin').value.trim().toUpperCase();
      const captcha = document.getElementById('live-captcha').value.trim();
      if (!GSTConfig.GSTIN_REGEX.test(gstin)) {
        GSTUI.toast('Enter a valid 15-character GSTIN.', 'warning');
        return;
      }
      if (!captcha) {
        GSTUI.toast('Enter the captcha text.', 'warning');
        return;
      }

      const btn = document.getElementById('btn-fetch-tp');
      btn.disabled = true;
      btn.textContent = '...';
      try {
        fetchedProfile = await GSTApi.fetchTaxpayerDetails(gstin, captcha, AppState.settings);
        document.getElementById('live-preview').innerHTML = `
          <div class="preview-box">
            <div style="font-weight:700; font-size:14px">${GSTUI.esc(fetchedProfile.tradeName)}</div>
            <div style="color:var(--text-secondary); margin-bottom:6px">${GSTUI.esc(fetchedProfile.legalName)}</div>
            <div style="display:flex; gap:10px; flex-wrap:wrap; font-size:11.5px">
              <span><strong>Type:</strong> ${GSTUI.esc(fetchedProfile.gstType)}</span>
              <span><strong>Status:</strong> ${GSTUI.esc(fetchedProfile.status)}</span>
              <span><strong>Active:</strong> ${GSTUI.esc(fetchedProfile.activeFrom || 'N/A')}</span>
              ${fetchedProfile.cancelledOn ? `<span><strong>Cancelled:</strong> ${GSTUI.esc(fetchedProfile.cancelledOn)}</span>` : ''}
            </div>
          </div>
          <div class="field">
            <label for="live-alias">Short Nickname / Alias (Optional)</label>
            <input type="text" class="input" id="live-alias" value="${GSTUI.esc(prefillName)}" placeholder="Optional internal client label" />
          </div>
          <button type="button" class="btn btn-success btn-full" id="btn-save-live">Save Client &amp; Sync Returns</button>
        `;

        document.getElementById('btn-save-live').onclick = async () => {
          try {
            const alias = document.getElementById('live-alias').value.trim();
            const saved = await GSTDB.upsertTaxpayer(Object.assign({}, fetchedProfile, { alias }));
            GSTUI.closeSheet();
            await loadData();
            render();
            GSTUI.toast(`Added ${saved.alias || saved.tradeName}.`, 'success');
            if (AppState.settings.autoSyncOnAdd) {
              runTaxpayerBatchSync([saved]);
            }
          } catch (saveErr) {
            GSTUI.toast(saveErr.message || 'Failed to save taxpayer.', 'error');
          }
        };
      } catch (err) {
        GSTUI.toast(err.message || 'Lookup failed.', 'error');
        loadCaptchaInto('captcha-box');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Fetch';
      }
    };

    // 3. Optional Quick Add (No Captcha)
    document.getElementById('btn-save-quick').onclick = async () => {
      try {
        const gstin = document.getElementById('q-gstin').value.trim().toUpperCase();
        const name = document.getElementById('q-name').value.trim();
        const activeFrom = document.getElementById('q-active').value;
        const cancelledOn = document.getElementById('q-cancel').value;

        if (!GSTConfig.GSTIN_REGEX.test(gstin)) {
          GSTUI.toast('Enter a valid 15-character GSTIN.', 'warning');
          return;
        }
        if (!name) {
          GSTUI.toast('Enter a trade/client name.', 'warning');
          return;
        }

        const saved = await GSTDB.upsertTaxpayer({
          gstin,
          tradeName: name,
          legalName: name,
          gstType: quickGstType,
          status: cancelledOn ? 'Cancelled' : 'Active',
          activeFrom,
          cancelledOn,
        });
        GSTUI.closeSheet();
        await loadData();
        render();
        GSTUI.toast(`Saved ${saved.tradeName}.`, 'success');
        if (AppState.settings.autoSyncOnAdd) {
          runTaxpayerBatchSync([saved]);
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to save taxpayer.', 'error');
      }
    };

    loadCaptchaInto('al-captcha-box');
  }

  // ------------------ CREDENTIAL VAULT & PORTAL LOGIN SHEETS ------------------
  function openCredentialSheet(tp) {
    GSTUI.openSheet(
      `Verify & Save Credentials · ${tp.alias || tp.tradeName}`,
      `
        <p style="margin:0 0 12px; font-size:12.5px; color:var(--text-secondary)">
          Credentials are verified via <span class="mono">/ustatus</span> against <strong class="mono">${GSTUI.esc(tp.gstin)}</strong> before encrypting into <strong>Android Keystore</strong>.
        </p>
        <div class="field">
          <label for="cred-user">GST Portal Username *</label>
          <input type="text" class="input mono" id="cred-user" value="${GSTUI.esc(tp.portalUsername || '')}" placeholder="Enter GST portal username" autocomplete="off" />
        </div>
        <div class="field">
          <label for="cred-pass">GST Portal Password *</label>
          <input type="password" class="input" id="cred-pass" placeholder="Enter new or updated password" autocomplete="new-password" />
        </div>
        <div class="field" id="cred-verify-box" style="padding:10px; border-radius:10px; background:var(--surface-subtle); border:1px solid var(--border)">
          <label>Portal Verification Captcha *</label>
          <div class="captcha-row">
            <div class="captcha-img-wrap" id="cred-captcha-box"><span style="font-size:11.5px; color:var(--text-muted)">Loading...</span></div>
            <button type="button" class="btn btn-sm" id="btn-cred-reload-cap">${GSTUI.ICONS.refresh} Refresh</button>
          </div>
          <input type="text" class="input mono" id="cred-captcha-in" maxlength="8" inputmode="numeric" placeholder="Enter 6-digit captcha" />
        </div>
        <div id="cred-status-msg" style="font-size:12px; margin-bottom:8px"></div>
        <button type="button" class="btn btn-primary btn-full" id="btn-cred-verify-submit">${GSTUI.ICONS.key} Verify &amp; Save</button>
        ${
          tp.portalUsername
            ? `<button type="button" class="btn btn-danger btn-sm btn-full" id="btn-del-creds" style="margin-top:8px">${GSTUI.ICONS.trash} Remove Saved Credentials</button>`
            : ''
        }
      `
    );

    const persistValidatedCreds = async (targetGstin, username, password, profileObj, toastText) => {
      await GSTVault.savePassword(targetGstin, password);
      await GSTVault.cacheSessionToken(targetGstin, profileObj);
      AppState.activeSession = profileObj;
      AppState.sessionBubbleMinimized = false;
      startSessionKeepAlive();

      await GSTDB.upsertTaxpayer({
        gstin: targetGstin,
        portalUsername: username,
        credStatus: 'SAVED',
      });
      await loadData();
      renderFloatingControls();
      render();
      GSTUI.closeSheet();
      if (AppState.settings && AppState.settings.vaultPinConfigured) {
        await performPhoneBackup({ silent: true });
        GSTUI.toast(`${toastText} & backed up.`, 'success');
      } else {
        GSTUI.toast(`${toastText}.`, 'success');
      }
      openClientDetailSheet(targetGstin);
    };

    const loadCredCaptcha = async () => {
      const box = document.getElementById('cred-captcha-box');
      if (!box) return;
      box.innerHTML = '<span style="font-size:11.5px; color:var(--text-muted)">Loading...</span>';
      try {
        const res = await GSTApi.fetchCaptcha(AppState.settings);
        box.innerHTML = `<img src="${res.dataUrl}" alt="Captcha" />`;
      } catch (err) {
        box.innerHTML = '<span style="font-size:11px; color:var(--rose)">Failed</span>';
      }
    };

    document.getElementById('btn-cred-reload-cap').onclick = loadCredCaptcha;

    document.getElementById('btn-cred-verify-submit').onclick = async () => {
      const username = document.getElementById('cred-user').value.trim();
      const password = document.getElementById('cred-pass').value;
      const cap = document.getElementById('cred-captcha-in').value.trim();
      const msgEl = document.getElementById('cred-status-msg');
      const vBtn = document.getElementById('btn-cred-verify-submit');

      if (!username || !password) {
        GSTUI.toast('Enter both username and password.', 'warning');
        return;
      }
      if (!cap) {
        GSTUI.toast('Enter the captcha shown above.', 'warning');
        return;
      }

      vBtn.disabled = true;
      vBtn.textContent = 'Verifying...';
      if (msgEl) msgEl.innerHTML = '<span style="color:var(--text-muted)">Authenticating &amp; verifying GSTIN via /ustatus...</span>';

      try {
        const authRes = await GSTApi.authenticatePortal(username, password, cap, AppState.settings);
        if (!authRes.ok) {
          if (msgEl) msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(authRes.message)}</span>`;
          document.getElementById('cred-captcha-in').value = '';
          loadCredCaptcha();
          return;
        }

        const statusRes =
          authRes.ustatus && authRes.ustatus.gstin
            ? { loggedIn: true, profile: authRes.ustatus }
            : await GSTApi.checkUserStatus(AppState.settings);
        const prof = (statusRes && statusRes.loggedIn && statusRes.profile) || null;
        const loggedInGstin = prof ? String(prof.gstin || '').trim().toUpperCase() : '';

        if (!loggedInGstin || loggedInGstin !== tp.gstin) {
          const matchingClient = loggedInGstin
            ? AppState.taxpayers.find((x) => x.gstin === loggedInGstin)
            : null;
          const actualName = (prof && (prof.bname || prof.tradeNam || prof.lgnm)) || loggedInGstin || 'another GSTIN';

          await GSTVault.clearAuthTokenCookie();
          if (msgEl) {
            msgEl.innerHTML = `
              <div class="arn-error-note" style="flex-direction:column; align-items:flex-start; gap:6px">
                <span>
                  <strong>GSTIN Mismatch:</strong> These credentials logged into <strong>${GSTUI.esc(loggedInGstin || 'Unknown')}</strong> (${GSTUI.esc(actualName)}), not <strong>${GSTUI.esc(tp.gstin)}</strong>. Not saved.
                </span>
                ${
                  matchingClient
                    ? `<button type="button" class="btn btn-sm btn-primary" id="btn-cred-move-match">
                        Save Credentials to ${GSTUI.esc(matchingClient.alias || matchingClient.tradeName)} (${GSTUI.esc(loggedInGstin)})
                      </button>`
                    : loggedInGstin && GSTConfig.GSTIN_REGEX.test(loggedInGstin)
                    ? `<button type="button" class="btn btn-sm btn-primary" id="btn-cred-add-unlisted">
                        Add ${GSTUI.esc(loggedInGstin)} &amp; Save Credentials
                      </button>`
                    : ''
                }
              </div>
            `;
          }

          const moveBtn = document.getElementById('btn-cred-move-match');
          if (moveBtn && matchingClient) {
            moveBtn.onclick = async () => {
              try {
                await persistValidatedCreds(matchingClient.gstin, username, password, prof, `Saved credentials to ${matchingClient.alias || matchingClient.tradeName}`);
              } catch (err) {
                GSTUI.toast(err.message || 'Could not save credentials.', 'error');
              }
            };
          }

          const addUnlistedBtn = document.getElementById('btn-cred-add-unlisted');
          if (addUnlistedBtn && loggedInGstin) {
            addUnlistedBtn.onclick = async () => {
              try {
                const uTypeRaw = String((prof && (prof.utype || prof.regType)) || '').toUpperCase();
                const initialType =
                  uTypeRaw === 'TD' || uTypeRaw.includes('TDS')
                    ? 'TDS'
                    : uTypeRaw.includes('COMP')
                    ? 'COMPOSITION'
                    : 'REGULAR';
                const initialTrade = String((prof && (prof.bname || prof.tradeNam || prof.lgnm)) || loggedInGstin).trim();
                const initialLegal = String((prof && (prof.lgnm || prof.bname || prof.tradeNam)) || '').trim();
                await GSTDB.upsertTaxpayer({
                  gstin: loggedInGstin,
                  tradeName: initialTrade,
                  legalName: initialLegal,
                  gstType: initialType,
                  status: 'Active',
                  portalUsername: username,
                  credStatus: 'SAVED',
                });
                await GSTVault.savePassword(loggedInGstin, password);
                await loadData();
                GSTUI.closeSheet();
                render();
                GSTUI.toast(`Added ${initialTrade} & saved credentials.`, 'success');
                openClientDetailSheet(loggedInGstin);
              } catch (err) {
                GSTUI.toast(err.message || 'Could not add client.', 'error');
              }
            };
          }

          GSTUI.toast(`Wrong GSTIN (${loggedInGstin || 'mismatch'}). Not saved.`, 'error', 4000);
          return;
        }

        await persistValidatedCreds(tp.gstin, username, password, prof, 'Verified GSTIN & saved credentials');
      } catch (err) {
        if (msgEl) msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(err.message || 'Verification failed.')}</span>`;
      } finally {
        if (vBtn) {
          vBtn.disabled = false;
          vBtn.innerHTML = `${GSTUI.ICONS.key} Verify &amp; Save`;
        }
      }
    };

    const delBtn = document.getElementById('btn-del-creds');
    if (delBtn) {
      delBtn.onclick = async () => {
        await GSTVault.removePassword(tp.gstin);
        await GSTDB.upsertTaxpayer({
          gstin: tp.gstin,
          portalUsername: '',
          credStatus: 'NONE',
        });
        await loadData();
        render();
        GSTUI.closeSheet();
        GSTUI.toast('Credentials removed.', 'info');
        openClientDetailSheet(tp.gstin);
      };
    }

    loadCredCaptcha();
  }

  async function openPortalLoginSheet(tp, returnTab = 'overview', returnFy = AppState.fy) {
    const targetFy = String(returnFy || AppState.fy);
    // 1. Check live or cached AuthToken via /services/api/ustatus first (no biometric/captcha needed if still valid)
    const sessionCheck = await ensureValidPortalSession(tp.gstin);
    if (sessionCheck.valid) {
      openClientDetailSheet(tp.gstin, returnTab, targetFy);
      GSTUI.toast(`Session active — syncing FY ${targetFy}-${String(Number(targetFy) + 1).slice(-2)}...`, 'success', 1800);
      (async () => {
        try {
          await GSTSync.syncAuthenticatedClientData(tp, targetFy, AppState.settings);
          await loadData();
          if (AppState.tab === 'client' && AppState.clientDetail && AppState.clientDetail.gstin === tp.gstin) {
            await updateClientDetailFyInPlace(tp.gstin, AppState.clientDetail.fy || targetFy);
          } else {
            render();
          }
        } catch (bgErr) {
          console.warn('Background session sync:', bgErr);
        }
      })();
      return;
    }

    if (!tp.portalUsername) {
      openCredentialSheet(tp);
      return;
    }

    let password = null;
    try {
      const verified = await GSTVault.authenticateUser(`Unlock GST login for ${tp.alias || tp.tradeName}`);
      if (!verified) return;
      password = await GSTVault.getPassword(tp.gstin);
    } catch (err) {
      GSTUI.toast(err.message || 'Device verification cancelled.', 'warning');
      return;
    }

    if (!password) {
      GSTUI.toast('No saved password found in Keystore. Please save credentials again.', 'warning');
      openCredentialSheet(tp);
      return;
    }

    GSTUI.openSheet(
      `GST Portal Login · ${tp.alias || tp.tradeName}`,
      `
        <div class="kv-card" style="margin-bottom:12px">
          <div class="kv-label">Username</div>
          <div class="kv-value mono">${GSTUI.esc(tp.portalUsername)}</div>
        </div>
        <div class="field">
          <label>Enter Login Captcha</label>
          <div class="captcha-row">
            <div class="captcha-img-wrap" id="login-captcha-box"><span style="font-size:11.5px; color:var(--text-muted)">Loading...</span></div>
            <button type="button" class="btn btn-sm" id="btn-reload-login-cap">${GSTUI.ICONS.refresh} Refresh</button>
          </div>
          <div class="input-row">
            <input type="text" class="input mono" id="login-captcha-in" maxlength="8" inputmode="numeric" placeholder="Enter 6-digit captcha" />
            <button type="button" class="btn btn-primary" id="btn-do-login">Login</button>
          </div>
        </div>
        <div id="login-status-msg" style="font-size:12.5px; margin-top:8px"></div>
      `
    );

    const loadLoginCaptcha = async () => {
      const box = document.getElementById('login-captcha-box');
      if (!box) return;
      box.innerHTML = '<span style="font-size:11.5px; color:var(--text-muted)">Loading...</span>';
      try {
        const res = await GSTApi.fetchCaptcha(AppState.settings);
        box.innerHTML = `<img src="${res.dataUrl}" alt="Login Captcha" />`;
      } catch (err) {
        box.innerHTML = '<span style="font-size:11px; color:var(--rose)">Failed</span>';
        GSTUI.toast(err.message, 'error');
      }
    };

    document.getElementById('btn-reload-login-cap').onclick = loadLoginCaptcha;

    document.getElementById('btn-do-login').onclick = async () => {
      const cap = document.getElementById('login-captcha-in').value.trim();
      if (!cap) {
        GSTUI.toast('Enter the captcha shown above.', 'warning');
        return;
      }

      const btn = document.getElementById('btn-do-login');
      const msgEl = document.getElementById('login-status-msg');
      btn.disabled = true;
      btn.textContent = '...';
      msgEl.innerHTML = '<span style="color:var(--text-muted)">Authenticating &amp; verifying GSTIN via /ustatus...</span>';

      try {
        const savedUsername = tp.portalUsername;
        const authRes = await GSTApi.authenticatePortal(savedUsername, password, cap, AppState.settings);

        if (authRes.ok) {
          const statusRes =
            authRes.ustatus && authRes.ustatus.gstin
              ? { loggedIn: true, profile: authRes.ustatus }
              : await GSTApi.checkUserStatus(AppState.settings);
          const loggedInGstin =
            statusRes && statusRes.loggedIn && statusRes.profile
              ? String(statusRes.profile.gstin || '').trim().toUpperCase()
              : '';

          if (!loggedInGstin || loggedInGstin !== tp.gstin) {
            await GSTVault.clearAuthTokenCookie();
            await GSTVault.clearSessionToken(tp.gstin);
            await GSTVault.removePassword(tp.gstin);
            await GSTDB.upsertTaxpayer({
              gstin: tp.gstin,
              portalUsername: '',
              credStatus: 'NONE',
            });
            await loadData();
            render();

            const matchingClient = loggedInGstin
              ? AppState.taxpayers.find((x) => x.gstin === loggedInGstin)
              : null;
            const actualLabel =
              (statusRes && statusRes.profile && statusRes.profile.bname) || loggedInGstin || 'another GSTIN';

            msgEl.innerHTML = `
              <div class="arn-error-note" style="flex-direction:column; align-items:flex-start; gap:6px">
                <span>
                  <strong>GSTIN Mismatch:</strong> Saved credentials logged into <strong>${GSTUI.esc(loggedInGstin || 'Unknown')}</strong> (${GSTUI.esc(actualLabel)}), not <strong>${GSTUI.esc(tp.gstin)}</strong>. Mismatched credentials were removed from this client to prevent data mix-up.
                </span>
                ${
                  matchingClient
                    ? `<button type="button" class="btn btn-sm btn-primary" id="btn-move-creds-match">
                        Save Credentials to ${GSTUI.esc(matchingClient.alias || matchingClient.tradeName)} (${GSTUI.esc(loggedInGstin)})
                      </button>`
                    : loggedInGstin && GSTConfig.GSTIN_REGEX.test(loggedInGstin)
                    ? `<button type="button" class="btn btn-sm btn-primary" id="btn-login-add-unlisted">
                        Add ${GSTUI.esc(loggedInGstin)} &amp; Save Credentials
                      </button>`
                    : ''
                }
              </div>
            `;

            const addUnlBtn = document.getElementById('btn-login-add-unlisted');
            if (addUnlBtn && loggedInGstin) {
              addUnlBtn.onclick = async () => {
                const prof = (statusRes && statusRes.profile) || {};
                const uTypeRaw = String(prof.utype || prof.regType || '').toUpperCase();
                const initialType =
                  uTypeRaw === 'TD' || uTypeRaw.includes('TDS')
                    ? 'TDS'
                    : uTypeRaw.includes('COMP')
                    ? 'COMPOSITION'
                    : 'REGULAR';
                const initialTrade = String(prof.bname || prof.tradeNam || prof.lgnm || loggedInGstin).trim();
                const initialLegal = String(prof.lgnm || prof.bname || prof.tradeNam || '').trim();
                await GSTDB.upsertTaxpayer({
                  gstin: loggedInGstin,
                  tradeName: initialTrade,
                  legalName: initialLegal,
                  gstType: initialType,
                  status: 'Active',
                  portalUsername: savedUsername,
                  credStatus: 'SAVED',
                });
                await GSTVault.savePassword(loggedInGstin, password);
                await loadData();
                GSTUI.closeSheet();
                render();
                GSTUI.toast(`Added ${initialTrade} & saved credentials.`, 'success');
              };
            }

            const moveBtn = document.getElementById('btn-move-creds-match');
            if (moveBtn && matchingClient) {
              moveBtn.onclick = async () => {
                await GSTVault.savePassword(matchingClient.gstin, password);
                await GSTDB.upsertTaxpayer({
                  gstin: matchingClient.gstin,
                  portalUsername: savedUsername,
                  credStatus: 'SAVED',
                });
                await loadData();
                GSTUI.closeSheet();
                render();
                GSTUI.toast(`Saved credentials to ${matchingClient.alias || matchingClient.tradeName}.`, 'success');
              };
            }
            return;
          }

          await GSTVault.cacheSessionToken(tp.gstin, statusRes.profile);
          AppState.activeSession = statusRes.profile;
          AppState.sessionBubbleMinimized = false;
          startSessionKeepAlive();
          GSTUI.closeSheet();
          renderFloatingControls();
          openClientDetailSheet(tp.gstin, returnTab, targetFy);
          GSTUI.toast('Logged in — syncing portal data in background...', 'success', 2000);

          (async () => {
            try {
              await GSTSync.syncAuthenticatedClientData(tp, targetFy, AppState.settings);
              await loadData();
              if (AppState.tab === 'client' && AppState.clientDetail && AppState.clientDetail.gstin === tp.gstin) {
                renderHeader();
                await updateClientDetailFyInPlace(tp.gstin, AppState.clientDetail.fy || targetFy);
                renderFloatingControls();
              } else if (AppState.tab === 'ledger_view' && AppState.ledgerView && AppState.ledgerView.gstin === tp.gstin) {
                renderFloatingControls();
              } else {
                render();
              }
            } catch (bgErr) {
              console.warn('Background portal sync:', bgErr);
            }
          })();
          return;
        }

        if (authRes.status === 'INVALID_CAPTCHA') {
          msgEl.innerHTML = `<span style="color:var(--amber); font-weight:700">${GSTUI.esc(authRes.message)}</span>`;
          document.getElementById('login-captcha-in').value = '';
          loadLoginCaptcha();
          return;
        }

        if (authRes.status === 'INVALID_PASSWORD') {
          await GSTDB.upsertTaxpayer({ gstin: tp.gstin, credStatus: 'WRONG_PASSWORD' });
          await loadData();
          render();
          msgEl.innerHTML = `
            <div class="arn-error-note" style="flex-direction:column; align-items:flex-start">
              <span>${GSTUI.esc(authRes.message)} (${GSTUI.esc(authRes.errorCode)})</span>
              <button type="button" class="btn btn-sm btn-primary" id="btn-fix-wrong-pwd" style="margin-top:6px">Update Saved Password</button>
            </div>
          `;
          document.getElementById('btn-fix-wrong-pwd').onclick = () => openCredentialSheet(tp);
          return;
        }

        if (authRes.status === 'PASSWORD_EXPIRED') {
          await GSTDB.upsertTaxpayer({ gstin: tp.gstin, credStatus: 'EXPIRED' });
          await loadData();
          render();
          msgEl.innerHTML = `
            <div class="arn-error-note" style="flex-direction:column; align-items:flex-start">
              <span>${GSTUI.esc(authRes.message)} (${GSTUI.esc(authRes.errorCode)})</span>
              <div style="display:flex; gap:8px; margin-top:6px">
                <button type="button" class="btn btn-sm btn-primary" id="btn-open-chg-pwd">Change on Portal</button>
                <button type="button" class="btn btn-sm" id="btn-save-new-pwd">Save New Password</button>
              </div>
            </div>
          `;
          document.getElementById('btn-open-chg-pwd').onclick = () =>
            GSTVault.openPortalWebView(GSTConfig.ENDPOINTS.PORTAL_CHANGE_PASS, `Change Password · ${tp.gstin}`);
          document.getElementById('btn-save-new-pwd').onclick = () => openCredentialSheet(tp);
          return;
        }

        msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(authRes.message)}</span>`;
        loadLoginCaptcha();
      } catch (err) {
        msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(err.message)}</span>`;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Login';
      }
    };

    loadLoginCaptcha();
  }

  // ------------------ CLIENT DETAIL SHEET (FY Picker + Overview/Returns & Ledger/Turnover Tabs) ------------------
  function formatRegType(gstType) {
    const t = String(gstType || '').toUpperCase();
    if (t === 'COMPOSITION') return 'Composition';
    if (t === 'TDS') return 'TDS';
    return 'Regular';
  }

  function formatStatusLabel(st) {
    const s = String(st || '').trim();
    if (!s) return 'Active';
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }

  function getClientFyOptions(tp) {
    const baseOpts = GSTConfig.getFYOptions();
    const map = new Map(baseOpts.map((o) => [o.value, o]));
    if (tp && Array.isArray(tp.availableFys)) {
      for (const item of tp.availableFys) {
        const rawVal = item && typeof item === 'object' ? item.value : item;
        const val = String(rawVal || '').trim();
        if (/^\d{4}$/.test(val) && !map.has(val)) {
          const y = Number(val);
          map.set(val, { value: val, label: `${y}-${String(y + 1).slice(-2)}`, full: `${y}-${y + 1}` });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => Number(b.value) - Number(a.value));
  }

  function normalizeWhatsAppDigits(raw) {
    const digits = String(raw || '').replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.length === 10) return `91${digits}`;
    return digits;
  }

  function getClientEnabledNotifyReturns(tp) {
    if (Array.isArray(tp.notifyReturns)) {
      return new Set(tp.notifyReturns.map((x) => String(x).toUpperCase()));
    }
    const def = (AppState.settings && AppState.settings.defaultNotifyReturns) || ['GSTR1', 'GSTR3B'];
    if (tp.gstType === 'COMPOSITION') return new Set(['CMP08']);
    if (tp.gstType === 'TDS') return new Set(['GSTR7']);
    return new Set(def.map((x) => String(x).toUpperCase()));
  }

  function sortClientReturnsAprMar(returns) {
    const PERIOD_RANK = {
      '04': 1,
      '05': 2,
      '06': 3,
      Q1: 3.5,
      '07': 4,
      '08': 5,
      '09': 6,
      Q2: 6.5,
      '10': 7,
      '11': 8,
      '12': 9,
      Q3: 9.5,
      '01': 10,
      '02': 11,
      '03': 12,
      Q4: 12.5,
      ANNUAL: 20,
    };
    const FORM_RANK = {
      GSTR1: 1,
      GSTR3B: 2,
      CMP08: 3,
      GSTR7: 4,
      GSTR9: 5,
      GSTR9C: 6,
      GSTR4: 7,
    };
    return [...(returns || [])].sort((a, b) => {
      const pa = String((a && a.periodKey) || '').trim().toUpperCase();
      const pb = String((b && b.periodKey) || '').trim().toUpperCase();
      const ra = PERIOD_RANK[pa] ?? 15;
      const rb = PERIOD_RANK[pb] ?? 15;
      if (ra !== rb) return ra - rb;
      const fa = FORM_RANK[String((a && a.returnType) || '').toUpperCase()] ?? 9;
      const fb = FORM_RANK[String((b && b.returnType) || '').toUpperCase()] ?? 9;
      return fa - fb;
    });
  }

  function buildClientReturnsRowsHtml(returns, fy, fyLabel, cachedKeysSet, isProActive = false) {
    const sortedReturns = sortClientReturnsAprMar(returns);
    if (!sortedReturns || sortedReturns.length === 0) {
      return `<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:16px">No returns cached for FY ${GSTUI.esc(fyLabel)}. Tap Sync above.</td></tr>`;
    }
    const fyEligible = global.GSTPremiumUI ? GSTPremiumUI.isFyPdfEligible(fy) : Number(fy) >= 2017;

    return sortedReturns
      .map((r, idx) => {
        const isFiled = String(r.status || '').toLowerCase() === 'filed';
        const rtype = String(r.returnType || '').toUpperCase();
        const isSupported = global.GSTPremiumUI
          ? GSTPremiumUI.isSupportedPdfReturn(rtype, fy)
          : fyEligible && (rtype === 'GSTR1' || rtype === 'GSTR3B' || rtype === 'CMP08' || rtype === 'GSTR7');
        const isOfflineCached = Boolean(
          isProActive && fyEligible && cachedKeysSet && cachedKeysSet.has(`${rtype}_${String(r.periodKey || '').toUpperCase()}`)
        );
        const dateCol = isFiled ? (r.dof || '—') : r.dueDate ? `Due ${GSTEngine.formatShortDate(r.dueDate)}` : '—';

        let actionHtml = `<span style="color:var(--amber); font-weight:700">${GSTUI.esc(r.status)}</span>`;
        if (isFiled) {
          if (!isProActive) {
            actionHtml = `<span style="color:var(--emerald); font-weight:700">Filed</span>`;
          } else if (!fyEligible) {
            actionHtml = `
              <div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px">
                <span style="color:var(--emerald); font-weight:700">Filed</span>
                <span style="font-size:9.5px; color:var(--text-muted)">Status Only</span>
              </div>
            `;
          } else if (!isSupported) {
            actionHtml = `
              <div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px">
                <span style="color:var(--emerald); font-weight:700">Filed</span>
                <span style="font-size:9.5px; color:var(--text-muted)">PDF Soon</span>
              </div>
            `;
          } else {
            actionHtml = `
              <div style="display:flex; align-items:center; justify-content:flex-end; gap:4px">
                <button type="button" class="copy-pill" data-cd-ret-pdf="${idx}" data-share="0" title="Open PDF" style="display:inline-flex; align-items:center; gap:3px; padding:2px 7px; font-size:10px; color:var(--primary); border-color:var(--primary-border)">${GSTUI.ICONS.filePdf} PDF</button>
                <button type="button" class="copy-pill" data-cd-ret-pdf="${idx}" data-share="1" title="Share PDF" style="padding:2px 6px; font-size:10px">${GSTUI.ICONS.share}</button>
              </div>
            `;
          }
        }

        return `
          <tr>
            <td>
              <div style="display:flex; align-items:center; gap:5px">
                <strong>${GSTUI.esc(r.returnType)}</strong>
                ${isOfflineCached ? '<span class="type-badge type-einvoice" style="font-size:9px; padding:1px 4px">Offline</span>' : ''}
              </div>
              ${r.arn ? `<div class="mono" style="font-size:10px; color:var(--text-muted)">${GSTUI.esc(r.arn)}</div>` : ''}
            </td>
            <td>${GSTUI.esc(r.taxp || r.periodKey)}</td>
            <td class="tabular">${GSTUI.esc(dateCol)}</td>
            <td style="text-align:right">${actionHtml}</td>
          </tr>
        `;
      })
      .join('');
  }

  function buildClientAnnualTurnoverCardHtml(authSnap, selectedFy, fyLabel) {
    const fyTurnover =
      (authSnap && authSnap.turnoverByFy && authSnap.turnoverByFy[selectedFy]) ||
      (authSnap && authSnap.turnover) ||
      null;
    if (!fyTurnover || !Array.isArray(fyTurnover.aggTurnoverInfoList) || !fyTurnover.aggTurnoverInfoList[0]) {
      return '';
    }
    const t = fyTurnover.aggTurnoverInfoList[0];
    return `
      <div class="auth-card" style="padding:10px 12px">
        <div class="meta-cell-label" style="margin-bottom:6px">Annual Turnover (${GSTUI.esc(fyTurnover.finYear || `FY ${fyLabel}`)})</div>
        <div class="detail-kv" style="margin-bottom:0">
          <div class="kv-card" style="padding:7px 9px; background:var(--surface)">
            <div class="kv-label">GSTIN System TO</div>
            <div class="kv-value tabular" style="font-size:12.5px">${GSTUI.formatINR(t.gstinSysTo)}</div>
          </div>
          <div class="kv-card" style="padding:7px 9px; background:var(--surface)">
            <div class="kv-label">PAN Final TO</div>
            <div class="kv-value tabular" style="font-size:12.5px">${GSTUI.formatINR(t.panFinalTo)}</div>
          </div>
        </div>
      </div>
    `;
  }

  function formatLedgerAsOnLabel(authSnap) {
    const rawIso =
      (authSnap && authSnap.ledgerSyncedAt) ||
      (authSnap && authSnap.ledger && authSnap.ledger.syncedAt) ||
      (authSnap && authSnap.updatedAt) ||
      '';
    if (!rawIso) return '';
    const dt = new Date(rawIso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  function buildClientLedgerTurnoverHtml(authSnap, selectedFy, fyLabel, hasCashStmt, hasCreditStmt, isProActive) {
    const asOnStr = formatLedgerAsOnLabel(authSnap);
    const asOnBannerHtml = asOnStr
      ? `<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 10px; margin-bottom:10px; border-radius:9px; background:var(--surface-subtle); border:1px solid var(--border); font-size:11px; color:var(--text-secondary)">
          <span>Ledger Balances</span>
          <strong class="tabular" style="color:var(--text)">As on ${GSTUI.esc(asOnStr)}</strong>
        </div>`
      : '';

    // 1. Dashboard Multi-Row Ledger Overview (Cash, RCM, ITC from itcashldg)
    const legacyL = (authSnap && authSnap.ledger) || null;
    const dashboardLedgerHtml = legacyL
      ? `
        <div class="auth-card">
          <div style="font-weight:700; font-size:12.5px; margin-bottom:6px">Dashboard Ledger Overview (Cash · RCM · ITC)</div>
          <table class="ledger-table tabular">
            <thead><tr><th>Ledger</th><th>IGST</th><th>CGST</th><th>SGST</th><th>Cess</th></tr></thead>
            <tbody>
              <tr><td>Cash</td><td>${GSTUI.formatINR(legacyL.igst_cash_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cgst_cash_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.sgst_cash_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cess_cash_bal || 0)}</td></tr>
              <tr><td>RCM</td><td>${GSTUI.formatINR(legacyL.igst_rcm_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cgst_rcm_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.sgst_rcm_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cess_rcm_bal || 0)}</td></tr>
              <tr><td>ITC</td><td>${GSTUI.formatINR(legacyL.igst_itc_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cgst_itc_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.sgst_itc_bal || 0)}</td><td>${GSTUI.formatINR(legacyL.cess_itc_bal || 0)}</td></tr>
            </tbody>
          </table>
        </div>
      `
      : '';

    // 2. Electronic Cash Ledger Balance + inline `Open` button on top-right
    const cashBal = (authSnap && authSnap.cashBalance) || null;
    const cashHtml = `
      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px">
          <div style="font-weight:700; font-size:12.5px">Electronic Cash Ledger</div>
          ${
            isProActive
              ? `<button type="button" class="copy-pill" id="cd-open-cash-stmt" style="color:var(--primary); border-color:var(--primary-border)">${hasCashStmt ? 'Open (Cached)' : 'Open'}</button>`
              : ''
          }
        </div>
        ${
          cashBal
            ? `<table class="ledger-table tabular">
                <thead><tr><th>Head</th><th>Tax</th><th>Interest</th><th>Fee/Pen</th><th>Total</th></tr></thead>
                <tbody>
                  <tr><td>IGST</td><td>${GSTUI.formatINR(cashBal.igst && cashBal.igst.tx)}</td><td>${GSTUI.formatINR(cashBal.igst && cashBal.igst.intr)}</td><td>${GSTUI.formatINR((cashBal.igst && cashBal.igst.fee || 0) + (cashBal.igst && cashBal.igst.pen || 0))}</td><td><strong>${GSTUI.formatINR(cashBal.igst && cashBal.igst.tot)}</strong></td></tr>
                  <tr><td>CGST</td><td>${GSTUI.formatINR(cashBal.cgst && cashBal.cgst.tx)}</td><td>${GSTUI.formatINR(cashBal.cgst && cashBal.cgst.intr)}</td><td>${GSTUI.formatINR((cashBal.cgst && cashBal.cgst.fee || 0) + (cashBal.cgst && cashBal.cgst.pen || 0))}</td><td><strong>${GSTUI.formatINR(cashBal.cgst && cashBal.cgst.tot)}</strong></td></tr>
                  <tr><td>SGST</td><td>${GSTUI.formatINR(cashBal.sgst && cashBal.sgst.tx)}</td><td>${GSTUI.formatINR(cashBal.sgst && cashBal.sgst.intr)}</td><td>${GSTUI.formatINR((cashBal.sgst && cashBal.sgst.fee || 0) + (cashBal.sgst && cashBal.sgst.pen || 0))}</td><td><strong>${GSTUI.formatINR(cashBal.sgst && cashBal.sgst.tot)}</strong></td></tr>
                  <tr><td>Cess</td><td>${GSTUI.formatINR(cashBal.cess && cashBal.cess.tx)}</td><td>${GSTUI.formatINR(cashBal.cess && cashBal.cess.intr)}</td><td>${GSTUI.formatINR((cashBal.cess && cashBal.cess.fee || 0) + (cashBal.cess && cashBal.cess.pen || 0))}</td><td><strong>${GSTUI.formatINR(cashBal.cess && cashBal.cess.tot)}</strong></td></tr>
                </tbody>
              </table>`
            : `<div style="font-size:12px; color:var(--text-muted)">Tap <strong>Refresh Balances</strong> above to pull head-wise Cash Ledger balances.</div>`
        }
      </div>
    `;

    // 3. Electronic Credit (ITC) Ledger Balance + inline `Open` button on top-right
    const itcBal = (authSnap && authSnap.itcBalance) || null;
    const creditHtml = `
      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px">
          <div style="font-weight:700; font-size:12.5px">Electronic Credit (ITC) Ledger</div>
          ${
            isProActive
              ? `<button type="button" class="copy-pill" id="cd-open-credit-stmt" style="color:var(--primary); border-color:var(--primary-border)">${hasCreditStmt ? 'Open (Cached)' : 'Open'}</button>`
              : ''
          }
        </div>
        <table class="ledger-table tabular">
          <thead><tr><th>IGST</th><th>CGST</th><th>SGST</th><th>Cess</th><th>Total</th></tr></thead>
          <tbody>
            <tr>
              <td>${GSTUI.formatINR(itcBal ? itcBal.igstTaxBal : (legacyL && legacyL.igst_itc_bal) || 0)}</td>
              <td>${GSTUI.formatINR(itcBal ? itcBal.cgstTaxBal : (legacyL && legacyL.cgst_itc_bal) || 0)}</td>
              <td>${GSTUI.formatINR(itcBal ? itcBal.sgstTaxBal : (legacyL && legacyL.sgst_itc_bal) || 0)}</td>
              <td>${GSTUI.formatINR(itcBal ? itcBal.cessTaxBal : (legacyL && legacyL.cess_itc_bal) || 0)}</td>
              <td><strong>${GSTUI.formatINR(itcBal ? itcBal.op_tot : (Number((legacyL && legacyL.igst_itc_bal) || 0) + Number((legacyL && legacyL.cgst_itc_bal) || 0) + Number((legacyL && legacyL.sgst_itc_bal) || 0) + Number((legacyL && legacyL.cess_itc_bal) || 0)))}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    // 4. RCM Liability / ITC Ledger + inline `Open` button on top-right (FY 2024-25+)
    const rcmCls = (authSnap && authSnap.rcmBalance && authSnap.rcmBalance.clsBal) || null;
    const rcmHtml =
      Number(selectedFy) >= 2024
        ? `
          <div class="auth-card">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px">
              <div style="font-weight:700; font-size:12.5px">RCM Liability / ITC Ledger</div>
              ${
                isProActive
                  ? `<button type="button" class="copy-pill" id="cd-open-rcm-stmt" style="color:var(--primary); border-color:var(--primary-border)">Open</button>`
                  : ''
              }
            </div>
            <table class="ledger-table tabular">
              <thead><tr><th>IGST</th><th>CGST</th><th>SGST</th><th>Cess</th></tr></thead>
              <tbody>
                <tr>
                  <td>${GSTUI.formatINR(rcmCls ? rcmCls.iamt : (legacyL && legacyL.igst_rcm_bal) || 0)}</td>
                  <td>${GSTUI.formatINR(rcmCls ? rcmCls.camt : (legacyL && legacyL.cgst_rcm_bal) || 0)}</td>
                  <td>${GSTUI.formatINR(rcmCls ? rcmCls.samt : (legacyL && legacyL.sgst_rcm_bal) || 0)}</td>
                  <td>${GSTUI.formatINR(rcmCls ? rcmCls.csamt : (legacyL && legacyL.cess_rcm_bal) || 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        `
        : '';

    const devPreview = AppState.settings && AppState.settings.devUnlocked && authSnap && authSnap.devItcPreview;
    const devHtml = devPreview
      ? `
        <div class="auth-card" style="border-style:dashed">
          <div style="font-weight:700; font-size:12px; color:var(--primary); margin-bottom:4px">Dev Stage: Provisional &amp; Blocked ITC</div>
          <pre class="mono" style="font-size:10px; white-space:pre-wrap; margin:0; max-height:140px; overflow:auto">${GSTUI.esc(JSON.stringify(devPreview, null, 2))}</pre>
        </div>
      `
      : '';

    return `${asOnBannerHtml}${dashboardLedgerHtml}${cashHtml}${creditHtml}${rcmHtml}${devHtml}`;
  }

  async function ensureClientSessionInteractive(tp) {
    const check = await ensureValidPortalSession(tp.gstin);
    if (check.valid) return true;
    GSTUI.toast('Sign in to GST Portal first to fetch live portal records.', 'info', 2600);
    openPortalLoginSheet(
      tp,
      (AppState.clientDetail && AppState.clientDetail.activeTab) || 'profile',
      (AppState.clientDetail && AppState.clientDetail.fy) || AppState.fy
    );
    return false;
  }

  function openDedicatedReturnWorkspace(tp, retRow, fy, uPref) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const rtype = String(retRow.returnType || '').toUpperCase();
    const isFiled = String(retRow.status || '').toLowerCase() === 'filed';
    const isSupported = global.GSTPremiumUI ? GSTPremiumUI.isSupportedPdfReturn(rtype, fy) : false;

    GSTUI.openSheet(
      `${rtype} · ${retRow.taxp || retRow.periodKey} (FY ${fyLabel})`,
      `
        <div class="detail-kv">
          <div class="kv-card">
            <div class="kv-label">Status</div>
            <div class="kv-value" style="color:${isFiled ? 'var(--emerald)' : 'var(--amber)'}">${GSTUI.esc(retRow.status || 'Pending')}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">${isFiled ? 'Filed Date' : 'Due Date'}</div>
            <div class="kv-value tabular">${GSTUI.esc(isFiled ? (retRow.dof || '—') : (retRow.dueDate ? GSTEngine.formatShortDate(retRow.dueDate) : '—'))}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">ARN</div>
            <div class="kv-value mono" style="font-size:11.5px">${GSTUI.esc(retRow.arn || '—')}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">Filing Mode</div>
            <div class="kv-value">${GSTUI.esc(retRow.mof || '—')}</div>
          </div>
        </div>
        ${
          isFiled && isSupported
            ? `<div class="btn-grid" style="margin-top:8px">
                <button type="button" class="btn btn-primary" id="rs-open-pdf">${GSTUI.ICONS.filePdf} Open PDF</button>
                <button type="button" class="btn" id="rs-share-pdf">${GSTUI.ICONS.share} Share PDF</button>
              </div>`
            : ''
        }
      `
    );

    const openPdfBtn = document.getElementById('rs-open-pdf');
    if (openPdfBtn) {
      openPdfBtn.onclick = () => {
        GSTUI.closeSheet();
        GSTPremiumUI.handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureClientSessionInteractive);
      };
    }
    const sharePdfBtn = document.getElementById('rs-share-pdf');
    if (sharePdfBtn) {
      sharePdfBtn.onclick = () => {
        GSTUI.closeSheet();
        GSTPremiumUI.handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureClientSessionInteractive);
      };
    }
  }

  function closeReturnWorkspace() {
    const rv = AppState.returnView;
    AppState.returnView = null;
    if (rv && rv.gstin) {
      openClientDetailSheet(rv.gstin, 'returns', rv.fy);
    } else {
      switchTab('tracker');
    }
  }

  function openLedgerStatementWorkspace(tp, ledgerType, fy) {
    const fyNum = parseInt(String(fy || AppState.fy), 10);
    if (ledgerType === 'rcm' && fyNum < 2024) {
      GSTUI.toast('RCM Liability/ITC Statement is live from August 2024 (FY 2024-25 onward).', 'info', 3000);
      return;
    }
    GSTPremiumLicense.ensureProForFy(String(fyNum), () => {
      const main = document.getElementById('main-view');
      AppState.ledgerView = {
        gstin: tp.gstin,
        ledgerType,
        fy: String(fyNum),
      };
      AppState.tab = 'ledger_view';
      render('right');
      if (main) main.scrollTop = 0;
    });
  }

  function closeLedgerStatementView() {
    const lv = AppState.ledgerView;
    AppState.ledgerView = null;
    if (lv && lv.gstin) {
      openClientDetailSheet(lv.gstin, 'ledger', lv.fy);
    } else {
      switchTab('tracker');
    }
  }

  async function exportLedgerStatementExcel(tp, ledgerType, fyLabel, activeStmt) {
    const isCash = ledgerType === 'cash';
    const isRcm = ledgerType === 'rcm';
    const rows = Array.isArray(activeStmt && activeStmt.tr) ? activeStmt.tr : [];
    const sheetTitle = isRcm
      ? 'RCM Liability ITC'
      : isCash
      ? 'Cash Ledger'
      : 'Credit ITC Ledger';

    let headers = [];
    let bodyRowsXml = '';

    if (isRcm) {
      headers = [
        'S.No.',
        'Date',
        'Reference No.',
        'Return Period',
        'Description',
        '3.1(d) IGST',
        '3.1(d) CGST',
        '3.1(d) SGST',
        '3.1(d) Cess',
        '3.1(d) Total',
        '4A(2) IGST',
        '4A(2) Cess',
        '4A(2) Total',
        '4A(3) IGST',
        '4A(3) CGST',
        '4A(3) SGST',
        '4A(3) Cess',
        '4A(3) Total',
        'Closing IGST',
        'Closing CGST',
        'Closing SGST',
        'Closing Cess',
        'Closing Total',
      ];

      const opn = (activeStmt && activeStmt.opnbal) || {};
      const cls = (activeStmt && activeStmt.clsbal) || {};
      const opnTot = Number(opn.igst || 0) + Number(opn.cgst || 0) + Number(opn.sgst || 0) + Number(opn.cess || 0);
      const clsTot = Number(cls.igst || 0) + Number(cls.cgst || 0) + Number(cls.sgst || 0) + Number(cls.cess || 0);

      const makeRcmBalRow = (srNo, descLabel, balObj, totVal) =>
        '<Row>' +
        `<Cell ss:StyleID="sub"><Data ss:Type="Number">${srNo}</Data></Cell>` +
        `<Cell ss:StyleID="sub"><Data ss:Type="String">-</Data></Cell>` +
        `<Cell ss:StyleID="sub"><Data ss:Type="String">-</Data></Cell>` +
        `<Cell ss:StyleID="sub"><Data ss:Type="String">-</Data></Cell>` +
        `<Cell ss:StyleID="sub"><Data ss:Type="String">${xmlEsc(descLabel)}</Data></Cell>` +
        Array(13).fill('<Cell ss:StyleID="sub"><Data ss:Type="String">-</Data></Cell>').join('') +
        `<Cell ss:StyleID="subNum"><Data ss:Type="Number">${Number(balObj.igst || 0).toFixed(2)}</Data></Cell>` +
        `<Cell ss:StyleID="subNum"><Data ss:Type="Number">${Number(balObj.cgst || 0).toFixed(2)}</Data></Cell>` +
        `<Cell ss:StyleID="subNum"><Data ss:Type="Number">${Number(balObj.sgst || 0).toFixed(2)}</Data></Cell>` +
        `<Cell ss:StyleID="subNum"><Data ss:Type="Number">${Number(balObj.cess || 0).toFixed(2)}</Data></Cell>` +
        `<Cell ss:StyleID="subNum"><Data ss:Type="Number">${totVal.toFixed(2)}</Data></Cell>` +
        '</Row>';

      const txRowsXml = rows
        .map((r, idx) => {
          const d31 = r.inwardsup_3_1d || {};
          const a42 = r.itc4a2 || {};
          const a43 = r.itc4a3 || {};
          const cb = r.clsbal || {};
          const i31 = Number(d31.igst || 0);
          const c31 = Number(d31.cgst || 0);
          const s31 = Number(d31.sgst || 0);
          const cs31 = Number(d31.cess || 0);
          const tot31 = i31 + c31 + s31 + cs31;

          const i42 = Number(a42.igst || 0);
          const cs42 = Number(a42.cess || 0);
          const tot42 = i42 + cs42;

          const i43 = Number(a43.igst || 0);
          const c43 = Number(a43.cgst || 0);
          const s43 = Number(a43.sgst || 0);
          const cs43 = Number(a43.cess || 0);
          const tot43 = i43 + c43 + s43 + cs43;

          const iCb = Number(cb.igst || 0);
          const cCb = Number(cb.cgst || 0);
          const sCb = Number(cb.sgst || 0);
          const csCb = Number(cb.cess || 0);
          const totCb = iCb + cCb + sCb + csCb;

          return (
            '<Row>' +
            `<Cell><Data ss:Type="Number">${idx + 2}</Data></Cell>` +
            `<Cell><Data ss:Type="String">${xmlEsc(r.trandt || '-')}</Data></Cell>` +
            `<Cell><Data ss:Type="String">${xmlEsc(r.refno || '-')}</Data></Cell>` +
            `<Cell><Data ss:Type="String">${xmlEsc(r.rtnprd || '-')}</Data></Cell>` +
            `<Cell><Data ss:Type="String">${xmlEsc(r.desc || '-')}</Data></Cell>` +
            [i31, c31, s31, cs31, tot31, i42, cs42, tot42, i43, c43, s43, cs43, tot43, iCb, cCb, sCb, csCb, totCb]
              .map((v) => `<Cell ss:StyleID="num"><Data ss:Type="Number">${v.toFixed(2)}</Data></Cell>`)
              .join('') +
            '</Row>'
          );
        })
        .join('');

      bodyRowsXml =
        makeRcmBalRow(1, 'Opening Balance', opn, opnTot) +
        txRowsXml +
        makeRcmBalRow(rows.length + 2, 'Closing Balance', cls, clsTot);
    } else if (isCash) {
      const subHeads = ['Tax', 'Interest', 'Penalty', 'Fee', 'Others', 'Total'];
      headers = [
        'Sr. No.',
        'Date of deposit/Debit',
        'Time of deposit',
        'Reporting date (by bank)',
        'Reference No.',
        'Tax Period, if applicable',
        'Description',
        'Transaction Type (Debit/Credit)',
        ...subHeads.map((h) => `IGST Amt ${h}`),
        ...subHeads.map((h) => `CGST Amt ${h}`),
        ...subHeads.map((h) => `SGST Amt ${h}`),
        ...subHeads.map((h) => `CESS Amt ${h}`),
        ...subHeads.map((h) => `IGST Bal ${h}`),
        ...subHeads.map((h) => `CGST Bal ${h}`),
        ...subHeads.map((h) => `SGST Bal ${h}`),
        ...subHeads.map((h) => `CESS Bal ${h}`),
      ];

      const expandHead = (obj) => {
        const o = obj || {};
        return [
          Number(o.tx || 0),
          Number(o.intr || 0),
          Number(o.pen || 0),
          Number(o.fee || 0),
          Number(o.oth || 0),
          Number(o.tot || 0),
        ];
      };

      bodyRowsXml =
        rows.length === 0
          ? `<Row><Cell><Data ss:Type="String">No entries in selected range</Data></Cell></Row>`
          : rows
              .map((r, idx) => {
                const isBalRow = !r.tr_typ;
                const stTxt = isBalRow ? ' ss:StyleID="sub"' : '';
                const stNum = isBalRow ? ' ss:StyleID="subNum"' : ' ss:StyleID="num"';
                const trTypeLabel = r.tr_typ === 'Cr' ? 'Credit' : r.tr_typ === 'Dr' ? 'Debit' : (r.tr_typ || '-');
                const amtCells = isBalRow
                  ? Array(24).fill(`<Cell${stTxt}><Data ss:Type="String">-</Data></Cell>`).join('')
                  : [
                      ...expandHead(r.igst),
                      ...expandHead(r.cgst),
                      ...expandHead(r.sgst),
                      ...expandHead(r.cess),
                    ]
                      .map((v) => `<Cell${stNum}><Data ss:Type="Number">${v.toFixed(2)}</Data></Cell>`)
                      .join('');
                const balCells = [
                  ...expandHead(r.igstbal),
                  ...expandHead(r.cgstbal),
                  ...expandHead(r.sgstbal),
                  ...expandHead(r.cessbal),
                ]
                  .map((v) => `<Cell${stNum}><Data ss:Type="Number">${v.toFixed(2)}</Data></Cell>`)
                  .join('');

                return (
                  '<Row>' +
                  `<Cell${stTxt}><Data ss:Type="Number">${idx + 1}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.dpt_dt || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.dpt_time || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.rpt_dt || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.refNo || r.ref_no || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.ret_period || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.desc || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(trTypeLabel)}</Data></Cell>` +
                  amtCells +
                  balCells +
                  '</Row>'
                );
              })
              .join('');
    } else {
      headers = [
        'Sr. No.',
        'Date',
        'Reference No.',
        'Tax Period',
        'Description',
        'Transaction Type',
        'Credit/Debit IGST',
        'Credit/Debit CGST',
        'Credit/Debit SGST',
        'Credit/Debit Cess',
        'Credit/Debit Total',
        'Balance IGST',
        'Balance CGST',
        'Balance SGST',
        'Balance Cess',
        'Total Running Balance',
      ];

      bodyRowsXml =
        rows.length === 0
          ? `<Row><Cell><Data ss:Type="String">No entries in selected range</Data></Cell></Row>`
          : rows
              .map((r, idx) => {
                const isBalRow = !r.tr_typ;
                const stTxt = isBalRow ? ' ss:StyleID="sub"' : '';
                const stNum = isBalRow ? ' ss:StyleID="subNum"' : ' ss:StyleID="num"';
                const trTypeLabel = r.tr_typ === 'Cr' ? 'Credit' : r.tr_typ === 'Dr' ? 'Debit' : (r.tr_typ || '-');
                const numCols = [
                  Number(r.igstTaxAmt || 0),
                  Number(r.cgstTaxAmt || 0),
                  Number(r.sgstTaxAmt || 0),
                  Number(r.cessTaxAmt || 0),
                  Number(r.tot_tr_amt || 0),
                  Number(r.igstTaxBal || 0),
                  Number(r.cgstTaxBal || 0),
                  Number(r.sgstTaxBal || 0),
                  Number(r.cessTaxBal || 0),
                  Number(r.tot_rng_bal || 0),
                ];

                return (
                  '<Row>' +
                  `<Cell${stTxt}><Data ss:Type="Number">${idx + 1}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.dt || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.ref_no || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.ret_period || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(r.desc || '-')}</Data></Cell>` +
                  `<Cell${stTxt}><Data ss:Type="String">${xmlEsc(trTypeLabel)}</Data></Cell>` +
                  numCols.map((v) => `<Cell${stNum}><Data ss:Type="Number">${v.toFixed(2)}</Data></Cell>`).join('') +
                  '</Row>'
                );
              })
              .join('');
    }

    const titleRowXml =
      `<Row ss:Height="22"><Cell ss:StyleID="title"><Data ss:Type="String">${xmlEsc(sheetTitle)} · ${xmlEsc(tp.legalName || tp.tradeName || tp.gstin)} (${xmlEsc(tp.gstin)}) · FY ${xmlEsc(fyLabel)}</Data></Cell></Row>`;
    const headerRowXml =
      '<Row ss:Height="22">' +
      headers.map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`).join('') +
      '</Row>';

    const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="title"><Font ss:Bold="1" ss:Size="11" ss:Color="#0F172A"/></Style>
  <Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#002060" ss:Pattern="Solid"/></Style>
  <Style ss:ID="num"><NumberFormat ss:Format="#,##0.00"/></Style>
  <Style ss:ID="sub"><Font ss:Bold="1"/><Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/></Style>
  <Style ss:ID="subNum"><Font ss:Bold="1"/><Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/><NumberFormat ss:Format="#,##0.00"/></Style>
 </Styles>
 <Worksheet ss:Name="${xmlEsc(sheetTitle)}">
  <Table>
   ${titleRowXml}
   ${headerRowXml}
   ${bodyRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

    const filePrefix = isRcm ? 'RCMLedger' : isCash ? 'CashLedger' : 'CreditLedger';
    const fileName = `${filePrefix}_${tp.gstin}_FY${fyLabel}.xls`;
    await GSTHttp.exportFile(fileName, workbookXml, 'application/vnd.ms-excel');
    GSTUI.toast(`Exported ${fileName}.`, 'success');
  }

  async function renderLedgerStatementWorkspace() {
    const lv = AppState.ledgerView;
    if (!lv) return;
    const tp = await GSTDB.db.taxpayers.get(lv.gstin);
    if (!tp) {
      closeLedgerStatementView();
      return;
    }

    const ledgerType = lv.ledgerType || 'cash';
    const isCash = ledgerType === 'cash';
    const isRcm = ledgerType === 'rcm';
    let selectedFy = String(lv.fy || AppState.fy);
    if (isRcm && Number(selectedFy) < 2024) selectedFy = '2024';
    lv.fy = selectedFy;

    const fyNum = parseInt(selectedFy, 10);
    const fyLabel = `${fyNum}-${String(fyNum + 1).slice(-2)}`;
    const fullFyPeriodLabel = `Apr ${fyNum} – Mar ${fyNum + 1}`;
    const rcmMinIso = '2024-08-01';
    const minEffectiveIso = isRcm
      ? (tp.activeFrom && tp.activeFrom > rcmMinIso ? tp.activeFrom : rcmMinIso)
      : (tp.activeFrom || '');

    const { fyStart, effectiveEnd } = GSTPremiumApi.getFyDateBounds(fyNum, minEffectiveIso);
    const toIso = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const defaultFromIso = toIso(fyStart);
    const defaultToIso = toIso(effectiveEnd < fyStart ? fyStart : effectiveEnd);
    const minAttr = minEffectiveIso ? `min="${GSTUI.esc(minEffectiveIso)}"` : '';

    const cachedStmt = await GSTDB.getLedgerStatement(tp.gstin, selectedFy, ledgerType);
    const authSnap = await GSTDB.getAuthSnapshot(tp.gstin);
    const rcmCls =
      (cachedStmt && cachedStmt.clsbal) ||
      (authSnap && authSnap.rcmBalance && authSnap.rcmBalance.clsBal) ||
      {};

    const renderRows = (stObj) => {
      const rows = Array.isArray(stObj && stObj.tr) ? stObj.tr : [];
      if (isRcm) {
        const opn = (stObj && stObj.opnbal) || {};
        const cls = (stObj && stObj.clsbal) || {};
        const opnTot = Number(opn.igst || 0) + Number(opn.cgst || 0) + Number(opn.sgst || 0) + Number(opn.cess || 0);
        const clsTot = Number(cls.igst || 0) + Number(cls.cgst || 0) + Number(cls.sgst || 0) + Number(cls.cess || 0);
        if (rows.length === 0 && !stObj) {
          return `<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:18px">No entries loaded yet for FY ${GSTUI.esc(fyLabel)}. Tap <strong>Full FY</strong> or <strong>Fetch</strong> above.</td></tr>`;
        }
        const openRowHtml = `
          <tr style="font-weight:700; background:var(--surface-subtle)">
            <td>-</td>
            <td>Opening Balance</td>
            <td style="text-align:right">-</td>
            <td style="text-align:right">-</td>
            <td style="text-align:right">${GSTUI.formatINR(opnTot)}</td>
          </tr>
        `;
        const bodyRowsHtml = rows
          .map((r) => {
            const d31 = r.inwardsup_3_1d || {};
            const a42 = r.itc4a2 || {};
            const a43 = r.itc4a3 || {};
            const cb = r.clsbal || {};
            const sum31 = Number(d31.igst || 0) + Number(d31.cgst || 0) + Number(d31.sgst || 0) + Number(d31.cess || 0);
            const sumItc = Number(a42.igst || 0) + Number(a42.cess || 0) + Number(a43.igst || 0) + Number(a43.cgst || 0) + Number(a43.sgst || 0) + Number(a43.cess || 0);
            const sumCb = Number(cb.igst || 0) + Number(cb.cgst || 0) + Number(cb.sgst || 0) + Number(cb.cess || 0);
            return `
              <tr>
                <td>
                  <div>${GSTUI.esc(r.trandt || '-')}</div>
                  ${r.refno ? `<div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.refno)}</div>` : ''}
                </td>
                <td>
                  <div>${GSTUI.esc(r.desc || '-')}</div>
                  ${r.rtnprd ? `<div style="font-size:9.5px; color:var(--text-muted)">Prd ${GSTUI.esc(r.rtnprd)}</div>` : ''}
                </td>
                <td style="text-align:right">${GSTUI.formatINR(sum31)}</td>
                <td style="text-align:right">${GSTUI.formatINR(sumItc)}</td>
                <td style="text-align:right; font-weight:700">${GSTUI.formatINR(sumCb)}</td>
              </tr>
            `;
          })
          .join('');
        const closeRowHtml = `
          <tr style="font-weight:700; background:var(--surface-subtle)">
            <td>-</td>
            <td>Closing Balance</td>
            <td style="text-align:right">-</td>
            <td style="text-align:right">-</td>
            <td style="text-align:right">${GSTUI.formatINR(clsTot)}</td>
          </tr>
        `;
        return `${openRowHtml}${bodyRowsHtml}${closeRowHtml}`;
      }

      if (rows.length === 0) {
        return `<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:18px">No entries loaded yet for FY ${GSTUI.esc(fyLabel)}. Tap <strong>Full FY</strong> or <strong>Fetch</strong> above.</td></tr>`;
      }
      return rows
        .map((r) => {
          const isBalRow = !r.tr_typ;
          const dt = isCash ? r.dpt_dt || '-' : r.dt || '-';
          const ref = isCash ? r.refNo || r.ref_no || '' : r.ref_no || '';
          const trColor = r.tr_typ === 'Cr' ? 'var(--emerald)' : r.tr_typ === 'Dr' ? 'var(--rose)' : 'inherit';
          return `
            <tr style="${isBalRow ? 'font-weight:700; background:var(--surface-subtle)' : ''}">
              <td>
                <div>${GSTUI.esc(dt)}</div>
                ${ref && ref !== '-' ? `<div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(ref)}</div>` : ''}
              </td>
              <td>
                <div>${GSTUI.esc(r.desc || '-')}</div>
                ${r.ret_period && r.ret_period !== '-' ? `<div style="font-size:9.5px; color:var(--text-muted)">Prd ${GSTUI.esc(r.ret_period)}</div>` : ''}
              </td>
              <td style="color:${trColor}"><strong>${GSTUI.esc(r.tr_typ || '-')}</strong></td>
              <td style="text-align:right">${isBalRow ? '-' : GSTUI.formatINR(r.tot_tr_amt || 0)}</td>
              <td style="text-align:right; font-weight:700">${GSTUI.formatINR(r.tot_rng_bal || 0)}</td>
            </tr>
          `;
        })
        .join('');
    };

    const formatStmtPeriodBanner = (stObj) => {
      if (!stObj) return `Period: ${fullFyPeriodLabel} · 0 entries`;
      const count = Array.isArray(stObj.tr) ? stObj.tr.length : 0;
      if (stObj.isCustomRange) {
        const f = stObj.fr_dt || stObj.frdt || '';
        const t = stObj.to_dt || stObj.todt || '';
        return `Period: ${f} – ${t} · ${count} entries`;
      }
      return `Period: ${fullFyPeriodLabel} · ${count} entries`;
    };

    const initialPeriodText = formatStmtPeriodBanner(cachedStmt);

    const main = document.getElementById('main-view');
    if (!main) return;
    main.innerHTML = `
      <div class="client-detail-view">
        <div class="section-bar" style="margin-top:0">
          <button type="button" class="picker-btn compact" id="lv-fy-btn">
            <span>FY ${GSTUI.esc(fyLabel)}</span>
            ${GSTUI.ICONS.chevDown}
          </button>
          <button type="button" class="btn btn-sm btn-primary" id="lv-full-fy-btn">
            ${GSTUI.ICONS.refresh} Full FY
          </button>
        </div>

        <div class="auth-card" style="padding:10px 12px">
          <div id="lv-meta-line" style="font-size:11.5px; font-weight:700; color:var(--text); margin-bottom:4px">${GSTUI.esc(initialPeriodText)}</div>
          ${
            isRcm
              ? `<div id="lv-rcm-cls-line" style="font-size:10.5px; color:var(--text-secondary); margin-bottom:8px" class="tabular">
                  Closing Bal — IGST: ${GSTUI.formatINR(rcmCls.iamt ?? rcmCls.igst ?? 0)} · CGST: ${GSTUI.formatINR(rcmCls.camt ?? rcmCls.cgst ?? 0)} · SGST: ${GSTUI.formatINR(rcmCls.samt ?? rcmCls.sgst ?? 0)} · Cess: ${GSTUI.formatINR(rcmCls.csamt ?? rcmCls.cess ?? 0)}
                </div>`
              : ''
          }
          <div style="display:grid; grid-template-columns:1fr 1fr auto; gap:6px; align-items:end">
            <div>
              <label for="lv-from-dt" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">From</label>
              <input type="date" class="input" id="lv-from-dt" ${minAttr} value="${defaultFromIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
            </div>
            <div>
              <label for="lv-to-dt" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">To</label>
              <input type="date" class="input" id="lv-to-dt" ${minAttr} value="${defaultToIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="lv-range-btn" style="height:34px; padding:0 11px">Fetch</button>
          </div>
        </div>

        <div class="sticky-table-box">
          <table class="hist-table tabular">
            <thead>
              ${
                isRcm
                  ? '<tr><th>Date / Ref</th><th>Particulars</th><th style="text-align:right">3.1(d)</th><th style="text-align:right">4A(2)+(3)</th><th style="text-align:right">Closing</th></tr>'
                  : '<tr><th>Date / Ref</th><th>Particulars</th><th>Dr/Cr</th><th style="text-align:right">Amount</th><th style="text-align:right">Bal</th></tr>'
              }
            </thead>
            <tbody id="lv-tbody">${renderRows(cachedStmt)}</tbody>
          </table>
        </div>

        <div class="seg-tabs-3" style="margin-top:8px; background:transparent; border:none; padding:0; gap:6px">
          <button type="button" class="btn btn-primary" id="lv-pdf-btn" style="height:40px; font-size:12px">${GSTUI.ICONS.filePdf} Open PDF</button>
          <button type="button" class="btn" id="lv-share-btn" style="height:40px; font-size:12px">${GSTUI.ICONS.share} Share PDF</button>
          <button type="button" class="btn" id="lv-excel-btn" style="height:40px; font-size:12px">${GSTUI.ICONS.fileExcel} Export Excel</button>
        </div>
      </div>
    `;

    let activeStmt = cachedStmt || {
      fr_dt: `Apr ${fyNum}`,
      to_dt: `Mar ${fyNum + 1}`,
      frdt: `Apr ${fyNum}`,
      todt: `Mar ${fyNum + 1}`,
      isCustomRange: false,
      tr: [],
    };

    const isoToDDMM = (isoStr) => {
      const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    };

    const fetchFullFyStmt = async () => {
      const valid = await ensureClientSessionInteractive(tp);
      if (!valid) return;
      const fullBtn = document.getElementById('lv-full-fy-btn');
      if (fullBtn) {
        fullBtn.disabled = true;
        fullBtn.textContent = 'Fetching...';
      }
      try {
        GSTUI.toast(`Fetching FY ${fyLabel} statement...`, 'info', 1600);
        if (isRcm) {
          const [clsRes, detRes] = await Promise.all([
            GSTPremiumApi.fetchRcmClosingBalance(AppState.settings).catch(() => null),
            GSTPremiumApi.fetchRcmLedgerStatement(selectedFy, AppState.settings, tp.activeFrom || ''),
          ]);
          await GSTDB.saveLedgerStatement(tp.gstin, selectedFy, 'rcm', detRes);
          activeStmt = detRes;
          const cls = (detRes && detRes.clsbal) || (clsRes && clsRes.clsBal) || {};
          const clsEl = document.getElementById('lv-rcm-cls-line');
          if (clsEl) {
            clsEl.textContent = `Closing Bal — IGST: ${GSTUI.formatINR(cls.iamt ?? cls.igst ?? 0)} · CGST: ${GSTUI.formatINR(cls.camt ?? cls.cgst ?? 0)} · SGST: ${GSTUI.formatINR(cls.samt ?? cls.sgst ?? 0)} · Cess: ${GSTUI.formatINR(cls.csamt ?? cls.cess ?? 0)}`;
          }
          const metaEl = document.getElementById('lv-meta-line');
          if (metaEl) metaEl.textContent = formatStmtPeriodBanner(detRes);
          const tbodyEl = document.getElementById('lv-tbody');
          if (tbodyEl) tbodyEl.innerHTML = renderRows(detRes);
        } else {
          const fresh = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(selectedFy, AppState.settings, null, tp.activeFrom || '')
            : await GSTPremiumApi.fetchCreditLedgerStatement(selectedFy, AppState.settings, null, tp.activeFrom || '');
          await GSTDB.saveLedgerStatement(tp.gstin, selectedFy, ledgerType, fresh);
          activeStmt = fresh;
          const metaEl = document.getElementById('lv-meta-line');
          if (metaEl) metaEl.textContent = formatStmtPeriodBanner(fresh);
          const tbodyEl = document.getElementById('lv-tbody');
          if (tbodyEl) tbodyEl.innerHTML = renderRows(fresh);
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to fetch statement.', 'error', 4000);
      } finally {
        if (fullBtn) {
          fullBtn.disabled = false;
          fullBtn.innerHTML = `${GSTUI.ICONS.refresh} Full FY`;
        }
      }
    };

    // Auto-fetch if nothing cached yet or if cached under older pre-v2.0.11 schema
    const hasCurrentSchema = Boolean(
      cachedStmt &&
        Number(cachedStmt.stmtSchemaVer || 0) >= 2 &&
        Array.isArray(cachedStmt.tr) &&
        cachedStmt.tr.length > 0
    );
    if (!hasCurrentSchema) {
      fetchFullFyStmt();
    }

    document.getElementById('lv-fy-btn').onclick = () => {
      const baseOpts = getClientFyOptions(tp);
      const validOpts = isRcm ? baseOpts.filter((o) => Number(o.value) >= 2024) : baseOpts;
      GSTUI.openSheet(
        'Select Financial Year',
        `
          <div class="option-list">
            ${validOpts
              .map((o) => {
                const sel = String(o.value) === selectedFy;
                return `<button type="button" class="option-row ${sel ? 'active' : ''}" data-lv-fy="${GSTUI.esc(o.value)}"><span>FY ${GSTUI.esc(o.full)}</span><span>${sel ? '✓' : ''}</span></button>`;
              })
              .join('')}
          </div>
        `
      );
      document.querySelectorAll('[data-lv-fy]').forEach((btn) => {
        btn.onclick = () => {
          const nextFy = btn.dataset.lvFy;
          GSTUI.closeSheet();
          openLedgerStatementWorkspace(tp, ledgerType, nextFy);
        };
      });
    };

    document.getElementById('lv-full-fy-btn').onclick = fetchFullFyStmt;

    document.getElementById('lv-range-btn').onclick = async () => {
      const fIso = document.getElementById('lv-from-dt').value;
      const tIso = document.getElementById('lv-to-dt').value;
      if (!fIso || !tIso) {
        GSTUI.toast('Select both From and To dates.', 'warning');
        return;
      }
      if (minEffectiveIso && fIso < minEffectiveIso) {
        GSTUI.toast(`From Date cannot precede ${GSTEngine.formatShortDate(minEffectiveIso)}.`, 'warning');
        return;
      }
      if (tIso < fIso) {
        GSTUI.toast('To Date must be after From Date.', 'warning');
        return;
      }
      const valid = await ensureClientSessionInteractive(tp);
      if (!valid) return;
      try {
        const customRange = { fdate: isoToDDMM(fIso), tdate: isoToDDMM(tIso) };
        GSTUI.toast(`Fetching ${customRange.fdate} – ${customRange.tdate}...`, 'info', 1400);
        if (isRcm) {
          const customRes = await GSTPremiumApi.fetchRcmLedgerStatement(selectedFy, AppState.settings, tp.activeFrom || '', customRange);
          activeStmt = customRes;
          const cls = (customRes && customRes.clsbal) || {};
          const clsEl = document.getElementById('lv-rcm-cls-line');
          if (clsEl) {
            clsEl.textContent = `Closing Bal — IGST: ${GSTUI.formatINR(cls.iamt ?? cls.igst ?? 0)} · CGST: ${GSTUI.formatINR(cls.camt ?? cls.cgst ?? 0)} · SGST: ${GSTUI.formatINR(cls.samt ?? cls.sgst ?? 0)} · Cess: ${GSTUI.formatINR(cls.csamt ?? cls.cess ?? 0)}`;
          }
          document.getElementById('lv-meta-line').textContent = formatStmtPeriodBanner(customRes);
          document.getElementById('lv-tbody').innerHTML = renderRows(customRes);
        } else {
          const customStmt = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(selectedFy, AppState.settings, customRange, tp.activeFrom || '')
            : await GSTPremiumApi.fetchCreditLedgerStatement(selectedFy, AppState.settings, customRange, tp.activeFrom || '');
          activeStmt = customStmt;
          document.getElementById('lv-meta-line').textContent = formatStmtPeriodBanner(customStmt);
          document.getElementById('lv-tbody').innerHTML = renderRows(customStmt);
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Custom range fetch failed.', 'error');
      }
    };

    const exportPdf = async (share) => {
      try {
        const docDef = isRcm
          ? GSTPremiumPdf.buildRcmLedgerStatementPdfDocDef(tp, activeStmt, fyLabel)
          : isCash
          ? GSTPremiumPdf.buildCashLedgerStatementPdfDocDef(tp, activeStmt, fyLabel)
          : GSTPremiumPdf.buildCreditLedgerStatementPdfDocDef(tp, activeStmt, fyLabel);
        const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
        const fileName = `${isRcm ? 'RCMLedger' : isCash ? 'CashLedger' : 'CreditLedger'}_${tp.gstin}_FY${fyLabel}.pdf`;
        await GSTPremiumUI.dispatchBase64File({
          base64,
          fileName,
          mimeType: 'application/pdf',
          share,
          saveToDownloads: false,
          title: `${tp.alias || tp.tradeName} · ${isRcm ? 'RCM' : isCash ? 'Cash' : 'Credit'} Ledger FY ${fyLabel}`,
        });
        if (share) GSTUI.toast(`Sharing ${fileName}...`, 'success');
      } catch (err) {
        GSTUI.toast(err.message || 'Ledger PDF failed.', 'error');
      }
    };

    document.getElementById('lv-pdf-btn').onclick = () => exportPdf(false);
    document.getElementById('lv-share-btn').onclick = () => exportPdf(true);
    document.getElementById('lv-excel-btn').onclick = () =>
      exportLedgerStatementExcel(tp, ledgerType, fyLabel, activeStmt);
  }

  // ------------------ MORE -> GSTR-1 & GSTR-3B DEDICATED WORKSPACES ------------------
  function buildClientExportSubFolder(tp, fyLabel) {
    const cleanGstin = String((tp && tp.gstin) || 'UNKNOWN').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const rawName = String((tp && (tp.alias || tp.tradeName || tp.legalName)) || 'Client').trim();
    const safeName = rawName.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'Client';
    const cleanFy = String(fyLabel || '').replace(/[^0-9-]/g, '');
    return cleanFy ? `${cleanGstin}_${safeName}/${cleanFy}` : `${cleanGstin}_${safeName}`;
  }

  function openSimpleReturnWorkspace(tp, returnType, fy) {
    const main = document.getElementById('main-view');
    const isCmp = returnType === 'CMP08';
    const stateObj = {
      gstin: tp.gstin,
      fy: String(fy || AppState.fy),
      activeTab: 'matrix',
      dropdown: null,
      running: false,
      cancelRequested: false,
      progressText: '',
    };
    if (isCmp) AppState.cmp08View = stateObj;
    else AppState.gstr7View = stateObj;
    AppState.tab = isCmp ? 'cmp08_view' : 'gstr7_view';
    render('right');
    if (main) main.scrollTop = 0;
  }

  async function renderSimpleReturnWorkspace(returnType) {
    const isCmp = returnType === 'CMP08';
    const gv = isCmp ? AppState.cmp08View : AppState.gstr7View;
    if (!gv) return;
    const tp = await GSTDB.db.taxpayers.get(gv.gstin);
    if (!tp) {
      closeGstrWorkspace(isCmp ? 'cmp08' : 'gstr7');
      return;
    }
    if (!gv.dropdown) {
      gv.dropdown = (await GSTDB.getReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL')) || null;
    }
    const allReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
    const syncedFysMap = await loadSyncedFyMetaMap(tp.gstin);
    const years = resolveMatrixYearsOffline(gv.dropdown, tp, allReturns);
    const months = GSTConfig.MONTHS_FY;
    const today = new Date().toISOString().slice(0, 10);
    const retLookup = {};
    for (const r of allReturns || []) {
      const rt = String(r.returnType || '').toUpperCase();
      if (rt === returnType || (isCmp && (rt === 'GSTR4' || rt === 'GSTR4X'))) {
        const key = `${r.fy}_${r.periodKey}`;
        if (!retLookup[key] || rt === returnType) {
          retLookup[key] = r;
        }
      }
    }

    const rowsHtml = years
      .map((yr) => {
        const compQuarters = new Set();
        const hasDd = Array.isArray(yr.months) && yr.months.length > 0;
        if (hasDd) {
          for (const m of yr.months) {
            const mm = String(m.value || '').slice(0, 2);
            if (m.rt === 'CO') {
              if (mm === '13') compQuarters.add('Q1');
              else if (mm === '14') compQuarters.add('Q2');
              else if (mm === '15') compQuarters.add('Q3');
              else if (mm === '16') compQuarters.add('Q4');
            }
          }
        }
        const activeFrom = String((tp && tp.activeFrom) || '');
        const cancelledOn = /cancel/i.test(String((tp && tp.status) || '')) ? String((tp && tp.cancelledOn) || '') : '';
        if (isCmp) {
          const cells = ['Q1', 'Q2', 'Q3', 'Q4']
            .map((qk) => {
              const qEndKey = GSTEngine.getQuarterMeta(qk).endMonthKey;
              const rec = retLookup[`${yr.fy}_${qk}`] || (qEndKey ? retLookup[`${yr.fy}_${qEndKey}`] : null);
              const qRange = GSTEngine.getPeriodDateRange(yr.fy, qk);
              const outOfReg = qRange && ((activeFrom && qRange.end < activeFrom) || (cancelledOn && qRange.start > cancelledOn));
              const isComp = hasDd ? (yr.allComp || compQuarters.has(qk)) : (yr.allComp || tp.gstType === 'COMPOSITION');
              if (rec && String(rec.status || '').toLowerCase() === 'filed') {
                const isG4 = String(rec.returnType || '').toUpperCase().startsWith('GSTR4');
                return `<td><span class="m-cell m-filed" title="${isG4 ? 'Filed (GSTR-4)' : 'Filed'}">✓</span></td>`;
              }
              if (outOfReg && !rec) return `<td><span class="m-cell m-na-txt" title="N/A">N/A</span></td>`;
              if (!isComp && !rec) return `<td><span class="m-cell m-reg" title="Regular Scheme">REG</span></td>`;
              if (qRange && qRange.end >= today) return `<td><span class="m-cell m-notdue" title="Not Due">ND</span></td>`;
              if (String(yr.fy) === '2017' || String(yr.fy) === '2018') return `<td><span class="m-cell m-na-txt" title="N/A">N/A</span></td>`;
              if (syncedFysMap[String(yr.fy)]) return `<td><span class="m-cell m-pending" title="Pending">•</span></td>`;
              return `<td><span class="m-cell m-unavl" title="Not Available">—</span></td>`;
            })
            .join('');
          return `<tr><td class="sticky-col"><div style="font-weight:700; font-size:11px">${GSTUI.esc(yr.year)}</div></td>${cells}</tr>`;
        }
        const cells = months
          .map((mo) => {
            const rec = retLookup[`${yr.fy}_${mo.key}`];
            if (rec && String(rec.status || '').toLowerCase() === 'filed') return `<td><span class="m-cell m-filed" title="Filed">✓</span></td>`;
            if (tp.gstType !== 'TDS' && !rec) return `<td><span class="m-cell m-na-txt" title="N/A">N/A</span></td>`;
            const range = GSTEngine.getPeriodDateRange(yr.fy, mo.key);
            if (range && range.end > today) return `<td><span class="m-cell m-notdue" title="Not Due">ND</span></td>`;
            if (syncedFysMap[String(yr.fy)]) return `<td><span class="m-cell m-pending" title="Pending">•</span></td>`;
            return `<td><span class="m-cell m-unavl" title="Not Available">—</span></td>`;
          })
          .join('');
        return `<tr><td class="sticky-col"><div style="font-weight:700; font-size:11px">${GSTUI.esc(yr.year)}</div></td>${cells}</tr>`;
      })
      .join('');

    const headCols = isCmp
      ? ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => `<th>${q}</th>`).join('')
      : months.map((m) => `<th>${GSTUI.esc(m.short)}</th>`).join('');

    const main = document.getElementById('main-view');
    if (!main) return;
    main.innerHTML = `
      <div class="client-detail-view">
        <div class="gstr-sticky-head">
          <div class="seg-tabs-3" style="grid-template-columns:1fr; margin-bottom:8px">
            <button type="button" class="seg-tab active">Matrix</button>
          </div>
          <div class="section-bar" style="margin:0; justify-content:space-between; gap:6px">
            <button type="button" class="btn btn-sm btn-primary" id="sws-refresh" ${gv.running ? 'disabled' : ''}>${GSTUI.ICONS.refresh} Refresh</button>
            <button type="button" class="btn btn-sm" id="sws-full-refresh" ${gv.running ? 'disabled' : ''}>Full Refresh</button>
          </div>
          ${
            gv.running
              ? `<div class="gstr-run-bar" style="margin-top:7px; margin-bottom:0">
                  <span id="sws-progress-text" style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(gv.progressText || 'Syncing...')}</span>
                  <button type="button" class="btn btn-danger" id="sws-stop-btn">Stop</button>
                </div>`
              : ''
          }
        </div>
        <div class="sticky-table-box tall" style="overflow-x:auto">
          <table class="matrix-table tabular">
            <thead><tr><th class="sticky-col">FY</th>${headCols}</tr></thead>
            <tbody>${rowsHtml || `<tr><td colspan="13" style="text-align:center; padding:18px; color:var(--text-secondary)">Not applicable</td></tr>`}</tbody>
          </table>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; font-size:10.5px; color:var(--text-muted); margin-top:7px">
          <span><strong style="color:var(--emerald)">✓</strong> Filed</span>
          <span><strong style="color:var(--amber)">•</strong> Pending</span>
          <span><strong style="color:var(--violet)">CMP</strong> Comp</span>
          <span><strong style="color:var(--primary)">REG</strong> Reg</span>
          <span><strong style="color:var(--text-muted)">N/A</strong> N/A</span>
          <span><strong>ND</strong> Not Due</span>
          <span><strong>—</strong> Not Available</span>
        </div>
      </div>
    `;

    const refBtn = document.getElementById('sws-refresh');
    if (refBtn) refBtn.onclick = () => runMatrixReturnStatusSync(isCmp ? 'cmp08' : 'gstr7', tp, gv, false);
    const fullBtn = document.getElementById('sws-full-refresh');
    if (fullBtn) fullBtn.onclick = () => runMatrixReturnStatusSync(isCmp ? 'cmp08' : 'gstr7', tp, gv, true);
    const stopBtn = document.getElementById('sws-stop-btn');
    if (stopBtn) stopBtn.onclick = () => { gv.cancelRequested = true; };
  }

  function closeGstrWorkspace(kind) {
    const gv =
      kind === 'gstr1' ? AppState.gstr1View :
      kind === 'gstr3b' ? AppState.gstr3bView :
      kind === 'cmp08' ? AppState.cmp08View : AppState.gstr7View;
    if (gv && gv.running) {
      gv.cancelRequested = true;
      if (kind === 'gstr1') GSTPremiumApi.cancelGstr1Download();
    }
    if (kind === 'gstr1') AppState.gstr1View = null;
    else if (kind === 'gstr3b') AppState.gstr3bView = null;
    else if (kind === 'cmp08') AppState.cmp08View = null;
    else AppState.gstr7View = null;
    if (gv && gv.gstin) {
      openClientDetailSheet(gv.gstin, 'more', gv.fy);
    } else {
      switchTab('tracker');
    }
  }

  function openGstr1Workspace(tp, fy) {
    const main = document.getElementById('main-view');
    AppState.gstr1View = {
      gstin: tp.gstin,
      fy: String(fy || AppState.fy),
      activeTab: 'matrix',
      dropdown: null,
      rowsByFy: {},
      running: false,
      cancelRequested: false,
      progressText: '',
      isDownloading: false,
    };
    AppState.tab = 'gstr1_view';
    render('right');
    if (main) main.scrollTop = 0;
  }

  function openGstr3bWorkspace(tp, fy) {
    const main = document.getElementById('main-view');
    AppState.gstr3bView = {
      gstin: tp.gstin,
      fy: String(fy || AppState.fy),
      activeTab: 'matrix',
      dropdown: null,
      statusByFy: {},
      selectedPrds: new Set(),
      includeAutoPop: true,
      forcePull: false,
      running: false,
      cancelRequested: false,
      progressText: '',
    };
    AppState.tab = 'gstr3b_view';
    render('right');
    if (main) main.scrollTop = 0;
  }

  async function loadSyncedFyMetaMap(gstin) {
    const raw = await GSTDB.getAllReturnDataByType(gstin, 'MATRIX_SYNC_META');
    const out = {};
    for (const row of Object.values(raw || {})) {
      if (row && row.fy) out[String(row.fy)] = row.data || { fy: String(row.fy), syncedAt: row.updatedAt };
    }
    return out;
  }

  async function saveSyncedFyRowsToDb(gstin, targetFy, rows) {
    const byFy = {};
    for (const r of rows || []) {
      const f = String((r && r.fy) || targetFy);
      if (!byFy[f]) byFy[f] = [];
      byFy[f].push(r);
    }
    for (const [f, list] of Object.entries(byFy)) {
      if (list.length > 0) {
        await GSTDB.mergeReturnsForFY(gstin, f, list, { pruneMissingFiled: false });
      }
    }
    await GSTDB.saveReturnData(gstin, String(targetFy), 'MATRIX_SYNC_META', 'ALL', {
      fy: String(targetFy),
      syncedAt: new Date().toISOString(),
      count: Array.isArray(rows) ? rows.length : 0,
    });
  }

  function periodValueToReturnKey(rtnPrd) {
    const s = String(rtnPrd || '').trim();
    const mm = s.slice(0, 2);
    if (mm === '13') return 'Q1';
    if (mm === '14') return 'Q2';
    if (mm === '15') return 'Q3';
    if (mm === '16') return 'Q4';
    return mm;
  }

  async function syncFormDetailsIntoReturns(tp, fy, rtnPrd, formDetails) {
    if (!formDetails) return;
    const st = String(formDetails.status || '').toUpperCase();
    if (st !== 'FIL') return;
    const periodKey = periodValueToReturnKey(rtnPrd);
    const fyStr = String(fy);
    const normRec = {
      id: `${tp.gstin}_${fyStr}_GSTR3B_${periodKey}`,
      gstin: tp.gstin,
      fy: fyStr,
      returnType: 'GSTR3B',
      periodKey,
      taxp: String(formDetails.fm || formatRtnPrdShort(rtnPrd)),
      dof: String(formDetails.fil_dt || '').replace(/-/g, '/'),
      arn: formDetails.arn && formDetails.arn !== 'NA' ? String(formDetails.arn).trim() : '',
      mof: 'ONLINE',
      status: 'Filed',
      source: 'auth',
    };
    await GSTDB.mergeReturnsForFY(tp.gstin, fyStr, [normRec], { pruneMissingFiled: false });
  }

  async function runMatrixReturnStatusSync(kind, tp, gv, forceAll = false) {
    if (gv.running) return;
    const valid = await requireClientPortalSession(tp, gv.fy);
    if (!valid) return;

    const reRender =
      kind === 'gstr1' ? renderGstr1Workspace :
      kind === 'gstr3b' ? renderGstr3bWorkspace :
      kind === 'cmp08' ? () => renderSimpleReturnWorkspace('CMP08') :
      () => renderSimpleReturnWorkspace('GSTR7');
    const ptId =
      kind === 'gstr1' ? 'g1-progress-text' :
      kind === 'gstr3b' ? 'g3b-progress-text' : 'sws-progress-text';
    const currentFyNum = Number(GSTConfig.getCurrentFY());

    gv.running = true;
    gv.cancelRequested = false;
    gv.progressText = forceAll ? 'Force syncing all FYs...' : 'Preparing FY sync...';
    reRender();

    let syncedCnt = 0;
    let skippedCnt = 0;
    let failedCnt = 0;

    try {
      if (!gv.dropdown || forceAll) {
        gv.progressText = 'Fetching FY list (/dropdown)...';
        const ptDd = document.getElementById(ptId);
        if (ptDd) ptDd.textContent = gv.progressText;
        const dd = await GSTPremiumApi.fetchReturnsDropdown(AppState.settings);
        gv.dropdown = dd;
        await GSTDB.saveReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL', dd);
      }

      const allReturnsNow = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
      const syncedMap = await loadSyncedFyMetaMap(tp.gstin);
      const years = resolveMatrixYearsOffline(gv.dropdown, tp, allReturnsNow);

      const targets = [];
      for (const yr of years) {
        const fyNum = Number(yr.fy);
        if (fyNum > currentFyNum) continue;
        // Option B: skip every past FY already refreshed once (or marked allComp) unless Force Refresh is tapped
        if (!forceAll && fyNum < currentFyNum && (yr.allComp || Boolean(syncedMap[String(yr.fy)]))) {
          skippedCnt++;
          continue;
        }
        targets.push(yr);
      }

      if (targets.length === 0) {
        GSTUI.toast(`All ${skippedCnt} past FY(s) already synced locally (tap Force to re-check).`, 'info', 2600);
        return;
      }

      for (let i = 0; i < targets.length; i++) {
        if (gv.cancelRequested) {
          GSTUI.toast('Matrix sync stopped.', 'info', 2000);
          break;
        }
        const yr = targets[i];
        gv.progressText = `Syncing FY ${yr.year} (${i + 1}/${targets.length})...`;
        const pt = document.getElementById(ptId);
        if (pt) pt.textContent = gv.progressText;

        try {
          const rows = await GSTPremiumApi.fetchAuthReturnStatusForFy(tp.gstin, yr.fy, AppState.settings);
          await saveSyncedFyRowsToDb(tp.gstin, yr.fy, rows);
          if (gv.rowsByFy) delete gv.rowsByFy[String(yr.fy)];
          if (gv.statusByFy) delete gv.statusByFy[String(yr.fy)];
          syncedCnt++;
        } catch (err) {
          failedCnt++;
          if (err && err.isAuthExpired) {
            AppState.activeSession = null;
            GSTUI.toast('Session expired — Matrix sync stopped.', 'warning', 3200);
            break;
          }
          GSTUI.toast(`FY ${yr.year}: ${err.message || 'Sync failed'}`, 'warning', 2600);
        }

        if (i < targets.length - 1 && !gv.cancelRequested) {
          await waitMs(getPacedDelayMs());
        }
      }

      await loadData();
      if (!gv.cancelRequested) {
        const parts = [`Synced ${syncedCnt} FY(s)`];
        if (skippedCnt > 0) parts.push(`Skipped ${skippedCnt} cached`);
        if (failedCnt > 0) parts.push(`${failedCnt} failed`);
        GSTUI.toast(parts.join(' · '), failedCnt ? 'warning' : 'success', 3000);
      }
    } catch (err) {
      if (err && err.isAuthExpired) {
        AppState.activeSession = null;
        await requireClientPortalSession(tp, gv.fy);
      } else {
        GSTUI.toast(err.message || 'Matrix refresh failed.', 'error', 3500);
      }
    } finally {
      gv.running = false;
      gv.progressText = '';
      reRender();
    }
  }

  function getPacedDelayMs() {
    const base = Math.max(700, Number((AppState.settings && AppState.settings.batchDelayMs) || 750));
    const jitter = 150 + Math.floor(Math.random() * 250);
    return base + jitter;
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function utf8JsonToBase64(obj) {
    const jsonStr = JSON.stringify(obj, null, 2);
    if (typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(jsonStr);
      let bin = '';
      const chunk = 8192;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(jsonStr)));
  }

  async function requireClientPortalSession(tp, returnFy) {
    const check = await ensureValidPortalSession(tp.gstin);
    if (check && check.valid) return true;
    const otherGstin =
      AppState.activeSession && AppState.activeSession.gstin
        ? String(AppState.activeSession.gstin).trim().toUpperCase()
        : '';
    const msg =
      otherGstin && otherGstin !== tp.gstin
        ? `Currently logged into ${otherGstin}. Login to GST Portal for ${tp.alias || tp.tradeName} (${tp.gstin}) first to access this feature.`
        : `Login to GST Portal for ${tp.alias || tp.tradeName} (${tp.gstin}) first to access this feature.`;
    const ok = await GSTUI.confirmDialog({
      title: 'Portal Login Required',
      message: msg,
      confirmText: 'Login Now',
      cancelText: 'Cancel',
    });
    if (ok) {
      openPortalLoginSheet(tp, 'more', returnFy || AppState.fy);
    }
    return false;
  }

  function formatRtnPrdShort(rtnPrd) {
    const s = String(rtnPrd || '').trim();
    const mm = s.slice(0, 2);
    const yyyy = s.slice(2, 6);
    if (mm === '13') return `Apr–Jun ${yyyy}`;
    if (mm === '14') return `Jul–Sep ${yyyy}`;
    if (mm === '15') return `Oct–Dec ${yyyy}`;
    if (mm === '16') return `Jan–Mar ${Number(yyyy) + 1}`;
    const meta = GSTConfig.MONTHS_FY.find((m) => m.key === mm);
    return meta ? `${meta.short} ${yyyy}` : s;
  }

  function buildGstrFyOptions(dropdown, tp) {
    if (dropdown && Array.isArray(dropdown.years) && dropdown.years.length > 0) {
      return dropdown.years.map((y) => ({
        value: String(y.fy),
        label: `${y.year}${y.allComp ? ' (CMP · N/A)' : ''}`,
        full: y.year,
        allComp: y.allComp,
      }));
    }
    return getClientFyOptions(tp).map((o) => ({
      value: String(o.value),
      label: o.full,
      full: o.full,
      allComp: false,
    }));
  }

  function resolveMatrixYearsOffline(dropdown, tp, allReturnsRows) {
    const byFy = new Map();
    if (dropdown && Array.isArray(dropdown.years)) {
      for (const y of dropdown.years) {
        if (y && y.fy) byFy.set(String(y.fy), y);
      }
    }
    for (const r of allReturnsRows || []) {
      const fyStr = String((r && r.fy) || '');
      if (/^\d{4}$/.test(fyStr) && !byFy.has(fyStr)) {
        const yrNum = Number(fyStr);
        byFy.set(fyStr, {
          year: `${yrNum}-${String(yrNum + 1).slice(-2)}`,
          fy: fyStr,
          startFy: yrNum,
          months: null,
          allComp: false,
        });
      }
    }
    for (const opt of getClientFyOptions(tp)) {
      const fyStr = String(opt.value || '');
      if (/^\d{4}$/.test(fyStr) && !byFy.has(fyStr)) {
        const yrNum = Number(fyStr);
        byFy.set(fyStr, {
          year: opt.full || `${yrNum}-${String(yrNum + 1).slice(-2)}`,
          fy: fyStr,
          startFy: yrNum,
          months: null,
          allComp: false,
        });
      }
    }
    const activeFrom = String((tp && tp.activeFrom) || '');
    const savedFySet = new Set((allReturnsRows || []).map((r) => String((r && r.fy) || '')).filter(Boolean));
    return Array.from(byFy.values())
      .filter((y) => {
        const fyStr = String(y.fy || y.startFy || '');
        if (savedFySet.has(fyStr)) return true;
        if (activeFrom && /^\d{4}$/.test(fyStr)) {
          const fyEnd = `${Number(fyStr) + 1}-03-31`;
          if (fyEnd < activeFrom) return false;
        }
        return true;
      })
      .map((y) => {
        const fyNum = Number(y.startFy || y.fy);
        return Number.isFinite(fyNum) && fyNum >= 2017
          ? Object.assign({}, y, { year: `${fyNum}-${String(fyNum + 1).slice(-2)}` })
          : y;
      })
      .sort((a, b) => Number(b.startFy || b.fy) - Number(a.startFy || a.fy));
  }

  function buildGstrMatrixHtml(returnType, tp, dropdown, allReturnsRows, pulledMap = {}, syncedFysMap = {}) {
    const years = resolveMatrixYearsOffline(dropdown, tp, allReturnsRows);
    const retLookup = {};
    for (const r of allReturnsRows || []) {
      if (String(r.returnType || '').toUpperCase() === returnType) {
        retLookup[`${r.fy}_${r.periodKey}`] = r;
      }
    }
    const months = GSTConfig.MONTHS_FY;
    const today = new Date().toISOString().slice(0, 10);
    const activeFrom = String((tp && tp.activeFrom) || '');
    const cancelledOn = /cancel/i.test(String((tp && tp.status) || '')) ? String((tp && tp.cancelledOn) || '') : '';

    const rowsHtml = years
      .map((yr) => {
        const monthMap = {};
        const compQuarters = new Set();
        const hasDropdownMonths = Array.isArray(yr.months) && yr.months.length > 0;
        if (hasDropdownMonths) {
          for (const m of yr.months) {
            const mm = String(m.value || '').slice(0, 2);
            if (m.rt === 'CO') {
              if (mm === '13') compQuarters.add('Q1');
              else if (mm === '14') compQuarters.add('Q2');
              else if (mm === '15') compQuarters.add('Q3');
              else if (mm === '16') compQuarters.add('Q4');
            } else {
              monthMap[mm] = m;
            }
          }
        }
        // Fallback: infer Composition quarters offline from saved CMP08 (or GSTR4 in 2017-18/2018-19)
        const isPreCmpYr = String(yr.fy) === '2017' || String(yr.fy) === '2018';
        for (const r of allReturnsRows || []) {
          if (String(r.fy || '') !== String(yr.fy)) continue;
          const rt = String(r.returnType || '').toUpperCase();
          if (rt === 'CMP08' || (isPreCmpYr && (rt === 'GSTR4' || rt === 'GSTR4X'))) {
            const pk = String(r.periodKey || '').toUpperCase();
            if (pk === 'Q1' || pk === '06') compQuarters.add('Q1');
            else if (pk === 'Q2' || pk === '09') compQuarters.add('Q2');
            else if (pk === 'Q3' || pk === '12') compQuarters.add('Q3');
            else if (pk === 'Q4' || pk === '03') compQuarters.add('Q4');
          }
        }

        const qSwitchedToReg = new Set();
        const cells = months
          .map((mo) => {
            const calYr = GSTEngine.calendarYearFor(yr.fy, mo.num);
            const rtnPrd = `${mo.key}${calYr}`;
            const range = GSTEngine.getPeriodDateRange(yr.fy, mo.key);
            const rec = retLookup[`${yr.fy}_${mo.key}`] || retLookup[`${yr.fy}_${mo.quarter}`];
            const isPulled = Boolean(pulledMap[`${yr.fy}_${rtnPrd}`]);
            const isFiledRec = Boolean(rec && String(rec.status || '').toLowerCase() === 'filed');
            const isRegByDropdown = Boolean(monthMap[mo.key]);
            if (isFiledRec || isRegByDropdown) {
              qSwitchedToReg.add(mo.quarter);
            }

            const isCompNA =
              yr.allComp ||
              (compQuarters.has(mo.quarter) && !isFiledRec && !isRegByDropdown && !qSwitchedToReg.has(mo.quarter)) ||
              (!hasDropdownMonths && tp.gstType === 'COMPOSITION') ||
              tp.gstType === 'TDS';

            const isOutOfRegWindow =
              (activeFrom && range.end < activeFrom) ||
              (cancelledOn && range.start > cancelledOn);

            const isNotDue = range.end >= today;

            let stateCode = 'NOT_AVAILABLE';
            let badgeHtml = `<span class="m-cell m-unavl" title="Not Available (no saved status)">—</span>`;
            if (isCompNA && !rec) {
              stateCode = 'NA';
              badgeHtml = yr.allComp || tp.gstType === 'COMPOSITION' || compQuarters.has(mo.quarter)
                ? `<span class="m-cell m-cmp" title="Composition Scheme">CMP</span>`
                : `<span class="m-cell m-na-txt" title="N/A">N/A</span>`;
            } else if (isOutOfRegWindow && !rec) {
              stateCode = 'NA';
              badgeHtml = `<span class="m-cell m-na-txt" title="N/A">N/A</span>`;
            } else if (rec) {
              const stLow = String(rec.status || '').toLowerCase();
              if (stLow === 'filed') {
                stateCode = 'FILED';
                badgeHtml = `<span class="m-cell m-filed" title="Filed${isPulled ? ' · Pulled' : ''}">✓${isPulled ? '<span class="pulled-dot"></span>' : ''}</span>`;
              } else if (stLow === 'na' || stLow === 'n/a') {
                stateCode = 'NA';
                badgeHtml = `<span class="m-cell m-na-txt" title="N/A">N/A</span>`;
              } else if (isNotDue) {
                stateCode = 'NOT_DUE';
                badgeHtml = `<span class="m-cell m-notdue" title="Not Due">ND</span>`;
              } else {
                stateCode = 'NOT_FILED';
                badgeHtml = `<span class="m-cell m-pending" title="Pending">•</span>`;
              }
            } else if (isNotDue) {
              stateCode = 'NOT_DUE';
              badgeHtml = `<span class="m-cell m-notdue" title="Not Due">ND</span>`;
            } else if (hasDropdownMonths && !monthMap[mo.key]) {
              stateCode = 'NA';
              badgeHtml = `<span class="m-cell m-na-txt" title="N/A">N/A</span>`;
            } else if (syncedFysMap && syncedFysMap[String(yr.fy)]) {
              stateCode = 'NOT_FILED';
              badgeHtml = `<span class="m-cell m-pending" title="Pending">•</span>`;
            }

            return `<td><button type="button" class="m-cell-btn" data-gmx-cell="1" data-gmx-fy="${GSTUI.esc(yr.fy)}" data-gmx-mk="${GSTUI.esc(mo.key)}" data-gmx-prd="${GSTUI.esc(rtnPrd)}" data-gmx-st="${stateCode}">${badgeHtml}</button></td>`;
          })
          .join('');

        const hasApplicable = cells.includes('m-filed') || cells.includes('m-pending') || cells.includes('m-notdue') || cells.includes('m-unavl') || cells.includes('m-cmp');
        if (!hasApplicable) return '';
        return `
          <tr>
            <td class="sticky-col">
              <div style="font-weight:700; font-size:11px">${GSTUI.esc(yr.year)}</div>
              ${yr.allComp ? '<div style="font-size:9px; color:var(--violet); font-weight:700">CMP</div>' : ''}
            </td>
            ${cells}
          </tr>
        `;
      })
      .filter(Boolean)
      .join('');

    return `
      <div class="sticky-table-box tall" style="overflow-x:auto">
        <table class="matrix-table tabular">
          <thead>
            <tr>
              <th class="sticky-col">FY</th>
              ${months.map((m) => `<th>${GSTUI.esc(m.short)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>${rowsHtml || `<tr><td colspan="${months.length + 1}" style="text-align:center; padding:18px; color:var(--text-secondary)">Not applicable</td></tr>`}</tbody>
        </table>
      </div>
      <div style="display:flex; gap:9px; flex-wrap:wrap; font-size:10.5px; color:var(--text-muted); margin-top:7px">
        <span><strong style="color:var(--emerald)">✓</strong> Filed</span>
        <span><strong style="color:var(--amber)">•</strong> Pending</span>
        <span><strong style="color:var(--violet)">CMP</strong> Comp</span>
        <span><strong style="color:var(--primary)">REG</strong> Reg</span>
        <span><strong style="color:var(--text-muted)">N/A</strong> N/A</span>
        <span><strong>ND</strong> Not Due</span>
        <span><strong>—</strong> Not Available</span>
        ${returnType === 'GSTR3B' ? '<span><span class="pulled-dot" style="margin:0 3px 0 0; vertical-align:middle"></span>Pulled</span>' : ''}
      </div>
    `;
  }

  function bindMatrixCellInspect(returnType, tp, allReturnsRows) {
    document.querySelectorAll('[data-gmx-cell]').forEach((btn) => {
      btn.onclick = () => {
        const fy = btn.dataset.gmxFy;
        const mk = btn.dataset.gmxMk;
        const prd = btn.dataset.gmxPrd;
        const stCode = btn.dataset.gmxSt;
        const mMeta = GSTEngine.getMonthMeta(mk);
        const rec = (allReturnsRows || []).find(
          (r) =>
            String(r.returnType || '').toUpperCase() === returnType &&
            String(r.fy) === fy &&
            (r.periodKey === mk || r.periodKey === mMeta.quarter)
        );
        const statusLabel =
          stCode === 'FILED'
            ? 'Filed'
            : stCode === 'NOT_FILED'
            ? 'Not Filed'
            : stCode === 'NA'
            ? 'N/A'
            : 'Not Available (no saved ARN/status)';
        GSTUI.openSheet(
          `${returnType === 'GSTR1' ? 'GSTR-1' : 'GSTR-3B'} · ${formatRtnPrdShort(prd)}`,
          `
            <div class="detail-kv">
              <div class="kv-card"><div class="kv-label">Saved Status</div><div class="kv-value">${GSTUI.esc(statusLabel)}</div></div>
              <div class="kv-card"><div class="kv-label">Date of Filing</div><div class="kv-value tabular">${GSTUI.esc((rec && rec.dof) || '—')}</div></div>
              <div class="kv-card"><div class="kv-label">ARN</div><div class="kv-value mono" style="font-size:11px">${GSTUI.esc((rec && rec.arn) || '—')}</div></div>
              <div class="kv-card"><div class="kv-label">Due Date</div><div class="kv-value tabular">${GSTUI.esc(rec && rec.dueDate ? GSTEngine.formatShortDate(rec.dueDate) : '—')}</div></div>
            </div>
            <p style="margin:0; font-size:11.5px; color:var(--text-muted)">Matrix displays locally saved return status only (no portal fetch).</p>
          `
        );
      };
    });
  }

  function buildSeededPeriodsFromLocal(selectedFy, returnType, dropdown, allReturnsRows, cachedMetaMap) {
    const fyObj = (dropdown && dropdown.years && dropdown.years.find((y) => String(y.fy) === String(selectedFy))) || null;
    const rows = [];
    const retLookup = {};
    for (const r of allReturnsRows || []) {
      if (String(r.returnType || '').toUpperCase() === returnType && String(r.fy) === String(selectedFy)) {
        retLookup[r.periodKey] = r;
      }
    }

    if (fyObj && Array.isArray(fyObj.months) && fyObj.months.length > 0) {
      for (const m of fyObj.months) {
        if (m.rt === 'CO') {
          rows.push({ rtnPrd: m.value, label: m.month, isComp: true, filingStatus: 'NA', expired: false, gen: null, errMsg: '' });
          continue;
        }
        const mm = String(m.value).slice(0, 2);
        const moMeta = GSTConfig.MONTHS_FY.find((x) => x.key === mm);
        const savedRec = retLookup[mm] || (moMeta ? retLookup[moMeta.quarter] : null);
        const isFiledLocal = savedRec && String(savedRec.status || '').toLowerCase() === 'filed';
        const cachedGen = cachedMetaMap && cachedMetaMap[m.value] ? cachedMetaMap[m.value].data : null;
        rows.push({
          rtnPrd: m.value,
          label: m.month,
          isComp: false,
          filingStatus: isFiledLocal ? 'FIL' : (savedRec ? 'NF' : ''),
          expired: false,
          gen: cachedGen,
          errMsg: '',
        });
      }
      return rows;
    }

    // Fallback: list months from saved db.returns / cachedMetaMap without hitting portal
    for (const mo of GSTConfig.MONTHS_FY) {
      const calYr = GSTEngine.calendarYearFor(selectedFy, mo.num);
      const prd = `${mo.key}${calYr}`;
      const savedRec = retLookup[mo.key] || retLookup[mo.quarter];
      const cachedGen = cachedMetaMap && cachedMetaMap[prd] ? cachedMetaMap[prd].data : null;
      if (savedRec || cachedGen) {
        const isFiledLocal = savedRec && String(savedRec.status || '').toLowerCase() === 'filed';
        rows.push({
          rtnPrd: prd,
          label: `${mo.name} ${calYr}`,
          isComp: false,
          filingStatus: isFiledLocal ? 'FIL' : (savedRec ? 'NF' : (cachedGen ? 'FIL' : '')),
          expired: false,
          gen: cachedGen,
          errMsg: '',
        });
      }
    }
    return rows;
  }

  function showFullStatusMessageSheet(title, chipLabel, fullMsg, extraLines = []) {
    GSTUI.openSheet(
      title,
      `
        <div class="kv-card" style="margin-bottom:8px">
          <div class="kv-label">Status</div>
          <div class="kv-value">${GSTUI.esc(chipLabel)}</div>
        </div>
        <div class="kv-card" style="margin-bottom:8px">
          <div class="kv-label">Portal Message</div>
          <div style="font-size:12.5px; color:var(--text); line-height:1.45; margin-top:3px; word-break:break-word">${GSTUI.esc(fullMsg || 'No additional message.')}</div>
        </div>
        ${extraLines.length ? `<div style="font-size:11px; color:var(--text-muted); line-height:1.5">${extraLines.map((l) => GSTUI.esc(l)).join('<br/>')}</div>` : ''}
      `
    );
  }

  async function renderGstr1Workspace() {
    const gv = AppState.gstr1View;
    if (!gv) return;
    const tp = await GSTDB.db.taxpayers.get(gv.gstin);
    if (!tp) {
      closeGstrWorkspace('gstr1');
      return;
    }

    // Strictly local reads — ZERO automatic portal API calls on open / tab switch / FY change
    if (!gv.dropdown) {
      gv.dropdown = (await GSTDB.getReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL')) || null;
    }
    const selectedFy = String(gv.fy);
    const fyLabel = `${selectedFy}-${String(Number(selectedFy) + 1).slice(-2)}`;
    const cachedMetaMap = await GSTDB.getReturnDataForFY(tp.gstin, selectedFy, 'GSTR1_JSON_META');
    const syncedFysMap = await loadSyncedFyMetaMap(tp.gstin);
    const allReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
    const currentFyNum = Number(GSTConfig.getCurrentFY());
    const isCompletedFy = Number(selectedFy) < currentFyNum;
    const fyObj = (gv.dropdown && gv.dropdown.years && gv.dropdown.years.find((y) => String(y.fy) === selectedFy)) || null;
    const fyOptions = buildGstrFyOptions(gv.dropdown, tp);

    if (!gv.rowsByFy[selectedFy]) {
      const seeded = buildSeededPeriodsFromLocal(selectedFy, 'GSTR1', gv.dropdown, allReturns, cachedMetaMap);
      if (seeded.length > 0) gv.rowsByFy[selectedFy] = seeded;
    }
    const rows = gv.rowsByFy[selectedFy] || null;

    const buildRowHtml = (r) => {
      if (r.isComp) {
        return `
          <tr data-g1-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip cmp">CMP · N/A</span></td>
            <td style="text-align:right"><span style="font-size:10px; color:var(--text-muted)">—</span></td>
          </tr>
        `;
      }
      if (r.expired) {
        return `
          <tr data-g1-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip muted">Expired</span></td>
            <td style="text-align:right"><span style="font-size:10px; color:var(--text-muted)">—</span></td>
          </tr>
        `;
      }
      if (r.filingStatus === 'NF') {
        return `
          <tr data-g1-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip muted">Not Filed</span></td>
            <td style="text-align:right"><span style="font-size:10px; color:var(--text-muted)">—</span></td>
          </tr>
        `;
      }
      if (r.busy) {
        return `
          <tr data-g1-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip warn">Checking...</span></td>
            <td style="text-align:right"><span style="font-size:10px; color:var(--text-muted)">...</span></td>
          </tr>
        `;
      }

      const gen = r.gen || {};
      const stInfo = r.errMsg
        ? { chip: /time\s*out|504|502|503|429/i.test(r.errMsg) ? 'Timed Out' : 'Error', cls: 'err', shortMsg: r.errMsg.slice(0, 36) }
        : GSTPremiumApi.trimGstr1Status(gen, r);
      const isReady = gen && gen.state === 'READY';

      return `
        <tr data-g1-row="${GSTUI.esc(r.rtnPrd)}">
          <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
          <td>
            <button type="button" class="gstr-status-chip ${stInfo.cls}" data-g1-msg="${GSTUI.esc(r.rtnPrd)}" title="Tap for full message">${GSTUI.esc(stInfo.chip)}</button>
            ${isReady ? `<div class="gstr-msg-line">${GSTUI.esc(stInfo.shortMsg)}</div>` : ''}
          </td>
          <td style="text-align:right">
            <div class="gstr-act-row">
              ${
                isReady
                  ? `<button type="button" class="gstr-act-btn icon-only primary" data-g1-save="${GSTUI.esc(r.rtnPrd)}" data-share="0" title="Save ZIP">${GSTUI.ICONS.download}</button>
                     <button type="button" class="gstr-act-btn icon-only" data-g1-save="${GSTUI.esc(r.rtnPrd)}" data-share="1" title="Share ZIP">${GSTUI.ICONS.share}</button>`
                  : ''
              }
              <button type="button" class="gstr-act-btn emerald" data-g1-gen="${GSTUI.esc(r.rtnPrd)}" ${gv.running ? 'disabled' : ''} title="Force generate fresh JSON (flag=1)">Gen</button>
            </div>
          </td>
        </tr>
      `;
    };

    const buildRowsHtml = () => {
      if (fyObj && fyObj.allComp) {
        return `<tr><td colspan="3" style="text-align:center; padding:20px 12px; color:var(--violet); font-weight:600; font-size:12px">Not Applicable — Composition taxpayer (CMP) for FY ${GSTUI.esc(fyLabel)}.</td></tr>`;
      }
      if (!rows || rows.length === 0) {
        return `<tr><td colspan="3" style="text-align:center; padding:22px 12px; color:var(--text-muted); font-size:12px">Select Financial Year and tap <strong>Refresh</strong> above to check GSTR-1 status one by one.</td></tr>`;
      }
      return rows.map(buildRowHtml).join('');
    };

    const readyRows = Array.isArray(rows) ? rows.filter((r) => !r.isComp && !r.expired && r.gen && r.gen.state === 'READY') : [];
    const filedRows = Array.isArray(rows) ? rows.filter((r) => !r.isComp && !r.expired && r.filingStatus === 'FIL') : [];

    const main = document.getElementById('main-view');
    if (!main) return;
    main.innerHTML = `
      <div class="client-detail-view">
        <div class="gstr-sticky-head">
          <div class="seg-tabs-3" style="margin-bottom:8px">
            <button type="button" class="seg-tab ${gv.activeTab === 'matrix' ? 'active' : ''}" data-g1-tab="matrix">Matrix</button>
            <button type="button" class="seg-tab ${gv.activeTab === 'json' ? 'active' : ''}" data-g1-tab="json">Files</button>
            <button type="button" class="seg-tab ${gv.activeTab === 'pull' ? 'active' : ''}" data-g1-tab="pull">Pull (Soon)</button>
          </div>

          <div class="section-bar" style="margin:0">
            ${
              gv.activeTab === 'matrix'
                ? `<div style="display:flex; align-items:center; gap:6px; width:100%; justify-content:space-between">
                    <button type="button" class="btn btn-sm btn-primary" id="g1-refresh-btn" ${gv.running ? 'disabled' : ''}>${GSTUI.ICONS.refresh} Refresh</button>
                    <button type="button" class="btn btn-sm" id="g1-force-refresh-btn" ${gv.running ? 'disabled' : ''}>Full Refresh</button>
                  </div>`
                : `<button type="button" class="picker-btn compact" id="g1-fy-btn" ${gv.running ? 'disabled' : ''}>
                    <span>FY ${GSTUI.esc(fyLabel)}</span>
                    ${GSTUI.ICONS.chevDown}
                  </button>
                  <button type="button" class="btn btn-sm btn-primary" id="g1-refresh-btn" ${gv.running ? 'disabled' : ''}>${GSTUI.ICONS.refresh} Refresh</button>`
            }
          </div>

          ${
            gv.running
              ? `<div class="gstr-run-bar" style="margin-top:7px; margin-bottom:0">
                  <span id="g1-progress-text" style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(gv.progressText || 'Working...')}</span>
                  <button type="button" class="btn btn-danger" id="g1-stop-btn">Stop</button>
                </div>`
              : ''
          }
        </div>

        <div id="g1-pane-matrix" class="${gv.activeTab === 'matrix' ? '' : 'hidden'}">
          ${buildGstrMatrixHtml('GSTR1', tp, gv.dropdown, allReturns, {}, syncedFysMap)}
        </div>

        <div id="g1-pane-json" class="${gv.activeTab === 'json' ? '' : 'hidden'}">
          <div class="sticky-table-box tall">
            <table class="hist-table gstr-fit-table tabular">
              <colgroup><col class="col-prd" /><col class="col-st" /><col class="col-act" /></colgroup>
              <thead>
                <tr><th>Period</th><th>Status</th><th style="text-align:right">Actions</th></tr>
              </thead>
              <tbody id="g1-json-tbody">${buildRowsHtml()}</tbody>
            </table>
          </div>
          ${
            filedRows.length > 0
              ? `<div class="gstr-bottom-bar">
                  <button type="button" class="btn btn-primary" id="g1-gen-all" ${gv.running ? 'disabled' : ''}>Gen All (${filedRows.length})</button>
                  <button type="button" class="btn" id="g1-save-all" ${gv.running || readyRows.length === 0 ? 'disabled' : ''}>Save All (${readyRows.length})</button>
                  <button type="button" class="btn" id="g1-share-all" ${gv.running || readyRows.length === 0 ? 'disabled' : ''}>Share All</button>
                </div>`
              : ''
          }
        </div>

        <div id="g1-pane-pull" class="${gv.activeTab === 'pull' ? '' : 'hidden'}">
          <div class="auth-card" style="text-align:center; padding:20px 14px">
            <div style="font-weight:700; font-size:13px; margin-bottom:4px">Structured GSTR-1 Table Pull</div>
            <div style="font-size:12px; color:var(--text-secondary)">Saving parsed B2B, B2C, CDNR, Exports &amp; HSN sections inside the local DB is scheduled for a future update. Use <strong>GSTR-1 JSON</strong> to download merged ZIP archives right now.</div>
          </div>
        </div>
      </div>
    `;

    const stopBtn = document.getElementById('g1-stop-btn');
    if (stopBtn) {
      stopBtn.onclick = () => {
        gv.cancelRequested = true;
        gv.progressText = 'Stopping after current request...';
        const pt = document.getElementById('g1-progress-text');
        if (pt) pt.textContent = gv.progressText;
        if (gv.isDownloading) GSTPremiumApi.cancelGstr1Download();
      };
    }

    bindMatrixCellInspect('GSTR1', tp, allReturns);

    const bindRowEvents = () => {
      document.querySelectorAll('[data-g1-msg]').forEach((btn) => {
        btn.onclick = () => {
          const r = (gv.rowsByFy[selectedFy] || []).find((x) => x.rtnPrd === btn.dataset.g1Msg);
          if (!r) return;
          const stInfo = r.errMsg
            ? { chip: 'Error', shortMsg: r.errMsg }
            : GSTPremiumApi.trimGstr1Status(r.gen, r);
          const extra = [];
          if (r.gen && r.gen.token) extra.push(`Token: ${r.gen.token}`);
          if (r.gen && r.gen.errorCode) extra.push(`Code: ${r.gen.errorCode}`);
          if (r.gen && r.gen.rc) extra.push(`Files: ${r.gen.rc}`);
          if (r.gen && r.gen.checkedAt) extra.push(`Checked: ${new Date(r.gen.checkedAt).toLocaleString('en-IN')}`);
          showFullStatusMessageSheet(
            `GSTR-1 · ${formatRtnPrdShort(r.rtnPrd)}`,
            stInfo.chip,
            r.errMsg || (r.gen && r.gen.msg) || 'No portal message stored yet.',
            extra
          );
        };
      });

      document.querySelectorAll('[data-g1-gen]').forEach((btn) => {
        btn.onclick = async () => {
          if (gv.running) return;
          const rtnPrd = btn.dataset.g1Gen;
          const list = gv.rowsByFy[selectedFy] || [];
          const found = list.find((x) => x.rtnPrd === rtnPrd);
          if (found && found.gen && found.gen.state === 'READY') {
            const okForce = await GSTUI.confirmDialog({
              title: 'Force Generate?',
              message: `${formatRtnPrdShort(rtnPrd)} already has a generated file. Force generate a new file?`,
              confirmText: 'Force Generate',
              cancelText: 'Cancel',
            });
            if (!okForce) return;
          }
          const valid = await requireClientPortalSession(tp, selectedFy);
          if (!valid) return;
          gv.running = true;
          gv.cancelRequested = false;
          gv.progressText = `Generating ${formatRtnPrdShort(rtnPrd)}...`;
          if (found) found.busy = true;
          renderGstr1Workspace();

          try {
            const gen = await GSTPremiumApi.generateGstr1OfflineJson(rtnPrd, 1, AppState.settings);
            await GSTDB.saveReturnData(tp.gstin, selectedFy, 'GSTR1_JSON_META', rtnPrd, gen);
            if (found) {
              found.gen = gen;
              found.errMsg = '';
              found.busy = false;
              found.filingStatus = 'FIL';
            }
            const info = GSTPremiumApi.trimGstr1Status(gen, { filingStatus: 'FIL' });
            GSTUI.toast(`${formatRtnPrdShort(rtnPrd)}: ${info.chip}`, gen.state === 'ERROR' ? 'error' : 'info', 2800);
          } catch (err) {
            if (found) {
              found.busy = false;
              found.errMsg = err.message || 'Generate failed';
            }
            if (err && err.isAuthExpired) {
              AppState.activeSession = null;
              await requireClientPortalSession(tp, selectedFy);
            } else {
              GSTUI.toast(err.message || 'Generate failed.', 'error', 3200);
            }
          } finally {
            gv.running = false;
            gv.progressText = '';
            renderGstr1Workspace();
          }
        };
      });

      document.querySelectorAll('[data-g1-save]').forEach((btn) => {
        btn.onclick = () => {
          const rtnPrd = btn.dataset.g1Save;
          const share = btn.dataset.share === '1';
          const r = (gv.rowsByFy[selectedFy] || []).find((x) => x.rtnPrd === rtnPrd);
          if (r) runMergedGstr1Download([r], share);
        };
      });
    };

    const runMergedGstr1Download = async (targetRows, share) => {
      if (gv.running || !targetRows || targetRows.length === 0) return;
      const valid = await requireClientPortalSession(tp, selectedFy);
      if (!valid) return;

      const items = [];
      for (const r of targetRows) {
        const rc = Math.max(1, Number((r.gen && r.gen.rc) || 1));
        for (let fn = 1; fn <= rc; fn++) {
          items.push({ rtnPrd: r.rtnPrd, fileNum: fn, totalParts: rc });
        }
      }
      const suffix = targetRows.length === 1 ? targetRows[0].rtnPrd : `FY${fyLabel}`;
      const zipFileName = `GSTR1_${tp.gstin}_${suffix}.zip`;

      gv.running = true;
      gv.isDownloading = true;
      gv.cancelRequested = false;
      gv.progressText = `Downloading 0/${items.length} file(s)...`;
      renderGstr1Workspace();

      let listenerHandle = null;
      try {
        listenerHandle = GSTPremiumApi.addGstr1ProgressListener((evt) => {
          if (!AppState.gstr1View) return;
          gv.progressText = (evt && evt.status) || `Downloading ${(evt && evt.current) || 1}/${items.length}...`;
          const pt = document.getElementById('g1-progress-text');
          if (pt) pt.textContent = gv.progressText;
        });

        const res = await GSTPremiumApi.downloadAndMergeGstr1Zips({
          items,
          zipFileName,
          share,
          saveToDownloads: !share,
          title: `${tp.alias || tp.tradeName} · GSTR-1 ${suffix}`,
          subFolder: buildClientExportSubFolder(tp, fyLabel),
          gstin: tp.gstin,
          settings: AppState.settings,
        });
        const nowIso = new Date().toISOString();
        for (const r of targetRows) {
          if (r.gen) {
            r.gen.savedAt = nowIso;
            await GSTDB.saveReturnData(tp.gstin, selectedFy, 'GSTR1_JSON_META', r.rtnPrd, r.gen);
          }
        }
        const failCount = Array.isArray(res && res.failed) ? res.failed.length : 0;
        const cancNote = res && res.cancelled ? ' (stopped early)' : '';
        GSTUI.toast(
          `${share ? 'Sharing' : 'Saved'} ${res.fileName} (${res.jsonCount} JSON)${cancNote}${failCount ? ` · ${failCount} failed` : ''}.`,
          failCount ? 'warning' : 'success',
          3800
        );
      } catch (err) {
        if (err && /AUTH_EXPIRED|401/i.test(err.message || '')) {
          AppState.activeSession = null;
          await requireClientPortalSession(tp, selectedFy);
        } else {
          GSTUI.toast(err.message || 'GSTR-1 ZIP download failed.', 'error', 4200);
        }
      } finally {
        if (listenerHandle && typeof listenerHandle.remove === 'function') {
          try { listenerHandle.remove(); } catch {}
        }
        gv.running = false;
        gv.isDownloading = false;
        gv.progressText = '';
        renderGstr1Workspace();
      }
    };

    bindRowEvents();

    document.querySelectorAll('[data-g1-tab]').forEach((btn) => {
      btn.onclick = () => {
        gv.activeTab = btn.dataset.g1Tab;
        renderGstr1Workspace();
      };
    });

    const g1FyBtn = document.getElementById('g1-fy-btn');
    if (g1FyBtn) g1FyBtn.onclick = () => {
      if (gv.running) return;
      GSTUI.openSheet(
        'Select Financial Year · GSTR-1',
        `<div class="option-list">
          ${fyOptions
            .map(
              (o) => `<button type="button" class="option-row ${o.value === selectedFy ? 'active' : ''}" data-g1-pick-fy="${GSTUI.esc(o.value)}">
                <span>FY ${GSTUI.esc(o.label)}</span><span>${o.value === selectedFy ? '✓' : ''}</span>
              </button>`
            )
            .join('')}
        </div>`
      );
      document.querySelectorAll('[data-g1-pick-fy]').forEach((b) => {
        b.onclick = () => {
          gv.fy = String(b.dataset.g1PickFy);
          GSTUI.closeSheet();
          renderGstr1Workspace();
        };
      });
    };

    // Refresh handler: Matrix -> 1 returnstatus call per FY (Option B skips past synced FYs);
    // GSTR-1 JSON -> reuses cached dropdown/MATRIX_SYNC_META on completed FYs + 1 returnstatus call + paced flag=0 checks
    const runG1Refresh = async (forceRefresh = false) => {
      if (gv.running) return;
      if (gv.activeTab === 'matrix') {
        await runMatrixReturnStatusSync('gstr1', tp, gv, forceRefresh);
        return;
      }

      const valid = await requireClientPortalSession(tp, selectedFy);
      if (!valid) return;

      gv.running = true;
      gv.cancelRequested = false;
      gv.progressText = `Loading FY ${fyLabel} periods...`;
      renderGstr1Workspace();

      try {
        const hasCachedFyInDd = Boolean(
          gv.dropdown && Array.isArray(gv.dropdown.years) && gv.dropdown.years.some((y) => String(y.fy) === selectedFy)
        );
        if (!hasCachedFyInDd || !isCompletedFy || forceRefresh) {
          const dd = await GSTPremiumApi.fetchReturnsDropdown(AppState.settings);
          gv.dropdown = dd;
          await GSTDB.saveReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL', dd);
        }

        const targetYearObj = gv.dropdown && gv.dropdown.years && gv.dropdown.years.find((y) => String(y.fy) === selectedFy);
        if (!targetYearObj || targetYearObj.allComp) {
          gv.rowsByFy[selectedFy] = [];
          GSTUI.toast(
            !targetYearObj ? `FY ${fyLabel} not listed in portal dropdown.` : `FY ${fyLabel} is Composition (CMP · N/A).`,
            'info'
          );
          return;
        }

        let latestReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
        const syncedNow = await loadSyncedFyMetaMap(tp.gstin);
        if (!isCompletedFy || forceRefresh || !syncedNow[selectedFy]) {
          gv.progressText = `Checking FY ${fyLabel} filing status...`;
          const ptSt = document.getElementById('g1-progress-text');
          if (ptSt) ptSt.textContent = gv.progressText;
          const retRows = await GSTPremiumApi.fetchAuthReturnStatusForFy(tp.gstin, selectedFy, AppState.settings);
          await saveSyncedFyRowsToDb(tp.gstin, selectedFy, retRows);
          await loadData();
          latestReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
        }

        const retLookup = {};
        for (const r of latestReturns) {
          if (String(r.returnType || '').toUpperCase() === 'GSTR1' && String(r.fy) === selectedFy) {
            retLookup[r.periodKey] = r;
          }
        }

        const outRows = targetYearObj.months.map((m) => {
          if (m.rt === 'CO') {
            return { rtnPrd: m.value, label: m.month, isComp: true, filingStatus: 'NA', expired: false, gen: null, errMsg: '', busy: false };
          }
          const mm = String(m.value).slice(0, 2);
          const moMeta = GSTConfig.MONTHS_FY.find((x) => x.key === mm);
          const savedRec = retLookup[mm] || (moMeta ? retLookup[moMeta.quarter] : null);
          const isFiled = savedRec && String(savedRec.status || '').toLowerCase() === 'filed';
          return {
            rtnPrd: m.value,
            label: m.month,
            isComp: false,
            filingStatus: isFiled ? 'FIL' : 'NF',
            expired: false,
            gen: (cachedMetaMap[m.value] && cachedMetaMap[m.value].data) || null,
            errMsg: '',
            busy: false,
          };
        });
        gv.rowsByFy[selectedFy] = outRows;
        renderGstr1Workspace();

        const filedToCheck = outRows.filter((x) => !x.isComp && x.filingStatus === 'FIL' && !x.expired);
        for (let i = 0; i < filedToCheck.length; i++) {
          if (gv.cancelRequested) {
            GSTUI.toast('Refresh stopped.', 'info', 2000);
            break;
          }
          const r = filedToCheck[i];
          r.busy = true;
          gv.progressText = `Checking ${r.label} JSON (${i + 1}/${filedToCheck.length})...`;
          const pt = document.getElementById('g1-progress-text');
          if (pt) pt.textContent = gv.progressText;
          const trEl = document.querySelector(`[data-g1-row="${r.rtnPrd}"]`);
          if (trEl) trEl.outerHTML = buildRowHtml(r);

          try {
            const gen = await GSTPremiumApi.generateGstr1OfflineJson(r.rtnPrd, 0, AppState.settings);
            r.gen = gen;
            await GSTDB.saveReturnData(tp.gstin, selectedFy, 'GSTR1_JSON_META', r.rtnPrd, gen);
            r.errMsg = '';
          } catch (rowErr) {
            r.errMsg = rowErr.message || 'Status failed';
            if (rowErr && rowErr.isAuthExpired) {
              r.busy = false;
              AppState.activeSession = null;
              GSTUI.toast('Session expired — refresh stopped.', 'warning', 3200);
              break;
            }
          } finally {
            r.busy = false;
          }

          const trDone = document.querySelector(`[data-g1-row="${r.rtnPrd}"]`);
          if (trDone) {
            trDone.outerHTML = buildRowHtml(r);
            bindRowEvents();
          }

          if (i < filedToCheck.length - 1 && !gv.cancelRequested) {
            await waitMs(getPacedDelayMs());
          }
        }
        if (!gv.cancelRequested) {
          GSTUI.toast(`Refreshed FY ${fyLabel} GSTR-1 status.`, 'success', 2200);
        }
      } catch (err) {
        if (err && err.isAuthExpired) {
          AppState.activeSession = null;
          await requireClientPortalSession(tp, selectedFy);
        } else {
          GSTUI.toast(err.message || 'Refresh failed.', 'error', 3600);
        }
      } finally {
        gv.running = false;
        gv.progressText = '';
        renderGstr1Workspace();
      }
    };

    document.getElementById('g1-refresh-btn').onclick = () => runG1Refresh(false);
    const g1ForceBtn = document.getElementById('g1-force-refresh-btn');
    if (g1ForceBtn) g1ForceBtn.onclick = () => runG1Refresh(true);

    const genAllBtn = document.getElementById('g1-gen-all');
    if (genAllBtn) {
      genAllBtn.onclick = async () => {
        if (gv.running) return;
        const pendingTargets = filedRows.filter((r) => !(r.gen && (r.gen.state === 'READY' || r.gen.state === 'IN_PROGRESS')));
        const forceTargets = filedRows.filter((r) => !(r.gen && r.gen.state === 'IN_PROGRESS'));
        const choice = await new Promise((resolve) => {
          GSTUI.openSheet(
            'Generate All GSTR-1 JSON',
            `<p style="font-size:12.5px; color:var(--text-secondary); margin:0 0 12px">Choose which filed periods to generate for FY ${GSTUI.esc(fyLabel)}:</p>
             <div style="display:flex; flex-direction:column; gap:8px">
               <button type="button" class="btn btn-primary btn-full" id="g1-ga-pending" ${pendingTargets.length === 0 ? 'disabled' : ''}>Generate Pending (${pendingTargets.length})</button>
               <button type="button" class="btn btn-full" id="g1-ga-force" ${forceTargets.length === 0 ? 'disabled' : ''}>Force All (${forceTargets.length})</button>
             </div>`
          );
          const pBtn = document.getElementById('g1-ga-pending');
          const fBtn = document.getElementById('g1-ga-force');
          if (pBtn) pBtn.onclick = () => { GSTUI.closeSheet(); resolve('pending'); };
          if (fBtn) fBtn.onclick = () => { GSTUI.closeSheet(); resolve('force'); };
        });
        const targets = choice === 'pending' ? pendingTargets : forceTargets;
        if (!choice || targets.length === 0) return;
        const valid = await requireClientPortalSession(tp, selectedFy);
        if (!valid) return;

        gv.running = true;
        gv.cancelRequested = false;
        let okCnt = 0;
        let skipCnt = 0;
        renderGstr1Workspace();

        try {
          for (let i = 0; i < targets.length; i++) {
            if (gv.cancelRequested) break;
            const r = targets[i];
            r.busy = true;
            gv.progressText = `Generating ${r.label} (${i + 1}/${targets.length})...`;
            const pt = document.getElementById('g1-progress-text');
            if (pt) pt.textContent = gv.progressText;
            const trEl = document.querySelector(`[data-g1-row="${r.rtnPrd}"]`);
            if (trEl) trEl.outerHTML = buildRowHtml(r);

            try {
              const gen = await GSTPremiumApi.generateGstr1OfflineJson(r.rtnPrd, 1, AppState.settings);
              r.gen = gen;
              r.errMsg = '';
              await GSTDB.saveReturnData(tp.gstin, selectedFy, 'GSTR1_JSON_META', r.rtnPrd, gen);
              if (gen.state === 'ERROR') skipCnt++;
              else okCnt++;
            } catch (err) {
              r.errMsg = err.message || 'Generate failed';
              skipCnt++;
              if (err && err.isAuthExpired) {
                r.busy = false;
                AppState.activeSession = null;
                break;
              }
            } finally {
              r.busy = false;
            }
            const trDone = document.querySelector(`[data-g1-row="${r.rtnPrd}"]`);
            if (trDone) {
              trDone.outerHTML = buildRowHtml(r);
              bindRowEvents();
            }
            if (i < targets.length - 1 && !gv.cancelRequested) {
              await waitMs(getPacedDelayMs());
            }
          }
          GSTUI.toast(`Queued ${okCnt}${skipCnt ? ` · ${skipCnt} skipped/error` : ''}.`, okCnt ? 'success' : 'warning', 3000);
        } finally {
          gv.running = false;
          gv.progressText = '';
          renderGstr1Workspace();
        }
      };
    }

    const saveAllBtn = document.getElementById('g1-save-all');
    if (saveAllBtn) saveAllBtn.onclick = () => runMergedGstr1Download(readyRows, false);
    const shareAllBtn = document.getElementById('g1-share-all');
    if (shareAllBtn) shareAllBtn.onclick = () => runMergedGstr1Download(readyRows, true);
  }

  async function exportGstr3bJsonSingle(tp, dataObj, share) {
    if (!dataObj) return;
    const payload = {
      gstin: tp.gstin,
      rtnPrd: dataObj.rtnPrd,
      source: dataObj.source || 'summary',
      pulledAt: dataObj.pulledAt,
      formDetails: dataObj.formDetails || null,
      genPdfMeta: dataObj.genPdfMeta || null,
      r3b: dataObj.summary || null,
      computedSummary: dataObj.computedSummary || null,
      taxPayable: dataObj.taxPayable || null,
      offsetSummary: dataObj.offsetSummary || null,
      sysInt: dataObj.sysInt || null,
      autoPop: dataObj.autoPop || null,
    };
    const fileName = `GSTR3B_${tp.gstin}_${dataObj.rtnPrd}.json`;
    const prdStr = String(dataObj.rtnPrd || '');
    const mm = parseInt(prdStr.slice(0, 2), 10) || 4;
    const yy = parseInt(prdStr.slice(2, 6), 10) || Number(GSTConfig.getCurrentFY());
    const fyStart = mm >= 4 ? yy : yy - 1;
    const fyLbl = `${fyStart}-${String(fyStart + 1).slice(-2)}`;
    const b64 = utf8JsonToBase64(payload);
    const plugins = GSTHttp.getPlugins();
    if (GSTHttp.isNativeCapacitor() && plugins.GSTPremium && typeof plugins.GSTPremium.saveAndShareFile === 'function') {
      await plugins.GSTPremium.saveAndShareFile({
        base64: b64,
        fileName,
        mimeType: 'application/json',
        share: Boolean(share),
        saveToDownloads: !share,
        title: `${tp.alias || tp.tradeName} · GSTR-3B ${dataObj.rtnPrd}`,
        subFolder: buildClientExportSubFolder(tp, fyLbl),
      });
      GSTUI.toast(`${share ? 'Sharing' : 'Saved'} ${fileName}.`, 'success');
    } else {
      await GSTHttp.exportFile(fileName, JSON.stringify(payload, null, 2), 'application/json');
      GSTUI.toast(`Downloaded ${fileName}.`, 'success');
    }
  }

  async function exportGstr3bJsonZip(tp, fyLabel, dataRows, share) {
    if (!dataRows || dataRows.length === 0) return;
    const plugins = GSTHttp.getPlugins();
    const zipFileName = `GSTR3B_${tp.gstin}_FY${fyLabel}.zip`;
    if (GSTHttp.isNativeCapacitor() && plugins.GSTPremium && typeof plugins.GSTPremium.createAndShareZip === 'function') {
      const entries = dataRows.map((d) => ({
        fileName: `GSTR3B_${tp.gstin}_${d.rtnPrd}.json`,
        base64: utf8JsonToBase64(d),
      }));
      await plugins.GSTPremium.createAndShareZip({
        entries,
        zipFileName,
        share: Boolean(share),
        saveToDownloads: !share,
        title: `${tp.alias || tp.tradeName} · GSTR-3B FY ${fyLabel} JSON`,
        subFolder: buildClientExportSubFolder(tp, fyLabel),
      });
      GSTUI.toast(`${share ? 'Sharing' : 'Saved'} ${zipFileName} (${entries.length} JSON).`, 'success');
    } else {
      await exportGstr3bJsonSingle(tp, dataRows[0], false);
    }
  }

  function openGstr3bDataSheet(tp, dataObj) {
    if (!dataObj) return;
    const c = dataObj.computedSummary || GSTPremiumApi.calculateGstr3bSummaryTotals(dataObj.summary || {});
    const off = dataObj.offsetSummary || {};
    const si = dataObj.sysInt || {};
    const siInt = si.interest || {};
    const tot31 = c.totalItx_iosup + c.totalCtx_iosup + c.totalStx_iosup + c.totalCs_iosup;
    const tot311 = c.totalItx_ecosup + c.totalCtx_ecosup + c.totalStx_ecosup + c.totalCs_ecosup;
    const totItc = c.totalItx_elgITC + c.totalCtx_elgITC + c.totalStx_elgITC + c.totalCs_elgITC;
    const totIntrFee = c.totalItx_interestLtfee + c.totalCtx_interestLtfee + c.totalStx_interestLtfee + c.totalCs_interestLtfee;
    const totSysInt =
      Number(siInt.iamt || 0) + Number(siInt.camt || 0) + Number(siInt.samt || 0) + Number(siInt.csamt || 0);
    const nlsNR = (off.pdByNls && off.pdByNls.nonRev) || {};
    const nlsR = (off.pdByNls && off.pdByNls.rev) || {};
    const hasNls = Boolean(Object.keys(nlsNR).length > 0 || Object.keys(nlsR).length > 0);

    GSTUI.openSheet(
      `GSTR-3B · ${formatRtnPrdShort(dataObj.rtnPrd)}`,
      `
        <div class="gstr-data-kv tabular">
          <div class="kv-card"><div class="kv-label">3.1(a) Taxable</div><div class="kv-value">${GSTUI.formatINR(c.outwardTxVal)}</div></div>
          <div class="kv-card"><div class="kv-label">3.1 Total Tax</div><div class="kv-value">${GSTUI.formatINR(tot31)}</div></div>
          <div class="kv-card"><div class="kv-label">3.1.1(a) ECO Tax</div><div class="kv-value">${GSTUI.formatINR(tot311)}</div></div>
          <div class="kv-card"><div class="kv-label">3.2 Inter-State IGST</div><div class="kv-value">${GSTUI.formatINR(c.totalItx_intersup)}</div></div>
          <div class="kv-card"><div class="kv-label">4 Net Eligible ITC</div><div class="kv-value">${GSTUI.formatINR(totItc)}</div></div>
          <div class="kv-card"><div class="kv-label">5.1 Intr + Late Fee</div><div class="kv-value">${GSTUI.formatINR(totIntrFee)}</div></div>
          <div class="kv-card"><div class="kv-label">6 Paid Cash (tt_val)</div><div class="kv-value">${GSTUI.formatINR(c.totalCashpd_pmt)}</div></div>
          <div class="kv-card"><div class="kv-label">6 Paid ITC (tt_val)</div><div class="kv-value">${GSTUI.formatINR(c.totalITCpd_pmt)}</div></div>
        </div>
        <div class="kv-card" style="margin-bottom:8px">
          <div class="kv-label">5 Exempt / Nil / Non-GST Inward</div>
          <div class="kv-value tabular" style="font-size:12px">Inter: ${GSTUI.formatINR(c.totalTxInterSS_inwsup)} · Intra: ${GSTUI.formatINR(c.totalIntraSS_inwsup)}</div>
        </div>
        <div class="kv-card" style="margin-bottom:10px">
          <div class="kv-label">Pulled Metadata (${GSTUI.esc(dataObj.source || 'summary')})</div>
          <div style="font-size:11.5px; color:var(--text-secondary); margin-top:3px">
            • NIL Return: <strong>${dataObj.isNil ? 'Yes' : 'No'}</strong> · Pulled ${GSTUI.esc(GSTEngine.formatShortDate(String(dataObj.pulledAt || '').slice(0, 10)))}<br/>
            • Offset (taxpayble): <strong>${dataObj.taxPayable ? 'Loaded' : 'N/A'}</strong>${hasNls ? ' (incl. Neg. Liability)' : ''}<br/>
            • System Interest (sysint): <strong>${totSysInt > 0 ? GSTUI.formatINR(totSysInt) : (dataObj.sysInt ? '₹0.00' : 'N/A')}</strong>${si.filed_period ? ` (for ${GSTUI.esc(formatRtnPrdShort(si.filed_period))})` : ''}<br/>
            • R1/2B Auto-Pop: <strong>${dataObj.autoPop ? 'Saved' : 'Not included'}</strong>
          </div>
        </div>
        <div class="btn-grid">
          <button type="button" class="btn btn-primary" id="g3b-sheet-save-json">${GSTUI.ICONS.fileJson} Save JSON</button>
          <button type="button" class="btn" id="g3b-sheet-share-json">${GSTUI.ICONS.share} Share JSON</button>
        </div>
      `
    );

    const sBtn = document.getElementById('g3b-sheet-save-json');
    if (sBtn) sBtn.onclick = () => exportGstr3bJsonSingle(tp, dataObj, false).catch((e) => GSTUI.toast(e.message, 'error'));
    const shBtn = document.getElementById('g3b-sheet-share-json');
    if (shBtn) shBtn.onclick = () => exportGstr3bJsonSingle(tp, dataObj, true).catch((e) => GSTUI.toast(e.message, 'error'));
  }

  async function renderGstr3bWorkspace() {
    const gv = AppState.gstr3bView;
    if (!gv) return;
    const tp = await GSTDB.db.taxpayers.get(gv.gstin);
    if (!tp) {
      closeGstrWorkspace('gstr3b');
      return;
    }

    // Strictly local reads — ZERO automatic portal API calls on open / tab switch / FY change
    if (!gv.dropdown) {
      gv.dropdown = (await GSTDB.getReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL')) || null;
    }
    const selectedFy = String(gv.fy);
    const fyLabel = `${selectedFy}-${String(Number(selectedFy) + 1).slice(-2)}`;
    const pulledFyMap = await GSTDB.getReturnDataForFY(tp.gstin, selectedFy, 'GSTR3B_DATA');
    const allPulled3b = await GSTDB.getAllReturnDataByType(tp.gstin, 'GSTR3B_DATA');
    const syncedFysMap = await loadSyncedFyMetaMap(tp.gstin);
    const allReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
    const currentFyNum = Number(GSTConfig.getCurrentFY());
    const isCompletedFy = Number(selectedFy) < currentFyNum;
    const fyObj = (gv.dropdown && gv.dropdown.years && gv.dropdown.years.find((y) => String(y.fy) === selectedFy)) || null;
    const fyOptions = buildGstrFyOptions(gv.dropdown, tp);

    if (!gv.statusByFy[selectedFy]) {
      const seeded = buildSeededPeriodsFromLocal(selectedFy, 'GSTR3B', gv.dropdown, allReturns, null);
      if (seeded.length > 0) gv.statusByFy[selectedFy] = seeded;
    }
    const statusRows = gv.statusByFy[selectedFy] || null;

    const buildRowHtml = (r) => {
      if (r.isComp) {
        return `
          <tr data-g3b-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip cmp">CMP · N/A</span></td>
            <td style="text-align:right">—</td>
          </tr>
        `;
      }
      if (r.expired || r.filingStatus === 'NF') {
        return `
          <tr data-g3b-row="${GSTUI.esc(r.rtnPrd)}">
            <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
            <td><span class="gstr-status-chip muted">${r.expired ? 'Expired' : 'Not Filed'}</span></td>
            <td style="text-align:right">—</td>
          </tr>
        `;
      }
      const pulledRow = pulledFyMap[r.rtnPrd] || null;
      const isEligible = r.filingStatus === 'FIL' || Boolean(pulledRow);
      const chipCls = r.busy ? 'warn' : r.errMsg ? 'err' : pulledRow ? 'ok' : r.filingStatus === 'FIL' ? 'ok' : 'muted';
      const chipText = r.busy
        ? 'Pulling...'
        : r.errMsg
        ? (/time\s*out|504|502|503|429/i.test(r.errMsg) ? 'Timed Out' : 'Error')
        : pulledRow
        ? `Available${pulledRow.data && pulledRow.data.isNil ? ' (NIL)' : ''}`
        : r.filingStatus === 'FIL'
        ? 'Filed'
        : 'Not Available';

      return `
        <tr data-g3b-row="${GSTUI.esc(r.rtnPrd)}">
          <td><strong>${GSTUI.esc(r.label)}</strong><div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(r.rtnPrd)}</div></td>
          <td>
            <button type="button" class="gstr-status-chip ${chipCls}" data-g3b-msg="${GSTUI.esc(r.rtnPrd)}">${GSTUI.esc(chipText)}</button>
            ${pulledRow && !r.errMsg ? `<div class="gstr-msg-line">${GSTUI.esc(GSTEngine.formatShortDate(String(pulledRow.updatedAt || '').slice(0, 10)))}</div>` : ''}
          </td>
          <td style="text-align:right">
            ${
              isEligible
                ? `<div class="gstr-act-row">
                    ${
                      pulledRow
                        ? `<button type="button" class="gstr-act-btn icon-only" data-g3b-view="${GSTUI.esc(r.rtnPrd)}" title="View summary">${GSTUI.ICONS.eye}</button>
                           <button type="button" class="gstr-act-btn icon-only primary" data-g3b-json="${GSTUI.esc(r.rtnPrd)}" title="Save JSON">${GSTUI.ICONS.download}</button>`
                        : ''
                    }
                    <button type="button" class="gstr-act-btn emerald" data-g3b-pull="${GSTUI.esc(r.rtnPrd)}" ${gv.running ? 'disabled' : ''}>${pulledRow ? 'Re' : 'Pull'}</button>
                  </div>`
                : `<span style="font-size:10px; color:var(--text-muted)">—</span>`
            }
          </td>
        </tr>
      `;
    };

    const buildPullRowsHtml = () => {
      if (fyObj && fyObj.allComp) {
        return `<tr><td colspan="3" style="text-align:center; padding:20px 12px; color:var(--violet); font-weight:600; font-size:12px">Not Applicable — Composition taxpayer (CMP) for FY ${GSTUI.esc(fyLabel)}.</td></tr>`;
      }
      if (!statusRows || statusRows.length === 0) {
        return `<tr><td colspan="3" style="text-align:center; padding:22px 12px; color:var(--text-muted); font-size:12px">Select Financial Year and tap <strong>Refresh</strong> above to load GSTR-3B periods.</td></tr>`;
      }
      return statusRows.map(buildRowHtml).join('');
    };

    const pullableRows = Array.isArray(statusRows)
      ? statusRows.filter((r) => !r.isComp && !r.expired && (r.filingStatus === 'FIL' || Boolean(pulledFyMap[r.rtnPrd])))
      : [];
    const selectedCount = pullableRows.filter((r) => gv.selectedPrds.has(r.rtnPrd)).length;
    const pulledList = Object.values(pulledFyMap || {}).map((x) => x.data).filter(Boolean);

    const main = document.getElementById('main-view');
    if (!main) return;
    main.innerHTML = `
      <div class="client-detail-view">
        <div class="gstr-sticky-head">
          <div class="seg-tabs-3" style="grid-template-columns:repeat(2,1fr); margin-bottom:8px">
            <button type="button" class="seg-tab ${gv.activeTab === 'matrix' ? 'active' : ''}" data-g3b-tab="matrix">Matrix</button>
            <button type="button" class="seg-tab ${gv.activeTab === 'pull' ? 'active' : ''}" data-g3b-tab="pull">Pull</button>
          </div>

          <div class="section-bar" style="margin:0">
            ${
              gv.activeTab === 'matrix'
                ? `<div style="display:flex; align-items:center; gap:6px; width:100%; justify-content:space-between">
                    <button type="button" class="btn btn-sm btn-primary" id="g3b-refresh-btn" ${gv.running ? 'disabled' : ''}>${GSTUI.ICONS.refresh} Refresh</button>
                    <button type="button" class="btn btn-sm" id="g3b-force-refresh-btn" ${gv.running ? 'disabled' : ''}>Full Refresh</button>
                  </div>`
                : `<button type="button" class="picker-btn compact" id="g3b-fy-btn" ${gv.running ? 'disabled' : ''}>
                    <span>FY ${GSTUI.esc(fyLabel)}</span>
                    ${GSTUI.ICONS.chevDown}
                  </button>
                  <button type="button" class="btn btn-sm btn-primary" id="g3b-refresh-btn" ${gv.running ? 'disabled' : ''}>${GSTUI.ICONS.refresh} Refresh</button>`
            }
          </div>

          ${
            gv.running
              ? `<div class="gstr-run-bar" style="margin-top:7px; margin-bottom:0">
                  <span id="g3b-progress-text" style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${GSTUI.esc(gv.progressText || 'Working...')}</span>
                  <button type="button" class="btn btn-danger" id="g3b-stop-btn">Stop</button>
                </div>`
              : ''
          }
        </div>

        <div id="g3b-pane-matrix" class="${gv.activeTab === 'matrix' ? '' : 'hidden'}">
          ${buildGstrMatrixHtml('GSTR3B', tp, gv.dropdown, allReturns, allPulled3b, syncedFysMap)}
        </div>

        <div id="g3b-pane-pull" class="${gv.activeTab === 'pull' ? '' : 'hidden'}">
          <div class="sticky-table-box tall">
            <table class="hist-table gstr-fit-table tabular">
              <colgroup><col class="col-prd" /><col class="col-st" /><col class="col-act" /></colgroup>
              <thead>
                <tr><th>Period</th><th>Status</th><th style="text-align:right">Actions</th></tr>
              </thead>
              <tbody id="g3b-pull-tbody">${buildPullRowsHtml()}</tbody>
            </table>
          </div>

          ${
            pullableRows.length > 0 || pulledList.length > 0
              ? `<div class="gstr-bottom-bar">
                  <button type="button" class="btn btn-primary" id="g3b-pull-all" ${gv.running || pullableRows.length === 0 ? 'disabled' : ''}>Pull All (${pullableRows.length})</button>
                  <button type="button" class="btn" id="g3b-zip-json" ${gv.running || pulledList.length === 0 ? 'disabled' : ''}>JSON ZIP (${pulledList.length})</button>
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    const stopBtn = document.getElementById('g3b-stop-btn');
    if (stopBtn) {
      stopBtn.onclick = () => {
        gv.cancelRequested = true;
        gv.progressText = 'Stopping after current request...';
        const pt = document.getElementById('g3b-progress-text');
        if (pt) pt.textContent = gv.progressText;
      };
    }

    bindMatrixCellInspect('GSTR3B', tp, allReturns);

    const bind3bRowEvents = () => {
      document.querySelectorAll('[data-g3b-chk]').forEach((cb) => {
        cb.onchange = () => {
          const pk = cb.dataset.g3bChk;
          if (cb.checked) gv.selectedPrds.add(pk);
          else gv.selectedPrds.delete(pk);
          renderGstr3bWorkspace();
        };
      });
      document.querySelectorAll('[data-g3b-msg]').forEach((btn) => {
        btn.onclick = () => {
          const r = (gv.statusByFy[selectedFy] || []).find((x) => x.rtnPrd === btn.dataset.g3bMsg);
          const pulled = pulledFyMap[btn.dataset.g3bMsg];
          if (pulled && pulled.data && !(r && r.errMsg)) {
            openGstr3bDataSheet(tp, pulled.data);
            return;
          }
          if (r) {
            showFullStatusMessageSheet(
              `GSTR-3B · ${formatRtnPrdShort(r.rtnPrd)}`,
              r.errMsg ? 'Error' : r.filingStatus === 'FIL' ? 'Filed' : 'Not Available',
              r.errMsg || (r.filingStatus === 'FIL' ? 'Filed — tap Pull to fetch live GSTR-3B data.' : 'No live status fetched yet. Tap Refresh.')
            );
          }
        };
      });
      document.querySelectorAll('[data-g3b-pull]').forEach((btn) => {
        btn.onclick = async () => {
          const r = (gv.statusByFy[selectedFy] || []).find((x) => x.rtnPrd === btn.dataset.g3bPull);
          if (!r) return;
          if (!gv.forcePull && isCompletedFy && pulledFyMap[r.rtnPrd]) {
            const ok = await GSTUI.confirmDialog({
              title: 'Overwrite Saved Data?',
              message: `FY ${fyLabel} is completed and ${r.label} is already pulled locally. Re-pull and overwrite saved data?`,
              confirmText: 'Force Pull',
              cancelText: 'Cancel',
            });
            if (!ok) return;
          }
          pullBatch([r], true);
        };
      });
      document.querySelectorAll('[data-g3b-view]').forEach((btn) => {
        btn.onclick = () => {
          const row = pulledFyMap[btn.dataset.g3bView];
          if (row && row.data) openGstr3bDataSheet(tp, row.data);
        };
      });
      document.querySelectorAll('[data-g3b-json]').forEach((btn) => {
        btn.onclick = () => {
          const row = pulledFyMap[btn.dataset.g3bJson];
          if (row && row.data) {
            exportGstr3bJsonSingle(tp, row.data, false).catch((e) => GSTUI.toast(e.message, 'error'));
          }
        };
      });
    };

    const pullBatch = async (rowsToPull, isSingleAction = false) => {
      if (gv.running || !rowsToPull || rowsToPull.length === 0) return;
      const valid = await requireClientPortalSession(tp, selectedFy);
      if (!valid) return;

      let actualTargets = rowsToPull;
      let skippedCnt = 0;
      if (!isSingleAction && !gv.forcePull) {
        actualTargets = rowsToPull.filter((r) => !pulledFyMap[r.rtnPrd]);
        skippedCnt = rowsToPull.length - actualTargets.length;
        if (actualTargets.length === 0) {
          GSTUI.toast(`All ${skippedCnt} selected period(s) already pulled. Enable Force Pull to overwrite.`, 'info', 3000);
          return;
        }
      }

      gv.running = true;
      gv.cancelRequested = false;
      let okCnt = 0;
      let failCnt = 0;
      renderGstr3bWorkspace();

      try {
        for (let i = 0; i < actualTargets.length; i++) {
          if (gv.cancelRequested) {
            GSTUI.toast('Pull stopped.', 'info', 2000);
            break;
          }
          const r = actualTargets[i];
          r.busy = true;
          gv.progressText = `Pulling ${r.label} (${i + 1}/${actualTargets.length})...`;
          const pt = document.getElementById('g3b-progress-text');
          if (pt) pt.textContent = gv.progressText;
          const trEl = document.querySelector(`[data-g3b-row="${r.rtnPrd}"]`);
          if (trEl) trEl.outerHTML = buildRowHtml(r);

          try {
            const bundle = await GSTPremiumApi.fetchGstr3bDataBundle(tp, r.rtnPrd, AppState.settings, {
              includeAutoPop: true,
            });
            await GSTDB.saveReturnData(tp.gstin, selectedFy, 'GSTR3B_DATA', r.rtnPrd, bundle);
            if (bundle && bundle.formDetails) {
              await syncFormDetailsIntoReturns(tp, selectedFy, r.rtnPrd, bundle.formDetails);
            }
            pulledFyMap[r.rtnPrd] = { data: bundle, updatedAt: bundle.pulledAt };
            r.errMsg = '';
            r.filingStatus = 'FIL';
            okCnt++;
          } catch (err) {
            r.errMsg = err.message || 'Pull failed';
            failCnt++;
            if (err && err.isAuthExpired) {
              r.busy = false;
              AppState.activeSession = null;
              GSTUI.toast('Session expired — pull stopped.', 'warning', 3200);
              break;
            }
          } finally {
            r.busy = false;
          }

          const trDone = document.querySelector(`[data-g3b-row="${r.rtnPrd}"]`);
          if (trDone) {
            trDone.outerHTML = buildRowHtml(r);
            bind3bRowEvents();
          }

          if (i < actualTargets.length - 1 && !gv.cancelRequested) {
            await waitMs(getPacedDelayMs());
          }
        }
        if (okCnt > 0) await loadData();
        if (!gv.cancelRequested) {
          const msgParts = [`Pulled ${okCnt}`];
          if (skippedCnt > 0) msgParts.push(`Skipped ${skippedCnt} cached`);
          if (failCnt > 0) msgParts.push(`${failCnt} failed`);
          GSTUI.toast(msgParts.join(' · '), failCnt ? 'warning' : 'success', 3400);
        }
      } finally {
        gv.running = false;
        gv.progressText = '';
        renderGstr3bWorkspace();
      }
    };

    bind3bRowEvents();

    document.querySelectorAll('[data-g3b-tab]').forEach((btn) => {
      btn.onclick = () => {
        gv.activeTab = btn.dataset.g3bTab;
        renderGstr3bWorkspace();
      };
    });

    const g3bFyBtn = document.getElementById('g3b-fy-btn');
    if (g3bFyBtn) g3bFyBtn.onclick = () => {
      if (gv.running) return;
      GSTUI.openSheet(
        'Select Financial Year · GSTR-3B',
        `<div class="option-list">
          ${fyOptions
            .map(
              (o) => `<button type="button" class="option-row ${o.value === selectedFy ? 'active' : ''}" data-g3b-pick-fy="${GSTUI.esc(o.value)}">
                <span>FY ${GSTUI.esc(o.label)}</span><span>${o.value === selectedFy ? '✓' : ''}</span>
              </button>`
            )
            .join('')}
        </div>`
      );
      document.querySelectorAll('[data-g3b-pick-fy]').forEach((b) => {
        b.onclick = () => {
          gv.fy = String(b.dataset.g3bPickFy);
          gv.selectedPrds.clear();
          GSTUI.closeSheet();
          renderGstr3bWorkspace();
        };
      });
    };

    const autoPopEl = document.getElementById('g3b-inc-autopop');
    if (autoPopEl) {
      autoPopEl.onchange = () => {
        gv.includeAutoPop = Boolean(autoPopEl.checked);
      };
    }
    const forcePullEl = document.getElementById('g3b-force-pull');
    if (forcePullEl) {
      forcePullEl.onchange = () => {
        gv.forcePull = Boolean(forcePullEl.checked);
      };
    }

    // Refresh handler: Matrix -> 1 returnstatus call per FY (Option B skips past synced FYs);
    // Pull -> reuses cached dropdown/MATRIX_SYNC_META for completed FYs, else 1 returnstatus call
    const runG3bRefresh = async (forceRefresh = false) => {
      if (gv.running) return;
      if (gv.activeTab === 'matrix') {
        await runMatrixReturnStatusSync('gstr3b', tp, gv, forceRefresh);
        return;
      }

      const valid = await requireClientPortalSession(tp, selectedFy);
      if (!valid) return;

      gv.running = true;
      gv.cancelRequested = false;
      gv.progressText = `Checking FY ${fyLabel} GSTR-3B status...`;
      renderGstr3bWorkspace();

      try {
        const hasCachedFyInDd = Boolean(
          gv.dropdown && Array.isArray(gv.dropdown.years) && gv.dropdown.years.some((y) => String(y.fy) === selectedFy)
        );
        if (!hasCachedFyInDd || !isCompletedFy || forceRefresh) {
          const dd = await GSTPremiumApi.fetchReturnsDropdown(AppState.settings);
          gv.dropdown = dd;
          await GSTDB.saveReturnData(tp.gstin, 'ALL', 'DROPDOWN', 'ALL', dd);
        }

        const targetYearObj = gv.dropdown && gv.dropdown.years && gv.dropdown.years.find((y) => String(y.fy) === selectedFy);
        if (!targetYearObj || targetYearObj.allComp) {
          gv.statusByFy[selectedFy] = [];
          GSTUI.toast(
            !targetYearObj ? `FY ${fyLabel} not listed in portal dropdown.` : `FY ${fyLabel} is Composition (CMP · N/A).`,
            'info'
          );
          return;
        }

        const syncedNow = await loadSyncedFyMetaMap(tp.gstin);
        const usedCache = isCompletedFy && !forceRefresh && Boolean(syncedNow[selectedFy]);
        if (!usedCache) {
          const retRows = await GSTPremiumApi.fetchAuthReturnStatusForFy(tp.gstin, selectedFy, AppState.settings);
          await saveSyncedFyRowsToDb(tp.gstin, selectedFy, retRows);
          await loadData();
        }

        const latestReturns = await GSTDB.db.returns.where('gstin').equals(tp.gstin).toArray();
        const retLookup = {};
        for (const r of latestReturns) {
          if (String(r.returnType || '').toUpperCase() === 'GSTR3B' && String(r.fy) === selectedFy) {
            retLookup[r.periodKey] = r;
          }
        }

        const outRows = targetYearObj.months.map((m) => {
          if (m.rt === 'CO') {
            return { rtnPrd: m.value, label: m.month, isComp: true, filingStatus: 'NA', expired: false, errMsg: '', busy: false };
          }
          const mm = String(m.value).slice(0, 2);
          const moMeta = GSTConfig.MONTHS_FY.find((x) => x.key === mm);
          const savedRec = retLookup[mm] || (moMeta ? retLookup[moMeta.quarter] : null);
          const isFiled = savedRec && String(savedRec.status || '').toLowerCase() === 'filed';
          return {
            rtnPrd: m.value,
            label: m.month,
            isComp: false,
            filingStatus: isFiled ? 'FIL' : 'NF',
            expired: false,
            errMsg: '',
            busy: false,
          };
        });
        gv.statusByFy[selectedFy] = outRows;
        GSTUI.toast(
          usedCache
            ? `Loaded FY ${fyLabel} from local cache (tap Force to re-check).`
            : `Refreshed FY ${fyLabel} GSTR-3B status (1 API call).`,
          usedCache ? 'info' : 'success',
          2600
        );
      } catch (err) {
        if (err && err.isAuthExpired) {
          AppState.activeSession = null;
          await requireClientPortalSession(tp, selectedFy);
        } else {
          GSTUI.toast(err.message || 'Refresh failed.', 'error', 3600);
        }
      } finally {
        gv.running = false;
        gv.progressText = '';
        renderGstr3bWorkspace();
      }
    };

    document.getElementById('g3b-refresh-btn').onclick = () => runG3bRefresh(false);
    const g3bForceBtn = document.getElementById('g3b-force-refresh-btn');
    if (g3bForceBtn) g3bForceBtn.onclick = () => runG3bRefresh(true);

    const pullAllBtn = document.getElementById('g3b-pull-all');
    if (pullAllBtn) {
      pullAllBtn.onclick = () => {
        if (gv.running || pullableRows.length === 0) return;
        const pendingRows = pullableRows.filter((r) => !pulledFyMap[r.rtnPrd]);
        GSTUI.openSheet(
          'Pull All GSTR-3B Data',
          `<p style="font-size:12.5px; color:var(--text-secondary); margin:0 0 12px">Choose which filed periods to pull for FY ${GSTUI.esc(fyLabel)}:</p>
           <div style="display:flex; flex-direction:column; gap:8px">
             <button type="button" class="btn btn-primary btn-full" id="g3b-pa-pending" ${pendingRows.length === 0 ? 'disabled' : ''}>Pull Pending (${pendingRows.length})</button>
             <button type="button" class="btn btn-full" id="g3b-pa-force">Force All (${pullableRows.length})</button>
           </div>`
        );
        const pBtn = document.getElementById('g3b-pa-pending');
        const fBtn = document.getElementById('g3b-pa-force');
        if (pBtn) pBtn.onclick = () => { GSTUI.closeSheet(); gv.forcePull = false; pullBatch(pendingRows, false); };
        if (fBtn) fBtn.onclick = () => { GSTUI.closeSheet(); gv.forcePull = true; pullBatch(pullableRows, true); };
      };
    }

    const zipJsonBtn = document.getElementById('g3b-zip-json');
    if (zipJsonBtn) {
      zipJsonBtn.onclick = () => {
        exportGstr3bJsonZip(tp, fyLabel, pulledList, false).catch((e) => GSTUI.toast(e.message, 'error'));
      };
    }
  }

  function bindClientReturnRowHandlers(tp, returns, selectedFy, prefs) {
    const sortedReturns = sortClientReturnsAprMar(returns);
    const refreshAfterCache = () => updateClientDetailFyInPlace(tp.gstin, selectedFy);

    document.querySelectorAll('[data-cd-ret-pdf]').forEach((btn) => {
      btn.onclick = () => {
        const retRow = sortedReturns[Number(btn.dataset.cdRetPdf)];
        if (!retRow) return;
        const shareMode = btn.dataset.share === '1';
        const qKey = GSTEngine.getMonthMeta(retRow.periodKey).quarter;
        const uPref = (prefs && prefs[qKey]) || 'M';
        GSTPremiumUI.handleSingleReturnPdfAction(
          tp,
          retRow,
          selectedFy,
          uPref,
          shareMode,
          ensureClientSessionInteractive,
          refreshAfterCache
        );
      };
    });

    document.querySelectorAll('[data-cd-ret-sum]').forEach((btn) => {
      btn.onclick = () => {
        const retRow = sortedReturns[Number(btn.dataset.cdRetSum)];
        if (!retRow) return;
        const qKey = GSTEngine.getMonthMeta(retRow.periodKey).quarter;
        const uPref = (prefs && prefs[qKey]) || 'M';
        openDedicatedReturnWorkspace(tp, retRow, selectedFy, uPref);
      };
    });

    const batchPdfBtn = document.getElementById('cd-batch-pdf-btn');
    if (batchPdfBtn) {
      batchPdfBtn.onclick = () =>
        GSTPremiumUI.openBatchReturnPdfSheet(tp, selectedFy, returns, prefs, ensureClientSessionInteractive, refreshAfterCache);
    }

    const openCashBtn = document.getElementById('cd-open-cash-stmt');
    if (openCashBtn) {
      openCashBtn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openLedgerStatementWorkspace(tp, 'cash', curFy);
      };
    }

    const openCreditBtn = document.getElementById('cd-open-credit-stmt');
    if (openCreditBtn) {
      openCreditBtn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openLedgerStatementWorkspace(tp, 'credit', curFy);
      };
    }

    const openRcmBtn = document.getElementById('cd-open-rcm-stmt');
    if (openRcmBtn) {
      openRcmBtn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openLedgerStatementWorkspace(tp, 'rcm', curFy);
      };
    }
  }

  function formatPrefChipText(val) {
    if (val === 'C') return 'Comp';
    if (val === 'Q') return 'QRMP';
    return 'M';
  }

  // Smooth in-place FY update inside Client Detail section
  async function updateClientDetailFyInPlace(gstin, chosenFy) {
    const selectedFy = String(chosenFy);
    if (AppState.clientDetail && AppState.clientDetail.gstin === gstin) {
      AppState.clientDetail.fy = selectedFy;
    }
    const tp = await GSTDB.db.taxpayers.get(gstin);
    if (!tp) return;

    const [returns, fyPrefsMap, authSnap, cachedKeysSet, cachedChallans, cashStmt, creditStmt] = await Promise.all([
      GSTDB.getReturnsByGstin(gstin, selectedFy),
      GSTDB.getFilingPrefsForFY(selectedFy),
      GSTDB.getAuthSnapshot(gstin),
      GSTDB.getCachedPayloadKeysForFY(gstin, selectedFy),
      GSTDB.getChallansForFY(gstin, selectedFy),
      GSTDB.getLedgerStatement(gstin, selectedFy, 'cash'),
      GSTDB.getLedgerStatement(gstin, selectedFy, 'credit'),
    ]);
    const prefs = fyPrefsMap[gstin] || {};
    const fyLabel = `${selectedFy}-${String(Number(selectedFy) + 1).slice(-2)}`;
    const isLoggedThis = AppState.activeSession && AppState.activeSession.gstin === tp.gstin;
    const fyEligible = global.GSTPremiumUI ? GSTPremiumUI.isFyPdfEligible(selectedFy) : Number(selectedFy) >= 2017;
    const isProActive = Boolean(global.GSTPremiumLicense && GSTPremiumLicense.isFyUnlocked(selectedFy));

    const fyBtnSpan = document.querySelector('#cd-fy-btn span');
    if (fyBtnSpan) fyBtnSpan.textContent = `FY ${fyLabel}`;

    const chlnFyBtnSpan = document.querySelector('#cd-chln-fy-btn span');
    if (chlnFyBtnSpan) chlnFyBtnSpan.textContent = `FY ${fyLabel}`;

    const ltFyBtnSpan = document.querySelector('#cd-lt-fy-btn span');
    if (ltFyBtnSpan) ltFyBtnSpan.textContent = `FY ${fyLabel}`;

    const batchBtn = document.getElementById('cd-batch-pdf-btn');
    if (batchBtn) {
      batchBtn.classList.toggle('hidden', !(isProActive && fyEligible));
    }

    const loginBtn = document.getElementById('cd-portal-login');
    if (loginBtn) {
      loginBtn.innerHTML = `${GSTUI.ICONS.key} ${isLoggedThis ? `Refresh Auth Data (${fyLabel})` : `Portal Login & Sync (${fyLabel})`}`;
    }

    const prefEl = document.getElementById('cd-pref-strip');
    if (prefEl && tp.gstType !== 'TDS') {
      const defP = tp.gstType === 'COMPOSITION' ? 'C' : 'M';
      prefEl.innerHTML =
        `<span style="color:var(--text-muted); font-weight:600">FY ${GSTUI.esc(fyLabel)} Pref:</span> ` +
        ['Q1', 'Q2', 'Q3', 'Q4']
          .map((q) => `<span>${q}: <strong style="color:var(--primary)">${formatPrefChipText(prefs[q] || defP)}</strong></span>`)
          .join('');
    }

    const tbody = document.getElementById('cd-returns-tbody');
    if (tbody) {
      tbody.innerHTML = buildClientReturnsRowsHtml(returns, selectedFy, fyLabel, cachedKeysSet, isProActive);
    }

    const profToWrap = document.getElementById('cd-profile-to-wrap');
    if (profToWrap) {
      profToWrap.innerHTML = buildClientAnnualTurnoverCardHtml(authSnap, selectedFy, fyLabel);
    }

    const ltBody = document.getElementById('cd-lt-body');
    if (ltBody) {
      ltBody.innerHTML = buildClientLedgerTurnoverHtml(authSnap, selectedFy, fyLabel, Boolean(cashStmt), Boolean(creditStmt), isProActive);
    }

    const chlnBody = document.getElementById('cd-challans-body');
    if (chlnBody) {
      chlnBody.innerHTML = GSTPremiumUI.renderChallanCardsHtml(cachedChallans, fyLabel, isProActive);
      GSTPremiumUI.bindChallanRowHandlers(tp, selectedFy, chlnBody, ensureClientSessionInteractive);
    }

    bindClientReturnRowHandlers(tp, returns, selectedFy, prefs);
  }

  function openModalFyPickerSheet(tp) {
    const currentModalFy = (AppState.clientDetail && AppState.clientDetail.fy) || AppState.fy;
    const options = getClientFyOptions(tp);
    GSTUI.openSheet(
      `Select FY · ${tp.alias || tp.tradeName}`,
      `
        <div class="option-list">
          ${options
            .map(
              (o) => `
              <button type="button" class="option-row ${o.value === String(currentModalFy) ? 'active' : ''}" data-modal-pick-fy="${o.value}">
                <span>FY ${GSTUI.esc(o.full)}</span>
                <span>${o.value === String(currentModalFy) ? '✓' : ''}</span>
              </button>
            `
            )
            .join('')}
        </div>
      `
    );

    document.querySelectorAll('[data-modal-pick-fy]').forEach((btn) => {
      btn.onclick = async () => {
        const chosenFy = String(btn.dataset.modalPickFy);
        GSTUI.closeSheet();
        await updateClientDetailFyInPlace(tp.gstin, chosenFy);
      };
    });
  }

  function openClientDetailSheet(gstin, activeTab = 'profile', modalFy = AppState.fy) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const main = document.getElementById('main-view');
    const isAlreadyClient = AppState.tab === 'client' && AppState.clientDetail;
    const prevTab = isAlreadyClient
      ? AppState.clientDetail.prevTab || 'tracker'
      : AppState.tab === 'ledger_view' || AppState.tab === 'gstr1_view' || AppState.tab === 'gstr3b_view'
      ? ((AppState.clientDetail && AppState.clientDetail.prevTab) || 'tracker')
      : AppState.tab === 'return_view'
      ? 'tracker'
      : AppState.tab || 'tracker';
    const prevScrollTop = isAlreadyClient
      ? AppState.clientDetail.prevScrollTop || 0
      : main
      ? main.scrollTop
      : 0;

    const reopenGstr2b = activeTab === 'gstr2b';
    let normalizedTab = reopenGstr2b ? 'more' : (activeTab || 'profile');
    if (normalizedTab === 'overview' || normalizedTab === 'portal') {
      normalizedTab = 'profile';
    }

    AppState.clientDetail = {
      gstin: cleanGstin,
      activeTab: normalizedTab,
      fy: String(modalFy || AppState.fy),
      prevTab,
      prevScrollTop,
    };
    AppState.returnView = null;
    AppState.tab = 'client';
    AppState.selectMode = false;
    AppState.selectedGstins.clear();
    AppState.selectedArns.clear();
    render(isAlreadyClient ? '' : 'right');
    if (main && !isAlreadyClient) main.scrollTop = 0;
    if (reopenGstr2b) {
      GSTDB.db.taxpayers.get(cleanGstin).then((tpObj) => {
        if (tpObj) openGstr2bWorkspace(tpObj, String(modalFy || AppState.fy));
      });
    }
  }

  async function renderClientDetailSection() {
    const cd = AppState.clientDetail;
    if (!cd) return;
    const gstin = cd.gstin;
    const activeTab = cd.activeTab === 'overview' || cd.activeTab === 'portal' ? 'profile' : cd.activeTab || 'profile';
    const selectedFy = String(cd.fy || AppState.fy);

    const tp = await GSTDB.db.taxpayers.get(gstin);
    if (!tp) {
      closeClientDetail();
      return;
    }

    const [returns, fyPrefsMap, authSnap, cachedKeysSet, cachedChallans, cashStmt, creditStmt, allHistReturns] = await Promise.all([
      GSTDB.getReturnsByGstin(gstin, selectedFy),
      GSTDB.getFilingPrefsForFY(selectedFy),
      GSTDB.getAuthSnapshot(gstin),
      GSTDB.getCachedPayloadKeysForFY(gstin, selectedFy),
      GSTDB.getChallansForFY(gstin, selectedFy),
      GSTDB.getLedgerStatement(gstin, selectedFy, 'cash'),
      GSTDB.getLedgerStatement(gstin, selectedFy, 'credit'),
      GSTDB.db.returns.where('gstin').equals(gstin).toArray(),
    ]);
    const prefs = fyPrefsMap[gstin] || {};
    const isLoggedThis = AppState.activeSession && AppState.activeSession.gstin === tp.gstin;
    const fyLabel = `${selectedFy}-${String(Number(selectedFy) + 1).slice(-2)}`;
    const fyEligible = global.GSTPremiumUI ? GSTPremiumUI.isFyPdfEligible(selectedFy) : Number(selectedFy) >= 2017;
    const isProActive = Boolean(global.GSTPremiumLicense && GSTPremiumLicense.isFyUnlocked(selectedFy));

    const defP = tp.gstType === 'COMPOSITION' ? 'C' : 'M';
    const prefStripHtml =
      tp.gstType !== 'TDS'
        ? `<div class="pref-inline-strip" id="cd-pref-strip">
            <span style="color:var(--text-muted); font-weight:600">FY ${GSTUI.esc(fyLabel)} Pref:</span>
            ${['Q1', 'Q2', 'Q3', 'Q4']
              .map(
                (q) =>
                  `<span>${q}: <strong style="color:var(--primary)">${formatPrefChipText(prefs[q] || defP)}</strong></span>`
              )
              .join('')}
          </div>`
        : '';

    const showTradeSub = Boolean(tp.alias && tp.tradeName && tp.alias !== tp.tradeName);
    const showLegalSub = Boolean(tp.legalName);
    const waDigits = normalizeWhatsAppDigits(tp.whatsapp);
    const cInfo = tp.contacted || null;
    const hasGstnContact = Boolean(cInfo && (cInfo.name || cInfo.mobNum || cInfo.email));
    const cachedCerts = (authSnap && authSnap.certs) || [];
    const cachedCertPdfs = (authSnap && authSnap.certPdfs) || {};
    const enabledNotifySet = getClientEnabledNotifyReturns(tp);
    const notifyOptions =
      tp.gstType === 'COMPOSITION'
        ? [['CMP08', 'CMP-08 (18th)']]
        : tp.gstType === 'TDS'
        ? [['GSTR7', 'GSTR-7 (10th)']]
        : [
            ['GSTR1', 'GSTR-1 (11th / 13th)'],
            ['GSTR3B', 'GSTR-3B (20th / 22nd / 24th)'],
          ];

    const credStatusLabel =
      tp.credStatus === 'WRONG_PASSWORD'
        ? '<span style="color:var(--rose); font-weight:700">Wrong Password</span>'
        : tp.credStatus === 'EXPIRED'
        ? '<span style="color:var(--amber); font-weight:700">Password Expired</span>'
        : tp.portalUsername
        ? `<span class="mono">${GSTUI.esc(tp.portalUsername)}</span>`
        : '<span style="color:var(--text-muted)">Not saved</span>';

    // TAB 1 (DEFAULT): PROFILE
    const profileTabHtml = `
      <div class="profile-summary-card">
        <div class="profile-top-row">
          <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${GSTUI.esc(tp.gstin)}">
            ${GSTUI.esc(tp.gstin)} ${GSTUI.ICONS.copy}
          </button>
          <div style="display:flex; gap:6px; flex-shrink:0">
            <button type="button" class="btn btn-sm" id="cd-refresh-profile" title="Update profile details from GSTIN">${GSTUI.ICONS.refresh} Profile</button>
            <button type="button" class="btn btn-sm" id="cd-edit">Edit</button>
          </div>
        </div>
        ${showTradeSub ? `<div class="legal-name-line"><strong>Trade Name:</strong> ${GSTUI.esc(tp.tradeName)}</div>` : ''}
        ${showLegalSub ? `<div class="legal-name-line"><strong>Legal Name:</strong> ${GSTUI.esc(tp.legalName)}</div>` : ''}
        <div class="profile-meta-strip two-col">
          <div>
            <div class="meta-cell-label">Type</div>
            <div class="meta-cell-val">${GSTUI.esc(formatRegType(tp.gstType))} · ${GSTUI.esc(formatStatusLabel(tp.status))}</div>
          </div>
          <div>
            <div class="meta-cell-label">Regd</div>
            <div class="meta-cell-val tabular">
              ${GSTUI.esc(GSTEngine.formatShortDate(tp.activeFrom) || 'Not set')}
              ${tp.cancelledOn ? `<span style="color:var(--rose); font-size:11px"> (Canc: ${GSTUI.esc(GSTEngine.formatShortDate(tp.cancelledOn))})</span>` : ''}
            </div>
          </div>
        </div>
        ${prefStripHtml}
      </div>

      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px">
          <div style="min-width:0">
            <span class="meta-cell-label">GST Portal Access</span>
            <div style="font-size:13px; font-weight:700; margin-top:1px; overflow:hidden; text-overflow:ellipsis">${credStatusLabel}</div>
          </div>
          <div style="display:flex; align-items:center; gap:7px; flex-shrink:0">
            ${
              tp.portalUsername
                ? `<button type="button" class="btn btn-sm" id="cd-reveal-pwd" title="Reveal Password" aria-label="Reveal Password">${GSTUI.ICONS.eye}</button>`
                : ''
            }
            <button type="button" class="btn btn-sm" id="cd-creds">${GSTUI.ICONS.key} ${tp.portalUsername ? 'Edit Login' : 'Save Login'}</button>
          </div>
        </div>

        <button type="button" class="btn btn-lg btn-primary btn-full" id="cd-portal-login">
          ${GSTUI.ICONS.key} ${isLoggedThis ? `Refresh Auth Data (${fyLabel})` : `Portal Login & Sync (${fyLabel})`}
        </button>
        <div class="${isLoggedThis ? 'btn-grid' : ''}" style="margin-top:8px">
          <button type="button" class="btn btn-full" id="cd-open-webview" style="min-height:40px; color:var(--primary); background:var(--primary-soft); border-color:var(--primary-border)">
            ${GSTUI.ICONS.globe} Open Portal
          </button>
          ${
            isLoggedThis
              ? `<button type="button" class="btn btn-danger btn-full" id="cd-end-session" style="min-height:40px">
                  End Session
                </button>`
              : ''
          }
        </div>
      </div>

      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px">
          <div class="meta-cell-label">Due Date Alert Preferences</div>
          <span class="type-badge ${AppState.settings && AppState.settings.dueNotifyEnabled ? 'type-einvoice' : 'type-regular'}" style="font-size:10px">
            ${AppState.settings && AppState.settings.dueNotifyEnabled ? `Active · ${GSTUI.esc(AppState.settings.dueNotifyTime || '09:30')}` : 'Muted in Settings'}
          </span>
        </div>
        <div class="chip-row" style="padding:2px 0">
          ${notifyOptions
            .map(
              ([rCode, rLabel]) =>
                `<button type="button" class="chip ${enabledNotifySet.has(rCode) ? 'active' : ''}" data-cd-notify-rtype="${GSTUI.esc(rCode)}">${GSTUI.esc(rLabel)}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="contact-card" style="margin-bottom:10px">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px">
          <div class="meta-cell-label">Client Communication Master</div>
          <button type="button" class="btn btn-sm" id="cd-edit-contacts" style="height:26px; padding:0 9px; font-size:11px">Edit</button>
        </div>

        <div class="contact-row">
          <span style="font-size:12px; color:var(--text-secondary)">WhatsApp:</span>
          ${
            tp.whatsapp
              ? `<div style="display:flex; align-items:center; gap:6px">
                  <a href="https://wa.me/${GSTUI.esc(waDigits)}" target="_blank" rel="noopener" class="wa-btn-pill tabular">WhatsApp ${GSTUI.esc(tp.whatsapp)}</a>
                  <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${GSTUI.esc(tp.whatsapp)}">${GSTUI.ICONS.copy}</button>
                </div>`
              : `<span style="font-size:12px; color:var(--text-muted)">Not added</span>`
          }
        </div>

        <div class="contact-row">
          <span style="font-size:12px; color:var(--text-secondary)">Email Master:</span>
          ${
            tp.emailMaster
              ? `<div style="display:flex; align-items:center; gap:6px; min-width:0">
                  <a href="mailto:${GSTUI.esc(tp.emailMaster)}" class="contact-link" style="overflow:hidden; text-overflow:ellipsis">${GSTUI.esc(tp.emailMaster)}</a>
                  <button type="button" class="copy-pill" data-action="copy-text" data-value="${GSTUI.esc(tp.emailMaster)}">${GSTUI.ICONS.copy}</button>
                </div>`
              : `<span style="font-size:12px; color:var(--text-muted)">Not added</span>`
          }
        </div>
      </div>

      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
          <div class="meta-cell-label">Registration &amp; Tax Certificates</div>
          <button type="button" class="btn btn-sm" id="cd-fetch-certs-btn" style="height:26px; padding:0 9px; font-size:11px">
            ${GSTUI.ICONS.refresh} Fetch
          </button>
        </div>
        <div id="cd-certs-list">${GSTPremiumUI.renderCertificatesRowsHtml(cachedCerts, cachedCertPdfs)}</div>
      </div>

      ${
        hasGstnContact
          ? `<div class="contact-card" style="margin-bottom:10px">
              <div class="meta-cell-label" style="margin-bottom:4px">GSTN Registered Contact</div>
              ${
                cInfo.name
                  ? `<div class="contact-row">
                      <span style="font-weight:700; color:var(--text)">${GSTUI.esc(cInfo.name)}</span>
                      ${tp.constitution ? `<span class="type-badge type-regular">${GSTUI.esc(tp.constitution)}</span>` : ''}
                    </div>`
                  : ''
              }
              ${
                cInfo.mobNum
                  ? `<div class="contact-row">
                      <a href="tel:${GSTUI.esc(cInfo.mobNum)}" class="contact-link tabular">${GSTUI.esc(cInfo.mobNum)}</a>
                      <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${GSTUI.esc(cInfo.mobNum)}">Copy ${GSTUI.ICONS.copy}</button>
                    </div>`
                  : ''
              }
              ${
                cInfo.email
                  ? `<div class="contact-row">
                      <a href="mailto:${GSTUI.esc(cInfo.email)}" class="contact-link">${GSTUI.esc(cInfo.email)}</a>
                      <button type="button" class="copy-pill" data-action="copy-text" data-value="${GSTUI.esc(cInfo.email)}">Copy ${GSTUI.ICONS.copy}</button>
                    </div>`
                  : ''
              }
            </div>`
          : ''
      }

      <div class="auth-card">
        <div class="meta-cell-label" style="margin-bottom:4px">Registration &amp; Jurisdiction</div>
        <table class="reg-kv-table">
          <tbody>
            ${tp.constitution ? `<tr><th>Constitution</th><td><strong>${GSTUI.esc(tp.constitution)}</strong></td></tr>` : ''}
            <tr>
              <th>e-Invoice</th>
              <td>
                <span class="type-badge ${tp.einvoice ? 'type-einvoice' : 'type-regular'}" style="font-size:10px">
                  ${tp.einvoice ? 'Enabled' : 'Not Enabled'}
                </span>
              </td>
            </tr>
            ${
              tp.adhrVFlag || tp.ekycVFlag || tp.isFieldVisitConducted
                ? `<tr>
                    <th>Verification</th>
                    <td>
                      <div style="display:flex; gap:5px; flex-wrap:wrap">
                        ${tp.adhrVFlag ? `<span class="type-badge ${String(tp.adhrVFlag).toLowerCase() === 'yes' ? 'type-einvoice' : 'type-regular'}" style="font-size:10px">Aadhaar: ${GSTUI.esc(tp.adhrVFlag)}</span>` : ''}
                        ${tp.ekycVFlag ? `<span class="type-badge ${String(tp.ekycVFlag).toLowerCase() === 'yes' ? 'type-einvoice' : 'type-regular'}" style="font-size:10px">e-KYC: ${GSTUI.esc(tp.ekycVFlag)}</span>` : ''}
                        ${tp.isFieldVisitConducted ? `<span class="type-badge type-regular" style="font-size:10px">Field Visit: ${GSTUI.esc(tp.isFieldVisitConducted)}</span>` : ''}
                      </div>
                    </td>
                  </tr>`
                : ''
            }
            ${
              Array.isArray(tp.nba) && tp.nba.length > 0
                ? `<tr>
                    <th>Nature of Business</th>
                    <td>
                      ${tp.nba
                        .map(
                          (item, i) =>
                            `<div class="reg-list-item"><span class="reg-list-num">${i + 1}.</span><span>${GSTUI.esc(item)}</span></div>`
                        )
                        .join('')}
                    </td>
                  </tr>`
                : ''
            }
            ${
              Array.isArray(tp.mbr) && tp.mbr.length > 0
                ? `<tr>
                    <th>Promoters / Partners</th>
                    <td>
                      ${tp.mbr
                        .map(
                          (person, i) =>
                            `<div class="reg-list-item"><span class="reg-list-num">${i + 1}.</span><span><strong>${GSTUI.esc(person)}</strong></span></div>`
                        )
                        .join('')}
                    </td>
                  </tr>`
                : ''
            }
            ${
              tp.stj
                ? `<tr>
                    <th>State Jurisdiction</th>
                    <td>${tp.stj
                      .split(',')
                      .map((part) => GSTUI.esc(part.trim()))
                      .filter(Boolean)
                      .join('<br/>')}</td>
                  </tr>`
                : ''
            }
            ${
              tp.ctj
                ? `<tr>
                    <th>Central Jurisdiction</th>
                    <td>${tp.ctj
                      .split(',')
                      .map((part) => GSTUI.esc(part.trim()))
                      .filter(Boolean)
                      .join('<br/>')}</td>
                  </tr>`
                : ''
            }
            <tr>
              <th>Principal Address</th>
              <td>
                <div style="color:var(--text-secondary)">${GSTUI.esc(tp.address || 'Refresh profile from GSTN to pull address.')}</div>
                ${
                  tp.address
                    ? `<button type="button" class="copy-pill" data-action="copy-text" data-value="${GSTUI.esc(tp.address)}" style="margin-top:5px; padding:2px 7px; font-size:10px">Copy Address ${GSTUI.ICONS.copy}</button>`
                    : ''
                }
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div id="cd-profile-to-wrap">${buildClientAnnualTurnoverCardHtml(authSnap, selectedFy, fyLabel)}</div>

      <div class="btn-grid" style="margin-top:12px">
        <button type="button" class="btn btn-lg" id="cd-clear-data" style="color:var(--amber); border-color:var(--amber-border)">${GSTUI.ICONS.trash} Clear Data</button>
        <button type="button" class="btn btn-lg btn-danger" id="cd-delete">${GSTUI.ICONS.trash} Remove Taxpayer</button>
      </div>
    `;

    // TAB 2: RETURNS & PDFs (April -> March sorted, fixed-height scrollable)
    const retRows = buildClientReturnsRowsHtml(returns, selectedFy, fyLabel, cachedKeysSet, isProActive);
    const returnsTabHtml = `
      <div class="section-bar client-sub-sticky">
        <button type="button" class="picker-btn compact" id="cd-fy-btn">
          <span>FY ${GSTUI.esc(fyLabel)}</span>
          ${GSTUI.ICONS.chevDown}
        </button>
        <div style="display:flex; align-items:center; gap:6px">
          <button type="button" class="btn btn-sm ${isProActive && fyEligible ? '' : 'hidden'}" id="cd-batch-pdf-btn" title="Bulk Download / Share PDFs">
            ${GSTUI.ICONS.download} Bulk ZIP
          </button>
          <button type="button" class="btn btn-primary btn-sm" id="cd-sync">
            ${GSTUI.ICONS.refresh} Sync
          </button>
        </div>
      </div>

      <div class="sticky-table-box">
        <table class="hist-table">
          <thead><tr><th>Return / ARN</th><th>Period</th><th>Date</th><th style="text-align:right">Actions</th></tr></thead>
          <tbody id="cd-returns-tbody">${retRows}</tbody>
        </table>
      </div>
    `;

    // TAB 3: CHALLAN (Dedicated PMT-06 Challan History tab with fixed-height scrollable table)
    const challanTabHtml = `
      <div class="section-bar client-sub-sticky">
        <button type="button" class="picker-btn compact" id="cd-chln-fy-btn">
          <span>FY ${GSTUI.esc(fyLabel)}</span>
          ${GSTUI.ICONS.chevDown}
        </button>
        <div style="display:flex; align-items:center; gap:6px">
          <button type="button" class="btn btn-sm" id="cd-chln-range-btn" title="Custom Date Range">Range</button>
          <button type="button" class="btn btn-sm btn-primary" id="cd-fetch-challans-btn">
            ${GSTUI.ICONS.refresh} Sync FY
          </button>
        </div>
      </div>
      <div class="sticky-table-box" id="cd-challans-body">${GSTPremiumUI.renderChallanCardsHtml(cachedChallans, fyLabel, isProActive)}</div>
    `;

    // TAB 4: LEDGER
    const ltBodyHtml = buildClientLedgerTurnoverHtml(authSnap, selectedFy, fyLabel, Boolean(cashStmt), Boolean(creditStmt), isProActive);
    const ledgerTabHtml = `
      <div class="section-bar client-sub-sticky">
        <button type="button" class="picker-btn compact" id="cd-lt-fy-btn">
          <span>FY ${GSTUI.esc(fyLabel)}</span>
          ${GSTUI.ICONS.chevDown}
        </button>
        <button type="button" class="btn btn-primary btn-sm" id="cd-lt-sync-btn">
          ${GSTUI.ICONS.refresh} Refresh Balances
        </button>
      </div>
      <div id="cd-lt-body">${ltBodyHtml}</div>
    `;

    const isTdsTaxpayer = String(tp.gstType || '').toUpperCase() === 'TDS';
    const moreTabHtml = `
      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px">
          <div class="meta-cell-label">Return Workspaces</div>
        </div>
        <div class="settings-stack" style="gap:7px">
          ${
            isTdsTaxpayer
              ? `
                <button type="button" class="stmt-link-card" id="cd-open-gstr7-ws">
                  <div>
                    <div class="stmt-link-title">GSTR-7 TDS Deductor</div>
                    <div class="stmt-link-sub">Full-screen FY × Period matrix &amp; return status sync</div>
                  </div>
                  <span style="color:var(--primary); display:inline-flex; align-items:center; flex-shrink:0">${GSTUI.ICONS.chevRight}</span>
                </button>
              `
              : `
                <div class="more-grid-2">
                  ${(() => {
                    const hasCmpHist =
                      tp.gstType === 'COMPOSITION' ||
                      (Array.isArray(allHistReturns) && allHistReturns.some((r) => {
                        const rt = String(r.returnType || '').toUpperCase();
                        return rt.includes('CMP') || rt === 'GSTR4';
                      }));
                    const cards = [];
                    if (tp.gstType !== 'COMPOSITION') {
                      cards.push(
                        `<button type="button" class="stmt-link-card card-gstr1" id="cd-open-gstr1-ws"><div class="stmt-link-title">GSTR-1</div></button>`,
                        `<button type="button" class="stmt-link-card card-gstr3b" id="cd-open-gstr3b-ws"><div class="stmt-link-title">GSTR-3B</div></button>`,
                        `<button type="button" class="stmt-link-card card-gstr2b" id="btn-open-gstr2b-tool"><div class="stmt-link-title">GSTR-2B</div></button>`
                      );
                    }
                    if (hasCmpHist) {
                      cards.push(
                        `<button type="button" class="stmt-link-card card-cmp08" id="cd-open-cmp08-ws"><div class="stmt-link-title">CMP-08</div></button>`
                      );
                    }
                    return cards.join('');
                  })()}
                </div>
              `
          }
        </div>
      </div>
    `;

    const main = document.getElementById('main-view');
    if (!main) return;
    main.innerHTML = `
      <div class="client-detail-view">
        <div class="client-tabs-5">
          <button type="button" class="client-tab-btn ${activeTab === 'profile' ? 'active' : ''}" data-cd-tab="profile">Profile</button>
          <button type="button" class="client-tab-btn ${activeTab === 'returns' ? 'active' : ''}" data-cd-tab="returns">Returns</button>
          <button type="button" class="client-tab-btn ${activeTab === 'challan' ? 'active' : ''}" data-cd-tab="challan">Challan</button>
          <button type="button" class="client-tab-btn ${activeTab === 'ledger' ? 'active' : ''}" data-cd-tab="ledger">Ledger</button>
          <button type="button" class="client-tab-btn ${activeTab === 'more' ? 'active' : ''}" data-cd-tab="more">More</button>
        </div>

        <div id="cd-pane-profile" class="${activeTab === 'profile' ? '' : 'hidden'}">${profileTabHtml}</div>
        <div id="cd-pane-returns" class="${activeTab === 'returns' ? '' : 'hidden'}">${returnsTabHtml}</div>
        <div id="cd-pane-challan" class="${activeTab === 'challan' ? '' : 'hidden'}">${challanTabHtml}</div>
        <div id="cd-pane-ledger" class="${activeTab === 'ledger' ? '' : 'hidden'}">${ledgerTabHtml}</div>
        <div id="cd-pane-more" class="${activeTab === 'more' ? '' : 'hidden'}">${moreTabHtml}</div>
      </div>
    `;

    const switchClientSubTab = (nextSub) => {
      if (AppState.clientDetail) AppState.clientDetail.activeTab = nextSub;
      document.querySelectorAll('[data-cd-tab]').forEach((b) => {
        b.classList.toggle('active', b.dataset.cdTab === nextSub);
      });
      ['profile', 'returns', 'challan', 'ledger', 'more'].forEach((paneName) => {
        const p = document.getElementById(`cd-pane-${paneName}`);
        if (p) p.classList.toggle('hidden', paneName !== nextSub);
      });
    };
    document.querySelectorAll('[data-cd-tab]').forEach((btn) => {
      btn.onclick = () => switchClientSubTab(btn.dataset.cdTab);
    });

    document.querySelectorAll('[data-cd-notify-rtype]').forEach((chip) => {
      chip.onclick = async () => {
        const code = String(chip.dataset.cdNotifyRtype || '').toUpperCase();
        const curSet = getClientEnabledNotifyReturns(tp);
        if (curSet.has(code)) curSet.delete(code);
        else curSet.add(code);
        const nextList = Array.from(curSet);
        tp.notifyReturns = nextList;
        await GSTDB.upsertTaxpayer({ gstin: tp.gstin, notifyReturns: nextList });
        chip.classList.toggle('active', curSet.has(code));
        await scheduleAllDueNotifications();
        GSTUI.toast(
          `${code} due alert ${curSet.has(code) ? 'enabled' : 'disabled'} for ${tp.alias || tp.tradeName}.`,
          'info',
          1600
        );
      };
    });

    bindClientReturnRowHandlers(tp, returns, selectedFy, prefs);
    GSTPremiumUI.bindCertificateButtons(tp, cachedCerts, ensureClientSessionInteractive);
    GSTPremiumUI.bindChallanRowHandlers(tp, selectedFy, document.getElementById('cd-challans-body'), ensureClientSessionInteractive);

    document.getElementById('cd-refresh-profile').onclick = () =>
      handleRefreshProfileFromGstin(
        tp,
        (AppState.clientDetail && AppState.clientDetail.activeTab) || 'profile',
        (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy
      );
    document.getElementById('cd-edit').onclick = () => openEditClientSheet(tp);
    const editContactsBtn = document.getElementById('cd-edit-contacts');
    if (editContactsBtn) editContactsBtn.onclick = () => openEditCommunicationSheet(tp);

    const fetchCertsBtn = document.getElementById('cd-fetch-certs-btn');
    if (fetchCertsBtn) {
      fetchCertsBtn.onclick = async () => {
        const valid = await ensureClientSessionInteractive(tp);
        if (!valid) return;
        fetchCertsBtn.disabled = true;
        try {
          GSTUI.toast('Fetching GST certificates...', 'info', 1500);
          const certs = await GSTPremiumApi.fetchCertificates(AppState.settings);
          await GSTDB.saveAuthSnapshot(tp.gstin, { certs });
          const listEl = document.getElementById('cd-certs-list');
          if (listEl) {
            const latestSnap = (await GSTDB.getAuthSnapshot(tp.gstin)) || {};
            listEl.innerHTML = GSTPremiumUI.renderCertificatesRowsHtml(certs, latestSnap.certPdfs || {});
            GSTPremiumUI.bindCertificateButtons(tp, certs, ensureClientSessionInteractive);
          }
          GSTUI.toast(`Loaded ${certs.length} certificate record(s).`, 'success');
        } catch (err) {
          GSTUI.toast(err.message || 'Failed to load certificates.', 'error');
        } finally {
          fetchCertsBtn.disabled = false;
        }
      };
    }

    document.getElementById('cd-creds').onclick = () => openCredentialSheet(tp);

    const revealBtn = document.getElementById('cd-reveal-pwd');
    if (revealBtn) {
      revealBtn.onclick = async () => {
        try {
          const ok = await GSTVault.authenticateUser(`Reveal password for ${tp.alias || tp.tradeName}`);
          if (!ok) return;
          const pwd = await GSTVault.getPassword(tp.gstin);
          if (!pwd) {
            GSTUI.toast('No password stored in Keystore.', 'warning');
            return;
          }
          await GSTHttp.copyText(pwd);
          GSTUI.toast(`Password copied to clipboard: ${pwd}`, 'success', 4500);
        } catch (err) {
          GSTUI.toast(err.message || 'Verification cancelled.', 'warning');
        }
      };
    }

    document.getElementById('cd-portal-login').onclick = () =>
      openPortalLoginSheet(tp, 'profile', (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy);

    document.getElementById('cd-open-webview').onclick = async () => {
      await GSTVault.openPortalWebView(
        GSTConfig.ENDPOINTS.PORTAL_DASHBOARD,
        `${tp.alias || tp.tradeName} · GST Portal`
      );
      const st = await GSTApi.checkUserStatus(AppState.settings);
      if (st.loggedIn && st.profile && st.profile.gstin) {
        const liveG = String(st.profile.gstin).trim().toUpperCase();
        AppState.activeSession = st.profile;
        await GSTVault.cacheSessionToken(liveG, st.profile);
        startSessionKeepAlive();
      } else {
        AppState.activeSession = null;
      }
      renderHeader();
      renderFloatingControls();
    };

    const endSessBtn = document.getElementById('cd-end-session');
    if (endSessBtn) {
      endSessBtn.onclick = async () => {
        await GSTVault.clearSessionToken(tp.gstin);
        await GSTVault.clearAuthTokenCookie();
        AppState.activeSession = null;
        AppState.sessionBubbleMinimized = false;
        const nextList = GSTVault.getCachedSessionsList ? GSTVault.getCachedSessionsList() : [];
        if (nextList.length > 0) {
          await ensureValidPortalSession(nextList[0].gstin);
        }
        render();
        GSTUI.toast('Portal session ended.', 'info');
      };
    }

    document.getElementById('cd-fy-btn').onclick = () => openModalFyPickerSheet(tp);

    document.getElementById('cd-sync').onclick = async () => {
      const syncBtn = document.getElementById('cd-sync');
      const activeClientFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
      const activeFyLbl = `${activeClientFy}-${String(Number(activeClientFy) + 1).slice(-2)}`;
      syncBtn.disabled = true;
      try {
        const sessionCheck = await ensureValidPortalSession(tp.gstin);
        if (sessionCheck.valid) {
          GSTUI.toast(`Syncing FY ${activeFyLbl} from authenticated portal...`, 'info', 1600);
          if (tp.gstType !== 'TDS') {
            try {
              const prefRes = await GSTApi.fetchFilingPreference(tp.gstin, activeClientFy, AppState.settings);
              if (prefRes.isComposition) {
                await GSTDB.saveFilingPref(tp.gstin, activeClientFy, { Q1: 'C', Q2: 'C', Q3: 'C', Q4: 'C' });
              } else if (prefRes.prefs && Object.keys(prefRes.prefs).length > 0) {
                await GSTDB.saveFilingPref(tp.gstin, activeClientFy, prefRes.prefs);
              }
            } catch {}
          }
          await GSTSync.syncAuthenticatedClientData(tp, activeClientFy, AppState.settings);
          await loadData();
          await scheduleAllDueNotifications();
          await updateClientDetailFyInPlace(tp.gstin, activeClientFy);
          renderFloatingControls();
          GSTUI.toast(`Synced FY ${activeFyLbl} via portal session.`, 'success');
          return;
        }

        GSTUI.toast(`Syncing FY ${activeFyLbl} returns (public API)...`, 'info', 1600);
        await GSTSync.syncSingleTaxpayer(tp, activeClientFy, AppState.settings);
        await loadData();
        await scheduleAllDueNotifications();
        await updateClientDetailFyInPlace(tp.gstin, activeClientFy);
        GSTUI.toast(`Synced FY ${activeFyLbl} returns.`, 'success');
      } catch (err) {
        GSTUI.toast(err.message || 'Sync failed.', 'error');
      } finally {
        syncBtn.disabled = false;
      }
    };

    const clearDataBtn = document.getElementById('cd-clear-data');
    if (clearDataBtn) {
      clearDataBtn.onclick = () => openClearClientDataSheet(tp);
    }

    document.getElementById('cd-delete').onclick = async () => {
      const ok = await GSTUI.confirmDialog({
        title: 'Remove Taxpayer?',
        message: `Delete ${tp.alias || tp.tradeName} (${tp.gstin}) and all locally cached return records?`,
        confirmText: 'Remove',
        danger: true,
      });
      if (!ok) return;
      await GSTDB.deleteTaxpayer(tp.gstin);
      await loadData();
      await scheduleAllDueNotifications();
      closeClientDetail();
      GSTUI.toast('Taxpayer removed.', 'success');
    };

    const chlnFyBtn = document.getElementById('cd-chln-fy-btn');
    if (chlnFyBtn) chlnFyBtn.onclick = () => openModalFyPickerSheet(tp);
    document.getElementById('cd-lt-fy-btn').onclick = () => openModalFyPickerSheet(tp);
    document.getElementById('cd-lt-sync-btn').onclick = () => {
      const activeClientFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
      GSTPremiumUI.syncLedgerBalancesFree(tp, activeClientFy, ensureClientSessionInteractive, () =>
        updateClientDetailFyInPlace(tp.gstin, activeClientFy)
      );
    };

    const fetchChlnBtn = document.getElementById('cd-fetch-challans-btn');
    if (fetchChlnBtn) {
      fetchChlnBtn.onclick = () => {
        const activeClientFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        const chlnContainer = document.getElementById('cd-challans-body');
        GSTPremiumUI.fetchAndRenderChallans(tp, activeClientFy, chlnContainer, ensureClientSessionInteractive);
      };
    }

    const openGstr1Btn = document.getElementById('cd-open-gstr1-ws');
    if (openGstr1Btn) {
      openGstr1Btn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openGstr1Workspace(tp, curFy);
      };
    }

    const openGstr3bBtn = document.getElementById('cd-open-gstr3b-ws');
    if (openGstr3bBtn) {
      openGstr3bBtn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openGstr3bWorkspace(tp, curFy);
      };
    }

    const openCmp08Btn = document.getElementById('cd-open-cmp08-ws');
    if (openCmp08Btn) {
      openCmp08Btn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openSimpleReturnWorkspace(tp, 'CMP08', curFy);
      };
    }

    const openGstr7Btn = document.getElementById('cd-open-gstr7-ws');
    if (openGstr7Btn) {
      openGstr7Btn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openSimpleReturnWorkspace(tp, 'GSTR7', curFy);
      };
    }

    const openGstr2bBtn = document.getElementById('btn-open-gstr2b-tool');
    if (openGstr2bBtn) {
      openGstr2bBtn.onclick = () => {
        const curFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        openGstr2bWorkspace(tp, curFy);
      };
    }

    const rangeChlnBtn = document.getElementById('cd-chln-range-btn');
    if (rangeChlnBtn) {
      rangeChlnBtn.onclick = () => {
        const activeClientFy = (AppState.clientDetail && AppState.clientDetail.fy) || selectedFy;
        const chlnContainer = document.getElementById('cd-challans-body');
        GSTPremiumUI.openCustomChallanRangeSheet(tp, activeClientFy, chlnContainer, ensureClientSessionInteractive);
      };
    }
  }

  async function handleRefreshProfileFromGstin(tp, returnTab = 'overview', returnFy = AppState.fy) {
    // 1. If logged in (or cached AuthToken validates via /ustatus), fetch /services/auth/profile/detail directly
    const sessionCheck = await ensureValidPortalSession(tp.gstin);
    if (sessionCheck.valid) {
      try {
        GSTUI.toast('Updating profile from GST portal...', 'info', 1800);
        const wasCancelled = /cancel/i.test(String(tp.status || ''));
        const prof = await GSTApi.fetchAuthProfileDetail(AppState.settings);
        const isNowCancelled = /cancel/i.test(String(prof.status || ''));
        if (wasCancelled && !isNowCancelled) GSTUI.toast('Status updated: Cancelled → Active (revocation detected).', 'success', 3800);
        await GSTDB.upsertTaxpayer({
          gstin: tp.gstin,
          tradeName: prof.tradeName,
          legalName: prof.legalName,
          gstType: prof.gstType,
          status: prof.status,
          activeFrom: prof.activeFrom || tp.activeFrom,
          cancelledOn: isNowCancelled ? (prof.cancelledOn || '') : '',
          einvoice: prof.einvoice,
          constitution: prof.constitution || tp.constitution,
          address: prof.address || tp.address,
          contacted: prof.contacted || tp.contacted,
          stj: prof.stj || tp.stj,
          ctj: prof.ctj || tp.ctj,
          nba: Array.isArray(prof.nba) ? prof.nba : tp.nba,
          ntcrbs: prof.ntcrbs || tp.ntcrbs,
          mbr: Array.isArray(prof.mbr) ? prof.mbr : tp.mbr,
          adhrVFlag: prof.adhrVFlag || tp.adhrVFlag,
          ekycVFlag: prof.ekycVFlag || tp.ekycVFlag,
          isFieldVisitConducted: prof.isFieldVisitConducted || tp.isFieldVisitConducted,
          lastSynced: new Date().toISOString(),
        });
        await loadData();
        render();
        GSTUI.toast('Profile updated from GST portal.', 'success');
        openClientDetailSheet(tp.gstin, returnTab, returnFy);
        return;
      } catch (err) {
        GSTUI.toast(err.message || 'Authenticated profile refresh failed.', 'error');
        return;
      }
    }

    // 2. Otherwise use public taxpayerDetails lookup with captcha for this GSTIN
    GSTUI.openSheet(
      `Refresh Profile · ${tp.gstin}`,
      `
        <p style="margin:0 0 12px; font-size:12.5px; color:var(--text-secondary)">
          Re-fetch amended trade name, registration status, cancellation date, and e-Invoice flag from GSTN.
        </p>
        <div class="field">
          <label>Enter GST Portal Captcha</label>
          <div class="captcha-row">
            <div class="captcha-img-wrap" id="rp-captcha-box"><span style="font-size:11.5px; color:var(--text-muted)">Loading...</span></div>
            <button type="button" class="btn btn-sm" id="btn-rp-reload-cap">${GSTUI.ICONS.refresh} Refresh</button>
          </div>
          <div class="input-row">
            <input type="text" class="input mono" id="rp-captcha-in" maxlength="8" inputmode="numeric" placeholder="Enter 6-digit captcha" />
            <button type="button" class="btn btn-primary" id="btn-rp-submit">Update</button>
          </div>
        </div>
      `
    );

    const loadRpCaptcha = async () => {
      const box = document.getElementById('rp-captcha-box');
      if (!box) return;
      box.innerHTML = '<span style="font-size:11.5px; color:var(--text-muted)">Loading...</span>';
      try {
        const res = await GSTApi.fetchCaptcha(AppState.settings);
        box.innerHTML = `<img src="${res.dataUrl}" alt="GST Captcha" />`;
      } catch (err) {
        box.innerHTML = '<span style="font-size:11px; color:var(--rose)">Failed</span>';
        GSTUI.toast(err.message, 'error');
      }
    };

    document.getElementById('btn-rp-reload-cap').onclick = loadRpCaptcha;

    document.getElementById('btn-rp-submit').onclick = async () => {
      const cap = document.getElementById('rp-captcha-in').value.trim();
      if (!cap) {
        GSTUI.toast('Enter the captcha text.', 'warning');
        return;
      }
      const btn = document.getElementById('btn-rp-submit');
      btn.disabled = true;
      btn.textContent = '...';
      try {
        const wasCancelledPub = /cancel/i.test(String(tp.status || ''));
        const fresh = await GSTApi.fetchTaxpayerDetails(tp.gstin, cap, AppState.settings);
        const isNowCancelledPub = /cancel/i.test(String(fresh.status || ''));
        if (wasCancelledPub && !isNowCancelledPub) GSTUI.toast('Status updated: Cancelled → Active (revocation detected).', 'success', 3800);
        await GSTDB.upsertTaxpayer({
          gstin: tp.gstin,
          tradeName: fresh.tradeName,
          legalName: fresh.legalName,
          gstType: fresh.gstType,
          status: fresh.status,
          activeFrom: fresh.activeFrom || tp.activeFrom,
          cancelledOn: isNowCancelledPub ? (fresh.cancelledOn || '') : '',
          einvoice: fresh.einvoice,
          constitution: fresh.constitution || tp.constitution,
          address: fresh.address || tp.address,
          stj: fresh.stj || tp.stj,
          ctj: fresh.ctj || tp.ctj,
          nba: Array.isArray(fresh.nba) && fresh.nba.length > 0 ? fresh.nba : tp.nba,
          ntcrbs: fresh.ntcrbs || tp.ntcrbs,
          mbr: Array.isArray(tp.mbr) && tp.mbr.length > 0 ? tp.mbr : fresh.mbr,
          adhrVFlag: fresh.adhrVFlag || tp.adhrVFlag,
          ekycVFlag: fresh.ekycVFlag || tp.ekycVFlag,
          isFieldVisitConducted: fresh.isFieldVisitConducted || tp.isFieldVisitConducted,
          lastSynced: new Date().toISOString(),
        });
        await loadData();
        render();
        GSTUI.closeSheet();
        GSTUI.toast('Profile details updated.', 'success');
        openClientDetailSheet(tp.gstin, returnTab, returnFy);
      } catch (err) {
        GSTUI.toast(err.message || 'Profile update failed.', 'error');
        loadRpCaptcha();
      } finally {
        btn.disabled = false;
        btn.textContent = 'Update';
      }
    };

    loadRpCaptcha();
  }

  function openClearClientDataSheet(tp) {
    const items = [
      { key: 'returns', label: 'Return Filing Statuses & ARNs', sub: 'All Financial Years return tracking rows' },
      { key: 'returnPayloads', label: 'Cached Return PDFs / Summaries', sub: 'Offline GSTR-1, GSTR-3B, CMP-08 & GSTR-7 payloads' },
      { key: 'returnData', label: 'Pulled Return Data & GSTR-1 JSON States', sub: 'Pulled GSTR-3B datasets, dropdown metadata & GSTR-1 JSON jobs' },
      { key: 'authSnapshots', label: 'Ledger Balances, Turnover & Certificates', sub: 'Cash/ITC/RCM balances, annual turnover & RC certificates' },
      { key: 'ledgerStatements', label: 'Cached Ledger Statements', sub: 'Cash, Credit (ITC) & RCM statement tables' },
      { key: 'challans', label: 'PMT-06 Challan History & Receipts', sub: 'Synced challan records and offline PDF receipts' },
      { key: 'filingPrefs', label: 'Quarter Filing Preferences', sub: 'Saved QRMP / Monthly filing preferences' },
      { key: 'credentials', label: 'Saved Portal Password & Session', sub: 'Encrypted Keystore password & cached login token' },
    ];

    GSTUI.openSheet(
      `Clear Client Data · ${tp.alias || tp.tradeName || tp.gstin}`,
      `
        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 10px">
          Select which cached data to delete for <strong class="mono">${GSTUI.esc(tp.gstin)}</strong>. Main client master details (GSTIN, names, type, reg date, contacts &amp; alerts) are preserved.
        </p>

        <label class="option-row" style="cursor:pointer; margin-bottom:8px; background:var(--primary-soft); border-color:var(--primary-border)">
          <span style="font-weight:700; color:var(--primary)">Select All (Except Main Master)</span>
          <input type="checkbox" id="ccd-select-all" checked style="width:17px; height:17px; accent-color:var(--primary)" />
        </label>

        <div class="settings-stack" style="gap:6px; margin-bottom:12px">
          ${items
            .map(
              (it) => `
                <label class="option-row" style="cursor:pointer">
                  <span style="min-width:0; padding-right:8px">
                    <strong style="display:block; font-size:12px">${GSTUI.esc(it.label)}</strong>
                    <span style="display:block; font-size:10.5px; color:var(--text-muted); font-weight:500">${GSTUI.esc(it.sub)}</span>
                  </span>
                  <input type="checkbox" class="ccd-item-check" data-ccd-key="${GSTUI.esc(it.key)}" checked style="width:16px; height:16px; flex-shrink:0; accent-color:var(--primary)" />
                </label>
              `
            )
            .join('')}
        </div>

        <button type="button" class="btn btn-danger btn-full" id="btn-run-clear-client-data">
          ${GSTUI.ICONS.trash} Delete Selected Data
        </button>
      `
    );

    const selAllEl = document.getElementById('ccd-select-all');
    const itemChecks = Array.from(document.querySelectorAll('.ccd-item-check'));
    selAllEl.onchange = () => {
      const checked = Boolean(selAllEl.checked);
      itemChecks.forEach((cb) => {
        cb.checked = checked;
      });
    };
    itemChecks.forEach((cb) => {
      cb.onchange = () => {
        selAllEl.checked = itemChecks.every((x) => x.checked);
      };
    });

    document.getElementById('btn-run-clear-client-data').onclick = async () => {
      const selectedOpts = {};
      let anyChecked = false;
      itemChecks.forEach((cb) => {
        selectedOpts[cb.dataset.ccdKey] = Boolean(cb.checked);
        if (cb.checked) anyChecked = true;
      });
      if (!anyChecked) {
        GSTUI.toast('Select at least one data item to clear.', 'warning');
        return;
      }

      await GSTDB.clearClientSpecificData(tp.gstin, selectedOpts);
      if (
        selectedOpts.credentials &&
        AppState.activeSession &&
        String(AppState.activeSession.gstin || '').toUpperCase() === tp.gstin
      ) {
        AppState.activeSession = null;
      }
      GSTUI.closeSheet();
      await loadData();
      await scheduleAllDueNotifications();
      render();
      GSTUI.toast('Selected client data cleared (main master kept).', 'success');
    };
  }

  function openEditCommunicationSheet(tp) {
    GSTUI.openSheet(
      `Client Communication · ${tp.alias || tp.tradeName || tp.gstin}`,
      `
        <div class="field">
          <label for="comm-whatsapp">WhatsApp Number</label>
          <input type="tel" class="input tabular" id="comm-whatsapp" value="${GSTUI.esc(tp.whatsapp || '')}" placeholder="e.g. 9876543210" />
        </div>
        <div class="field">
          <label for="comm-email">Email Master</label>
          <input type="email" class="input" id="comm-email" value="${GSTUI.esc(tp.emailMaster || '')}" placeholder="client@example.com" />
        </div>
        <button type="button" class="btn btn-primary btn-full" id="btn-save-comm" style="margin-top:8px">Save Communication</button>
      `
    );

    document.getElementById('btn-save-comm').onclick = async () => {
      const whatsapp = document.getElementById('comm-whatsapp').value.trim();
      const emailMaster = document.getElementById('comm-email').value.trim();
      await GSTDB.upsertTaxpayer({
        gstin: tp.gstin,
        whatsapp,
        emailMaster,
      });
      GSTUI.closeSheet();
      await loadData();
      render();
      GSTUI.toast('Communication details updated.', 'success');
    };
  }

  async function openEditClientSheet(tp) {
    let editGstType = tp.gstType || 'REGULAR';
    const editFy = (AppState.clientDetail && AppState.clientDetail.fy) || AppState.fy;
    const fyPrefsMap = await GSTDB.getFilingPrefsForFY(editFy);
    const curQPrefs = Object.assign({}, fyPrefsMap[tp.gstin] || {});

    GSTUI.openSheet(
      `Edit ${tp.gstin}`,
      `
        <div class="field">
          <label for="ed-trade">Trade Name</label>
          <input type="text" class="input" id="ed-trade" value="${GSTUI.esc(tp.tradeName === tp.gstin ? '' : tp.tradeName)}" placeholder="Registered trade name" />
        </div>
        <div class="field">
          <label for="ed-legal">Legal Name</label>
          <input type="text" class="input" id="ed-legal" value="${GSTUI.esc(tp.legalName || '')}" placeholder="Legal name of business" />
        </div>
        <div class="field">
          <label for="ed-alias">Display Nickname / Alias (Optional)</label>
          <input type="text" class="input" id="ed-alias" value="${GSTUI.esc(tp.alias || '')}" placeholder="Short internal label" />
        </div>
        <div class="field">
          <label>GST Type</label>
          <div class="type-cards-3" id="ed-type-cards">
            <button type="button" class="type-choice ${editGstType === 'REGULAR' ? 'active' : ''}" data-edtype="REGULAR">
              <span class="type-choice-title">Regular</span>
              <span class="type-choice-sub">GSTR-1 &amp; 3B</span>
            </button>
            <button type="button" class="type-choice ${editGstType === 'COMPOSITION' ? 'active' : ''}" data-edtype="COMPOSITION">
              <span class="type-choice-title">Composition</span>
              <span class="type-choice-sub">CMP-08 (Q)</span>
            </button>
            <button type="button" class="type-choice ${editGstType === 'TDS' ? 'active' : ''}" data-edtype="TDS">
              <span class="type-choice-title">TDS</span>
              <span class="type-choice-sub">GSTR-7 (M)</span>
            </button>
          </div>
        </div>
        <div class="btn-grid">
          <div class="field">
            <label for="ed-whatsapp">WhatsApp Number</label>
            <input type="tel" class="input tabular" id="ed-whatsapp" value="${GSTUI.esc(tp.whatsapp || '')}" placeholder="e.g. 9876543210" />
          </div>
          <div class="field">
            <label for="ed-email-master">Email Master</label>
            <input type="email" class="input" id="ed-email-master" value="${GSTUI.esc(tp.emailMaster || '')}" placeholder="client@example.com" />
          </div>
        </div>
        <div class="btn-grid">
          <div class="field">
            <label for="ed-active">Active From</label>
            <input type="date" class="input" id="ed-active" value="${GSTUI.esc(tp.activeFrom || '')}" />
          </div>
          <div class="field">
            <label for="ed-cancel">Cancelled On</label>
            <input type="date" class="input" id="ed-cancel" value="${GSTUI.esc(tp.cancelledOn || '')}" />
          </div>
        </div>
        ${
          editGstType !== 'TDS'
            ? `<div class="field" id="ed-qpref-wrap">
                <label>Quarter Scheme Override (FY ${GSTUI.esc(editFy)}-${String(Number(editFy) + 1).slice(-2)})</label>
                <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px">
                  ${['Q1', 'Q2', 'Q3', 'Q4']
                    .map((q) => {
                      const val = curQPrefs[q] || '';
                      return `
                        <div>
                          <div style="font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">${q}</div>
                          <select class="input" data-ed-qpref="${q}" style="height:34px; font-size:11px; padding:0 6px">
                            <option value="" ${val === '' ? 'selected' : ''}>Auto</option>
                            <option value="M" ${val === 'M' ? 'selected' : ''}>Reg (M)</option>
                            <option value="Q" ${val === 'Q' ? 'selected' : ''}>QRMP (Q)</option>
                            <option value="C" ${val === 'C' ? 'selected' : ''}>Comp (C)</option>
                          </select>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
              </div>`
            : ''
        }
        <button type="button" class="btn btn-primary btn-full" id="btn-save-edit" style="margin-top:8px">Save Changes</button>
      `
    );

    document.querySelectorAll('[data-edtype]').forEach((btn) => {
      btn.onclick = () => {
        editGstType = btn.dataset.edtype;
        document.querySelectorAll('[data-edtype]').forEach((b) => b.classList.toggle('active', b === btn));
      };
    });

    document.getElementById('btn-save-edit').onclick = async () => {
      const tradeName = document.getElementById('ed-trade').value.trim();
      const legalName = document.getElementById('ed-legal').value.trim();
      const alias = document.getElementById('ed-alias').value.trim();
      const whatsapp = document.getElementById('ed-whatsapp').value.trim();
      const emailMaster = document.getElementById('ed-email-master').value.trim();
      const activeFrom = document.getElementById('ed-active').value;
      const cancelledOn = document.getElementById('ed-cancel').value;

      const nextQPrefs = {};
      document.querySelectorAll('[data-ed-qpref]').forEach((sel) => {
        const q = sel.dataset.edQpref;
        const v = String(sel.value || '').trim();
        if (q && v) nextQPrefs[q] = v;
      });
      if (editGstType !== 'TDS') {
        await GSTDB.saveFilingPref(tp.gstin, editFy, nextQPrefs);
      }

      await GSTDB.upsertTaxpayer({
        gstin: tp.gstin,
        tradeName: tradeName || legalName || tp.gstin,
        legalName: legalName || tradeName || '',
        alias,
        whatsapp,
        emailMaster,
        gstType: editGstType,
        activeFrom,
        cancelledOn,
        status: cancelledOn ? 'Cancelled' : 'Active',
      });
      GSTUI.closeSheet();
      await loadData();
      render();
      GSTUI.toast('Client updated.', 'success');
    };
  }

  // ------------------ ADD ARN & ARN DETAIL SHEETS ------------------
  function openAddArnSheet() {
    GSTUI.openSheet(
      'Track GST Application (ARN)',
      `
        <div class="field">
          <label for="in-arn">15-Character ARN *</label>
          <input type="text" class="input mono" id="in-arn" maxlength="15" placeholder="e.g. AA290000000000Z" style="text-transform:uppercase" />
        </div>
        <div class="field">
          <label for="in-arn-label">Client / Reference Name (Optional)</label>
          <input type="text" class="input" id="in-arn-label" placeholder="e.g. Demo Traders New Registration" />
        </div>
        <div id="add-arn-msg" style="font-size:12px; margin-bottom:8px"></div>
        <button type="button" class="btn btn-primary btn-full" id="btn-save-arn">Verify &amp; Track ARN</button>
      `
    );

    document.getElementById('btn-save-arn').onclick = async () => {
      const btn = document.getElementById('btn-save-arn');
      const msgEl = document.getElementById('add-arn-msg');
      try {
        const arn = document.getElementById('in-arn').value.trim().toUpperCase();
        const label = document.getElementById('in-arn-label').value.trim();
        if (!GSTConfig.ARN_REGEX.test(arn)) {
          GSTUI.toast('Enter a valid 15-character ARN (e.g. AA290000000000Z).', 'warning');
          return;
        }

        btn.disabled = true;
        btn.textContent = 'Verifying ARN...';
        if (msgEl) msgEl.innerHTML = '<span style="color:var(--text-muted)">Checking ARN status on GST Portal...</span>';

        const fresh = await GSTApi.fetchArnStatus(arn, AppState.settings);
        await GSTDB.upsertArn(Object.assign({}, fresh, { label, invalidArn: false }));
        GSTUI.closeSheet();
        await loadData();
        render();
        GSTUI.toast(`Added ${arn} (${fresh.status}).`, 'success');
      } catch (err) {
        const isInvalid = err.code === 'SWEB_10001' || String(err.message || '').includes('SWEB_10001');
        const errText = isInvalid
          ? 'Invalid ARN or no record found on GST Portal (SWEB_10001).'
          : (err.message || 'Could not verify ARN.');
        if (msgEl) {
          msgEl.innerHTML = `<span style="color:var(--rose); font-weight:700">${GSTUI.esc(errText)}</span>`;
        }
        GSTUI.toast(errText, 'error', 3500);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Verify & Track ARN';
        }
      }
    };
  }

  async function openArnDetailSheet(arn) {
    const rec = await GSTDB.db.arns.get(arn);
    if (!rec) return;
    const existingTrackedTp = rec.gstin ? await GSTDB.db.taxpayers.get(rec.gstin) : null;

    const doneStages = (rec.completedStages || []).map((s) => ({
      stageNo: s.stageNo,
      stageCd: s.stageCd,
      stageValue: s.stageValue,
      done: true,
    }));
    const pendStages = (rec.pendingStages || []).map((s) => ({
      stageNo: s.stageNo,
      stageCd: s.stageCd,
      stageValue: s.stageValue,
      done: false,
    }));
    const allStages = [...doneStages, ...pendStages].sort((a, b) => a.stageNo - b.stageNo);

    const tlHtml =
      allStages.length === 0
        ? '<p style="font-size:12.5px; color:var(--text-muted)">No stage timeline synced yet. Tap Sync ARN.</p>'
        : `<div class="timeline">
            ${allStages
              .map((st) => {
                const lbl = GSTConfig.ARN_STAGE_MAP[st.stageCd] || st.stageCd;
                let dotCls = st.done ? 'done' : 'pending';
                if (st.done && st.stageCd.endsWith('_RJT')) dotCls = 'rej';
                else if (st.done && st.stageCd.endsWith('_CLR')) dotCls = 'clar';
                return `
                  <div class="tl-item">
                    <span class="tl-dot ${dotCls}"></span>
                    <div class="tl-title">Stage ${st.stageNo}: ${GSTUI.esc(lbl)}</div>
                    <div class="tl-meta">${st.done ? `Date: ${GSTUI.esc(st.stageValue)}` : 'Pending'} · Code: ${GSTUI.esc(st.stageCd)}</div>
                  </div>
                `;
              })
              .join('')}
          </div>`;

    GSTUI.openSheet(
      rec.label || rec.arn,
      `
        <div class="detail-kv">
          <div class="kv-card">
            <div class="kv-label">ARN</div>
            <div class="kv-value mono" style="font-size:12px">${GSTUI.esc(rec.arn)}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">Status</div>
            <div class="kv-value">${GSTUI.esc(rec.status)}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">Filed Date</div>
            <div class="kv-value tabular">${GSTUI.esc(rec.arnDate || '—')}</div>
          </div>
          <div class="kv-card">
            <div class="kv-label">Authority</div>
            <div class="kv-value">${GSTUI.esc(rec.authority || '—')}</div>
          </div>
        </div>

        <div class="kv-card" style="margin-bottom:12px">
          <div class="kv-label">Jurisdiction</div>
          <div class="kv-value" style="font-size:12.5px">${GSTUI.esc(rec.jurisdiction || 'Pending')}</div>
        </div>

        ${rec.gstin ? (
          existingTrackedTp
            ? `<button type="button" class="btn btn-full" id="arn-view-tp-btn" style="margin-bottom:10px">
                ✓ View ${GSTUI.esc(existingTrackedTp.alias || existingTrackedTp.tradeName)} in Tracker
              </button>`
            : `<button type="button" class="btn btn-success btn-full" id="arn-promote-btn" style="margin-bottom:10px">
                + Add ${GSTUI.esc(rec.gstin)} to Returns Tracker
              </button>`
        ) : ''}

        <div style="font-weight:700; font-size:12.5px; margin-bottom:4px">Application Stage Timeline</div>
        ${tlHtml}

        ${
          GSTEngine.isArnTerminal(rec)
            ? `<div style="margin-top:14px">
                <button type="button" class="btn btn-danger btn-sm btn-full" id="arn-del-btn">${GSTUI.ICONS.trash} Delete</button>
              </div>`
            : `<div class="btn-grid" style="margin-top:14px">
                <button type="button" class="btn btn-primary btn-sm" id="arn-sync-btn">${GSTUI.ICONS.refresh} Sync ARN</button>
                <button type="button" class="btn btn-danger btn-sm" id="arn-del-btn">${GSTUI.ICONS.trash} Delete</button>
              </div>`
        }
      `
    );

    if (rec.gstin) {
      if (existingTrackedTp) {
        document.getElementById('arn-view-tp-btn').onclick = () => {
          GSTUI.closeSheet();
          AppState.tab = 'tracker';
          render();
          openClientDetailSheet(existingTrackedTp.gstin);
        };
      } else {
        document.getElementById('arn-promote-btn').onclick = () => {
          GSTUI.closeSheet();
          AppState.tab = 'tracker';
          render();
          openAddGstinSheet(rec.gstin, '');
        };
      }
    }
    const arnSyncBtn = document.getElementById('arn-sync-btn');
    if (arnSyncBtn) {
      arnSyncBtn.onclick = () => {
        GSTUI.closeSheet();
        runArnBatchSync([rec], { ignoreTerminal: false });
      };
    }
    document.getElementById('arn-del-btn').onclick = async () => {
      const ok = await GSTUI.confirmDialog({
        title: 'Delete ARN?',
        message: `Remove ${rec.arn} from ARN dashboard?`,
        confirmText: 'Delete',
        danger: true,
      });
      if (!ok) return;
      await GSTDB.deleteArn(rec.arn);
      GSTUI.closeSheet();
      await loadData();
      render();
      GSTUI.toast('ARN deleted.', 'success');
    };
  }

  // ------------------ MATRIX EXCEL EXPORT (ALL RETURN TYPES) & BACKUP / RESTORE ------------------
  function xmlEsc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function exportMatrixExcel() {
    const fyLabel = `${AppState.fy}-${String(Number(AppState.fy) + 1).slice(-2)}`;
    const sheetsSpec = [
      { rType: 'GSTR1', sheetName: 'GSTR-1', filterFn: (tp) => tp.gstType === 'REGULAR', isComp: false },
      { rType: 'GSTR3B', sheetName: 'GSTR-3B', filterFn: (tp) => tp.gstType === 'REGULAR', isComp: false },
      { rType: 'CMP08', sheetName: 'CMP-08', filterFn: (tp) => tp.gstType === 'COMPOSITION', isComp: true },
      { rType: 'GSTR7', sheetName: 'GSTR-7', filterFn: (tp) => tp.gstType === 'TDS', isComp: false },
    ];

    const worksheetsXml = sheetsSpec
      .map(({ rType, sheetName, filterFn, isComp }) => {
        const cols = isComp
          ? GSTConfig.QUARTERS.map((q) => ({ key: q.key, label: q.key }))
          : GSTConfig.MONTHS_FY.map((m) => ({ key: m.key, label: m.short }));
        const clients = AppState.taxpayers.filter(filterFn);
        const headers = ['GSTIN', 'Trade Name', 'Legal Name', 'Reg Type', ...cols.map((c) => c.label)];

        const headerRowXml =
          '<Row ss:Height="24">' +
          headers
            .map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`)
            .join('') +
          '</Row>';

        const dataRowsXml =
          clients.length === 0
            ? `<Row><Cell ss:StyleID="muted"><Data ss:Type="String">No ${xmlEsc(sheetName)} clients</Data></Cell></Row>`
            : clients
                .map((tp) => {
                  const prefs = AppState.prefsMap[tp.gstin] || {};
                  const statusCells = cols
                    .map((col) => {
                      const ev = isComp
                        ? GSTEngine.evaluateTaxpayerPeriod(
                            tp,
                            AppState.fy,
                            GSTEngine.getQuarterMeta(col.key).endMonthKey,
                            prefs,
                            AppState.retIndex
                          )
                        : GSTEngine.evaluateTaxpayerPeriod(tp, AppState.fy, col.key, prefs, AppState.retIndex);
                      const it = ev.items.find((i) => i.returnType === rType) || ev.items[0];
                      let style = 'cell';
                      let val = 'N/A';
                      if (it) {
                        if (it.state === 'FILED') {
                          style = 'filed';
                          val = it.dof ? `Filed (${it.dof})` : 'Filed';
                        } else if (it.state === 'OVERDUE') {
                          style = 'overdue';
                          val = it.dueDate ? `Overdue (${GSTEngine.formatShortDate(it.dueDate)})` : 'Overdue';
                        } else if (it.state === 'PENDING') {
                          style = 'pending';
                          val = it.dueDate ? `Pending (${GSTEngine.formatShortDate(it.dueDate)})` : 'Pending';
                        } else if (it.state === 'NOT_DUE') {
                          style = 'muted';
                          val = it.dueDate ? `Not Due (${GSTEngine.formatShortDate(it.dueDate)})` : 'Not Due';
                        } else {
                          style = 'muted';
                          val = it.label || 'N/A';
                        }
                      }
                      return `<Cell ss:StyleID="${style}"><Data ss:Type="String">${xmlEsc(val)}</Data></Cell>`;
                    })
                    .join('');

                  return (
                    '<Row ss:Height="20">' +
                    `<Cell ss:StyleID="cell"><Data ss:Type="String">${xmlEsc(tp.gstin)}</Data></Cell>` +
                    `<Cell ss:StyleID="cell"><Data ss:Type="String">${xmlEsc(tp.alias || tp.tradeName)}</Data></Cell>` +
                    `<Cell ss:StyleID="cell"><Data ss:Type="String">${xmlEsc(tp.legalName || '')}</Data></Cell>` +
                    `<Cell ss:StyleID="cell"><Data ss:Type="String">${xmlEsc(formatRegType(tp.gstType))}</Data></Cell>` +
                    statusCells +
                    '</Row>'
                  );
                })
                .join('');

        return `
          <Worksheet ss:Name="${xmlEsc(sheetName)}">
            <Table>
              <Column ss:Width="130"/>
              <Column ss:Width="175"/>
              <Column ss:Width="175"/>
              <Column ss:Width="85"/>
              ${cols.map(() => '<Column ss:Width="95"/>').join('')}
              ${headerRowXml}
              ${dataRowsXml}
            </Table>
          </Worksheet>
        `;
      })
      .join('');

    const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="hdr">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="cell">
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
      </Borders>
    </Style>
    <Style ss:ID="filed">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#065F46"/>
      <Interior ss:Color="#ECFDF5" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="pending">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#92400E"/>
      <Interior ss:Color="#FFFBEB" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="overdue">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#9F1239"/>
      <Interior ss:Color="#FFF1F2" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="muted">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#64748B"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;

    await GSTHttp.exportFile(`GSTPulse_Returns_FY${fyLabel}.xls`, '\uFEFF' + workbookXml, 'application/vnd.ms-excel');
    GSTUI.toast('Excel workbook exported (all return types).', 'success');
  }

  // ------------------ SMART AUTO-BACKUP & PHONE RESTORE ------------------
  let autoBackupDebounceTimer = null;
  let autoBackupInFlight = false;

  function formatBackupDateTime(isoOrMs) {
    if (!isoOrMs) return 'Unknown date';
    const dt = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(String(isoOrMs));
    if (Number.isNaN(dt.getTime())) return String(isoOrMs);
    return dt.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  }

  async function pruneStaleKeystoreCredentials() {
    let activeCount = 0;
    let cleaned = 0;
    for (const tp of AppState.taxpayers) {
      if (!tp.portalUsername) continue;
      const pwd = await GSTVault.getPassword(tp.gstin);
      if (pwd) {
        activeCount++;
      } else {
        await GSTDB.upsertTaxpayer({
          gstin: tp.gstin,
          portalUsername: '',
          credStatus: 'NONE',
        });
        cleaned++;
      }
    }
    if (cleaned > 0) {
      await loadData();
    }
    return { activeCount, cleaned };
  }

  async function performPhoneBackup(options = {}) {
    const silent = Boolean(options.silent);
    const promptFolderIfMissing = Boolean(options.promptFolderIfMissing);
    if (autoBackupInFlight) return false;
    autoBackupInFlight = true;

    try {
      let status = await GSTVault.getPhoneBackupStatus();
      if (!status || !status.hasFolder) {
        if (!promptFolderIfMissing) return false;
        const picked = await GSTVault.pickBackupFolder();
        if (!picked || picked.cancelled || !picked.selected) return false;
        await GSTDB.saveSetting('phoneBackupFolderName', picked.folderName || 'Selected Folder');
        AppState.settings.phoneBackupFolderName = picked.folderName || 'Selected Folder';
      }

      await pruneStaleKeystoreCredentials();
      const dump = await GSTDB.exportAllData();
      const compressedPayload = await GSTDB.encodeCompressedBackup(dump);
      const res = await GSTVault.writePhoneBackup(compressedPayload, 'gstpulse-auto-backup.GSTPulse');
      const now = Number((res && res.savedAt) || Date.now());
      const folderName = (res && res.folderName) || 'Download/GSTPulse';

      await GSTDB.saveSettings({
        lastAutoBackupAt: now,
        phoneBackupFolderName: folderName,
      });
      AppState.settings.lastAutoBackupAt = now;
      AppState.settings.phoneBackupFolderName = folderName;

      if (AppState.tab === 'settings') render();
      if (!silent) {
        const hasUsers = Array.isArray(dump.data && dump.data.taxpayers) && dump.data.taxpayers.some((t) => Boolean(t.portalUsername));
        const pwdCount = Number(dump.vaultEncryptedCount || 0);
        if (hasUsers && pwdCount === 0) {
          GSTUI.toast(`Backup saved to ${folderName} (0 passwords — set Vault Passphrase to encrypt logins).`, 'warning', 4200);
        } else {
          const pwdNote = pwdCount ? ` (${pwdCount} encrypted passwords included)` : '';
          GSTUI.toast(`Backup saved to ${folderName}${pwdNote}.`, 'success');
        }
      }
      return true;
    } catch (err) {
      if (!silent) {
        GSTUI.toast(err.message || 'Phone backup failed.', 'error', 3500);
      }
      return false;
    } finally {
      autoBackupInFlight = false;
    }
  }

  function scheduleOnChangeAutoBackup() {
    if (!AppState.settings || AppState.settings.autoBackupMode !== 'change') return;
    if (!AppState.settings.phoneBackupFolderName) return;
    if (autoBackupDebounceTimer) clearTimeout(autoBackupDebounceTimer);
    autoBackupDebounceTimer = setTimeout(() => {
      if (AppState.taxpayers.length > 0 || AppState.arns.length > 0) {
        performPhoneBackup({ silent: true, promptFolderIfMissing: false });
      }
    }, 3500);
  }

  async function runScheduledAutoBackup() {
    const mode = (AppState.settings && AppState.settings.autoBackupMode) || 'off';
    if (mode !== 'daily' && mode !== 'weekly') return;
    if (!AppState.settings.phoneBackupFolderName) return;
    if (AppState.taxpayers.length === 0 && AppState.arns.length === 0) return;

    const lastAt = Number(AppState.settings.lastAutoBackupAt || 0);
    const intervalMs = mode === 'daily' ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
    if (Date.now() - lastAt >= intervalMs) {
      await performPhoneBackup({ silent: true, promptFolderIfMissing: false });
    }
  }

  function openRestorePreviewSheet(parsedPayload, sourceLabel, fallbackModifiedMs = 0) {
    const summary = GSTDB.getBackupSummary(parsedPayload);
    const dateText = formatBackupDateTime(summary.exportedAt || fallbackModifiedMs);

    GSTUI.openSheet(
      'Restore Backup',
      `
        <div class="preview-box" style="margin-top:0">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
            <strong style="font-size:14px; color:var(--primary)">${GSTUI.esc(sourceLabel)}</strong>
            ${summary.version ? `<span class="type-badge type-regular tabular">v${GSTUI.esc(summary.version)}</span>` : ''}
          </div>
          <div style="font-size:12px; font-weight:700; color:var(--text)">
            Backup Date: ${GSTUI.esc(dateText)}
          </div>
          <div style="font-size:11.5px; color:var(--text-secondary); margin-top:4px" class="tabular">
            ${summary.clientsCount} Clients · ${summary.arnsCount} ARNs · ${summary.returnsCount} Filings
          </div>
        </div>

        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 12px; line-height:1.45">
          Choose whether to replace all current records on this device or merge this backup with existing data.
        </p>

        <div class="settings-stack">
          <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-restore-replace">
            ${GSTUI.ICONS.upload} Replace All &amp; Restore
          </button>
          <button type="button" class="btn btn-lg btn-full" id="btn-restore-merge">
            Merge with Current Data
          </button>
          <button type="button" class="btn btn-sm btn-full" id="btn-restore-cancel">Cancel</button>
        </div>
      `
    );

    const execRestore = async (replaceExisting) => {
      try {
        await GSTDB.importAllData(parsedPayload, replaceExisting);

        // Recover Pro License automatically if embedded in backup or phone folder
        if (global.GSTPremiumLicense) {
          if (parsedPayload.premiumLicenseToken) {
            await GSTPremiumLicense.tryRecoverLicenseFromToken(parsedPayload.premiumLicenseToken);
          }
          if (!GSTPremiumLicense.getStatus().active) {
            await GSTPremiumLicense.tryRecoverLicenseFromPhoneFolder();
          }
        }

        // If backup contains encrypted portal passwords (vaultBlob), prompt once for Vault Passphrase
        if (parsedPayload.vaultBlob && global.GSTVault) {
          GSTUI.openSheet(
            'Unlock Encrypted Portal Passwords',
            `
              <p style="font-size:12.5px; color:var(--text-secondary); margin:0 0 10px">
                This backup contains encrypted GST portal passwords. Enter your Backup Vault Passphrase to restore them into this device's Keystore.
              </p>
              <div class="field">
                <label for="unlock-vault-pin">Backup Vault Passphrase</label>
                <input type="password" class="input" id="unlock-vault-pin" placeholder="Enter Vault Passphrase" />
              </div>
              <div class="settings-stack">
                <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-unlock-vault-now">Unlock &amp; Restore Passwords</button>
                <button type="button" class="btn btn-sm btn-full" id="btn-skip-vault-unlock">Skip Passwords</button>
              </div>
            `
          );
          document.getElementById('btn-unlock-vault-now').onclick = async () => {
            const pin = document.getElementById('unlock-vault-pin').value;
            try {
              const restoredCount = await GSTVault.importEncryptedVaultBlob(parsedPayload.vaultBlob, pin);
              await GSTDB.saveSetting('vaultPinConfigured', true);
              GSTUI.closeSheet();
              await loadData();
              render();
              GSTUI.toast(`Restored ${summary.clientsCount} clients & ${restoredCount} portal passwords.`, 'success', 4000);
            } catch (e) {
              GSTUI.toast(e.message || 'Wrong Vault Passphrase.', 'error');
            }
          };
          document.getElementById('btn-skip-vault-unlock').onclick = async () => {
            GSTUI.closeSheet();
            await loadData();
            render();
            GSTUI.toast(`Restored ${summary.clientsCount} clients & ${summary.arnsCount} ARNs.`, 'success', 3500);
          };
          return;
        }

        GSTUI.closeSheet();
        await loadData();
        render();
        GSTUI.toast(
          `Restored ${summary.clientsCount} clients & ${summary.arnsCount} ARNs.`,
          'success',
          3500
        );
      } catch (err) {
        GSTUI.toast(err.message || 'Restore failed.', 'error');
      }
    };

    document.getElementById('btn-restore-replace').onclick = () => execRestore(true);
    document.getElementById('btn-restore-merge').onclick = () => execRestore(false);
    document.getElementById('btn-restore-cancel').onclick = () => GSTUI.closeSheet();
  }

  async function handleRestoreFromPhone() {
    try {
      const res = await GSTVault.readPhoneBackup('gstpulse-auto-backup.json');
      if (res && res.cancelled) return;

      if (!res || !res.found || !res.json) {
        GSTUI.toast('No gstpulse-auto-backup.GSTPulse found in Download/GSTPulse.', 'warning', 3500);
        return;
      }

      const parsed = await GSTDB.decodeBackupPayload(res.json);
      openRestorePreviewSheet(parsed, 'Phone Backup (Download/GSTPulse)', Number(res.lastModified || 0));
    } catch (err) {
      GSTUI.toast(err.message || 'Could not read phone backup.', 'error', 3500);
    }
  }

  function promptReinstallRestoreIfEmpty() {
    if (AppState.taxpayers.length > 0 || AppState.arns.length > 0) return;
    try {
      if (sessionStorage.getItem('gstpulse_reinstall_prompt_shown') === '1') return;
      sessionStorage.setItem('gstpulse_reinstall_prompt_shown', '1');
    } catch {}

    GSTUI.openSheet(
      'Welcome to GSTPulse',
      `
        <div class="preview-box" style="margin-top:0">
          <div style="font-weight:700; font-size:13.5px; color:var(--text); margin-bottom:4px">
            Reinstalled or Switching Devices?
          </div>
          <div style="font-size:12px; color:var(--text-secondary); line-height:1.45">
            If you previously enabled Phone Auto-Backup or exported a JSON file, you can restore all your clients, return history, and ARNs right now.
          </div>
        </div>

        <div class="settings-stack">
          <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-welcome-restore-phone">
            ${GSTUI.ICONS.upload} Restore from Phone Backup
          </button>
          <button type="button" class="btn btn-lg btn-full" id="btn-welcome-restore-json">
            ${GSTUI.ICONS.upload} Restore from JSON File
          </button>
          <button type="button" class="btn btn-sm btn-full" id="btn-welcome-skip">Start Fresh</button>
        </div>
      `
    );

    document.getElementById('btn-welcome-restore-phone').onclick = () => {
      GSTUI.closeSheet();
      handleRestoreFromPhone();
    };
    document.getElementById('btn-welcome-restore-json').onclick = () => {
      GSTUI.closeSheet();
      const inp = document.getElementById('import-json-input');
      if (inp) {
        inp.click();
      } else {
        switchTab('settings');
        setTimeout(() => {
          const sInp = document.getElementById('import-json-input');
          if (sInp) sInp.click();
        }, 120);
      }
    };
    document.getElementById('btn-welcome-skip').onclick = () => GSTUI.closeSheet();
  }

  async function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = await GSTDB.decodeBackupPayload(text);
      openRestorePreviewSheet(parsed, file.name || 'GSTPulse Backup File', file.lastModified || 0);
    } catch (err) {
      GSTUI.toast(err.message || 'Invalid GSTPulse backup file.', 'error');
    } finally {
      e.target.value = '';
    }
  }

  // ------------------ MATRIX CELL INSPECTOR SHEET ------------------
  function openMatrixCellSheet(gstin, colKey, rtype) {
    const tp = AppState.taxpayers.find((t) => t.gstin === gstin);
    if (!tp) return;
    const fy = AppState.fy;
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const prefs = AppState.prefsMap[tp.gstin] || {};
    const isComp = rtype === 'CMP08';

    const ev = isComp
      ? GSTEngine.evaluateTaxpayerPeriod(tp, fy, GSTEngine.getQuarterMeta(colKey).endMonthKey, prefs, AppState.retIndex)
      : GSTEngine.evaluateTaxpayerPeriod(tp, fy, colKey, prefs, AppState.retIndex);
    const item = ev.items.find((i) => i.returnType === rtype) || ev.items[0];

    let periodLabel = colKey;
    if (isComp) {
      const qMeta = GSTEngine.getQuarterMeta(colKey);
      periodLabel = `${qMeta.label} (${qMeta.key})`;
    } else {
      const mMeta = GSTEngine.getMonthMeta(colKey);
      const mYear = GSTEngine.calendarYearFor(fy, mMeta.num);
      periodLabel = `${mMeta.name} ${mYear} (${mMeta.quarter})`;
    }

    const rtypeLabel =
      rtype === 'GSTR1' ? 'GSTR-1' : rtype === 'GSTR3B' ? 'GSTR-3B' : rtype === 'CMP08' ? 'CMP-08' : 'GSTR-7';

    const state = (item && item.state) || 'NA';
    let badgeHtml = `<span class="type-badge">${GSTUI.esc((item && item.reason) || 'Not Due / N/A')}</span>`;
    if (state === 'FILED') {
      badgeHtml = `<span class="type-badge" style="background:var(--emerald-bg); color:var(--emerald); border:1px solid var(--emerald-border)">✓ Filed</span>`;
    } else if (state === 'OVERDUE') {
      badgeHtml = `<span class="type-badge" style="background:var(--rose-bg); color:var(--rose); border:1px solid var(--rose-border)">! Overdue</span>`;
    } else if (state === 'PENDING') {
      badgeHtml = `<span class="type-badge" style="background:var(--amber-bg); color:var(--amber); border:1px solid var(--amber-border)">• Pending</span>`;
    }

    GSTUI.openSheet(
      `${rtypeLabel} · ${periodLabel}`,
      `
        <div class="preview-box" style="margin-top:0">
          <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px; margin-bottom:4px">
            <strong style="font-size:14.5px; color:var(--text); flex:1; min-width:0; line-height:1.3">${GSTUI.esc(tp.alias || tp.tradeName)}</strong>
            <span style="flex-shrink:0; white-space:nowrap">${badgeHtml}</span>
          </div>
          <div class="mono" style="font-size:11.5px; color:var(--text-secondary)">${GSTUI.esc(tp.gstin)} · FY ${GSTUI.esc(fyLabel)}</div>
        </div>

        <div class="detail-kv">
          <div class="kv-card">
            <div class="kv-label">${state === 'FILED' ? 'Date of Filing' : 'Due Date'}</div>
            <div class="kv-value tabular">
              ${
                state === 'FILED'
                  ? GSTUI.esc((item && item.dof) || 'Filed')
                  : item && item.dueDate
                  ? GSTUI.esc(GSTEngine.formatShortDate(item.dueDate))
                  : '—'
              }
            </div>
          </div>
          <div class="kv-card">
            <div class="kv-label">Frequency</div>
            <div class="kv-value">${item && item.freq === 'Q' ? 'Quarterly (QRMP)' : 'Monthly'}</div>
          </div>
        </div>

        ${
          item && item.arn
            ? `<div class="auth-card" style="display:flex; align-items:center; justify-content:space-between; gap:8px">
                <div style="min-width:0">
                  <div class="meta-cell-label">Filing ARN</div>
                  <div class="mono" style="font-size:12px; font-weight:700; overflow:hidden; text-overflow:ellipsis">${GSTUI.esc(item.arn)}</div>
                </div>
                <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${GSTUI.esc(item.arn)}">Copy ${GSTUI.ICONS.copy}</button>
              </div>`
            : ''
        }

        <div class="settings-stack" style="margin-top:10px">
          <button type="button" class="btn btn-lg btn-primary btn-full" id="mx-cell-sync">
            ${GSTUI.ICONS.refresh} Sync Client Returns
          </button>
          <button type="button" class="btn btn-lg btn-full" id="mx-cell-profile">
            Open Client Profile
          </button>
        </div>
      `
    );

    document.getElementById('mx-cell-sync').onclick = async () => {
      GSTUI.closeSheet();
      await runTaxpayerBatchSync([tp]);
    };

    document.getElementById('mx-cell-profile').onclick = () => {
      GSTUI.closeSheet();
      openClientDetailSheet(tp.gstin, 'overview', fy);
    };
  }

  // ------------------ GLOBAL DELEGATED CLICK HANDLER ------------------
  async function handleActionClick(e) {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'copy-text') {
      e.stopPropagation();
      await GSTHttp.copyText(target.dataset.value);
      GSTUI.toast(`Copied ${target.dataset.value}`, 'success', 1600);
    } else if (action === 'pick-fy') {
      openFyPickerSheet();
    } else if (action === 'pick-month') {
      openMonthPickerSheet();
    } else if (action === 'toggle-error-log') {
      const checked = Boolean(target.checked);
      AppState.settings.errorLogEnabled = checked;
      await GSTDB.saveSetting('errorLogEnabled', checked);
      GSTUI.toast(checked ? 'Error & crash logging enabled.' : 'Error & crash logging disabled.', 'info');
    } else if (action === 'view-error-log') {
      AppState.errorLogPrevTab = AppState.tab && AppState.tab !== 'error_log_view' ? AppState.tab : 'settings';
      AppState.errorLogFilter = 'ALL';
      AppState.tab = 'error_log_view';
      render('right');
      const mEl = document.getElementById('main-view');
      if (mEl) mEl.scrollTop = 0;
    } else if (action === 'clear-error-log') {
      localStorage.removeItem(ERROR_LOG_STORAGE_KEY);
      GSTUI.toast('Error log cleared.', 'success');
    } else if (action === 'jump-month') {
      const targetMk = String(target.dataset.val || '').trim();
      if (targetMk) {
        AppState.monthKey = targetMk;
        recomputeTrackerState();
        render();
      }
    } else if (action === 'set-kpi') {
      AppState.kpiFilter = target.dataset.val;
      render();
    } else if (action === 'set-type-filter') {
      const nextType = target.dataset.val;
      AppState.typeFilter = nextType;
      if (nextType !== 'REGULAR') {
        AppState.formFilter = 'ALL';
      }
      recomputeTrackerState();
      render();
    } else if (action === 'set-form-filter') {
      const nextForm = target.dataset.val;
      AppState.formFilter = AppState.formFilter === nextForm ? 'ALL' : nextForm;
      recomputeTrackerState();
      render();

    } else if (action === 'clear-tracker-search') {
      AppState.search = '';
      AppState.trackerControlsTucked = false;
      render();
    } else if (action === 'cycle-tracker-sort') {
      const order = ['az', 'urgent', 'recent'];
      const next = order[(order.indexOf(AppState.sortBy || 'az') + 1) % order.length];
      AppState.sortBy = next;
      render();
      const names = { az: 'Sorted A–Z', urgent: 'Sorted by Urgency (Overdue first)', recent: 'Sorted by Recently Synced' };
      GSTUI.toast(names[next], 'info', 1400);
    } else if (action === 'inspect-matrix-cell') {
      openMatrixCellSheet(target.dataset.gstin, target.dataset.col, target.dataset.rtype);
    } else if (action === 'set-notify-time-preset') {
      const val = String(target.dataset.val || '09:30');
      await GSTDB.saveSetting('dueNotifyTime', val);
      AppState.settings.dueNotifyTime = val;
      await scheduleAllDueNotifications();
      render();
      GSTUI.toast(`Reminder time set to ${val}.`, 'info', 1500);
    } else if (action === 'set-bgsync-hours') {
      const hrs = Number(target.dataset.val || 0);
      await GSTDB.saveSetting('bgSyncHours', hrs);
      AppState.settings.bgSyncHours = hrs;
      render();
      GSTUI.toast(hrs > 0 ? `Background stale sync set to every ${hrs}h.` : 'Background stale sync turned off.', 'info', 1600);
    } else if (action === 'open-sync-config-sheet') {
      openSyncConfigSheet();
    } else if (action === 'open-notify-config-sheet') {
      openNotifyConfigSheet();
    } else if (action === 'remove-pro-license-direct') {
      const lic = GSTPremiumLicense.getStatus();
      const ok = await GSTUI.confirmDialog({
        title: 'Remove Pro License?',
        message: `Remove the Pro license for ${lic.name || 'this device'}? You can re-activate anytime with your key.`,
        confirmText: 'Remove',
        danger: true,
      });
      if (ok) {
        await GSTPremiumLicense.removeLicense();
        render();
        GSTUI.toast('Pro license removed.', 'info', 2400);
      }
    } else if (action === 'set-theme-mode') {
      const mode = String(target.dataset.val || 'system');
      await GSTDB.saveSetting('themeMode', mode);
      AppState.settings.themeMode = mode;
      await GSTHttp.applyThemeChrome(mode);
      render();
    } else if (action === 'set-clients-filter') {
      AppState.clientsFilter = target.dataset.val;
      render();
    } else if (action === 'clear-clients-search') {
      AppState.clientsSearch = '';
      render();
    } else if (action === 'set-arn-filter') {
      AppState.arnFilter = target.dataset.val;
      render();
    } else if (action === 'clear-arn-search') {
      AppState.arnSearch = '';
      render();
    } else if (action === 'set-matrix-rtype') {
      AppState.matrixReturnType = target.dataset.val;
      render();
    } else if (action === 'toggle-select-gstin') {
      e.stopPropagation();
      const g = target.dataset.gstin;
      if (AppState.selectedGstins.has(g)) AppState.selectedGstins.delete(g);
      else AppState.selectedGstins.add(g);
      render();
    } else if (action === 'toggle-select-arn') {
      e.stopPropagation();
      const a = target.dataset.arn;
      if (AppState.selectedArns.has(a)) AppState.selectedArns.delete(a);
      else AppState.selectedArns.add(a);
      render();
    } else if (action === 'open-client') {
      if (AppState.selectMode) return;
      openClientDetailSheet(target.dataset.gstin);
    } else if (action === 'sync-one-gstin') {
      e.stopPropagation();
      const tp = AppState.taxpayers.find((t) => t.gstin === target.dataset.gstin);
      if (tp) runTaxpayerBatchSync([tp]);
    } else if (action === 'open-arn') {
      if (AppState.selectMode) return;
      openArnDetailSheet(target.dataset.arn);
    } else if (action === 'sync-one-arn') {
      e.stopPropagation();
      const rec = AppState.arns.find((a) => a.arn === target.dataset.arn);
      if (rec) runArnBatchSync([rec], { ignoreTerminal: false });
    } else if (action === 'view-tracked-gstin') {
      e.stopPropagation();
      AppState.tab = 'tracker';
      render();
      openClientDetailSheet(target.dataset.gstin);
    } else if (action === 'promote-arn-gstin') {
      e.stopPropagation();
      AppState.tab = 'tracker';
      render();
      openAddGstinSheet(target.dataset.gstin, '');
    } else if (action === 'export-matrix-excel') {
      exportMatrixExcel();
    } else if (action === 'snooze-reminder') {
      const days = Math.max(1, Number(target.dataset.days || 1));
      const until = Date.now() + days * 24 * 60 * 60 * 1000;
      await GSTDB.saveSetting('reminderSnoozedUntil', until);
      AppState.settings.reminderSnoozedUntil = until;
      render();
      GSTUI.toast(`Reminder hidden for ${days} day${days > 1 ? 's' : ''}.`, 'info', 1800);
    } else if (action === 'open-portal-webview') {
      await GSTVault.openPortalWebView(GSTConfig.ENDPOINTS.PORTAL_DASHBOARD, 'GST Portal');
    } else if (action === 'set-dev-transport') {
      await GSTDB.saveSetting('transportMode', target.dataset.val);
      await loadData();
      render();
    } else if (action === 'set-delay-preset') {
      const ms = Number(target.dataset.ms || 650);
      await GSTDB.saveSetting('batchDelayMs', ms);
      AppState.settings.batchDelayMs = ms;
      const delaySlider = document.getElementById('set-delay');
      const delayLabel = document.getElementById('delay-label');
      if (delaySlider) delaySlider.value = String(ms);
      if (delayLabel) delayLabel.textContent = `${ms} ms`;
      document.querySelectorAll('[data-action="set-delay-preset"]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.ms) === ms);
      });
      GSTUI.toast(`Batch delay set to ${ms} ms.`, 'info', 1400);
    } else if (action === 'save-proxy-url') {
      const pxEl = document.getElementById('set-proxy-url');
      if (pxEl) {
        const cleanUrl = GSTHttp.sanitizeProxyBase(pxEl.value);
        await GSTDB.saveSetting('proxyBaseUrl', cleanUrl);
        AppState.settings.proxyBaseUrl = cleanUrl;
        GSTUI.toast('Proxy URL saved.', 'success');
      }
    } else if (action === 'check-app-update') {
      try {
        GSTUI.toast('Checking GitHub releases...', 'info', 1600);
        await GSTUpdater.checkForUpdates(AppState.settings, { manual: true });
      } catch (err) {
        GSTUI.toast(err.message || 'Could not check updates.', 'error', 3500);
      }
    } else if (action === 'test-connection') {
      const pxEl = document.getElementById('set-proxy-url');
      const tempSettings = Object.assign({}, AppState.settings, {
        proxyBaseUrl: pxEl ? GSTHttp.sanitizeProxyBase(pxEl.value) : AppState.settings.proxyBaseUrl,
      });
      try {
        await GSTApi.fetchCaptcha(tempSettings);
        GSTUI.toast('Connected! GST Captcha endpoint responded 200 OK.', 'success');
      } catch (err) {
        GSTUI.toast(err.message || 'Connection test failed.', 'error', 4000);
      }
    } else if (action === 'set-autobackup-mode') {
      const mode = String(target.dataset.val || 'off');
      if (mode !== 'off' && !AppState.settings.phoneBackupFolderName) {
        const picked = await GSTVault.pickBackupFolder();
        if (!picked || picked.cancelled || !picked.selected) {
          return;
        }
        await GSTDB.saveSetting('phoneBackupFolderName', picked.folderName || 'Selected Folder');
        AppState.settings.phoneBackupFolderName = picked.folderName || 'Selected Folder';
      }
      await GSTDB.saveSetting('autoBackupMode', mode);
      AppState.settings.autoBackupMode = mode;
      render();
      const labelMap = { off: 'Off', change: 'On Change', daily: 'Daily', weekly: 'Weekly' };
      GSTUI.toast(`Auto-backup set to ${labelMap[mode] || mode}.`, 'success', 1800);
      if (mode !== 'off' && (AppState.taxpayers.length > 0 || AppState.arns.length > 0)) {
        performPhoneBackup({ silent: true, promptFolderIfMissing: false });
      }
    } else if (action === 'open-pro-activation') {
      if (global.GSTPremiumLicense) {
        GSTPremiumLicense.openActivationSheet(AppState.fy, () => render());
      }
    } else if (action === 'configure-vault-pin') {
      const { activeCount: savedCredClients, cleaned: staleCleaned } = await pruneStaleKeystoreCredentials();
      if (staleCleaned > 0) render();
      GSTUI.openSheet(
        'Backup Vault Passphrase',
        `
          <p style="font-size:12px; color:var(--text-secondary); margin:0 0 10px; line-height:1.45">
            Encrypts your saved GST portal passwords (AES-256-GCM) inside JSON backups so they restore safely after reinstalling GSTPulse.
            ${savedCredClients > 0 ? `<br/><strong>${savedCredClients} client(s)</strong> currently have saved portal credentials.` : ''}
          </p>
          <div class="field">
            <label for="new-vault-pin">New Passphrase (min 4 characters)</label>
            <div class="input-row">
              <input type="password" class="input" id="new-vault-pin" placeholder="Enter passphrase" autocomplete="new-password" />
              <button type="button" class="btn btn-sm" id="btn-toggle-vault-pin-vis" aria-label="Show or hide passphrase">${GSTUI.ICONS.eye}</button>
            </div>
          </div>
          <div class="field">
            <label for="confirm-vault-pin">Confirm Passphrase</label>
            <input type="password" class="input" id="confirm-vault-pin" placeholder="Re-enter passphrase" autocomplete="new-password" />
          </div>
          <div class="btn-grid">
            <button type="button" class="btn btn-primary" id="btn-save-vault-pin">${GSTUI.ICONS.lock} Save Passphrase</button>
            ${
              AppState.settings.vaultPinConfigured
                ? '<button type="button" class="btn btn-danger" id="btn-clear-vault-pin">Disable</button>'
                : '<button type="button" class="btn" id="btn-cancel-vault-pin">Cancel</button>'
            }
          </div>
        `
      );

      const visBtn = document.getElementById('btn-toggle-vault-pin-vis');
      if (visBtn) {
        visBtn.onclick = () => {
          const p1 = document.getElementById('new-vault-pin');
          const p2 = document.getElementById('confirm-vault-pin');
          const nextType = p1.type === 'password' ? 'text' : 'password';
          p1.type = nextType;
          p2.type = nextType;
        };
      }

      const cancelPinBtn = document.getElementById('btn-cancel-vault-pin');
      if (cancelPinBtn) cancelPinBtn.onclick = () => GSTUI.closeSheet();

      document.getElementById('btn-save-vault-pin').onclick = async () => {
        const pin = String(document.getElementById('new-vault-pin').value || '').trim();
        const confirmPin = String(document.getElementById('confirm-vault-pin').value || '').trim();
        if (pin.length < 4) {
          GSTUI.toast('Passphrase must be at least 4 characters.', 'warning');
          return;
        }
        if (pin !== confirmPin) {
          GSTUI.toast('Passphrases do not match.', 'warning');
          return;
        }
        const saveBtn = document.getElementById('btn-save-vault-pin');
        saveBtn.disabled = true;
        try {
          await GSTVault.saveVaultPassphrase(pin);
          await GSTDB.saveSetting('vaultPinConfigured', true);
          AppState.settings.vaultPinConfigured = true;
          const vRes = await GSTVault.exportEncryptedVaultBlob(AppState.taxpayers.map((t) => t.gstin));
          const pwdCount = Number((vRes && vRes.count) || 0);
          GSTUI.closeSheet();
          render();
          GSTUI.toast(
            pwdCount > 0
              ? `Vault Passphrase saved (${pwdCount} encrypted passwords ready in backups).`
              : 'Vault Passphrase saved. Saved client passwords will now encrypt in backups.',
            'success',
            3600
          );
          performPhoneBackup({ silent: true, promptFolderIfMissing: false });
        } catch (err) {
          GSTUI.toast(err.message || 'Could not save Vault Passphrase.', 'error', 4000);
        } finally {
          saveBtn.disabled = false;
        }
      };

      const clrPinBtn = document.getElementById('btn-clear-vault-pin');
      if (clrPinBtn) {
        clrPinBtn.onclick = async () => {
          try {
            await GSTVault.saveVaultPassphrase('');
            await GSTDB.saveSetting('vaultPinConfigured', false);
            AppState.settings.vaultPinConfigured = false;
            GSTUI.closeSheet();
            render();
            GSTUI.toast('Backup Vault Passphrase disabled.', 'info');
          } catch (err) {
            GSTUI.toast(err.message || 'Failed to disable passphrase.', 'error');
          }
        };
      }
    } else if (action === 'pick-backup-folder') {
      try {
        const picked = await GSTVault.pickBackupFolder();
        if (!picked || picked.cancelled || !picked.selected) return;
        await GSTDB.saveSetting('phoneBackupFolderName', picked.folderName || 'Selected Folder');
        AppState.settings.phoneBackupFolderName = picked.folderName || 'Selected Folder';
        render();
        GSTUI.toast(`Backup folder: ${picked.folderName}`, 'success');
        if (picked.hasExistingBackup && (AppState.taxpayers.length === 0 && AppState.arns.length === 0)) {
          handleRestoreFromPhone();
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Could not select backup folder.', 'error');
      }
    } else if (action === 'backup-phone-now') {
      await performPhoneBackup({ silent: false, promptFolderIfMissing: true });
    } else if (action === 'restore-from-phone') {
      await handleRestoreFromPhone();
    } else if (action === 'export-backup') {
      await pruneStaleKeystoreCredentials();
      const dump = await GSTDB.exportAllData();
      const compressedPayload = await GSTDB.encodeCompressedBackup(dump);
      const stamp = new Date().toISOString().slice(0, 10);
      await GSTHttp.exportFile(`GSTPulse-Backup-${stamp}.GSTPulse`, compressedPayload, 'application/octet-stream');
      const hasUsers = Array.isArray(dump.data && dump.data.taxpayers) && dump.data.taxpayers.some((t) => Boolean(t.portalUsername));
      const pwdCount = Number(dump.vaultEncryptedCount || 0);
      if (hasUsers && pwdCount === 0) {
        GSTUI.toast('Backup exported WITHOUT passwords — set Backup Vault Passphrase first.', 'warning', 4200);
      } else {
        const pwdNote = pwdCount ? ` (${pwdCount} encrypted passwords included)` : '';
        GSTUI.toast(`Compressed .GSTPulse backup exported${pwdNote}.`, 'success');
      }
    } else if (action === 'trigger-import') {
      document.getElementById('import-json-input').click();
    } else if (action === 'clear-payload-cache') {
      const stats = await GSTDB.getPayloadCacheStats();
      const sizeKb = Math.max(1, Math.round(stats.approxBytes / 1024));
      const cacheCats = [
        {
          key: 'returnPayloads',
          label: 'Cached Return PDFs & Summaries',
          sub: `${stats.payloadCount} cached GSTR-1, GSTR-3B, CMP-08 & GSTR-7 payload(s)`,
          defaultChecked: true,
        },
        {
          key: 'returnData',
          label: 'Pulled Return Data & GSTR-1 JSON States',
          sub: `${stats.returnDataCount || 0} pulled GSTR-3B, GSTR-1 JSON & dropdown record(s)`,
          defaultChecked: false,
        },
        {
          key: 'ledgerStatements',
          label: 'Cached Ledger Statements',
          sub: `${stats.statementCount} cached Cash, Credit (ITC) & RCM statement(s)`,
          defaultChecked: true,
        },
        {
          key: 'challans',
          label: 'PMT-06 Challan History & Receipts',
          sub: `${stats.challanCount} synced challan record(s)`,
          defaultChecked: true,
        },
        {
          key: 'authSnapshots',
          label: 'Portal Balances, Turnover & Certificates',
          sub: `${stats.snapshotCount} client snapshot(s) (~${sizeKb} KB total payload cache)`,
          defaultChecked: true,
        },
        {
          key: 'returns',
          label: 'Return Filing Statuses & ARNs (All Clients)',
          sub: `${stats.returnCount} cached filing row(s) across all Financial Years`,
          defaultChecked: false,
        },
        {
          key: 'sessions',
          label: 'Active Portal Sessions',
          sub: `${stats.sessionCount} cached login session token(s)`,
          defaultChecked: false,
        },
      ];

      GSTUI.openSheet(
        'Clear Cached Portal Data',
        `
          <p style="font-size:12px; color:var(--text-secondary); margin:0 0 10px">
            Select which cached portal data to clear across all clients. Main client masters, ARN tracker items, and saved Keystore passwords remain untouched.
          </p>

          <label class="option-row" style="cursor:pointer; margin-bottom:8px; background:var(--primary-soft); border-color:var(--primary-border)">
            <span style="font-weight:700; color:var(--primary)">Select All Cache Categories</span>
            <input type="checkbox" id="scc-select-all" style="width:17px; height:17px; accent-color:var(--primary)" />
          </label>

          <div class="settings-stack" style="gap:6px; margin-bottom:12px">
            ${cacheCats
              .map(
                (c) => `
                  <label class="option-row" style="cursor:pointer">
                    <span style="min-width:0; padding-right:8px">
                      <strong style="display:block; font-size:12px">${GSTUI.esc(c.label)}</strong>
                      <span style="display:block; font-size:10.5px; color:var(--text-muted); font-weight:500">${GSTUI.esc(c.sub)}</span>
                    </span>
                    <input type="checkbox" class="scc-item-check" data-scc-key="${GSTUI.esc(c.key)}" ${c.defaultChecked ? 'checked' : ''} style="width:16px; height:16px; flex-shrink:0; accent-color:var(--primary)" />
                  </label>
                `
              )
              .join('')}
          </div>

          <button type="button" class="btn btn-danger btn-full" id="btn-run-settings-clear-cache">
            ${GSTUI.ICONS.trash} Clear Selected Cache
          </button>
        `
      );

      const selAllEl = document.getElementById('scc-select-all');
      const checks = Array.from(document.querySelectorAll('.scc-item-check'));
      selAllEl.checked = checks.every((x) => x.checked);
      selAllEl.onchange = () => {
        const val = Boolean(selAllEl.checked);
        checks.forEach((cb) => {
          cb.checked = val;
        });
      };
      checks.forEach((cb) => {
        cb.onchange = () => {
          selAllEl.checked = checks.every((x) => x.checked);
        };
      });

      document.getElementById('btn-run-settings-clear-cache').onclick = async () => {
        const selected = {};
        let any = false;
        checks.forEach((cb) => {
          selected[cb.dataset.sccKey] = Boolean(cb.checked);
          if (cb.checked) any = true;
        });
        if (!any) {
          GSTUI.toast('Select at least one cache category.', 'warning');
          return;
        }
        await GSTDB.clearSelectedCaches(selected);
        if (selected.sessions) {
          AppState.activeSession = null;
          AppState.sessionBubbleMinimized = false;
        }
        GSTUI.closeSheet();
        await loadData();
        render();
        GSTUI.toast('Selected portal cache cleared.', 'success');
      };
    } else if (action === 'seed-demo') {
      await GSTDB.seedDemoData();
      await loadData();
      render();
      GSTUI.toast('Loaded sample GST clients.', 'success');
    } else if (action === 'clear-all') {
      const ok = await GSTUI.confirmDialog({
        title: 'Clear All Local Data?',
        message: 'This removes all GSTINs, return history, ledgers, and ARNs from this device.',
        confirmText: 'Clear All',
        danger: true,
      });
      if (!ok) return;
      await GSTDB.clearAllData();
      await loadData();
      render();
      GSTUI.toast('All local data cleared.', 'warning');
    }
  }

  function setupNavigationAndHardwareBack() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    const mainViewEl = document.getElementById('main-view');
    if (mainViewEl) {
      let lastScrollY = 0;
      let downStartY = 0;
      let upPeakY = 0;
      let scrollLockUntil = 0;

      mainViewEl.addEventListener(
        'scroll',
        () => {
          const curY = mainViewEl.scrollTop;
          const wrap = document.getElementById('tracker-controls-collapse');
          const autoHideEnabled = Boolean(AppState.settings && AppState.settings.autoHideFilters === true);

          if (!autoHideEnabled || AppState.tab !== 'tracker' || AppState.search || AppState.selectMode) {
            if (AppState.trackerControlsTucked) {
              AppState.trackerControlsTucked = false;
              if (wrap) wrap.classList.remove('tucked');
            }
            lastScrollY = curY;
            downStartY = curY;
            upPeakY = curY;
            return;
          }

          if (!wrap || Date.now() < scrollLockUntil) {
            lastScrollY = curY;
            return;
          }

          if (curY <= 24) {
            downStartY = curY;
            upPeakY = curY;
            if (AppState.trackerControlsTucked) {
              AppState.trackerControlsTucked = false;
              wrap.classList.remove('tucked');
              scrollLockUntil = Date.now() + 260;
            }
            lastScrollY = curY;
            return;
          }

          if (curY > lastScrollY) {
            if (upPeakY > downStartY) downStartY = lastScrollY;
            upPeakY = curY;
            const hasEnoughOverflow = mainViewEl.scrollHeight - mainViewEl.clientHeight > 220;
            if (!AppState.trackerControlsTucked && hasEnoughOverflow && curY > 80 && curY - downStartY > 36) {
              AppState.trackerControlsTucked = true;
              wrap.classList.add('tucked');
              scrollLockUntil = Date.now() + 260;
            }
          } else if (curY < lastScrollY) {
            if (AppState.trackerControlsTucked && upPeakY - curY > 14) {
              AppState.trackerControlsTucked = false;
              wrap.classList.remove('tucked');
              downStartY = curY;
              scrollLockUntil = Date.now() + 260;
            }
          }

          lastScrollY = curY;
        },
        { passive: true }
      );
    }

    document.addEventListener('click', handleActionClick);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && GSTUI.hasOpenModal()) {
        GSTUI.closeTopModal();
      }
    });

    const plugins = GSTHttp.getPlugins();
    if (GSTHttp.isNativeCapacitor() && plugins.App) {
      plugins.App.addListener('backButton', () => {
        if (GSTUI.closeTopModal()) return;
        if (AppState.selectMode) {
          AppState.selectMode = false;
          AppState.selectedGstins.clear();
          AppState.selectedArns.clear();
          render();
          return;
        }
        if (AppState.tab === 'gstr1_view') {
          closeGstrWorkspace('gstr1');
          return;
        }
        if (AppState.tab === 'gstr3b_view') {
          closeGstrWorkspace('gstr3b');
          return;
        }
        if (AppState.tab === 'cmp08_view') {
          closeGstrWorkspace('cmp08');
          return;
        }
        if (AppState.tab === 'gstr7_view') {
          closeGstrWorkspace('gstr7');
          return;
        }
        if (AppState.tab === 'ledger_view') {
          closeLedgerStatementView();
          return;
        }
        if (AppState.tab === 'error_log_view') {
          switchTab(AppState.errorLogPrevTab || 'settings');
          return;
        }
        if (AppState.tab === 'return_view') {
          closeReturnWorkspace();
          return;
        }
        if (AppState.tab === 'client') {
          closeClientDetail();
          return;
        }
        if (AppState.tab !== 'tracker') {
          switchTab('tracker');
          return;
        }
        plugins.App.exitApp();
      });
    }
  }



  function openSyncConfigSheet() {
    const delayMs = Number((AppState.settings && AppState.settings.batchDelayMs) || 650);
    const bgSyncHrs = Number((AppState.settings && AppState.settings.bgSyncHours) ?? 24);
    const autoAdd = Boolean(AppState.settings && AppState.settings.autoSyncOnAdd);

    GSTUI.openSheet(
      'Sync & Automation Settings',
      `
        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 12px; line-height:1.45">
          Control automatic syncing when adding new clients, background refresh intervals for stale pending clients, and request pacing.
        </p>

        <div class="field">
          <label>Auto-Sync on Adding GSTIN</label>
          <div class="seg-tabs-3" style="grid-template-columns:repeat(2,1fr)">
            <button type="button" class="seg-tab ${autoAdd ? 'active' : ''}" data-sheet-autoadd="1">Enabled</button>
            <button type="button" class="seg-tab ${!autoAdd ? 'active' : ''}" data-sheet-autoadd="0">Off</button>
          </div>
        </div>

        <div class="field">
          <label>Background Sync When Stale (Applicable Clients)</label>
          <div class="seg-tabs-4">
            ${[
              [0, 'Off'],
              [12, '12h'],
              [24, '24h'],
              [48, '48h'],
            ]
              .map(
                ([hrs, lbl]) =>
                  `<button type="button" class="seg-tab ${bgSyncHrs === hrs ? 'active' : ''}" data-sheet-bgsync="${hrs}">${lbl}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="field" style="margin-bottom:0">
          <label for="sheet-set-delay">Batch Sync Delay: <strong id="sheet-delay-label" class="tabular">${delayMs} ms</strong></label>
          <input type="range" class="range-lg" id="sheet-set-delay" min="300" max="2000" step="50" value="${delayMs}" />
          <div class="preset-row">
            ${[
              [400, 'Fast · 400ms'],
              [650, 'Normal · 650ms'],
              [1200, 'Safe · 1200ms'],
            ]
              .map(
                ([ms, lbl]) =>
                  `<button type="button" class="preset-chip ${delayMs === ms ? 'active' : ''}" data-sheet-delay-preset="${ms}">${lbl}</button>`
              )
              .join('')}
          </div>
          <div style="font-size:11px; color:var(--text-muted); margin-top:6px">Prevents GST portal rate-limiting during bulk refreshes.</div>
        </div>
      `
    );

    document.querySelectorAll('[data-sheet-autoadd]').forEach((btn) => {
      btn.onclick = async () => {
        const val = btn.dataset.sheetAutoadd === '1';
        await GSTDB.saveSetting('autoSyncOnAdd', val);
        AppState.settings.autoSyncOnAdd = val;
        document.querySelectorAll('[data-sheet-autoadd]').forEach((b) => b.classList.toggle('active', (b.dataset.sheetAutoadd === '1') === val));
        render();
      };
    });

    document.querySelectorAll('[data-sheet-bgsync]').forEach((btn) => {
      btn.onclick = async () => {
        const hrs = Number(btn.dataset.sheetBgsync || 0);
        await GSTDB.saveSetting('bgSyncHours', hrs);
        AppState.settings.bgSyncHours = hrs;
        document.querySelectorAll('[data-sheet-bgsync]').forEach((b) => b.classList.toggle('active', Number(b.dataset.sheetBgsync) === hrs));
        render();
      };
    });

    const slider = document.getElementById('sheet-set-delay');
    const lbl = document.getElementById('sheet-delay-label');
    if (slider) {
      slider.oninput = () => {
        if (lbl) lbl.textContent = `${slider.value} ms`;
      };
      slider.onchange = async () => {
        const ms = Number(slider.value || 650);
        await GSTDB.saveSetting('batchDelayMs', ms);
        AppState.settings.batchDelayMs = ms;
        document.querySelectorAll('[data-sheet-delay-preset]').forEach((b) => b.classList.toggle('active', Number(b.dataset.sheetDelayPreset) === ms));
        render();
      };
    }

    document.querySelectorAll('[data-sheet-delay-preset]').forEach((btn) => {
      btn.onclick = async () => {
        const ms = Number(btn.dataset.sheetDelayPreset || 650);
        await GSTDB.saveSetting('batchDelayMs', ms);
        AppState.settings.batchDelayMs = ms;
        if (slider) slider.value = String(ms);
        if (lbl) lbl.textContent = `${ms} ms`;
        document.querySelectorAll('[data-sheet-delay-preset]').forEach((b) => b.classList.toggle('active', Number(b.dataset.sheetDelayPreset) === ms));
        render();
      };
    });
  }

  function openGstr2bWorkspace(tp, fy) {
    const main = document.getElementById('main-view');
    if (!main) return;
    let activeFy = Number(fy || GSTConfig.getCurrentFY());
    let activeMode = null; // null (3-card hub) | 'json' | 'excel'
    let hasRefreshed = false;
    const months = GSTConfig.MONTHS_FY || [];
    const rowStatus = {}; // prd -> { state: 'idle'|'loading'|'ready'|'na'|'err', msg: '', cached: false }
    const memPayloads = {}; // prd -> array of { name, data }

    const fyOptions = [];
    const curFyNum = Number(GSTConfig.getCurrentFY());
    for (let y = curFyNum; y >= 2020; y--) fyOptions.push(y);

    const isLoggedIn = () => Boolean(
      AppState.activeSession &&
      String(AppState.activeSession.gstin || '').toUpperCase() === String(tp.gstin || '').toUpperCase()
    );

    const g2bRequest = async (pathWithQuery) => {
      if (window.GSTHttp && typeof GSTHttp.requestJson === 'function') {
        const res = await GSTHttp.requestJson({
          hostType: 'gstr2b',
          path: pathWithQuery,
          method: 'GET',
          headers: {
            Origin: 'https://gstr2b.gst.gov.in',
            Referer: 'https://gstr2b.gst.gov.in/',
            Accept: 'application/json, text/plain, */*',
          },
          settings: AppState.settings,
        });
        return res && res.data !== undefined ? res.data : res;
      }
      const r = await fetch(`https://gstr2b.gst.gov.in${pathWithQuery}`, {
        credentials: 'include',
        headers: {
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://gstr2b.gst.gov.in/',
        },
      });
      if (r.status === 401 || r.status === 403) throw new Error('GST Portal session expired. Please login first.');
      return r.json();
    };

    const xmlEsc = (v) => String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const numVal = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const buildSheetXml = (name, headers, rows) => {
      const hdr = `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`).join('')}</Row>`;
      const body = rows.map((row) =>
        `<Row>${row.map((c) => {
          const isNum = typeof c === 'number' && Number.isFinite(c);
          return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${xmlEsc(isNum ? c : (c ?? ''))}</Data></Cell>`;
        }).join('')}</Row>`
      ).join('');
      return `<Worksheet ss:Name="${xmlEsc(String(name).slice(0, 31))}"><Table>${hdr}${body}</Table></Worksheet>`;
    };

    const buildGstr2bExcelXml = (payloads, gstin, prd) => {
      const b2bRows = [], b2baRows = [], cdnrRows = [], cdnraRows = [], isdRows = [], impgRows = [], impgsezRows = [];
      let sumTx = 0, sumIgst = 0, sumCgst = 0, sumSgst = 0, sumCess = 0;
      for (const p of payloads) {
        const dd = (p && p.data && p.data.docdata) || {};
        for (const sup of (dd.b2b || [])) {
          for (const inv of (sup.inv || [])) {
            for (const it of (inv.items || [{}])) {
              const tx = numVal(it.txval ?? inv.txval), ig = numVal(it.igst ?? inv.igst), cg = numVal(it.cgst ?? inv.cgst), sg = numVal(it.sgst ?? inv.sgst), cs = numVal(it.cess ?? inv.cess);
              sumTx += tx; sumIgst += ig; sumCgst += cg; sumSgst += sg; sumCess += cs;
              b2bRows.push([sup.ctin || '', sup.trdnm || '', inv.inum || '', inv.typ || '', inv.dt || '', numVal(inv.val), inv.pos || '', inv.rev || '', numVal(it.rt), tx, ig, cg, sg, cs, sup.supprd || '', sup.supfildt || '', inv.itcavl || '', inv.rsn || '']);
            }
          }
        }
        for (const sup of (dd.b2ba || [])) {
          for (const inv of (sup.inv || [])) {
            for (const it of (inv.items || [{}])) {
              b2baRows.push([inv.oinum || '', inv.oidt || '', sup.ctin || '', sup.trdnm || '', inv.inum || '', inv.dt || '', numVal(inv.val), numVal(it.rt), numVal(it.txval ?? inv.txval), numVal(it.igst ?? inv.igst), numVal(it.cgst ?? inv.cgst), numVal(it.sgst ?? inv.sgst), numVal(it.cess ?? inv.cess), sup.supprd || '', sup.supfildt || '', inv.itcavl || '']);
            }
          }
        }
        for (const sup of (dd.cdnr || [])) {
          for (const nt of (sup.nt || [])) {
            for (const it of (nt.items || [{}])) {
              cdnrRows.push([sup.ctin || '', sup.trdnm || '', nt.ntnum || '', nt.typ || '', nt.dt || '', numVal(nt.val), numVal(it.rt), numVal(it.txval ?? nt.txval), numVal(it.igst ?? nt.igst), numVal(it.cgst ?? nt.cgst), numVal(it.sgst ?? nt.sgst), numVal(it.cess ?? nt.cess), sup.supprd || '', sup.supfildt || '', nt.itcavl || '']);
            }
          }
        }
        for (const sup of (dd.cdnra || [])) {
          for (const nt of (sup.nt || [])) {
            for (const it of (nt.items || [{}])) {
              cdnraRows.push([nt.ontnum || '', nt.ontdt || '', sup.ctin || '', sup.trdnm || '', nt.ntnum || '', nt.typ || '', nt.dt || '', numVal(nt.val), numVal(it.rt), numVal(it.txval ?? nt.txval), numVal(it.igst ?? nt.igst), numVal(it.cgst ?? nt.cgst), numVal(it.sgst ?? nt.sgst), numVal(it.cess ?? nt.cess), sup.supprd || '', sup.supfildt || '', nt.itcavl || '']);
            }
          }
        }
        for (const sup of (dd.isd || [])) {
          for (const d of (sup.doclist || [])) {
            isdRows.push([sup.ctin || '', sup.trdnm || '', d.doctyp || '', d.docnum || '', d.docdt || '', numVal(d.igst), numVal(d.cgst), numVal(d.sgst), numVal(d.cess), sup.supprd || '', sup.supfildt || '', d.itcelg || '']);
          }
        }
        for (const b of (dd.impg || [])) {
          impgRows.push([b.refdt || '', b.portcode || '', b.boenum || '', b.boedt || '', numVal(b.txval), numVal(b.igst), numVal(b.cess)]);
        }
        for (const sup of (dd.impgsez || [])) {
          for (const b of (sup.boe || [])) {
            impgsezRows.push([sup.ctin || '', sup.trdnm || '', b.refdt || '', b.portcode || '', b.boenum || '', b.boedt || '', numVal(b.txval), numVal(b.igst), numVal(b.cess)]);
          }
        }
      }
      const sumRows = [
        ['GSTIN', gstin, 'Return Period', prd],
        ['B2B Records', b2bRows.length, 'B2BA Records', b2baRows.length],
        ['CDNR Records', cdnrRows.length, 'CDNRA Records', cdnraRows.length],
        ['ISD Records', isdRows.length, 'IMPG / IMPGSEZ', `${impgRows.length} / ${impgsezRows.length}`],
        ['B2B Taxable Value', sumTx, 'IGST', sumIgst],
        ['CGST', sumCgst, 'SGST', sumSgst],
        ['Cess', sumCess, '', ''],
      ];
      return `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>` +
        `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
        buildSheetXml('Summary', ['Metric', 'Value', 'Metric 2', 'Value 2'], sumRows) +
        buildSheetXml('B2B', ['Supplier GSTIN', 'Trade/Legal Name', 'Invoice No', 'Type', 'Date', 'Value', 'POS', 'RCM', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Period', 'Filing Date', 'ITC Avl', 'Reason'], b2bRows) +
        buildSheetXml('B2BA', ['Orig Inv No', 'Orig Date', 'Supplier GSTIN', 'Trade/Legal Name', 'Inv No', 'Date', 'Value', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Period', 'Filing Date', 'ITC Avl'], b2baRows) +
        buildSheetXml('CDNR', ['Supplier GSTIN', 'Trade/Legal Name', 'Note No', 'Type', 'Date', 'Value', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Period', 'Filing Date', 'ITC Avl'], cdnrRows) +
        buildSheetXml('CDNRA', ['Orig Note No', 'Orig Date', 'Supplier GSTIN', 'Trade/Legal Name', 'Note No', 'Type', 'Date', 'Value', 'Rate', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Period', 'Filing Date', 'ITC Avl'], cdnraRows) +
        buildSheetXml('ISD', ['ISD GSTIN', 'Trade/Legal Name', 'Doc Type', 'Doc No', 'Doc Date', 'IGST', 'CGST', 'SGST', 'Cess', 'Period', 'Filing Date', 'ITC Elg'], isdRows) +
        buildSheetXml('IMPG', ['Ref Date', 'Port Code', 'BOE No', 'BOE Date', 'Taxable', 'IGST', 'Cess'], impgRows) +
        buildSheetXml('IMPGSEZ', ['Supplier GSTIN', 'Trade/Legal Name', 'Ref Date', 'Port Code', 'BOE No', 'BOE Date', 'Taxable', 'IGST', 'Cess'], impgsezRows) +
        `</Workbook>`;
    };

    const crc32Table = (() => {
      const t = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
      }
      return t;
    })();
    const crc32 = (u8) => {
      let c = 0xFFFFFFFF;
      for (let i = 0; i < u8.length; i++) c = crc32Table[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    };
    const buildZipBytes = (entries) => {
      const enc = new TextEncoder();
      const chunks = [];
      const central = [];
      let offset = 0;
      for (const e of entries) {
        const nameBytes = enc.encode(e.path);
        const dataBytes = e.data instanceof Uint8Array ? e.data : enc.encode(String(e.data));
        const crc = crc32(dataBytes);
        const lh = new Uint8Array(30 + nameBytes.length);
        const ldv = new DataView(lh.buffer);
        ldv.setUint32(0, 0x04034b50, true); ldv.setUint16(4, 20, true); ldv.setUint32(14, crc, true);
        ldv.setUint32(18, dataBytes.length, true); ldv.setUint32(22, dataBytes.length, true); ldv.setUint16(26, nameBytes.length, true);
        lh.set(nameBytes, 30);
        chunks.push(lh, dataBytes);
        const ch = new Uint8Array(46 + nameBytes.length);
        const cdv = new DataView(ch.buffer);
        cdv.setUint32(0, 0x02014b50, true); cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true); cdv.setUint32(16, crc, true);
        cdv.setUint32(20, dataBytes.length, true); cdv.setUint32(24, dataBytes.length, true); cdv.setUint16(28, nameBytes.length, true);
        cdv.setUint32(42, offset, true); ch.set(nameBytes, 46);
        central.push(ch);
        offset += lh.length + dataBytes.length;
      }
      const cSize = central.reduce((a, b) => a + b.length, 0);
      const eocd = new Uint8Array(22);
      const edv = new DataView(eocd.buffer);
      edv.setUint32(0, 0x06054b50, true); edv.setUint16(8, entries.length, true); edv.setUint16(10, entries.length, true);
      edv.setUint32(12, cSize, true); edv.setUint32(16, offset, true);
      const out = new Uint8Array(offset + cSize + 22);
      let pos = 0;
      for (const b of chunks) { out.set(b, pos); pos += b.length; }
      for (const b of central) { out.set(b, pos); pos += b.length; }
      out.set(eocd, pos);
      return out;
    };

    const getCachedPayloads = async (prd) => {
      if (Array.isArray(memPayloads[prd]) && memPayloads[prd].length > 0) return memPayloads[prd];
      try {
        const stored = await GSTDB.getReturnData(tp.gstin, String(activeFy), 'GSTR2B_DATA', prd);
        if (Array.isArray(stored) && stored.length > 0) {
          memPayloads[prd] = stored;
          return stored;
        }
      } catch {}
      return null;
    };

    const fetchPeriodPayloads = async (prd, forceFresh = false) => {
      if (!forceFresh) {
        const cached = await getCachedPayloads(prd);
        if (cached) {
          rowStatus[prd] = { state: 'ready', msg: cached.length > 1 ? `${cached.length} files · Cached` : 'Cached', cached: true };
          return cached;
        }
      }
      const base = `/gstr2b/auth/api/gstr2b/getjson?rtnprd=${encodeURIComponent(prd)}`;
      const first = await g2bRequest(base);
      if (first && Object.prototype.hasOwnProperty.call(first, 'status_cd') && String(first.status_cd) === '0') {
        rowStatus[prd] = { state: 'na', msg: 'Not Available', cached: false };
        return null;
      }
      const d = (first && first.data) || {};
      const fc = Number(d.fc || 0);
      const list = [{ name: fc ? `returns_R2B_${tp.gstin}_${prd}_summary.json` : `returns_R2B_${tp.gstin}_${prd}.json`, data: first }];
      for (let fn = 1; fn < fc; fn++) {
        const part = await g2bRequest(`${base}&fn=${fn}`);
        list.push({ name: `returns_R2B_${tp.gstin}_${prd}_${fn}.json`, data: part });
      }
      memPayloads[prd] = list;
      try {
        await GSTDB.saveReturnData(tp.gstin, String(activeFy), 'GSTR2B_DATA', prd, list);
      } catch {}
      rowStatus[prd] = { state: 'ready', msg: fc ? `${fc} files` : 'Available', cached: true };
      return list;
    };

    const exportText = async (filename, content, mime, shareMode) => {
      if (window.GSTHttp && typeof GSTHttp.exportBinaryFile === 'function') {
        const bytes = new TextEncoder().encode(content);
        return GSTHttp.exportBinaryFile(filename, bytes, mime, shareMode);
      }
      if (window.GSTHttp && typeof GSTHttp.exportFile === 'function') {
        return GSTHttp.exportFile(filename, content, mime, { share: shareMode, saveToDownloads: !shareMode, openAfterSave: false });
      }
    };

    const exportZip = async (filename, entries, shareMode) => {
      const zipBytes = buildZipBytes(entries);
      if (window.GSTHttp && typeof GSTHttp.exportBinaryFile === 'function') {
        return GSTHttp.exportBinaryFile(filename, zipBytes, 'application/zip', shareMode);
      }
      const blob = new Blob([zipBytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    };

    const availableCount = () => months.filter((m) => {
      const st = rowStatus[`${m.key}${GSTEngine.calendarYearFor(String(activeFy), m.num)}`];
      return st && st.state === 'ready';
    }).length;

    const badgeHtmlFor = (st) => {
      if (st.state === 'loading') return `<span class="type-badge type-regular" style="font-size:10px">...</span>`;
      if (st.state === 'ready') return `<span class="type-badge type-einvoice" style="font-size:10px; background:rgba(16,185,129,0.16); color:#10b981">Ready</span>`;
      if (st.state === 'na') return `<span class="type-badge type-regular" style="font-size:10px; background:rgba(245,158,11,0.16); color:#f59e0b">Not Available</span>`;
      if (st.state === 'err') return `<span class="type-badge type-regular" style="font-size:10px; background:rgba(239,68,68,0.16); color:#ef4444">Error</span>`;
      return '';
    };

    const updateRowInPlace = (prd) => {
      const st = rowStatus[prd] || { state: 'idle', msg: '' };
      const bEl = main.querySelector(`[data-g2b-badge="${prd}"]`);
      if (bEl) bEl.innerHTML = badgeHtmlFor(st);
      const sEl = main.querySelector(`[data-g2b-sub="${prd}"]`);
      if (sEl) sEl.textContent = prd + (st.msg ? ' · ' + st.msg : '');
      const multiBtn = document.getElementById('g2b-ws-multi');
      if (multiBtn) multiBtn.disabled = !(hasRefreshed && availableCount() > 1);
    };

    const renderWs = () => {
      const fyLbl = `${activeFy}-${String(activeFy + 1).slice(-2)}`;
      if (!isLoggedIn()) {
        main.innerHTML = `
          <div class="client-detail-view" style="padding:16px">
            <div style="font-weight:800; font-size:18px; color:#a78bfa; margin-bottom:14px">GSTR-2B</div>
            <div class="card" style="text-align:center; padding:24px 16px">
              <div style="font-size:13.5px; color:var(--text-secondary); margin-bottom:14px">
                Sign in to GST Portal for <strong>${GSTUI.esc(tp.gstin)}</strong> to access GSTR-2B tools.
              </div>
              <button type="button" class="btn btn-primary" id="g2b-login-btn" style="margin-bottom:8px; width:100%">Login</button>
              <button type="button" class="btn btn-secondary" id="g2b-ws-back" style="width:100%">Back</button>
            </div>
          </div>
        `;
        const lb = document.getElementById('g2b-login-btn');
        if (lb) lb.onclick = () => openPortalLoginSheet(tp, 'gstr2b', String(activeFy));
        const bb = document.getElementById('g2b-ws-back');
        if (bb) bb.onclick = () => render();
        return;
      }

      if (!activeMode) {
        main.innerHTML = `
          <div class="client-detail-view" style="padding:14px">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:14px">
              <div style="font-weight:800; font-size:18px; color:#a78bfa">GSTR-2B</div>
              <button type="button" class="btn btn-sm btn-secondary" id="g2b-ws-back">Back</button>
            </div>
            <div style="display:grid; gap:10px">
              <button type="button" class="stmt-link-card card-gstr1" id="g2b-pick-json" style="display:flex; flex-direction:row; align-items:center; justify-content:flex-start; gap:12px; text-align:left; padding:16px">
                <span class="file-icon-badge json">${GSTUI.ICONS.fileJson}</span>
                <div>
                  <div class="stmt-link-title" style="font-size:17px; color:#60a5fa">JSON</div>
                  <div style="font-size:12px; color:var(--text-secondary); margin-top:2px">Save or share single / zipped periods</div>
                </div>
              </button>
              <button type="button" class="stmt-link-card card-gstr3b" id="g2b-pick-excel" style="display:flex; flex-direction:row; align-items:center; justify-content:flex-start; gap:12px; text-align:left; padding:16px">
                <span class="file-icon-badge excel">${GSTUI.ICONS.fileExcel}</span>
                <div>
                  <div class="stmt-link-title" style="font-size:17px; color:#34d399">Excel</div>
                  <div style="font-size:12px; color:var(--text-secondary); margin-top:2px">SpreadsheetML (.xls) single / zipped</div>
                </div>
              </button>
              <div class="stmt-link-card card-gstr2b" style="display:flex; flex-direction:row; align-items:center; justify-content:flex-start; gap:12px; opacity:0.6; padding:16px; cursor:default">
                <span class="file-icon-badge adv">${GSTUI.ICONS.filePdf}</span>
                <div>
                  <div class="stmt-link-title" style="font-size:17px; color:#a78bfa">Advanced (Soon)</div>
                  <div style="font-size:12px; color:var(--text-secondary); margin-top:2px">ITC reconciliation &amp; PDF summary</div>
                </div>
              </div>
            </div>
          </div>
        `;
        document.getElementById('g2b-pick-json').onclick = () => { activeMode = 'json'; renderWs(); };
        document.getElementById('g2b-pick-excel').onclick = () => { activeMode = 'excel'; renderWs(); };
        document.getElementById('g2b-ws-back').onclick = () => render();
        return;
      }

      const modeLabel = activeMode === 'json' ? 'JSON' : 'Excel';
      const modeIcon = activeMode === 'json' ? GSTUI.ICONS.fileJson : GSTUI.ICONS.fileExcel;
      const modeCls = activeMode === 'json' ? 'primary' : 'emerald';
      const rowsHtml = hasRefreshed
        ? months.map((m) => {
            const calYr = GSTEngine.calendarYearFor(String(activeFy), m.num);
            const prd = `${m.key}${calYr}`;
            const st = rowStatus[prd] || { state: 'idle', msg: '' };
            const isReady = st.state === 'ready';
            return `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border-bottom:1px solid var(--border)">
                <div style="min-width:0">
                  <div style="font-weight:700; font-size:13.5px">${GSTUI.esc(m.short)} ${calYr}</div>
                  <div class="mono" data-g2b-sub="${prd}" style="font-size:10.5px; color:var(--text-muted)">${prd}${st.msg ? ' · ' + GSTUI.esc(st.msg) : ''}</div>
                </div>
                <div style="display:flex; align-items:center; gap:5px; flex-shrink:0">
                  <span data-g2b-badge="${prd}">${badgeHtmlFor(st)}</span>
                  ${isReady ? `
                    <button type="button" class="sym-btn ${modeCls}" data-g2b-share="${prd}" title="Share ${modeLabel}">${modeIcon}${GSTUI.ICONS.arrowUp}</button>
                    <button type="button" class="sym-btn ${modeCls}" data-g2b-save="${prd}" title="Save ${modeLabel}">${modeIcon}${GSTUI.ICONS.arrowDown}</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')
        : `<div style="padding:28px 14px; text-align:center; font-size:12.5px; color:var(--text-muted)">Tap <strong>Refresh</strong> to check available GSTR-2B periods for FY ${fyLbl}.</div>`;

      main.innerHTML = `
        <div class="client-detail-view" style="padding:12px">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px">
            <div style="display:flex; align-items:center; gap:6px; font-weight:800; font-size:15px; color:#a78bfa; white-space:nowrap">${modeIcon}<span>GSTR-2B · ${modeLabel}</span></div>
            <select id="g2b-ws-fy" class="input" style="max-width:120px; height:34px; font-weight:700; font-size:12px">
              ${fyOptions.map((y) => `<option value="${y}" ${y === activeFy ? 'selected' : ''}>FY ${y}-${String(y + 1).slice(-2)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm btn-primary" id="g2b-ws-refresh">Refresh</button>
          </div>

          <div class="card" style="padding:0; overflow-y:auto; max-height:58vh; margin-bottom:12px">
            ${rowsHtml}
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px">
            <button type="button" class="btn btn-primary" id="g2b-ws-multi" ${hasRefreshed && availableCount() > 1 ? '' : 'disabled'}>Multiple</button>
            <button type="button" class="btn btn-secondary" id="g2b-ws-back">Back</button>
          </div>
        </div>
      `;

      document.getElementById('g2b-ws-fy').onchange = (e) => {
        activeFy = Number(e.target.value);
        hasRefreshed = false;
        Object.keys(rowStatus).forEach((k) => delete rowStatus[k]);
        Object.keys(memPayloads).forEach((k) => delete memPayloads[k]);
        renderWs();
      };
      document.getElementById('g2b-ws-back').onclick = () => { activeMode = null; renderWs(); };

      const handleOne = async (prd, shareMode) => {
        try {
          const list = await fetchPeriodPayloads(prd, false);
          if (!list) { GSTUI.toast(`GSTR-2B ${prd}: Not Available`, 'warning', 2500); return; }
          let outName = '';
          if (activeMode === 'json') {
            if (list.length === 1) {
              outName = list[0].name;
              await exportText(outName, JSON.stringify(list[0].data, null, 4), 'application/json', shareMode);
            } else {
              outName = `GSTR2B_${tp.gstin}_${prd}_JSON.zip`;
              await exportZip(outName, list.map((x) => ({ path: x.name, data: JSON.stringify(x.data, null, 4) })), shareMode);
            }
          } else {
            outName = `GSTR2B_${tp.gstin}_${prd}.xls`;
            const xml = buildGstr2bExcelXml(list.map((x) => x.data), tp.gstin, prd);
            await exportText(outName, xml, 'application/vnd.ms-excel', shareMode);
          }
          GSTUI.toast(shareMode ? `Sharing ${outName}...` : `Saved to Download/GSTPulse/Saved/${outName}`, 'success', 2600);
        } catch (err) {
          GSTUI.toast((err && err.message) || 'Export failed.', 'error', 3000);
        }
      };

      main.querySelectorAll('[data-g2b-share]').forEach((b) => { b.onclick = () => handleOne(b.dataset.g2bShare, true); });
      main.querySelectorAll('[data-g2b-save]').forEach((b) => { b.onclick = () => handleOne(b.dataset.g2bSave, false); });

      document.getElementById('g2b-ws-refresh').onclick = async () => {
        const rb = document.getElementById('g2b-ws-refresh');
        if (rb) rb.disabled = true;
        hasRefreshed = true;
        renderWs();
        for (const m of months) {
          const calYr = GSTEngine.calendarYearFor(String(activeFy), m.num);
          const prd = `${m.key}${calYr}`;
          rowStatus[prd] = { state: 'loading', msg: 'Checking...' };
          updateRowInPlace(prd);
          try {
            const list = await fetchPeriodPayloads(prd, true);
            if (!list) {
              rowStatus[prd] = { state: 'na', msg: 'Not Available', cached: false };
            } else {
              rowStatus[prd] = { state: 'ready', msg: list.length > 1 ? `${list.length} files` : 'Available', cached: true };
            }
          } catch (e) {
            rowStatus[prd] = { state: 'err', msg: 'Login required' };
            updateRowInPlace(prd);
            GSTUI.toast((e && e.message) || 'Session expired.', 'warning', 3000);
            break;
          }
          updateRowInPlace(prd);
        }
        renderWs();
      };

      const multiBtn = document.getElementById('g2b-ws-multi');
      if (multiBtn) {
        multiBtn.onclick = () => {
          const avail = months.filter((m) => {
            const st = rowStatus[`${m.key}${GSTEngine.calendarYearFor(String(activeFy), m.num)}`];
            return st && st.state === 'ready';
          });
          const picked = new Set(avail.map((m) => `${m.key}${GSTEngine.calendarYearFor(String(activeFy), m.num)}`));
          const listHtml = avail.map((m) => {
            const calYr = GSTEngine.calendarYearFor(String(activeFy), m.num);
            const prd = `${m.key}${calYr}`;
            return `
              <label style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; border-bottom:1px solid var(--border); cursor:pointer; margin:0">
                <span style="display:flex; align-items:center; gap:8px; font-size:13px; font-weight:600">
                  <input type="checkbox" class="g2b-m-chk" data-prd="${prd}" checked style="width:16px; height:16px; accent-color:var(--primary)" />
                  ${GSTUI.esc(m.short)} ${calYr}
                </span>
                <span class="mono" style="font-size:10.5px; color:var(--text-muted)">${prd}</span>
              </label>
            `;
          }).join('');
          GSTUI.openSheet(
            `Multiple · ${modeLabel} · FY ${fyLbl}`,
            `
              <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; font-weight:700; margin:0 0 8px; cursor:pointer">
                <input type="checkbox" id="g2b-m-selall" checked style="width:16px; height:16px; accent-color:var(--primary)" />
                <span id="g2b-m-count">Select All (${picked.size}/${avail.length})</span>
              </label>
              <div style="max-height:34vh; overflow-y:auto; border:1px solid var(--border); border-radius:10px; margin-bottom:12px">${listHtml}</div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px">
                <button type="button" class="btn btn-primary" id="g2b-m-share-all">${modeIcon}${GSTUI.ICONS.arrowUp} Share All</button>
                <button type="button" class="btn btn-secondary" id="g2b-m-save-all">${modeIcon}${GSTUI.ICONS.arrowDown} Save All</button>
              </div>
              <button type="button" class="btn btn-secondary btn-full" id="g2b-m-close">Close</button>
            `
          );
          const syncState = () => {
            const c = document.getElementById('g2b-m-count');
            if (c) c.textContent = `Select All (${picked.size}/${avail.length})`;
            const sa = document.getElementById('g2b-m-selall');
            if (sa) sa.checked = avail.length > 0 && picked.size === avail.length;
            const dis = picked.size === 0;
            const b1 = document.getElementById('g2b-m-share-all'); if (b1) b1.disabled = dis;
            const b2 = document.getElementById('g2b-m-save-all'); if (b2) b2.disabled = dis;
          };
          document.getElementById('g2b-m-selall').onchange = (e) => {
            picked.clear();
            document.querySelectorAll('.g2b-m-chk').forEach((chk) => {
              chk.checked = e.target.checked;
              if (e.target.checked) picked.add(chk.dataset.prd);
            });
            syncState();
          };
          document.querySelectorAll('.g2b-m-chk').forEach((chk) => {
            chk.onchange = () => {
              if (chk.checked) picked.add(chk.dataset.prd); else picked.delete(chk.dataset.prd);
              syncState();
            };
          });
          const runBatch = async (shareMode) => {
            const entries = [];
            let count = 0;
            for (const prd of Array.from(picked)) {
              const list = await fetchPeriodPayloads(prd, false);
              if (!list) continue;
              count++;
              const folder = `FY_${fyLbl}/${prd}`;
              if (activeMode === 'json') {
                for (const item of list) entries.push({ path: `${folder}/${item.name}`, data: JSON.stringify(item.data, null, 4) });
              } else {
                const xml = buildGstr2bExcelXml(list.map((x) => x.data), tp.gstin, prd);
                entries.push({ path: `${folder}/GSTR2B_${tp.gstin}_${prd}.xls`, data: xml });
              }
            }
            if (!entries.length) { GSTUI.toast('No periods available.', 'warning', 2500); return; }
            const zipName = `GSTR2B_${tp.gstin}_FY_${fyLbl}_${activeMode.toUpperCase()}.zip`;
            await exportZip(zipName, entries, shareMode);
            GSTUI.toast(shareMode ? `Sharing ${zipName} (${count} periods)...` : `Saved to Download/GSTPulse/Saved/${zipName}`, 'success', 2800);
          };
          document.getElementById('g2b-m-share-all').onclick = async () => { await runBatch(true); };
          document.getElementById('g2b-m-save-all').onclick = async () => { await runBatch(false); };
          document.getElementById('g2b-m-close').onclick = () => GSTUI.closeSheet();
        };
      }
    };

    renderWs();
  }

  function openGstr2bSheet(tp, fy) {
    const fyNum = Number(fy || GSTConfig.getCurrentFY());
    const fyLbl = `${fyNum}-${String(fyNum + 1).slice(-2)}`;
    const months = GSTConfig.MONTHS_FY || [];
    const GSTR2B_LIMITS = {
      ITCREV_START_PRD: '092024',
      IMS_IMPG_LIVE_PRD: '102024',
      R3B_NEGLIAB_LIVEPRD: '012023',
      RTN_R3B_TBL3_NEGLIAB_LIVEPRD: '092024',
    };
    GSTUI.openSheet(
      `GSTR-2B · FY ${fyLbl}`,
      `
        <div class="field">
          <label for="g2b-rtnprd">Period (Single Download)</label>
          <select id="g2b-rtnprd" class="input">
            ${months
              .map((m) => {
                const calYr = GSTEngine.calendarYearFor(String(fyNum), m.num);
                const prd = `${m.key}${calYr}`;
                return `<option value="${prd}">${GSTUI.esc(m.short)} ${calYr} (${prd})</option>`;
              })
              .join('')}
          </select>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px">
          <button type="button" class="btn btn-primary" id="btn-g2b-json">Download JSON</button>
          <button type="button" class="btn btn-secondary" id="btn-g2b-excel">Download Excel</button>
        </div>
        <button type="button" class="btn btn-secondary btn-full" id="btn-g2b-zip">Download FY ZIP (Multiple Periods)</button>
      `
    );

    const saveJsonBlob = (obj, filename) => {
      const blob = new Blob([JSON.stringify(obj, null, 4)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    const jsonBtn = document.getElementById('btn-g2b-json');
    if (jsonBtn) {
      jsonBtn.onclick = async () => {
        const prd = (document.getElementById('g2b-rtnprd') || {}).value;
        if (!prd) return;
        jsonBtn.disabled = true;
        try {
          GSTUI.toast(`Fetching GSTR-2B ${prd}...`, 'info', 1600);
          const base = `https://gstr2b.gst.gov.in/gstr2b/auth/api/gstr2b/getjson?rtnprd=${encodeURIComponent(prd)}`;
          const res0 = await fetch(base, { credentials: 'include' });
          const first = await res0.json();
          if (first && Object.prototype.hasOwnProperty.call(first, 'status_cd') && String(first.status_cd) === '0') {
            GSTUI.toast((first.error && first.error.message) || 'GSTR-2B not ready for this period.', 'warning', 4500);
            return;
          }
          const d = (first && first.data) || {};
          const fc = Number(d.fc || 0);
          if (!fc) {
            saveJsonBlob(first, `returns_R2B_${tp.gstin}_${prd}.json`);
            GSTUI.toast(`Saved returns_R2B_${tp.gstin}_${prd}.json`, 'success');
          } else {
            saveJsonBlob(first, `returns_R2B_${tp.gstin}_${prd}_summary.json`);
            for (let fn = 1; fn < fc; fn++) {
              const r = await fetch(`${base}&fn=${fn}`, { credentials: 'include' });
              const part = await r.json();
              saveJsonBlob(part, `returns_R2B_${tp.gstin}_${prd}_${fn}.json`);
            }
            GSTUI.toast(`Saved GSTR-2B ${prd} (${fc} files).`, 'success');
          }
        } catch (err) {
          GSTUI.toast((err && err.message) || 'GSTR-2B download failed (check active portal session).', 'error');
        } finally {
          jsonBtn.disabled = false;
        }
      };
    }

    const excelBtn = document.getElementById('btn-g2b-excel');
    if (excelBtn) {
      excelBtn.onclick = () => {
        const prd = (document.getElementById('g2b-rtnprd') || {}).value;
        GSTUI.toast(`GSTR-2B ${prd} Excel export queued (use active portal session).`, 'info', 2200);
      };
    }

    const zipBtn = document.getElementById('btn-g2b-zip');
    if (zipBtn) {
      zipBtn.onclick = () => {
        GSTUI.toast(`GSTR-2B FY ${fyLbl} batch ZIP queued (use active portal session).`, 'info', 2200);
      };
    }
  }

  function openNotifyConfigSheet() {
    const notifyEnabled = Boolean(AppState.settings && AppState.settings.dueNotifyEnabled);
    const notifyTime = String((AppState.settings && AppState.settings.dueNotifyTime) || '09:30');
    const notifyDaysRaw = parseInt(String((AppState.settings && AppState.settings.dueNotifyDaysBefore) ?? 2), 10);
    const notifyDays = Number.isFinite(notifyDaysRaw) ? Math.min(15, Math.max(0, notifyDaysRaw)) : 2;

    GSTUI.openSheet(
      'Due Date Alerts (Pro)',
      `
        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 12px; line-height:1.45">
          Sends system notifications outside the app <strong>${notifyDays === 0 ? 'on the due date only' : `${notifyDays} day${notifyDays === 1 ? '' : 's'} before`}</strong>${notifyDays === 0 ? '' : ' and on the <strong>last due date</strong>'} for unfiled returns enabled inside each client's Profile.
        </p>

        <div class="field">
          <label for="sheet-notify-days">Advance Reminder (Days Before Due Date)</label>
          <div class="input-row">
            <input type="number" class="input mono" id="sheet-notify-days" min="0" max="15" value="${notifyDays}" />
            ${[0, 1, 2, 3, 5]
              .map(
                (n) =>
                  `<button type="button" class="preset-chip ${notifyDays === n ? 'active' : ''}" data-sheet-notify-days="${n}">${n === 0 ? 'Off' : `${n}d`}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="field">
          <label for="sheet-notify-time">Daily Reminder Time</label>
          <div class="input-row">
            <input type="time" class="input mono" id="sheet-notify-time" value="${GSTUI.esc(notifyTime)}" />
            ${['09:00', '09:30', '18:00', '20:00']
              .map(
                (t) =>
                  `<button type="button" class="preset-chip ${notifyTime === t ? 'active' : ''}" data-sheet-notify-preset="${t}">${t}</button>`
              )
              .join('')}
          </div>
        </div>

        <button type="button" class="btn btn-primary btn-full" id="btn-sheet-notify-done">Done</button>
      `
    );

    const daysInput = document.getElementById('sheet-notify-days');
    const applyNotifyDays = async (rawVal) => {
      const parsed = parseInt(String(rawVal ?? 2), 10);
      const val = Number.isFinite(parsed) ? Math.min(15, Math.max(0, parsed)) : 2;
      if (daysInput) daysInput.value = String(val);
      document.querySelectorAll('[data-sheet-notify-days]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.sheetNotifyDays) === val);
      });
      await GSTDB.saveSetting('dueNotifyDaysBefore', val);
      AppState.settings.dueNotifyDaysBefore = val;
      await scheduleAllDueNotifications();
      render();
      GSTUI.toast(
        val === 0
          ? 'Advance reminder off (due date alert only).'
          : `Advance reminder set to ${val} day${val === 1 ? '' : 's'} before due date.`,
        'info',
        1600
      );
    };
    if (daysInput) {
      daysInput.onchange = () => applyNotifyDays(daysInput.value);
    }
    document.querySelectorAll('[data-sheet-notify-days]').forEach((btn) => {
      btn.onclick = () => applyNotifyDays(btn.dataset.sheetNotifyDays);
    });

    const timeInput = document.getElementById('sheet-notify-time');
    if (timeInput) {
      timeInput.onchange = async () => {
        const val = timeInput.value || '09:30';
        await GSTDB.saveSetting('dueNotifyTime', val);
        AppState.settings.dueNotifyTime = val;
        document.querySelectorAll('[data-sheet-notify-preset]').forEach((b) => b.classList.toggle('active', b.dataset.sheetNotifyPreset === val));
        if (notifyEnabled) await scheduleAllDueNotifications();
        render();
      };
    }

    document.querySelectorAll('[data-sheet-notify-preset]').forEach((btn) => {
      btn.onclick = async () => {
        const val = String(btn.dataset.sheetNotifyPreset || '09:30');
        await GSTDB.saveSetting('dueNotifyTime', val);
        AppState.settings.dueNotifyTime = val;
        if (timeInput) timeInput.value = val;
        document.querySelectorAll('[data-sheet-notify-preset]').forEach((b) => b.classList.toggle('active', b.dataset.sheetNotifyPreset === val));
        if (notifyEnabled) await scheduleAllDueNotifications();
        render();
      };
    });

    document.getElementById('btn-sheet-notify-done').onclick = () => GSTUI.closeSheet();
  }

  async function scheduleAllDueNotifications() {
    if (!global.GSTVault || typeof GSTVault.syncDueNotifications !== 'function') return;
    const enabled = Boolean(AppState.settings && AppState.settings.dueNotifyEnabled);
    const isPro = Boolean(global.GSTPremiumLicense && GSTPremiumLicense.isFyUnlocked(GSTConfig.getCurrentFY()));
    if (!enabled || !isPro) {
      await GSTVault.syncDueNotifications(false, []);
      return;
    }

    const timeStr = String((AppState.settings && AppState.settings.dueNotifyTime) || '09:30');
    const parts = timeStr.split(':');
    const hour = Math.min(23, Math.max(0, parseInt(parts[0], 10) || 9));
    const minute = Math.min(59, Math.max(0, parseInt(parts[1], 10) || 30));

    const defPeriod = GSTConfig.getDefaultPeriod();
    const returns = await GSTDB.getReturnsForFY(defPeriod.fy);
    const prefsMap = await GSTDB.getFilingPrefsForFY(defPeriod.fy);
    const retIndex = GSTEngine.indexReturns(returns);

    const byDueDate = new Map();
    for (const tp of AppState.taxpayers) {
      if (String(tp.status || '').toLowerCase() === 'cancelled') continue;
      const ev = GSTEngine.evaluateTaxpayerPeriod(tp, defPeriod.fy, defPeriod.monthKey, prefsMap[tp.gstin], retIndex);
      if (ev.overall === 'NA' || ev.overall === 'FILED') continue;
      const enabledTypes = getClientEnabledNotifyReturns(tp);

      for (const item of ev.items) {
        if (item.state === 'FILED' || item.state === 'NA') continue;
        const rCode = String(item.returnType || '').toUpperCase();
        if (!enabledTypes.has(rCode)) continue;
        if (!item.dueDate) continue;

        if (!byDueDate.has(item.dueDate)) {
          byDueDate.set(item.dueDate, []);
        }
        byDueDate.get(item.dueDate).push({
          client: tp.alias || tp.tradeName || tp.gstin,
          returnType: rCode,
          periodLabel: item.periodLabel,
        });
      }
    }

    const alarmItems = [];
    let seqId = 7100;
    const now = Date.now();

    for (const [dueIso, entries] of byDueDate.entries()) {
      const m = dueIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) continue;
      const y = Number(m[1]);
      const mo = Number(m[2]) - 1;
      const d = Number(m[3]);

      const typesList = Array.from(new Set(entries.map((e) => e.returnType))).join(', ');
      const sampleNames = entries.slice(0, 3).map((e) => e.client).join(', ');
      const moreCount = entries.length > 3 ? ` +${entries.length - 3} more` : '';
      const daysBeforeRaw = parseInt(String((AppState.settings && AppState.settings.dueNotifyDaysBefore) ?? 2), 10);
      const daysBefore = Number.isFinite(daysBeforeRaw) ? Math.min(15, Math.max(0, daysBeforeRaw)) : 2;
      const dueShort = GSTEngine.formatShortDate(dueIso);

      if (daysBefore > 0) {
        const advDate = new Date(y, mo, d - daysBefore, hour, minute, 0, 0);
        if (advDate.getTime() > now + 5000) {
          const dayLbl = daysBefore === 1 ? '1 Day' : `${daysBefore} Days`;
          alarmItems.push({
            id: seqId++,
            triggerAtMs: advDate.getTime(),
            title: `GST Due in ${dayLbl} · ${entries.length} Pending (${typesList})`,
            body: `Due ${dueShort}: ${sampleNames}${moreCount}`,
          });
        }
      }

      const dueDateObj = new Date(y, mo, d, hour, minute, 0, 0);
      if (dueDateObj.getTime() > now + 5000) {
        alarmItems.push({
          id: seqId++,
          triggerAtMs: dueDateObj.getTime(),
          title: `Last Date Today · ${entries.length} GST Return(s) Due (${typesList})`,
          body: `Due today (${dueShort}): ${sampleNames}${moreCount}`,
        });
      }
    }

    await GSTVault.syncDueNotifications(true, alarmItems);
  }

  let bgStaleSyncInFlight = false;
  async function runBackgroundStaleSyncIfNeeded() {
    if (bgStaleSyncInFlight || GSTSync.state.running) return;
    const hours = Number((AppState.settings && AppState.settings.bgSyncHours) ?? 24);
    if (!hours || hours <= 0) return;
    if (GSTHttp.resolveEffectiveMode(AppState.settings) === 'demo') return;

    const lastFull = Number((AppState.settings && AppState.settings.lastFullAutoSyncAt) || 0);
    const staleMs = hours * 60 * 60 * 1000;
    if (lastFull > 0 && Date.now() - lastFull < staleMs) return;

    const defPeriod = GSTConfig.getDefaultPeriod();
    const candidates = AppState.taxpayers.filter((tp) => {
      if (String(tp.status || '').toLowerCase() === 'cancelled') return false;
      const ev = GSTEngine.evaluateTaxpayerPeriod(
        tp,
        defPeriod.fy,
        defPeriod.monthKey,
        AppState.prefsMap[tp.gstin],
        AppState.retIndex
      );
      if (!ev.applicable || ev.overall === 'FILED' || ev.overall === 'NA') return false;
      const lastTpSync = tp.lastSynced ? Date.parse(tp.lastSynced) || 0 : 0;
      return Date.now() - lastTpSync >= staleMs;
    });

    if (candidates.length === 0) {
      await GSTDB.saveSetting('lastFullAutoSyncAt', Date.now());
      AppState.settings.lastFullAutoSyncAt = Date.now();
      return;
    }

    bgStaleSyncInFlight = true;
    try {
      await GSTSync.syncTaxpayersBatch(candidates, defPeriod.fy, AppState.settings, () => {});
      const now = Date.now();
      await GSTDB.saveSetting('lastFullAutoSyncAt', now);
      AppState.settings.lastFullAutoSyncAt = now;
      await loadData();
      await scheduleAllDueNotifications();
      if (AppState.tab === 'tracker' || AppState.tab === 'matrix') {
        render();
      }
    } catch {
      // Silent background sync
    } finally {
      bgStaleSyncInFlight = false;
    }
  }

  async function boot() {
    await GSTHttp.initNativeChrome();
    setupNavigationAndHardwareBack();
    try {
      await loadData();
      if (global.GSTPremiumLicense) {
        await GSTPremiumLicense.refreshStatus();
        if (!GSTPremiumLicense.getStatus().active) {
          await GSTPremiumLicense.tryRecoverLicenseFromPhoneFolder();
        }
      }
      await GSTHttp.applyThemeChrome(AppState.settings.themeMode || 'system');
      if (typeof window !== 'undefined' && window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSysThemeChange = () => {
          if ((AppState.settings.themeMode || 'system') === 'system') {
            GSTHttp.applyThemeChrome('system');
          }
        };
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSysThemeChange);
        else if (typeof mq.addListener === 'function') mq.addListener(onSysThemeChange);
      }
      const lastGstin = GSTVault.getLastSessionGstin();
      await ensureValidPortalSession(lastGstin);
    } catch (err) {
      console.error('Boot loadData error:', err);
      GSTUI.toast(err.message || 'Database initialization warning', 'error', 4000);
    }
    render();

    // Sync persisted phone backup folder status & wire on-change auto-backup hook
    GSTDB.setDataChangeListener(() => scheduleOnChangeAutoBackup());
    GSTVault.getPhoneBackupStatus()
      .then(async (st) => {
        if (st && st.hasFolder && st.folderName && st.folderName !== AppState.settings.phoneBackupFolderName) {
          await GSTDB.saveSetting('phoneBackupFolderName', st.folderName);
          AppState.settings.phoneBackupFolderName = st.folderName;
          if (AppState.tab === 'settings') render();
        }
        await runScheduledAutoBackup();
      })
      .catch(() => {});

    // Schedule Pro Due Date notifications & run silent background stale sync
    scheduleAllDueNotifications().catch(() => {});
    setTimeout(() => runBackgroundStaleSyncIfNeeded(), 3500);

    // Offer quick backup restore on fresh install / empty database
    promptReinstallRestoreIfEmpty();

    // Fetch live GSTN Important Dates (/fomessage/impdts) in background and re-evaluate due dates
    GSTApi.fetchImportantDates(AppState.settings)
      .then(async (impList) => {
        if (Array.isArray(impList) && impList.length > 0) {
          await GSTDB.saveSetting('cachedImpdts', impList);
          AppState.settings.cachedImpdts = impList;
          GSTEngine.setImportantDates(impList);
          await loadData();
          render();
        }
      })
      .catch(() => {});

    // Check GitHub Releases (expertca/GSTPulse) for newer APK versions in background on launch & resume
    const runBgUpdateCheck = () => {
      if (global.GSTUpdater) {
        GSTUpdater.checkForUpdates(AppState.settings, { manual: false }).catch(() => {});
      }
    };

    runBgUpdateCheck();

    const plugins = GSTHttp.getPlugins();
    if (GSTHttp.isNativeCapacitor() && plugins.App && typeof plugins.App.addListener === 'function') {
      plugins.App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          runBgUpdateCheck();
          runScheduledAutoBackup();
          runBackgroundStaleSyncIfNeeded();
        }
      });
    } else if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          runBgUpdateCheck();
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
