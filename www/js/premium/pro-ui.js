(function (global) {
  'use strict';

  const SUPPORTED_PDF_RETURNS = new Set(['GSTR1', 'GSTR3B']);

  function isSupportedPdfReturn(returnType) {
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

  // Offline-first return bundle resolver: checks IndexedDB cache first so PDFs work without login!
  async function getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn, options = {}) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype)) {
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
    const bundle =
      rtype === 'GSTR1'
        ? await GSTPremiumApi.fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings)
        : await GSTPremiumApi.fetchGstr3bPdfBundle(tp, rtnPrd, uPref, settings);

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
    const docDef = GSTPremiumPdf.buildGstr3bPdfDocDef(bundle);
    const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
    return { fileName: `GSTR3B_${tp.gstin}_${rtnPrd}.pdf`, base64 };
  }

  async function handleSingleReturnPdfAction(tp, retRow, fy, uPref, shareMode, ensureSessionFn, onCacheUpdated) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype)) {
      GSTUI.toast(`${rtype} PDF download is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      try {
        GSTUI.toast(`Preparing ${rtype} (${retRow.taxp || retRow.periodKey}) PDF...`, 'info', 1800);
        const res = await getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn);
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
    const eligible = (returns || []).filter((r) => {
      const rt = String(r.returnType || '').toUpperCase();
      const st = String(r.status || '').toLowerCase();
      return isSupportedPdfReturn(rt) && st === 'filed';
    });

    if (eligible.length === 0) {
      GSTUI.toast(`No filed GSTR-1 or GSTR-3B returns found for FY ${fyLabel}.`, 'warning');
      return;
    }

    const cachedKeys = global.GSTDB ? await GSTDB.getCachedPayloadKeysForFY(tp.gstin, fy) : new Set();
    const presentTypes = Array.from(new Set(eligible.map((r) => String(r.returnType || '').toUpperCase())));

    GSTPremiumLicense.ensureProForFy(fy, () => {
      GSTUI.openSheet(
        `Bulk Return PDFs · FY ${fyLabel}`,
        `
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:10px">
            <button type="button" class="chip active" id="btn-bpdf-toggle-all">Toggle All (${eligible.length})</button>
            ${presentTypes
              .map(
                (rt) =>
                  `<button type="button" class="chip" data-bpdf-type-toggle="${GSTUI.esc(rt)}">${GSTUI.esc(rt === 'GSTR1' ? 'GSTR-1' : rt === 'GSTR3B' ? 'GSTR-3B' : rt)}</button>`
              )
              .join('')}
          </div>

          <div class="option-list" style="max-height:240px; overflow-y:auto; margin-bottom:12px">
            ${eligible
              .map((r, idx) => {
                const rt = String(r.returnType || '').toUpperCase();
                const isCached = cachedKeys.has(`${rt}_${String(r.periodKey || '').toUpperCase()}`);
                return `
                  <label class="option-row" style="cursor:pointer">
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

      const syncChipStates = () => {
        const boxes = Array.from(document.querySelectorAll('.bpdf-chk'));
        const allBtn = document.getElementById('btn-bpdf-toggle-all');
        if (allBtn) allBtn.classList.toggle('active', boxes.length > 0 && boxes.every((b) => b.checked));
        document.querySelectorAll('[data-bpdf-type-toggle]').forEach((chip) => {
          const rt = chip.dataset.bpdfTypeToggle;
          const typed = boxes.filter((b) => b.dataset.rtype === rt);
          chip.classList.toggle('active', typed.length > 0 && typed.every((b) => b.checked));
        });
      };

      document.getElementById('btn-bpdf-toggle-all').onclick = () => {
        const boxes = Array.from(document.querySelectorAll('.bpdf-chk'));
        const allChecked = boxes.every((b) => b.checked);
        boxes.forEach((b) => {
          b.checked = !allChecked;
        });
        syncChipStates();
      };

      document.querySelectorAll('[data-bpdf-type-toggle]').forEach((chip) => {
        chip.onclick = () => {
          const rt = chip.dataset.bpdfTypeToggle;
          const typed = Array.from(document.querySelectorAll(`.bpdf-chk[data-rtype="${rt}"]`));
          const allChecked = typed.every((b) => b.checked);
          typed.forEach((b) => {
            b.checked = !allChecked;
          });
          syncChipStates();
        };
      });

      document.querySelectorAll('.bpdf-chk').forEach((chk) => {
        chk.onchange = syncChipStates;
      });
      syncChipStates();

      const runBulkZip = async (shareZip) => {
        const chosen = Array.from(document.querySelectorAll('.bpdf-chk'))
          .filter((b) => b.checked)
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
          const zipName = `${tp.gstin}_FY${fyLabel}_Returns.zip`;
          await dispatchZipArchive({
            entries,
            zipFileName: zipName,
            share: shareZip,
            saveToDownloads: !shareZip,
            title: `${tp.alias || tp.tradeName} · FY ${fyLabel} Returns`,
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

  async function openReturnSummaryInspector(tp, retRow, fy, uPref, ensureSessionFn, onCacheUpdated) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (!isSupportedPdfReturn(rtype)) {
      GSTUI.toast(`${rtype} summary & PDF is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      try {
        GSTUI.toast(`Loading ${rtype} summary...`, 'info', 1400);
        const res = await getOrFetchReturnBundle(tp, retRow, fy, uPref, ensureSessionFn);
        if (res.needsLogin || !res.bundle) return;
        if (!res.fromCache && typeof onCacheUpdated === 'function') {
          onCacheUpdated();
        }
        const bundle = res.bundle;

        if (rtype === 'GSTR1') {
          const secList = (bundle.summary && bundle.summary.sec_sum) || [];
          const activeSecs = secList.filter(
            (s) => !String(s.sec_nm || '').includes('_') || s.sec_nm === 'TTL_LIAB' || s.sec_nm === 'DOC_ISSUE'
          );

          GSTUI.openSheet(
            `GSTR-1 Summary · ${retRow.taxp || retRow.periodKey}`,
            `
              <div class="preview-box" style="margin-top:0">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px">
                  <strong style="font-size:13.5px">${GSTUI.esc(tp.alias || tp.tradeName)}</strong>
                  <span class="type-badge type-einvoice">${res.fromCache ? 'Offline Cached' : 'Live Synced'}</span>
                </div>
                <div class="mono" style="font-size:11px; color:var(--text-secondary); margin-top:2px">ARN: ${GSTUI.esc(bundle.formDetails.arn || retRow.arn || '-')} · Filed: ${GSTUI.esc(bundle.formDetails.fil_dt || retRow.dof || '-')}</div>
              </div>

              <div style="max-height:260px; overflow-y:auto; margin-bottom:12px">
                <table class="hist-table tabular">
                  <thead><tr><th>Section</th><th>Rec</th><th>Taxable</th><th>Tax</th></tr></thead>
                  <tbody>
                    ${activeSecs
                      .filter((s) => Number(s.ttl_rec || 0) > 0 || s.sec_nm === 'TTL_LIAB')
                      .map(
                        (s) => `
                        <tr style="${s.sec_nm === 'TTL_LIAB' ? 'font-weight:800; background:var(--primary-soft)' : ''}">
                          <td>${GSTUI.esc(s.sec_nm)}</td>
                          <td>${s.ttl_rec ?? 0}</td>
                          <td>${GSTUI.formatINR(s.ttl_val || 0)}</td>
                          <td>${GSTUI.formatINR(s.ttl_tax || 0)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>

              <div class="btn-grid">
                <button type="button" class="btn btn-lg btn-primary" id="btn-sum-dl-pdf">${GSTUI.ICONS.download} Open PDF</button>
                <button type="button" class="btn btn-lg" id="btn-sum-sh-pdf">${GSTUI.ICONS.upload} Share PDF</button>
              </div>
            `
          );

          document.getElementById('btn-sum-dl-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureSessionFn, onCacheUpdated);
          document.getElementById('btn-sum-sh-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureSessionFn, onCacheUpdated);
          return;
        }

        if (rtype === 'GSTR3B') {
          const osup = (bundle.r3b.sup_details && bundle.r3b.sup_details.osup_det) || {};
          const netItc = (bundle.r3b.itc_elg && bundle.r3b.itc_elg.itc_net) || {};
          const tt = bundle.r3b.tt_val || {};

          GSTUI.openSheet(
            `GSTR-3B Summary · ${retRow.taxp || retRow.periodKey}`,
            `
              <div class="preview-box" style="margin-top:0">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px">
                  <strong style="font-size:13.5px">${GSTUI.esc(tp.alias || tp.tradeName)}</strong>
                  <span class="type-badge type-einvoice">${res.fromCache ? 'Offline Cached' : 'Live Synced'}</span>
                </div>
                <div class="mono" style="font-size:11px; color:var(--text-secondary); margin-top:2px">ARN: ${GSTUI.esc(bundle.payload.arn || retRow.arn || '-')} · Filed: ${GSTUI.esc(bundle.payload.arnDt || retRow.dof || '-')}</div>
              </div>

              <div class="detail-kv">
                <div class="kv-card">
                  <div class="kv-label">3.1(a) Taxable Outward</div>
                  <div class="kv-value tabular">${GSTUI.formatINR(osup.txval || 0)}</div>
                </div>
                <div class="kv-card">
                  <div class="kv-label">Net ITC Claimed</div>
                  <div class="kv-value tabular">${GSTUI.formatINR((netItc.iamt || 0) + (netItc.camt || 0) + (netItc.samt || 0))}</div>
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

              <div class="btn-grid">
                <button type="button" class="btn btn-lg btn-primary" id="btn-sum-dl-pdf">${GSTUI.ICONS.download} Open PDF</button>
                <button type="button" class="btn btn-lg" id="btn-sum-sh-pdf">${GSTUI.ICONS.upload} Share PDF</button>
              </div>
            `
          );

          document.getElementById('btn-sum-dl-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureSessionFn, onCacheUpdated);
          document.getElementById('btn-sum-sh-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureSessionFn, onCacheUpdated);
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Could not load return summary.', 'error', 4000);
      }
    });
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
      const [cashBal, itcBal] = await Promise.all([
        GSTPremiumApi.fetchCashBalance(settings).catch(() => null),
        GSTPremiumApi.fetchCreditBalance(settings).catch(() => null),
      ]);

      const snapUpdate = {};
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

  // Ledger Statement is PRO: checks Pro license first, fetches 12-mo statement if needed, displays & exports PDF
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
              <div style="font-size:12px; font-weight:700">${GSTUI.esc(stmt.fr_dt || '')} to ${GSTUI.esc(stmt.to_dt || '')} · ${stmt.tr.length} entries</div>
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
    isSupportedPdfReturn,
    handleSingleReturnPdfAction,
    openBatchReturnPdfSheet,
    openReturnSummaryInspector,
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
