(function (global) {
  'use strict';

  const ICONS = {
    refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
    plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    copy: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    close: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    chevLeft: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    chevRight: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    sort: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="16" y2="6"/><line x1="4" y1="12" x2="13" y2="12"/><line x1="4" y1="18" x2="10" y2="18"/><polyline points="15 15 18 18 21 15"/><line x1="18" y1="10" x2="18" y2="18"/></svg>`,
    arrowLeft: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
    chevDown: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    upload: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
    checkSquare: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    checkCircle: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    alert: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    key: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>',
    lock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    globe: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
    eye: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    fileJson: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5.5 2H14l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 21V3.5A1.5 1.5 0 0 1 5.5 2z" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2" stroke-linejoin="round"/><path d="M14 2v4a1 1 0 0 0 1 1h4z" fill="#cbd5e1"/><rect x="2" y="10.5" width="20" height="8" rx="1.8" fill="#2563eb"/><text x="12" y="16.4" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="5.8" font-weight="800" fill="#ffffff" letter-spacing="0.2">JSON</text></svg>',
    fileExcel: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5.5 2H14l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 21V3.5A1.5 1.5 0 0 1 5.5 2z" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2" stroke-linejoin="round"/><path d="M14 2v4a1 1 0 0 0 1 1h4z" fill="#cbd5e1"/><path d="M13.5 11.2h4M13.5 14.2h4M13.5 17.2h4M15.8 9.8v8.6" stroke="#86efac" stroke-width="1" stroke-linecap="round"/><rect x="2" y="9" width="11.5" height="11.5" rx="2" fill="#16a34a"/><path d="M5 12l5.5 5.5M10.5 12L5 17.5" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/></svg>',
    filePdf: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5.5 2H14l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 21V3.5A1.5 1.5 0 0 1 5.5 2z" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2" stroke-linejoin="round"/><path d="M14 2v4a1 1 0 0 0 1 1h4z" fill="#cbd5e1"/><rect x="2.5" y="10.5" width="19" height="8" rx="1.8" fill="#dc2626"/><text x="12" y="16.5" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="6.1" font-weight="800" fill="#ffffff" letter-spacing="0.4">PDF</text></svg>',
    share: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>',
    arrowUp: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
    arrowDown: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>',
  };

  // Space- and punctuation-insensitive search helper:
  // e.g. "ab" matches "cba ba", "sm" matches "S M Traders", multi-word tokens AND together.
  function matchesSearch(haystack, query) {
    const qRaw = String(query || '').trim().toLowerCase();
    if (!qRaw) return true;
    const hRaw = String(haystack || '').toLowerCase();
    if (hRaw.includes(qRaw)) return true;
    const strip = (s) => s.replace(/[\s./\-_,]+/g, '');
    const qClean = strip(qRaw);
    const hClean = strip(hRaw);
    if (qClean && hClean.includes(qClean)) return true;
    const tokens = qRaw.split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      return tokens.every((tok) => {
        const tc = strip(tok);
        return hRaw.includes(tok) || (tc && hClean.includes(tc));
      });
    }
    return false;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(val) {
    const num = Number(val || 0);
    return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }

  function toast(message, type = 'info', duration = 2800) {
    const wrap = document.getElementById('toast-wrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-text';
    msgSpan.textContent = message;
    el.appendChild(msgSpan);
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  function confirmDialog({ title, message, confirmText = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      const root = document.getElementById('dialog-root');
      root.innerHTML = `
        <div class="dialog-backdrop" id="active-dialog">
          <div class="dialog" role="alertdialog" aria-modal="true">
            <h3>${esc(title)}</h3>
            <p>${esc(message)}</p>
            <div class="dialog-actions">
              <button type="button" class="btn btn-sm" id="dlg-cancel">Cancel</button>
              <button type="button" class="btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}" id="dlg-ok">${esc(confirmText)}</button>
            </div>
          </div>
        </div>
      `;
      const cleanup = (val) => {
        root.innerHTML = '';
        resolve(val);
      };
      document.getElementById('dlg-cancel').onclick = () => cleanup(false);
      document.getElementById('dlg-ok').onclick = () => cleanup(true);
      document.getElementById('active-dialog').onclick = (e) => {
        if (e.target.id === 'active-dialog') cleanup(false);
      };
    });
  }

  function openSheet(title, bodyHtml, options = {}) {
    const fullCls = options && options.fullScreen ? 'sheet-full' : '';
    const root = document.getElementById('sheet-root');
    root.innerHTML = `
      <div class="sheet-backdrop" id="sheet-backdrop">
        <div class="sheet ${fullCls}" role="dialog" aria-modal="true">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h2 class="sheet-title">${esc(title)}</h2>
            <button type="button" class="hdr-btn icon-only" id="sheet-close-btn" aria-label="Close">${ICONS.close}</button>
          </div>
          <div class="sheet-body" id="sheet-body">${bodyHtml}</div>
        </div>
      </div>
    `;
    document.getElementById('sheet-close-btn').onclick = closeSheet;
    document.getElementById('sheet-backdrop').onclick = (e) => {
      if (e.target.id === 'sheet-backdrop') closeSheet();
    };
  }

  function closeSheet() {
    const root = document.getElementById('sheet-root');
    if (root) root.innerHTML = '';
  }

  function hasOpenModal() {
    const s = document.getElementById('sheet-root');
    const d = document.getElementById('dialog-root');
    return Boolean((s && s.innerHTML.trim()) || (d && d.innerHTML.trim()));
  }

  function closeTopModal() {
    const d = document.getElementById('dialog-root');
    if (d && d.innerHTML.trim()) {
      d.innerHTML = '';
      return true;
    }
    const s = document.getElementById('sheet-root');
    if (s && s.innerHTML.trim()) {
      s.innerHTML = '';
      return true;
    }
    return false;
  }

  function renderSyncBanner(progress) {
    const el = document.getElementById('sync-banner');
    if (!el) return;
    if (!progress || !progress.running) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const pct = progress.total ? Math.round((progress.completed / progress.total) * 100) : 0;
    el.innerHTML = `
      <div class="sync-banner-row">
        <div class="sync-banner-text">
          <span class="spin" style="display:inline-flex">${ICONS.refresh}</span>
          <span>${esc(progress.label)}</span>
        </div>
        <button type="button" class="sync-cancel-btn" id="btn-cancel-sync">Stop</button>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
    `;
    document.getElementById('btn-cancel-sync').onclick = () => GSTSync.cancel();
  }

  function renderTrackerView(ctx) {
    const {
      fy,
      monthKey,
      evaluations,
      annualEvaluations = [],
      kpis,
      kpiFilter,
      typeFilter,
      formFilter = 'ALL',
      search,
      sortBy,
      selectMode,
      selectedGstins,
      activeSession,
      settings,
    } = ctx;

    const RETURN_SHORT = {
      GSTR1: 'R1',
      GSTR3B: 'R3B',
      CMP08: 'CMP08',
      GSTR7: 'R7',
      GSTR9: 'R9',
      GSTR9C: 'R9C',
      GSTR4: 'R4',
    };

    const isProActive = Boolean(global.GSTPremiumLicense && typeof GSTPremiumLicense.isFyUnlocked === 'function' && GSTPremiumLicense.isFyUnlocked(GSTConfig.getCurrentFY()));
    const snoozedUntil = Number((settings && settings.reminderSnoozedUntil) || 0);
    const reminder = !isProActive && Date.now() > snoozedUntil ? GSTEngine.computeSmartReminder(evaluations) : null;
    const reminderHtml = reminder
      ? `
        <div class="reminder-card">
          <div class="reminder-top">
            <div>
              <div class="reminder-title">${ICONS.alert}
                <span>
                  ${reminder.overdueClients > 0 ? `${reminder.overdueClients} Overdue` : ''}
                  ${reminder.overdueClients > 0 && reminder.dueSoonClients > 0 ? ' · ' : ''}
                  ${reminder.dueSoonClients > 0 ? `${reminder.dueSoonClients} Due Soon` : ''}
                </span>
              </div>
              <div class="reminder-desc">
                ${reminder.dueTypes.join(', ')}${reminder.earliestDue ? ` · Earliest due ${GSTEngine.formatShortDate(reminder.earliestDue)}` : ''}
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-primary" style="height:28px; padding:0 10px; font-size:11px" data-action="set-kpi" data-val="${reminder.overdueClients > 0 ? 'OVERDUE' : 'PENDING'}">
              View Due
            </button>
          </div>
          <div class="reminder-actions">
            <span class="snooze-group">Hide for:
              <button type="button" class="snooze-btn" data-action="snooze-reminder" data-days="1">1d</button>
              <button type="button" class="snooze-btn" data-action="snooze-reminder" data-days="3">3d</button>
              <button type="button" class="snooze-btn" data-action="snooze-reminder" data-days="7">7d</button>
            </span>
          </div>
        </div>
      `
      : '';

    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const mMeta = GSTEngine.getMonthMeta(monthKey);
    const mYear = GSTEngine.calendarYearFor(fy, mMeta.num);

    const isAnnualMode = typeFilter === 'ANNUAL';
    const sourceList = isAnnualMode ? annualEvaluations : evaluations;

    const isNonQEndMonth = mMeta.key !== mMeta.qEndMonth;
    const filtered = sourceList.filter((ev) => {
      const tp = ev.taxpayer;
      const effType = ev.effectiveGstType || tp.gstType;
      if (!isAnnualMode) {
        if (isNonQEndMonth && effType === 'COMPOSITION' && !ev.applicable) {
          if (typeFilter === 'COMPOSITION' || !search) return false;
        }
        if (kpiFilter === 'FILED' && ev.overall !== 'FILED') return false;
        if (kpiFilter === 'PENDING' && !(ev.hasPending || ev.overall === 'PENDING')) return false;
        if (kpiFilter === 'OVERDUE' && !(ev.hasOverdue || ev.overall === 'OVERDUE')) return false;
        if (typeFilter !== 'ALL' && effType !== typeFilter) return false;
      } else {
        if (tp.gstType === 'TDS') return false;
      }
      if (search) {
        const q = search.toLowerCase();
        const cName = (tp.contacted && tp.contacted.name) || '';
        const cMob = (tp.contacted && tp.contacted.mobNum) || '';
        const cMail = (tp.contacted && tp.contacted.email) || '';
        const hay = `${tp.tradeName} ${tp.legalName} ${tp.alias || ''} ${tp.gstin} ${cName} ${cMob} ${cMail} ${tp.constitution || ''}`;
        if (!matchesSearch(hay, q)) return false;
      }
      return true;
    });

    const activeSort = sortBy || 'az';
    const URGENCY_RANK = { OVERDUE: 0, PENDING: 1, FILED: 2, ANNUAL: 2, NA: 3 };
    const sorted = [...filtered].sort((a, b) => {
      if (activeSort === 'urgent') {
        const ra = URGENCY_RANK[a.overall] ?? 3;
        const rb = URGENCY_RANK[b.overall] ?? 3;
        if (ra !== rb) return ra - rb;
      } else if (activeSort === 'recent') {
        const ta = a.taxpayer.lastSynced || '';
        const tb = b.taxpayer.lastSynced || '';
        if (ta !== tb) return tb.localeCompare(ta);
      }
      const na = a.taxpayer.alias || a.taxpayer.tradeName || '';
      const nb = b.taxpayer.alias || b.taxpayer.tradeName || '';
      return na.localeCompare(nb);
    });

    const qEndMeta = GSTEngine.getMonthMeta(mMeta.qEndMonth);
    const qEndYear = GSTEngine.calendarYearFor(fy, qEndMeta.num);
    const showCompJumpEmpty = !isAnnualMode && typeFilter === 'COMPOSITION' && isNonQEndMonth && sorted.length === 0;
    const cardsHtml =
      sorted.length === 0
        ? showCompJumpEmpty
          ? `<div class="empty-state">
              <h3>No CMP-08 Due for ${esc(mMeta.name)} ${mYear}</h3>
              <p>Composition returns (CMP-08) are filed quarterly and shown on quarter-end months (${esc(qEndMeta.name)} ${qEndYear} for ${esc(mMeta.quarter)}).</p>
              <button type="button" class="btn btn-primary btn-sm" style="margin-top:10px" data-action="jump-month" data-val="${esc(mMeta.qEndMonth)}">
                Jump to ${esc(qEndMeta.short)} ${qEndYear} (${esc(mMeta.quarter)})
              </button>
            </div>`
          : `<div class="empty-state">
              <h3>${evaluations.length === 0 ? 'No GSTINs Added Yet' : 'No Matching Clients'}</h3>
              <p>${evaluations.length === 0 ? 'Tap + Add GSTIN to fetch live taxpayer details or quick-add a client.' : 'Adjust your search, KPI filter, or GST type filter.'}</p>
            </div>`
        : sorted
            .map((ev) => {
              const tp = ev.taxpayer;
              const isSel = selectedGstins.has(tp.gstin);
              const isCancelled = String(tp.status || '').toLowerCase().includes('cancel') || Boolean(tp.cancelledOn);
              const isSessionActive = activeSession && activeSession.gstin === tp.gstin;
              const badgeClass =
                tp.gstType === 'COMPOSITION'
                  ? 'type-composition'
                  : tp.gstType === 'TDS'
                  ? 'type-tds'
                  : 'type-regular';

              let credBadge = '';
              if (tp.portalUsername) {
                if (isSessionActive) {
                  credBadge = `<span class="key-only-badge ok" title="Logged in">${ICONS.key}</span>`;
                } else if (tp.credStatus === 'WRONG_PASSWORD') {
                  credBadge = `<span class="key-only-badge bad" title="Wrong password">${ICONS.key}</span>`;
                } else if (tp.credStatus === 'EXPIRED') {
                  credBadge = `<span class="key-only-badge exp" title="Password expired">${ICONS.key}</span>`;
                } else {
                  credBadge = `<span class="key-only-badge" title="Portal login saved">${ICONS.key}</span>`;
                }
              }

              const displayItems =
                !isAnnualMode && typeFilter === 'REGULAR' && (formFilter === 'GSTR1' || formFilter === 'GSTR3B')
                  ? ev.items.filter((x) => x.returnType === formFilter)
                  : ev.items;
              const pillsHtml = displayItems
                .map((item) => {
                  const shortCode = RETURN_SHORT[item.returnType] || item.returnType;
                  const qTag = item.freq === 'Q' ? `<span class="ret-pill-qtag">(${esc(item.periodKey)})</span>` : '';

                  if (item.state === 'FILED') {
                    return `
                      <div class="ret-pill status-filed">
                        <span class="ret-pill-left">${esc(shortCode)}${qTag}</span>
                        <span class="ret-pill-right">${ICONS.checkCircle} ${esc(item.dof || 'Filed')}</span>
                      </div>
                    `;
                  }
                  if (item.state === 'OVERDUE') {
                    return `
                      <div class="ret-pill status-overdue">
                        <span class="ret-pill-left">${esc(shortCode)}${qTag}</span>
                        <span class="ret-pill-right">${ICONS.alert} ${esc(GSTEngine.formatShortDate(item.dueDate))}</span>
                      </div>
                    `;
                  }
                  if (item.state === 'PENDING') {
                    return `
                      <div class="ret-pill status-pending">
                        <span class="ret-pill-left">${esc(shortCode)}${qTag}</span>
                        <span class="ret-pill-right">${ICONS.clock} ${esc(GSTEngine.formatShortDate(item.dueDate))}</span>
                      </div>
                    `;
                  }
                  if (item.state === 'NOT_FILED') {
                    return `
                      <div class="ret-pill status-notdue">
                        <span class="ret-pill-left">${esc(shortCode)}</span>
                        <span class="ret-pill-right">${ICONS.clock} ${esc(item.reason || 'Not Filed')}</span>
                      </div>
                    `;
                  }
                  if (item.state === 'NOT_DUE') {
                    return `
                      <div class="ret-pill status-notdue">
                        <span class="ret-pill-left">${esc(shortCode)}${qTag}</span>
                        <span class="ret-pill-right">${ICONS.clock} ${esc(item.dueDate ? GSTEngine.formatShortDate(item.dueDate) : 'Not Due')}</span>
                      </div>
                    `;
                  }
                  return `
                    <div class="ret-pill status-na">
                      <span class="ret-pill-left">${esc(shortCode)}</span>
                      <span class="ret-pill-right">${esc(item.reason || 'N/A')}</span>
                    </div>
                  `;
                })
                .join('');

              const displayTitle = tp.alias || tp.tradeName;
              const isSpacious = false;
              const subName = '';

              return `
                <article class="card ${isSel ? 'selected' : ''} ${isCancelled ? 'inactive-card' : ''}" data-action="open-client" data-gstin="${esc(tp.gstin)}">
                  <div class="card-top">
                    <div class="card-left">
                      ${selectMode ? `<input type="checkbox" class="select-check" ${isSel ? 'checked' : ''} data-action="toggle-select-gstin" data-gstin="${esc(tp.gstin)}" />` : ''}
                      <div class="card-title-wrap">
                        <div class="card-title-line">
                          <div class="card-title">${esc(displayTitle)}</div>
                          ${credBadge}
                        </div>
                        ${subName}
                        <div class="gstin-row">
                          <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${esc(tp.gstin)}">
                            ${esc(tp.gstin)} ${ICONS.copy}
                          </button>
                          <span class="type-badge ${badgeClass}">${esc(tp.gstType)}</span>
                          ${tp.einvoice ? '<span class="type-badge type-einvoice">e-Inv</span>' : ''}
                          ${isCancelled ? '<span class="type-badge type-cancelled">Cancelled</span>' : ''}
                        </div>
                      </div>
                    </div>
                    ${
                      !selectMode
                        ? `<button type="button" class="mini-sync-btn" data-action="sync-one-gstin" data-gstin="${esc(tp.gstin)}" aria-label="Sync ${esc(displayTitle)}">
                            ${ICONS.refresh}
                          </button>`
                        : ''
                    }
                  </div>

                  <div class="return-grid">${pillsHtml}</div>

                  ${tp.lastError ? `<div class="card-err-line">${esc(tp.lastError)}</div>` : ''}
                </article>
              `;
            })
            .join('');

    const sortMeta =
      activeSort === 'urgent'
        ? { label: 'Urgent', cls: 'urgent' }
        : activeSort === 'recent'
        ? { label: 'Recent', cls: 'recent' }
        : { label: 'A–Z', cls: '' };

    return `
      <div class="period-bar">
        <div class="period-bar-top-row">
          <button type="button" class="picker-btn" data-action="pick-fy">
            <span>FY ${esc(fyLabel)}</span>
            ${ICONS.chevDown}
          </button>
          <div class="period-nav-group">
            <button type="button" class="step-btn" id="btn-prev-month" aria-label="Previous period">${ICONS.chevLeft}</button>
            <button type="button" class="picker-btn grow" data-action="pick-month">
              <span>${esc(mMeta.name)} ${mYear} (${esc(mMeta.quarter)})</span>
              ${ICONS.chevDown}
            </button>
            <button type="button" class="step-btn" id="btn-next-month" aria-label="Next period">${ICONS.chevRight}</button>
          </div>
        </div>

        <div class="tracker-search-row">
          <div class="search-box">
            ${ICONS.search}
            <input type="search" class="search-input" id="tracker-search" placeholder="Search name or GSTIN..." value="${esc(search)}" />
            ${search ? `<button type="button" class="search-clear" data-action="clear-tracker-search">${ICONS.close}</button>` : ''}
          </div>
          <button type="button" class="sort-pill-btn ${sortMeta.cls}" data-action="cycle-tracker-sort" title="Change sort order">
            ${ICONS.sort} ${sortMeta.label}
          </button>
        </div>

        <div class="chip-row">
          <button type="button" class="chip ${typeFilter === 'ALL' ? 'active' : ''}" data-action="set-type-filter" data-val="ALL">All</button>
          <button type="button" class="chip ${typeFilter === 'REGULAR' ? 'active' : ''}" data-action="set-type-filter" data-val="REGULAR">Reg</button>
          ${
            typeFilter === 'REGULAR'
              ? `${[['GSTR1', 'R1'], ['GSTR3B', '3B']]
                  .map(
                    ([fVal, fLbl]) =>
                      `<button type="button" class="chip ${formFilter === fVal ? 'active' : ''}" data-action="set-form-filter" data-val="${fVal}">${fLbl}</button>`
                  )
                  .join('')}`
              : ''
          }
          <button type="button" class="chip ${typeFilter === 'COMPOSITION' ? 'active' : ''}" data-action="set-type-filter" data-val="COMPOSITION">Cmp</button>
          <button type="button" class="chip ${typeFilter === 'TDS' ? 'active' : ''}" data-action="set-type-filter" data-val="TDS">TDS</button>
          <button type="button" class="chip ${isAnnualMode ? 'active' : ''}" data-action="set-type-filter" data-val="ANNUAL">Annual</button>
        </div>

        <div class="kpi-grid slim">
          <button type="button" class="kpi-card ${kpiFilter === 'ALL' ? 'active' : ''}" data-action="set-kpi" data-val="ALL">
            <span class="kpi-val tabular">${kpis.all}</span>
            <span class="kpi-label">Clients</span>
          </button>
          <button type="button" class="kpi-card kpi-filed ${kpiFilter === 'FILED' ? 'active' : ''}" data-action="set-kpi" data-val="FILED">
            <span class="kpi-val filed tabular">${kpis.filed}</span>
            <span class="kpi-label">Filed</span>
          </button>
          <button type="button" class="kpi-card kpi-pending ${kpiFilter === 'PENDING' ? 'active' : ''}" data-action="set-kpi" data-val="PENDING">
            <span class="kpi-val pending tabular">${kpis.pending}</span>
            <span class="kpi-label">Pending</span>
          </button>
          <button type="button" class="kpi-card kpi-overdue ${kpiFilter === 'OVERDUE' ? 'active' : ''}" data-action="set-kpi" data-val="OVERDUE">
            <span class="kpi-val overdue tabular">${kpis.overdue}</span>
            <span class="kpi-label">Overdue</span>
          </button>
        </div>
      </div>

      <div class="view-container">
        ${reminderHtml}
        <div class="card-list">${cardsHtml}</div>
      </div>
    `;
  }

  function renderClientsView(ctx) {
    const {
      taxpayers = [],
      clientsFilter = 'ALL',
      clientsSearch = '',
      activeSession = null,
    } = ctx || {};

    const regTypeLabel = (t) => {
      if (t === 'COMPOSITION') return 'Composition';
      if (t === 'TDS') return 'TDS';
      return 'Regular';
    };

    const regBadgeClass = (t) => {
      if (t === 'COMPOSITION') return 'type-composition';
      if (t === 'TDS') return 'type-tds';
      return 'type-regular';
    };

    const activeSessGstin = activeSession ? String(activeSession.gstin || '').toUpperCase() : '';

    const filtered = taxpayers.filter((tp) => {
      const gType = tp.gstType || 'REGULAR';
      const isCancelled = String(tp.status || '').toLowerCase() === 'cancelled' || Boolean(tp.cancelledOn);
      if (clientsFilter === 'REGULAR' && gType !== 'REGULAR') return false;
      if (clientsFilter === 'COMPOSITION' && gType !== 'COMPOSITION') return false;
      if (clientsFilter === 'TDS' && gType !== 'TDS') return false;
      if (clientsFilter === 'ACTIVE' && isCancelled) return false;

      if (clientsSearch) {
        const q = clientsSearch.toLowerCase();
        const cName = (tp.contacted && tp.contacted.name) || '';
        const hay = `${tp.gstin} ${tp.tradeName || ''} ${tp.legalName || ''} ${tp.alias || ''} ${cName}`;
        if (!matchesSearch(hay, q)) return false;
      }
      return true;
    });

    const cardsHtml =
      filtered.length === 0
        ? `<div class="empty-state">
            <h3>${taxpayers.length === 0 ? 'No Clients Added Yet' : 'No Matching Clients'}</h3>
            <p>${taxpayers.length === 0 ? 'Tap + Add GSTIN below to add your first GST client.' : 'Try changing your search query or filter chip.'}</p>
          </div>`
        : filtered
            .map((tp) => {
              const displayName = tp.alias || tp.tradeName || tp.gstin;
              const subName =
                tp.alias && tp.tradeName && tp.alias !== tp.tradeName
                  ? tp.tradeName
                  : tp.legalName && tp.legalName !== displayName
                  ? tp.legalName
                  : '';
              const isCancelled = String(tp.status || '').toLowerCase() === 'cancelled' || Boolean(tp.cancelledOn);
              const isLive = Boolean(activeSessGstin && activeSessGstin === String(tp.gstin || '').toUpperCase());
              const regDateStr = tp.activeFrom ? GSTEngine.formatShortDate(tp.activeFrom) : 'Not set';

              return `
                <article class="card" data-action="open-client" data-gstin="${esc(tp.gstin)}" style="cursor:pointer">
                  <div class="card-top" style="margin-bottom:6px">
                    <div class="card-left">
                      <div class="card-title-wrap">
                        <div class="card-title">${esc(displayName)}</div>
                        ${subName ? `<div class="card-sub">${esc(subName)}</div>` : ''}
                      </div>
                    </div>
                    <div style="display:flex; align-items:center; gap:5px; flex-shrink:0">
                      ${
                        isLive
                          ? `<span class="session-active-pill" style="padding:2px 7px; font-size:9.5px"><span class="mode-dot live"></span>Live</span>`
                          : ''
                      }
                      <span class="type-badge ${regBadgeClass(tp.gstType)}">${esc(regTypeLabel(tp.gstType))}</span>
                    </div>
                  </div>

                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap">
                    <div style="display:flex; align-items:center; gap:5px">
                      <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${esc(tp.gstin)}">
                        ${esc(tp.gstin)} ${ICONS.copy}
                      </button>
                      ${
                        tp.portalUsername
                          ? `<span class="copy-pill" title="Portal login saved" style="padding:3px 6px; color:var(--primary); background:var(--primary-soft); border-color:var(--primary-border)">${ICONS.key}</span>`
                          : ''
                      }
                    </div>
                    <div style="display:flex; align-items:center; gap:8px; font-size:11px; color:var(--text-secondary)" class="tabular">
                      <span>Regd: <strong style="color:var(--text)">${esc(regDateStr)}</strong></span>
                      <span style="font-weight:700; color:${isCancelled ? 'var(--rose)' : 'var(--emerald)'}">${isCancelled ? 'Cancelled' : 'Active'}</span>
                    </div>
                  </div>
                </article>
              `;
            })
            .join('');

    return `
      <div class="period-bar">
        <div class="tracker-search-row">
          <div class="search-box">
            ${ICONS.search}
            <input type="search" class="search-input" id="clients-search" placeholder="Search client, legal name or GSTIN..." value="${esc(clientsSearch)}" />
            ${clientsSearch ? `<button type="button" class="search-clear" data-action="clear-clients-search" aria-label="Clear">${ICONS.close}</button>` : ''}
          </div>
          <span class="type-badge type-regular tabular" style="height:34px; padding:0 10px; font-size:11px">${filtered.length}/${taxpayers.length}</span>
        </div>

        <div class="chip-row">
          ${[
            ['ALL', 'All'],
            ['REGULAR', 'Reg'],
            ['COMPOSITION', 'Cmp'],
            ['TDS', 'TDS'],
            ['ACTIVE', 'Active'],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="chip ${clientsFilter === val ? 'active' : ''}" data-action="set-clients-filter" data-val="${val}">${lbl}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="view-container">
        <div class="card-list">${cardsHtml}</div>
      </div>
    `;
  }

  function renderArnView(ctx) {
    const { arns, taxpayers, arnFilter, arnSearch, selectMode, selectedArns } = ctx;
    const trackedGstins = new Set((taxpayers || []).map((t) => String(t.gstin || '').toUpperCase()));

    const filtered = arns.filter((a) => {
      const cat = GSTEngine.classifyArnStatus(a);
      if (arnFilter !== 'ALL' && cat !== arnFilter) return false;
      if (arnSearch) {
        const q = arnSearch.toLowerCase();
        const hay = `${a.arn} ${a.label || ''} ${a.appType} ${a.jurisdiction} ${a.gstin || ''} ${a.status}`;
        if (!matchesSearch(hay, q)) return false;
      }
      return true;
    });

    const cardsHtml =
      filtered.length === 0
        ? `<div class="empty-state">
            <h3>${arns.length === 0 ? 'No ARNs Tracked Yet' : 'No Matching ARNs'}</h3>
            <p>${arns.length === 0 ? 'Tap + Track ARN to monitor new registrations, amendments, cancellations, or refunds.' : 'Try changing your status filter or search text.'}</p>
          </div>`
        : filtered
            .map((a) => {
              const cat = GSTEngine.classifyArnStatus(a);
              const isSel = selectedArns.has(a.arn);
              const pillCls =
                a.invalidArn || cat === 'REJECTED'
                  ? 'arn-rejected'
                  : cat === 'APPROVED'
                  ? 'arn-approved'
                  : cat === 'CLARIFICATION'
                  ? 'arn-clarification'
                  : 'arn-pending';

              const doneCount = (a.completedStages || []).length;
              const segs = [1, 2, 3, 4]
                .map((n) => {
                  let cls = '';
                  if (n <= doneCount) {
                    if (cat === 'REJECTED' && n === doneCount) cls = 'rej';
                    else if (cat === 'CLARIFICATION' && n === doneCount) cls = 'clar';
                    else cls = 'done';
                  } else if (n === doneCount + 1 && cat === 'PENDING') {
                    cls = 'current';
                  }
                  return `<div class="stage-seg ${cls}"></div>`;
                })
                .join('');

              return `
                <article class="card ${isSel ? 'selected' : ''}">
                  <div class="card-top">
                    <div class="card-left">
                      ${selectMode ? `<input type="checkbox" class="select-check" data-action="toggle-select-arn" data-arn="${esc(a.arn)}" ${isSel ? 'checked' : ''} />` : ''}
                      <div class="card-title-wrap" data-action="open-arn" data-arn="${esc(a.arn)}" style="cursor:pointer">
                        <div class="card-title">${esc(a.label || a.appType)}</div>
                        <div class="card-sub">${esc(a.appType)}${a.arnDate ? ` · Filed ${esc(a.arnDate)}` : ''}</div>
                        <div class="gstin-row">
                          <button type="button" class="copy-pill mono" data-action="copy-text" data-value="${esc(a.arn)}">
                            ${esc(a.arn)} ${ICONS.copy}
                          </button>
                          <span class="arn-status-pill ${pillCls}">${esc(a.status)}</span>
                        </div>
                      </div>
                    </div>
                    ${
                      GSTEngine.isArnTerminal(a)
                        ? ''
                        : `<button type="button" class="mini-sync-btn" data-action="sync-one-arn" data-arn="${esc(a.arn)}" title="Track ARN">
                            ${ICONS.refresh}
                          </button>`
                    }
                  </div>

                  <div class="stage-bars" data-action="open-arn" data-arn="${esc(a.arn)}" style="cursor:pointer">${segs}</div>

                  <div class="arn-meta">
                    <span>${esc(a.authority ? `${a.authority} · ` : '')}${esc(a.jurisdiction || 'Jurisdiction pending')}</span>
                    <span>${GSTEngine.formatRelativeTime(a.lastSynced)}</span>
                  </div>

                  ${a.gstin ? `
                    <div style="margin-top:9px; display:flex; align-items:center; justify-content:space-between; gap:8px; padding-top:9px; border-top:1px dashed var(--border);">
                      <span class="mono" style="font-size:12px; font-weight:700; color:var(--emerald)">GSTIN: ${esc(a.gstin)}</span>
                      ${
                        trackedGstins.has(String(a.gstin).toUpperCase())
                          ? `<button type="button" class="btn btn-sm" data-action="view-tracked-gstin" data-gstin="${esc(a.gstin)}">✓ In Tracker</button>`
                          : `<button type="button" class="btn btn-sm btn-success" data-action="promote-arn-gstin" data-gstin="${esc(a.gstin)}">+ Add to Tracker</button>`
                      }
                    </div>
                  ` : ''}

                  ${a.syncError ? `
                    <div class="arn-error-note">
                      <span>${esc(a.syncError)}</span>
                      <button type="button" style="font-weight:700; color:inherit; text-decoration:underline" data-action="sync-one-arn" data-arn="${esc(a.arn)}">Retry</button>
                    </div>
                  ` : ''}
                </article>
              `;
            })
            .join('');

    return `
      <div class="view-container">
        <div class="search-box">
          ${ICONS.search}
          <input type="search" class="search-input" id="arn-search" placeholder="Search ARN, client label, jurisdiction, GSTIN..." value="${esc(arnSearch)}" />
          ${arnSearch ? `<button type="button" class="search-clear" data-action="clear-arn-search">${ICONS.close}</button>` : ''}
        </div>

        <div class="chip-row">
          ${[
            ['ALL', `All (${arns.length})`],
            ['PENDING', 'Pending'],
            ['CLARIFICATION', 'Clarification'],
            ['APPROVED', 'Approved'],
            ['REJECTED', 'Rejected'],
          ]
            .map(([val, lbl]) => `<button type="button" class="chip ${arnFilter === val ? 'active' : ''}" data-action="set-arn-filter" data-val="${val}">${lbl}</button>`)
            .join('')}
        </div>

        <div class="card-list">${cardsHtml}</div>
      </div>
    `;
  }

  function renderMatrixView(ctx) {
    const { fy, taxpayers, prefsMap, retIndex, matrixReturnType } = ctx;
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;

    const isComp = matrixReturnType === 'CMP08';
    const cols = isComp
      ? GSTConfig.QUARTERS.map((q) => ({ key: q.key, label: q.key }))
      : GSTConfig.MONTHS_FY.map((m) => ({ key: m.key, label: m.short }));

    const filteredClients = taxpayers.filter((tp) => {
      if (matrixReturnType === 'CMP08') return tp.gstType === 'COMPOSITION';
      if (matrixReturnType === 'GSTR7') return tp.gstType === 'TDS';
      return tp.gstType === 'REGULAR';
    });

    const rowsHtml = filteredClients
      .map((tp) => {
        const prefs = prefsMap[tp.gstin] || {};
        const cells = cols
          .map((col) => {
            const ev = isComp
              ? GSTEngine.evaluateTaxpayerPeriod(tp, fy, GSTEngine.getQuarterMeta(col.key).endMonthKey, prefs, retIndex)
              : GSTEngine.evaluateTaxpayerPeriod(tp, fy, col.key, prefs, retIndex);
            const item = ev.items.find((i) => i.returnType === matrixReturnType) || ev.items[0];
            const cellAttrs = `class="m-cell-btn" data-action="inspect-matrix-cell" data-gstin="${esc(tp.gstin)}" data-col="${esc(col.key)}" data-rtype="${esc(matrixReturnType)}"`;
            if ((matrixReturnType === 'GSTR1' || matrixReturnType === 'GSTR3B') && ev.effectiveGstType === 'COMPOSITION') {
              return `<td><button type="button" ${cellAttrs}><span class="m-cell m-cmp" title="Composition Scheme">CMP</span></button></td>`;
            }
            if (!item || item.state === 'NA' || item.state === 'NOT_DUE') {
              return `<td><button type="button" ${cellAttrs}><span class="m-cell m-na">—</span></button></td>`;
            }
            if (item.state === 'FILED') {
              return `<td><button type="button" ${cellAttrs}><span class="m-cell m-filed">✓</span></button></td>`;
            }
            if (item.state === 'OVERDUE') {
              return `<td><button type="button" ${cellAttrs}><span class="m-cell m-overdue">!</span></button></td>`;
            }
            return `<td><button type="button" ${cellAttrs}><span class="m-cell m-pending">•</span></button></td>`;
          })
          .join('');

        return `
          <tr>
            <td class="sticky-col" data-action="open-client" data-gstin="${esc(tp.gstin)}" style="cursor:pointer">
              <div style="font-weight:700; overflow:hidden; text-overflow:ellipsis">${esc(tp.alias || tp.tradeName)}</div>
              <div class="mono" style="font-size:10px; color:var(--text-muted)">${esc(tp.gstin)}</div>
            </td>
            ${cells}
          </tr>
        `;
      })
      .join('');

    return `
      <div class="matrix-shell">
        <div class="matrix-fixed-top">
          <div class="matrix-toolbar">
            <button type="button" class="picker-btn" data-action="pick-fy">
              <span>FY ${esc(fyLabel)}</span>
              ${ICONS.chevDown}
            </button>
            <button type="button" class="btn btn-sm btn-primary" data-action="export-matrix-excel">
              ${ICONS.download} Export Excel
            </button>
          </div>

          <div class="chip-row">
            ${[
              ['GSTR1', 'GSTR-1'],
              ['GSTR3B', 'GSTR-3B'],
              ['CMP08', 'CMP-08'],
              ['GSTR7', 'GSTR-7'],
            ]
              .map(([val, lbl]) => `<button type="button" class="chip ${matrixReturnType === val ? 'active' : ''}" data-action="set-matrix-rtype" data-val="${val}">${lbl}</button>`)
              .join('')}
          </div>

          <div class="matrix-legend-top">
            <span><strong style="color:var(--emerald)">✓</strong> Filed</span>
            <span><strong style="color:var(--amber)">•</strong> Pending</span>
            <span><strong style="color:var(--rose)">!</strong> Overdue</span>
            <span><strong>—</strong> Not Due / N/A</span>
          </div>
        </div>

        ${
          filteredClients.length === 0
            ? `<div class="empty-state"><h3>No ${esc(matrixReturnType)} Clients</h3><p>Switch return type above or add matching taxpayers in Tracker.</p></div>`
            : `<div class="matrix-wrap">
                <table class="matrix-table">
                  <thead>
                    <tr>
                      <th class="sticky-col">Client</th>
                      ${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              </div>`
        }
      </div>
    `;
  }

  function renderSettingsView(ctx) {
    const { settings, stats, activeSession, settingsTab = 'general' } = ctx;
    const isLocalDev = GSTHttp.isLocalBrowserDev();
    const showDevSection = isLocalDev || Boolean(settings.devUnlocked);
    const effMode = GSTHttp.resolveEffectiveMode(settings);
    const delayMs = Number(settings.batchDelayMs || 650);
    const bgSyncHrs = Number(settings.bgSyncHours ?? 24);
    const notifyEnabled = Boolean(settings.dueNotifyEnabled);
    const notifyTime = String(settings.dueNotifyTime || '09:30');
    const isPro = Boolean(ctx.proLicense && ctx.proLicense.active);
    const checkIconSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

    const activeSessionHtml = activeSession
      ? `
        <div class="session-banner" style="padding:10px 12px; border-radius:12px">
          <div style="min-width:0">
            <div style="font-size:10.5px; opacity:0.8">Active GST Portal Session</div>
            <div style="font-weight:700; font-size:13.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${esc(activeSession.bname || activeSession.gstin)}</div>
            <div class="mono" style="font-size:10.5px; opacity:0.85">${esc(activeSession.gstin)} · Login ${esc(activeSession.Llogin || '')}</div>
          </div>
          <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.16); color:#fff; border-color:rgba(255,255,255,0.25); flex-shrink:0" data-action="open-portal-webview" data-gstin="${esc(activeSession.gstin)}">
            Portal
          </button>
        </div>
      `
      : '';

    const generalTabHtml = `
      ${activeSessionHtml}

      <section class="settings-group">
        <h3 class="settings-title"><span>Appearance</span></h3>
        <div class="seg-tabs-3">
          ${[
            ['system', 'System'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]
            .map(
              ([val, lbl]) =>
                `<button type="button" class="seg-tab ${(settings.themeMode || 'system') === val ? 'active' : ''}" data-action="set-theme-mode" data-val="${val}">${lbl}</button>`
            )
            .join('')}
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-title"><span>Sync &amp; Automation</span></h3>

        <div class="split-toggle-card ${settings.autoSyncOnAdd ? 'checked' : ''}" id="card-autosync">
          <button type="button" class="split-toggle-main" data-action="open-sync-config-sheet">
            <div style="min-width:0">
              <div class="split-toggle-title">Auto-Sync &amp; Delay</div>
              <div class="split-toggle-sub">
                ${settings.autoSyncOnAdd ? 'On add: Enabled' : 'On add: Off'} · Stale: ${bgSyncHrs > 0 ? `${bgSyncHrs}h` : 'Off'} · ${delayMs}ms
              </div>
            </div>
            <span style="color:var(--text-muted); flex-shrink:0">${ICONS.chevRight}</span>
          </button>
          <label class="split-toggle-switch-area" for="set-autosync" aria-label="Toggle Auto-sync on adding GSTIN">
            <input type="checkbox" class="switch-input" id="set-autosync" ${settings.autoSyncOnAdd ? 'checked' : ''} />
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb">${checkIconSvg}</span></span>
          </label>
        </div>
      </section>
    `;

    const backupTabHtml = `
      <section class="settings-group">
        <h3 class="settings-title">
          <span>Backup &amp; Restore</span>
          <span style="font-size:11px; color:var(--text-muted)" class="tabular">${stats.clients} clients · ${stats.returns} filings</span>
        </h3>

        <div class="field">
          <label>Auto-Backup Schedule (Download/GSTPulse)</label>
          <div class="seg-tabs-4">
            ${[
              ['off', 'Off'],
              ['change', 'On Change'],
              ['daily', 'Daily'],
              ['weekly', 'Weekly'],
            ]
              .map(
                ([val, lbl]) =>
                  `<button type="button" class="seg-tab ${(settings.autoBackupMode || 'off') === val ? 'active' : ''}" data-action="set-autobackup-mode" data-val="${val}">${lbl}</button>`
              )
              .join('')}
          </div>
          <div style="font-size:11px; color:var(--text-muted); margin-top:5px" class="tabular">
            ${
              Number(settings.lastAutoBackupAt || 0) > 0
                ? `Last saved: ${esc(new Date(Number(settings.lastAutoBackupAt)).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }))}`
                : 'File: Download/GSTPulse/gstpulse-auto-backup.GSTPulse'
            }
          </div>
        </div>

        <div class="btn-grid" style="margin-bottom:8px">
          <button type="button" class="btn btn-primary" data-action="backup-phone-now">${ICONS.download} Backup Now</button>
          <button type="button" class="btn" data-action="restore-from-phone">${ICONS.upload} Restore Phone</button>
          <button type="button" class="btn" data-action="export-backup">${ICONS.download} Export .GSTPulse</button>
          <button type="button" class="btn" data-action="trigger-import">${ICONS.upload} Restore File</button>
        </div>

        <div class="settings-stack">
          <button type="button" class="option-row" data-action="configure-vault-pin" style="cursor:pointer">
            <span style="display:flex; align-items:center; gap:7px">
              ${ICONS.lock}
              <span>
                <strong>Backup Vault Passphrase</strong>
                <span style="display:block; font-size:11px; color:var(--text-muted); font-weight:500">
                  ${settings.vaultPinConfigured ? 'Active · Encrypts portal passwords in .GSTPulse backups' : 'Encrypt portal passwords inside .GSTPulse backups'}
                </span>
              </span>
            </span>
            <span style="color:var(--text-muted)">${ICONS.chevRight}</span>
          </button>

          <button type="button" class="option-row" data-action="clear-payload-cache" style="cursor:pointer">
            <span style="display:flex; align-items:center; gap:7px">
              ${ICONS.trash}
              <span>
                <strong>Clear Cached Portal Data</strong>
                <span style="display:block; font-size:11px; color:var(--text-muted); font-weight:500">
                  Selectively clear PDFs, ledgers, challans, balances, statuses &amp; sessions
                </span>
              </span>
            </span>
            <span style="color:var(--text-muted)">${ICONS.chevRight}</span>
          </button>

          <button type="button" class="btn btn-danger btn-full" data-action="clear-all">${ICONS.trash} Clear All Local Data</button>
        </div>
        <input type="file" id="import-json-input" accept=".GSTPulse,.gstpulse,.json,application/json,application/octet-stream" class="hidden" />
      </section>
    `;

    const currFy = Number(GSTConfig.getCurrentFY());
    const proCardHtml = isPro
      ? GSTPremiumLicense.renderActiveLicenseCardHtml({ showRemoveBtn: false })
      : `
        <div class="preview-box" style="margin-top:0; margin-bottom:10px">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
            <div>
              <div style="font-size:13.5px; font-weight:800; color:var(--text)">GSTPulse Free Edition</div>
              <div style="font-size:11px; color:var(--text-muted); margin-top:2px">Device ID: <span class="mono">${esc(ctx.proLicense.fingerprint)}</span></div>
            </div>
            <span class="type-badge type-regular">FREE</span>
          </div>
        </div>
      `;

    const proActionBtnHtml = !isPro
      ? `<button type="button" class="btn btn-primary btn-full" data-action="open-pro-activation" style="margin-bottom:10px">
          ${ICONS.key} Activate GSTPulse Pro
        </button>`
      : Number(ctx.proLicense.maxFy) < currFy
      ? `<button type="button" class="btn btn-primary btn-full" data-action="open-pro-activation" style="margin-bottom:10px">
          ${ICONS.key} Renew License for FY ${esc(GSTPremiumLicense.formatFyLabel(currFy))}
        </button>`
      : `<div style="display:flex; justify-content:flex-end; margin-bottom:10px">
          <button type="button" class="btn btn-danger btn-sm" data-action="remove-pro-license-direct">
            ${ICONS.trash} Remove License
          </button>
        </div>`;

    const proTabHtml = `
      <section class="settings-group">
        <h3 class="settings-title">
          <span>Pro License</span>
          <span class="pro-badge">PRO</span>
        </h3>
        ${proCardHtml}
        ${proActionBtnHtml}

        <div class="meta-cell-label" style="margin-bottom:6px">Pro Controls</div>
        <div class="split-toggle-card ${notifyEnabled ? 'checked' : ''}" id="card-due-notify">
          <button type="button" class="split-toggle-main" data-action="open-notify-config-sheet">
            <div style="min-width:0">
              <div class="split-toggle-title">Due Date Alerts</div>
              <div class="split-toggle-sub">
                ${notifyEnabled ? `Active · Daily at ${esc(notifyTime)} (2d prior &amp; due date)` : 'Off · Tap to configure reminder time &amp; rules'}
              </div>
            </div>
            <span style="color:var(--text-muted); flex-shrink:0">${ICONS.chevRight}</span>
          </button>
          <label class="split-toggle-switch-area" for="set-due-notify" aria-label="Toggle Due Date Alerts">
            <input type="checkbox" class="switch-input" id="set-due-notify" ${notifyEnabled ? 'checked' : ''} />
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb">${checkIconSvg}</span></span>
          </label>
        </div>

        <div style="margin-top:12px">
          <div class="meta-cell-label" style="margin-bottom:4px">Free vs. Pro Comparison</div>
          <table class="pro-cmp-table">
            <thead>
              <tr>
                <th>Capability</th>
                <th class="col-tier">Free</th>
                <th class="col-tier">Pro</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Tracker, Matrix &amp; ARN Sync</strong><br/><span style="font-size:10px; color:var(--text-muted)">GSTINs, QRMP/Comp/TDS/Annual, Excel</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>Portal Vault &amp; Multi-Session</strong><br/><span style="font-size:10px; color:var(--text-muted)">Biometric/PIN + instant client switch</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>Certificates, Balances &amp; Turnover</strong><br/><span style="font-size:10px; color:var(--text-muted)">Reg cert PDFs, Cash/ITC/RCM &amp; TO</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>Phone &amp; JSON Backups</strong><br/><span style="font-size:10px; color:var(--text-muted)">Download/GSTPulse + AES-256 vault</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>PMT-06 Challan History</strong><br/><span style="font-size:10px; color:var(--text-muted)">Quarter list vs. Receipt PDFs</span></td>
                <td class="col-tier"><span class="cmp-note">List</span></td>
                <td class="col-tier"><span class="cmp-yes">PDFs</span></td>
              </tr>
              <tr>
                <td><strong>Return PDFs &amp; Bulk ZIP</strong><br/><span style="font-size:10px; color:var(--text-muted)">GSTR-1/IFF, 3B, CMP-08, GSTR-7</span></td>
                <td class="col-tier"><span class="cmp-no">—</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>Cash &amp; ITC FY Statements</strong><br/><span style="font-size:10px; color:var(--text-muted)">Apr–Mar ledger entries &amp; PDF export</span></td>
                <td class="col-tier"><span class="cmp-no">—</span></td>
                <td class="col-tier"><span class="cmp-yes">✓</span></td>
              </tr>
              <tr>
                <td><strong>Due Date Notifications</strong><br/><span style="font-size:10px; color:var(--text-muted)">Alerts 2d prior &amp; on due date</span></td>
                <td class="col-tier"><span class="cmp-note">In-App</span></td>
                <td class="col-tier"><span class="cmp-yes">System</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    `;

    const devSectionHtml = showDevSection
      ? `
        <section class="settings-group">
          <h3 class="settings-title">
            <span>Developer / Local Proxy</span>
            <span class="type-badge type-regular">${esc(effMode.toUpperCase())}</span>
          </h3>

          <div class="field">
            <label>Transport Mode</label>
            <div class="seg-tabs-4" id="dev-transport-group">
              ${[
                ['auto', 'Auto'],
                ['proxy', 'Proxy'],
                ['capacitor', 'Native'],
                ['demo', 'Demo'],
              ]
                .map(
                  ([val, lbl]) =>
                    `<button type="button" class="seg-tab ${settings.transportMode === val ? 'active' : ''}" data-action="set-dev-transport" data-val="${val}">${lbl}</button>`
                )
                .join('')}
            </div>
          </div>

          <div class="field">
            <label for="set-proxy-url">Local Proxy Base URL</label>
            <div class="input-row">
              <input type="url" class="input mono" id="set-proxy-url" value="${esc(settings.proxyBaseUrl)}" placeholder="http://127.0.0.1:8787" />
              <button type="button" class="btn btn-primary btn-sm" data-action="test-connection">Test</button>
            </div>
          </div>

          <div class="btn-grid">
            <button type="button" class="btn btn-primary btn-sm" data-action="save-proxy-url">Save Proxy</button>
            <button type="button" class="btn btn-sm" data-action="seed-demo">Seed Demo</button>
          </div>
        </section>
      `
      : '';

    const aboutTabHtml = `
      <section class="settings-group">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px">
          <div style="display:flex; align-items:center; gap:10px">
            <img src="assets/icon-512.png" alt="GSTPulse" style="width:42px; height:42px; border-radius:11px; box-shadow:var(--shadow-xs)" />
            <div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap">
                <span style="font-weight:800; font-size:14.5px; color:var(--text)">GSTPulse</span>
                ${
                  isPro
                    ? `<span class="pro-badge" style="max-width:none">PRO &middot; ${esc(ctx.proLicense.name)}</span>`
                    : ''
                }
              </div>
              <div style="font-size:11.5px; font-weight:700; color:var(--primary)">By Chithresh &amp; Gemini</div>
            </div>
          </div>
          <span id="about-ver-tap" class="type-badge type-regular tabular" style="cursor:pointer">v${GSTConfig.APP_VERSION}</span>
        </div>

        <div style="font-size:11.5px; color:var(--text-secondary); line-height:1.5; margin-bottom:10px">
          Offline-first GST Return, ARN, Ledger &amp; Compliance Tracker built for GST practitioners—covering multi-GSTIN tracking, QRMP/Composition/TDS/Annual cycles, encrypted Android Keystore portal sessions, offline official PDFs, and local-first backups without third-party servers.
        </div>

        <div class="split-toggle-card ${settings.autoCheckUpdates !== false ? 'checked' : ''}" id="card-autoupdate">
          <button type="button" class="split-toggle-main" data-action="check-app-update">
            <div style="min-width:0">
              <div class="split-toggle-title">App Updates</div>
              <div class="split-toggle-sub">
                ${settings.autoCheckUpdates !== false ? 'Auto-check: On' : 'Auto-check: Off'} · Tap to check GitHub releases
              </div>
            </div>
            <span style="color:var(--primary); font-size:11px; font-weight:700; flex-shrink:0">Check</span>
          </button>
          <label class="split-toggle-switch-area" for="set-autoupdate" aria-label="Toggle Auto-check for updates">
            <input type="checkbox" class="switch-input" id="set-autoupdate" ${settings.autoCheckUpdates !== false ? 'checked' : ''} />
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb">${checkIconSvg}</span></span>
          </label>
        </div>
      </section>

      ${devSectionHtml}
    
      <div class="auth-card">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
          <div class="meta-cell-label">Error &amp; Crash Log</div>
          <label class="split-toggle-switch-area" for="toggle-error-log" aria-label="Toggle Error and Crash Log" style="padding:0; border:none">
            <input type="checkbox" class="switch-input" id="toggle-error-log" ${settings.errorLogEnabled ? 'checked' : ''} />
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb">${checkIconSvg}</span></span>
          </label>
        </div>
        <div style="font-size:11.5px; color:var(--text-secondary); line-height:1.4; margin-bottom:8px">
          Optional local log for troubleshooting errors. Passwords, tokens, cookies, and raw credentials are automatically filtered out.
        </div>
        <div class="btn-grid">
          <button type="button" class="btn btn-sm" data-action="view-error-log">View Log</button>
          <button type="button" class="btn btn-sm btn-danger" data-action="clear-error-log">Clear Log</button>
        </div>
      </div>
`;

    return `
      <div class="settings-sticky-tabs">
        <div class="settings-tabs-4">
          <button type="button" class="client-tab-btn ${settingsTab === 'general' ? 'active' : ''}" data-set-tab="general">General</button>
          <button type="button" class="client-tab-btn ${settingsTab === 'backup' ? 'active' : ''}" data-set-tab="backup">Backup</button>
          <button type="button" class="client-tab-btn ${settingsTab === 'pro' ? 'active' : ''}" data-set-tab="pro">Pro</button>
          <button type="button" class="client-tab-btn ${settingsTab === 'about' ? 'active' : ''}" data-set-tab="about">About</button>
        </div>
      </div>

      <div class="view-container">
        <div id="set-pane-general" class="${settingsTab === 'general' ? '' : 'hidden'}">${generalTabHtml}</div>
        <div id="set-pane-backup" class="${settingsTab === 'backup' ? '' : 'hidden'}">${backupTabHtml}</div>
        <div id="set-pane-pro" class="${settingsTab === 'pro' ? '' : 'hidden'}">${proTabHtml}</div>
        <div id="set-pane-about" class="${settingsTab === 'about' ? '' : 'hidden'}">${aboutTabHtml}</div>
      </div>
    `;
  }

  function renderErrorLogView(ctx) {
    const logs = Array.isArray(ctx && ctx.logs) ? ctx.logs : [];
    const filter = String((ctx && ctx.filter) || 'ALL').toUpperCase();
    const appVersion = String((ctx && ctx.appVersion) || '');
    const counts = { ALL: logs.length, ERROR: 0, REJECTION: 0, CONSOLE: 0, RENDER: 0 };
    for (const l of logs) {
      const k = String((l && l.kind) || 'error').toUpperCase();
      if (counts[k] !== undefined) counts[k]++;
    }
    const filtered = filter === 'ALL' ? logs : logs.filter((l) => String((l && l.kind) || 'error').toUpperCase() === filter);

    const chip = (key, label) =>
      `<button type="button" class="chip ${filter === key ? 'active' : ''}" data-err-filter="${key}">${label} (${counts[key] || 0})</button>`;

    const rowsHtml = filtered.length === 0
      ? `<div style="text-align:center; padding:36px 12px; color:var(--text-muted); font-size:12.5px">No ${filter === 'ALL' ? '' : filter.toLowerCase() + ' '}entries recorded.</div>`
      : filtered.map((l) => {
          const ts = String(l.ts || '').replace('T', ' ').slice(0, 19);
          const kindRaw = String(l.kind || 'error').toLowerCase();
          const kindCls = ['error', 'rejection', 'console', 'render'].includes(kindRaw) ? kindRaw : 'error';
          const metaParts = [ts, l.view ? `view:${l.view}` : '', l.version ? `v${l.version}` : ''].filter(Boolean);
          const hasDetails = Boolean(l.stack || l.source);
          const detailBody = [l.source ? `Source: ${l.source}` : '', l.stack ? String(l.stack) : ''].filter(Boolean).join('\n\n');
          return `
            <div class="err-log-row">
              <div class="err-log-meta">
                <span class="err-log-kind ${kindCls}">${esc(kindRaw)}</span>
                <span class="mono">${esc(metaParts.join(' · '))}</span>
              </div>
              <div class="err-log-msg mono">${esc(l.msg || 'Unknown error')}</div>
              ${hasDetails ? `
                <details class="err-log-details">
                  <summary>Stack / Source</summary>
                  <pre class="err-log-stack mono">${esc(detailBody)}</pre>
                </details>
              ` : ''}
            </div>
          `;
        }).join('');

    return `
      <div class="err-log-view">
        <div class="chip-row" style="padding:2px 0 8px">
          ${chip('ALL', 'All')}
          ${chip('ERROR', 'Error')}
          ${chip('REJECTION', 'Rejection')}
          ${chip('CONSOLE', 'Console')}
          ${chip('RENDER', 'Render')}
        </div>
        <div class="err-log-toolbar">
          <div style="font-size:11.5px; color:var(--text-muted)">${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'}${appVersion ? ` · v${esc(appVersion)}` : ''}</div>
          <div style="display:flex; gap:6px">
            <button type="button" class="btn btn-sm" id="btn-err-copy" ${logs.length === 0 ? 'disabled' : ''}>${ICONS.copy} Copy</button>
            <button type="button" class="btn btn-sm" id="btn-err-export" ${logs.length === 0 ? 'disabled' : ''}>${ICONS.arrowDown} .txt</button>
            <button type="button" class="btn btn-sm btn-danger" id="btn-err-clear" ${logs.length === 0 ? 'disabled' : ''}>${ICONS.trash} Clear</button>
          </div>
        </div>
        <div>${rowsHtml}</div>
      </div>
    `;
  }

  global.GSTUI = {
    ICONS,
    esc,
    matchesSearch,
    formatINR,
    toast,
    confirmDialog,
    openSheet,
    closeSheet,
    hasOpenModal,
    closeTopModal,
    renderSyncBanner,
    renderTrackerView,
    renderClientsView,
    renderArnView,
    renderMatrixView,
    renderSettingsView,
    renderErrorLogView,
  };
})(window);
