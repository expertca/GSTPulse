(function (global) {
  'use strict';

  function parseDDMMYYYYToISO(str) {
    if (!str || typeof str !== 'string') return '';
    const m = str.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return '';
    return `${m[3]}-${m[2]}-${m[1]}`;
  }

  function mapDtyToGstType(dty) {
    const s = String(dty || '').trim().toLowerCase();
    if (s.includes('comp')) return 'COMPOSITION';
    if (s.includes('deduct') || s.includes('tds')) return 'TDS';
    return 'REGULAR';
  }

  function shortenJurisdiction(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const parts = raw
      .split('),(')
      .map((p) => p.replace(/[()]/g, '').trim())
      .filter(Boolean);
    if (parts.length === 0) return raw.trim();
    const last = parts[parts.length - 1];
    if (parts.length >= 2 && last.length < 12) {
      return `${last}, ${parts[parts.length - 2]}`;
    }
    return last;
  }

  function normalizeTaxPeriod(taxp) {
    const s = String(taxp || '').trim();
    const low = s.toLowerCase();
    if (low === 'annual') return 'ANNUAL';

    for (const m of GSTConfig.MONTHS_FY) {
      if (m.name.toLowerCase() === low || m.short.toLowerCase() === low) {
        return m.key;
      }
    }
    for (const q of GSTConfig.QUARTERS) {
      if (q.range.toLowerCase() === low || q.key.toLowerCase() === low) {
        return q.key;
      }
    }
    if (low.includes('apr') && low.includes('jun')) return 'Q1';
    if (low.includes('jul') && low.includes('sep')) return 'Q2';
    if (low.includes('oct') && low.includes('dec')) return 'Q3';
    if (low.includes('jan') && low.includes('mar')) return 'Q4';
    return s.toUpperCase();
  }

  function normalizeReturnType(rtntype) {
    const clean = String(rtntype || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (clean.startsWith('GSTR1')) return 'GSTR1';
    if (clean === 'GSTR4X') return 'GSTR4';
    return clean;
  }

  // Parse "Jul - 2026" -> { fy: "2026", periodKey: "07", taxp: "July" }
  function parseMonthYearName(monthYearName) {
    const m = String(monthYearName || '').trim().match(/^([A-Za-z]+)\s*-\s*(\d{4})$/);
    if (!m) return null;
    const monShort = m[1].toLowerCase();
    const calYear = Number(m[2]);
    const meta = GSTConfig.MONTHS_FY.find(
      (x) => x.short.toLowerCase() === monShort || x.name.toLowerCase() === monShort
    );
    if (!meta) return null;
    const fy = meta.num >= 4 ? calYear : calYear - 1;
    return { fy: String(fy), periodKey: meta.key, taxp: meta.name };
  }

  // -------------------- PUBLIC APIS --------------------
  async function fetchCaptcha(settings) {
    return GSTHttp.requestCaptchaImage(settings);
  }

  async function fetchTaxpayerDetails(gstin, captcha, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.TAXPAYER_DETAILS,
      method: 'POST',
      body: { gstin: cleanGstin, captcha: String(captcha || '').trim() },
      useCaptchaCookie: true,
      settings,
    });

    const d = res.data;
    if (!d || d.errorCode || (!d.lgnm && !d.gstin)) {
      const errMsg = (d && (d.message || d.error?.message || d.errorCode)) || 'Invalid captcha or GSTIN not found.';
      throw new Error(errMsg);
    }

    const nba = Array.isArray(d.nba) ? d.nba.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const mbr = Array.isArray(d.mbr) ? d.mbr.map((x) => String(x || '').trim()).filter(Boolean) : [];

    return {
      gstin: (d.gstin || cleanGstin).toUpperCase(),
      tradeName: (d.tradeNam || d.lgnm || cleanGstin).trim(),
      legalName: (d.lgnm || d.tradeNam || '').trim(),
      gstType: mapDtyToGstType(d.dty),
      status: (d.sts || 'Active').trim(),
      activeFrom: parseDDMMYYYYToISO(d.rgdt),
      cancelledOn: /cancel/i.test(String(d.sts || 'Active')) ? parseDDMMYYYYToISO(d.cxdt || d.canclDt) : '',
      einvoice: String(d.einvoiceStatus || '').toLowerCase() === 'yes',
      constitution: String(d.ctb || '').trim(),
      address: d.pradr && d.pradr.adr ? String(d.pradr.adr).trim() : '',
      stj: String(d.stj || '').trim(),
      ctj: String(d.ctj || '').trim(),
      nba,
      ntcrbs: String(d.ntcrbs || '').trim(),
      mbr,
      adhrVFlag: String(d.adhrVFlag || '').trim(),
      ekycVFlag: String(d.ekycVFlag || '').trim(),
      isFieldVisitConducted: String(d.isFieldVisitConducted || '').trim(),
    };
  }

  async function fetchDropdownFY(gstin, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: `${GSTConfig.ENDPOINTS.DROPDOWN_FY}?gstin=${encodeURIComponent(cleanGstin)}`,
      method: 'GET',
      settings,
    });

    if (res.data && res.data.status === 1 && Array.isArray(res.data.data)) {
      return res.data.data.map((item) => ({
        year: String(item.year || ''),
        value: String(item.value || ''),
      }));
    }
    return [];
  }

  async function fetchFilingPreference(gstin, fy, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const currFy = GSTConfig.getCurrentFY();
    const fyNum = Number(fy);
    const toggle = fyNum < currFy ? 'previous' : 'current';

    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: `${GSTConfig.ENDPOINTS.FILING_PREF}?gstin=${encodeURIComponent(cleanGstin)}&toggle=${toggle}`,
      method: 'GET',
      settings,
    });

    const d = res.data;
    if (!d) return { isComposition: false, prefs: {} };

    if (d.status === 0) {
      const code = d.error && d.error.errorCode;
      if (code === 'RT-NPRFA-1007') {
        return { isComposition: true, prefs: { Q1: 'Q', Q2: 'Q', Q3: 'Q', Q4: 'Q' } };
      }
      return { isComposition: false, prefs: {} };
    }

    const list = (d.data && Array.isArray(d.data.response) && d.data.response) || [];
    const prefs = {};
    for (const item of list) {
      if (item.quarter && item.preference) {
        prefs[String(item.quarter).toUpperCase()] = String(item.preference).toUpperCase().startsWith('Q') ? 'Q' : 'M';
      }
    }
    return { isComposition: false, prefs };
  }

  async function fetchReturnStatus(gstin, fy, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);

    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.RETURN_DETAILS,
      method: 'POST',
      body: { gstin: cleanGstin, fy: fyStr },
      settings,
    });

    const d = res.data;
    const rawList =
      d && Array.isArray(d.filingStatus) && Array.isArray(d.filingStatus[0])
        ? d.filingStatus[0]
        : [];

    const pruned = [];
    for (const row of rawList) {
      const returnType = normalizeReturnType(row.rtntype);
      const periodKey = normalizeTaxPeriod(row.taxp);
      if (!returnType || !periodKey) continue;
      pruned.push({
        id: `${cleanGstin}_${fyStr}_${returnType}_${periodKey}`,
        gstin: cleanGstin,
        fy: fyStr,
        returnType,
        periodKey,
        taxp: String(row.taxp || ''),
        dof: String(row.dof || ''),
        arn: row.arn && row.arn !== 'NA' ? String(row.arn).trim() : '',
        mof: String(row.mof || ''),
        status: String(row.status || 'Filed'),
        source: 'public',
      });
    }
    return pruned;
  }

  async function fetchArnStatus(arn, settings) {
    const cleanArn = String(arn || '').trim().toUpperCase();
    const res = await GSTHttp.requestJson({
      hostType: 'public',
      path: `${GSTConfig.ENDPOINTS.TRACK_ARN}?arn=${encodeURIComponent(cleanArn)}`,
      method: 'GET',
      settings,
    });

    if (res.data && !Array.isArray(res.data) && res.data.errorCode) {
      const errCd = String(res.data.errorCode).trim().toUpperCase();
      const err = new Error(
        errCd === 'SWEB_10001'
          ? 'Invalid ARN or no record found on GST Portal (SWEB_10001).'
          : res.data.message || `GST Portal error (${errCd}).`
      );
      err.code = errCd;
      throw err;
    }

    const arr = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
    const item = arr[0];
    if (!item || !item.arn) {
      const err = new Error('Invalid ARN or no record found on GST Portal (SWEB_10001).');
      err.code = 'SWEB_10001';
      throw err;
    }

    const allottedGstin = item.gstin && item.gstin !== 'NA' ? String(item.gstin).trim().toUpperCase() : '';

    return {
      arn: String(item.arn).trim().toUpperCase(),
      status: String(item.sts || 'Unknown').trim(),
      appType: String(item.aplty || 'GST Application').trim(),
      arnDate: String(item.arndt || '').trim(),
      authority: String(item.aprauth || '').trim(),
      gstin: allottedGstin,
      jurisdiction: shortenJurisdiction(item.jursd || ''),
      completedStages: Array.isArray(item.arnstgdtls)
        ? item.arnstgdtls.map((s) => ({
            stageNo: Number(s.stageNo || 0),
            stageCd: String(s.stageCd || ''),
            stageValue: String(s.stageValue || ''),
          }))
        : [],
      pendingStages: Array.isArray(item.pdnStgs)
        ? item.pdnStgs.map((s) => ({
            stageNo: Number(s.stageNo || 0),
            stageCd: String(s.stageCd || ''),
            stageValue: String(s.stageValue || 'NA'),
          }))
        : [],
      lastSynced: new Date().toISOString(),
      syncError: '',
    };
  }

    // Parse "Dec 20th, 2026" or "Jan 22nd, 24th, 2027" -> { iso: "2026-12-20", display: "20/12/26" }
  function parseImpDueDate(rawDue) {
    const s = String(rawDue || '').trim();
    const m = s.match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:[^\d]*(\d{1,2})(?:st|nd|rd|th)?)?,\s*(\d{4})$/i);
    if (!m) return null;
    const monShort = m[1].toLowerCase().slice(0, 3);
    const day1 = Number(m[2]);
    const day2 = m[3] ? Number(m[3]) : null;
    const year = Number(m[4]);
    const meta = GSTConfig.MONTHS_FY.find((x) => x.short.toLowerCase() === monShort);
    if (!meta || !day1 || !year) return null;
    const iso = `${year}-${String(meta.num).padStart(2, '0')}-${String(day1).padStart(2, '0')}`;
    const short1 = `${String(day1).padStart(2, '0')}/${String(meta.num).padStart(2, '0')}/${String(year).slice(-2)}`;
    const display = day2 ? `${short1} (${String(day2).padStart(2, '0')})` : short1;
    return { iso, display };
  }

  // Parse "GSTR-3B (Nov, 2026)" or "GSTR-1 (Oct-Dec, 2026)"
  function parseImpFormLabel(formStr, qFlag) {
    const s = String(formStr || '').trim();
    let returnType = '';
    if (/^GSTR-?1\b/i.test(s)) returnType = 'GSTR1';
    else if (/^GSTR-?3B\b/i.test(s)) returnType = 'GSTR3B';
    else if (/^CMP-?08\b/i.test(s)) returnType = 'CMP08';
    else if (/^GSTR-?7\b/i.test(s)) returnType = 'GSTR7';
    else return null;

    const pMatch = s.match(/\(([^)]+)\)/);
    if (!pMatch) return null;
    const inner = pMatch[1].trim();

    // Quarterly: "Oct-Dec, 2026"
    const qMatch = inner.match(/^([A-Za-z]+)\s*-\s*([A-Za-z]+)\s*,\s*(\d{4})$/);
    if (qMatch) {
      const mStart = qMatch[1].toLowerCase().slice(0, 3);
      const calYear = Number(qMatch[3]);
      let qKey = '';
      if (mStart === 'apr') qKey = 'Q1';
      else if (mStart === 'jul') qKey = 'Q2';
      else if (mStart === 'oct') qKey = 'Q3';
      else if (mStart === 'jan') qKey = 'Q4';
      if (!qKey) return null;
      const fy = qKey === 'Q4' ? String(calYear - 1) : String(calYear);
      return { returnType, fy, periodKey: qKey, isQuarterly: true };
    }

    // Monthly: "Nov, 2026"
    const mMatch = inner.match(/^([A-Za-z]+)\s*,\s*(\d{4})$/);
    if (mMatch) {
      const monShort = mMatch[1].toLowerCase().slice(0, 3);
      const calYear = Number(mMatch[2]);
      const meta = GSTConfig.MONTHS_FY.find((x) => x.short.toLowerCase() === monShort);
      if (!meta) return null;
      const fy = meta.num >= 4 ? String(calYear) : String(calYear - 1);
      const periodKey = String(qFlag || '').toLowerCase() === 'y' ? meta.quarter : meta.key;
      return { returnType, fy, periodKey, isQuarterly: periodKey.startsWith('Q') };
    }

    return null;
  }

  // GET https://www.gst.gov.in/fomessage/impdts
  async function fetchImportantDates(settings) {
    const mode = GSTHttp.resolveEffectiveMode(settings);
    if (mode === 'demo') return [];

    const res = await GSTHttp.requestJson({
      hostType: 'www',
      path: GSTConfig.ENDPOINTS.IMP_DATES,
      method: 'GET',
      settings,
    });

    const rawData = res.data && res.data.data;
    let list = [];
    if (typeof rawData === 'string') {
      try {
        list = JSON.parse(rawData);
      } catch {
        list = [];
      }
    } else if (Array.isArray(rawData)) {
      list = rawData;
    }

    const parsed = [];
    for (const item of list) {
      if (!item || !item.f || !item.d) continue;
      const formMeta = parseImpFormLabel(item.f, item.q);
      const dateMeta = parseImpDueDate(item.d);
      if (!formMeta || !dateMeta) continue;
      parsed.push({
        returnType: formMeta.returnType,
        fy: formMeta.fy,
        periodKey: formMeta.periodKey,
        dueDate: dateMeta.iso,
        displayDate: dateMeta.display,
        formLabel: String(item.f).trim(),
        rawDue: String(item.d).trim(),
        typeGroup: String(item.t || ''),
      });
    }
    return parsed;
  }

// -------------------- AUTHENTICATED SESSION & APIS --------------------
  async function checkUserStatus(settings) {
    try {
      const res = await GSTHttp.requestJson({
        hostType: 'services',
        path: GSTConfig.ENDPOINTS.USTATUS,
        method: 'GET',
        settings,
      });
      const d = res.data;
      if (d && d.gstin && d.role === 'login') {
        return { loggedIn: true, profile: d };
      }
      return { loggedIn: false, profile: null };
    } catch {
      return { loggedIn: false, profile: null };
    }
  }

  async function authenticatePortal(username, password, captcha, settings) {
    if (global.GSTVault && typeof GSTVault.clearAuthTokenCookie === 'function') {
      await GSTVault.clearAuthTokenCookie();
    }
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.AUTHENTICATE,
      method: 'POST',
      body: {
        username: String(username || '').trim(),
        password: String(password || ''),
        captcha: String(captcha || '').trim(),
        type: 'username',
      },
      useCaptchaCookie: true,
      settings,
    });

    const d = res.data || {};
    const errCode = String(d.errorCode || '');

    if (d.message === 'auth' && !errCode) {
      const statusCheck = await checkUserStatus(settings);
      return { ok: true, status: 'SUCCESS', ustatus: statusCheck.profile };
    }

    if (errCode === 'SWEB_9000') {
      return { ok: false, status: 'INVALID_CAPTCHA', errorCode: errCode, message: 'Invalid captcha. Please try again.' };
    }

    if (errCode === 'AUTH_9033' || errCode === 'AUTH_9033_MIG') {
      return {
        ok: false,
        status: 'PASSWORD_EXPIRED',
        errorCode: errCode,
        message: 'GST Portal password has expired. Update password on the portal.',
      };
    }

    if (errCode === 'AUTH_9002' || errCode === 'SWEB_8000' || errCode === 'false' || d.errorCode === false) {
      return {
        ok: false,
        status: 'INVALID_PASSWORD',
        errorCode: errCode || 'AUTH_9002',
        message: 'Invalid username or password.',
      };
    }

    return {
      ok: false,
      status: 'AUTH_ERROR',
      errorCode: errCode,
      message: d.message || errCode || 'Portal login failed.',
    };
  }

  async function keepAliveSession(settings) {
    try {
      const res = await GSTHttp.requestJson({
        hostType: 'services',
        path: GSTConfig.ENDPOINTS.KEEPALIVE,
        method: 'GET',
        settings,
      });
      return Boolean(res.data && String(res.data.successCode) === 'true');
    } catch {
      return false;
    }
  }

  // POST https://return.gst.gov.in/returns/auth/api/returnstatus
  async function fetchAuthReturnStatus(gstin, fy, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);

    const res = await GSTHttp.requestJson({
      hostType: 'return',
      path: GSTConfig.ENDPOINTS.AUTH_RETURN_STATUS,
      method: 'POST',
      body: {
        searchBy: 'status',
        ackno: '',
        status: 'FIL',
        stdt: '',
        endt: '',
        fy: fyStr,
      },
      settings,
    });

    const list = Array.isArray(res.data) ? res.data : [];
    const normalized = [];

    for (const row of list) {
      const returnType = normalizeReturnType(row.rtntype);
      const periodKey = normalizeTaxPeriod(row.taxp);
      if (!returnType || !periodKey) continue;

      const rowFy = row.fy && String(row.fy).includes('-')
        ? String(row.fy).split('-')[0]
        : fyStr;

      normalized.push({
        id: `${cleanGstin}_${rowFy}_${returnType}_${periodKey}`,
        gstin: cleanGstin,
        fy: rowFy,
        returnType,
        periodKey,
        taxp: String(row.taxp || ''),
        dof: String(row.dof || ''),
        arn: row.arn && row.arn !== 'NA' ? String(row.arn).trim() : '',
        mof: String(row.mof || 'ONLINE'),
        status: String(row.status || 'Filed'),
        source: 'auth',
      });
    }
    return normalized;
  }

  // GET https://services.gst.gov.in/returns/auth/api/filingsnapshot
  async function fetchFilingSnapshot(gstin, settings) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.FILING_SNAPSHOT,
      method: 'GET',
      settings,
    });

    const d = res.data;
    if (!d || d.status !== 1 || !d.data) {
      throw new Error('Could not load filing snapshot.');
    }

    const byFy = {};
    const formNames = Array.isArray(d.data.formNames) ? d.data.formNames : [];

    for (const form of formNames) {
      const returnType = normalizeReturnType(form.formName);
      const retPrds = Array.isArray(form.retPrds) ? form.retPrds : [];

      for (const prd of retPrds) {
        if (String(prd.status || '').toLowerCase() !== 'applicable') continue;
        const parsed = parseMonthYearName(prd.monthYearName);
        if (!parsed) continue;

        if (!byFy[parsed.fy]) byFy[parsed.fy] = [];
        const isFiled = String(prd.filingStatus || '').toLowerCase() === 'filed';

        byFy[parsed.fy].push({
          id: `${cleanGstin}_${parsed.fy}_${returnType}_${parsed.periodKey}`,
          gstin: cleanGstin,
          fy: parsed.fy,
          returnType,
          periodKey: parsed.periodKey,
          taxp: parsed.taxp,
          dof: isFiled ? String(prd.filingDate || '') : '',
          dueDate: prd.dueDate ? parseDDMMYYYYToISO(prd.dueDate) : '',
          status: isFiled ? 'Filed' : 'To be Filed',
          source: 'snapshot',
        });
      }
    }

    return {
      currFilingPref: String(d.data.currFilingPref || ''),
      currFilingPrd: String(d.data.currFilingPrd || ''),
      byFy,
    };
  }

  // POST https://services.gst.gov.in/services/auth/profile/detail (no body)
  async function fetchAuthProfileDetail(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.AUTH_PROFILE_DETAIL,
      method: 'POST',
      settings,
    });

    const d = res.data;
    if (!d || (!d.gstin && !d.lgnm && !d.tradeNam)) {
      throw new Error('Could not load authenticated taxpayer profile.');
    }

    const contacted =
      d.contacted && typeof d.contacted === 'object'
        ? {
            name: String(d.contacted.name || '').trim(),
            mobNum: d.contacted.mobNum !== undefined && d.contacted.mobNum !== null ? String(d.contacted.mobNum).trim() : '',
            email: String(d.contacted.email || '').trim(),
          }
        : null;

    const cleanGstin = String(d.gstin || '').trim().toUpperCase();
    const tradeName = String(d.tradeNam || d.lgnm || cleanGstin).trim();
    const legalName = String(d.lgnm || d.tradeNam || '').trim();
    const nba = Array.isArray(d.nba) ? d.nba.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const mbr = Array.isArray(d.mbr) ? d.mbr.map((x) => String(x || '').trim()).filter(Boolean) : [];

    return {
      gstin: cleanGstin,
      tradeName,
      legalName,
      gstType: mapDtyToGstType(d.dty),
      status: String(d.sts || 'Active').trim(),
      activeFrom: parseDDMMYYYYToISO(d.rgdt),
      cancelledOn: /cancel/i.test(String(d.sts || 'Active')) ? parseDDMMYYYYToISO(d.cxdt || d.canclDt) : '',
      einvoice: String(d.einvoiceStatus || '').toLowerCase() === 'yes',
      constitution: String(d.ctb || '').trim(),
      address: d.pradr && d.pradr.adr ? String(d.pradr.adr).trim() : '',
      contacted,
      stj: String(d.stj || '').trim(),
      ctj: String(d.ctj || '').trim(),
      nba,
      ntcrbs: String(d.ntcrbs || '').trim(),
      mbr,
      adhrVFlag: String(d.adhrVFlag || '').trim(),
      ekycVFlag: String(d.ekycVFlag || '').trim(),
      isFieldVisitConducted: String(d.isFieldVisitConducted || '').trim(),
    };
  }

  // GET https://services.gst.gov.in/services/auth/api/dashboard/itcashldg
  async function fetchItcCashLedger(settings) {
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: GSTConfig.ENDPOINTS.ITC_CASH_LEDGER,
      method: 'GET',
      settings,
    });
    return res.data || null;
  }

  // GET https://services.gst.gov.in/services/auth/api/dashboard/aggTurnOver?fy=YYYY-YY
  async function fetchAggTurnover(fy, settings) {
    const fyNum = Number(fy);
    const fyFormatted = `${fyNum}-${String(fyNum + 1).slice(-2)}`;
    const res = await GSTHttp.requestJson({
      hostType: 'services',
      path: `${GSTConfig.ENDPOINTS.AGG_TURNOVER}?fy=${encodeURIComponent(fyFormatted)}`,
      method: 'GET',
      settings,
    });
    return res.data || null;
  }

  // Extensible Registry for future authenticated GST endpoints
  const GSTAuthRegistry = {
    profile: {
      label: 'Authenticated Taxpayer Profile',
      run: ({ settings }) => fetchAuthProfileDetail(settings),
    },
    ledger: {
      label: 'Cash & ITC Ledger',
      run: ({ settings }) => fetchItcCashLedger(settings),
    },
    turnover: {
      label: 'Aggregate Turnover',
      run: ({ fy, settings }) => fetchAggTurnover(fy, settings),
    },
    snapshot: {
      label: 'Filing Snapshot',
      run: ({ gstin, settings }) => fetchFilingSnapshot(gstin, settings),
    },
    returnstatus: {
      label: 'Filed Return ARNs',
      run: ({ gstin, fy, settings }) => fetchAuthReturnStatus(gstin, fy, settings),
    },
  };

  global.GSTApi = {
    parseDDMMYYYYToISO,
    mapDtyToGstType,
    shortenJurisdiction,
    normalizeTaxPeriod,
    fetchCaptcha,
    fetchTaxpayerDetails,
    fetchDropdownFY,
    fetchFilingPreference,
    fetchReturnStatus,
    fetchArnStatus,
    fetchImportantDates,
    checkUserStatus,
    authenticatePortal,
    keepAliveSession,
    fetchAuthReturnStatus,
    fetchAuthProfileDetail,
    fetchFilingSnapshot,
    fetchItcCashLedger,
    fetchAggTurnover,
    GSTAuthRegistry,
  };
})(window);
