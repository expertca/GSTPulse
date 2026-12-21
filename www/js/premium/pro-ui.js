(function (global) {
  'use strict';

  const SUPPORTED_PDF_RETURNS = new Set(['GSTR1', 'GSTR3B', 'CMP08', 'GSTR7']);
  const MIN_PDF_FY = 2017; // Supports FY 2017-18 onward PDFs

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

  function openBrowserPdfModal({ base64, fileName, title }) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);

    GSTUI.openSheet(
      title || fileName,
      `
        <div class="btn-grid" style="margin-bottom:10px">
          <button type="button" class="btn btn-primary btn-sm" id="web-pdf-dl-btn">${GSTUI.ICONS.download} Download PDF</button>
          <button type="button" class="btn btn-sm" id="web-pdf-share-btn">${GSTUI.ICONS.upload} Share</button>
        </div>
        <div style="border:1px solid var(--border); border-radius:10px; overflow:hidden; height:62vh; background:#cbd5e1">
          <iframe src="${url}" title="${GSTUI.esc(fileName)}" style="width:100%; height:100%; border:0"></iframe>
        </div>
      `
    );

    const triggerDownload = () => {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      GSTUI.toast(`Downloaded ${fileName}`, 'success');
    };

    const dlBtn = document.getElementById('web-pdf-dl-btn');
    if (dlBtn) dlBtn.onclick = triggerDownload;

    const shBtn = document.getElementById('web-pdf-share-btn');
    if (shBtn) {
      shBtn.onclick = async () => {
        try {
          const fileObj = new File([blob], fileName, { type: 'application/pdf' });
          if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
            await navigator.share({ title: title || fileName, files: [fileObj] });
            return;
          }
        } catch {}
        triggerDownload();
      };
    }
  }

  async function dispatchBase64File({ base64, fileName, mimeType = 'application/pdf', share = false, saveToDownloads = false, title }) {
    const plugin = getPremiumPlugin();
    const isPdf = String(mimeType || '').toLowerCase() === 'application/pdf';

    if (!share && isPdf) {
      if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.openPdfViewer === 'function') {
        return plugin.openPdfViewer({
          base64,
          fileName,
          title: title || fileName,
        });
      }
      openBrowserPdfModal({ base64, fileName, title });
      return { opened: true, fileName };
    }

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
        share: true,
      });
    }
    return { saved: true, fileName: zipFileName };
  }

  async function getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, options = {}) {
    if (!isFyPdfEligible(fy)) {
      throw new Error('Return PDFs are available from FY 2017-18 onward.');
    }
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype, fy)) {
      throw new Error(`${rtype} PDF export is coming soon.`);
    }

    if (String(retRow.status || '').toLowerCase() !== 'filed') {
      throw new Error('Only filed returns can be exported as PDF.');
    }

    if (!options.forceRefresh && global.GSTDB && typeof GSTDB.getReturnPayload === 'function') {
      const cached = await GSTDB.getReturnPayload(tp.gstin, fy, rtype, retRow.periodKey);
      const cachedSt = String((cached && cached.formDetails && cached.formDetails.status) || '').toUpperCase();
      if (cached && cachedSt === 'FIL') {
        return { bundle: cached, fromCache: true };
      }
    }

    const valid = await ensureSessionFn(tp);
    if (!valid) {
      return { bundle: null, needsLogin: true };
    }

    const rtnPrd = GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey, rtype);
    const settings = getSettings();
    let bundle;
    if (rtype === 'GSTR1') {
      bundle = await GSTPremiumApi.fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings);
    } else if (rtype === 'GSTR3B') {
      bundle = await GSTPremiumApi.fetchGstr3bPdfBundle(tp, rtnPrd, uPref, settings);
    } else if (rtype === 'GSTR7') {
      bundle = await GSTPremiumApi.fetchGstr7PdfBundle(tp, rtnPrd, settings);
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
    const rtnPrd = bundle.rtnPrd || GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey, rtype);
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
    if (rtype === 'GSTR7') {
      bundle.taxpayer = { legalName: tp.legalName || '', tradeName: tp.tradeName || '' };
      const docDef = GSTPremiumPdf.buildGstr7PdfDocDef(bundle);
      const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
      return { fileName: `GSTR7_${tp.gstin}_${rtnPrd}.pdf`, base64 };
    }
    const docDef = GSTPremiumPdf.buildGstr3bPdfDocDef(bundle);
    const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
    return { fileName: `GSTR3B_${tp.gstin}_${rtnPrd}.pdf`, base64 };
  }

  async function handleSingleReturnPdfAction(tp, retRow, fy, uPref, shareMode, ensureSessionFn, onCacheUpdated, options = {}) {
    if (!isFyPdfEligible(fy)) {
      GSTUI.toast('PDF export is available from FY 2017-18 onward.', 'info');
      return;
    }
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype, fy)) {
      GSTUI.toast(`${rtype} PDF download is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      try {
        GSTUI.toast(`Preparing ${rtype} (${retRow.taxp || retRow.periodKey}) PDF...`, 'info', 1600);
        const res = await getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, options);
        if (res.needsLogin || !res.bundle) return;

        const generated = await renderReturnBundleToPdf(tp, retRow, fy, uPref, res.bundle);
        await dispatchBase64File({
          base64: generated.base64,
          fileName: generated.fileName,
          mimeType: 'application/pdf',
          share: Boolean(shareMode),
          saveToDownloads: false,
          title: `${tp.alias || tp.tradeName} · ${rtype} (${retRow.taxp || retRow.periodKey})`,
        });
        if (!res.fromCache && typeof onCacheUpdated === 'function') {
          onCacheUpdated();
        }
        if (shareMode) {
          GSTUI.toast(`Sharing ${generated.fileName}...`, 'success');
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to generate return PDF.', 'error', 4000);
      }
    });
  }

  async function openBatchReturnPdfSheet(tp, fy, returns, prefs, ensureSessionFn, onCacheUpdated) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    if (!isFyPdfEligible(fy)) {
      GSTUI.toast(`Bulk ZIP PDFs are supported from FY 2017-18 onward.`, 'info', 3400);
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

          <div class="btn-grid">
            <button type="button" class="btn btn-primary" id="btn-bpdf-zip-share">
              ${GSTUI.ICONS.upload} Share ZIP
            </button>
            <button type="button" class="btn" id="btn-bpdf-zip-save">
              ${GSTUI.ICONS.download} Save ZIP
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

  // -------------------- CERTIFICATES (FREE — PROFILE TAB) --------------------
  function renderCertificatesRowsHtml(certs, cachedPdfsMap = {}) {
    if (!Array.isArray(certs) || certs.length === 0) {
      return `<div style="font-size:12px; color:var(--text-muted); padding:6px 0">Tap <strong>Fetch</strong> to load Registration &amp; Tax Certificates.</div>`;
    }
    return certs
      .map((c, idx) => {
        const hasDoc = c && c.docid !== null && c.docid !== undefined && c.applnId !== null && c.applnId !== undefined;
        const isCached = hasDoc && Boolean(cachedPdfsMap && cachedPdfsMap[String(c.docid)]);
        return `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 0; border-top:1px solid var(--border)">
            <div style="min-width:0">
              <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap">
                <span style="font-size:12.5px; font-weight:700; color:var(--text)">${GSTUI.esc(c.frmno || 'Certificate')}</span>
                ${isCached ? '<span class="type-badge type-einvoice" style="font-size:8.5px; padding:1px 4px">Offline</span>' : ''}
              </div>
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

  function bindCertificateButtons(tp, certs, ensureSessionFn) {
    document.querySelectorAll('[data-cert-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = certs[Number(btn.dataset.certIdx)];
        if (!item || !item.docid || !item.applnId) return;
        const share = btn.dataset.share === '1';
        const docKey = String(item.docid);
        btn.disabled = true;
        try {
          const snap = (await GSTDB.getAuthSnapshot(tp.gstin)) || {};
          const cachedPdfs = Object.assign({}, snap.certPdfs || {});
          let b64 = cachedPdfs[docKey] || '';

          if (!b64) {
            if (typeof ensureSessionFn === 'function') {
              const valid = await ensureSessionFn(tp);
              if (!valid) {
                btn.disabled = false;
                return;
              }
            }
            GSTUI.toast(`Downloading ${item.frmno || 'Certificate'} PDF...`, 'info', 1600);
            b64 = await GSTPremiumApi.fetchCertificatePdfBase64(item.docid, item.applnId, getSettings());
            cachedPdfs[docKey] = b64;
            await GSTDB.saveAuthSnapshot(tp.gstin, { certPdfs: cachedPdfs });
            const listEl = document.getElementById('cd-certs-list');
            if (listEl) {
              listEl.innerHTML = renderCertificatesRowsHtml(certs, cachedPdfs);
              bindCertificateButtons(tp, certs, ensureSessionFn);
            }
          }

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
          if (share) GSTUI.toast(`Sharing ${fileName}...`, 'success');
        } catch (err) {
          GSTUI.toast(err.message || 'Certificate download failed. Please sign in to GST Portal and retry.', 'error', 4000);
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
    GSTUI.toast('Refreshing Cash, Credit & RCM Ledger balances...', 'info', 1600);

    try {
      const [dashLedger, cashBal, itcBal, rcmBal] = await Promise.all([
        GSTApi.fetchItcCashLedger(settings).catch(() => null),
        GSTPremiumApi.fetchCashBalance(settings).catch(() => null),
        GSTPremiumApi.fetchCreditBalance(settings).catch(() => null),
        GSTPremiumApi.fetchRcmClosingBalance(settings).catch(() => null),
      ]);

      const snapUpdate = {};
      if (dashLedger) snapUpdate.ledger = dashLedger;
      if (cashBal) snapUpdate.cashBalance = cashBal;
      if (itcBal) snapUpdate.itcBalance = itcBal;
      if (rcmBal) snapUpdate.rcmBalance = rcmBal;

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

  function isoToDDMMYYYY(isoStr) {
    const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${m[3]}/${m[2]}/${m[1]}`;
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
            ? await GSTPremiumApi.fetchCashLedgerStatement(fy, getSettings(), null, tp.activeFrom || '')
            : await GSTPremiumApi.fetchCreditLedgerStatement(fy, getSettings(), null, tp.activeFrom || '');
          await GSTDB.saveLedgerStatement(tp.gstin, fy, ledgerType, stmt);
          if (typeof onCacheUpdated === 'function') onCacheUpdated();
        } catch (err) {
          GSTUI.toast(err.message || 'Failed to load ledger statement.', 'error', 4000);
          return;
        }
      }

      const { fyStart, effectiveEnd } = GSTPremiumApi.getFyDateBounds(fy, tp.activeFrom || '');
      const toIso = (d) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const minAttr = tp.activeFrom ? `min="${GSTUI.esc(tp.activeFrom)}"` : '';
      const defaultFromIso = toIso(fyStart);
      const defaultToIso = toIso(effectiveEnd < fyStart ? fyStart : effectiveEnd);

      const renderRowsHtml = (stObj) => {
        const rows = Array.isArray(stObj && stObj.tr) ? stObj.tr : [];
        if (rows.length === 0) {
          return '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:14px">No entries found for this range.</td></tr>';
        }
        return rows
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
          .join('');
      };

      const title = isCash ? `Cash Ledger Statement · FY ${fyLabel}` : `Credit (ITC) Statement · FY ${fyLabel}`;
      GSTUI.openSheet(
        title,
        `
          <div class="preview-box" style="margin-top:0">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px">
              <div id="led-stmt-meta" style="font-size:12px; font-weight:700">Period: ${GSTUI.esc(stmt.fr_dt || '')} – ${GSTUI.esc(stmt.to_dt || '')} · ${stmt.tr.length} entries</div>
              <button type="button" class="copy-pill" id="btn-led-stmt-refresh" style="padding:2px 8px; font-size:10.5px">${GSTUI.ICONS.refresh} Full FY</button>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr auto; gap:6px; align-items:end">
              <div>
                <label for="led-stmt-from" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">From</label>
                <input type="date" class="input" id="led-stmt-from" ${minAttr} value="${defaultFromIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
              </div>
              <div>
                <label for="led-stmt-to" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">To</label>
                <input type="date" class="input" id="led-stmt-to" ${minAttr} value="${defaultToIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="btn-led-stmt-range" style="height:34px; padding:0 10px">Fetch</button>
            </div>
          </div>

          <div style="max-height:260px; overflow-y:auto; margin-bottom:12px">
            <table class="hist-table tabular">
              <thead><tr><th>Date / Ref</th><th>Particulars</th><th>Dr/Cr</th><th style="text-align:right">Amount</th><th style="text-align:right">Bal</th></tr></thead>
              <tbody id="led-stmt-tbody">${renderRowsHtml(stmt)}</tbody>
            </table>
          </div>

          <div class="btn-grid">
            <button type="button" class="btn btn-primary" id="btn-led-stmt-pdf">${GSTUI.ICONS.download} Open PDF</button>
            <button type="button" class="btn" id="btn-led-stmt-share">${GSTUI.ICONS.upload} Share PDF</button>
          </div>
        `
      );

      let activeStmt = stmt;

      document.getElementById('btn-led-stmt-refresh').onclick = async () => {
        const valid = await ensureSessionFn(tp);
        if (!valid) return;
        try {
          GSTUI.toast('Refreshing full FY statement...', 'info', 1400);
          const fresh = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(fy, getSettings(), null, tp.activeFrom || '')
            : await GSTPremiumApi.fetchCreditLedgerStatement(fy, getSettings(), null, tp.activeFrom || '');
          await GSTDB.saveLedgerStatement(tp.gstin, fy, ledgerType, fresh);
          if (typeof onCacheUpdated === 'function') onCacheUpdated();
          activeStmt = fresh;
          document.getElementById('led-stmt-meta').textContent = `Period: ${fresh.fr_dt || ''} – ${fresh.to_dt || ''} · ${fresh.tr.length} entries`;
          document.getElementById('led-stmt-tbody').innerHTML = renderRowsHtml(fresh);
        } catch (err) {
          GSTUI.toast(err.message || 'Refresh failed.', 'error');
        }
      };

      document.getElementById('btn-led-stmt-range').onclick = async () => {
        const fIso = document.getElementById('led-stmt-from').value;
        const tIso = document.getElementById('led-stmt-to').value;
        if (!fIso || !tIso) {
          GSTUI.toast('Select both From and To dates.', 'warning');
          return;
        }
        if (tp.activeFrom && fIso < tp.activeFrom) {
          GSTUI.toast(`From Date cannot precede registration (${GSTEngine.formatShortDate(tp.activeFrom)}).`, 'warning');
          return;
        }
        if (tIso < fIso) {
          GSTUI.toast('To Date must be after From Date.', 'warning');
          return;
        }
        const valid = await ensureSessionFn(tp);
        if (!valid) return;
        try {
          const customRange = { fdate: isoToDDMMYYYY(fIso), tdate: isoToDDMMYYYY(tIso) };
          GSTUI.toast(`Fetching ${customRange.fdate} – ${customRange.tdate}...`, 'info', 1400);
          const customStmt = isCash
            ? await GSTPremiumApi.fetchCashLedgerStatement(fy, getSettings(), customRange, tp.activeFrom || '')
            : await GSTPremiumApi.fetchCreditLedgerStatement(fy, getSettings(), customRange, tp.activeFrom || '');
          activeStmt = customStmt;
          document.getElementById('led-stmt-meta').textContent = `Period: ${customRange.fdate} – ${customRange.tdate} · ${(customStmt.tr || []).length} entries`;
          document.getElementById('led-stmt-tbody').innerHTML = renderRowsHtml(customStmt);
        } catch (err) {
          GSTUI.toast(err.message || 'Custom range fetch failed.', 'error');
        }
      };

      const exportStmtPdf = async (share) => {
        try {
          const docDef = isCash
            ? GSTPremiumPdf.buildCashLedgerStatementPdfDocDef(tp, activeStmt, fyLabel)
            : GSTPremiumPdf.buildCreditLedgerStatementPdfDocDef(tp, activeStmt, fyLabel);
          const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
          const fileName = `${isCash ? 'CashLedger' : 'CreditLedger'}_${tp.gstin}_FY${fyLabel}.pdf`;
          await dispatchBase64File({
            base64,
            fileName,
            mimeType: 'application/pdf',
            share,
            saveToDownloads: false,
            title: `${tp.alias || tp.tradeName} · ${title}`,
          });
          if (share) GSTUI.toast(`Sharing ${fileName}...`, 'success');
        } catch (err) {
          GSTUI.toast(err.message || 'Ledger PDF failed.', 'error');
        }
      };

      document.getElementById('btn-led-stmt-pdf').onclick = () => exportStmtPdf(false);
      document.getElementById('btn-led-stmt-share').onclick = () => exportStmtPdf(true);
    });
  }

  // -------------------- SMART CHALLAN TABLE & RECEIPT PDF --------------------
  function renderChallanCardsHtml(list, fyLabel, isProActive = false) {
    if (!Array.isArray(list) || list.length === 0) {
      return `<div style="padding:12px; text-align:center; font-size:12px; color:var(--text-muted)">No challans cached for FY ${GSTUI.esc(fyLabel)}. Tap <strong>Sync FY</strong> above.</div>`;
    }
    return `
      <table class="hist-table tabular">
        <thead>
          <tr>
            <th>CPIN / Date</th>
            <th>Mode / Status</th>
            <th style="text-align:right">Amount</th>
            ${isProActive ? '<th style="text-align:right">Receipt</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${list
            .map((c) => {
              const CHLN_STATUS_MAP = { S: 'Paid', F: 'Failed' };
              const CHLN_MODE_MAP = { EPY: 'E-Payment', OTC: 'Over The Counter', NER: 'NEFT/RTGS' };
              const CHLN_SUB_MODE_MAP = { CA: 'Cash', CQ: 'Cheque', DD: 'Demand Draft', IB: 'Net Banking', DC: 'Debit Card', CC: 'Credit Card', UP: 'UPI' };
              const rawDt = String(c.payment_dt || c.pymntDt || c.chln_cre_dt || '-').trim();
              const dtStr = rawDt.split(/[ T]/)[0] || '-';
              const rawMode = String(c.payment_mod || '').trim().toUpperCase();
              const modeLabel = CHLN_MODE_MAP[rawMode] || (rawMode ? rawMode : '-');
              const rawSub = String(c.sub_pay_mod || c.sub_pay_mode || c.subPayMod || c.sub_mode || c.subMode || '').trim().toUpperCase();
              const subLabel = CHLN_SUB_MODE_MAP[rawSub] || rawSub;
              const fullModeStr = subLabel ? `${modeLabel} · ${subLabel}` : modeLabel;
              const rawStatus = String(c.status || '').trim().toUpperCase();
              const statusLabel = CHLN_STATUS_MAP[rawStatus] || (rawStatus ? rawStatus : 'Unknown');
              const chipCls = rawStatus === 'S' ? 'chln-chip-paid' : rawStatus === 'F' ? 'chln-chip-failed' : 'chln-chip-other';
              return `
                <tr>
                  <td style="word-break:break-word; overflow-wrap:anywhere">
                    <div class="mono" style="font-weight:700; font-size:11px; color:var(--text); word-break:break-all">${GSTUI.esc(c.cpin)}</div>
                    <div style="font-size:10px; color:var(--text-muted); margin-top:2px">${GSTUI.esc(dtStr)}</div>
                    ${isProActive && c.receiptData ? '<span class="type-badge type-einvoice" style="display:inline-block; font-size:8.5px; padding:1px 5px; margin-top:3px">Offline</span>' : ''}
                  </td>
                  <td style="white-space:normal; word-break:break-word; overflow-wrap:anywhere; max-width:130px; line-height:1.35">
                    <div style="font-size:10.5px; color:var(--text-secondary); white-space:normal; word-break:break-word">${GSTUI.esc(fullModeStr)}</div>
                    <div style="margin-top:3px"><span class="chln-chip ${chipCls}">${GSTUI.esc(statusLabel)}</span></div>
                  </td>
                  <td style="text-align:right; font-weight:800; color:var(--primary)">${GSTUI.formatINR(c.total_amt || 0)}</td>
                  ${
                    isProActive
                      ? `<td style="text-align:right">
                          <div style="display:inline-flex; align-items:center; gap:4px">
                            <button type="button" class="copy-pill" data-chln-pdf="${GSTUI.esc(c.cpin)}" data-share="0" style="padding:2px 6px; font-size:10px; color:var(--primary); border-color:var(--primary-border)">PDF</button>
                            <button type="button" class="copy-pill" data-chln-pdf="${GSTUI.esc(c.cpin)}" data-share="1" style="padding:2px 6px; font-size:10px">${GSTUI.ICONS.upload}</button>
                          </div>
                        </td>`
                      : ''
                  }
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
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
            await dispatchBase64File({
              base64,
              fileName,
              mimeType: 'application/pdf',
              share,
              saveToDownloads: false,
              title: `${tp.alias || tp.tradeName} · Challan ${cpin}`,
            });
            if (share) GSTUI.toast(`Sharing ${fileName}...`, 'success');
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

    const isProActive = Boolean(global.GSTPremiumLicense && GSTPremiumLicense.isFyUnlocked(fy));
    containerEl.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; color:var(--text-muted)">Smart syncing PMT-06 challans across quarters for FY ${GSTUI.esc(fyLabel)}...</div>`;
    try {
      const fetchOpts = Object.assign({ activeFrom: tp.activeFrom || '' }, options);
      const list = await GSTPremiumApi.fetchSmartChallanHistory(tp.gstin, fy, getSettings(), fetchOpts);
      if (global.GSTDB && typeof GSTDB.upsertChallans === 'function') {
        await GSTDB.upsertChallans(tp.gstin, fy, list);
      }
      containerEl.innerHTML = renderChallanCardsHtml(list, fyLabel, isProActive);
      bindChallanRowHandlers(tp, fy, containerEl, ensureSessionFn);
      GSTUI.toast(`Loaded ${list.length} challan(s) for FY ${fyLabel}.`, 'success');
    } catch (err) {
      containerEl.innerHTML = `<div style="padding:12px; color:var(--rose); font-size:12px">${GSTUI.esc(err.message || 'Failed to load challans.')}</div>`;
    }
  }

  function openCustomChallanRangeSheet(tp, fy, containerEl, ensureSessionFn) {
    const { fyStart, effectiveEnd } = GSTPremiumApi.getFyDateBounds(fy, tp.activeFrom || '');
    const toIso = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const minAttr = tp.activeFrom ? `min="${GSTUI.esc(tp.activeFrom)}"` : '';

    GSTUI.openSheet(
      'Custom Challan Date Range',
      `
        <p style="font-size:12px; color:var(--text-secondary); margin:0 0 10px">
          Select any date range${tp.activeFrom ? ` on or after registration (${GSTEngine.formatShortDate(tp.activeFrom)})` : ''}. Ranges longer than 90 days are automatically split into safe windows.
        </p>
        <div class="btn-grid">
          <div class="field">
            <label for="chln-from-dt">From Date</label>
            <input type="date" class="input" id="chln-from-dt" ${minAttr} value="${toIso(fyStart)}" />
          </div>
          <div class="field">
            <label for="chln-to-dt">To Date</label>
            <input type="date" class="input" id="chln-to-dt" ${minAttr} value="${toIso(effectiveEnd < fyStart ? fyStart : effectiveEnd)}" />
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-full" id="btn-run-custom-chln" style="margin-top:8px">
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
      if (tp.activeFrom && fVal < tp.activeFrom) {
        GSTUI.toast(`From Date cannot be before registration date (${GSTEngine.formatShortDate(tp.activeFrom)}).`, 'warning');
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

  async function openRcmLedgerPro(tp, fy, ensureSessionFn) {
    const fyNum = parseInt(String(fy), 10);
    if (fyNum < 2024) {
      GSTUI.toast('RCM Liability/ITC Statement is live from August 2024 (FY 2024-25 onward).', 'info', 3000);
      return;
    }
    const fyLabel = `${fyNum}-${String(fyNum + 1).slice(-2)}`;
    const rcmMinIso = '2024-08-01';
    const minEffectiveIso = tp.activeFrom && tp.activeFrom > rcmMinIso ? tp.activeFrom : rcmMinIso;

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      const valid = await ensureSessionFn(tp);
      if (!valid) return;

      GSTUI.toast(`Fetching RCM Ledger for FY ${fyLabel}...`, 'info', 1600);
      try {
        const [clsRes, detRes] = await Promise.all([
          GSTPremiumApi.fetchRcmClosingBalance(getSettings()).catch(() => null),
          GSTPremiumApi.fetchRcmLedgerStatement(fy, getSettings(), tp.activeFrom || ''),
        ]);
        const cls = (detRes && detRes.clsbal) || (clsRes && clsRes.clsBal) || {};

        const { fyStart, effectiveEnd } = GSTPremiumApi.getFyDateBounds(fyNum, minEffectiveIso);
        const toIso = (d) =>
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const defaultFromIso = toIso(fyStart);
        const defaultToIso = toIso(effectiveEnd < fyStart ? fyStart : effectiveEnd);

        const renderRcmRowsHtml = (dObj) => {
          const rows = Array.isArray(dObj && dObj.tr) ? dObj.tr : [];
          if (rows.length === 0) {
            return '<tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:14px">No RCM ledger entries in this period.</td></tr>';
          }
          return rows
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
        };

        let activeRcm = detRes;

        GSTUI.openSheet(
          `RCM Liability / ITC · FY ${fyLabel}`,
          `
            <div class="preview-box" style="margin-top:0">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px">
                <div id="rcm-stmt-meta" style="font-size:12px; font-weight:700">Period: ${GSTUI.esc((detRes && detRes.frdt) || '')} – ${GSTUI.esc((detRes && detRes.todt) || '')} · ${(detRes.tr || []).length} entries</div>
                <button type="button" class="copy-pill" id="btn-rcm-stmt-fy" style="padding:2px 8px; font-size:10.5px">${GSTUI.ICONS.refresh} Full FY</button>
              </div>
              <div style="font-size:11px; color:var(--text-secondary); margin-bottom:8px" class="tabular">
                Closing Bal — IGST: ${GSTUI.formatINR(cls.igst ?? cls.iamt ?? 0)} · CGST: ${GSTUI.formatINR(cls.cgst ?? cls.camt ?? 0)} · SGST: ${GSTUI.formatINR(cls.sgst ?? cls.samt ?? 0)} · Cess: ${GSTUI.formatINR(cls.cess ?? cls.csamt ?? 0)}
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr auto; gap:6px; align-items:end">
                <div>
                  <label for="rcm-stmt-from" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">From</label>
                  <input type="date" class="input" id="rcm-stmt-from" min="${minEffectiveIso}" value="${defaultFromIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
                </div>
                <div>
                  <label for="rcm-stmt-to" style="display:block; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:2px">To</label>
                  <input type="date" class="input" id="rcm-stmt-to" min="${minEffectiveIso}" value="${defaultToIso}" style="height:34px; font-size:11.5px; padding:0 7px" />
                </div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-rcm-stmt-range" style="height:34px; padding:0 10px">Fetch</button>
              </div>
            </div>

            <div style="max-height:250px; overflow-y:auto; margin-bottom:12px">
              <table class="hist-table tabular">
                <thead><tr><th>Date / Ref</th><th>Particulars</th><th style="text-align:right">3.1(d)</th><th style="text-align:right">4(A)2+3</th><th style="text-align:right">Closing</th></tr></thead>
                <tbody id="rcm-stmt-tbody">${renderRcmRowsHtml(detRes)}</tbody>
              </table>
            </div>

            <div class="btn-grid">
              <button type="button" class="btn btn-primary" id="btn-rcm-stmt-pdf">${GSTUI.ICONS.download} Open PDF</button>
              <button type="button" class="btn" id="btn-rcm-stmt-share">${GSTUI.ICONS.upload} Share PDF</button>
            </div>
          `
        );

        document.getElementById('btn-rcm-stmt-fy').onclick = async () => {
          const ok = await ensureSessionFn(tp);
          if (!ok) return;
          try {
            GSTUI.toast(`Refreshing FY ${fyLabel} RCM statement...`, 'info', 1400);
            const fresh = await GSTPremiumApi.fetchRcmLedgerStatement(fy, getSettings(), tp.activeFrom || '');
            activeRcm = fresh;
            document.getElementById('rcm-stmt-meta').textContent = `Period: ${fresh.frdt || ''} – ${fresh.todt || ''} · ${(fresh.tr || []).length} entries`;
            document.getElementById('rcm-stmt-tbody').innerHTML = renderRcmRowsHtml(fresh);
          } catch (err) {
            GSTUI.toast(err.message || 'Refresh failed.', 'error');
          }
        };

        document.getElementById('btn-rcm-stmt-range').onclick = async () => {
          const fIso = document.getElementById('rcm-stmt-from').value;
          const tIso = document.getElementById('rcm-stmt-to').value;
          if (!fIso || !tIso) {
            GSTUI.toast('Select both From and To dates.', 'warning');
            return;
          }
          if (fIso < minEffectiveIso) {
            GSTUI.toast(`From Date cannot precede ${GSTEngine.formatShortDate(minEffectiveIso)}.`, 'warning');
            return;
          }
          if (tIso < fIso) {
            GSTUI.toast('To Date must be after From Date.', 'warning');
            return;
          }
          const ok = await ensureSessionFn(tp);
          if (!ok) return;
          try {
            const customRange = { fdate: isoToDDMMYYYY(fIso), tdate: isoToDDMMYYYY(tIso) };
            GSTUI.toast(`Fetching RCM ${customRange.fdate} – ${customRange.tdate}...`, 'info', 1400);
            const customRes = await GSTPremiumApi.fetchRcmLedgerStatement(fy, getSettings(), tp.activeFrom || '', customRange);
            activeRcm = customRes;
            document.getElementById('rcm-stmt-meta').textContent = `Period: ${customRange.fdate} – ${customRange.tdate} · ${(customRes.tr || []).length} entries`;
            document.getElementById('rcm-stmt-tbody').innerHTML = renderRcmRowsHtml(customRes);
          } catch (err) {
            GSTUI.toast(err.message || 'Custom range fetch failed.', 'error');
          }
        };

        const exportRcmPdf = async (share) => {
          try {
            const docDef = GSTPremiumPdf.buildRcmLedgerStatementPdfDocDef(tp, activeRcm, fyLabel);
            const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
            const fileName = `RCMLedger_${tp.gstin}_FY${fyLabel}.pdf`;
            await dispatchBase64File({
              base64,
              fileName,
              mimeType: 'application/pdf',
              share,
              saveToDownloads: false,
              title: `${tp.alias || tp.tradeName} · RCM Ledger FY ${fyLabel}`,
            });
            if (share) GSTUI.toast(`Sharing ${fileName}...`, 'success');
          } catch (err) {
            GSTUI.toast(err.message || 'RCM Ledger PDF failed.', 'error');
          }
        };

        document.getElementById('btn-rcm-stmt-pdf').onclick = () => exportRcmPdf(false);
        document.getElementById('btn-rcm-stmt-share').onclick = () => exportRcmPdf(true);
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to load RCM Ledger.', 'error', 4000);
      }
    });
  }

  global.GSTPremiumUI = {
    dispatchBase64File,
    isFyPdfEligible,
    isSupportedPdfReturn,
    handleSingleReturnPdfAction,
    openBatchReturnPdfSheet,
    renderCertificatesRowsHtml,
    bindCertificateButtons,
    syncLedgerBalancesFree,
    openLedgerStatementPro,
    renderChallanCardsHtml,
    bindChallanRowHandlers,
    fetchAndRenderChallans,
    openCustomChallanRangeSheet,
    openRcmLedgerPro,
  };
})(window);
