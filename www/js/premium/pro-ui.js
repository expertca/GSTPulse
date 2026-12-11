(function (global) {
  'use strict';

  function getSettings() {
    return (global.AppState && global.AppState.settings) || {};
  }

  function getPremiumPlugin() {
    return (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.GSTPremium) || null;
  }

  async function dispatchBase64File({ base64, fileName, mimeType = 'application/pdf', share = false, title }) {
    const plugin = getPremiumPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.saveAndShareFile === 'function') {
      return plugin.saveAndShareFile({
        base64,
        fileName,
        mimeType,
        share: Boolean(share),
        title: title || fileName,
      });
    }
    // Browser fallback download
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

  async function dispatchZipArchive({ entries, zipFileName, share = true, title }) {
    const plugin = getPremiumPlugin();
    if (GSTHttp.isNativeCapacitor() && plugin && typeof plugin.createAndShareZip === 'function') {
      return plugin.createAndShareZip({
        entries,
        zipFileName,
        share: Boolean(share),
        title: title || zipFileName,
      });
    }
    // Browser fallback: download individual PDFs if native ZipOutputStream isn't present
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

  async function buildSingleReturnPdfPayload(tp, retRow, fy, uPref, settings) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (rtype === 'CMP08' || rtype === 'GSTR7') {
      throw new Error(`${rtype} PDF export is coming soon.`);
    }
    const rtnPrd = GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey);

    if (rtype === 'GSTR1') {
      const bundle = await GSTPremiumApi.fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings);
      const docDef = GSTPremiumPdf.buildGstr1PdfDocDef(bundle);
      const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
      const prefix = String(uPref || '').toUpperCase() === 'Q' && parseInt(rtnPrd.slice(0, 2), 10) % 3 !== 0 ? 'IFF' : 'GSTR1';
      return {
        fileName: `${prefix}_${tp.gstin}_${rtnPrd}.pdf`,
        base64,
        bundle,
      };
    }

    if (rtype === 'GSTR3B') {
      const bundle = await GSTPremiumApi.fetchGstr3bPdfBundle(tp, rtnPrd, uPref, settings);
      const docDef = GSTPremiumPdf.buildGstr3bPdfDocDef(bundle);
      const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
      return {
        fileName: `GSTR3B_${tp.gstin}_${rtnPrd}.pdf`,
        base64,
        bundle,
      };
    }

    throw new Error(`Unsupported return type: ${rtype}`);
  }

  async function handleSingleReturnPdfAction(tp, retRow, fy, uPref, shareMode, ensureSessionFn) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (rtype === 'CMP08' || rtype === 'GSTR7') {
      GSTUI.toast(`${rtype} PDF download is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      const valid = await ensureSessionFn(tp);
      if (!valid) return;

      try {
        GSTUI.toast(`Generating ${rtype} (${retRow.taxp || retRow.periodKey}) PDF...`, 'info', 2200);
        const generated = await buildSingleReturnPdfPayload(tp, retRow, fy, uPref, getSettings());
        await dispatchBase64File({
          base64: generated.base64,
          fileName: generated.fileName,
          mimeType: 'application/pdf',
          share: Boolean(shareMode),
          title: `${tp.alias || tp.tradeName} · ${generated.fileName}`,
        });
        GSTUI.toast(
          shareMode ? `Sharing ${generated.fileName}...` : `Saved ${generated.fileName} to Downloads/GSTPulse`,
          'success'
        );
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to generate return PDF.', 'error', 4000);
      }
    });
  }

  function openBatchReturnPdfSheet(tp, fy, returns, prefs, ensureSessionFn) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    const eligible = (returns || []).filter((r) => {
      const rt = String(r.returnType || '').toUpperCase();
      const st = String(r.status || '').toLowerCase();
      return (rt === 'GSTR1' || rt === 'GSTR3B') && st === 'filed';
    });

    if (eligible.length === 0) {
      GSTUI.toast(`No filed GSTR-1 or GSTR-3B returns found for FY ${fyLabel}.`, 'warning');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, () => {
      GSTUI.openSheet(
        `Bulk Return PDFs · FY ${fyLabel}`,
        `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px">
            <span style="font-size:12px; color:var(--text-secondary)">Select filed returns to download or share:</span>
            <button type="button" class="btn btn-sm" id="btn-bpdf-toggle-all">Toggle All</button>
          </div>

          <div class="option-list" style="max-height:240px; overflow-y:auto; margin-bottom:12px">
            ${eligible
              .map(
                (r, idx) => `
                <label class="option-row" style="cursor:pointer">
                  <span style="display:flex; align-items:center; gap:8px">
                    <input type="checkbox" class="bpdf-chk" data-idx="${idx}" checked style="width:17px; height:17px; accent-color:var(--primary)" />
                    <span><strong>${GSTUI.esc(r.returnType)}</strong> · ${GSTUI.esc(r.taxp || r.periodKey)}</span>
                  </span>
                  <span class="mono" style="font-size:11px; color:var(--text-muted)">${GSTUI.esc(r.dof || '')}</span>
                </label>
              `
              )
              .join('')}
          </div>

          <div id="bpdf-progress" class="hidden" style="font-size:12px; font-weight:700; color:var(--primary); margin-bottom:10px"></div>

          <div class="settings-stack">
            <button type="button" class="btn btn-lg btn-primary btn-full" id="btn-bpdf-zip-share">
              ${GSTUI.ICONS.download} Share All as ZIP (WhatsApp / Email)
            </button>
            <button type="button" class="btn btn-lg btn-full" id="btn-bpdf-zip-save">
              ${GSTUI.ICONS.download} Save ZIP to Downloads
            </button>
          </div>
        `
      );

      document.getElementById('btn-bpdf-toggle-all').onclick = () => {
        const boxes = Array.from(document.querySelectorAll('.bpdf-chk'));
        const allChecked = boxes.every((b) => b.checked);
        boxes.forEach((b) => {
          b.checked = !allChecked;
        });
      };

      const runBulkZip = async (shareZip) => {
        const chosen = Array.from(document.querySelectorAll('.bpdf-chk'))
          .filter((b) => b.checked)
          .map((b) => eligible[Number(b.dataset.idx)])
          .filter(Boolean);

        if (chosen.length === 0) {
          GSTUI.toast('Select at least one return.', 'warning');
          return;
        }

        const valid = await ensureSessionFn(tp);
        if (!valid) return;

        const progEl = document.getElementById('bpdf-progress');
        const btnShare = document.getElementById('btn-bpdf-zip-share');
        const btnSave = document.getElementById('btn-bpdf-zip-save');
        btnShare.disabled = true;
        btnSave.disabled = true;
        progEl.classList.remove('hidden');

        try {
          const entries = [];
          for (let i = 0; i < chosen.length; i++) {
            const r = chosen[i];
            progEl.textContent = `Generating ${i + 1}/${chosen.length}: ${r.returnType} (${r.taxp || r.periodKey})...`;
            const qKey = GSTEngine.getMonthMeta(r.periodKey).quarter;
            const uPref = (prefs && prefs[qKey]) || 'M';
            const pdf = await buildSingleReturnPdfPayload(tp, r, fy, uPref, getSettings());
            entries.push({ fileName: pdf.fileName, base64: pdf.base64 });
          }
          progEl.textContent = 'Bundling ZIP archive...';
          const zipName = `${tp.gstin}_FY${fyLabel}_Returns.zip`;
          await dispatchZipArchive({
            entries,
            zipFileName: zipName,
            share: shareZip,
            title: `${tp.alias || tp.tradeName} · FY ${fyLabel} Returns`,
          });
          GSTUI.closeSheet();
          GSTUI.toast(shareZip ? `Sharing ${zipName}...` : `Saved ${zipName} to Downloads/GSTPulse`, 'success');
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

  async function openReturnSummaryInspector(tp, retRow, fy, uPref, ensureSessionFn) {
    const rtype = String(retRow.returnType || '').toUpperCase();
    if (rtype === 'CMP08' || rtype === 'GSTR7') {
      GSTUI.toast(`${rtype} summary & PDF is coming soon.`, 'info');
      return;
    }

    GSTPremiumLicense.ensureProForFy(fy, async () => {
      const valid = await ensureSessionFn(tp);
      if (!valid) return;

      const rtnPrd = GSTPremiumApi.periodKeyToRtnPrd(fy, retRow.periodKey);
      GSTUI.toast(`Pulling ${rtype} summary...`, 'info', 1600);

      try {
        if (rtype === 'GSTR1') {
          const bundle = await GSTPremiumApi.fetchGstr1PdfBundle(tp, rtnPrd, uPref, getSettings());
          const secList = (bundle.summary && bundle.summary.sec_sum) || [];
          const activeSecs = secList.filter(
            (s) => !String(s.sec_nm || '').includes('_') || s.sec_nm === 'TTL_LIAB' || s.sec_nm === 'DOC_ISSUE'
          );

          GSTUI.openSheet(
            `GSTR-1 Summary · ${retRow.taxp || retRow.periodKey}`,
            `
              <div class="preview-box" style="margin-top:0">
                <div style="font-weight:700; font-size:13.5px">${GSTUI.esc(tp.alias || tp.tradeName)}</div>
                <div class="mono" style="font-size:11px; color:var(--text-secondary)">ARN: ${GSTUI.esc(bundle.formDetails.arn || retRow.arn || '-')} · Filed: ${GSTUI.esc(bundle.formDetails.fil_dt || retRow.dof || '-')}</div>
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
                <button type="button" class="btn btn-lg btn-primary" id="btn-sum-dl-pdf">${GSTUI.ICONS.download} PDF</button>
                <button type="button" class="btn btn-lg" id="btn-sum-sh-pdf">${GSTUI.ICONS.upload} Share PDF</button>
              </div>
            `
          );

          document.getElementById('btn-sum-dl-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureSessionFn);
          document.getElementById('btn-sum-sh-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureSessionFn);
          return;
        }

        if (rtype === 'GSTR3B') {
          const bundle = await GSTPremiumApi.fetchGstr3bPdfBundle(tp, rtnPrd, uPref, getSettings());
          const osup = (bundle.r3b.sup_details && bundle.r3b.sup_details.osup_det) || {};
          const netItc = (bundle.r3b.itc_elg && bundle.r3b.itc_elg.itc_net) || {};
          const tt = bundle.r3b.tt_val || {};

          GSTUI.openSheet(
            `GSTR-3B Summary · ${retRow.taxp || retRow.periodKey}`,
            `
              <div class="preview-box" style="margin-top:0">
                <div style="font-weight:700; font-size:13.5px">${GSTUI.esc(tp.alias || tp.tradeName)}</div>
                <div class="mono" style="font-size:11px; color:var(--text-secondary)">ARN: ${GSTUI.esc(bundle.payload.arn || retRow.arn || '-')} · Filed: ${GSTUI.esc(bundle.payload.arnDt || retRow.dof || '-')}</div>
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
                <button type="button" class="btn btn-lg btn-primary" id="btn-sum-dl-pdf">${GSTUI.ICONS.download} PDF</button>
                <button type="button" class="btn btn-lg" id="btn-sum-sh-pdf">${GSTUI.ICONS.upload} Share PDF</button>
              </div>
            `
          );

          document.getElementById('btn-sum-dl-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, false, ensureSessionFn);
          document.getElementById('btn-sum-sh-pdf').onclick = () =>
            handleSingleReturnPdfAction(tp, retRow, fy, uPref, true, ensureSessionFn);
        }
      } catch (err) {
        GSTUI.toast(err.message || 'Could not load return summary.', 'error', 4000);
      }
    });
  }

  async function downloadLedgerStatementPdf(tp, authSnap, fy) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    GSTPremiumLicense.ensureProForFy(fy, async () => {
      try {
        const docDef = GSTPremiumPdf.buildLedgerStatementPdfDocDef(tp, authSnap, fyLabel);
        const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
        const fileName = `Ledger_${tp.gstin}_FY${fyLabel}.pdf`;
        await dispatchBase64File({ base64, fileName, mimeType: 'application/pdf', share: false });
        GSTUI.toast(`Saved ${fileName} to Downloads/GSTPulse`, 'success');
      } catch (err) {
        GSTUI.toast(err.message || 'Failed to generate Ledger PDF.', 'error');
      }
    });
  }

  async function fetchAndRenderChallans(tp, fy, containerEl, ensureSessionFn) {
    const fyLabel = `${fy}-${String(Number(fy) + 1).slice(-2)}`;
    GSTPremiumLicense.ensureProForFy(fy, async () => {
      const valid = await ensureSessionFn(tp);
      if (!valid) return;

      containerEl.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; color:var(--text-muted)">Fetching PMT-06 challan history for FY ${GSTUI.esc(fyLabel)}...</div>`;
      try {
        const list = await GSTPremiumApi.fetchChallanHistory(tp.gstin, fy, getSettings());
        if (!list || list.length === 0) {
          containerEl.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; color:var(--text-muted)">No challans found for FY ${GSTUI.esc(fyLabel)}.</div>`;
          return;
        }

        containerEl.innerHTML = list
          .map(
            (c) => `
            <div class="auth-card" style="margin-bottom:8px; padding:10px 12px">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px">
                <div>
                  <div class="mono" style="font-weight:800; font-size:12.5px; color:var(--text)">CPIN: ${GSTUI.esc(c.cpin)}</div>
                  <div style="font-size:11px; color:var(--text-muted)">
                    ${GSTUI.esc(c.payment_dt || c.chln_cre_dt || '')} · Mode: ${GSTUI.esc(c.payment_mod || '-')} · Status: <strong>${GSTUI.esc(c.status === 'S' ? 'Paid' : c.status || '-')}</strong>
                  </div>
                </div>
                <div style="text-align:right">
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

        containerEl.querySelectorAll('[data-chln-pdf]').forEach((btn) => {
          btn.onclick = async () => {
            const cpin = btn.dataset.chlnPdf;
            const share = btn.dataset.share === '1';
            btn.disabled = true;
            try {
              GSTUI.toast(`Generating Challan ${cpin} Receipt PDF...`, 'info', 1800);
              const receipt = await GSTPremiumApi.fetchChallanReceiptData(cpin, getSettings());
              const docDef = GSTPremiumPdf.buildChallanReceiptPdfDocDef(receipt);
              const base64 = await GSTPremiumPdf.renderDocDefToBase64(docDef);
              const fileName = `Challan_${cpin}_${tp.gstin}.pdf`;
              await dispatchBase64File({ base64, fileName, mimeType: 'application/pdf', share });
              GSTUI.toast(share ? `Sharing ${fileName}...` : `Saved ${fileName}`, 'success');
            } catch (err) {
              GSTUI.toast(err.message || 'Challan receipt download failed.', 'error', 4000);
            } finally {
              btn.disabled = false;
            }
          };
        });
      } catch (err) {
        containerEl.innerHTML = `<div style="padding:12px; color:var(--rose); font-size:12px">${GSTUI.esc(err.message || 'Failed to load challans.')}</div>`;
      }
    });
  }

  global.GSTPremiumUI = {
    handleSingleReturnPdfAction,
    openBatchReturnPdfSheet,
    openReturnSummaryInspector,
    downloadLedgerStatementPdf,
    fetchAndRenderChallans,
  };
})(window);
