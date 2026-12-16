(function (global) {
  'use strict';

  const MONTH_NAMES = [
    '',
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  const GSTR1_SECTION_LABELS = {
    B2B: '4A, 4B, 6B, 6C - Taxable outward supplies made to registered persons (including UIN-holders)',
    B2BA: '9A - Amended B2B Invoices',
    B2CL: '5A - Taxable outward inter-State supplies to un-registered persons (Invoice value > Rs 2.5 lakh)',
    B2CLA: '9A - Amended B2CL Invoices',
    EXP: '6A - Exports supplies (with/without payment of tax)',
    EXPA: '9A - Amended Exports Invoices',
    B2CS: '7 - Taxable supplies (Net of debit and credit notes) to unregistered persons',
    B2CSA: '10 - Amended B2CS supplies',
    CDNR: '9B - Credit / Debit Notes (Registered)',
    CDNRA: '9C - Amended Credit / Debit Notes (Registered)',
    CDNUR: '9B - Credit / Debit Notes (Unregistered)',
    CDNURA: '9C - Amended Credit / Debit Notes (Unregistered)',
    AT: '11A(1), 11A(2) - Advances received for which invoice has not been issued',
    ATA: '11B(1), 11B(2) - Amended Advances received',
    TXPD: '11B(1), 11B(2) - Advance amount received in earlier tax period and adjusted against supplies',
    TXPDA: '11B - Amended Adjustment of Advances',
    NIL: '8 - Nil rated, exempted and non-GST outward supplies',
    HSN: '12 - HSN-wise summary of outward supplies',
    HSN_B2B: '12A - HSN-wise summary of outward supplies (B2B)',
    HSN_B2C: '12B - HSN-wise summary of outward supplies (B2C)',
    DOC_ISSUE: '13 - Documents issued during the tax period',
    SUPECO: '14 - Supplies made through e-commerce operators',
    SUPECOA: '14A - Amended supplies made through e-commerce operators',
    ECOM: '15 - Supplies u/s 9(5) made through e-commerce operators',
    ECOMA: '15A - Amended supplies u/s 9(5)',
    TTL_LIAB: 'Total Outward Supply Liability (Net of Credit/Debit Notes)',
  };

  function num(v) {
    const n = parseFloat(String(v ?? 0).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  function fmt2(v) {
    return num(v).toFixed(2);
  }

  function formatPeriodText(rtnPrd, uPref) {
    const s = String(rtnPrd || '');
    const mm = parseInt(s.slice(0, 2), 10) || 4;
    if (String(uPref || '').toUpperCase() === 'Q' && mm % 3 === 0) {
      const startM = mm - 2;
      return `${(MONTH_NAMES[startM] || '').slice(0, 3)}-${(MONTH_NAMES[mm] || '').slice(0, 3)}`;
    }
    return MONTH_NAMES[mm] || s;
  }

  function formatFyFromRtnPrd(rtnPrd) {
    const s = String(rtnPrd || '');
    const mm = parseInt(s.slice(0, 2), 10) || 4;
    const yyyy = parseInt(s.slice(2, 6), 10) || new Date().getFullYear();
    const fyStart = mm >= 4 ? yyyy : yyyy - 1;
    return `${fyStart}-${String(fyStart + 1).slice(-2)}`;
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  async function ensurePdfMakeLoaded() {
    if (global.pdfMake && typeof global.pdfMake.createPdf === 'function') {
      return global.pdfMake;
    }
    try {
      await loadScriptOnce('vendor/pdfmake.min.js');
      await loadScriptOnce('vendor/vfs_fonts.js');
    } catch {
      await loadScriptOnce('https://cdn.jsdelivr.net/npm/pdfmake@0.1.68/build/pdfmake.min.js');
      await loadScriptOnce('https://cdn.jsdelivr.net/npm/pdfmake@0.1.68/build/vfs_fonts.js');
    }
    if (!global.pdfMake || typeof global.pdfMake.createPdf !== 'function') {
      throw new Error('PDF engine (pdfMake v0.1.68) is unavailable.');
    }
    if (!global.pdfMake.vfs && global.pdfMake.pdfMake && global.pdfMake.pdfMake.vfs) {
      global.pdfMake.vfs = global.pdfMake.pdfMake.vfs;
    }
    return global.pdfMake;
  }

  async function renderDocDefToBase64(docDef) {
    const pm = await ensurePdfMakeLoaded();
    return new Promise((resolve, reject) => {
      try {
        pm.createPdf(docDef).getBase64((b64) => {
          if (!b64) reject(new Error('Empty PDF output'));
          else resolve(b64);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  // -------------------- 1. FORM GSTR-1 / IFF PDF BUILDER (r1.js FULL SPEC) --------------------
  const GSTR1_NEW_ROWS = [
    { rowType: 'sub-header', subHeader: '4A - Taxable outward supplies made to registered persons (other than reverse charge supplies) - B2B Regular' },
    { rowType: 'record', title: 'Total', id: 'B2B_4A', docType: 'Invoice' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '4B - Taxable outward supplies made to registered persons attracting tax on reverse charge - B2B Reverse charge' },
    { rowType: 'record', title: 'Total', id: 'B2B_4B', docType: 'Invoice' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '5A - Taxable outward inter-state supplies made to unregistered persons (where invoice value is more than Rs.2.5 lakh) - B2CL (Large)' },
    { rowType: 'record', title: 'Total', id: 'B2CL', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '6A – Exports (with/without payment)' },
    { rowType: 'record', title: 'Total', id: 'EXP', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  EXPWP', id: 'EXP_EXPWP', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  EXPWOP', id: 'EXP_EXPWOP', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '6B - Supplies made to SEZ unit or SEZ developer - SEZWP/SEZWOP' },
    { rowType: 'record', title: 'Total', id: 'B2B_SEZ', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  SEZWP', id: 'B2B_SEZWP', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  SEZWOP', id: 'B2B_SEZWOP', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '6C - Deemed Exports – DE' },
    { rowType: 'record', title: 'Total', id: 'B2B_6C', docType: 'Invoice' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '7 - Taxable supplies (Net of debit and credit notes) to unregistered persons (other than the supplies covered in Table 5) - B2CS (Others)' },
    { rowType: 'record', title: 'Total', id: 'B2CS', docType: 'Net Value' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '8 - Nil rated, exempted and non GST outward supplies' },
    { rowType: 'record', title: 'Total', id: 'NIL', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true, colSpan: 3 },
    { rowType: 'record', style: 'subsec', title: '-  Nil', id: 'NIL-NilRated', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true, colSpan: 3 },
    { rowType: 'record', style: 'subsec', title: '-  Exempted', id: 'NIL-Exempt', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true, colSpan: 3 },
    { rowType: 'record', style: 'subsec', title: '-  Non-GST', id: 'NIL-NonGst', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true, colSpan: 3 },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to taxable outward supplies made to registered person in returns of earlier tax periods in table 4 - B2B Regular' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2BA_4A', docType: 'Invoice' },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2BA_4A_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to taxable outward supplies made to registered person in returns of earlier tax periods in table 4 - B2B Reverse charge' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2BA_4B', docType: 'Invoice' },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2BA_4B_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to Inter-State supplies made to unregistered person (where invoice value is more than Rs.2.5 lakh) in returns of earlier tax periods in table 5 - B2CL (Large)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2CLA', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2CLA_NET', docType: '', noCount: true, noCgst: true, noSgst: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to Export supplies in returns of earlier tax periods in table 6A (EXPWP/EXPWOP)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'EXPA', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'EXPA_NET', docType: '', noCount: true, noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  EXPWP', id: 'EXPA_EXPWP_NET', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  EXPWOP', id: 'EXPA_EXPWOP_NET', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to supplies made to SEZ units or SEZ developers in returns of earlier tax periods in table 6B (SEZWP/SEZWOP)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2BA_SEZ', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2BA_SEZ_NET', docType: '', noCount: true, noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  SEZWP', id: 'B2BA_SEZWP_NET', docType: 'Invoice', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subsec', title: '-  SEZWOP', id: 'B2BA_SEZWOP_NET', docType: 'Invoice', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9A - Amendment to Deemed Exports in returns of earlier tax periods in table 6C (DE)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2BA_6C', docType: 'Invoice' },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2BA_6C_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9B - Credit/Debit Notes (Registered) – CDNR' },
    { rowType: 'record', title: 'Total - Net off debit/credit notes (Debit notes - Credit notes)', id: 'CDNR', docType: 'Note' },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Credit / Debit notes issued to registered person for taxable outward supplies in table 4 other than table 6 - B2B Regular' },
    { rowType: 'record', style: 'subSubsec', title: 'Net Total (Debit notes – Credit notes)', id: 'CDNR_4A', docType: 'Note' },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Credit / Debit notes issued to registered person for taxable outward supplies in table 4 other than table 6 - B2B Reverse charge' },
    { rowType: 'record', style: 'subSubsec', title: 'Net Total (Debit notes – Credit notes)', id: 'CDNR_4B', docType: 'Note' },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Credit / Debit notes issued to registered person for taxable outward supplies in table 6B - SEZWP/SEZWOP' },
    { rowType: 'record', style: 'subSubsec', title: 'Net Total (Debit notes – Credit notes)', id: 'CDNR_SEZ', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Credit / Debit notes issued to registered person for taxable outward supplies in table 6C – DE' },
    { rowType: 'record', style: 'subSubsec', title: 'Net Total (Debit notes – Credit notes)', id: 'CDNR_6C', docType: 'Note' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9B - Credit/Debit Notes (Unregistered) – CDNUR' },
    { rowType: 'record', title: 'Total - Net off debit/credit notes (Debit notes - Credit notes)', id: 'CDNUR', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'sub-header', style: 'subsec', subHeader: 'Unregistered Type' },
    { rowType: 'record', style: 'subSubsec', title: '-  B2CL', id: 'CDNUR_B2CL', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subSubsec', title: '-  EXPWP', id: 'CDNUR_EXPWP', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subSubsec', title: '-  EXPWOP', id: 'CDNUR_EXPWOP', docType: 'Note', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9C - Amended Credit/Debit Notes (Registered) - CDNRA' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'CDNRA', docType: 'Note' },
    { rowType: 'record', title: 'Net Differential amount (Net Amended Debit notes - Net Amended Credit notes) - Total', id: 'CDNRA_NET', docType: '', noCount: true },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Amended Credit / Debit notes issued to registered person for taxable outward supplies in table 4 other than table 6 - B2B Regular' },
    { rowType: 'record', style: 'subSubsec', title: 'Net total (Net Amended Debit notes - Net Amended Credit notes)', id: 'CDNRA_4A_NET', docType: 'Note' },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Amended Credit / Debit notes issued to registered person for taxable outward supplies in table 4 other than table 6 - B2B Reverse charge' },
    { rowType: 'record', style: 'subSubsec', title: 'Net total (Net Amended Debit notes - Net Amended Credit notes)', id: 'CDNRA_4B_NET', docType: 'Note' },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Amended Credit / Debit notes issued to registered person for taxable outward supplies in table 6B - SEZWP/SEZWOP' },
    { rowType: 'record', style: 'subSubsec', title: 'Net total (Net Amended Debit notes - Net Amended Credit notes)', id: 'CDNRA_SEZ_NET', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'sub-header', style: 'cdnsubsec', subHeader: 'Amended Credit / Debit notes issued to registered person for taxable outward supplies in table 6C – DE' },
    { rowType: 'record', style: 'subSubsec', title: 'Net total (Net Amended Debit notes - Net Amended Credit notes)', id: 'CDNRA_6C_NET', docType: 'Note' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '9C - Amended Credit/Debit Notes (Unregistered) - CDNURA' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'CDNURA', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'record', title: 'Net Differential amount (Net Amended Debit notes - Net Amended Credit notes) - Total', id: 'CDNURA_NET', docType: '', noCount: true },
    { rowType: 'sub-header', style: 'subsec', subHeader: 'Unregistered Type' },
    { rowType: 'record', style: 'subSubsec', title: '-  B2CL', id: 'CDNURA_B2CL_NET', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subSubsec', title: '-  EXPWP', id: 'CDNURA_EXPWP_NET', docType: 'Note', noCgst: true, noSgst: true },
    { rowType: 'record', style: 'subSubsec', title: '-  EXPWOP', id: 'CDNURA_EXPWOP_NET', docType: 'Note', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '10 - Amendment to taxable outward supplies made to unregistered person in returns for earlier tax periods in table 7 - B2C (Others)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'B2CSA', docType: 'Net Value' },
    { rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'B2CSA_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '11A(1), 11A(2) - Advances received for which invoice has not been issued (tax amount to be added to the output tax liability) (Net of refund vouchers)' },
    { rowType: 'record', title: 'Total', id: 'AT', docType: 'Net Value' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '11B(1), 11B(2) - Advance amount received in earlier tax period and adjusted against the supplies being shown in this tax period in Table Nos. 4, 5, 6 and 7' },
    { rowType: 'record', title: 'Total', id: 'TXPD', docType: 'Net Value' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '11A - Amendment to advances received in returns for earlier tax periods in table 11A(1), 11A(2)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'ATA', docType: 'Net Value' },
    { rowType: 'record', title: 'Total', id: 'ATA_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '11B - Amendment to advances adjusted in returns for earlier tax periods in table 11B(1), 11B(2)' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'TXPDA', docType: 'Net Value' },
    { rowType: 'record', title: 'Total', id: 'TXPDA_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '12 - HSN-wise summary of outward supplies' },
    { rowType: 'record', title: 'Total', id: 'HSN', docType: 'NA' },
    { rowType: 'blank' },
    { rowType: 'sub-header', subHeader: '13 - Documents issued' },
    { rowType: 'record', title: 'Net issued documents', id: 'DOC_ISSUE', docType: 'All Documents', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank', requires: 'SUPECOM' },
    { rowType: 'sub-header', subHeader: '14 - Supplies made through E-Commerce Operators', requires: 'SUPECOM' },
    { rowType: 'record', title: 'Total', id: 'SUPECOM', docType: 'Net Value', requires: 'SUPECOM' },
    { requires: 'SUPECOM', rowType: 'record', style: 'subsec', title: '(a) Liable to collect tax u/s 52', id: 'SUPECOM_14A', docType: 'Net Value' },
    { requires: 'SUPECOM', rowType: 'record', style: 'subsec', title: '(b) Liable to pay tax u/s 9(5)', id: 'SUPECOM_14B', docType: 'Net Value' },
    { rowType: 'blank', requires: 'SUPECOMA' },
    { rowType: 'sub-header', subHeader: '14A - Amended Supplies made through E-Commerce Operators', requires: 'SUPECOMA' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'SUPECOMA', docType: 'Net Value', requires: 'SUPECOMA' },
    { requires: 'SUPECOMA', rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'SUPECOMA_NET', docType: '', noCount: true },
    { rowType: 'sub-header', style: 'subsec', subHeader: '(a) Liable to collect tax u/s 52', requires: 'SUPECOMA' },
    { requires: 'SUPECOMA', rowType: 'record', style: 'subSubsec', title: 'Amended amount - Total', id: 'SUPECOMA_14A', docType: 'Net Value' },
    { requires: 'SUPECOMA', rowType: 'record', style: 'subSubsec', title: 'Net differential amount (Amended - Original)', id: 'SUPECOMA_14A_NET', docType: '', noCount: true },
    { rowType: 'sub-header', style: 'subsec', subHeader: '(b) Liable to pay tax u/s 9(5)', requires: 'SUPECOMA' },
    { requires: 'SUPECOMA', rowType: 'record', style: 'subSubsec', title: 'Amended amount - Total', id: 'SUPECOMA_14B', docType: 'Net Value' },
    { requires: 'SUPECOMA', rowType: 'record', style: 'subSubsec', title: 'Net differential amount (Amended - Original)', id: 'SUPECOMA_14B_NET', docType: '', noCount: true },
    { rowType: 'blank', requires: 'ECOM' },
    { rowType: 'sub-header', subHeader: '15 - Supplies U/s 9(5)', requires: 'ECOM' },
    { rowType: 'record', title: 'Total', id: 'ECOM', docType: 'Document/Net Value', requires: 'ECOM' },
    { requires: 'ECOM', rowType: 'record', style: 'subsec', title: '-  For Registered Recipients', id: 'ECOM_REGD', docType: 'Document' },
    { requires: 'ECOM', rowType: 'record', style: 'subSubsec', title: '-  Regular', id: 'ECOM_REG', docType: 'Document' },
    { requires: 'ECOM', rowType: 'record', style: 'subSubsec', title: '-  DE', id: 'ECOM_DE', docType: 'Document' },
    { requires: 'ECOM', rowType: 'record', style: 'subSubsec', title: '-  SEZWP', id: 'ECOM_SEZWP', docType: 'Document', noCgst: true, noSgst: true },
    { requires: 'ECOM', rowType: 'record', style: 'subSubsec', title: '-  SEZWOP', id: 'ECOM_SEZWOP', docType: 'Document', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { requires: 'ECOM', rowType: 'record', style: 'subsec', title: '-  For Unregistered Recipients', id: 'ECOM_UNREG', docType: 'Net Value' },
    { rowType: 'blank', requires: 'ECOMA_REGD' },
    { rowType: 'sub-header', subHeader: '15A (I) - Amended Supplies U/s 9(5) - For Registered Recipients', requires: 'ECOMA_REGD' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'ECOMA_REGD', docType: 'Document', requires: 'ECOMA_REGD' },
    { requires: 'ECOMA_REGD', rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'ECOMA_REGD_NET', docType: '', noCount: true },
    { requires: 'ECOMA_REGD', rowType: 'record', style: 'subSubsec', title: '-  Regular', id: 'ECOMA_REG_NET', docType: 'Document' },
    { requires: 'ECOMA_REGD', rowType: 'record', style: 'subSubsec', title: '-  DE', id: 'ECOMA_DE_NET', docType: 'Document' },
    { requires: 'ECOMA_REGD', rowType: 'record', style: 'subSubsec', title: '-  SEZWP', id: 'ECOMA_SEZWP_NET', docType: 'Document', noCgst: true, noSgst: true },
    { requires: 'ECOMA_REGD', rowType: 'record', style: 'subSubsec', title: '-  SEZWOP', id: 'ECOMA_SEZWOP_NET', docType: 'Document', noIgst: true, noCgst: true, noSgst: true, noCess: true },
    { rowType: 'blank', requires: 'ECOMA_UNREG' },
    { rowType: 'sub-header', subHeader: '15A (II) - Amended Supplies U/s 9(5) - For Unregistered Recipients', requires: 'ECOMA_UNREG' },
    { rowType: 'record', title: 'Amended amount - Total', id: 'ECOMA_UNREG', docType: 'Net Value', requires: 'ECOMA_UNREG' },
    { requires: 'ECOMA_UNREG', rowType: 'record', title: 'Net differential amount (Amended - Original)', id: 'ECOMA_UNREG_NET', docType: '', noCount: true },
    { rowType: 'blank' },
    { rowType: 'record', title: 'Total Liability (Outward supplies other than Reverse charge)', colSpan: 3, id: 'TTL_LIAB', docType: '', fillColor: '#ED7D31' },
  ];

  function parseGstr1SummaryMap(sum) {
    const items = new Map();
    const raw = new Map();
    const secList = Array.isArray(sum && sum.sec_sum) ? sum.sec_sum : [];
    for (const sec of secList) {
      if (!sec || !sec.sec_nm) continue;
      raw.set(sec.sec_nm, sec);
      if (Array.isArray(sec.sub_sections)) {
        for (const sub of sec.sub_sections) {
          if (!sub) continue;
          const k = sub.sec_nm || `${sec.sec_nm}_${sub.typ}`;
          raw.set(k, sub);
        }
      }
    }

    const optNum = (v) => (v === undefined || v === null || v === '' ? undefined : num(v));
    const sumOpt = (...vals) => {
      const present = vals.filter((v) => v !== undefined);
      if (present.length === 0) return undefined;
      return present.reduce((a, b) => a + b, 0);
    };

    const addSec = (secKey, tableNo, isNet = false, aliasId = null) => {
      const id = aliasId || secKey;
      const o = raw.get(secKey);
      if (!o) {
        items.set(id, undefined);
        return;
      }
      const entry = {
        id,
        tableNo,
        recordCount: optNum(o.ttl_rec),
        invoiceValue: optNum(isNet ? o.ttl_val : o.act_val ?? o.ttl_val),
        taxableValue: optNum(isNet ? o.ttl_tax : o.act_tax ?? o.ttl_tax),
        igst: optNum(isNet ? o.ttl_igst : o.act_igst ?? o.ttl_igst),
        cgst: optNum(isNet ? o.ttl_cgst : o.act_cgst ?? o.ttl_cgst),
        sgst: optNum(isNet ? o.ttl_sgst : o.act_sgst ?? o.ttl_sgst),
        cess: optNum(isNet ? o.ttl_cess : o.act_cess ?? o.ttl_cess),
        docIssued: optNum(o.ttl_doc_issued),
        docCancelled: optNum(o.ttl_doc_cancelled),
        docNetIssued: optNum(o.net_doc_issued),
        nilRated: optNum(o.ttl_nilsup_amt),
        exempt: optNum(o.ttl_expt_amt),
        nonGst: optNum(o.ttl_ngsup_amt),
        isNet: Boolean(isNet),
      };
      items.set(id, entry);
      if (id === 'NIL') {
        items.set('NIL-NilRated', { id: 'NIL-NilRated', tableNo, invoiceValue: entry.nilRated, taxableValue: entry.nilRated });
        items.set('NIL-Exempt', { id: 'NIL-Exempt', tableNo, invoiceValue: entry.exempt, taxableValue: entry.exempt });
        items.set('NIL-NonGst', { id: 'NIL-NonGst', tableNo, invoiceValue: entry.nonGst, taxableValue: entry.nonGst });
      }
    };

    const mergeSec = (targetId, ...srcKeys) => {
      const list = srcKeys.map((k) => items.get(k));
      if (list.every((x) => x === undefined)) {
        items.set(targetId, undefined);
        return;
      }
      const first = list.find((x) => x !== undefined);
      items.set(targetId, {
        id: targetId,
        tableNo: (first && first.tableNo) || '',
        recordCount: sumOpt(...list.map((x) => x && x.recordCount)),
        invoiceValue: sumOpt(...list.map((x) => x && x.invoiceValue)),
        taxableValue: sumOpt(...list.map((x) => x && x.taxableValue)),
        igst: sumOpt(...list.map((x) => x && x.igst)),
        cgst: sumOpt(...list.map((x) => x && x.cgst)),
        sgst: sumOpt(...list.map((x) => x && x.sgst)),
        cess: sumOpt(...list.map((x) => x && x.cess)),
        isNet: false,
      });
    };

    addSec('B2B', '4A, 4B, 4C, 6B, 6C');
    addSec('B2B_4A', '4A');
    addSec('B2B_4B', '4B');
    addSec('B2B_SEZWP', '6B');
    addSec('B2B_SEZWOP', '6B');
    addSec('B2B_6C', '6C');
    addSec('B2CL', '5A');
    addSec('CDNR', '9B');
    addSec('CDNR_4A', '9B');
    addSec('CDNR_4B', '9B');
    addSec('CDNR_6C', '9B');
    addSec('CDNR_SEZWP', '9B');
    addSec('CDNR_SEZWOP', '9B');
    addSec('CDNUR', '9B');
    addSec('CDNUR_B2CL', '9B');
    addSec('CDNUR_EXPWP', '9B');
    addSec('CDNUR_EXPWOP', '9B');
    addSec('EXP', '6A');
    addSec('EXP_EXPWP', '6A');
    addSec('EXP_EXPWOP', '6A');
    addSec('B2CS', '7');
    addSec('NIL', '8');
    addSec('AT', '11A(1), 11A(2)');
    addSec('TXPD', '11B(1), 11B(2)');
    addSec('HSN', '12');
    addSec('DOC_ISSUE', '13');
    addSec('B2BA', '9A');
    addSec('B2BA', '9A', true, 'B2BA_NET');
    addSec('B2BA_4A', '9A');
    addSec('B2BA_4A', '9A', true, 'B2BA_4A_NET');
    addSec('B2BA_4B', '9A');
    addSec('B2BA_4B', '9A', true, 'B2BA_4B_NET');
    addSec('B2BA_SEZWP', '9A');
    addSec('B2BA_SEZWP', '9A', true, 'B2BA_SEZWP_NET');
    addSec('B2BA_SEZWOP', '9A');
    addSec('B2BA_SEZWOP', '9A', true, 'B2BA_SEZWOP_NET');
    addSec('B2BA_6C', '9A');
    addSec('B2BA_6C', '9A', true, 'B2BA_6C_NET');
    addSec('B2CLA', '9A');
    addSec('B2CLA', '9A', true, 'B2CLA_NET');
    addSec('CDNRA', '9C');
    addSec('CDNRA', '9C', true, 'CDNRA_NET');
    addSec('CDNRA_4A', '9C');
    addSec('CDNRA_4A', '9C', true, 'CDNRA_4A_NET');
    addSec('CDNRA_4B', '9C');
    addSec('CDNRA_4B', '9C', true, 'CDNRA_4B_NET');
    addSec('CDNRA_6C', '9C');
    addSec('CDNRA_6C', '9C', true, 'CDNRA_6C_NET');
    addSec('CDNRA_SEZWP', '9C');
    addSec('CDNRA_SEZWP', '9C', true, 'CDNRA_SEZWP_NET');
    addSec('CDNRA_SEZWOP', '9C');
    addSec('CDNRA_SEZWOP', '9C', true, 'CDNRA_SEZWOP_NET');
    addSec('CDNURA', '9C');
    addSec('CDNURA', '9C', true, 'CDNURA_NET');
    addSec('CDNURA_B2CL', '9C');
    addSec('CDNURA_B2CL', '9C', true, 'CDNURA_B2CL_NET');
    addSec('CDNURA_EXPWP', '9C');
    addSec('CDNURA_EXPWP', '9C', true, 'CDNURA_EXPWP_NET');
    addSec('CDNURA_EXPWOP', '9C');
    addSec('CDNURA_EXPWOP', '9C', true, 'CDNURA_EXPWOP_NET');
    addSec('EXPA', '9A');
    addSec('EXPA', '9A', true, 'EXPA_NET');
    addSec('EXPA_EXPWP', '9A');
    addSec('EXPA_EXPWP', '9A', true, 'EXPA_EXPWP_NET');
    addSec('EXPA_EXPWOP', '9A');
    addSec('EXPA_EXPWOP', '9A', true, 'EXPA_EXPWOP_NET');
    addSec('B2CSA', '10');
    addSec('B2CSA', '10', true, 'B2CSA_NET');
    addSec('ATA', '11A');
    addSec('ATA', '11A', true, 'ATA_NET');
    addSec('TXPDA', '11B');
    addSec('TXPDA', '11B', true, 'TXPDA_NET');
    addSec('SUPECOM', '14');
    addSec('SUPECOM_14A', '14');
    addSec('SUPECOM_14B', '14');
    addSec('SUPECOMA', '14A');
    addSec('SUPECOMA', '14A', true, 'SUPECOMA_NET');
    addSec('SUPECOMA_14A', '14A');
    addSec('SUPECOMA_14A', '14A', true, 'SUPECOMA_14A_NET');
    addSec('SUPECOMA_14B', '14A');
    addSec('SUPECOMA_14B', '14A', true, 'SUPECOMA_14B_NET');
    addSec('ECOM', '15');
    addSec('ECOM_REG', '15');
    addSec('ECOM_DE', '15');
    addSec('ECOM_SEZWP', '15');
    addSec('ECOM_SEZWOP', '15');
    addSec('ECOM_UNREG', '15');
    mergeSec('ECOM_REGD', 'ECOM_REG', 'ECOM_DE', 'ECOM_SEZWP', 'ECOM_SEZWOP');
    addSec('ECOMA_REG', '15A');
    addSec('ECOMA_REG', '15A', true, 'ECOMA_REG_NET');
    addSec('ECOMA_DE', '15A');
    addSec('ECOMA_DE', '15A', true, 'ECOMA_DE_NET');
    addSec('ECOMA_SEZWP', '15A');
    addSec('ECOMA_SEZWP', '15A', true, 'ECOMA_SEZWP_NET');
    addSec('ECOMA_SEZWOP', '15A');
    addSec('ECOMA_SEZWOP', '15A', true, 'ECOMA_SEZWOP_NET');
    mergeSec('ECOMA_REGD', 'ECOMA_REG', 'ECOMA_DE', 'ECOMA_SEZWP', 'ECOMA_SEZWOP');
    mergeSec('ECOMA_REGD_NET', 'ECOMA_REG_NET', 'ECOMA_DE_NET', 'ECOMA_SEZWP_NET', 'ECOMA_SEZWOP_NET');
    addSec('ECOMA_UNREG', '15A');
    addSec('ECOMA_UNREG', '15A', true, 'ECOMA_UNREG_NET');
    addSec('TTL_LIAB', 'ALL');

    if (items.get('B2B_SEZ') === undefined) mergeSec('B2B_SEZ', 'B2B_SEZWP', 'B2B_SEZWOP');
    if (items.get('B2BA_SEZ') === undefined) mergeSec('B2BA_SEZ', 'B2BA_SEZWP', 'B2BA_SEZWOP');
    if (items.get('B2BA_SEZ_NET') === undefined) mergeSec('B2BA_SEZ_NET', 'B2BA_SEZWP_NET', 'B2BA_SEZWOP_NET');
    if (items.get('CDNR_SEZ') === undefined) mergeSec('CDNR_SEZ', 'CDNR_SEZWP', 'CDNR_SEZWOP');
    if (items.get('CDNRA_SEZ') === undefined) mergeSec('CDNRA_SEZ', 'CDNRA_SEZWP', 'CDNRA_SEZWOP');
    if (items.get('CDNRA_SEZ_NET') === undefined) mergeSec('CDNRA_SEZ_NET', 'CDNRA_SEZWP_NET', 'CDNRA_SEZWOP_NET');

    const nilItem = items.get('NIL');
    if (nilItem !== undefined) {
      const nilTot = sumOpt(nilItem.nilRated, nilItem.exempt, nilItem.nonGst);
      nilItem.invoiceValue = nilTot;
      nilItem.taxableValue = nilTot;
    }

    return {
      gstin: (sum && sum.gstin) || '',
      format: sum && sum.newSumFlag ? 'New' : 'Old',
      items,
    };
  }

  function buildGstr1PdfDocDef(bundle) {
    const fd = bundle.formDetails || {};
    const sum = bundle.summary || {};
    const status = String(fd.status || '').toUpperCase();
    if (status !== 'FIL') {
      throw new Error('Only filed GSTR-1 / IFF returns (status FIL) can be exported as PDF.');
    }

    const isIff =
      (fd.gstr1IFF && String(fd.gstr1IFF.form || '').toUpperCase() === 'IFF') ||
      (String(bundle.uPref || '').toUpperCase() === 'Q' && parseInt(String(bundle.rtnPrd).slice(0, 2), 10) % 3 !== 0);

    const parsed = parseGstr1SummaryMap(sum);
    const finYr = fd.fy || formatFyFromRtnPrd(bundle.rtnPrd);
    const periodLabel = fd.fm || formatPeriodText(bundle.rtnPrd, bundle.uPref);
    const arnDate = String(fd.fil_dt || '').replace(/-/g, '/');

    const optCnt = (v) => (v !== undefined && v !== null ? String(v) : '');
    const optAmt = (v) => (v !== undefined && v !== null ? Number(v).toFixed(2) : '');

    if (parsed.format === 'Old') {
      const oldSections = isIff
        ? [
            { name: 'B2B', desc: 'B2B Invoices' },
            { name: 'CDNR', desc: 'Credit / Debit Notes (Registered)' },
            { name: 'B2BA', desc: 'Amended B2B Invoices' },
            { name: 'CDNRA', desc: 'Amended Credit/Debit Notes (Registered)' },
          ]
        : [
            { name: 'B2B', desc: 'B2B Invoices' },
            { name: 'B2CL', desc: 'B2C (Large) Invoices' },
            { name: 'CDNR', desc: 'Credit / Debit Notes (Registered)' },
            { name: 'CDNUR', desc: 'Credit / Debit Notes (Unregistered)' },
            { name: 'EXP', desc: 'Exports Invoices' },
            { name: 'B2CS', desc: 'B2C (Others)' },
            { name: 'NIL', desc: 'Nil rated, exempted and non GST outward supplies' },
            { name: 'AT', desc: 'Tax Liability (Advances Received)' },
            { name: 'TXPD', desc: 'Adjustment of Advances' },
            { name: 'HSN', desc: 'HSN-wise summary of outward supplies' },
            { name: 'DOC_ISSUE', desc: 'Documents Issued' },
            { name: 'B2BA', desc: 'Amended B2B Invoices' },
            { name: 'B2CLA', desc: 'Amended B2C (Large) Invoices' },
            { name: 'CDNRA', desc: 'Amended Credit/Debit Notes (Registered)' },
            { name: 'CDNURA', desc: 'Amended Credit/Debit Notes (Unregistered)' },
            { name: 'EXPA', desc: 'Amended Exports Invoices' },
            { name: 'B2CSA', desc: 'Amended B2C(Others)' },
            { name: 'ATA', desc: 'Amendment of Advance Received' },
            { name: 'TXPDA', desc: 'Amendment of Adjustment of Advances' },
          ];

      const oldContent = [
        { text: isIff ? 'Invoice Furnishing Facility (IFF)' : 'Form GSTR-1', style: 'header' },
        { text: '[See rule 59(1)]', style: 'header' },
        { text: 'Details of outward supplies of goods or services', style: 'header' },
        {
          style: 'retprd',
          table: {
            widths: ['55%', '45%'],
            body: [
              [{ text: 'Financial year', fillColor: '#fbe4d5' }, finYr],
              [{ text: 'Tax period', fillColor: '#fbe4d5' }, periodLabel],
            ],
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        },
        {
          style: 'tableExample',
          table: {
            widths: ['35%', '65%'],
            body: [
              ['1. GSTIN', fd.gstin || bundle.gstin || '-'],
              ['2(a) Legal name of the registered person', fd.ln || fd.bn || '-'],
              ['2(b) Trade name, if any', fd.tn || fd.bn || '-'],
              ['2(c) ARN', fd.arn || '-'],
              ['2(d) ARN date', arnDate || '-'],
            ],
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        },
      ];

      for (const sec of oldSections) {
        const it = parsed.items.get(sec.name);
        if (!it) continue;
        oldContent.push({ text: `${it.tableNo} – ${sec.desc}`, bold: true, fontSize: 9, margin: [0, 6, 0, 2] });
        if (it.id === 'B2CL' || it.id === 'B2CLA') {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              widths: ['17%', '21.5%', '21.5%', '21.5%', '18.5%'],
              body: [
                ['No. of Records', 'Total Invoice value', 'Total Taxable value', 'Total Integrated Tax', 'Total Cess'],
                [optCnt(it.recordCount), optAmt(it.invoiceValue), optAmt(it.taxableValue), optAmt(it.igst), optAmt(it.cess)],
              ],
            },
          });
        } else if (it.id === 'CDNUR' || it.id === 'CDNURA') {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              widths: ['17%', '21.5%', '21.5%', '21.5%', '18.5%'],
              body: [
                ['No. of Records', 'Total Note value', 'Total Taxable value', 'Total Integrated Tax', 'Total Cess'],
                [optCnt(it.recordCount), optAmt(it.invoiceValue), optAmt(it.taxableValue), optAmt(it.igst), optAmt(it.cess)],
              ],
            },
          });
        } else if (it.id === 'EXP' || it.id === 'EXPA') {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              widths: ['25%', '25%', '25%', '25%'],
              body: [
                ['No. of Records', 'Total Invoice value', 'Total Taxable value', 'Total Integrated Tax'],
                [optCnt(it.recordCount), optAmt(it.invoiceValue), optAmt(it.taxableValue), optAmt(it.igst)],
              ],
            },
          });
        } else if (it.id === 'NIL') {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              widths: ['25%', '25%', '25%', '25%'],
              body: [
                ['No. of Records', 'Total Nil Amount', 'Total Exempted Amount', 'Total Non-GST Amount'],
                [optCnt(it.recordCount), optAmt(it.nilRated), optAmt(it.exempt), optAmt(it.nonGst)],
              ],
            },
          });
        } else if (it.id === 'DOC_ISSUE') {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              widths: ['25%', '25%', '25%', '25%'],
              body: [
                ['No. of Records', 'Documents Issued', 'Documents Cancelled', 'Net Issued Documents'],
                [optCnt(it.recordCount), optCnt(it.docIssued), optCnt(it.docCancelled), optCnt(it.docNetIssued)],
              ],
            },
          });
        } else {
          oldContent.push({
            style: 'tableExample',
            table: {
              headerRows: 1,
              body: [
                [
                  'No. of Records',
                  it.id === 'CDNR' || it.id === 'CDNRA' ? 'Total Note Value' : 'Total Invoice Value',
                  'Total Taxable Value',
                  'Total Integrated Tax',
                  'Total Central Tax',
                  'Total State/UT Tax',
                  'Total Cess',
                ],
                [
                  optCnt(it.recordCount),
                  it.id === 'HSN' ? 'NA' : optAmt(it.invoiceValue),
                  optAmt(it.taxableValue),
                  optAmt(it.igst),
                  optAmt(it.cgst),
                  optAmt(it.sgst),
                  optAmt(it.cess),
                ],
              ],
            },
          });
        }
      }

      oldContent.push(
        { text: 'Verification:', alignment: 'left', margin: [0, 8, 0, 2], fontSize: 9, bold: true },
        {
          text: 'I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom and in case of any reduction in output tax liability the benefit thereof has been/ will be passed on to the recipient of supply.',
          alignment: 'left',
          fontSize: 8.5,
        },
        { text: `Date: ${arnDate}`, alignment: 'left', margin: [0, 8, 0, 0], fontSize: 8.5 },
        { text: 'Signature', alignment: 'left', fontSize: 8.5 },
        { text: `Name of Authorized Signatory: ${fd.auth_name || ''}`, alignment: 'left', fontSize: 8.5 },
        { text: `Designation/Status: ${fd.auth_dg || ''}`, alignment: 'left', fontSize: 8.5 }
      );

      return {
        pageSize: 'A4',
        pageOrientation: 'landscape',
        watermark: { text: 'FINAL', color: 'black', opacity: 0.14, bold: true, fontSize: 160 },
        content: oldContent,
        styles: {
          header: { fontSize: 11.5, bold: true, alignment: 'center', margin: [0, 3, 0, 0] },
          tableExample: { fontSize: 7.5, margin: [0, 4, 0, 8] },
          retprd: { fontSize: 7.5, margin: [560, 4, 0, 6] },
        },
      };
    }

    // New GSTR-1 / IFF Format (newSumFlag === true)
    const tableBody = [
      [
        { text: 'Description', style: 'verticalCenter' },
        { text: 'No. of records', style: 'tableHeader' },
        { text: 'Document Type', style: 'tableHeader' },
        { text: 'Value (₹)', style: 'verticalCenter' },
        { text: 'Integrated Tax (₹)', style: 'verticalCenter' },
        { text: 'Central Tax (₹)', style: 'verticalCenter' },
        { text: 'State/UT Tax (₹)', style: 'verticalCenter' },
        { text: 'Cess (₹)', style: 'verticalCenter' },
      ],
    ];

    for (const row of GSTR1_NEW_ROWS) {
      if (row.requires && parsed.items.get(row.requires) === undefined) continue;
      if (row.rowType === 'sub-header') {
        tableBody.push([
          { text: row.subHeader, colSpan: 8, style: row.style || 'subheader' },
          {},
          {},
          {},
          {},
          {},
          {},
          {},
        ]);
      } else if (row.rowType === 'record') {
        const it = parsed.items.get(row.id);
        const span = row.colSpan || 1;
        const firstCell = {
          text: row.title || 'Total',
          style: row.style,
          colSpan: span > 1 ? span : undefined,
          fillColor: row.fillColor,
          bold: row.id === 'TTL_LIAB',
        };
        const recordRow = [firstCell];
        if (span === 3) {
          recordRow.push({}, {});
        } else {
          recordRow.push(
            {
              text: row.noCount ? '' : optCnt(it && (it.docNetIssued !== undefined ? it.docNetIssued : it.recordCount)),
              style: 'center',
              fillColor: row.fillColor,
            },
            {
              text: row.docType || '',
              style: 'center',
              fillColor: row.fillColor,
            }
          );
        }
        recordRow.push(
          {
            text: optAmt(it && (it.taxableValue !== undefined ? it.taxableValue : it.invoiceValue)),
            style: 'right',
            fillColor: row.fillColor,
            bold: row.id === 'TTL_LIAB',
          },
          {
            text: row.noIgst ? '' : optAmt(it && it.igst),
            style: row.noIgst ? 'greycell' : 'right',
            fillColor: row.noIgst ? '#949494' : row.fillColor,
            bold: row.id === 'TTL_LIAB',
          },
          {
            text: row.noCgst ? '' : optAmt(it && it.cgst),
            style: row.noCgst ? 'greycell' : 'right',
            fillColor: row.noCgst ? '#949494' : row.fillColor,
            bold: row.id === 'TTL_LIAB',
          },
          {
            text: row.noSgst ? '' : optAmt(it && it.sgst),
            style: row.noSgst ? 'greycell' : 'right',
            fillColor: row.noSgst ? '#949494' : row.fillColor,
            bold: row.id === 'TTL_LIAB',
          },
          {
            text: row.noCess ? '' : optAmt(it && it.cess),
            style: row.noCess ? 'greycell' : 'right',
            fillColor: row.noCess ? '#949494' : row.fillColor,
            bold: row.id === 'TTL_LIAB',
          }
        );
        tableBody.push(recordRow);
      } else if (row.rowType === 'blank') {
        tableBody.push([{ text: ' ', colSpan: 8 }, {}, {}, {}, {}, {}, {}, {}]);
      }
    }

    const content = [
      { text: isIff ? 'Invoice Furnishing Facility' : 'FORM GSTR-1', style: 'header' },
      { text: '[See rule 59(1)]', style: 'header' },
      { text: 'Details of outward supplies of goods or services', style: 'header' },
      {
        style: 'retprd',
        table: {
          widths: ['55%', '45%'],
          body: [
            [{ text: 'Financial year', fillColor: '#fbe4d5' }, finYr],
            [{ text: 'Tax period', fillColor: '#fbe4d5' }, periodLabel],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      {
        style: 'tableExample',
        table: {
          widths: ['5%', '5%', '30%', '60%'],
          body: [
            [{ text: '1' }, { text: 'GSTIN', colSpan: 2, fillColor: '#fbe4d5' }, '', { text: fd.gstin || bundle.gstin || '' }],
            [{ text: '2', rowSpan: 4 }, { text: '(a)', fillColor: '#fbe4d5' }, { text: 'Legal name of the registered person', fillColor: '#fbe4d5' }, fd.ln || fd.bn || '-'],
            ['', { text: '(b)', fillColor: '#fbe4d5' }, { text: 'Trade name if any', fillColor: '#fbe4d5' }, fd.tn || fd.bn || '-'],
            ['', { text: '(c)', fillColor: '#fbe4d5' }, { text: 'ARN', fillColor: '#fbe4d5' }, fd.arn || '-'],
            ['', { text: '(d)', fillColor: '#fbe4d5' }, { text: 'ARN date', fillColor: '#fbe4d5' }, arnDate || '-'],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      {
        style: 'tableExample',
        table: {
          headerRows: 1,
          widths: ['30%', '7%', '8%', '11%', '11%', '11%', '11%', '11%'],
          body: tableBody,
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      { text: 'Verification:', alignment: 'left', margin: [0, 6, 0, 2], fontSize: 9, bold: true },
      {
        text: 'I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom and in case of any reduction in output tax liability the benefit thereof has been/ will be passed on to the recipient of supply.',
        alignment: 'left',
        fontSize: 8.5,
      },
      { text: `Date: ${arnDate}`, alignment: 'left', margin: [0, 8, 0, 0], fontSize: 8.5 },
      { text: 'Signature', alignment: 'left', fontSize: 8.5 },
      { text: `Name of Authorized Signatory: ${fd.auth_name || ''}`, alignment: 'left', fontSize: 8.5 },
      { text: `Designation/Status: ${fd.auth_dg || ''}`, alignment: 'left', fontSize: 8.5 },
    ];

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      watermark: { text: 'FINAL', color: 'black', opacity: 0.1, bold: true, fontSize: 180 },
      content,
      styles: {
        header: { fontSize: 11.5, bold: true, alignment: 'center', margin: [0, 3, 0, 0] },
        subheader: { fillColor: '#fbe4d5', color: '#002060', bold: true },
        tableExample: { fontSize: 7.2, margin: [0, 5, 0, 8] },
        retprd: { fontSize: 7.5, margin: [560, 4, 0, 6] },
        tableHeader: { fontSize: 8, alignment: 'center', bold: true, fillColor: '#002060', color: '#ffffff' },
        verticalCenter: { margin: [0, 4, 0, 0], fontSize: 8, alignment: 'center', bold: true, fillColor: '#002060', color: '#ffffff' },
        greycell: { fillColor: '#949494' },
        center: { alignment: 'center' },
        right: { alignment: 'right' },
        subsec: { margin: [12, 0, 0, 0] },
        cdnsubsec: { color: '#002060', margin: [12, 0, 0, 0], bold: true },
        subSubsec: { margin: [24, 0, 0, 0] },
      },
    };
  }

  // -------------------- 2. FORM GSTR-3B PDF BUILDER (3b.js VERIFIED SPEC) --------------------
  function buildGstr3bPdfDocDef(bundle) {
    const fd = bundle.formDetails || {};
    const payload = bundle.payload || {};
    const r3b = bundle.r3b || {};
    const tpData = bundle.taxPayableData || {};
    const sysInt = bundle.sysInt || {};

    const filStat = String(fd.status || '').toUpperCase();
    if (filStat !== 'FIL') {
      throw new Error('Only filed GSTR-3B returns (status FIL) can be exported as PDF.');
    }

    const rtnPrd = String(bundle.rtnPrd || r3b.ret_period || '');
    const mm = parseInt(rtnPrd.slice(0, 2), 10) || 4;
    const yyyy = parseInt(rtnPrd.slice(2, 6), 10) || 2026;
    const prdNum = yyyy * 100 + mm;

    const isPortraitEra = prdNum >= 202008 || String(bundle.uPref || '').toUpperCase() === 'Q';
    const isEcomEra = prdNum >= 202207; // gstr3BEcomApplicableTime = 2022-07-01
    const isSettlementEra = prdNum >= 202208; // gstr3BItcHeadChangeTime = 2022-08-01 / SETL_1_06_STRT_PRD
    const isNegLiabEra = prdNum >= 202301; // 11-column Table 6.1

    const watermarkText = isPortraitEra ? '  FILED  ' : '  FINAL  ';

    const finYr = fd.fy || formatFyFromRtnPrd(rtnPrd);
    const periodLabel = fd.fm || formatPeriodText(rtnPrd, bundle.uPref);
    const arn = payload.arn || fd.arn || '-';
    const arnDt = String(payload.arnDt || fd.fil_dt || '-').replace(/-/g, '/');
    const legalName = payload.lglnm || fd.ln || fd.bn || '-';
    const tradeName = payload.trdnm || fd.tn || fd.bn || '-';
    const authSig = payload.authSig || fd.auth_name || '';
    const desig = payload.desig || fd.auth_dg || '';

    const sup = r3b.sup_details || {};
    const osup = sup.osup_det || {};
    const zero = sup.osup_zero || {};
    const nilEx = sup.osup_nil_exmp || {};
    const isupRev = sup.isup_rev || {};
    const nonGst = sup.osup_nongst || {};
    const eco = (r3b.eco_dtls && r3b.eco_dtls.eco_sup) || {};
    const ecoReg = (r3b.eco_dtls && r3b.eco_dtls.eco_reg_sup) || {};

    const interSup = r3b.inter_sup || {};
    const sumArr = (arr, field) =>
      Array.isArray(arr) ? arr.reduce((acc, o) => acc + num(o && o[field]), 0) : 0;
    const unregTx = sumArr(interSup.unreg_details, 'txval');
    const unregIgst = sumArr(interSup.unreg_details, 'iamt');
    const compTx = sumArr(interSup.comp_details, 'txval');
    const compIgst = sumArr(interSup.comp_details, 'iamt');
    const uinTx = sumArr(interSup.uin_details, 'txval');
    const uinIgst = sumArr(interSup.uin_details, 'iamt');

    const itcElg = r3b.itc_elg || {};
    const findItcRow = (arr, ty) =>
      (Array.isArray(arr) ? arr.find((x) => String(x.ty || '').toUpperCase() === ty) : null) || {};
    const sumItc = (arr, field) =>
      Array.isArray(arr) ? arr.reduce((acc, o) => acc + num(o && o[field]), 0) : 0;

    const impg = findItcRow(itcElg.itc_avl, 'IMPG');
    const imps = findItcRow(itcElg.itc_avl, 'IMPS');
    const isrc = findItcRow(itcElg.itc_avl, 'ISRC');
    const isd = findItcRow(itcElg.itc_avl, 'ISD');
    const othAvl = findItcRow(itcElg.itc_avl, 'OTH');

    const revRul = findItcRow(itcElg.itc_rev, 'RUL');
    const revOth = findItcRow(itcElg.itc_rev, 'OTH');
    const netItc = itcElg.itc_net || {
      iamt: sumItc(itcElg.itc_avl, 'iamt') - sumItc(itcElg.itc_rev, 'iamt'),
      camt: sumItc(itcElg.itc_avl, 'camt') - sumItc(itcElg.itc_rev, 'camt'),
      samt: sumItc(itcElg.itc_avl, 'samt') - sumItc(itcElg.itc_rev, 'samt'),
      csamt: sumItc(itcElg.itc_avl, 'csamt') - sumItc(itcElg.itc_rev, 'csamt'),
    };
    const inelgRul = findItcRow(itcElg.itc_inelg, 'RUL');
    const inelgOth = findItcRow(itcElg.itc_inelg, 'OTH');

    const inwList = (r3b.inward_sup && r3b.inward_sup.isup_details) || [];
    const inw0 = inwList.find((x) => String(x && x.ty).toUpperCase() === 'GST') || inwList[0] || {};
    const inw1 = inwList.find((x) => String(x && x.ty).toUpperCase() === 'NONGST') || inwList[1] || {};

    const intr = (r3b.intr_ltfee && r3b.intr_ltfee.intr_details) || {};
    const ltfee = (r3b.intr_ltfee && r3b.intr_ltfee.ltfee_details) || {};
    const sysIntObj = (sysInt && sysInt.interest) || {};

    const dbCr = tpData.returnsDbCdredList || {};
    const taxPayList = Array.isArray(dbCr.tax_pay) ? dbCr.tax_pay : [];
    const payNonRev = taxPayList.find((x) => Number(x.trancd) === 30002) || taxPayList[0] || {};
    const payRev = taxPayList.find((x) => Number(x.trancd) === 30003) || taxPayList[1] || {};

    const taxPaid = dbCr.tax_paid || {};
    const cashList = Array.isArray(taxPaid.pd_by_cash) ? taxPaid.pd_by_cash : [];
    const cashNonRev = cashList.find((x) => Number(x.trancd) === 30002) || {};
    const cashRev = cashList.find((x) => Number(x.trancd) === 30003) || {};

    const itcPaid = (Array.isArray(taxPaid.pd_by_itc) && (taxPaid.pd_by_itc.find((x) => Number(x.trancd) === 30002) || taxPaid.pd_by_itc[0])) || {};

    const nlsList = Array.isArray(taxPaid.pd_by_nls) ? taxPaid.pd_by_nls : [];
    const nlsNonRev = nlsList.find((x) => Number(x.trancd) === 30002) || {};
    const nlsRev = nlsList.find((x) => Number(x.trancd) === 30003) || {};

    const netPayList = Array.isArray(dbCr.net_tax_pay) ? dbCr.net_tax_pay : [];
    const netNonRev = netPayList.find((x) => Number(x.trancd) === 30002) || payNonRev;
    const netRev = netPayList.find((x) => Number(x.trancd) === 30003) || payRev;

    const othRevI = num(payNonRev.igst && payNonRev.igst.tx) || num(osup.iamt) + num(zero.iamt);
    const othRevC = num(payNonRev.cgst && payNonRev.cgst.tx) || num(osup.camt);
    const othRevS = num(payNonRev.sgst && payNonRev.sgst.tx) || num(osup.samt);
    const othRevCs = num(payNonRev.cess && payNonRev.cess.tx) || num(osup.csamt) + num(zero.csamt);

    const revI = num(payRev.igst && payRev.igst.tx) || num(isupRev.iamt);
    const revC = num(payRev.cgst && payRev.cgst.tx) || num(isupRev.camt);
    const revS = num(payRev.sgst && payRev.sgst.tx) || num(isupRev.samt);
    const revCs = num(payRev.cess && payRev.cess.tx) || num(isupRev.csamt);

    const table61 = isNegLiabEra
      ? {
          style: 'tableExample',
          table: {
            widths: ['9%', '9%', '9%', '9%', '9%', '9%', '9%', '9%', '9%', '9%', '10%'],
            body: [
              [
                { text: 'Description', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Tax payable', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Adjustment of negative liability of previous tax period', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Net Tax Payable', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Tax paid through ITC', colSpan: 4, alignment: 'center', bold: true, fillColor: '#F2F2F2' },
                {},
                {},
                {},
                { text: 'Tax paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Interest paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Late fee paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
              ],
              [
                {},
                {},
                {},
                {},
                { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
                {},
                {},
                {},
              ],
              [{ text: '(A) Other than reverse charge', colSpan: 11, bold: true, fillColor: '#E2E8F0' }, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}],
              [
                'Integrated Tax',
                { text: fmt2(othRevI), alignment: 'right' },
                { text: fmt2(nlsNonRev.igst && nlsNonRev.igst.tx), alignment: 'right' },
                { text: fmt2(netNonRev.igst && netNonRev.igst.tx), alignment: 'right' },
                { text: fmt2(itcPaid.igst_igst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.igst_cgst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.igst_sgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.igst && cashNonRev.igst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.igst && cashNonRev.igst.intr), alignment: 'right' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Central Tax',
                { text: fmt2(othRevC), alignment: 'right' },
                { text: fmt2(nlsNonRev.cgst && nlsNonRev.cgst.tx), alignment: 'right' },
                { text: fmt2(netNonRev.cgst && netNonRev.cgst.tx), alignment: 'right' },
                { text: fmt2(itcPaid.cgst_igst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.cgst_cgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.intr), alignment: 'right' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.fee), alignment: 'right' },
              ],
              [
                'State/UT Tax',
                { text: fmt2(othRevS), alignment: 'right' },
                { text: fmt2(nlsNonRev.sgst && nlsNonRev.sgst.tx), alignment: 'right' },
                { text: fmt2(netNonRev.sgst && netNonRev.sgst.tx), alignment: 'right' },
                { text: fmt2(itcPaid.sgst_igst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(itcPaid.sgst_sgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.intr), alignment: 'right' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.fee), alignment: 'right' },
              ],
              [
                'Cess',
                { text: fmt2(othRevCs), alignment: 'right' },
                { text: fmt2(nlsNonRev.cess && nlsNonRev.cess.tx), alignment: 'right' },
                { text: fmt2(netNonRev.cess && netNonRev.cess.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(itcPaid.cess_cess_amt), alignment: 'right' },
                { text: fmt2(cashNonRev.cess && cashNonRev.cess.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.cess && cashNonRev.cess.intr), alignment: 'right' },
                { text: '-', alignment: 'center' },
              ],
              [{ text: '(B) Reverse charge and supplies made u/s 9(5)', colSpan: 11, bold: true, fillColor: '#E2E8F0' }, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}],
              [
                'Integrated Tax',
                { text: fmt2(revI), alignment: 'right' },
                { text: fmt2(nlsRev.igst && nlsRev.igst.tx), alignment: 'right' },
                { text: fmt2(netRev.igst && netRev.igst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.igst && cashRev.igst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Central Tax',
                { text: fmt2(revC), alignment: 'right' },
                { text: fmt2(nlsRev.cgst && nlsRev.cgst.tx), alignment: 'right' },
                { text: fmt2(netRev.cgst && netRev.cgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.cgst && cashRev.cgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'State/UT Tax',
                { text: fmt2(revS), alignment: 'right' },
                { text: fmt2(nlsRev.sgst && nlsRev.sgst.tx), alignment: 'right' },
                { text: fmt2(netRev.sgst && netRev.sgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.sgst && cashRev.sgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Cess',
                { text: fmt2(revCs), alignment: 'right' },
                { text: fmt2(nlsRev.cess && nlsRev.cess.tx), alignment: 'right' },
                { text: fmt2(netRev.cess && netRev.cess.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.cess && cashRev.cess.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
            ],
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        }
      : {
          style: 'tableExample',
          table: {
            widths: ['14%', '11%', '11%', '11%', '11%', '10%', '11%', '11%', '10%'],
            body: [
              [
                { text: 'Description', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Total tax payable', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Tax paid through ITC', colSpan: 4, alignment: 'center', bold: true, fillColor: '#F2F2F2' },
                {},
                {},
                {},
                { text: 'Tax/Cess paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Interest paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
                { text: 'Late fee paid in cash', rowSpan: 2, bold: true, fillColor: '#F2F2F2' },
              ],
              [
                {},
                {},
                { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
                {},
                {},
                {},
              ],
              [{ text: '(A) Other than reverse charge', colSpan: 9, bold: true, fillColor: '#E2E8F0' }, {}, {}, {}, {}, {}, {}, {}, {}],
              [
                'Integrated Tax',
                { text: fmt2(othRevI), alignment: 'right' },
                { text: fmt2(itcPaid.igst_igst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.igst_cgst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.igst_sgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.igst && cashNonRev.igst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.igst && cashNonRev.igst.intr), alignment: 'right' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Central Tax',
                { text: fmt2(othRevC), alignment: 'right' },
                { text: fmt2(itcPaid.cgst_igst_amt), alignment: 'right' },
                { text: fmt2(itcPaid.cgst_cgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.intr), alignment: 'right' },
                { text: fmt2(cashNonRev.cgst && cashNonRev.cgst.fee), alignment: 'right' },
              ],
              [
                'State/UT Tax',
                { text: fmt2(othRevS), alignment: 'right' },
                { text: fmt2(itcPaid.sgst_igst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(itcPaid.sgst_sgst_amt), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.intr), alignment: 'right' },
                { text: fmt2(cashNonRev.sgst && cashNonRev.sgst.fee), alignment: 'right' },
              ],
              [
                'Cess',
                { text: fmt2(othRevCs), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(itcPaid.cess_cess_amt), alignment: 'right' },
                { text: fmt2(cashNonRev.cess && cashNonRev.cess.tx), alignment: 'right' },
                { text: fmt2(cashNonRev.cess && cashNonRev.cess.intr), alignment: 'right' },
                { text: '-', alignment: 'center' },
              ],
              [{ text: '(B) Reverse charge', colSpan: 9, bold: true, fillColor: '#E2E8F0' }, {}, {}, {}, {}, {}, {}, {}, {}],
              [
                'Integrated Tax',
                { text: fmt2(revI), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.igst && cashRev.igst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Central Tax',
                { text: fmt2(revC), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.cgst && cashRev.cgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'State/UT Tax',
                { text: fmt2(revS), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.sgst && cashRev.sgst.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Cess',
                { text: fmt2(revCs), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: fmt2(cashRev.cess && cashRev.cess.tx), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
            ],
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        };

    const contents = [
      { text: 'Form GSTR-3B', style: 'header' },
      { text: '[See rule 61(5)]', style: 'centerAlign', italics: true },
      {
        marginTop: 8,
        marginLeft: isPortraitEra ? 360 : 560,
        table: {
          widths: [75, 100],
          body: [
            [{ text: 'Year', bold: true, fillColor: '#FAD2B1' }, finYr],
            [{ text: 'Period', bold: true, fillColor: '#FAD2B1' }, periodLabel],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      {
        marginTop: 8,
        table: {
          widths: [200, '*'],
          body: [
            [{ text: '1. GSTIN', fillColor: '#FAD2B1', bold: true }, r3b.gstin || bundle.gstin || '-'],
            [{ text: '2(a). Legal name of the registered person', fillColor: '#FAD2B1', bold: true }, legalName],
            [{ text: '2(b). Trade name, if any', fillColor: '#FAD2B1', bold: true }, tradeName],
            [{ text: '2(c). ARN', fillColor: '#FAD2B1', bold: true }, arn],
            [{ text: '2(d). Date of ARN', fillColor: '#FAD2B1', bold: true }, arnDt],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      { text: '(Amount in ₹ for all tables)', alignment: 'right', fontSize: 7.5, margin: [0, 4, 0, 2] },
      {
        text: isEcomEra
          ? '3.1 Details of Outward supplies and inward supplies liable to reverse charge (other than those covered by Table 3.1.1)'
          : '3.1 Details of Outward supplies and inward supplies liable to reverse charge',
        style: 'subheader',
      },
      {
        style: 'tableExample',
        table: {
          widths: ['36%', '13%', '13%', '13%', '13%', '12%'],
          body: [
            [
              { text: 'Nature of Supplies', bold: true, fillColor: '#F2F2F2' },
              { text: 'Total Taxable value', bold: true, fillColor: '#F2F2F2' },
              { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
            ],
            [
              '(a) Outward taxable supplies (other than zero rated, nil rated and exempted)',
              { text: fmt2(osup.txval), alignment: 'right' },
              { text: fmt2(osup.iamt), alignment: 'right' },
              { text: fmt2(osup.camt), alignment: 'right' },
              { text: fmt2(osup.samt), alignment: 'right' },
              { text: fmt2(osup.csamt), alignment: 'right' },
            ],
            [
              '(b) Outward taxable supplies (zero rated)',
              { text: fmt2(zero.txval), alignment: 'right' },
              { text: fmt2(zero.iamt), alignment: 'right' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
              { text: fmt2(zero.csamt), alignment: 'right' },
            ],
            [
              '(c) Other outward supplies (Nil rated, exempted)',
              { text: fmt2(nilEx.txval), alignment: 'right' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
            ],
            [
              '(d) Inward supplies (liable to reverse charge)',
              { text: fmt2(isupRev.txval), alignment: 'right' },
              { text: fmt2(isupRev.iamt), alignment: 'right' },
              { text: fmt2(isupRev.camt), alignment: 'right' },
              { text: fmt2(isupRev.samt), alignment: 'right' },
              { text: fmt2(isupRev.csamt), alignment: 'right' },
            ],
            [
              '(e) Non-GST outward supplies',
              { text: fmt2(nonGst.txval), alignment: 'right' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
              { text: '-', alignment: 'center' },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
    ];

    if (isEcomEra || num(eco.txval) > 0 || num(ecoReg.txval) > 0) {
      contents.push(
        { text: '3.1.1 Details of Supplies notified under section 9(5) of the CGST Act, 2017 and corresponding provisions in IGST/UTGST/SGST Acts', style: 'subheader' },
        {
          style: 'tableExample',
          table: {
            widths: ['36%', '13%', '13%', '13%', '13%', '12%'],
            body: [
              [
                { text: 'Nature of Supplies', bold: true, fillColor: '#F2F2F2' },
                { text: 'Total Taxable value', bold: true, fillColor: '#F2F2F2' },
                { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
                { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
              ],
              [
                '(i) Taxable supplies on which electronic commerce operator pays tax u/s 9(5) [to be furnished by electronic commerce operator]',
                { text: fmt2(eco.txval), alignment: 'right' },
                { text: fmt2(eco.iamt), alignment: 'right' },
                { text: fmt2(eco.camt), alignment: 'right' },
                { text: fmt2(eco.samt), alignment: 'right' },
                { text: fmt2(eco.csamt), alignment: 'right' },
              ],
              [
                '(ii) Taxable supplies made by registered person through electronic commerce operator, on which electronic commerce operator is required to pay tax u/s 9(5)',
                { text: fmt2(ecoReg.txval), alignment: 'right' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
            ],
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        }
      );
    }

    contents.push(
      {
        text: isEcomEra
          ? '3.2 Out of supplies made in 3.1 (a) and 3.1.1 (i) above, details of inter-state supplies made'
          : '3.2 Of the supplies shown in 3.1 (a) above, details of inter-State supplies made to unregistered persons, composition taxable persons and UIN holders',
        style: 'subheader',
      },
      {
        style: 'tableExample',
        table: {
          widths: ['56%', '22%', '22%'],
          body: [
            [
              { text: 'Nature of Supplies', bold: true, fillColor: '#F2F2F2' },
              { text: 'Total Taxable value', bold: true, fillColor: '#F2F2F2' },
              { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
            ],
            ['Supplies made to Unregistered Persons', { text: fmt2(unregTx), alignment: 'right' }, { text: fmt2(unregIgst), alignment: 'right' }],
            ['Supplies made to Composition Taxable Persons', { text: fmt2(compTx), alignment: 'right' }, { text: fmt2(compIgst), alignment: 'right' }],
            ['Supplies made to UIN holders', { text: fmt2(uinTx), alignment: 'right' }, { text: fmt2(uinIgst), alignment: 'right' }],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      { text: '4. Eligible ITC', style: 'subheader' },
      {
        style: 'tableExample',
        table: {
          widths: ['52%', '12%', '12%', '12%', '12%'],
          body: isPortraitEra
            ? [
                [
                  { text: 'Details', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
                ],
                [{ text: '(A) ITC Available (whether in full or part)', bold: true }, '', '', '', ''],
                ['(1) Import of goods', { text: fmt2(impg.iamt), alignment: 'right' }, { text: fmt2(impg.camt), alignment: 'right' }, { text: fmt2(impg.samt), alignment: 'right' }, { text: fmt2(impg.csamt), alignment: 'right' }],
                ['(2) Import of services', { text: fmt2(imps.iamt), alignment: 'right' }, { text: fmt2(imps.camt), alignment: 'right' }, { text: fmt2(imps.samt), alignment: 'right' }, { text: fmt2(imps.csamt), alignment: 'right' }],
                ['(3) Inward supplies liable to reverse charge (other than 1 & 2 above)', { text: fmt2(isrc.iamt), alignment: 'right' }, { text: fmt2(isrc.camt), alignment: 'right' }, { text: fmt2(isrc.samt), alignment: 'right' }, { text: fmt2(isrc.csamt), alignment: 'right' }],
                ['(4) Inward supplies from ISD', { text: fmt2(isd.iamt), alignment: 'right' }, { text: fmt2(isd.camt), alignment: 'right' }, { text: fmt2(isd.samt), alignment: 'right' }, { text: fmt2(isd.csamt), alignment: 'right' }],
                ['(5) All other ITC', { text: fmt2(othAvl.iamt), alignment: 'right' }, { text: fmt2(othAvl.camt), alignment: 'right' }, { text: fmt2(othAvl.samt), alignment: 'right' }, { text: fmt2(othAvl.csamt), alignment: 'right' }],
                [{ text: '(B) ITC Reversed', bold: true }, '', '', '', ''],
                [
                  isSettlementEra
                    ? '(1) As per rules 38, 42 & 43 of CGST Rules and section 17(5)'
                    : '(1) As per rules 42 & 43 of CGST Rules',
                  { text: fmt2(revRul.iamt), alignment: 'right' },
                  { text: fmt2(revRul.camt), alignment: 'right' },
                  { text: fmt2(revRul.samt), alignment: 'right' },
                  { text: fmt2(revRul.csamt), alignment: 'right' },
                ],
                ['(2) Others', { text: fmt2(revOth.iamt), alignment: 'right' }, { text: fmt2(revOth.camt), alignment: 'right' }, { text: fmt2(revOth.samt), alignment: 'right' }, { text: fmt2(revOth.csamt), alignment: 'right' }],
                [
                  { text: '(C) Net ITC Available (A) - (B)', bold: true },
                  { text: fmt2(netItc.iamt), alignment: 'right', bold: true },
                  { text: fmt2(netItc.camt), alignment: 'right', bold: true },
                  { text: fmt2(netItc.samt), alignment: 'right', bold: true },
                  { text: fmt2(netItc.csamt), alignment: 'right', bold: true },
                ],
                [
                  { text: isSettlementEra ? '(D) Other Details' : '(D) Ineligible ITC', bold: true },
                  { text: fmt2(sumItc(itcElg.itc_inelg, 'iamt')), alignment: 'right' },
                  { text: fmt2(sumItc(itcElg.itc_inelg, 'camt')), alignment: 'right' },
                  { text: fmt2(sumItc(itcElg.itc_inelg, 'samt')), alignment: 'right' },
                  { text: fmt2(sumItc(itcElg.itc_inelg, 'csamt')), alignment: 'right' },
                ],
                [
                  isSettlementEra ? '(1) ITC reclaimed which was reversed under Table 4(B)(2) in earlier tax period' : '(1) As per section 17(5)',
                  { text: fmt2(inelgRul.iamt), alignment: 'right' },
                  { text: fmt2(inelgRul.camt), alignment: 'right' },
                  { text: fmt2(inelgRul.samt), alignment: 'right' },
                  { text: fmt2(inelgRul.csamt), alignment: 'right' },
                ],
                [
                  isSettlementEra ? '(2) Ineligible ITC under section 16(4) & ITC restricted due to PoS rules' : '(2) Others',
                  { text: fmt2(inelgOth.iamt), alignment: 'right' },
                  { text: fmt2(inelgOth.camt), alignment: 'right' },
                  { text: fmt2(inelgOth.samt), alignment: 'right' },
                  { text: fmt2(inelgOth.csamt), alignment: 'right' },
                ],
              ]
            : [
                [
                  { text: 'Details', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
                ],
                ['(A) ITC Available', { text: fmt2(sumItc(itcElg.itc_avl, 'iamt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_avl, 'camt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_avl, 'samt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_avl, 'csamt')), alignment: 'right' }],
                ['(B) ITC Reversed', { text: fmt2(sumItc(itcElg.itc_rev, 'iamt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_rev, 'camt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_rev, 'samt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_rev, 'csamt')), alignment: 'right' }],
                ['(C) Net ITC Available (A) - (B)', { text: fmt2(netItc.iamt), alignment: 'right' }, { text: fmt2(netItc.camt), alignment: 'right' }, { text: fmt2(netItc.samt), alignment: 'right' }, { text: fmt2(netItc.csamt), alignment: 'right' }],
                ['(D) Ineligible ITC', { text: fmt2(sumItc(itcElg.itc_inelg, 'iamt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_inelg, 'camt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_inelg, 'samt')), alignment: 'right' }, { text: fmt2(sumItc(itcElg.itc_inelg, 'csamt')), alignment: 'right' }],
              ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      { text: '5. Values of exempt, nil-rated and non-GST inward supplies', style: 'subheader' },
      {
        style: 'tableExample',
        table: {
          widths: ['56%', '22%', '22%'],
          body: [
            [
              { text: 'Nature of Supplies', bold: true, fillColor: '#F2F2F2' },
              { text: 'Inter-State supplies', bold: true, fillColor: '#F2F2F2' },
              { text: 'Intra-State supplies', bold: true, fillColor: '#F2F2F2' },
            ],
            ['From a supplier under composition scheme, Exempt and Nil rated supply', { text: fmt2(inw0.inter), alignment: 'right' }, { text: fmt2(inw0.intra), alignment: 'right' }],
            ['Non-GST supply', { text: fmt2(inw1.inter), alignment: 'right' }, { text: fmt2(inw1.intra), alignment: 'right' }],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      { text: '5.1 Interest and Late fee', style: 'subheader' },
      {
        style: 'tableExample',
        table: {
          widths: ['44%', '14%', '14%', '14%', '14%'],
          body: [
            [
              { text: 'Details', bold: true, fillColor: '#F2F2F2' },
              { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
              { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
            ],
            ...(isSettlementEra
              ? [
                  [
                    'System computed Interest',
                    { text: num(sysIntObj.iamt) ? fmt2(sysIntObj.iamt) : '-', alignment: num(sysIntObj.iamt) ? 'right' : 'center' },
                    { text: num(sysIntObj.camt) ? fmt2(sysIntObj.camt) : '-', alignment: num(sysIntObj.camt) ? 'right' : 'center' },
                    { text: num(sysIntObj.samt) ? fmt2(sysIntObj.samt) : '-', alignment: num(sysIntObj.samt) ? 'right' : 'center' },
                    { text: num(sysIntObj.csamt) ? fmt2(sysIntObj.csamt) : '-', alignment: num(sysIntObj.csamt) ? 'right' : 'center' },
                  ],
                ]
              : []),
            [
              isSettlementEra ? 'Interest Paid' : 'Interest',
              { text: fmt2(intr.iamt), alignment: 'right' },
              { text: fmt2(intr.camt), alignment: 'right' },
              { text: fmt2(intr.samt), alignment: 'right' },
              { text: fmt2(intr.csamt), alignment: 'right' },
            ],
            [
              'Late fee',
              { text: '-', alignment: 'center' },
              { text: fmt2(ltfee.camt), alignment: 'right' },
              { text: fmt2(ltfee.samt), alignment: 'right' },
              { text: '-', alignment: 'center' },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      },
      { text: '6.1 Payment of tax', style: 'subheader' },
      table61
    );

    const brkRows = [
      [
        { text: 'Period', bold: true, fillColor: '#F2F2F2' },
        { text: 'Integrated Tax', bold: true, fillColor: '#F2F2F2' },
        { text: 'Central Tax', bold: true, fillColor: '#F2F2F2' },
        { text: 'State/UT Tax', bold: true, fillColor: '#F2F2F2' },
        { text: 'Cess', bold: true, fillColor: '#F2F2F2' },
      ],
    ];
    if (Array.isArray(r3b.liab_breakup) && r3b.liab_breakup.length > 0) {
      const sortedBrk = [...r3b.liab_breakup].sort((a, b) => {
        const ay = parseInt(String(a.ret_period || '').slice(2), 10) || 0;
        const by = parseInt(String(b.ret_period || '').slice(2), 10) || 0;
        if (ay !== by) return by - ay;
        const am = parseInt(String(a.ret_period || '').slice(0, 2), 10) || 0;
        const bm = parseInt(String(b.ret_period || '').slice(0, 2), 10) || 0;
        return bm - am;
      });
      for (const b of sortedBrk) {
        const bp = String(b.ret_period || '');
        const bLabel = bp.length === 6 ? `${MONTH_NAMES[parseInt(bp.slice(0, 2), 10)] || bp.slice(0, 2)} ${bp.slice(2)}` : bp;
        const l = b.liability || {};
        brkRows.push([
          bLabel,
          { text: fmt2(l.iamt), alignment: 'right' },
          { text: fmt2(l.camt), alignment: 'right' },
          { text: fmt2(l.samt), alignment: 'right' },
          { text: fmt2(l.csamt), alignment: 'right' },
        ]);
      }
    } else {
      let sumI = 0;
      let sumC = 0;
      let sumS = 0;
      let sumCs = 0;
      for (const row of taxPayList) {
        sumI += num(row.igst && row.igst.tx);
        sumC += num(row.cgst && row.cgst.tx);
        sumS += num(row.sgst && row.sgst.tx);
        sumCs += num(row.cess && row.cess.tx);
      }
      brkRows.push([
        `${MONTH_NAMES[mm] || mm} ${yyyy}`,
        { text: fmt2(sumI), alignment: 'right' },
        { text: fmt2(sumC), alignment: 'right' },
        { text: fmt2(sumS), alignment: 'right' },
        { text: fmt2(sumCs), alignment: 'right' },
      ]);
    }
    contents.push(
      { text: 'Breakup of tax liability declared (for interest computation)', style: 'subheader' },
      {
        style: 'tableExample',
        table: { widths: ['20%', '20%', '20%', '20%', '20%'], body: brkRows },
        layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
      }
    );

    contents.push(
      { text: 'Verification:', bold: true, fontSize: 9, margin: [0, 6, 0, 2] },
      {
        text: 'I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom.',
        fontSize: 8.5,
      },
      {
        marginTop: 8,
        layout: 'noBorders',
        table: {
          widths: ['50%', '50%'],
          body: [
            [
              { text: `Date: ${arnDt}`, fontSize: 8.5 },
              {
                text: `Name of Authorized Signatory: ${authSig}
Designation / Status: ${desig}`,
                fontSize: 8.5,
              },
            ],
          ],
        },
      }
    );

    return {
      pageSize: 'A4',
      pageOrientation: isPortraitEra ? 'portrait' : 'landscape',
      pageMargins: isPortraitEra ? [20, 32] : [30, 36],
      watermark: { text: watermarkText, color: 'grey', opacity: 0.22, fontSize: isPortraitEra ? 110 : 80 },
      content: contents,
      styles: {
        header: { fontSize: 15, bold: true, alignment: 'center', margin: [0, 0, 0, 4] },
        subheader: { fillColor: '#FDE9D9', fontSize: 9, bold: true, margin: [0, 6, 0, 2] },
        tableExample: { fontSize: 7.5, margin: [0, 2, 0, 8] },
        centerAlign: { alignment: 'center', fontSize: 9 },
      },
    };
  }

    // -------------------- 3. PMT-06 CHALLAN RECEIPT PDF BUILDER --------------------
  function reasonCodeToText(code) {
    const c = String(code || '').toUpperCase();
    if (c === 'AOP') return 'Any other payment';
    if (c.startsWith('QRMP')) return 'Monthly payment for quarterly return';
    return c || '-';
  }

  function formatChlnPeriod(prd) {
    const s = String(prd || '');
    if (s.length !== 6) return { fy: '-', month: s || '-' };
    const mm = parseInt(s.slice(0, 2), 10) || 4;
    const yyyy = parseInt(s.slice(2, 6), 10) || 2026;
    const fyStart = mm >= 4 ? yyyy : yyyy - 1;
    return {
      fy: `${fyStart}-${String(fyStart + 1).slice(-2)}`,
      month: `${MONTH_NAMES[mm] || mm} ${yyyy}`,
    };
  }

  function formatPaymentMode(mod, subMod, bankName) {
    const m = String(mod || '').toUpperCase();
    const s = String(subMod || '').toUpperCase();
    const b = bankName || '-';
    if (m === 'EPY') {
      if (s === 'UP') return `e-Payment (UPI) - ${b}`;
      if (s === 'CC') return `e-Payment (Credit Card) - ${b}`;
      if (s === 'DC') return `e-Payment (Debit Card) - ${b}`;
      return `e-Payment (Net Banking) - ${b}`;
    }
    if (m === 'NER') return `NEFT/RTGS - ${b}`;
    if (m === 'OTC') return `Over The Counter (${s || 'Cash/Cheque'}) - ${b}`;
    return `${mod || '-'} - ${b}`;
  }

  function buildChallanReceiptPdfDocDef(a) {
    const sgstLabel = String(a.ut || '').toUpperCase() === 'Y' ? 'UTGST(0007)' : 'SGST(0006)';
    const subTax = num(a.cess_tax_amt) + num(a.cgst_tax_amt) + num(a.igst_tax_amt);
    const subInt = num(a.cess_int_amt) + num(a.cgst_int_amt) + num(a.igst_int_amt);
    const subPen = num(a.cess_pen_amt) + num(a.cgst_pen_amt) + num(a.igst_pen_amt);
    const subFee = num(a.cess_fee_amt) + num(a.cgst_fee_amt) + num(a.igst_fee_amt);
    const subOth = num(a.cess_oth_amt) + num(a.cgst_oth_amt) + num(a.igst_oth_amt);
    const subTot = num(a.cess_tot_amt) + num(a.cgst_tot_amt) + num(a.igst_tot_amt);

    const dash = (v) => (num(v) > 0 ? String(v) : '-');
    const rsn = String(a.chln_rsn || '').toUpperCase();
    const prdMeta = formatChlnPeriod(a.chln_prd);

    const content = [
      {
        style: 'demoTable',
        table: {
          widths: ['*'],
          body: [
            [{ text: 'GOODS AND SERVICES TAX\nPAYMENT RECEIPT', alignment: 'center', bold: true, fontSize: 11, color: '#000' }],
            [
              {
                layout: 'noBorders',
                table: {
                  widths: ['*', '*', '*', '28%'],
                  body: [
                    [
                      { text: ['CPIN: ', { text: String(a.cpin || '-'), bold: true, color: '#000' }] },
                      { text: ['Deposit Date: ', { text: String(a.pymnt_dt || a.payment_dt || '-'), bold: true, color: '#000' }] },
                      { text: ['Deposit Time: ', { text: String(a.pymnt_tmstmp || a.payment_tim || '-'), bold: true, color: '#000' }] },
                      { text: ['e-Scroll: ', { text: String(a.eScroll || 'NA'), bold: true, fontSize: 7.5, color: '#000' }] },
                    ],
                  ],
                },
              },
            ],
            [{ text: 'Payment Particulars', bold: true, color: '#000', fillColor: '#F1F5F9' }],
            [
              {
                layout: 'noBorders',
                table: {
                  widths: ['*', '*', '*'],
                  body: [
                    [
                      { text: ['CIN: ', { text: String(a.cin || '-'), bold: true, color: '#000' }] },
                      { text: ['Name of Bank: ', { text: String(a.bank_nam || '-'), bold: true, color: '#000' }] },
                      { text: ['BRN: ', { text: String(a.brn_num || '-'), bold: true, color: '#000' }] },
                    ],
                  ],
                },
              },
            ],
            [{ text: 'Details of Taxpayer', bold: true, color: '#000', fillColor: '#F1F5F9' }],
            [
              {
                layout: 'noBorders',
                table: {
                  widths: ['*', '*', '*'],
                  body: [
                    [
                      { text: ['GSTIN: ', { text: String(a.gstin || '-'), bold: true, color: '#000' }] },
                      { text: ['E-mail Id: ', { text: String(a.email_id || '-'), bold: true, color: '#000' }] },
                      { text: ['Mobile No.: ', { text: String(a.mobile_num || '-'), bold: true, color: '#000' }] },
                    ],
                    [
                      { text: ['Name: ', { text: String(a.reg_nam || '-'), bold: true, color: '#000' }] },
                      { text: ['Address: ', { text: String(a.address || '-'), bold: true, color: '#000' }], colSpan: 2 },
                      '',
                    ],
                  ],
                },
              },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
    ];

    if (rsn && (rsn.startsWith('QRMP') || rsn === 'AOP')) {
      content.push({
        style: 'demoTable',
        marginTop: 6,
        table: {
          widths: ['*'],
          body: [
            [{ text: 'Reason For Challan', alignment: 'center', bold: true, color: '#000', fillColor: '#F1F5F9' }],
            [
              {
                layout: 'noBorders',
                table: {
                  widths: ['*', '*', '*'],
                  body: [
                    rsn.startsWith('QRMP')
                      ? [
                          { text: ['Reason: ', { text: reasonCodeToText(rsn), bold: true, color: '#000' }] },
                          { text: ['Financial Year: ', { text: prdMeta.fy, bold: true, color: '#000' }] },
                          { text: ['Period: ', { text: prdMeta.month, bold: true, color: '#000' }] },
                        ]
                      : [{ text: ['Reason: ', { text: reasonCodeToText(rsn), bold: true, color: '#000' }] }, '', ''],
                  ],
                },
              },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      });
    }

    content.push({
      style: 'demoTable',
      marginTop: 6,
      table: {
        widths: ['16%', '14%', '11%', '11%', '11%', '11%', '11%', '15%'],
        body: [
          [{ text: 'Details of Deposit (All Amounts in Rs.)', colSpan: 8, alignment: 'center', bold: true, color: '#000', fillColor: '#F1F5F9' }, {}, {}, {}, {}, {}, {}, {}],
          [
            { text: 'Government', bold: true, alignment: 'center', color: '#000' },
            { text: 'Major Head', bold: true, alignment: 'center', color: '#000' },
            { text: 'Tax', bold: true, alignment: 'center', color: '#000' },
            { text: 'Interest', bold: true, alignment: 'center', color: '#000' },
            { text: 'Penalty', bold: true, alignment: 'center', color: '#000' },
            { text: 'Fee', bold: true, alignment: 'center', color: '#000' },
            { text: 'Others', bold: true, alignment: 'center', color: '#000' },
            { text: 'Total', bold: true, alignment: 'center', color: '#000' },
          ],
          [
            { text: '\nGovernment\nof India', rowSpan: 4, alignment: 'center', color: '#000' },
            { text: 'CGST(0005)', color: '#000' },
            { text: dash(a.cgst_tax_amt), alignment: 'right' },
            { text: dash(a.cgst_int_amt), alignment: 'right' },
            { text: dash(a.cgst_pen_amt), alignment: 'right' },
            { text: dash(a.cgst_fee_amt), alignment: 'right' },
            { text: dash(a.cgst_oth_amt), alignment: 'right' },
            { text: dash(a.cgst_tot_amt), alignment: 'right', bold: true, color: '#000' },
          ],
          [
            '',
            { text: 'IGST(0008)', color: '#000' },
            { text: dash(a.igst_tax_amt), alignment: 'right' },
            { text: dash(a.igst_int_amt), alignment: 'right' },
            { text: dash(a.igst_pen_amt), alignment: 'right' },
            { text: dash(a.igst_fee_amt), alignment: 'right' },
            { text: dash(a.igst_oth_amt), alignment: 'right' },
            { text: dash(a.igst_tot_amt), alignment: 'right', bold: true, color: '#000' },
          ],
          [
            '',
            { text: 'CESS(0009)', color: '#000' },
            { text: dash(a.cess_tax_amt), alignment: 'right' },
            { text: dash(a.cess_int_amt), alignment: 'right' },
            { text: dash(a.cess_pen_amt), alignment: 'right' },
            { text: dash(a.cess_fee_amt), alignment: 'right' },
            { text: dash(a.cess_oth_amt), alignment: 'right' },
            { text: dash(a.cess_tot_amt), alignment: 'right', bold: true, color: '#000' },
          ],
          [
            '',
            { text: 'Sub-Total', bold: true, color: '#000' },
            { text: String(subTax), alignment: 'right', bold: true },
            { text: String(subInt), alignment: 'right', bold: true },
            { text: String(subPen), alignment: 'right', bold: true },
            { text: String(subFee), alignment: 'right', bold: true },
            { text: String(subOth), alignment: 'right', bold: true },
            { text: String(subTot), alignment: 'right', bold: true, color: '#000' },
          ],
          [
            { text: String(a.stNam || `State (${a.sgst_state_cd || a.state_cd || '-'})`), color: '#000' },
            { text: sgstLabel, color: '#000' },
            { text: dash(a.sgst_tax_amt), alignment: 'right' },
            { text: dash(a.sgst_int_amt), alignment: 'right' },
            { text: dash(a.sgst_pen_amt), alignment: 'right' },
            { text: dash(a.sgst_fee_amt), alignment: 'right' },
            { text: dash(a.sgst_oth_amt), alignment: 'right' },
            { text: dash(a.sgst_tot_amt), alignment: 'right', bold: true, color: '#000' },
          ],
          [
            { text: 'Total Amount', colSpan: 2, bold: true, color: '#000' },
            '',
            { text: String(a.total_amt ?? '-'), colSpan: 6, alignment: 'right', bold: true, color: '#000' },
            '',
            '',
            '',
            '',
            '',
          ],
          [
            { text: 'Total Amount (in words)', colSpan: 2, bold: true, color: '#000' },
            '',
            { text: String(a.total_amt_word || '-'), colSpan: 6, alignment: 'right', bold: true, color: '#000' },
            '',
            '',
            '',
            '',
            '',
          ],
          [
            {
              text: `Mode of Payment: ${formatPaymentMode(a.payment_mod, a.sub_pay_mod, a.bank_nam)}`,
              colSpan: 8,
              bold: true,
              color: '#000',
            },
            {},
            {},
            {},
            {},
            {},
            {},
            {},
          ],
          [
            {
              text: "Notes:\n1. Status of the transaction can be tracked under 'Track Payment Status' at GST website.\n2. Payment status will be set as 'Paid' for this transaction.\n3. This is a system generated receipt.",
              colSpan: 8,
              fontSize: 8,
            },
            {},
            {},
            {},
            {},
            {},
            {},
            {},
          ],
        ],
      },
      layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
    });

    return {
      pageSize: 'LETTER',
      pageOrientation: 'portrait',
      pageMargins: [32, 42, 32, 42],
      content,
      styles: {
        demoTable: { color: '#334155', fontSize: 9 },
      },
    };
  }

  // -------------------- 4. ELECTRONIC LEDGER & TURNOVER STATEMENT PDF --------------------
  function buildLedgerStatementPdfDocDef(tp, authSnap, fyLabel) {
    const l = (authSnap && authSnap.ledger) || {};
    const content = [
      { text: 'GST ELECTRONIC LEDGER & TURNOVER STATEMENT', style: 'header' },
      {
        marginTop: 8,
        table: {
          widths: ['30%', '70%'],
          body: [
            [{ text: 'GSTIN', bold: true, fillColor: '#F1F5F9' }, tp.gstin],
            [{ text: 'Legal / Trade Name', bold: true, fillColor: '#F1F5F9' }, tp.legalName || tp.tradeName || '-'],
            [{ text: 'Financial Year', bold: true, fillColor: '#F1F5F9' }, `FY ${fyLabel}`],
            [{ text: 'Generated On', bold: true, fillColor: '#F1F5F9' }, new Date().toLocaleString('en-IN')],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      { text: 'Electronic Cash & Credit Ledger Balances (₹)', style: 'subheader' },
      {
        table: {
          widths: ['28%', '18%', '18%', '18%', '18%'],
          body: [
            [
              { text: 'Ledger Account', bold: true, fillColor: '#002060', color: '#fff' },
              { text: 'IGST (₹)', bold: true, fillColor: '#002060', color: '#fff', alignment: 'right' },
              { text: 'CGST (₹)', bold: true, fillColor: '#002060', color: '#fff', alignment: 'right' },
              { text: 'SGST (₹)', bold: true, fillColor: '#002060', color: '#fff', alignment: 'right' },
              { text: 'Cess (₹)', bold: true, fillColor: '#002060', color: '#fff', alignment: 'right' },
            ],
            ['Electronic Cash Ledger', { text: fmt2(l.igst_cash_bal), alignment: 'right' }, { text: fmt2(l.cgst_cash_bal), alignment: 'right' }, { text: fmt2(l.sgst_cash_bal), alignment: 'right' }, { text: fmt2(l.cess_cash_bal), alignment: 'right' }],
            ['Electronic Credit (ITC) Ledger', { text: fmt2(l.igst_itc_bal), alignment: 'right' }, { text: fmt2(l.cgst_itc_bal), alignment: 'right' }, { text: fmt2(l.sgst_itc_bal), alignment: 'right' }, { text: fmt2(l.cess_itc_bal), alignment: 'right' }],
            ['RCM Liability / Credit', { text: fmt2(l.igst_rcm_bal), alignment: 'right' }, { text: fmt2(l.cgst_rcm_bal), alignment: 'right' }, { text: fmt2(l.sgst_rcm_bal), alignment: 'right' }, { text: fmt2(l.cess_rcm_bal), alignment: 'right' }],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
    ];

    return {
      pageSize: 'A4',
      pageOrientation: 'portrait',
      pageMargins: [32, 40, 32, 40],
      content,
      styles: {
        header: { fontSize: 13, bold: true, alignment: 'center' },
        subheader: { fontSize: 10, bold: true, margin: [0, 12, 0, 5] },
      },
    };
  }


  function formatLedgerMonYY(prdStr) {
    const clean = String(prdStr || '').replace(/[^0-9]/g, '');
    if (clean.length < 6) return prdStr || '-';
    const MON_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const first4 = parseInt(clean.slice(0, 4), 10);
    let mm = 0;
    let yyyy = '';
    if (first4 >= 2017 && first4 <= 2099) {
      yyyy = clean.slice(0, 4);
      mm = parseInt(clean.slice(4, 6), 10);
    } else {
      mm = parseInt(clean.slice(0, 2), 10);
      yyyy = clean.slice(2, 6);
    }
    if (mm >= 1 && mm <= 12 && yyyy.length === 4) {
      return `${MON_SHORT[mm]}-${yyyy.slice(-2)}`;
    }
    return prdStr || '-';
  }

  function formatRcmDateDMY(dtStr) {
    const s = String(dtStr || '').trim();
    const m = s.match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})$/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return s || '-';
  }

  // -------------------- 5. ELECTRONIC CASH LEDGER STATEMENT PDF --------------------
  function buildCashLedgerStatementPdfDocDef(tp, stmtData, fyLabel) {
    const rows = Array.isArray(stmtData && stmtData.tr) ? stmtData.tr : [];
    const body = [
      [
        { text: 'Sr.', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        { text: 'Date', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Time', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Rpt Date', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Reference No.', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Period', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Description', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Type', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        { text: 'Amount debited / credited (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
        { text: 'Balance (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
      ],
      [
        {}, {}, {}, {}, {}, {}, {}, {},
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
      ],
    ];

    let txSeq = 0;
    rows.forEach((r) => {
      const isBalRow = !r.tr_typ;
      if (!isBalRow) txSeq++;
      const srLabel = isBalRow ? '-' : String(txSeq);
      const fill = isBalRow ? '#F1F5F9' : undefined;
      const trTypeLabel = r.tr_typ === 'Cr' ? 'Credit' : r.tr_typ === 'Dr' ? 'Debit' : (r.tr_typ || '-');
      const dashCell = { text: '-', alignment: 'center', fillColor: fill };
      body.push([
        { text: srLabel, alignment: 'center', fillColor: fill },
        { text: r.dpt_dt || '-', fillColor: fill },
        { text: r.dpt_time || '-', fillColor: fill },
        { text: r.rpt_dt || '-', fillColor: fill },
        { text: r.refNo || r.ref_no || '-', fillColor: fill },
        { text: formatLedgerMonYY(r.ret_period), fillColor: fill },
        { text: r.desc || '-', bold: isBalRow, fillColor: fill },
        { text: trTypeLabel, alignment: 'center', bold: true, fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.igst && r.igst.tot), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.cgst && r.cgst.tot), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.sgst && r.sgst.tot), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.cess && r.cess.tot), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.tot_tr_amt), alignment: 'right', bold: true, fillColor: fill },
        { text: fmt2(r.igstbal && r.igstbal.tot), alignment: 'right', fillColor: fill },
        { text: fmt2(r.cgstbal && r.cgstbal.tot), alignment: 'right', fillColor: fill },
        { text: fmt2(r.sgstbal && r.sgstbal.tot), alignment: 'right', fillColor: fill },
        { text: fmt2(r.cessbal && r.cessbal.tot), alignment: 'right', fillColor: fill },
        { text: fmt2(r.tot_rng_bal), alignment: 'right', bold: true, fillColor: fill },
      ]);
    });

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [16, 24, 16, 24],
      content: [
        { text: 'ELECTRONIC CASH LEDGER STATEMENT', style: 'header' },
        {
          text: `GSTIN: ${tp.gstin}  |  Name: ${tp.legalName || tp.tradeName || '-'}  |  Period: FY ${fyLabel} (${stmtData.fr_dt || 'Apr'} to ${stmtData.to_dt || 'Mar'})`,
          alignment: 'center',
          fontSize: 8,
          margin: [0, 3, 0, 7],
        },
        {
          style: 'tableExample',
          table: {
            headerRows: 2,
            widths: ['3%', '6%', '5%', '6%', '9%', '5%', '12%', '4%', '5%', '5%', '5%', '4%', '6%', '5%', '5%', '5%', '4%', '6%'],
            body,
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        },
      ],
      styles: {
        header: { fontSize: 11.5, bold: true, alignment: 'center' },
        tableExample: { fontSize: 6.2 },
      },
    };
  }

  // -------------------- 6. ELECTRONIC CREDIT (ITC) LEDGER STATEMENT PDF --------------------
  function buildCreditLedgerStatementPdfDocDef(tp, stmtData, fyLabel) {
    const rows = Array.isArray(stmtData && stmtData.tr) ? stmtData.tr : [];
    const body = [
      [
        { text: 'Sr.', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        { text: 'Date', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Reference No.', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Tax Period', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Description', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Type', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        { text: 'Credit / Debit (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
        { text: 'Balance (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
      ],
      [
        {}, {}, {}, {}, {}, {},
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
      ],
    ];

    let txSeq = 0;
    rows.forEach((r) => {
      const isBalRow = !r.tr_typ;
      if (!isBalRow) txSeq++;
      const srLabel = isBalRow ? '-' : String(txSeq);
      const fill = isBalRow ? '#F1F5F9' : undefined;
      const trTypeLabel = r.tr_typ === 'Cr' ? 'Credit' : r.tr_typ === 'Dr' ? 'Debit' : (r.tr_typ || '-');
      const dashCell = { text: '-', alignment: 'center', fillColor: fill };
      body.push([
        { text: srLabel, alignment: 'center', fillColor: fill },
        { text: r.dt || '-', fillColor: fill },
        { text: r.ref_no || '-', fillColor: fill },
        { text: formatLedgerMonYY(r.ret_period), fillColor: fill },
        { text: r.desc || '-', bold: isBalRow, fillColor: fill },
        { text: trTypeLabel, alignment: 'center', bold: true, fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.igstTaxAmt), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.cgstTaxAmt), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.sgstTaxAmt), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.cessTaxAmt), alignment: 'right', fillColor: fill },
        isBalRow ? dashCell : { text: fmt2(r.tot_tr_amt), alignment: 'right', bold: true, fillColor: fill },
        { text: fmt2(r.igstTaxBal), alignment: 'right', fillColor: fill },
        { text: fmt2(r.cgstTaxBal), alignment: 'right', fillColor: fill },
        { text: fmt2(r.sgstTaxBal), alignment: 'right', fillColor: fill },
        { text: fmt2(r.cessTaxBal), alignment: 'right', fillColor: fill },
        { text: fmt2(r.tot_rng_bal), alignment: 'right', bold: true, fillColor: fill },
      ]);
    });

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [16, 24, 16, 24],
      content: [
        { text: 'ELECTRONIC CREDIT (ITC) LEDGER STATEMENT', style: 'header' },
        {
          text: `GSTIN: ${tp.gstin}  |  Name: ${tp.legalName || tp.tradeName || '-'}  |  Period: FY ${fyLabel} (${stmtData.fr_dt || 'Apr'} to ${stmtData.to_dt || 'Mar'})`,
          alignment: 'center',
          fontSize: 8,
          margin: [0, 3, 0, 7],
        },
        {
          style: 'tableExample',
          table: {
            headerRows: 2,
            widths: ['3%', '6.5%', '10.5%', '5.5%', '14%', '4.5%', '5.5%', '5.5%', '5.5%', '4.5%', '6.5%', '5.5%', '5.5%', '5.5%', '4.5%', '6.5%'],
            body,
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        },
      ],
      styles: {
        header: { fontSize: 11.5, bold: true, alignment: 'center' },
        tableExample: { fontSize: 6.4 },
      },
    };
  }

  // -------------------- 7. FORM GST CMP-08 STATEMENT PDF --------------------
  function buildCmp08PdfDocDef(bundle) {
    const T = global.GSTPortalLabels || {};
    const fd = bundle.formDetails || {};
    const data = bundle.payload || {};
    const tp = bundle.taxpayer || {};
    const rtnPrd = String(data.ret_period || bundle.rtnPrd || fd.rtn_prd || '');

    const isFiled = String(fd.status || '').toUpperCase() === 'FIL';
    if (!isFiled) {
      throw new Error('Only filed CMP-08 statements (status FIL) can be exported as PDF.');
    }
    const watermarkText = '  FINAL ';

    const CMP08_NEW_ROWS_PRD = String((global.GSTConfig && GSTConfig.getConstant('CMP08_NEW_ROWS_PRD', '102026')) || '102026');
    const enableOutEcomTaxHead =
      String((global.GSTConfig && GSTConfig.getConstant('_pdfOutEcoTaxHeadEnable', 'N')) || 'N').toUpperCase() === 'Y';

    let showNewRows = false;
    let fyDisplay = fd.fy || '';
    let fmDisplay = fd.fm || '';
    if (rtnPrd.length >= 6) {
      const pPrefix = rtnPrd.slice(0, 2);
      let pYear = parseInt(rtnPrd.slice(2, 6), 10);
      let endMonth = '';
      if (pPrefix === '13' || pPrefix === '06') {
        endMonth = '06';
        if (!fmDisplay) fmDisplay = 'Q1 (Apr-Jun)';
      } else if (pPrefix === '14' || pPrefix === '09') {
        endMonth = '09';
        if (!fmDisplay) fmDisplay = 'Q2 (Jul-Sep)';
      } else if (pPrefix === '15' || pPrefix === '12') {
        endMonth = '12';
        if (!fmDisplay) fmDisplay = 'Q3 (Oct-Dec)';
      } else if (pPrefix === '16' || pPrefix === '03') {
        endMonth = '03';
        if (pPrefix === '16') pYear += 1;
        if (!fmDisplay) fmDisplay = 'Q4 (Jan-Mar)';
      }
      if (endMonth && pYear) {
        const rtnYYYYMM = Number(`${pYear}${endMonth}`);
        const goLiveYYYYMM = Number(`${CMP08_NEW_ROWS_PRD.slice(2, 6)}${CMP08_NEW_ROWS_PRD.slice(0, 2)}`);
        showNewRows = rtnYYYYMM >= goLiveYYYYMM;
        if (!fyDisplay) {
          const fyStart = endMonth === '03' ? pYear - 1 : pYear;
          fyDisplay = `${fyStart}-${String(fyStart + 1).slice(-2)}`;
        }
      }
    }

    const isNil = String(data.isnil || '').toUpperCase() === 'Y';
    const t3 = isNil ? {} : data.table3 || {};
    const outSup = t3.out_sup || {};
    const outEcom = t3.out_ecom || {};
    const outSer = t3.out_ser || {};
    const inSup = t3.in_sup || {};
    const taxPay = t3.tax_pay || {};
    const intrPay = t3.intr_pay || {};

    const dashOrNum = (val) => {
      if (val === undefined || val === null || val === '') return { text: '-', alignment: 'center' };
      const parsed = parseFloat(val);
      if (Number.isNaN(parsed)) return { text: '-', alignment: 'center' };
      return { text: parsed.toFixed(2), alignment: 'right' };
    };

    const tableBody = [
      [
        { text: T.HEAD_SN || 'Sr. No.', bold: true },
        { text: T.LBL_LED_DESC || 'Description', bold: true },
        { text: T.LBL_VALUE || 'Value (₹)', bold: true },
        { text: T.LBL_INTEGRATED_GSTR9 || 'Integrated tax (₹)', bold: true },
        { text: T.LBL_CENTRAL_GSTR9 || 'Central tax (₹)', bold: true },
        { text: T.LBL_STATE_GSTR9 || 'State/UT tax (₹)', bold: true },
        { text: T.LBL_CESS_GSTR9 || 'Cess (₹)', bold: true },
      ],
      [
        { text: '1', alignment: 'right' },
        showNewRows
          ? T.LBL_CMP08_TABLE3_OUTWARD_GOODS || 'Outward supplies for supply of Goods (including exempt supplies)'
          : T.LBL_CMP08_TABLE3_OUTWARD || 'Outward supplies (including exempt supplies)',
        dashOrNum(outSup.tax_val),
        { text: '-', alignment: 'center' },
        dashOrNum(outSup.camt),
        dashOrNum(outSup.samt),
        { text: '-', alignment: 'center' },
      ],
      [
        { text: '2', alignment: 'right' },
        T.LBL_CMP08_TABLE3_INWARD || 'Inward supplies attracting reverse charge including import of services',
        dashOrNum(inSup.tax_val),
        dashOrNum(inSup.iamt),
        dashOrNum(inSup.camt),
        dashOrNum(inSup.samt),
        dashOrNum(inSup.csamt),
      ],
      [
        { text: '3', alignment: 'right' },
        showNewRows
          ? T.LBL_CMP08_TABLE3_TAX_POST_APRIL26 || 'Tax payable (1 + 1a + 1b + 2)'
          : T.LBL_CMP08_TABLE3_TAX || 'Tax payable (1 + 2)',
        dashOrNum(taxPay.tax_val),
        dashOrNum(taxPay.iamt),
        dashOrNum(taxPay.camt),
        dashOrNum(taxPay.samt),
        dashOrNum(taxPay.csamt),
      ],
      [
        { text: '4', alignment: 'right' },
        T.LBL_CMP08_TABLE3_INTEREST || 'Interest payable, if any',
        { text: '-', alignment: 'center' },
        dashOrNum(intrPay.iamt),
        dashOrNum(intrPay.camt),
        dashOrNum(intrPay.samt),
        dashOrNum(intrPay.csamt),
      ],
    ];

    if (showNewRows) {
      tableBody.splice(
        2,
        0,
        [
          { text: '1a', alignment: 'right' },
          T.LBL_CMP08_TABLE3_OUTWARD_ECO || 'Outward 9(5) Supplies where ECO is liable to pay tax',
          dashOrNum(outEcom.tax_val),
          { text: '-', alignment: 'center' },
          enableOutEcomTaxHead ? dashOrNum(outEcom.camt) : { text: '-', alignment: 'center' },
          enableOutEcomTaxHead ? dashOrNum(outEcom.samt) : { text: '-', alignment: 'center' },
          { text: '-', alignment: 'center' },
        ],
        [
          { text: '1b', alignment: 'right' },
          T.LBL_CMP08_TABLE3_OUTWARD_SERVICES || 'Outward supplies for supply of Services excluding 9(5) Supplies but including exempt supplies.',
          dashOrNum(outSer.tax_val),
          { text: '-', alignment: 'center' },
          dashOrNum(outSer.camt),
          dashOrNum(outSer.samt),
          { text: '-', alignment: 'center' },
        ]
      );
    }

    if (isFiled) {
      const cashPaidArr = (data.tax_paid && Array.isArray(data.tax_paid.pd_by_cash) && data.tax_paid.pd_by_cash) || [];
      let totIgst = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totCess = 0;
      for (const row of cashPaidArr) {
        totIgst += num(row.igst && row.igst.tot);
        totCgst += num(row.cgst && row.cgst.tot);
        totSgst += num(row.sgst && row.sgst.tot);
        totCess += num(row.cess && row.cess.tot);
      }
      tableBody.push([
        { text: '5', alignment: 'right' },
        T.LBL_CMP08_PDF_TBL5_POST_GOLIVE || 'Tax and interest paid',
        { text: '-', alignment: 'center' },
        { text: totIgst.toFixed(2), alignment: 'right' },
        { text: totCgst.toFixed(2), alignment: 'right' },
        { text: totSgst.toFixed(2), alignment: 'right' },
        { text: totCess.toFixed(2), alignment: 'right' },
      ]);
    }

    const legalName = fd.ln || tp.legalName || '-';
    const tradeName = fd.tn || tp.tradeName || '-';
    const arnVal = data.arn || fd.arn || '-';
    const filDtVal = data.arn_dt || fd.fil_dt || '-';

    const content = [
      { text: T.LBL_CMP08_PDF_3B1 || 'Form GST CMP - 08', style: 'header' },
      { text: T.LBL_CMP08_PDF_SUB_HEADER || '[See rule 62]', italics: true, alignment: 'center', fontSize: 9 },
      { text: T.LBL_CMP08_PDF_TABLE3_HEADER || 'Statement for payment of self-assessed tax', style: 'rule', alignment: 'center' },
      {
        style: 'retprd',
        table: {
          widths: ['55%', '45%'],
          body: [
            ['Financial Year', fyDisplay || '-'],
            ['Quarter', fmDisplay || '-'],
          ],
        },
      },
      {
        style: 'tableExample',
        table: {
          widths: ['5%', '6%', '25%', '64%'],
          body: [
            ['1', { text: T.HEAD_GSTIN || 'GSTIN', colSpan: 2, alignment: 'left' }, {}, { text: data.gstin || bundle.gstin || '-', alignment: 'left' }],
            [{ text: '2', rowSpan: 4, alignment: 'left' }, '(a)', T.LBL_CMP08_PDF_TABLE3_LEAGAL || 'Legal name', { text: legalName, alignment: 'left' }],
            [{}, '(b)', T.LBL_CMP08_PDF_TABLE3_TRADE || 'Trade name', { text: tradeName, alignment: 'left' }],
            [{}, '(c)', T.LBL_TRACK_ARN || 'ARN', { text: arnVal, alignment: 'left' }],
            [{}, '(d)', T.LBL_DAT_OF_FIL || 'Date of filing', { text: isFiled ? filDtVal : '-', alignment: 'left' }],
          ],
        },
      },
      { text: T.LBL_CMP08_TABLE3_SUMMARY || '3.Summary of self-assessed liability', style: 'subheader' },
      {
        text: T.LBL_CMP08_PDF_TABLE3_SUB_HEADER || '(Net of advances, credit and debit notes and any other adjustment due to amendments etc.)',
        style: 'subheader1',
      },
      { text: T.LBL_CMP08_PDF_TABLE3_SUB_HEADER1 || '(Amount in ₹ in all tables)', alignment: 'center', fontSize: 8.5, margin: [0, 2, 0, 4] },
      {
        style: 'tableExample',
        table: {
          headerRows: 1,
          widths: ['6%', '39%', '11%', '11%', '11%', '11%', '11%'],
          body: tableBody,
        },
      },
    ];

    if (isFiled) {
      content.push(
        { text: T.LBL_CMP08_PDF_VERIFICATION || '4.Verification', style: 'verification' },
        {
          text:
            T.LBL_DECLARATION_CMP08 ||
            'I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom.',
          style: 'declaration',
        },
        {
          columns: [
            { text: '' },
            { text: T.LBL_AUTH_SIG || 'Name of authorized signatory', alignment: 'right', bold: true, fontSize: 9 },
          ],
        },
        {
          columns: [
            { text: '' },
            { text: data.name || '-', alignment: 'right', fontSize: 9 },
          ],
        },
        {
          columns: [
            { text: `${T.LBL_DATE || 'Date'}: ${filDtVal}`, alignment: 'left', fontSize: 9, margin: [0, 6, 0, 0] },
            { text: T.LBL_DESIG || 'Designation / Status', alignment: 'right', bold: true, fontSize: 9, margin: [0, 6, 0, 0] },
          ],
        },
        {
          columns: [
            { text: '' },
            { text: data.dg || '-', alignment: 'right', fontSize: 9 },
          ],
        }
      );
    }

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [32, 30, 32, 30],
      watermark: {
        text: watermarkText,
        color: 'black',
        opacity: 0.25,
        bold: true,
        italics: false,
      },
      content,
      styles: {
        header: { fontSize: 13, bold: true, alignment: 'center' },
        retprd: { fontSize: 8.5, margin: [500, 4, 0, 6] },
        subheader: { fontSize: 10, bold: true, margin: [0, 8, 0, 2] },
        subheader1: { fontSize: 8.5, bold: true },
        tableExample: { fontSize: 8, margin: [0, 4, 0, 8] },
        rule: { fontSize: 10, margin: [0, 4, 0, 4], bold: true },
        verification: { fontSize: 10, bold: true, margin: [0, 8, 0, 3] },
        declaration: { fontSize: 8.5, margin: [0, 2, 0, 8] },
      },
    };
  }

  // -------------------- 8. FORM GSTR-7 PDF BUILDER --------------------
  function buildGstr7PdfDocDef(bundle) {
    const T = global.GSTPortalLabels || {};
    const fd = bundle.formDetails || {};
    const sum = bundle.payload || {};
    const tp = bundle.taxpayer || {};
    const rtnPrd = String(sum.fp || bundle.rtnPrd || fd.fp || '');

    const filStat = String(fd.status || '').toUpperCase();
    const isFiled = filStat === 'FIL';
    if (!isFiled) {
      throw new Error('Only filed GSTR-7 returns (status FIL) can be exported as PDF.');
    }
    const watermarkText = '  FINAL  ';

    const mm = rtnPrd.slice(0, 2);
    const yyyy = rtnPrd.slice(2, 6);
    const prdYYYYMM = Number(`${yyyy}${mm}`);
    const enblThreshold = Number((global.GSTConfig && GSTConfig.PORTAL_CONSTANTS && GSTConfig.PORTAL_CONSTANTS.ENBL_TDS_INV) || 202509);
    const enableGstinCount = Number.isFinite(prdYYYYMM) && prdYYYYMM >= enblThreshold;

    const finYr = fd.fy || formatFyFromRtnPrd(rtnPrd);
    const monthLabel = fd.fm || (MONTH_NAMES[parseInt(mm, 10)] || rtnPrd);
    const legalName = fd.ln || tp.legalName || '-';
    const tradeName = fd.tn || tp.tradeName || '-';
    const arn = sum.arn || fd.arn || '-';
    const arnDt = String(sum.arn_dt || fd.fil_dt || '-').replace(/-/g, '/');

    const tds = sum.tds || {};
    const tdsa = sum.tdsa || {};
    const tdsCount = enableGstinCount && tds.no_gstin ? tds.no_gstin : (tds.no_rec ?? 0);
    const tdsCountHdr = enableGstinCount && tds.no_gstin ? 'No. of GSTINs' : 'No. of Records';
    const tdsaCount = enableGstinCount && tdsa.no_gstin ? tdsa.no_gstin : (tdsa.no_rec ?? 0);
    const tdsaCountHdr = enableGstinCount && tdsa.no_gstin ? 'No. of GSTINs' : 'No. of Records';

    const idHeaderRow = [
      { text: '1', bold: true },
      { text: T.HEAD_GSTIN || 'GSTIN', bold: true, fillColor: '#F1F5F9' },
      { text: sum.gstin || bundle.gstin || '-', colSpan: 3 },
      {},
      {},
    ];
    const idRows = [
      idHeaderRow,
      [
        { text: '2(a)', bold: true },
        { text: T.LBL_CMP08_PDF_TABLE3_LEAGAL || 'Legal name of the registered person', bold: true, fillColor: '#F1F5F9' },
        { text: legalName, colSpan: 3 },
        {},
        {},
      ],
      [
        { text: '2(b)', bold: true },
        { text: T.LBL_CMP08_PDF_TABLE3_TRADE || 'Trade name, if any', bold: true, fillColor: '#F1F5F9' },
        { text: tradeName, colSpan: 3 },
        {},
        {},
      ],
    ];
    if (isFiled) {
      idRows.push(
        [
          { text: '2(c)', bold: true },
          { text: T.LBL_TRACK_ARN || 'ARN', bold: true, fillColor: '#F1F5F9' },
          { text: arn, colSpan: 3 },
          {},
          {},
        ],
        [
          { text: '2(d)', bold: true },
          { text: T.LBL_DAT_OF_FIL || 'Date of ARN', bold: true, fillColor: '#F1F5F9' },
          { text: arnDt, colSpan: 3 },
          {},
          {},
        ]
      );
    }

    const content = [
      { text: 'Form GSTR-7', style: 'header' },
      { text: '[See rule 66(1)]', style: 'rule' },
      { text: 'Return for Tax Deducted at Source', style: 'center' },
      {
        style: 'retprd',
        table: {
          widths: ['50%', '50%'],
          body: [
            [{ text: 'Financial Year', bold: true, fillColor: '#F1F5F9' }, finYr],
            [{ text: 'Month', bold: true, fillColor: '#F1F5F9' }, monthLabel],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      {
        style: 'tableExample',
        table: {
          widths: ['10%', '35%', '18%', '18%', '19%'],
          body: idRows,
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      { text: '3. Details of the tax deducted at source', style: 'subheader' },
      {
        style: 'tableExample',
        table: {
          widths: ['15%', '25%', '20%', '20%', '20%'],
          body: [
            [
              { text: tdsCountHdr, bold: true, fillColor: '#F2F2F2' },
              { text: 'Total Amount Paid to Deductees (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'Integrated Tax (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'Central Tax (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'State/UT Tax (₹)', bold: true, fillColor: '#F2F2F2' },
            ],
            [
              { text: String(tdsCount), alignment: 'center' },
              { text: fmt2(tds.ttl_amtDed), alignment: 'right' },
              { text: fmt2(tds.ttl_igst), alignment: 'right' },
              { text: fmt2(tds.ttl_cgst), alignment: 'right' },
              { text: fmt2(tds.ttl_sgst), alignment: 'right' },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
      { text: '4. Amendments to details of tax deducted at source in respect of any earlier tax period', style: 'subheader' },
      {
        style: 'tableExample',
        table: {
          widths: ['15%', '25%', '20%', '20%', '20%'],
          body: [
            [
              { text: tdsaCountHdr, bold: true, fillColor: '#F2F2F2' },
              { text: 'Revised Total Amount Paid to Deductees (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'Integrated Tax (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'Central Tax (₹)', bold: true, fillColor: '#F2F2F2' },
              { text: 'State/UT Tax (₹)', bold: true, fillColor: '#F2F2F2' },
            ],
            [
              { text: String(tdsaCount), alignment: 'center' },
              { text: fmt2(tdsa.ttl_amtDed), alignment: 'right' },
              { text: fmt2(tdsa.ttl_igst), alignment: 'right' },
              { text: fmt2(tdsa.ttl_cgst), alignment: 'right' },
              { text: fmt2(tdsa.ttl_sgst), alignment: 'right' },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
      },
    ];

    const payArr = Array.isArray(sum.tax_pay) ? sum.tax_pay : [];
    if (payArr.length > 0) {
      const p0 = payArr[0] || {};
      const cashArr = (sum.tax_paid && Array.isArray(sum.tax_paid.pd_by_cash) && sum.tax_paid.pd_by_cash) || [];
      const c0 = cashArr[0] || {};
      const cellVal = (obj, field, allowZero = true) => {
        if (!obj || obj[field] === undefined || obj[field] === null) return { text: '-', alignment: 'center' };
        const n = num(obj[field]);
        if (!allowZero && n === 0) return { text: '-', alignment: 'center' };
        return { text: fmt2(n), alignment: 'right' };
      };

      content.push(
        { text: '5,6. Payment of tax', style: 'subheader' },
        {
          style: 'tableExample',
          table: {
            widths: ['18%', '13%', '14%', '13%', '14%', '14%', '14%'],
            body: [
              [
                { text: 'Description', bold: true, fillColor: '#F2F2F2' },
                { text: 'Tax Payable (₹)', bold: true, fillColor: '#F2F2F2' },
                { text: 'Tax Paid in Cash (₹)', bold: true, fillColor: '#F2F2F2' },
                { text: 'Interest Payable (₹)', bold: true, fillColor: '#F2F2F2' },
                { text: 'Interest Paid in Cash (₹)', bold: true, fillColor: '#F2F2F2' },
                { text: 'Late Fee Payable (₹)', bold: true, fillColor: '#F2F2F2' },
                { text: 'Late Fee Paid in Cash (₹)', bold: true, fillColor: '#F2F2F2' },
              ],
              [
                'Integrated Tax',
                cellVal(p0.igst, 'tx'),
                cellVal(c0.igst, 'tx'),
                cellVal(p0.igst, 'intr'),
                cellVal(c0.igst, 'intr'),
                { text: '-', alignment: 'center' },
                { text: '-', alignment: 'center' },
              ],
              [
                'Central Tax',
                cellVal(p0.cgst, 'tx'),
                cellVal(c0.cgst, 'tx'),
                cellVal(p0.cgst, 'intr'),
                cellVal(c0.cgst, 'intr'),
                cellVal(p0.cgst, 'fee'),
                cellVal(c0.cgst, 'fee'),
              ],
              [
                'State/UT Tax',
                cellVal(p0.sgst, 'tx'),
                cellVal(c0.sgst, 'tx'),
                cellVal(p0.sgst, 'intr'),
                cellVal(c0.sgst, 'intr'),
                cellVal(p0.sgst, 'fee'),
                cellVal(c0.sgst, 'fee'),
              ],
            ],
          },
          layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
        }
      );

      if (cashArr.length > 0) {
        content.push(
          { pageBreak: 'after', text: '' },
          { text: '8. Debit entries in electronic cash ledger for TDS/interest payment', style: 'subheader' },
          {
            style: 'tableExample',
            layout: 'noBorders',
            table: {
              widths: ['22%', '28%', '24%', '26%'],
              body: [[
                { text: 'Debit entry no.', bold: true },
                c0.debit_id || '-',
                { text: 'Debit entry date.', bold: true },
                c0.trandate || '-',
              ]],
            },
          },
          {
            style: 'tableExample',
            table: {
              widths: ['34%', '22%', '22%', '22%'],
              body: [
                [
                  { text: 'Description', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Tax Paid in Cash (₹)', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Interest (₹)', bold: true, fillColor: '#F2F2F2' },
                  { text: 'Late Fee (₹)', bold: true, fillColor: '#F2F2F2' },
                ],
                ['Integrated Tax (₹)', cellVal(c0.igst, 'tx'), cellVal(c0.igst, 'intr'), { text: '-', alignment: 'center' }],
                ['Central Tax (₹)', cellVal(c0.cgst, 'tx'), cellVal(c0.cgst, 'intr'), cellVal(c0.cgst, 'fee')],
                ['State/UT Tax (₹)', cellVal(c0.sgst, 'tx'), cellVal(c0.sgst, 'intr'), cellVal(c0.sgst, 'fee')],
              ],
            },
            layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4 },
          }
        );
      }
    }

    if (isFiled) {
      content.push(
        { text: T.LBL_VERIFICATION || 'Verification', bold: true, fontSize: 9.5, margin: [0, 8, 0, 3] },
        {
          text:
            T.LBL_POP_R7_18 ||
            'I hereby solemnly affirm and declare that the information given herein above is true and correct to the best of my knowledge and belief and nothing has been concealed therefrom.',
          fontSize: 8.5,
          lineHeight: 1.25,
          margin: [0, 0, 0, 10],
        },
        {
          columns: [
            { text: '' },
            { text: T.LBL_AUTH_SIG || 'Name of authorised signatory', alignment: 'right', bold: true, fontSize: 8.5 },
          ],
        },
        {
          columns: [
            { text: '' },
            { text: sum.name || '', alignment: 'right', fontSize: 8.5 },
          ],
        },
        {
          marginTop: 8,
          columns: [
            { text: `${T.LBL_DATE || 'Date'}: ${arnDt}`, fontSize: 8.5 },
            { text: T.LBL_DG_STATUS || 'Designation / Status', alignment: 'right', bold: true, fontSize: 8.5 },
          ],
        },
        {
          columns: [
            { text: '' },
            { text: sum.dg || '', alignment: 'right', fontSize: 8.5 },
          ],
        }
      );
    }

    return {
      pageSize: 'A4',
      pageOrientation: 'portrait',
      pageMargins: [32, 36, 32, 36],
      watermark: {
        text: watermarkText,
        color: 'black',
        opacity: 0.25,
        bold: true,
        italics: false,
      },
      content,
      styles: {
        header: { fontSize: 15, bold: true, alignment: 'center', margin: [0, 0, 0, 3] },
        rule: { fontSize: 10, bold: true, alignment: 'center', margin: [0, 0, 0, 4] },
        center: { fontSize: 11, bold: true, alignment: 'center', margin: [0, 0, 0, 6] },
        retprd: { fontSize: 8.5, margin: [270, 2, 0, 6] },
        subheader: { fontSize: 10, bold: true, margin: [0, 8, 0, 3], fillColor: '#FDE9D9' },
        tableExample: { fontSize: 8, margin: [0, 2, 0, 8] },
      },
    };
  }

  // -------------------- 9. RCM LIABILITY / ITC STATEMENT PDF --------------------
  function buildRcmLedgerStatementPdfDocDef(tp, stmtData, fyLabel) {
    const rows = Array.isArray(stmtData && stmtData.tr) ? stmtData.tr : [];
    const opn = (stmtData && stmtData.opnbal) || {};
    const cls = (stmtData && stmtData.clsbal) || {};
    const opnTot = num(opn.igst) + num(opn.cgst) + num(opn.sgst) + num(opn.cess);
    const clsTot = num(cls.igst) + num(cls.cgst) + num(cls.sgst) + num(cls.cess);

    const dashC = { text: '-', alignment: 'center', fillColor: '#F1F5F9' };
    const body = [
      [
        { text: 'S.No', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        { text: 'Date', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Reference No.', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Period', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Description', rowSpan: 2, bold: true, fillColor: '#002060', color: '#fff' },
        { text: 'Liability Paid Table 3.1(d) (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
        { text: 'ITC 4A(2) (₹)', colSpan: 3, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {},
        { text: 'ITC Claimed Table 4A(3) (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
        { text: 'Closing Balance (₹)', colSpan: 5, bold: true, fillColor: '#002060', color: '#fff', alignment: 'center' },
        {}, {}, {}, {},
      ],
      [
        {}, {}, {}, {}, {},
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'IGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'CGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'SGST', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Cess', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
        { text: 'Total', bold: true, fillColor: '#1E3A8A', color: '#fff', alignment: 'right' },
      ],
      [
        { text: '1', alignment: 'center', fillColor: '#F1F5F9' },
        { text: '-', fillColor: '#F1F5F9' },
        { text: '-', fillColor: '#F1F5F9' },
        { text: '-', fillColor: '#F1F5F9' },
        { text: 'Opening Balance', bold: true, fillColor: '#F1F5F9' },
        dashC, dashC, dashC, dashC, dashC,
        dashC, dashC, dashC,
        dashC, dashC, dashC, dashC, dashC,
        { text: fmt2(opn.igst), alignment: 'right', fillColor: '#F1F5F9' },
        { text: fmt2(opn.cgst), alignment: 'right', fillColor: '#F1F5F9' },
        { text: fmt2(opn.sgst), alignment: 'right', fillColor: '#F1F5F9' },
        { text: fmt2(opn.cess), alignment: 'right', fillColor: '#F1F5F9' },
        { text: fmt2(opnTot), alignment: 'right', bold: true, fillColor: '#F1F5F9' },
      ],
    ];

    rows.forEach((r, idx) => {
      const d31 = r.inwardsup_3_1d || {};
      const a42 = r.itc4a2 || {};
      const a43 = r.itc4a3 || {};
      const cb = r.clsbal || {};
      const tot31 = num(d31.igst) + num(d31.cgst) + num(d31.sgst) + num(d31.cess);
      const tot42 = num(a42.igst) + num(a42.cess);
      const tot43 = num(a43.igst) + num(a43.cgst) + num(a43.sgst) + num(a43.cess);
      const totCb = num(cb.igst) + num(cb.cgst) + num(cb.sgst) + num(cb.cess);

      body.push([
        { text: String(idx + 2), alignment: 'center' },
        formatRcmDateDMY(r.trandt),
        r.refno || '-',
        formatLedgerMonYY(r.rtnprd),
        r.desc || '-',
        { text: fmt2(d31.igst), alignment: 'right' },
        { text: fmt2(d31.cgst), alignment: 'right' },
        { text: fmt2(d31.sgst), alignment: 'right' },
        { text: fmt2(d31.cess), alignment: 'right' },
        { text: fmt2(tot31), alignment: 'right', bold: true },
        { text: fmt2(a42.igst), alignment: 'right' },
        { text: fmt2(a42.cess), alignment: 'right' },
        { text: fmt2(tot42), alignment: 'right', bold: true },
        { text: fmt2(a43.igst), alignment: 'right' },
        { text: fmt2(a43.cgst), alignment: 'right' },
        { text: fmt2(a43.sgst), alignment: 'right' },
        { text: fmt2(a43.cess), alignment: 'right' },
        { text: fmt2(tot43), alignment: 'right', bold: true },
        { text: fmt2(cb.igst), alignment: 'right' },
        { text: fmt2(cb.cgst), alignment: 'right' },
        { text: fmt2(cb.sgst), alignment: 'right' },
        { text: fmt2(cb.cess), alignment: 'right' },
        { text: fmt2(totCb), alignment: 'right', bold: true },
      ]);
    });

    body.push([
      { text: String(rows.length + 2), alignment: 'center', fillColor: '#F1F5F9' },
      { text: '-', fillColor: '#F1F5F9' },
      { text: '-', fillColor: '#F1F5F9' },
      { text: '-', fillColor: '#F1F5F9' },
      { text: 'Closing Balance', bold: true, fillColor: '#F1F5F9' },
      dashC, dashC, dashC, dashC, dashC,
      dashC, dashC, dashC,
      dashC, dashC, dashC, dashC, dashC,
      { text: fmt2(cls.igst), alignment: 'right', fillColor: '#F1F5F9' },
      { text: fmt2(cls.cgst), alignment: 'right', fillColor: '#F1F5F9' },
      { text: fmt2(cls.sgst), alignment: 'right', fillColor: '#F1F5F9' },
      { text: fmt2(cls.cess), alignment: 'right', fillColor: '#F1F5F9' },
      { text: fmt2(clsTot), alignment: 'right', bold: true, fillColor: '#F1F5F9' },
    ]);

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [14, 22, 14, 22],
      content: [
        { text: 'ELECTRONIC CREDIT REVERSAL AND RE-CLAIMED STATEMENT (RCM)', style: 'header' },
        {
          text: `GSTIN: ${tp.gstin}  |  Name: ${tp.legalName || tp.tradeName || '-'}  |  Period: FY ${fyLabel} (${stmtData.frdt || 'Apr'} to ${stmtData.todt || 'Mar'})`,
          alignment: 'center',
          fontSize: 8,
          margin: [0, 3, 0, 7],
        },
        {
          style: 'tableExample',
          table: {
            headerRows: 2,
            widths: ['2.5%', '5.5%', '8.5%', '4.5%', '10%', '3.8%', '3.8%', '3.8%', '3.2%', '4.4%', '3.8%', '3.2%', '4.2%', '3.8%', '3.8%', '3.8%', '3.2%', '4.4%', '3.8%', '3.8%', '3.8%', '3.2%', '4.4%'],
            body,
          },
          layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3 },
        },
      ],
      styles: {
        header: { fontSize: 11, bold: true, alignment: 'center' },
        tableExample: { fontSize: 5.6 },
      },
    };
  }

  global.GSTPremiumPdf = {
    ensurePdfMakeLoaded,
    renderDocDefToBase64,
    buildGstr1PdfDocDef,
    buildGstr3bPdfDocDef,
    buildChallanReceiptPdfDocDef,
    buildLedgerStatementPdfDocDef,
    buildCashLedgerStatementPdfDocDef,
    buildCreditLedgerStatementPdfDocDef,
    buildCmp08PdfDocDef,
    buildGstr7PdfDocDef,
    buildRcmLedgerStatementPdfDocDef,
  };
  global.GSTPremiumpdf = global.GSTPremiumPdf;
})(window);
