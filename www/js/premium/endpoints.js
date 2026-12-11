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
    CHALLAN_LIST: '/payment/auth/challan/getlist',
    CHALLAN_SUMMARY: '/payment/auth/challan/getSummary',
    CHALLAN_RECEIPT: '/payment/auth/challan/getReceipt',
    PAYMENT_DETAILS: '/payment/auth/get/details',
    ALL_STATES: '/master/allstates',
  };

  let cachedStatesMap = null;

  function periodKeyToRtnPrd(fy, periodKey) {
    const fyNum = parseInt(String(fy), 10);
    const p = String(periodKey || '').trim().toUpperCase();
    let monthNum = 4;
    if (p === 'Q1') monthNum = 6;
    else if (p === 'Q2') monthNum = 9;
    else if (p === 'Q3') monthNum = 12;
    else if (p === 'Q4') monthNum = 3;
    else monthNum = parseInt(p, 10) || 4;

    const calYear = monthNum >= 4 ? fyNum : fyNum + 1;
    return `${String(monthNum).padStart(2, '0')}${calYear}`;
  }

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

  async function fetchGstr1PdfBundle(tp, rtnPrd, uPref, settings) {
    const [formRes, countRes, sumRes] = await Promise.all([
      fetchFormDetails(rtnPrd, 'GSTR1', settings),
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
    const [formRes, pdfRes, sysIntRes] = await Promise.all([
      fetchFormDetails(rtnPrd, 'GSTR3B', settings).catch(() => ({})),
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

  async function fetchGstr3bAutoPop(rtnPrd, settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'return',
      path: `${V2_ENDPOINTS.GSTR3B_AUTOPOP}?retPeriod=${encodeURIComponent(rtnPrd)}`,
      method: 'GET',
      settings,
    });
    if (!res.ok || !res.data || Number(res.data.status) !== 1) {
      throw new Error('Could not load GSTR-1 / 2B auto-populated liability summary.');
    }
    return res.data.data || {};
  }

  function formatDDMMYYYY(dateObj) {
    const dd = String(dateObj.getDate()).padStart(2, '0');
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const yyyy = dateObj.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  // Splits FY into 90-day windows so GSTN never throws PMT9071 ("Invalid Search Limit")
  async function fetchChallanHistory(gstin, fy, settings) {
    const fyNum = parseInt(String(fy), 10);
    const fyStart = new Date(fyNum, 3, 1); // 01 Apr
    const fyEnd = new Date(fyNum + 1, 2, 31); // 31 Mar
    const today = new Date();
    const effectiveEnd = fyEnd > today ? today : fyEnd;

    if (effectiveEnd < fyStart) {
      return [];
    }

    const windows = [];
    let cursor = new Date(fyStart.getTime());
    while (cursor <= effectiveEnd) {
      const winEnd = new Date(cursor.getTime() + 88 * 24 * 60 * 60 * 1000);
      const clampedEnd = winEnd > effectiveEnd ? effectiveEnd : winEnd;
      windows.push({
        fm: formatDDMMYYYY(cursor),
        to: formatDDMMYYYY(clampedEnd),
      });
      cursor = new Date(clampedEnd.getTime() + 24 * 60 * 60 * 1000);
    }

    const byCpin = new Map();
    for (const w of windows) {
      const path = `${V2_ENDPOINTS.CHALLAN_LIST}?fm_dt=${encodeURIComponent(w.fm)}&to_dt=${encodeURIComponent(w.to)}&gstin=${encodeURIComponent(gstin)}`;
      const res = await GSTHttp.requestJson({
        hostType: 'payment',
        path,
        method: 'GET',
        settings,
      });
      if (res.ok && Array.isArray(res.data)) {
        for (const item of res.data) {
          if (item && item.cpin) byCpin.set(String(item.cpin), item);
        }
      }
    }

    // Also merge default recent list if within this FY
    if (byCpin.size === 0) {
      const fallbackRes = await GSTHttp.requestJson({
        hostType: 'payment',
        path: `${V2_ENDPOINTS.CHALLAN_LIST}?gstin=${encodeURIComponent(gstin)}`,
        method: 'GET',
        settings,
      });
      if (fallbackRes.ok && Array.isArray(fallbackRes.data)) {
        for (const item of fallbackRes.data) {
          if (item && item.cpin) byCpin.set(String(item.cpin), item);
        }
      }
    }

    return Array.from(byCpin.values()).sort((a, b) => String(b.cpin).localeCompare(String(a.cpin)));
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
      throw new Error(`Unable to fetch challan receipt details for CPIN ${cpin}.`);
    }

    const stInfo = statesMap[String(data.sgst_state_cd || data.state_cd || '')] || null;
    if (stInfo) {
      data.stNam = stInfo.n;
      data.ut = stInfo.u;
    }
    return data;
  }

  global.GSTPremiumApi = {
    V2_ENDPOINTS,
    periodKeyToRtnPrd,
    fetchFormDetails,
    fetchGstr1PdfBundle,
    fetchGstr3bPdfBundle,
    fetchGstr3bAutoPop,
    fetchChallanHistory,
    fetchChallanReceiptData,
  };
})(window);
