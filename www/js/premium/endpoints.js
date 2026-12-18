(function (global) {
  'use strict';

  const V2_ENDPOINTS = {
    FORM_DETAILS: '/returns/auth/api/formdetails',
    GSTR1_COUNT: '/returns/auth/api/gstr1/totalsummarycount',
    GSTR1_SUMMARY: '/returns/auth/api/gstr1/summary',
    GSTR3B_GET_PDF: '/returns/auth/api/gstr3b/getgenpdf',
    GSTR3B_TAXPAYABLE: '/returns/auth/api/gstr3b/taxpayble',
    GSTR3B_AUTOPOP: '/returns/auth/api/gstr3b/getr1r3bliab',
    GSTR3B_SYSINT: '/returns/auth/api/gstr3b/sysint',
    CMP08_GET: '/returns2/auth/api/cmp/get',
    GET_CERTS: '/services/auth/api/get/certs',
    DOC_CERT_PREFIX: '/document/certs',
    CASH_BALANCE: '/payment/auth/api/cashbalance',
    CASH_DETAILS: '/payment/auth/api/cashdetls',
    ITC_BALANCE: '/returns/auth/api/itcbalance',
    ITC_DETAILS: '/returns/auth/api/itcdtls',
    PROV_ITC: '/returns/auth/api/provitc',
    ITC_BLOCK_BAL: '/returns/auth/api/itcblckbal',
    ITC_BLOCK_DTLS: '/returns/auth/api/blockunbldtls',
    CHALLAN_LIST: '/payment/auth/challan/getlist',
    CHALLAN_SUMMARY: '/payment/auth/challan/getSummary',
    CHALLAN_RECEIPT: '/payment/auth/challan/getReceipt',
    ALL_STATES: '/master/allstates',
    RETURNS_DROPDOWN: '/returns/auth/api/dropdown',
    ROLE_STATUS: '/returns/auth/api/rolestatus',
    GSTR3B_SUMMARY: '/returns/auth/api/gstr3b/summary',
    GSTR1_OFFLINE_GEN: '/returns/auth/api/offline/download/generate',
    GSTR1_OFFLINE_URL: '/returns/auth/api/offline/download/url',
  };

  let cachedStatesMap = null;

  function periodKeyToRtnPrd(fy, periodKey, returnType = '') {
    const fyNum = parseInt(String(fy), 10);
    const p = String(periodKey || '').trim().toUpperCase();
    const rtype = String(returnType || '').trim().toUpperCase();

    if (rtype === 'CMP08') {
      if (p === 'Q1' || p === '06' || p === '13') return `13${fyNum}`;
      if (p === 'Q2' || p === '09' || p === '14') return `14${fyNum}`;
      if (p === 'Q3' || p === '12' || p === '15') return `15${fyNum}`;
      if (p === 'Q4' || p === '03' || p === '16') return `16${fyNum}`;
    }

    let monthNum = 4;
    if (p === 'Q1') monthNum = 6;
    else if (p === 'Q2') monthNum = 9;
    else if (p === 'Q3') monthNum = 12;
    else if (p === 'Q4') monthNum = 3;
    else monthNum = parseInt(p, 10) || 4;

    const calYear = monthNum >= 4 ? fyNum : fyNum + 1;
    return `${String(monthNum).padStart(2, '0')}${calYear}`;
  }

  function formatDDMMYYYY(dateObj) {
    const dd = String(dateObj.getDate()).padStart(2, '0');
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const yyyy = dateObj.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  function parseActiveFromDate(activeFromIso) {
    const m = String(activeFromIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function getFyDateBounds(fy, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const rawStart = new Date(fyNum, 3, 1); // 01 Apr
    const regDate = parseActiveFromDate(activeFromIso);
    const fyStart = regDate && regDate > rawStart ? regDate : rawStart;
    const fyEnd = new Date(fyNum + 1, 2, 31); // 31 Mar
    const today = new Date();
    const effectiveEnd = fyEnd > today ? today : fyEnd;
    return { fyNum, fyStart, fyEnd, effectiveEnd };
  }

  // -------------------- RETURN FORM DETAILS & SUMMARIES --------------------
  async function fetchFormDetails(rtnPrd, rtnTyp, settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'return',
      path: `${V2_ENDPOINTS.FORM_DETAILS}?rtn_prd=${encodeURIComponent(rtnPrd)}&rtn_typ=${encodeURIComponent(rtnTyp)}`,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || Number(res.data.status) !== 1) {
      throw new Error((res.data && res.data.error && res.data.error.message) || `Unable to load ${rtnTyp} form details.`);
    }
    return res.data.data || {};
  }

  function assertReturnIsFiled(formDetails, rtnTyp) {
    const st = String((formDetails && formDetails.status) || '').toUpperCase();
    if (st !== 'FIL') {
      throw new Error(`${rtnTyp} is not filed yet (status: ${st || 'DRAFT'}). Only filed returns can be downloaded.`);
    }
  }

  async function fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings) {
    const formRes = await fetchFormDetails(rtnPrd, 'GSTR1', settings);
    assertReturnIsFiled(formRes, 'GSTR-1');

    const [countRes, sumRes] = await Promise.all([
      GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.GSTR1_COUNT}?rtn_prd=${encodeURIComponent(rtnPrd)}`,
        method: 'GET',
        settings,
      }),
      GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.GSTR1_SUMMARY}?rtn_prd=${encodeURIComponent(rtnPrd)}`,
        method: 'GET',
        settings,
      }),
    ]);

    if (!sumRes.ok || !sumRes.data || Number(sumRes.data.status) !== 1) {
      throw new Error((sumRes.data && sumRes.data.error && sumRes.data.error.message) || 'Failed to fetch GSTR-1 summary.');
    }

    const countsArr = (countRes.ok && countRes.data && countRes.data.data && countRes.data.data.sec_count) || [];
    const countMap = {};
    for (const c of countsArr) {
      if (c && c.sec_name) countMap[String(c.sec_name).toUpperCase()] = c;
    }

    return {
      gstin: tp.gstin,
      rtnPrd,
      uPref: uPref || 'M',
      formDetails: formRes,
      countMap,
      summary: sumRes.data.data || {},
    };
  }

  async function fetchGstr3bPdfBundle(tp, rtnPrd, uPref, settings) {
    const formRes = await fetchFormDetails(rtnPrd, 'GSTR3B', settings);
    assertReturnIsFiled(formRes, 'GSTR-3B');

    const [pdfRes, sysIntRes] = await Promise.all([
      GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.GSTR3B_GET_PDF}?rtn_prd=${encodeURIComponent(rtnPrd)}`,
        method: 'GET',
        settings,
      }),
      GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.GSTR3B_SYSINT}?gstin=${encodeURIComponent(tp.gstin)}&rtn_prd=${encodeURIComponent(rtnPrd)}`,
        method: 'GET',
        settings,
      }).catch(() => ({ ok: false })),
    ]);

    if (!pdfRes.ok || !pdfRes.data || Number(pdfRes.data.status) !== 1 || !pdfRes.data.data) {
      throw new Error(
        (pdfRes.data && pdfRes.data.error && pdfRes.data.error.message) ||
          'Failed to fetch GSTR-3B PDF summary from GST portal.'
      );
    }

    const payload = pdfRes.data.data;
    const r3b = payload.r3b || {};
    const isNil = r3b.qn && r3b.qn.q1 === 'Y';
    let taxPayableData = null;

    if (!isNil) {
      const tpRes = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.GSTR3B_TAXPAYABLE}?rtn_prd=${encodeURIComponent(rtnPrd)}`,
        method: 'GET',
        settings,
      }).catch(() => ({ ok: false }));
      if (tpRes.ok && tpRes.data && Number(tpRes.data.status) === 1) {
        taxPayableData = tpRes.data.data || null;
      }
    }

    const sysInt =
      sysIntRes && sysIntRes.ok && sysIntRes.data && Number(sysIntRes.data.status) === 1
        ? sysIntRes.data.data
        : null;

    return {
      gstin: tp.gstin,
      rtnPrd,
      uPref: uPref || 'M',
      formDetails: formRes,
      payload,
      r3b,
      taxPayableData,
      sysInt,
    };
  }

  function getCmp08PeriodCandidates(rtnPrd) {
    const raw = String(rtnPrd || '').trim().toUpperCase();
    const m = raw.match(/^(\d{2})(\d{4})$/);
    if (!m) return [raw];
    const p = m[1];
    const y = parseInt(m[2], 10);
    if (p === '13' || p === '06') return [`13${y}`, `06${y}`];
    if (p === '14' || p === '09') return [`14${y}`, `09${y}`];
    if (p === '15' || p === '12') return [`15${y}`, `12${y}`];
    if (p === '16') return [`16${y}`, `03${y + 1}`];
    if (p === '03') return [`16${y - 1}`, `03${y}`];
    return [raw];
  }

  async function fetchCmp08PdfBundle(tp, rtnPrd, settings) {
    const candidates = getCmp08PeriodCandidates(rtnPrd);
    let formRes = null;
    let resolvedFormPrd = candidates[0];
    let lastFormErr = null;

    for (const cand of candidates) {
      try {
        formRes = await fetchFormDetails(cand, 'CMP08', settings);
        resolvedFormPrd = cand;
        break;
      } catch (err) {
        lastFormErr = err;
      }
    }
    if (!formRes) {
      throw lastFormErr || new Error('Unable to load CMP-08 form details.');
    }
    assertReturnIsFiled(formRes, 'CMP-08');

    const orderedCmpPrds = [resolvedFormPrd, ...candidates.filter((c) => c !== resolvedFormPrd)];
    let cmpData = null;
    let resolvedCmpPrd = resolvedFormPrd;
    let lastCmpErrMsg = '';

    for (const cand of orderedCmpPrds) {
      const cmpRes = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.CMP08_GET}?gstin=${encodeURIComponent(tp.gstin)}&ret_period=${encodeURIComponent(cand)}`,
        method: 'GET',
        settings,
      });
      if (cmpRes.ok && cmpRes.data && Number(cmpRes.data.status) === 1 && cmpRes.data.data) {
        cmpData = cmpRes.data.data;
        resolvedCmpPrd = cand;
        break;
      }
      lastCmpErrMsg =
        (cmpRes.data && cmpRes.data.error && cmpRes.data.error.message) ||
        'Failed to fetch CMP-08 summary from GST portal.';
    }

    if (!cmpData) {
      throw new Error(lastCmpErrMsg || 'Failed to fetch CMP-08 summary from GST portal.');
    }

    return {
      gstin: tp.gstin,
      rtnPrd: resolvedCmpPrd,
      taxpayer: {
        legalName: tp.legalName || '',
        tradeName: tp.tradeName || '',
      },
      formDetails: formRes,
      payload: cmpData,
    };
  }

  // -------------------- REGISTRATION & TAX CERTIFICATES (FREE) --------------------
  async function fetchCertificates(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: V2_ENDPOINTS.GET_CERTS,
      method: 'GET',
      extraHeaders: {
        Referer: 'https://services.gst.gov.in/services/auth/certs',
      },
      settings,
    });
    if (!res.ok) {
      throw new Error('Failed to load certificates from GST portal.');
    }
    if (Array.isArray(res.data)) return res.data;
    if (res.data && Array.isArray(res.data.data)) return res.data.data;
    return [];
  }

  async function fetchCertificatePdfBase64(docId, applnId, settings) {
    const path = `${V2_ENDPOINTS.DOC_CERT_PREFIX}/${encodeURIComponent(docId)}/${encodeURIComponent(applnId)}`;
    const mode = GSTHttp.resolveEffectiveMode(settings);
    const plugins = GSTHttp.getPlugins();

    if (mode === 'capacitor' && plugins.CapacitorHttp && typeof plugins.CapacitorHttp.request === 'function') {
      const url = `${GSTConfig.ENDPOINTS.SERVICES_BASE}${path}`;
      const nativeRes = await plugins.CapacitorHttp.request({
        url,
        method: 'GET',
        headers: {
          Accept: 'application/pdf,application/octet-stream,*/*',
          Referer: 'https://services.gst.gov.in/services/auth/certs',
        },
        connectTimeout: 25000,
        readTimeout: 25000,
        responseType: 'blob',
      });
      const status = Number(nativeRes.status || 0);
      if (status < 200 || status >= 300) {
        throw new Error(`Certificate PDF download failed (HTTP ${status}).`);
      }
      const raw = String(nativeRes.data || '').trim();
      const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
      if (!b64) throw new Error('Empty certificate PDF response.');
      return b64;
    }

    const base = GSTHttp.sanitizeProxyBase(settings && settings.proxyBaseUrl);
    const res = await fetch(`${base}${path}`, {
      method: 'GET',
      headers: {
        'X-Target-Host': 'services.gst.gov.in',
        Referer: 'https://services.gst.gov.in/services/auth/certs',
      },
    });
    if (!res.ok) throw new Error(`Certificate download failed (HTTP ${res.status}).`);
    const buf = await res.arrayBuffer();
    const u8 = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
    return btoa(bin);
  }

  // -------------------- CASH & CREDIT LEDGER BALANCES (FREE) & STATEMENTS (PRO) --------------------
  async function fetchCashBalance(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'payment',
      path: V2_ENDPOINTS.CASH_BALANCE,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      throw new Error('Failed to fetch Electronic Cash Ledger balance.');
    }
    return res.data;
  }

  function isRetPeriodInFy(retPeriodStr, fyNum) {
    const clean = String(retPeriodStr || '').replace(/[^0-9]/g, '');
    if (clean.length < 6) return false;
    const first4 = parseInt(clean.slice(0, 4), 10);
    let mm = 0;
    let yyyy = 0;
    // Detect YYYYMM (e.g. "202512", "202603" from RCM API) vs MMYYYY (e.g. "122025", "032026")
    if (first4 >= 2017 && first4 <= 2099) {
      yyyy = first4;
      mm = parseInt(clean.slice(4, 6), 10);
    } else {
      mm = parseInt(clean.slice(0, 2), 10);
      yyyy = parseInt(clean.slice(2, 6), 10);
    }
    if (mm >= 4 && mm <= 12) return yyyy === fyNum;
    if (mm >= 1 && mm <= 3) return yyyy === fyNum + 1;
    if (mm >= 13 && mm <= 15) return yyyy === fyNum;
    if (mm === 16) return yyyy === fyNum || yyyy === fyNum + 1;
    return false;
  }

  function isRcmEntryInFy(row, fyNum) {
    if (!row || typeof row !== 'object') return false;
    const rawPrd = String(row.rtnprd || '').trim();
    const digits = rawPrd.replace(/[^0-9]/g, '');
    if (digits.length >= 6) {
      return isRetPeriodInFy(digits, fyNum);
    }
    const isoMatch = String(row.trandt || '').trim().match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})$/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const m = parseInt(isoMatch[2], 10);
      if (m >= 4 && m <= 12) return y === fyNum;
      if (m >= 1 && m <= 3) return y === fyNum + 1;
    }
    const dmyMatch = String(row.trandt || '').trim().match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
    if (dmyMatch) {
      const m = parseInt(dmyMatch[2], 10);
      const y = parseInt(dmyMatch[3], 10);
      if (m >= 4 && m <= 12) return y === fyNum;
      if (m >= 1 && m <= 3) return y === fyNum + 1;
    }
    return true;
  }

  function buildExactFyDateWindow(fy, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const rawStart = new Date(fyNum, 3, 1); // 01 Apr YYYY
    const regDate = parseActiveFromDate(activeFromIso);
    const fyStart = regDate && regDate > rawStart ? regDate : rawStart;
    const fyEnd = new Date(fyNum + 1, 2, 31); // 31 Mar (YYYY+1)
    const today = new Date();
    const effectiveEnd = fyEnd > today ? today : fyEnd;
    if (effectiveEnd < fyStart) return null;
    return {
      fdate: formatDDMMYYYY(fyStart),
      tdate: formatDDMMYYYY(effectiveEnd),
    };
  }

  function buildFyLedgerWindows(fy, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const rawStart = new Date(fyNum, 3, 1); // 01 Apr YYYY
    const regDate = parseActiveFromDate(activeFromIso);
    const fyStart = regDate && regDate > rawStart ? regDate : rawStart;
    const extendedEnd = new Date(fyNum + 1, 3, 30); // 30 Apr (YYYY+1) captures March filings made in April
    const today = new Date();
    const effectiveEnd = extendedEnd > today ? today : extendedEnd;
    if (effectiveEnd < fyStart) return [];

    const mar31 = new Date(fyNum + 1, 2, 31);
    if (effectiveEnd <= mar31) {
      return [{ fdate: formatDDMMYYYY(fyStart), tdate: formatDDMMYYYY(effectiveEnd) }];
    }
    const apr1Next = new Date(fyNum + 1, 3, 1);
    const secondStart = fyStart > apr1Next ? fyStart : apr1Next;
    if (fyStart > mar31) {
      return [{ fdate: formatDDMMYYYY(secondStart), tdate: formatDDMMYYYY(effectiveEnd) }];
    }
    return [
      { fdate: formatDDMMYYYY(fyStart), tdate: formatDDMMYYYY(mar31) },
      { fdate: formatDDMMYYYY(secondStart), tdate: formatDDMMYYYY(effectiveEnd) },
    ];
  }

  function normalizeFullFyLedgerRows(allRows, fyNum, isCash) {
    let openRow = null;
    let closeRow = null;
    const txRows = [];
    const seen = new Set();

    for (const r of allRows) {
      if (!r || typeof r !== 'object') continue;
      const descLower = String(r.desc || '').trim().toLowerCase();
      if (!r.tr_typ) {
        if (descLower.includes('opening') && !openRow) {
          openRow = r;
        } else if (descLower.includes('closing')) {
          closeRow = r;
        }
        continue;
      }

      // For Credit (ITC) ledger, keep transactions whose return period belongs to fyNum (captures March 3B filed in April).
      // For Cash ledger, deposits ("Amount deposited") have ret_period: "-", so keep all transactions in the exact FY date window.
      if (!isCash && r.ret_period && r.ret_period !== '-') {
        if (!isRetPeriodInFy(r.ret_period, fyNum)) continue;
      }

      const dtKey = isCash ? (r.dpt_dt || r.dt || '') : (r.dt || r.dpt_dt || '');
      const refKey = isCash ? (r.refNo || r.ref_no || '') : (r.ref_no || r.refNo || '');
      const key = `${dtKey}_${refKey}_${r.ret_period || ''}_${r.tr_typ}_${r.tot_tr_amt || 0}_${r.desc || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      txRows.push(r);
    }

    const out = [];
    if (openRow) out.push(openRow);
    out.push(...txRows);
    if (closeRow) out.push(closeRow);
    return out;
  }

  async function fetchCashLedgerStatement(fy, settings, customRange, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const fyLabel = `${fyNum}-${String(fyNum + 1).slice(-2)}`;

    if (customRange && customRange.fdate && customRange.tdate) {
      const res = await GSTHttp.requestJson({
        hostType: 'payment',
        path: `${V2_ENDPOINTS.CASH_DETAILS}?fdate=${encodeURIComponent(customRange.fdate)}&tdate=${encodeURIComponent(customRange.tdate)}`,
        method: 'GET',
        settings,
      });
      if (!res.ok || !res.data || !Array.isArray(res.data.tr)) {
        throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch Cash Ledger statement.');
      }
      return Object.assign({}, res.data, { isCustomRange: true });
    }

    const win = buildExactFyDateWindow(fyNum, activeFromIso);
    if (!win) {
      return { fr_dt: `Apr ${fyNum}`, to_dt: `Mar ${fyNum + 1}`, fyLabel, isCustomRange: false, tr: [] };
    }

    const res = await GSTHttp.requestJson({
      hostType: 'payment',
      path: `${V2_ENDPOINTS.CASH_DETAILS}?fdate=${encodeURIComponent(win.fdate)}&tdate=${encodeURIComponent(win.tdate)}`,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || !Array.isArray(res.data.tr)) {
      throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch Cash Ledger statement.');
    }

    return Object.assign({}, res.data, {
      fr_dt: `Apr ${fyNum}`,
      to_dt: `Mar ${fyNum + 1}`,
      fyLabel,
      isCustomRange: false,
      tr: normalizeFullFyLedgerRows(res.data.tr, fyNum, true),
    });
  }

  async function fetchCreditBalance(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'return',
      path: V2_ENDPOINTS.ITC_BALANCE,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      throw new Error('Failed to fetch Electronic Credit Ledger balance.');
    }
    return res.data;
  }

  async function fetchCreditLedgerStatement(fy, settings, customRange, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const fyLabel = `${fyNum}-${String(fyNum + 1).slice(-2)}`;

    if (customRange && customRange.fdate && customRange.tdate) {
      const res = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.ITC_DETAILS}?fdate=${encodeURIComponent(customRange.fdate)}&tdate=${encodeURIComponent(customRange.tdate)}`,
        method: 'GET',
        settings,
      });
      if (!res.ok || !res.data || !Array.isArray(res.data.tr)) {
        throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch Credit Ledger statement.');
      }
      return Object.assign({}, res.data, { isCustomRange: true });
    }

    const windows = buildFyLedgerWindows(fyNum, activeFromIso);
    if (windows.length === 0) {
      return { fr_dt: `Apr ${fyNum}`, to_dt: `Mar ${fyNum + 1}`, fyLabel, isCustomRange: false, tr: [] };
    }

    const combinedRows = [];
    for (const w of windows) {
      const res = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.ITC_DETAILS}?fdate=${encodeURIComponent(w.fdate)}&tdate=${encodeURIComponent(w.tdate)}`,
        method: 'GET',
        settings,
      });
      if (!res.ok || !res.data || !Array.isArray(res.data.tr)) {
        throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch Credit Ledger statement.');
      }
      combinedRows.push(...res.data.tr);
    }

    return {
      fr_dt: `Apr ${fyNum}`,
      to_dt: `Mar ${fyNum + 1}`,
      fyLabel,
      isCustomRange: false,
      tr: normalizeFullFyLedgerRows(combinedRows, fyNum, false),
    };
  }

  async function fetchDevProvisionalAndBlockedItc(fyOrSettings, maybeSettings) {
    const hasFy = maybeSettings !== undefined;
    const fy = hasFy ? fyOrSettings : GSTConfig.getCurrentFY();
    const settings = hasFy ? maybeSettings : fyOrSettings;
    const { fyStart, effectiveEnd } = getFyDateBounds(fy);
    const fdate = formatDDMMYYYY(fyStart);
    const tdate = formatDDMMYYYY(effectiveEnd < fyStart ? fyStart : effectiveEnd);

    const [provRes, blckBalRes, blckDtlsRes] = await Promise.all([
      GSTHttp.requestJson({ hostType: 'return', path: V2_ENDPOINTS.PROV_ITC, method: 'GET', settings }).catch((e) => ({ ok: false, error: e.message })),
      GSTHttp.requestJson({ hostType: 'return', path: V2_ENDPOINTS.ITC_BLOCK_BAL, method: 'GET', settings }).catch((e) => ({ ok: false, error: e.message })),
      GSTHttp.requestJson({
        hostType: 'return',
        path: `${V2_ENDPOINTS.ITC_BLOCK_DTLS}?fdate=${encodeURIComponent(fdate)}&tdate=${encodeURIComponent(tdate)}`,
        method: 'GET',
        settings,
      }).catch((e) => ({ ok: false, error: e.message })),
    ]);
    return {
      provItc: provRes.ok ? provRes.data : { error: provRes.error || 'Unavailable' },
      blockBal: blckBalRes.ok ? blckBalRes.data : { error: blckBalRes.error || 'Unavailable' },
      blockDtls: blckDtlsRes.ok ? blckDtlsRes.data : { error: blckDtlsRes.error || 'Unavailable' },
    };
  }

  // -------------------- SMART FY QUARTER-CHUNKED CHALLAN SYNC --------------------
  function buildQuarterWindowsForFy(fy, activeFromIso = '') {
    const fyNum = parseInt(String(fy), 10);
    const today = new Date();
    const regDate = parseActiveFromDate(activeFromIso);
    const rawQuarters = [
      { key: 'Q1', start: new Date(fyNum, 3, 1), end: new Date(fyNum, 5, 30) },
      { key: 'Q2', start: new Date(fyNum, 6, 1), end: new Date(fyNum, 8, 30) },
      { key: 'Q3', start: new Date(fyNum, 9, 1), end: new Date(fyNum, 11, 31) },
      { key: 'Q4', start: new Date(fyNum + 1, 0, 1), end: new Date(fyNum + 1, 2, 31) },
    ];

    const windows = [];
    for (const q of rawQuarters) {
      if (q.start > today) continue;
      if (regDate && q.end < regDate) continue;
      const clampedStart = regDate && regDate > q.start ? regDate : q.start;
      const clampedEnd = q.end > today ? today : q.end;
      if (clampedEnd < clampedStart) continue;
      const isCompleted = q.end < today;
      windows.push({
        key: q.key,
        fm: formatDDMMYYYY(clampedStart),
        to: formatDDMMYYYY(clampedEnd),
        isCompleted,
      });
    }
    return windows;
  }

  function chunkDateRange90Days(startDate, endDate) {
    const chunks = [];
    let cursor = new Date(startDate.getTime());
    while (cursor <= endDate) {
      const nextEnd = new Date(cursor.getTime() + 88 * 24 * 60 * 60 * 1000);
      const clamped = nextEnd > endDate ? endDate : nextEnd;
      chunks.push({
        fm: formatDDMMYYYY(cursor),
        to: formatDDMMYYYY(clamped),
      });
      cursor = new Date(clamped.getTime() + 24 * 60 * 60 * 1000);
    }
    return chunks;
  }

  function extractChallanListFromResponse(res) {
    if (!res || !res.ok || (res.data && res.data.error)) {
      const msg =
        (res && res.data && res.data.error && res.data.error.message) ||
        (res && res.data && res.data.message) ||
        'Failed to fetch challan list from GST portal.';
      throw new Error(msg);
    }
    if (Array.isArray(res.data)) return res.data;
    if (res.data && Array.isArray(res.data.chln_list)) return res.data.chln_list;
    if (res.data && Array.isArray(res.data.data)) return res.data.data;
    return [];
  }

  async function fetchSmartChallanHistory(gstin, fy, settings, options = {}) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);
    const forceFull = Boolean(options.forceFull);
    const authSnap = (await GSTDB.getAuthSnapshot(cleanGstin)) || {};
    const syncedMap = (authSnap.challanSyncedQuarters && authSnap.challanSyncedQuarters[fyStr]) || {};

    const byCpin = new Map();
    const cachedExisting = await GSTDB.getChallansForFY(cleanGstin, fyStr);
    for (const c of cachedExisting) {
      if (c && c.cpin) byCpin.set(String(c.cpin), c);
    }

    if (options.customStart && options.customEnd) {
      const chunks = chunkDateRange90Days(options.customStart, options.customEnd);
      for (const w of chunks) {
        const path = `${V2_ENDPOINTS.CHALLAN_LIST}?fm_dt=${encodeURIComponent(w.fm)}&to_dt=${encodeURIComponent(w.to)}&gstin=${encodeURIComponent(cleanGstin)}`;
        const res = await GSTHttp.requestJson({ hostType: 'payment', path, method: 'GET', settings });
        const rows = extractChallanListFromResponse(res);
        for (const item of rows) {
          if (item && item.cpin) byCpin.set(String(item.cpin), item);
        }
      }
      const mergedCustom = Array.from(byCpin.values());
      await GSTDB.upsertChallans(cleanGstin, fyStr, mergedCustom);
      return GSTDB.getChallansForFY(cleanGstin, fyStr);
    }

    const qWindows = buildQuarterWindowsForFy(fyStr, options.activeFrom || '');
    const nextSyncedQuarters = Object.assign({}, syncedMap);

    for (const w of qWindows) {
      if (!forceFull && w.isCompleted && syncedMap[w.key]) {
        continue;
      }
      const path = `${V2_ENDPOINTS.CHALLAN_LIST}?fm_dt=${encodeURIComponent(w.fm)}&to_dt=${encodeURIComponent(w.to)}&gstin=${encodeURIComponent(cleanGstin)}`;
      const res = await GSTHttp.requestJson({ hostType: 'payment', path, method: 'GET', settings });
      const rows = extractChallanListFromResponse(res);
      for (const item of rows) {
        if (item && item.cpin) byCpin.set(String(item.cpin), item);
      }
      if (w.isCompleted) {
        nextSyncedQuarters[w.key] = true;
      }
    }

    const merged = Array.from(byCpin.values());
    await GSTDB.upsertChallans(cleanGstin, fyStr, merged);
    await GSTDB.saveAuthSnapshot(cleanGstin, {
      challanSyncedQuarters: Object.assign({}, authSnap.challanSyncedQuarters || {}, {
        [fyStr]: nextSyncedQuarters,
      }),
    });

    return GSTDB.getChallansForFY(cleanGstin, fyStr);
  }

  async function getStatesMaster(settings) {
    if (cachedStatesMap) return cachedStatesMap;
    try {
      const res = await GSTHttp.requestJson({
        hostType: 'payment',
        path: V2_ENDPOINTS.ALL_STATES,
        method: 'GET',
        settings,
      });
      const list = (res.ok && res.data && res.data.data) || [];
      if (Array.isArray(list) && list.length > 0) {
        const map = {};
        for (const s of list) {
          if (s && s.c) map[String(s.c)] = s;
        }
        cachedStatesMap = map;
        return map;
      }
    } catch {}
    return {};
  }

  async function fetchChallanReceiptData(cpin, settings) {
    const [rcpRes, statesMap] = await Promise.all([
      GSTHttp.requestJson({
        hostType: 'payment',
        path: `${V2_ENDPOINTS.CHALLAN_RECEIPT}?cpin=${encodeURIComponent(cpin)}`,
        method: 'GET',
        settings,
      }),
      getStatesMaster(settings),
    ]);

    let data = rcpRes.ok && rcpRes.data && rcpRes.data.cpin ? rcpRes.data : null;
    if (!data) {
      const sumRes = await GSTHttp.requestJson({
        hostType: 'payment',
        path: `${V2_ENDPOINTS.CHALLAN_SUMMARY}?cpin=${encodeURIComponent(cpin)}`,
        method: 'GET',
        settings,
      });
      if (sumRes.ok && sumRes.data && sumRes.data.cpin) {
        data = sumRes.data;
      }
    }
    if (!data) {
      const errMsg =
        (rcpRes && rcpRes.data && rcpRes.data.error && rcpRes.data.error.message) ||
        `Unable to fetch challan receipt details for CPIN ${cpin}.`;
      throw new Error(errMsg);
    }

    const stInfo = statesMap[String(data.sgst_state_cd || data.state_cd || '')] || null;
    if (stInfo) {
      data.stNam = stInfo.n;
      data.ut = stInfo.u;
    }
    return data;
  }

  // -------------------- RCM LIABILITY / ITC LEDGER (AUG 2024+) --------------------
  async function fetchRcmClosingBalance(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'return',
      path: `${GSTConfig.ENDPOINTS.RCM_CLS_BAL}?action=clsbal`,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      throw new Error('Failed to fetch RCM Liability/ITC closing balance.');
    }
    return res.data;
  }

  function getRcmLiveMinDate() {
    const raw = String((global.GSTConfig && GSTConfig.getConstant('RTN_RCM_LIVEDT_MD')) || '2024-08-24|W|082024|2024-08-01');
    const parts = raw.split('|');
    const iso = parts[3] || '2024-08-01';
    return parseActiveFromDate(iso) || new Date(2024, 7, 1);
  }

  async function fetchRcmLedgerStatement(fy, settings, activeFromIso = '', customRange = null) {
    const fyNum = parseInt(String(fy), 10);
    const fyLabel = `${fyNum}-${String(fyNum + 1).slice(-2)}`;
    const rcmMin = getRcmLiveMinDate();

    if (customRange && customRange.fdate && customRange.tdate) {
      const res = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${GSTConfig.ENDPOINTS.RCM_DETAILS}?fdate=${encodeURIComponent(customRange.fdate)}&tdate=${encodeURIComponent(customRange.tdate)}`,
        method: 'GET',
        settings,
      });
      if (!res.ok || !res.data || typeof res.data !== 'object') {
        throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch RCM Ledger statement.');
      }
      return Object.assign({}, res.data, {
        frdt: res.data.frdt || customRange.fdate,
        todt: res.data.todt || customRange.tdate,
        fyLabel,
        isCustomRange: true,
        tr: Array.isArray(res.data.tr) ? res.data.tr : [],
      });
    }

    const rcmMinIso = '2024-08-01';
    const effectiveActiveIso = activeFromIso && activeFromIso > rcmMinIso ? activeFromIso : rcmMinIso;
    const windows = buildFyLedgerWindows(fyNum, effectiveActiveIso);
    if (windows.length === 0) {
      const { fyStart, effectiveEnd } = getFyDateBounds(fyNum, effectiveActiveIso);
      const clampedStart = fyStart < rcmMin ? rcmMin : fyStart;
      return {
        frdt: `Apr ${fyNum}`,
        todt: `Mar ${fyNum + 1}`,
        fyLabel,
        isCustomRange: false,
        tr: [],
      };
    }

    const combinedRows = [];
    const seen = new Set();
    let firstMeta = null;
    let lastMeta = null;
    let adjustedOpnbal = null;

    for (const w of windows) {
      const res = await GSTHttp.requestJson({
        hostType: 'return',
        path: `${GSTConfig.ENDPOINTS.RCM_DETAILS}?fdate=${encodeURIComponent(w.fdate)}&tdate=${encodeURIComponent(w.tdate)}`,
        method: 'GET',
        settings,
      });
      if (!res.ok || !res.data || typeof res.data !== 'object') {
        throw new Error((res.data && res.data.error && res.data.error.message) || 'Failed to fetch RCM Ledger statement.');
      }
      if (!firstMeta) {
        firstMeta = res.data;
        adjustedOpnbal = res.data.opnbal || null;
      }
      lastMeta = res.data;
      const trList = Array.isArray(res.data.tr) ? res.data.tr : [];
      for (const r of trList) {
        if (!isRcmEntryInFy(r, fyNum)) {
          // Advance opening balance past prior-FY returns filed in April (e.g. Mar-26 filed 18/04/2026)
          if (combinedRows.length === 0 && r && r.clsbal) {
            adjustedOpnbal = r.clsbal;
          }
          continue;
        }
        const key = `${r.trandt || ''}_${r.refno || ''}_${r.rtnprd || ''}_${r.desc || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        combinedRows.push(r);
      }
    }

    const opnbal = adjustedOpnbal || (firstMeta && firstMeta.opnbal) || (lastMeta && lastMeta.opnbal) || {};
    const clsbal =
      combinedRows.length > 0 && combinedRows[combinedRows.length - 1].clsbal
        ? combinedRows[combinedRows.length - 1].clsbal
        : (lastMeta && lastMeta.clsbal) || opnbal;

    return Object.assign({}, lastMeta || firstMeta || {}, {
      opnbal,
      clsbal,
      frdt: `Apr ${fyNum}`,
      todt: `Mar ${fyNum + 1}`,
      fyLabel,
      isCustomRange: false,
      tr: combinedRows,
    });
  }

  async function fetchGstr7PdfBundle(tp, rtnPrd, settings) {
    const formRes = await fetchFormDetails(rtnPrd, 'GSTR7', settings);
    assertReturnIsFiled(formRes, 'GSTR-7');

    const sumRes = await GSTHttp.requestJson({
      hostType: 'return',
      path: `${GSTConfig.ENDPOINTS.GSTR7_SUMMARY}?rtn_prd=${encodeURIComponent(rtnPrd)}&rtn_typ=GSTR7`,
      method: 'GET',
      settings,
    });

    if (!sumRes.ok || !sumRes.data || Number(sumRes.data.status) !== 1 || !sumRes.data.data) {
      throw new Error(
        (sumRes.data && sumRes.data.error && sumRes.data.error.message) ||
          'Failed to fetch GSTR-7 summary from GST portal.'
      );
    }

    return {
      gstin: tp.gstin,
      rtnPrd,
      taxpayer: {
        legalName: tp.legalName || '',
        tradeName: tp.tradeName || '',
      },
      formDetails: formRes,
      payload: sumRes.data.data,
    };
  }

  // -------------------- RETURNS DROPDOWN, ROLE STATUS, GSTR-1 JSON & GSTR-3B LIVE FLOW --------------------
  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function callWithRetry(fn, options = {}) {
    const retries = Number(options.retries ?? 1);
    const retryDelayMs = Number(options.retryDelayMs ?? 2400);
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const retryable = Boolean(err && (err.isTimeout || err.isRateLimit || err.isServerBusy));
        if (!retryable || (err && err.isAuthExpired) || attempt >= retries) {
          throw err;
        }
        await sleepMs(retryDelayMs * (attempt + 1));
      }
    }
    throw lastErr || new Error('GST Portal request failed.');
  }

  function trimGstr1Status(genObj, rowMeta = {}) {
    if (rowMeta.isComp) return { chip: 'CMP · N/A', cls: 'cmp', shortMsg: 'Composition' };
    if (rowMeta.expired) return { chip: 'Expired', cls: 'muted', shortMsg: 'Barred/expired' };
    if (rowMeta.filingStatus && rowMeta.filingStatus !== 'FIL') {
      return { chip: 'Not Filed', cls: 'muted', shortMsg: 'Not filed yet' };
    }
    const g = genObj || {};
    const st = String(g.state || '').toUpperCase();
    if (st === 'READY') {
      const filesTag = `${Math.max(1, Number(g.rc || 1))} file${Number(g.rc || 1) > 1 ? 's' : ''}`;
      return {
        chip: 'Available',
        cls: 'ok',
        shortMsg: g.date ? `${filesTag} · ${g.date}${g.time ? ` ${g.time}` : ''}` : filesTag,
      };
    }
    if (st === 'IN_PROGRESS') {
      return { chip: 'Pending', cls: 'warn', shortMsg: 'Generating (~20 min)' };
    }
    if (st === 'QUEUED') {
      return { chip: 'Queued', cls: 'warn', shortMsg: 'Request sent (~20 min)' };
    }
    if (st === 'ERROR') {
      const isTo = /time\s*out|504|502|503|429/i.test(String(g.msg || ''));
      return {
        chip: isTo ? 'Timed Out' : 'Error',
        cls: 'err',
        shortMsg: isTo ? 'Portal timed out' : String(g.msg || 'Failed').slice(0, 38),
      };
    }
    return { chip: 'Not Available', cls: 'muted', shortMsg: 'Tap Refresh or Generate' };
  }

  function numVal(v) {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }

  // Exact formulas from official portal calculateSummary() (more_2.js)
  function calculateGstr3bSummaryTotals(r3b) {
    const s = r3b || {};
    const sup = s.sup_details || {};
    const osupDet = sup.osup_det || {};
    const osupZero = sup.osup_zero || {};
    const isupRev = sup.isup_rev || {};

    // 3.1
    const totalItx_iosup = numVal(osupDet.iamt) + numVal(osupZero.iamt) + numVal(isupRev.iamt);
    const totalCtx_iosup = numVal(osupDet.camt) + numVal(isupRev.camt);
    const totalStx_iosup = numVal(osupDet.samt) + numVal(isupRev.samt);
    const totalCs_iosup = numVal(osupDet.csamt) + numVal(osupZero.csamt) + numVal(isupRev.csamt);

    // 3.1.1(a)
    const ecoSup = (s.eco_dtls && s.eco_dtls.eco_sup) || {};
    const totalItx_ecosup = numVal(ecoSup.iamt);
    const totalCtx_ecosup = numVal(ecoSup.camt);
    const totalStx_ecosup = numVal(ecoSup.samt);
    const totalCs_ecosup = numVal(ecoSup.csamt);

    // 3.2
    let totalTxVal_intersup = 0;
    let totalItx_intersup = 0;
    if (s.inter_sup && typeof s.inter_sup === 'object') {
      for (const arr of Object.values(s.inter_sup)) {
        if (Array.isArray(arr)) {
          for (const row of arr) {
            if (row && typeof row === 'object') {
              totalTxVal_intersup += numVal(row.txval);
              totalItx_intersup += numVal(row.iamt);
            }
          }
        }
      }
    }

    // 4 (itc_avl minus itc_rev; excludes itc_inelg)
    let totalItx_elgITC = 0;
    let totalCtx_elgITC = 0;
    let totalStx_elgITC = 0;
    let totalCs_elgITC = 0;
    if (s.itc_elg && typeof s.itc_elg === 'object') {
      if (Array.isArray(s.itc_elg.itc_avl)) {
        for (const obj of s.itc_elg.itc_avl) {
          if (!obj) continue;
          totalItx_elgITC += numVal(obj.iamt);
          totalCtx_elgITC += numVal(obj.camt);
          totalStx_elgITC += numVal(obj.samt);
          totalCs_elgITC += numVal(obj.csamt);
        }
      }
      if (Array.isArray(s.itc_elg.itc_rev)) {
        for (const obj of s.itc_elg.itc_rev) {
          if (!obj) continue;
          totalItx_elgITC -= numVal(obj.iamt);
          totalCtx_elgITC -= numVal(obj.camt);
          totalStx_elgITC -= numVal(obj.samt);
          totalCs_elgITC -= numVal(obj.csamt);
        }
      }
    }

    // 5
    let totalTxInterSS_inwsup = 0;
    let totalIntraSS_inwsup = 0;
    const isupDetails = s.inward_sup && Array.isArray(s.inward_sup.isup_details) ? s.inward_sup.isup_details : [];
    for (const obj of isupDetails) {
      if (!obj) continue;
      totalTxInterSS_inwsup += numVal(obj.inter);
      totalIntraSS_inwsup += numVal(obj.intra);
    }

    // 5.1
    const intrObj = (s.intr_ltfee && s.intr_ltfee.intr_details) || {};
    const feeObj = (s.intr_ltfee && s.intr_ltfee.ltfee_details) || {};
    const totalItx_interestLtfee = numVal(intrObj.iamt);
    const totalCtx_interestLtfee = numVal(intrObj.camt) + numVal(feeObj.camt);
    const totalStx_interestLtfee = numVal(intrObj.samt) + numVal(feeObj.samt);
    const totalCs_interestLtfee = numVal(intrObj.csamt);

    // 6
    const tt = s.tt_val || {};
    return {
      outwardTxVal: numVal(osupDet.txval),
      totalItx_iosup,
      totalCtx_iosup,
      totalStx_iosup,
      totalCs_iosup,
      totalItx_ecosup,
      totalCtx_ecosup,
      totalStx_ecosup,
      totalCs_ecosup,
      totalTxVal_intersup,
      totalItx_intersup,
      totalItx_elgITC,
      totalCtx_elgITC,
      totalStx_elgITC,
      totalCs_elgITC,
      totalTxInterSS_inwsup,
      totalIntraSS_inwsup,
      totalItx_interestLtfee,
      totalCtx_interestLtfee,
      totalStx_interestLtfee,
      totalCs_interestLtfee,
      totalTxlib_pmt: numVal(tt.tt_pay),
      totalCashpd_pmt: numVal(tt.tt_csh_pd),
      totalITCpd_pmt: numVal(tt.tt_itc_pd),
    };
  }

  async function fetchReturnsDropdown(settings) {
    const res = await callWithRetry(
      () =>
        GSTHttp.requestJson({
          hostType: 'return',
          path: V2_ENDPOINTS.RETURNS_DROPDOWN,
          method: 'GET',
          timeoutMs: 15000,
          settings,
        }),
      { retries: 1, retryDelayMs: 2400 }
    );
    if (!res.ok || !res.data || Number(res.data.status) !== 1 || !res.data.data) {
      throw new Error(
        (res.data && res.data.error && res.data.error.message) ||
          'Failed to fetch returns FY/period dropdown from GST portal.'
      );
    }
    const rawData = res.data.data;
    const rawYears = Array.isArray(rawData.Years) ? rawData.Years : [];
    const defaultFlag = String(rawData.flag || '').toUpperCase();

    const years = rawYears
      .map((y) => {
        const yearStr = String((y && y.year) || '').trim();
        const startFy = parseInt(yearStr.split('-')[0], 10) || 0;
        const rawMonths = Array.isArray(y && y.months) ? y.months : [];
        const months = rawMonths
          .filter((m) => m && m.value)
          .map((m) => ({
            month: String(m.month || m.value).trim(),
            value: String(m.value).trim(),
            rt: String(m.rt || defaultFlag || '').trim().toUpperCase(),
          }));
        const allComp = months.length > 0 && months.every((m) => m.rt === 'CO');
        const hasNt = months.some((m) => m.rt !== 'CO');
        return {
          year: yearStr,
          fy: startFy ? String(startFy) : '',
          startFy,
          months,
          allComp,
          hasNt,
        };
      })
      .filter((y) => y.fy)
      .sort((a, b) => b.startFy - a.startFy);

    return {
      flag: defaultFlag,
      years,
      fetchedAt: new Date().toISOString(),
    };
  }

  async function fetchAuthReturnStatusForFy(gstin, fy, settings) {
    return callWithRetry(
      () => GSTApi.fetchAuthReturnStatus(gstin, String(fy), settings),
      { retries: 1, retryDelayMs: 2400 }
    );
  }

  async function fetchRoleStatus(rtnPrd, settings) {
    const cleanPrd = String(rtnPrd || '').trim();
    const res = await callWithRetry(
      () =>
        GSTHttp.requestJson({
          hostType: 'return',
          path: `${V2_ENDPOINTS.ROLE_STATUS}?rtn_prd=${encodeURIComponent(cleanPrd)}`,
          method: 'GET',
          timeoutMs: 15000,
          settings,
        }),
      { retries: 1, retryDelayMs: 2200 }
    );
    if (!res.ok || !res.data || Number(res.data.status) !== 1 || !res.data.data) {
      throw new Error(
        (res.data && res.data.error && res.data.error.message) ||
          `Unable to fetch role status for ${cleanPrd}.`
      );
    }
    const d = res.data.data;
    const returnsMap = {};
    const groups = Array.isArray(d.user) ? d.user : [];
    for (const grp of groups) {
      const list = Array.isArray(grp && grp.returns) ? grp.returns : [];
      for (const r of list) {
        if (r && r.return_ty) {
          returnsMap[String(r.return_ty).toUpperCase()] = {
            return_ty: String(r.return_ty).toUpperCase(),
            due_dt: String(r.due_dt || ''),
            status: String(r.status || '').toUpperCase(),
            tileDisable: Boolean(r.tileDisable),
            expiryFlag: Boolean(r.expiryFlag),
          };
        }
      }
    }
    return {
      rtnPrd: cleanPrd,
      userType: String(d.userType || ''),
      userPref: String(d.userPref || '').toUpperCase(),
      barredYearsLimit: String(d.barredYearsLimit || ''),
      returnsMap,
    };
  }

  async function generateGstr1OfflineJson(rtnPrd, flag, settings) {
    const cleanPrd = String(rtnPrd || '').trim();
    const cleanFlag = Number(flag) === 1 ? 1 : 0;
    let res;
    try {
      res = await callWithRetry(
        () =>
          GSTHttp.requestJson({
            hostType: 'return',
            path: `${V2_ENDPOINTS.GSTR1_OFFLINE_GEN}?flag=${cleanFlag}&rtn_prd=${encodeURIComponent(cleanPrd)}&rtn_typ=GSTR1`,
            method: 'GET',
            timeoutMs: 16000,
            settings,
          }),
        { retries: 1, retryDelayMs: 2500 }
      );
    } catch (err) {
      if (err && err.isAuthExpired) throw err;
      return {
        state: 'ERROR',
        errorCode: err && err.isTimeout ? 'TIMEOUT' : String((err && err.status) || ''),
        msg: (err && err.message) || 'Portal timed out or failed.',
        urls: [],
        rc: 0,
        checkedAt: new Date().toISOString(),
      };
    }

    const body = (res && res.data) || {};
    if (Number(body.status) === 1 && body.data) {
      const d = body.data;
      const innerSt = Number(d.status);
      const urls = Array.isArray(d.url) ? d.url.map((u) => String(u || '')) : [];
      if (innerSt === 0 && urls.length > 0) {
        return {
          state: 'READY',
          msg: String(d.msg || 'File ready to download.'),
          urls,
          date: String(d.date || ''),
          time: String(d.time || ''),
          timeStamp: String(d.timeStamp || ''),
          rc: Math.max(1, Number(d.rc || urls.length || 1)),
          checkedAt: new Date().toISOString(),
        };
      }
      return {
        state: 'QUEUED',
        msg: String(d.msg || 'Generation request acknowledged. May take up to 20 minutes.'),
        token: String(d.token || ''),
        urls: [],
        rc: 0,
        checkedAt: new Date().toISOString(),
      };
    }

    const err = body.error || {};
    const errCode = String(err.errorCode || err.error_cd || '');
    const errMsg = String(err.message || err.detailMessage || body.message || 'Unable to generate GSTR-1 JSON.');
    if (errCode === 'RTN_24_1_3B') {
      return {
        state: 'IN_PROGRESS',
        errorCode: errCode,
        msg: errMsg,
        urls: [],
        rc: 0,
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      state: 'ERROR',
      errorCode: errCode,
      msg: errMsg,
      urls: [],
      rc: 0,
      checkedAt: new Date().toISOString(),
    };
  }

  let gstr1JsCancelFlag = false;
  let gstr1JsProgressCb = null;

  async function fetchGstr1SingleZipBase64(rtnPrd, fileNum, settings) {
    const cleanPrd = String(rtnPrd || '').trim();
    const fn = Math.max(1, Number(fileNum || 1));
    const url = `https://return.gst.gov.in/returns/auth/api/offline/download/url?rtn_prd=${encodeURIComponent(cleanPrd)}&rtn_typ=GSTR1&file_num=${fn}`;
    const plugins = GSTHttp.getPlugins();

    if (GSTHttp.isNativeCapacitor() && plugins.CapacitorHttp && typeof plugins.CapacitorHttp.request === 'function') {
      const res = await plugins.CapacitorHttp.request({
        url,
        method: 'GET',
        headers: {
          Accept: 'application/zip,application/octet-stream,*/*',
          Referer: 'https://return.gst.gov.in/returns/auth/gstr/offlinedownload',
        },
        connectTimeout: 18000,
        readTimeout: 30000,
        responseType: 'blob',
      });
      const st = Number(res.status || 0);
      if (st === 401) {
        const ae = new Error('AUTH_EXPIRED: Session expired (HTTP 401). Please log in again.');
        ae.isAuthExpired = true;
        throw ae;
      }
      if (st === 410) {
        throw new Error('Link expired (HTTP 410). Tap Refresh or Gen.');
      }
      if (st < 200 || st >= 300) {
        throw new Error(`Download failed (HTTP ${st}).`);
      }
      const b64 = typeof res.data === 'string' ? res.data.trim() : '';
      if (!b64) throw new Error('Empty ZIP file returned by GST Portal.');
      return b64;
    }

    const proxyUrl = GSTHttp.buildTargetUrl('return', `/returns/auth/api/offline/download/url?rtn_prd=${encodeURIComponent(cleanPrd)}&rtn_typ=GSTR1&file_num=${fn}`, settings);
    const resp = await fetch(proxyUrl, {
      method: 'GET',
      credentials: 'omit',
      headers: {
        Accept: 'application/zip,application/octet-stream,*/*',
        'X-Target-Host': 'return.gst.gov.in',
      },
    });
    if (!resp.ok) throw new Error(`Download failed (HTTP ${resp.status}).`);
    const blob = await resp.blob();
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        const comma = s.indexOf(',');
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      fr.onerror = () => reject(new Error('Could not read downloaded ZIP blob.'));
      fr.readAsDataURL(blob);
    });
  }

  async function downloadAndMergeGstr1Zips({ items, zipFileName, share = false, saveToDownloads = true, title, subFolder = '', gstin = 'GSTR1', settings }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('No GSTR-1 files selected for download.');
    }
    gstr1JsCancelFlag = false;
    const plugins = GSTHttp.getPlugins();
    const total = items.length;
    const failed = [];
    let filesMerged = 0;

    for (let i = 0; i < total; i++) {
      if (gstr1JsCancelFlag) break;
      const it = items[i];
      const rtnPrd = String((it && it.rtnPrd) || '').trim();
      const fileNum = Math.max(1, Number((it && it.fileNum) || 1));
      const totalParts = Math.max(1, Number((it && it.totalParts) || 1));
      if (!rtnPrd) continue;

      if (typeof gstr1JsProgressCb === 'function') {
        try {
          gstr1JsProgressCb({ current: i + 1, total, rtnPrd, fileNum, status: `Downloading ${rtnPrd} (${i + 1}/${total})...` });
        } catch {}
      }

      try {
        const base64 = await fetchGstr1SingleZipBase64(rtnPrd, fileNum, settings);
        const partTag = totalParts > 1 ? `_p${fileNum}` : '';
        const outName = total === 1 && zipFileName ? zipFileName : `GSTR1_${gstin}_${rtnPrd}${partTag}.zip`;

        if (GSTHttp.isNativeCapacitor() && plugins.GSTPremium && typeof plugins.GSTPremium.saveAndShareFile === 'function') {
          await plugins.GSTPremium.saveAndShareFile({
            base64,
            fileName: outName,
            mimeType: 'application/zip',
            share: Boolean(share),
            saveToDownloads: Boolean(saveToDownloads),
            title: title || outName,
            subFolder: String(subFolder || ''),
          });
        } else {
          const bin = atob(base64);
          const bytes = new Uint8Array(bin.length);
          for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
          const blob = new Blob([bytes], { type: 'application/zip' });
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = outName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
        }
        filesMerged++;
      } catch (err) {
        if (err && err.isAuthExpired) throw err;
        failed.push({ rtnPrd, fileNum, error: (err && err.message) || 'Download failed' });
      }

      if (i < total - 1 && !gstr1JsCancelFlag) {
        await sleepMs(600);
      }
    }

    if (filesMerged === 0 && !gstr1JsCancelFlag) {
      throw new Error((failed[0] && `${failed[0].rtnPrd}: ${failed[0].error}`) || 'No GSTR-1 files could be downloaded.');
    }

    return {
      ok: true,
      fileName: filesMerged === 1 ? (zipFileName || 'GSTR1.zip') : `${filesMerged} ZIP files`,
      filesMerged,
      jsonCount: filesMerged,
      cancelled: gstr1JsCancelFlag,
      failed,
    };
  }

  async function cancelGstr1Download() {
    gstr1JsCancelFlag = true;
    return { cancelled: true };
  }

  function addGstr1ProgressListener(callback) {
    gstr1JsProgressCb = typeof callback === 'function' ? callback : null;
    return {
      remove() {
        gstr1JsProgressCb = null;
      },
    };
  }

  function extractTrancdPair(arr) {
    const list = Array.isArray(arr) ? arr : [];
    return {
      nonRev: list.find((x) => x && Number(x.trancd) === 30002) || {},
      rev: list.find((x) => x && Number(x.trancd) === 30003) || {},
    };
  }

  // Exact official portal downloadGSTR3Bpdf() live flow (more_2.js) + taxpayble + optional getr1r3bliab
  async function fetchGstr3bDataBundle(tp, rtnPrd, settings, options = {}) {
    const cleanPrd = String(rtnPrd || '').trim();
    const includeAutoPop = Boolean(options.includeAutoPop);
    const mm = parseInt(cleanPrd.slice(0, 2), 10) || 4;
    const yyyy = parseInt(cleanPrd.slice(2, 6), 10) || 2026;
    const prdNum = yyyy * 100 + mm;
    const setlStr = String((global.GSTConfig && GSTConfig.getConstant('SETL_1_06_STRT_PRD')) || '082022');
    const setlNum = (parseInt(setlStr.slice(2, 6), 10) || 2022) * 100 + (parseInt(setlStr.slice(0, 2), 10) || 8);
    const useGenPdfPrimary = prdNum >= 202008 || prdNum >= setlNum;

    // 1. formdetails gate
    const formDetails = await callWithRetry(
      () => fetchFormDetails(cleanPrd, 'GSTR3B', settings),
      { retries: 1, retryDelayMs: 2200 }
    );
    assertReturnIsFiled(formDetails, 'GSTR-3B');

    // 2. Primary payload: getgenpdf (modern) with fallback to summary (legacy or unavailable)
    let source = '';
    let genPdfMeta = null;
    let r3b = null;

    const tryGetGenPdf = async () => {
      const pdfRes = await callWithRetry(
        () =>
          GSTHttp.requestJson({
            hostType: 'return',
            path: `${V2_ENDPOINTS.GSTR3B_GET_PDF}?rtn_prd=${encodeURIComponent(cleanPrd)}`,
            method: 'GET',
            timeoutMs: 16000,
            settings,
          }),
        { retries: 1, retryDelayMs: 2400 }
      );
      if (pdfRes.ok && pdfRes.data && Number(pdfRes.data.status) === 1 && pdfRes.data.data && pdfRes.data.data.r3b) {
        const p = pdfRes.data.data;
        genPdfMeta = {
          lglnm: p.lglnm || '',
          trdnm: p.trdnm || '',
          arn: p.arn || formDetails.arn || '',
          arnDt: String(p.arnDt || formDetails.fil_dt || '').replace(/-/g, '/'),
          authSig: p.authSig || '',
          desig: p.desig || '',
        };
        r3b = p.r3b;
        source = 'getgenpdf';
        return true;
      }
      return false;
    };

    const trySummary = async () => {
      const sumRes = await callWithRetry(
        () =>
          GSTHttp.requestJson({
            hostType: 'return',
            path: `${V2_ENDPOINTS.GSTR3B_SUMMARY}?rtn_prd=${encodeURIComponent(cleanPrd)}`,
            method: 'GET',
            timeoutMs: 16000,
            settings,
          }),
        { retries: 1, retryDelayMs: 2400 }
      );
      const sumBody = (sumRes && sumRes.data) || {};
      if (sumRes.ok && Number(sumBody.status) === 1 && sumBody.data) {
        r3b = sumBody.data;
        source = 'summary';
        return true;
      }
      const errObj = sumBody.error || {};
      const errCode = String(errObj.error_cd || errObj.errorCode || '');
      const errMsg = String(errObj.message || sumBody.message || '');
      if (errCode) {
        const e = new Error(`${errMsg || 'GSTR-3B summary unavailable'} (${errCode})`);
        e.code = errCode;
        throw e;
      }
      return false;
    };

    if (useGenPdfPrimary) {
      let ok = false;
      try {
        ok = await tryGetGenPdf();
      } catch (e) {
        if (e && e.isAuthExpired) throw e;
      }
      if (!ok) ok = await trySummary();
      if (!ok) throw new Error(`GSTR-3B live data unavailable for ${cleanPrd}.`);
    } else {
      let ok = false;
      try {
        ok = await trySummary();
      } catch (e) {
        if (e && e.isAuthExpired) throw e;
      }
      if (!ok) ok = await tryGetGenPdf();
      if (!ok) throw new Error(`GSTR-3B live data unavailable for ${cleanPrd}.`);
    }

    const isNil = Boolean(r3b && r3b.qn && r3b.qn.q1 === 'Y');

    // 3. Parallel secondary fetches (sysint + taxpayble + optional getr1r3bliab) with safe timeout fallback
    const [tpRes, sysIntRes, autoPopRes] = await Promise.allSettled([
      isNil
        ? Promise.resolve(null)
        : callWithRetry(
            () =>
              GSTHttp.requestJson({
                hostType: 'return',
                path: `${V2_ENDPOINTS.GSTR3B_TAXPAYABLE}?rtn_prd=${encodeURIComponent(cleanPrd)}`,
                method: 'GET',
                timeoutMs: 15000,
                settings,
              }),
            { retries: 1, retryDelayMs: 2200 }
          ),
      callWithRetry(
        () =>
          GSTHttp.requestJson({
            hostType: 'return',
            path: `${V2_ENDPOINTS.GSTR3B_SYSINT}?gstin=${encodeURIComponent(tp.gstin)}&rtn_prd=${encodeURIComponent(cleanPrd)}`,
            method: 'GET',
            timeoutMs: 15000,
            settings,
          }),
        { retries: 1, retryDelayMs: 2200 }
      ),
      includeAutoPop
        ? callWithRetry(
            () =>
              GSTHttp.requestJson({
                hostType: 'return',
                path: `${V2_ENDPOINTS.GSTR3B_AUTOPOP}?gstin=${encodeURIComponent(tp.gstin)}&retPeriod=${encodeURIComponent(cleanPrd)}`,
                method: 'GET',
                timeoutMs: 16000,
                settings,
              }),
            { retries: 1, retryDelayMs: 2200 }
          )
        : Promise.resolve(null),
    ]);

    if (
      (tpRes.status === 'rejected' && tpRes.reason && tpRes.reason.isAuthExpired) ||
      (sysIntRes.status === 'rejected' && sysIntRes.reason && sysIntRes.reason.isAuthExpired) ||
      (autoPopRes.status === 'rejected' && autoPopRes.reason && autoPopRes.reason.isAuthExpired)
    ) {
      const ae = new Error('GST Portal session expired. Please log in again.');
      ae.isAuthExpired = true;
      ae.status = 401;
      throw ae;
    }

    let taxPayable = null;
    let offsetSummary = null;
    if (tpRes.status === 'fulfilled' && tpRes.value && tpRes.value.ok && tpRes.value.data && Number(tpRes.value.data.status) === 1) {
      taxPayable = tpRes.value.data.data || null;
      const dbCr = (taxPayable && taxPayable.returnsDbCdredList) || {};
      const taxPaid = dbCr.tax_paid || {};
      offsetSummary = {
        taxPay: extractTrancdPair(dbCr.tax_pay),
        netTaxPay: extractTrancdPair(dbCr.net_tax_pay),
        pdByCash: extractTrancdPair(taxPaid.pd_by_cash),
        pdByItc: extractTrancdPair(taxPaid.pd_by_itc),
        pdByNls: extractTrancdPair(taxPaid.pd_by_nls),
      };
    }

    const sysInt =
      sysIntRes.status === 'fulfilled' &&
      sysIntRes.value &&
      sysIntRes.value.ok &&
      sysIntRes.value.data &&
      Number(sysIntRes.value.data.status) === 1
        ? sysIntRes.value.data.data || null
        : null;

    const autoPop =
      autoPopRes.status === 'fulfilled' &&
      autoPopRes.value &&
      autoPopRes.value.ok &&
      autoPopRes.value.data &&
      Number(autoPopRes.value.data.status) === 1
        ? autoPopRes.value.data.data || null
        : null;

    const computedSummary = calculateGstr3bSummaryTotals(r3b);

    return {
      gstin: tp.gstin,
      rtnPrd: cleanPrd,
      source,
      isNil,
      pulledAt: new Date().toISOString(),
      formDetails,
      genPdfMeta,
      summary: r3b,
      computedSummary,
      taxPayable,
      offsetSummary,
      sysInt,
      autoPop,
    };
  }

  global.GSTPremiumApi = {
    V2_ENDPOINTS,
    periodKeyToRtnPrd,
    formatDDMMYYYY,
    getFyDateBounds,
    fetchFormDetails,
    fetchGstr1PdfBundle,
    fetchGstr3bPdfBundle,
    fetchCmp08PdfBundle,
    fetchCertificates,
    fetchCertificatePdfBase64,
    fetchCashBalance,
    fetchCashLedgerStatement,
    fetchCreditBalance,
    fetchCreditLedgerStatement,
    fetchDevProvisionalAndBlockedItc,
    fetchSmartChallanHistory,
    fetchChallanReceiptData,
    fetchRcmClosingBalance,
    fetchRcmLedgerStatement,
    fetchGstr7PdfBundle,
    fetchReturnsDropdown,
    fetchAuthReturnStatusForFy,
    fetchRoleStatus,
    generateGstr1OfflineJson,
    downloadAndMergeGstr1Zips,
    fetchGstr3bDataBundle,
    trimGstr1Status,
    calculateGstr3bSummaryTotals,
    cancelGstr1Download,
    addGstr1ProgressListener,
  };
})(window);
