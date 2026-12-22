(function (global) {
  'use strict';

  const MONTHS_FY = [
    { key: '04', num: 4, name: 'April', short: 'Apr', quarter: 'Q1', qRange: 'Apr-Jun', qEndMonth: '06' },
    { key: '05', num: 5, name: 'May', short: 'May', quarter: 'Q1', qRange: 'Apr-Jun', qEndMonth: '06' },
    { key: '06', num: 6, name: 'June', short: 'Jun', quarter: 'Q1', qRange: 'Apr-Jun', qEndMonth: '06' },
    { key: '07', num: 7, name: 'July', short: 'Jul', quarter: 'Q2', qRange: 'Jul-Sep', qEndMonth: '09' },
    { key: '08', num: 8, name: 'August', short: 'Aug', quarter: 'Q2', qRange: 'Jul-Sep', qEndMonth: '09' },
    { key: '09', num: 9, name: 'September', short: 'Sep', quarter: 'Q2', qRange: 'Jul-Sep', qEndMonth: '09' },
    { key: '10', num: 10, name: 'October', short: 'Oct', quarter: 'Q3', qRange: 'Oct-Dec', qEndMonth: '12' },
    { key: '11', num: 11, name: 'November', short: 'Nov', quarter: 'Q3', qRange: 'Oct-Dec', qEndMonth: '12' },
    { key: '12', num: 12, name: 'December', short: 'Dec', quarter: 'Q3', qRange: 'Oct-Dec', qEndMonth: '12' },
    { key: '01', num: 1, name: 'January', short: 'Jan', quarter: 'Q4', qRange: 'Jan-Mar', qEndMonth: '03' },
    { key: '02', num: 2, name: 'February', short: 'Feb', quarter: 'Q4', qRange: 'Jan-Mar', qEndMonth: '03' },
    { key: '03', num: 3, name: 'March', short: 'Mar', quarter: 'Q4', qRange: 'Jan-Mar', qEndMonth: '03' },
  ];

  const QUARTERS = [
    { key: 'Q1', label: 'Q1 (Apr-Jun)', range: 'Apr-Jun', startMonth: 4, endMonth: 6, endMonthKey: '06' },
    { key: 'Q2', label: 'Q2 (Jul-Sep)', range: 'Jul-Sep', startMonth: 7, endMonth: 9, endMonthKey: '09' },
    { key: 'Q3', label: 'Q3 (Oct-Dec)', range: 'Oct-Dec', startMonth: 10, endMonth: 12, endMonthKey: '12' },
    { key: 'Q4', label: 'Q4 (Jan-Mar)', range: 'Jan-Mar', startMonth: 1, endMonth: 3, endMonthKey: '03' },
  ];

  const ARN_STAGE_MAP = {
    NR_SUB: 'Application Submitted',
    NR_CLR: 'Pending for Clarification (REG-03)',
    NR_RSB: 'Clarification Submitted (REG-04)',
    NR_ARS: 'Clarification Filed — Under Review',
    NR_PFO: 'Pending for Order',
    NR_OAR: 'Order Issued (Approved / Rejected)',
    NR_APR: 'Approved & GSTIN Allotted',
    NR_RJT: 'Application Rejected',
    AM_SUB: 'Amendment Submitted',
    AM_CLR: 'Amendment Clarification Sought',
    AM_APR: 'Amendment Approved',
    AM_RJT: 'Amendment Rejected',
    CN_SUB: 'Cancellation Application Submitted',
    CN_CLR: 'Cancellation Clarification Sought',
    CN_APR: 'Registration Cancelled',
    CN_RJT: 'Cancellation Rejected',
    RV_SUB: 'Revocation Submitted',
    RV_APR: 'Revocation Approved',
    RF_SUB: 'Refund Application Submitted',
    RF_APR: 'Refund Sanctioned',
  };

  // PAN-based GSTINs (Regular/Composition/PAN-TDS) & TAN-based TDS GSTINs (e.g. 29ABCD00000E1Z5)
  const GSTIN_REGEX = /^[0-9]{2}([A-Z]{5}[0-9]{4}|[A-Z]{4}[0-9]{5})[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$/;
  const ARN_REGEX = /^[A-Z]{2}[0-9]{12}[A-Z0-9]{1}$/;

  function getCurrentFY() {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    return m >= 4 ? y : y - 1;
  }

  function getDefaultPeriod() {
    const now = new Date();
    let m = now.getMonth();
    let y = now.getFullYear();
    if (m === 0) {
      m = 12;
      y -= 1;
    }
    const fy = m >= 4 ? y : y - 1;
    const monthKey = String(m).padStart(2, '0');
    return { fy: String(fy), monthKey };
  }

  function getFYOptions() {
    const curr = getCurrentFY();
    const list = [];
    for (let y = curr; y >= curr - 4; y--) {
      list.push({ value: String(y), label: `${y}-${String(y + 1).slice(-2)}`, full: `${y}-${y + 1}` });
    }
    return list;
  }

  const DEFAULT_SETTINGS = {
    transportMode: 'auto',
    proxyBaseUrl: 'http://127.0.0.1:8787',
    batchDelayMs: 650,
    autoSyncOnAdd: true,
    devUnlocked: false,
    reminderSnoozedUntil: 0,
    cachedImpdts: [],
    autoCheckUpdates: true,
    lastUpdateCheck: 0,
    autoBackupMode: 'off',
    lastAutoBackupAt: 0,
    phoneBackupFolderName: '',
    themeMode: 'system',
    cardDensity: 'compact',
    autoHideFilters: false,
    vaultPinConfigured: false,
    dueNotifyEnabled: false,
    dueNotifyTime: '09:30',
    defaultNotifyReturns: ['GSTR1', 'GSTR3B'],
    bgSyncHours: 24,
    lastFullAutoSyncAt: 0,
  };

  global.GSTConfig = {
    APP_VERSION: '2.0.20',
    GITHUB_REPO: 'expertca/GSTPulse',
    ENDPOINTS: {
      WWW_BASE: 'https://www.gst.gov.in',
      SERVICES_BASE: 'https://services.gst.gov.in',
      PUBLIC_BASE: 'https://publicservices.gst.gov.in',
      RETURN_BASE: 'https://return.gst.gov.in',
      PAYMENT_BASE: 'https://payment.gst.gov.in',
      GSTR2B_BASE: 'https://gstr2b.gst.gov.in',
      CAPTCHA: '/services/captcha',
      TAXPAYER_DETAILS: '/services/api/search/taxpayerDetails',
      FILING_PREF: '/services/api/search/taxpayerProfileDetails',
      DROPDOWN_FY: '/services/api/dropdownfinyear',
      RETURN_DETAILS: '/services/api/search/taxpayerReturnDetails',
      TRACK_ARN: '/publicservices/trackarn',
      IMP_DATES: '/fomessage/impdts',
      // Authenticated GST Portal Endpoints
      AUTHENTICATE: '/services/authenticate',
      USTATUS: '/services/api/ustatus',
      AUTH_PROFILE_DETAIL: '/services/auth/profile/detail',
      KEEPALIVE: '/services/auth/api/keepalive',
      FILING_SNAPSHOT: '/returns/auth/api/filingsnapshot',
      AUTH_RETURN_STATUS: '/returns/auth/api/returnstatus',
      ITC_CASH_LEDGER: '/services/auth/api/dashboard/itcashldg',
      AGG_TURNOVER: '/services/auth/api/dashboard/aggTurnOver',
      RCM_CLS_BAL: '/returns/auth/internalapi/getRcmAvl',
      RCM_DETAILS: '/returns/auth/internalapi/getRcmDetls',
      GSTR7_SUMMARY: '/returns2/auth/api/gstr7/summary',
      RETURNS_DROPDOWN: '/returns/auth/api/dropdown',
      ROLE_STATUS: '/returns/auth/api/rolestatus',
      GSTR3B_SUMMARY: '/returns/auth/api/gstr3b/summary',
      GSTR1_OFFLINE_GEN: '/returns/auth/api/offline/download/generate',
      GSTR1_OFFLINE_URL: '/returns/auth/api/offline/download/url',
      PORTAL_DASHBOARD: 'https://www.gst.gov.in/',
      PORTAL_CHANGE_PASS: 'https://www.gst.gov.in/',
    },
    PORTAL_CONSTANTS: {
      // GSTN Portal Live Dates & Effective Thresholds
      gstStartTime: '2017-07-01',
      minImportInvoiceDate: '2016-04-01',
      gstr1HsnChangeTime: '2021-05-01',
      gstr3BEcomApplicableTime: '2022-07-01',
      gstr3BItcHeadChangeTime: '2022-08-01',
      SETL_1_06_STRT_PRD: '082022',
      RTN_REV_RCLM_LIVEDT_MD: '2023-08-31|W|082023|2023-08-01',
      reversalReclaimLedgerStartDate: '2023-08-31',
      RTN_RCM_LIVEDT_MD: '2024-08-24|W|082024|2024-08-01',
      b2clThresholdChange: '2024-08-01',
      GSTR7_SEQ_INFO_START_DATE: '102024',
      IMS_LIVE_DT: '102024',
      imsStartTime: '2024-10-01',
      IMSDASH_LIVE_DT: '2024-10-15',
      RTN_REV_RCLM_OB_DETL: '2024-10-31|2024-11-30|3',
      RTN_RCM_OB_DETL: '2024-10-31|2024-11-30|15',
      gstr8PosApplicableTime: '2025-04-01',
      gstr1HsnChangeTimeRev3: '2025-05-01',
      ENBL_TDS_INV: '202509',
      gstr7DocLevelApplicableTime: '2025-09-01',
      CMP08_NEW_ROWS_PRD: '102026',
      _pdfOutEcoTaxHeadEnable: 'N',
      // Transaction Codes & Statutory Thresholds
      FcmTransactionCode: 30002,
      RcmTransactionCode: 30003,
      b2clThresholdHigh: 250000,
      b2clThresholdLow: 100000,
      standardTdsRate: '2',
      gstStandardTaxRates: ['0', '0.1', '0.25', '1', '1.5', '3', '5', '6', '7.5', '12', '18', '28', '40'],
      gstStandardLevyRates: ['0', '1', '2', '5', '6'],
    },
    getConstant(key, fallback = '') {
      const pc = (global.GSTConfig && global.GSTConfig.PORTAL_CONSTANTS) || {};
      return Object.prototype.hasOwnProperty.call(pc, key) ? pc[key] : fallback;
    },
    MONTHS_FY,
    QUARTERS,
    ARN_STAGE_MAP,
    GSTIN_REGEX,
    ARN_REGEX,
    DEFAULT_SETTINGS,
    getCurrentFY,
    getDefaultPeriod,
    getFYOptions,
  };
  global.GSTConfig.SERVER_URLS = global.GSTConfig.PORTAL_CONSTANTS;
})(window);
