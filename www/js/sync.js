(function (global) {
  'use strict';

  const state = {
    running: false,
    cancelled: false,
    total: 0,
    completed: 0,
    succeeded: 0,
    failed: 0,
    label: '',
    onProgress: null,
  };

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function notify() {
    if (typeof state.onProgress === 'function') {
      state.onProgress(Object.assign({}, state));
    }
  }

  function cancel() {
    if (state.running) {
      state.cancelled = true;
      state.label = 'Stopping after current request...';
      notify();
    }
  }

  async function syncSingleTaxpayer(taxpayer, fy, settings) {
    const gstin = taxpayer.gstin;
    const fyStr = String(fy);

    let availableFys = taxpayer.availableFys || [];
    try {
      const fys = await GSTApi.fetchDropdownFY(gstin, settings);
      if (fys.length > 0) availableFys = fys;
    } catch {
      // Non-blocking
    }

    let detectedType = taxpayer.gstType;
    const isCurrentFy = Number(fyStr) === Number(GSTConfig.getCurrentFY());
    if (taxpayer.gstType !== 'TDS') {
      try {
        const prefRes = await GSTApi.fetchFilingPreference(gstin, fyStr, settings);
        if (prefRes.isComposition) {
          await GSTDB.saveFilingPref(gstin, fyStr, { Q1: 'C', Q2: 'C', Q3: 'C', Q4: 'C' });
          if (isCurrentFy) detectedType = 'COMPOSITION';
        } else if (prefRes.prefs && Object.keys(prefRes.prefs).length > 0) {
          await GSTDB.saveFilingPref(gstin, fyStr, prefRes.prefs);
          if (isCurrentFy) detectedType = 'REGULAR';
        }
      } catch {
        // Keep existing cached preference
      }
    }

    const mode = GSTHttp.resolveEffectiveMode(settings);
    if (mode !== 'demo') {
      const records = await GSTApi.fetchReturnStatus(gstin, fyStr, settings);
      await GSTDB.mergeReturnsForFY(gstin, fyStr, records, { pruneMissingFiled: false });
    }

    await GSTDB.upsertTaxpayer({
      gstin,
      gstType: detectedType,
      availableFys,
      lastSynced: new Date().toISOString(),
      syncError: '',
    });
  }

  // Runs authenticated portal APIs once logged in for this GSTIN
  async function syncAuthenticatedClientData(taxpayer, fy, settings) {
    const gstin = taxpayer.gstin;
    const fyStr = String(fy);
    const snapshotPatch = {};
    const tpPatch = {
      gstin,
      credStatus: 'SAVED',
      lastAuthSync: new Date().toISOString(),
      lastSynced: new Date().toISOString(),
      syncError: '',
    };

    // 0. Authenticated Profile Detail -> pulls tradeNam, lgnm, rgdt, ctb, address & contacted
    try {
      const prof = await GSTApi.fetchAuthProfileDetail(settings);
      if (prof && (!prof.gstin || prof.gstin === gstin)) {
        tpPatch.tradeName = prof.tradeName;
        tpPatch.legalName = prof.legalName;
        tpPatch.gstType = prof.gstType;
        tpPatch.status = prof.status;
        if (prof.activeFrom) tpPatch.activeFrom = prof.activeFrom;
        tpPatch.cancelledOn = prof.cancelledOn;
        tpPatch.einvoice = prof.einvoice;
        if (prof.constitution) tpPatch.constitution = prof.constitution;
        if (prof.address) tpPatch.address = prof.address;
        if (prof.contacted) tpPatch.contacted = prof.contacted;
        if (prof.stj) tpPatch.stj = prof.stj;
        if (prof.ctj) tpPatch.ctj = prof.ctj;
        if (Array.isArray(prof.nba)) tpPatch.nba = prof.nba;
        if (prof.ntcrbs) tpPatch.ntcrbs = prof.ntcrbs;
        if (Array.isArray(prof.mbr)) tpPatch.mbr = prof.mbr;
        if (prof.adhrVFlag) tpPatch.adhrVFlag = prof.adhrVFlag;
        if (prof.ekycVFlag) tpPatch.ekycVFlag = prof.ekycVFlag;
        if (prof.isFieldVisitConducted) tpPatch.isFieldVisitConducted = prof.isFieldVisitConducted;
      }
    } catch (err) {
      console.warn('Auth profile/detail skipped:', err.message);
    }

    // 1. Authenticated returnstatus (FIL) -> pulls filing ARN & mof
    try {
      const authReturns = await GSTApi.fetchAuthReturnStatus(gstin, fyStr, settings);
      if (authReturns.length > 0) {
        await GSTDB.mergeReturnsForFY(gstin, fyStr, authReturns, { pruneMissingFiled: true });
      }
    } catch (err) {
      console.warn('Auth returnstatus skipped:', err.message);
    }

    // 2. Filing Snapshot -> pulls To-be-Filed dueDate & currFilingPref
    try {
      const snap = await GSTApi.fetchFilingSnapshot(gstin, settings);
      tpPatch.currFilingPref = snap.currFilingPref;
      tpPatch.currFilingPrd = snap.currFilingPrd;
      snapshotPatch.snapshot = {
        currFilingPref: snap.currFilingPref,
        currFilingPrd: snap.currFilingPrd,
      };
      for (const [snapFy, rows] of Object.entries(snap.byFy)) {
        await GSTDB.mergeReturnsForFY(gstin, snapFy, rows, { pruneMissingFiled: false });
      }
    } catch (err) {
      console.warn('Auth filingsnapshot skipped:', err.message);
    }

    // 3. Cash & ITC Ledger Balances (Free auto-fetch on portal login/sync)
    try {
      const ledger = await GSTApi.fetchItcCashLedger(settings);
      if (ledger) snapshotPatch.ledger = ledger;
    } catch (err) {
      console.warn('Auth itcashldg skipped:', err.message);
    }
    if (global.GSTPremiumApi) {
      try {
        if (typeof GSTPremiumApi.fetchCashBalance === 'function') {
          const cashBal = await GSTPremiumApi.fetchCashBalance(settings);
          if (cashBal) snapshotPatch.cashBalance = cashBal;
        }
      } catch (err) {
        console.warn('Auth cashbalance skipped:', err.message);
      }
      try {
        if (typeof GSTPremiumApi.fetchCreditBalance === 'function') {
          const itcBal = await GSTPremiumApi.fetchCreditBalance(settings);
          if (itcBal) snapshotPatch.itcBalance = itcBal;
        }
      } catch (err) {
        console.warn('Auth itcbalance skipped:', err.message);
      }
      try {
        if (typeof GSTPremiumApi.fetchRcmClosingBalance === 'function') {
          const rcmBal = await GSTPremiumApi.fetchRcmClosingBalance(settings);
          if (rcmBal) snapshotPatch.rcmBalance = rcmBal;
        }
      } catch (err) {
        console.warn('Auth rcmbalance skipped:', err.message);
      }
    }

    // 4. Aggregate Turnover
    try {
      const turnover = await GSTApi.fetchAggTurnover(fyStr, settings);
      if (turnover) {
        snapshotPatch.turnover = turnover;
        snapshotPatch.turnoverFy = fyStr;
      }
    } catch (err) {
      console.warn('Auth aggTurnOver skipped:', err.message);
    }

    await GSTDB.saveAuthSnapshot(gstin, snapshotPatch);
    await GSTDB.upsertTaxpayer(tpPatch);
  }

  async function syncSingleArn(arnRecord, settings) {
    try {
      const fresh = await GSTApi.fetchArnStatus(arnRecord.arn, settings);
      await GSTDB.upsertArn(Object.assign({}, fresh, { invalidArn: false }));
      return fresh;
    } catch (err) {
      const isInvalid = err.code === 'SWEB_10001' || String(err.message || '').includes('SWEB_10001');
      await GSTDB.upsertArn({
        arn: arnRecord.arn,
        invalidArn: isInvalid,
        syncError: err.isTimeout
          ? 'Portal timeout — tap retry'
          : isInvalid
          ? 'Invalid ARN — No record found (SWEB_10001)'
          : (err.message || 'Sync failed'),
      });
      throw err;
    }
  }

  async function syncTaxpayersBatch(taxpayers, fy, settings, onProgress) {
    if (state.running) throw new Error('A sync job is already running.');
    if (!taxpayers.length) return { succeeded: 0, failed: 0, cancelled: false };

    state.running = true;
    state.cancelled = false;
    state.total = taxpayers.length;
    state.completed = 0;
    state.succeeded = 0;
    state.failed = 0;
    state.onProgress = onProgress;

    const delay = Math.max(250, Number(settings.batchDelayMs || 650));

    try {
      for (let i = 0; i < taxpayers.length; i++) {
        if (state.cancelled) break;
        const tp = taxpayers[i];
        state.label = `Syncing ${tp.alias || tp.tradeName || tp.gstin} (${i + 1}/${taxpayers.length})`;
        notify();
        try {
          await syncSingleTaxpayer(tp, fy, settings);
          state.succeeded++;
        } catch (err) {
          state.failed++;
          await GSTDB.upsertTaxpayer({
            gstin: tp.gstin,
            syncError: err.message || 'Sync failed',
          });
        }
        state.completed++;
        notify();
        if (i < taxpayers.length - 1 && !state.cancelled) {
          await sleep(delay);
        }
      }
    } finally {
      const result = {
        succeeded: state.succeeded,
        failed: state.failed,
        cancelled: state.cancelled,
      };
      state.running = false;
      state.cancelled = false;
      state.label = '';
      notify();
      return result;
    }
  }

  async function syncArnsBatch(arns, settings, onProgress, options = {}) {
    if (state.running) throw new Error('A sync job is already running.');
    const ignoreTerminal = options.ignoreTerminal !== false;
    const queue = ignoreTerminal ? arns.filter((a) => !GSTEngine.isArnTerminal(a)) : arns;
    const skipped = arns.length - queue.length;

    if (!queue.length) {
      return { succeeded: 0, failed: 0, skipped, cancelled: false };
    }

    state.running = true;
    state.cancelled = false;
    state.total = queue.length;
    state.completed = 0;
    state.succeeded = 0;
    state.failed = 0;
    state.onProgress = onProgress;

    const delay = Math.max(400, Number(settings.batchDelayMs || 650));

    try {
      for (let i = 0; i < queue.length; i++) {
        if (state.cancelled) break;
        const rec = queue[i];
        state.label = `Tracking ARN ${rec.arn} (${i + 1}/${queue.length})`;
        notify();
        try {
          await syncSingleArn(rec, settings);
          state.succeeded++;
        } catch {
          state.failed++;
        }
        state.completed++;
        notify();
        if (i < queue.length - 1 && !state.cancelled) {
          await sleep(delay);
        }
      }
    } finally {
      const result = {
        succeeded: state.succeeded,
        failed: state.failed,
        skipped,
        cancelled: state.cancelled,
      };
      state.running = false;
      state.cancelled = false;
      state.label = '';
      notify();
      return result;
    }
  }

  global.GSTSync = {
    state,
    cancel,
    syncSingleTaxpayer,
    syncAuthenticatedClientData,
    syncSingleArn,
    syncTaxpayersBatch,
    syncArnsBatch,
  };
})(window);
