(function (global) {
  'use strict';

  const SUPPORTED_PDF_RETURNS = new Set(['GSTR1', 'GSTR3B', 'CMP08']);
  const MIN_PDF_FY = 2025; // FY 2025-26 onward supports detailed view & PDF; older FYs are Status Only

  function isFyPdfEligible(fy) {
    const fyNum = parseInt(String(fy || '0'), 10);
    return Number.isFinite(fyNum) && fyNum >= MIN_PDF_FY;
  }

  function isSupportedPdfReturn(returnType, fy) {
    if (fy !== undefined && fy !== null && !isFyPdfEligible(fy)) return false;
    return SUPPORTED_PDF_RETURNS.has(String(returnType || '').toUpperCase());
  }

  function getSettings() {
    return (global.AppState && global.AppState.settings) || {};
  }

  function getPremiumPlugin() {
    return (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTPremium) || null;
  }

  async function dispatchBase64File({ base64, fileName, mimeType = 'application/pdf', share = false, saveToDownloads = false, title }) {
    const plugin = getPremiumPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.saveAndShareFile === 'function') {
      return plugin.saveAndShareFile({
        base64,
        fileName,
        mimeType,
        share: Boolean(share),
        saveToDownloads: Boolean(saveToDownloads),
        title: title || fileName,
      });
    }
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { saved: true, fileName };
  }

  async function dispatchZipArchive({ entries, zipFileName, share = true, saveToDownloads = false, title }) {
    const plugin = getPremiumPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.createAndShareZip === 'function') {
      return plugin.createAndShareZip({
        entries,
        zipFileName,
        share: Boolean(share),
        saveToDownloads: Boolean(saveToDownloads),
        title: title || zipFileName,
      });
    }
    for (const entry of entries) {
      await dispatchBase64File({
        base64: entry.base64,
        fileName: entry.fileName,
        mimeType: 'application/pdf',
        share: false,
      });
    }
    return { saved: true, fileName: zipFileName };
  }

  async function getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, options = {}) {
    if (!isFyPdfEligible(fy)) {
      throw new Error('Detailed view & PDFs are available from FY 2025-26 onward.');
    }
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype, fy)) {
      throw new Error(`${rtype} PDF export is coming soon.`);
    }

    if (!options.forceRefresh && global.GSTDB && typeof GSTDB.getReturnPayload === 'function') {
      const cached = await GSTDB.getReturnPayload(tp.gstin, fy, rtype, retRow.periodKey);
      if (cached) {
        return { bundle: cached, fromCache: true };
      }
    }

    const valid = await ensureSessionFn(tp);
    if (!valid) {
      return { bundle: null, needsLogin: true };
    }

    const rtnPrd = GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey);
    const settings = getSettings();
    let bundle;
    if (rtype === 'GSTR1') {
      bundle = await GSTPremiumApi.fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings);
    } else if (rtype === 'GSTR3B') {
      bundle = await GSTPremiumApi.fetchGstr3bPdfBundle(tp, rtnPrd, uPref, settings);
    } else {
      bundle = await GSTPremiumApi.fetchCmp08PdfBundle(tp, rtnPrd, settings);
    }

    if (global.GSTDB && typeof GSTDB.saveReturnPayload === 'function') {
      await GSTDB.saveReturnPayload(tp.gstin, fy, rtype, retRow.periodKey, bundle);
    }

    return { bundle, fromCache: false };
  }

  async function renderReturnBundleToPdf(tp, retRow, fy, uPref, bundle) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    const rtnPrd = bundle.rtnPrd || GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey);
    if (rtype === 'GSTR1') {
      const docDef = GSTPremiumPdf.buildGstr1PdfDocDef(bundle);
      const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
      const prefix = String(uPref || '').toUpperCase() === 'Q' && parseInt(rtnPrd.slice(0, 2), 10) % 3 !== 0 ? 'IFF' : 'GSTR1';
      return { fileName: `${prefix}_${tp.gstin}_${rtnPrd}.pdf`, base64 };
    }
    if (rtype === 'CMP08') {
      bundle.taxpayer = { legalName: tp.legalName || '', tradeName: tp.tradeName || '' };
      const docDef = GSTPremiumPdf.buildCmp08PdfDocDef(bundle);
      const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
      return { fileName: `CMP08_${tp.gstin}_${rtnPrd}.pdf`, base64 };
    }
    const docDef = GSTPremiumPdf.buildGstr3bPdfDocDef(bundle);
    const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
    return { fileName: `GSTR3B_${tp.gstin}_${rtnPrd}.pdf`, base64 };
  }

  async function handleSingleReturnPdfAction(tp, retRow, fy, uPref, shareMode, ensureSessionFn, onCacheUpdated, options = {}) {
    if (!isFyPdfEligible(fy)) {
      GSTUI.toast('PDF export is available from FY 2025-26 onward.', 'info');
      return;
    }
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype, fy)) {
      GSTUI.toast(`${rtype} PDF download is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      try {
        GSTUI.toast(`Preparing ${rtype} (${retRow.taxp || retRow.periodKey}) PDF...`, 'info', 1800);
        const res = await getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, options);
        if (res.needsLogin || !res.bundle) return;

        const generated = await renderReturnBundleToPdf(tp, retRow, fy, uPref, res.bundle);
        await dispatchBase64File({
          base64: generated.base64,
          fileName: generated.fileName,
          mimeType: 'application/pdf',
          share: Boolean(shareMode),
          saveToDownloads: false,
          title: `${tp.alias || tp.tradeName} · ${generated.fileName}`,
        });
        if (!res.fromCache && typeof onCacheUpdated === 'function') {
          onCacheUpdated();
        }
        GSTUI.toast(
          shareMode ? `Sharing ${generated.fileName}...` : `Opened ${generated.fileName}`,
          'success'
        );
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to generate return PDF.', 'error', 4000);
      }
    });
  }

  async function openBatchReturnPdfSheet(tp, fy, returns, prefs, ensureSessionFn, onCacheUpdated) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    if (!isFyPdfEligible(fy)) {
      GSTUI.toast(`FY ${fyLabel} is Status Only. Bulk ZIP PDFs are supported from FY 2025-26 onward.`, 'info', 3400);
      return;
    }

    const eligible = (returns || []).filter((r) => {
      const rt = String(r.returnType || '').toUpperCase();
      const st = String(r.status || '').toLowerCase();
      return isSupportedPdfReturn(rt, fy) && st === 'filed';
    });

    if (eligible.length === 0) {
      GSTUI.toast(`No filed GSTR-1, GSTR-3B, or CMP-08 returns found for FY ${fyLabel}.`, 'warning');
      return;
    }

    const cachedKeys = global.GSTDB ? await GSTDB.getCachedPayloadKeysForFY(tp.gstin, fy) : new Set();
    const presentTypes = Array.from(new Set(eligible.map((r) => String(r.returnType || '').toUpperCase())));
    const TYPE_LABELS = { GSTR1: 'GSTR-1', GSTR3B: 'GSTR-3B', CMP08: 'CMP-08' };

    GSTPremiumLicense.ensureProForFy(fy, () => {
      GSTUI.openSheet(
        `Bulk Return PDFs · FY ${fyLabel}`,
        `
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:10px">
            <button type="button" class="chip active" id="btn-bpdf-filter-all">All (${eligible.length})</button>
            ${presentTypes
              .map(
                (rt) =>
                  `<button type="button" class="chip" data-bpdf-type-filter="${GSTUI.esc(rt)}">${GSTUI.esc(TYPE_LABELS[rt] || rt)}</button>`
              )
              .join('')}
          </div>

          <div class="option-list" style="max-height:240px; overflow-y:auto; margin-bottom:12px">
            ${eligible
              .map((r, idx) => {
                const rt = String(r.returnType || '').toUpperCase();
                const isCached = cachedKeys.has(`${rt}_${String(r.periodKey || '').toUpperCase()}`);
                return `
                  <label class="option-row bpdf-row" data-rtype="${GSTUI.esc(rt)}" style="cursor:pointer">
                    <span style="display:flex; align-items:center; gap:8px">
                      <input type="checkbox" class="bpdf-chk" data-idx="${idx}" data-rtype="${GSTUI.esc(rt)}" checked style="width:17px; height:17px; accent-color:var(--primary)" />
                      <span>
                        <strong>${GSTUI.esc(rt)}</strong> · ${GSTUI.esc(r.taxp || r.periodKey)}
                        ${isCached ? '<span class="type-badge type-einvoice" style="margin-left:4px; font-size:9.5px; padding:1px 5px">Offline</span>' : ''}
                      </span>
                    </span>
                    <span class="mono" style="font-size:11px; color:var(--text-muted)">${GSTUI.esc(r.dof || '')}</span>
                  </label>
                `;
              })
              .join('')}
          </div>

          <div id="bpdf-progress" class="hidden" style="font-size:12px; font-weight:700; color:var(--primary); margin-bottom:10px"></div>

          <div class="settings-stack">
            <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-bpdf-zip-share">
              ${GSTUI.ICONS.upload} Share ZIP (WhatsApp / Email)
            </button>
            <button type="button" class="btn btn-lg btn-full" id="btn-bpdf-zip-save">
              ${GSTUI.ICONS.download} Save ZIP to Download/GSTPulse
            </button>
          </div>
        `
      );

      let activeTypeFilter = 'ALL';

      const applyBulkFilter = (nextType) => {
        activeTypeFilter = nextType;
        const allBtn = document.getElementById('btn-bpdf-filter-all');
        if (allBtn) allBtn.classList.toggle('active', activeTypeFilter === 'ALL');
        document.querySelectorAll('[data-bpdf-type-filter]').forEach((chip) => {
          chip.classList.toggle('active', chip.dataset.bpdfTypeFilter === activeTypeFilter);
        });

        document.querySelectorAll('.bpdf-row').forEach((row) => {
          const matches = activeTypeFilter === 'ALL' || row.dataset.rtype === activeTypeFilter;
          row.style.display = matches ? '' : 'none';
          const chk = row.querySelector('.bpdf-chk');
          if (chk) chk.checked = matches;
        });
      };

      document.getElementById('btn-bpdf-filter-all').onclick = () => {
        applyBulkFilter('ALL');
      };

      document.querySelectorAll('[data-bpdf-type-filter]').forEach((chip) => {
        chip.onclick = () => {
          const rt = chip.dataset.bpdfTypeFilter;
          applyBulkFilter(activeTypeFilter === rt ? 'ALL' : rt);
        };
      });

      const runBulkZip = async (shareZip) => {
        const chosen = Array.from(document.querySelectorAll('.bpdf-row'))
          .filter((row) => row.style.display !== 'none')
          .map((row) => row.querySelector('.bpdf-chk'))
          .filter((b) => b && b.checked)
          .map((b) => eligible[Number(b.dataset.idx)])
          .filter(Boolean);

        if (chosen.length === 0) {
          GSTUI.toast('Select at least one return.', 'warning');
          return;
        }

        const progEl = document.getElementById('bpdf-progress');
        const btnShare = document.getElementById('btn-bpdf-zip-share');
        const btnSave = document.getElementById('btn-bpdf-zip-save');
        btnShare.disabled = true;
        btnSave.disabled = true;
        progEl.classList.remove('hidden');

        try {
          const entries = [];
          let fetchedLive = false;
          for (let i = 0; i < chosen.length; i++) {
            const r = chosen[i];
            progEl.textContent = `Preparing ${i + 1}/${chosen.length}: ${r.returnType} (${r.taxp || r.periodKey})...`;
            const qKey = GSTEngine.getMonthMeta(r.periodKey).quarter;
            const uPref = (prefs && prefs[qKey]) || 'M';
            const res = await getOrFetchReturnBundle(tp, r, fy, uPref, ensureSessionFn);
            if (res.needsLogin || !res.bundle) {
              btnShare.disabled = false;
              btnSave.disabled = false;
              return;
            }
            if (!res.fromCache) fetchedLive = true;
            const pdf = await renderReturnBundleToPdf(tp, r, fy, uPref, res.bundle);
            entries.push({ fileName: pdf.fileName, base64: pdf.base64 });
          }

          progEl.textContent = 'Bundling ZIP archive...';
          const typeSuffix = activeTypeFilter === 'ALL' ? 'Returns' : activeTypeFilter;
          const zipName = `${tp.gstin}_FY${fyLabel}_${typeSuffix}.zip`;
          await dispatchZipArchive({
            entries,
            zipFileName: zipName,
            share: shareZip,
            saveToDownloads: !shareZip,
            title: `${tp.alias || tp.tradeName} · FY ${fyLabel} ${typeSuffix}`,
          });
          if (fetchedLive && typeof onCacheUpdated === 'function') {
            onCacheUpdated();
          }
          GSTUI.closeSheet();
          GSTUI.toast(
            shareZip ? `Sharing ${zipName}...` : `Saved ${zipName} to Download/GSTPulse`,
            'success'
          );
        } catch (err) {
          GSTUI.toast(err.message || 'Bulk PDF generation failed.', 'error', 4000);
          btnShare.disabled = false;
          btnSave.disabled = false;
        }
      };

      document.getElementById('btn-bpdf-zip-share').onclick = () => runBulkZip(true);
      document.getElementById('btn-bpdf-zip-save').onclick = () => runBulkZip(false);
    });
  }

  // -------------------- DEDICATED RETURN WORKSPACE SECTION (FULL VIEW) --------------------
  async function renderReturnWorkspaceView({ tp, retRow, fy, uPref, ensureSessionFn, onBack, onCacheUpdated, forceRefresh = false }) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const rtype = String(retRow.returnType || '').toUpperCase();
    const main = document.getElementById('main-view');
    if (!main) return;

    main.innerHTML = `
      <div class="view-container">
        <div class="auth-card" style="text-align:center; padding:24px 16px">
          <div class="boot-spinner" style="margin:0 auto 10px"></div>
          <div style="font-weight:700; font-size:14px">Loading ${GSTUI.esc(rtype)} (${GSTUI.esc(retRow.taxp || retRow.periodKey)})...</div>
          <div style="font-size:12px; color:var(--text-muted); margin-top:4px">Checking offline return cache &amp; GST portal</div>
        </div>
      </div>
    `;

    try {
      const res = await getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, { forceRefresh });
      if (res.needsLogin || !res.bundle) {
        if (typeof onBack === 'function') onBack();
        return;
      }
      if (!res.fromCache && typeof onCacheUpdated === 'function') {
        onCacheUpdated();
      }
      const bundle = res.bundle;

      let workspaceBodyHtml = '';
      if (rtype === 'GSTR1') {
        const secList = (bundle.summary && bundle.summary.sec_sum) || [];
        const activeSecs = secList.filter(
          (s) => !String(s.sec_nm || '').includes('_') || s.sec_nm === 'TTL_LIAB' || s.sec_nm === 'DOC_ISSUE'
        );
        workspaceBodyHtml = `
          <div class="auth-card" style="padding:10px 12px">
            <div style="font-weight:700; font-size:12.5px; margin-bottom:8px">GSTR-1 Table-Wise Summary</div>
            <table class="hist-table tabular">
              <thead><tr><th>Table / Section</th><th>Records</th><th style="text-align:right">Taxable</th><th style="text-align:right">Total Tax</th></tr></thead>
              <tbody>
                ${activeSecs
                  .map(
                    (s) => `
                    <tr style="${s.sec_nm === 'TTL_LIAB' ? 'font-weight:800; background:var(--primary-soft)' : ''}">
                      <td><strong>${GSTUI.esc(s.sec_nm)}</strong></td>
                      <td>${s.ttl_rec ?? 0}</td>
                      <td style="text-align:right">${GSTUI.formatINR(s.ttl_val || 0)}</td>
                      <td style="text-align:right">${GSTUI.formatINR(s.ttl_tax || 0)}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
      } else if (rtype === 'GSTR3B') {
        const osup = (bundle.r3b.sup_details && bundle.r3b.sup_details.osup_det) || {};
        const osupZero = (bundle.r3b.sup_details && bundle.r3b.sup_details.osup_zero) || {};
        const isupRev = (bundle.r3b.sup_details && bundle.r3b.sup_details.isup_rev) || {};
        const netItc = (bundle.r3b.itc_elg && bundle.r3b.itc_elg.itc_net) || {};
        const tt = bundle.r3b.tt_val || {};

        workspaceBodyHtml = `
          <div class="detail-kv">
            <div class="kv-card">
              <div class="kv-label">3.1(a) Taxable Outward</div>
              <div class="kv-value tabular">${GSTUI.formatINR(osup.txval || 0)}</div>
            </div>
            <div class="kv-card">
              <div class="kv-label">Net ITC Available</div>
              <div class="kv-value tabular">${GSTUI.formatINR((netItc.iamt || 0) + (netItc.camt || 0) + (netItc.samt || 0) + (netItc.csamt || 0))}</div>
            </div>
            <div class="kv-card">
              <div class="kv-label">Paid via ITC</div>
              <div class="kv-value tabular">${GSTUI.formatINR(tt.tt_itc_pd || 0)}</div>
            </div>
            <div class="kv-card">
              <div class="kv-label">Paid in Cash</div>
              <div class="kv-value tabular">${GSTUI.formatINR(tt.tt_csh_pd || 0)}</div>
            </div>
          </div>

          <div class="auth-card" style="padding:10px 12px">
            <div style="font-weight:700; font-size:12.5px; margin-bottom:8px">Tax &amp; ITC Head-Wise Breakdown</div>
            <table class="ledger-table tabular">
              <thead><tr><th>Particulars</th><th>IGST</th><th>CGST</th><th>SGST</th><th>Cess</th></tr></thead>
              <tbody>
                <tr><td>3.1(a) Outward Tax</td><td>${GSTUI.formatINR(osup.iamt || 0)}</td><td>${GSTUI.formatINR(osup.camt || 0)}</td><td>${GSTUI.formatINR(osup.samt || 0)}</td><td>${GSTUI.formatINR(osup.csamt || 0)}</td></tr>
                <tr><td>3.1(b) Zero-Rated</td><td>${GSTUI.formatINR(osupZero.iamt || 0)}</td><td>—</td><td>—</td><td>${GSTUI.formatINR(osupZero.csamt || 0)}</td></tr>
                <tr><td>3.1(d) Reverse Charge</td><td>${GSTUI.formatINR(isupRev.iamt || 0)}</td><td>${GSTUI.formatINR(isupRev.camt || 0)}</td><td>${GSTUI.formatINR(isupRev.samt || 0)}</td><td>${GSTUI.formatINR(isupRev.csamt || 0)}</td></tr>
                <tr><td>4(C) Net ITC Claimed</td><td>${GSTUI.formatINR(netItc.iamt || 0)}</td><td>${GSTUI.formatINR(netItc.camt || 0)}</td><td>${GSTUI.formatINR(netItc.samt || 0)}</td><td>${GSTUI.formatINR(netItc.csamt || 0)}</td></tr>
              </tbody>
            </table>
          </div>
        `;
      } else if (rtype === 'CMP08') {
        const d = bundle.payload || {};
        const t3 = d.table3 || {};
        const outSup = t3.out_sup || {};
        const inSup = t3.in_sup || {};
        const taxPay = t3.tax_pay || {};
        const intrPay = t3.intr_pay || {};
        workspaceBodyHtml = `
          <div class="detail-kv">
            <div class="kv-card">
              <div class="kv-label">Outward Turnover</div>
              <div class="kv-value tabular">${GSTUI.formatINR(outSup.tax_val || 0)}</div>
            </div>
            <div class="kv-card">
              <div class="kv-label">Total Tax Payable</div>
              <div class="kv-value tabular">${GSTUI.formatINR((taxPay.iamt || 0) + (taxPay.camt || 0) + (taxPay.samt || 0) + (taxPay.csamt || 0))}</div>
            </div>
          </div>

          <div class="auth-card" style="padding:10px 12px">
            <div style="font-weight:700; font-size:12.5px; margin-bottom:8px">Table 3 · Self-Assessed Liability</div>
            <table class="ledger-table tabular">
              <thead><tr><th>Row</th><th>Taxable</th><th>IGST</th><th>CGST</th><th>SGST</th></tr></thead>
              <tbody>
                <tr><td>1. Outward</td><td>${GSTUI.formatINR(outSup.tax_val || 0)}</td><td>—</td><td>${GSTUI.formatINR(outSup.camt || 0)}</td><td>${GSTUI.formatINR(outSup.samt || 0)}</td></tr>
                <tr><td>2. Inward RCM</td><td>${GSTUI.formatINR(inSup.tax_val || 0)}</td><td>${GSTUI.formatINR(inSup.iamt || 0)}</td><td>${GSTUI.formatINR(inSup.camt || 0)}</td><td>${GSTUI.formatINR(inSup.samt || 0)}</td></tr>
                <tr><td><strong>3. Tax Payable</strong></td><td><strong>${GSTUI.formatINR(taxPay.tax_val || 0)}</strong></td><td><strong>${GSTUI.formatINR(taxPay.iamt || 0)}</strong></td><td><strong>${GSTUI.formatINR(taxPay.camt || 0)}</strong></td><td><strong>${GSTUI.formatINR(taxPay.samt || 0)}</strong></td></tr>
                <tr><td>4. Interest</td><td>—</td><td>${GSTUI.formatINR(intrPay.iamt || 0)}</td><td>${GSTUI.formatINR(intrPay.camt || 0)}</td><td>${GSTUI.formatINR(intrPay.samt || 0)}</td></tr>
              </tbody>
            </table>
          </div>
        `;
      }

      const arnDisp =
        (bundle.formDetails && bundle.formDetails.arn) ||
        (bundle.payload && bundle.payload.arn) ||
        retRow.arn ||
        '-';
      const filDtDisp =
        (bundle.formDetails && bundle.formDetails.fil_dt) ||
        (bundle.payload && (bundle.payload.arnDt || bundle.payload.arn_dt)) ||
        retRow.dof ||
        '-';

      main.innerHTML = `
        <div class="view-container">
          <div class="profile-summary-card">
            <div class="profile-top-row">
              <div>
                <div style="font-size:15px; font-weight:800; color:var(--text)">${GSTUI.esc(rtype)} · ${GSTUI.esc(retRow.taxp || retRow.periodKey)}</div>
                <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px">FY ${GSTUI.esc(fyLabel)} · ${GSTUI.esc(tp.alias || tp.tradeName)}</div>
              </div>
              <span class="type-badge type-einvoice">${res.fromCache ? 'Offline Cached' : 'Live Synced'}</span>
            </div>
            <div class="mono" style="font-size:11px; color:var(--text-secondary); margin-top:6px">
              ARN: ${GSTUI.esc(arnDisp)} · Filed: ${GSTUI.esc(filDtDisp)}
            </div>
          </div>

          <div class="btn-grid" style="margin-bottom:10px">
            <button type="button" class="btn btn-primary" id="rw-open-pdf">${GSTUI.ICONS.download} Open PDF</button>
            <button type="button" class="btn" id="rw-share-pdf">${GSTUI.ICONS.upload} Share PDF</button>
          </div>
          <button type="button" class="btn btn-sm btn-full" id="rw-refresh-live" style="margin-bottom:12px">
            ${GSTUI.ICONS.refresh} Refresh Live Return Data from Portal
          </button>

          ${workspaceBodyHtml}
        </div>
      `;

      document.getElementById('rw-open-pdf').onclick = () =>
        handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureSessionFn, onCacheUpdated);
      document.getElementById('rw-share-pdf').onclick = () =>
        handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureSessionFn, onCacheUpdated);
      document.getElementById('rw-refresh-live').onclick = () =>
        renderReturnWorkspaceView({
          tp,
          retRow,
          fy,
          uPref,
          ensureSessionFn,
          onBack,
          onCacheUpdated,
          forceRefresh: true,
        });
    } catch (err) {
      GSTUI.toast(err.message || 'Could not load return data.', 'error', 4000);
      if (typeof onBack === 'function') onBack();
    }
  }

  // -------------------- CERTIFICATES (FREE — PROFILE TAB) --------------------
  function renderCertificatesRowsHtml(certs) {
    if (!Array.isArray(certs) || certs.length === 0) {
      return `<div style="font-size:12px; color:var(--text-muted); padding:6px 0">Tap <strong>Fetch</strong> to load Registration &amp; Tax Certificates.</div>`;
    }
    return certs
      .map((c, idx) => {
        const hasDoc = c && c.docid !== null && c.docid !== undefined && c.applnId !== null && c.applnId !== undefined;
        return `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 0; border-top:1px solid var(--border)">
            <div style="min-width:0">
              <div style="font-size:12.5px; font-weight:700; color:var(--text)">${GSTUI.esc(c.frmno || 'Certificate')}</div>
              <div style="font-size:11px; color:var(--text-secondary)">${GSTUI.esc(c.frmdc || '')}${c.isdt ? ` · Issued ${GSTUI.esc(c.isdt)}` : ''}</div>
            </div>
            ${
              hasDoc
                ? `<div style="display:flex; gap:5px; flex-shrink:0">
                    <button type="button" class="copy-pill" data-cert-idx="${idx}" data-share="0" style="padding:3px 8px; font-size:10.5px; color:var(--primary); border-color:var(--primary-border)">PDF</button>
                    <button type="button" class="copy-pill" data-cert-idx="${idx}" data-share="1" style="padding:3px 7px; font-size:10.5px">${GSTUI.ICONS.upload}</button>
                  </div>`
                : `<span style="font-size:10.5px; color:var(--text-muted); font-weight:600; flex-shrink:0">Not Issued</span>`
            }
          </div>
        `;
      })
      .join('');
  }

  function bindCertificateButtons(tp, certs) {
    document.querySelectorAll('[data-cert-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = certs[Number(btn.dataset.certIdx)];
        if (!item || !item.docid || !item.applnId) return;
        const share = btn.dataset.share === '1';
        btn.disabled = true;
        try {
          GSTUI.toast(`Downloading ${item.frmno || 'Certificate'} PDF...`, 'info', 1800);
          const b64 = await GSTPremiumApi.fetchCertificatePdfBase64(item.docid, item.applnId, getSettings());
          const safeFrm = String(item.frmno || 'Cert').replace(/[^a-zA-Z0-9_-]/g, '_');
          const fileName = `${safeFrm}_${tp.gstin}_${item.docid}.pdf`;
          await dispatchBase64File({
            base64: b64,
            fileName,
            mimeType: 'application/pdf',
            share,
            saveToDownloads: false,
            title: `${tp.alias || tp.tradeName} · ${item.frmno}`,
          });
          GSTUI.toast(share ? `Sharing ${fileName}...` : `Opened ${fileName}`, 'success');
        } catch (err) {
          GSTUI.toast(err.message || 'Certificate download failed. Ensure portal session is active.', 'error', 4000);
        } finally {
          btn.disabled = false;
        }
      };
    });
  }

  // -------------------- LEDGER BALANCES (FREE) & STATEMENTS (PRO) --------------------
  async function syncLedgerBalancesFree(tp, fy, ensureSessionFn, onComplete) {
    const valid = await ensureSessionFn(tp);
    if (!valid) return;

    const settings = getSettings();
    GSTUI.toast('Refreshing Cash & Credit Ledger balances...', 'info', 1600);

    try {
      const [dashLedger, cashBal, itcBal] = await Promise.all([
        GSTApi.fetchItcCashLedger(settings).catch(() => null),
        GSTPremiumApi.fetchCashBalance(settings).catch(() => null),
        GSTPremiumApi.fetchCreditBalance(settings).catch(() => null),
      ]);

      const snapUpdate = {};
      if (dashLedger) snapUpdate.ledger = dashLedger;
      if (cashBal) snapUpdate.cashBalance = cashBal;
      if (itcBal) snapUpdate.itcBalance = itcBal;

      if (settings.devUnlocked) {
        snapUpdate.devItcPreview = await GSTPremiumApi.fetchDevProvisionalAndBlockedItc(fy, settings);
      }

      if (Object.keys(snapUpdate).length > 0) {
        await GSTDB.saveAuthSnapshot(tp.gstin, snapUpdate);
      }

      GSTUI.toast('Ledger balances updated.', 'success');
      if (typeof onComplete === 'function') onComplete();
    } catch (err) {
      GSTUI.toast(err.message || 'Failed to refresh ledger balances.', 'error', 4000);
    }
  }

  async function openLedgerStatementPro(tp, fy, ledgerType, ensureSessionFn, onCacheUpdated) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const isCash = ledgerType === 'cash';

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      let stmt = await GSTDB.getLedgerStatement(tp.gstin, fy, ledgerType);

      if (!stmt || !Array.isArray(stmt.tr) || stmt.tr.length === 0) {
        const valid = await ensureSessionFn(tp);
        if (!valid) return;

        GSTUI.toast(`Fetching ${isCash ? 'Cash' : 'Credit (ITC)'} statement for FY ${fyLabel}...`, 'info', 1800);
        try {
          stmt = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(fy, getSettings())
            : await GSTPremiumApi.fetchCreditLedgerStatement(fy, getSettings());
          await GSTDB.saveLedgerStatement(tp.gstin, fy, ledgerType, stmt);
          if (typeof onCacheUpdated === 'function') onCacheUpdated();
        } catch (err) {
          GSTUI.toast(err.message || 'Failed to load ledger statement.', 'error', 4000);
          return;
        }
      }

      const title = isCash ? `Cash Ledger Statement · FY ${fyLabel}` : `Credit (ITC) Statement · FY ${fyLabel}`;
      GSTUI.openSheet(
        title,
        `
          <div class="preview-box" style="margin-top:0">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
              <div style="font-size:12px; font-weight:700">Return Period: ${GSTUI.esc(stmt.fr_dt || '')} – ${GSTUI.esc(stmt.to_dt || '')} · ${stmt.tr.length} entries</div>
              <button type="button" class="copy-pill" id="btn-led-stmt-refresh" style="padding:2px 8px; font-size:10.5px">${GSTUI.ICONS.refresh} Refresh</button>
            </div>
          </div>

          <div style="max-height:280px; overflow-y:auto; margin-bottom:12px">
            <table class="hist-table tabular">
              <thead><tr><th>Date / Ref</th><th>Particulars</th><th>Dr/Cr</th><th style="text-align:right">Amount</th><th style="text-align:right">Bal</th></tr></thead>
              <tbody>
                ${stmt.tr
                  .map((r) => {
                    const dt = isCash ? r.dpt_dt || '-' : r.dt || '-';
                    const ref = isCash ? r.refNo || r.ref_no || '' : r.ref_no || '';
                    return `
                      <tr style="${!r.tr_typ ? 'font-weight:700; background:var(--surface-subtle)' : ''}">
                        <td>
                          <div>${GSTUI.esc(dt)}</div>
                          ${ref && ref !== '-' ? `<div class="mono" style="font-size:9.5px; color:var(--text-muted)">${GSTUI.esc(ref)}</div>` : ''}
                        </td>
                        <td>
                          <div>${GSTUI.esc(r.desc || '-')}</div>
                          ${r.ret_period && r.ret_period !== '-' ? `<div style="font-size:9.5px; color:var(--text-muted)">Prd ${GSTUI.esc(r.ret_period)}</div>` : ''}
                        </td>
                        <td><strong>${GSTUI.esc(r.tr_typ || '-')}</strong></td>
                        <td style="text-align:right">${GSTUI.formatINR(r.tot_tr_amt || 0)}</td>
                        <td style="text-align:right; font-weight:700">${GSTUI.formatINR(r.tot_rng_bal || 0)}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>

          <div class="btn-grid">
            <button type="button" class="btn btn-lg btn-primary" id="btn-led-stmt-pdf">${GSTUI.ICONS.download} Open PDF</button>
            <button type="button" class="btn btn-lg" id="btn-led-stmt-share">${GSTUI.ICONS.upload} Share PDF</button>
          </div>
        `
      );

      document.getElementById('btn-led-stmt-refresh').onclick = async () => {
        const valid = await ensureSessionFn(tp);
        if (!valid) return;
        try {
          GSTUI.toast('Refreshing statement...', 'info', 1400);
          const fresh = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(fy, getSettings())
            : await GSTPremiumApi.fetchCreditLedgerStatement(fy, getSettings());
          await GSTDB.saveLedgerStatement(tp.gstin, fy, ledgerType, fresh);
          if (typeof onCacheUpdated === 'function') onCacheUpdated();
          GSTUI.closeSheet();
          openLedgerStatementPro(tp, fy, ledgerType, ensureSessionFn, onCacheUpdated);
        } catch (err) {
          GSTUI.toast(err.message || 'Refresh failed.', 'error');
        }
      };

      const exportStmtPdf = async (share) => {
        try {
          const docDef = isCash
            ? GSTPremiumPdf.buildCashLedgerStatementPdfDocDef(tp, stmt, fyLabel)
            : GSTPremiumPdf.buildCreditLedgerStatementPdfDocDef(tp, stmt, fyLabel);
          const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
          const fileName = `${isCash ? 'CashLedger' : 'CreditLedger'}_${tp.gstin}_FY${fyLabel}.pdf`;
          await dispatchBase64File({ base64, fileName, mimeType: 'application/pdf', share, saveToDownloads: false });
          GSTUI.toast(share ? `Sharing ${fileName}...` : `Opened ${fileName}`, 'success');
        } catch (err) {
          GSTUI.toast(err.message || 'Ledger PDF failed.', 'error');
        }
      };

      document.getElementById('btn-led-stmt-pdf').onclick = () => exportStmtPdf(false);
      document.getElementById('btn-led-stmt-share').onclick = () => exportStmtPdf(true);
    });
  }

  // -------------------- SMART CHALLAN LIST & RECEIPT PDF --------------------
  function renderChallanCardsHtml(list, fyLabel) {
    if (!Array.isArray(list) || list.length === 0) {
      return `<div style="padding:12px; text-align:center; font-size:12px; color:var(--text-muted)">No challans cached for FY ${GSTUI.esc(fyLabel)}. Tap <strong>Sync FY</strong> above.</div>`;
    }
    return list
      .map(
        (c) => `
        <div class="auth-card" style="margin-bottom:8px; padding:10px 12px">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
            <div style="min-width:0">
              <div style="display:flex; align-items:center; gap:5px">
                <span class="mono" style="font-weight:800; font-size:12.5px; color:var(--text)">CPIN: ${GSTUI.esc(c.cpin)}</span>
                ${c.receiptData ? '<span class="type-badge type-einvoice" style="font-size:9px; padding:1px 5px">Offline</span>' : ''}
              </div>
              <div style="font-size:11px; color:var(--text-muted); margin-top:2px">
                ${GSTUI.esc(c.payment_dt || c.pymntDt || c.chln_cre_dt || '')} · Mode: ${GSTUI.esc(c.payment_mod || '-')} · <strong>${GSTUI.esc(c.status === 'S' ? 'Paid' : c.status || 'Paid')}</strong>
              </div>
            </div>
            <div style="text-align:right; flex-shrink:0">
              <div style="font-weight:800; font-size:13.5px; color:var(--primary)" class="tabular">${GSTUI.formatINR(c.total_amt || 0)}</div>
              <div style="display:flex; gap:5px; margin-top:4px; justify-content:flex-end">
                <button type="button" class="btn btn-sm" data-chln-pdf="${GSTUI.esc(c.cpin)}" data-share="0" style="height:26px; padding:0 8px; font-size:11px">PDF</button>
                <button type="button" class="btn btn-sm" data-chln-pdf="${GSTUI.esc(c.cpin)}" data-share="1" style="height:26px; padding:0 8px; font-size:11px">Share</button>
              </div>
            </div>
          </div>
        </div>
      `
      )
      .join('');
  }

  function bindChallanRowHandlers(tp, fy, containerEl, ensureSessionFn) {
    if (!containerEl) return;
    containerEl.querySelectorAll('[data-chln-pdf]').forEach((btn) => {
      btn.onclick = async () => {
        const cpin = btn.dataset.chlnPdf;
        const share = btn.dataset.share === '1';

        GSTPremiumLicense.ensureProForFy(fy, async () => {
          btn.disabled = true;
          try {
            const cachedList = await GSTDB.getChallansForFY(tp.gstin, fy);
            const cachedItem = cachedList.find((x) => String(x.cpin) === String(cpin));
            let receipt = cachedItem && cachedItem.receiptData ? cachedItem.receiptData : null;

            if (!receipt) {
              const valid = await ensureSessionFn(tp);
              if (!valid) {
                btn.disabled = false;
                return;
              }
              GSTUI.toast(`Fetching Challan ${cpin} receipt...`, 'info', 1600);
              receipt = await GSTPremiumApi.fetchChallanReceiptData(cpin, getSettings());
              await GSTDB.saveChallanReceipt(tp.gstin, fy, cpin, receipt);
            }

            const docDef = GSTPremiumPdf.buildChallanReceiptPdfDocDef(receipt);
            const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
            const fileName = `Challan_${cpin}_${tp.gstin}.pdf`;
            await dispatchBase64File({ base64, fileName, mimeType: 'application/pdf', share, saveToDownloads: false });
            GSTUI.toast(share ? `Sharing ${fileName}...` : `Opened ${fileName}`, 'success');
          } catch (err) {
            GSTUI.toast(err.message || 'Challan receipt download failed.', 'error', 4000);
          } finally {
            btn.disabled = false;
          }
        });
      };
    });
  }

  async function fetchAndRenderChallans(tp, fy, containerEl, ensureSessionFn, options = {}) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const valid = await ensureSessionFn(tp);
    if (!valid) return;

    containerEl.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; color:var(--text-muted)">Smart syncing PMT-06 challans across quarters for FY ${GSTUI.esc(fyLabel)}...</div>`;
    try {
      const list = await GSTPremiumApi.fetchSmartChallanHistory(tp.gstin, fy, getSettings(), options);
      containerEl.innerHTML = renderChallanCardsHtml(list, fyLabel);
      bindChallanRowHandlers(tp, fy, containerEl, ensureSessionFn);
      GSTUI.toast(`Loaded ${list.length} challan(s) for FY ${fyLabel}.`, 'success');
    } catch (err) {
      containerEl.innerHTML = `<div style="padding:12px; color:var(--rose); font-size:12px">${GSTUI.esc(err.message || 'Failed to load challans.')}</div>`;
    }
  }

  function openCustomChallanRangeSheet(tp, fy, containerEl, ensureSessionFn) {
    const { fyStart, effectiveEnd } = GSTPremiumApi.getFyDateBounds(fy);
    const toIso = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    GSTUI.openSheet(
      'Custom Challan Date Range',
      `
        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 10px">
          Select any date range. Ranges longer than 90 days are automatically split into safe windows so GSTN never blocks the search.
        </p>
        <div class="btn-grid">
          <div class="field">
            <label for="chln-from-dt">From Date</label>
            <input type="date" class="input" id="chln-from-dt" value="${toIso(fyStart)}" />
          </div>
          <div class="field">
            <label for="chln-to-dt">To Date</label>
            <input type="date" class="input" id="chln-to-dt" value="${toIso(effectiveEnd < fyStart ? fyStart : effectiveEnd)}" />
          </div>
        </div>
        <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-run-custom-chln" style="margin-top:8px">
          ${GSTUI.ICONS.refresh} Fetch Challans in Range
        </button>
      `
    );

    document.getElementById('btn-run-custom-chln').onclick = async () => {
      const fVal = document.getElementById('chln-from-dt').value;
      const tVal = document.getElementById('chln-to-dt').value;
      if (!fVal || !tVal) {
        GSTUI.toast('Select both From and To dates.', 'warning');
        return;
      }
      const start = new Date(`${fVal}T00:00:00`);
      const end = new Date(`${tVal}T00:00:00`);
      if (end < start) {
        GSTUI.toast('To Date must be after From Date.', 'warning');
        return;
      }
      GSTUI.closeSheet();
      await fetchAndRenderChallans(tp, fy, containerEl, ensureSessionFn, {
        customStart: start,
        customEnd: end,
      });
    };
  }

  global.GSTPremiumUI = {
    isFyPdfEligible,
    isSupportedPdfReturn,
    handleSingleReturnPdfAction,
    openBatchReturnPdfSheet,
    renderReturnWorkspaceView,
    renderCertificatesRowsHtml,
    bindCertificateButtons,
    syncLedgerBalancesFree,
    openLedgerStatementPro,
    renderChallanCardsHtml,
    bindChallanRowHandlers,
    fetchAndRenderChallans,
    openCustomChallanRangeSheet,
  };
})(window);
