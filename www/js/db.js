(function (global) {
  'use strict';

  const db = new Dexie('GSTPulseDB_v1');

  db.version(1).stores({
    taxpayers: 'gstin, gstType, status, tradeName, updatedAt',
    filingPrefs: 'id, gstin, fy',
    returns: 'id, gstin, fy, [gstin+fy], returnType, periodKey',
    arns: 'arn, status, arnDate, lastSynced, updatedAt',
    settings: 'key',
  });

  db.version(2).stores({
    taxpayers: 'gstin, gstType, status, tradeName, updatedAt',
    filingPrefs: 'id, gstin, fy',
    returns: 'id, gstin, fy, [gstin+fy], returnType, periodKey',
    arns: 'arn, status, arnDate, lastSynced, updatedAt',
    settings: 'key',
  });

  db.version(3).stores({
    taxpayers: 'gstin, gstType, status, tradeName, updatedAt',
    filingPrefs: 'id, gstin, fy',
    returns: 'id, gstin, fy, [gstin+fy], returnType, periodKey',
    arns: 'arn, status, arnDate, lastSynced, updatedAt',
    authSnapshots: 'gstin, updatedAt',
    settings: 'key',
  });

  db.version(4).stores({
    taxpayers: 'gstin, gstType, status, tradeName, updatedAt',
    filingPrefs: 'id, gstin, fy',
    returns: 'id, gstin, fy, [gstin+fy], returnType, periodKey',
    arns: 'arn, status, arnDate, lastSynced, updatedAt',
    authSnapshots: 'gstin, updatedAt',
    returnPayloads: 'id, gstin, fy, [gstin+fy], returnType, periodKey, savedAt',
    challans: 'id, gstin, fy, [gstin+fy], cpin, pymntDt',
    ledgerStatements: 'id, gstin, fy, [gstin+fy], type, updatedAt',
    settings: 'key',
  });

  db.version(5).stores({
    taxpayers: 'gstin, gstType, status, tradeName, updatedAt',
    filingPrefs: 'id, gstin, fy',
    returns: 'id, gstin, fy, [gstin+fy], returnType, periodKey',
    arns: 'arn, status, arnDate, lastSynced, updatedAt',
    authSnapshots: 'gstin, updatedAt',
    returnPayloads: 'id, gstin, fy, [gstin+fy], returnType, periodKey, savedAt',
    returnData: 'id, gstin, fy, [gstin+fy], returnType, periodKey, updatedAt',
    challans: 'id, gstin, fy, [gstin+fy], cpin, pymntDt',
    ledgerStatements: 'id, gstin, fy, [gstin+fy], type, updatedAt',
    settings: 'key',
  });

  async function getSettings() {
    const rows = await db.settings.toArray();
    const map = Object.assign({}, GSTConfig.DEFAULT_SETTINGS);
    for (const r of rows) {
      map[r.key] = r.value;
    }
    return map;
  }

  async function saveSetting(key, value) {
    await db.settings.put({ key, value });
  }

  async function saveSettings(partial) {
    const items = Object.entries(partial).map(([key, value]) => ({ key, value }));
    await db.settings.bulkPut(items);
  }

  async function upsertTaxpayer(tp) {
    const existing = await db.taxpayers.get(tp.gstin);
    const base = Object.assign(
      {
        gstin: tp.gstin,
        tradeName: '',
        legalName: '',
        alias: '',
        gstType: 'REGULAR',
        status: 'Active',
        activeFrom: '',
        cancelledOn: '',
        einvoice: false,
        constitution: '',
        address: '',
        contacted: null,
        whatsapp: '',
        emailMaster: '',
        stj: '',
        ctj: '',
        nba: [],
        ntcrbs: '',
        mbr: [],
        adhrVFlag: '',
        ekycVFlag: '',
        isFieldVisitConducted: '',
        notifyReturns: null,
        availableFys: [],
        portalUsername: '',
        credStatus: 'NONE', // NONE | SAVED | WRONG_PASSWORD | EXPIRED
        currFilingPref: '',
        currFilingPrd: '',
        lastSynced: null,
        lastAuthSync: null,
        syncError: '',
      },
      existing || {}
    );

    for (const [k, v] of Object.entries(tp)) {
      if (v !== undefined) {
        base[k] = v;
      }
    }

    if (!base.tradeName) {
      base.tradeName = base.legalName || base.gstin;
    }
    base.updatedAt = new Date().toISOString();

    await db.taxpayers.put(base);
    return base;
  }

  async function deleteTaxpayer(gstin) {
    await db.transaction(
      'rw',
      [db.taxpayers, db.filingPrefs, db.returns, db.authSnapshots, db.returnPayloads, db.returnData, db.challans, db.ledgerStatements],
      async () => {
        await db.taxpayers.delete(gstin);
        await db.filingPrefs.where('gstin').equals(gstin).delete();
        await db.returns.where('gstin').equals(gstin).delete();
        await db.authSnapshots.delete(gstin);
        await db.returnPayloads.where('gstin').equals(gstin).delete();
        await db.returnData.where('gstin').equals(gstin).delete();
        await db.challans.where('gstin').equals(gstin).delete();
        await db.ledgerStatements.where('gstin').equals(gstin).delete();
      }
    );
    if (global.GSTVault) {
      await GSTVault.removePassword(gstin);
      if (typeof GSTVault.clearSessionToken === 'function') {
        await GSTVault.clearSessionToken(gstin);
      }
    }
  }

  async function clearClientSpecificData(gstin, options = {}) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!cleanGstin) return;

    await db.transaction(
      'rw',
      [db.taxpayers, db.filingPrefs, db.returns, db.authSnapshots, db.returnPayloads, db.returnData, db.challans, db.ledgerStatements],
      async () => {
        if (options.returns) {
          await db.returns.where('gstin').equals(cleanGstin).delete();
        }
        if (options.returnPayloads) {
          await db.returnPayloads.where('gstin').equals(cleanGstin).delete();
        }
        if (options.returnData) {
          await db.returnData.where('gstin').equals(cleanGstin).delete();
        }
        if (options.authSnapshots) {
          await db.authSnapshots.delete(cleanGstin);
        }
        if (options.ledgerStatements) {
          await db.ledgerStatements.where('gstin').equals(cleanGstin).delete();
        }
        if (options.challans) {
          await db.challans.where('gstin').equals(cleanGstin).delete();
        }
        if (options.filingPrefs) {
          await db.filingPrefs.where('gstin').equals(cleanGstin).delete();
        }
        if (options.credentials) {
          const existing = await db.taxpayers.get(cleanGstin);
          if (existing) {
            existing.portalUsername = '';
            existing.credStatus = 'NONE';
            existing.lastAuthSync = null;
            existing.updatedAt = new Date().toISOString();
            await db.taxpayers.put(existing);
          }
        }
      }
    );

    if (options.credentials && global.GSTVault) {
      await GSTVault.removePassword(cleanGstin);
      if (typeof GSTVault.clearSessionToken === 'function') {
        await GSTVault.clearSessionToken(cleanGstin);
      }
    }
  }

  async function saveFilingPref(gstin, fy, prefsObj) {
    const id = `${gstin}_${fy}`;
    await db.filingPrefs.put({
      id,
      gstin,
      fy: String(fy),
      prefs: prefsObj,
      updatedAt: new Date().toISOString(),
    });
  }

  async function getFilingPrefsForFY(fy) {
    const rows = await db.filingPrefs.where('fy').equals(String(fy)).toArray();
    const map = {};
    for (const r of rows) map[r.gstin] = r.prefs || {};
    return map;
  }

  const SOURCE_RANK = { auth: 3, snapshot: 2, public: 1 };

  // Non-destructive merge: preserves auth-verified status, dof, ARN & mof over public API syncs
  async function mergeReturnsForFY(gstin, fy, normalizedRecords, options = {}) {
    const fyStr = String(fy);
    const pruneMissingFiled = Boolean(options.pruneMissingFiled);

    await db.transaction('rw', db.returns, async () => {
      const existingRows = await db.returns.where('[gstin+fy]').equals([gstin, fyStr]).toArray();
      const existingMap = {};
      for (const ex of existingRows) {
        existingMap[ex.id] = ex;
      }

      const incomingIds = new Set();
      const toPut = [];

      for (const rec of normalizedRecords) {
        incomingIds.add(rec.id);
        const prev = existingMap[rec.id] || null;
        const prevRank = prev ? (SOURCE_RANK[prev.source] || 1) : 0;
        const incSource = rec.source || 'public';
        const incRank = SOURCE_RANK[incSource] || 1;
        const preserveAuth = Boolean(prev && prevRank > incRank && String(prev.status || '').toLowerCase() === 'filed');

        const cleanArn = (prev && prev.arn && prev.arn !== 'NA' && preserveAuth)
          ? prev.arn
          : (rec.arn && rec.arn !== 'NA' ? rec.arn : ((prev && prev.arn) || ''));
        const cleanMof = preserveAuth ? (prev.mof || rec.mof || '') : (rec.mof || (prev && prev.mof) || '');
        const cleanDof = preserveAuth ? (prev.dof || rec.dof || '') : (rec.dof || (prev && prev.dof) || '');
        const cleanDue = rec.dueDate || (prev && prev.dueDate) || '';

        toPut.push({
          id: rec.id,
          gstin,
          fy: fyStr,
          returnType: rec.returnType,
          periodKey: rec.periodKey,
          taxp: rec.taxp || (prev && prev.taxp) || '',
          dof: cleanDof,
          dueDate: cleanDue,
          arn: cleanArn,
          mof: cleanMof,
          status: preserveAuth ? prev.status : (rec.status || (prev && prev.status) || 'Filed'),
          source: preserveAuth ? prev.source : (incSource || (prev && prev.source) || 'public'),
        });
      }

      if (pruneMissingFiled) {
        const staleIds = existingRows
          .filter((r) => !incomingIds.has(r.id) && String(r.status || '').toLowerCase() === 'filed')
          .map((r) => r.id);
        if (staleIds.length) {
          await db.returns.bulkDelete(staleIds);
        }
      }

      if (toPut.length > 0) {
        await db.returns.bulkPut(toPut);
      }
    });
  }

  async function getReturnsForFY(fy) {
    return db.returns.where('fy').equals(String(fy)).toArray();
  }

  async function getReturnsByGstin(gstin, fy) {
    if (fy) {
      return db.returns.where('[gstin+fy]').equals([gstin, String(fy)]).toArray();
    }
    return db.returns.where('gstin').equals(gstin).toArray();
  }

  async function saveAuthSnapshot(gstin, partialData) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const existing = (await db.authSnapshots.get(cleanGstin)) || { gstin: cleanGstin };
    const next = Object.assign({}, existing, partialData, {
      gstin: cleanGstin,
      updatedAt: new Date().toISOString(),
    });
    // Ledger balance is strictly a single current-balance object per GSTIN (never duplicated)
    if (
      partialData &&
      (partialData.ledger || partialData.cashBalance || partialData.itcBalance || partialData.rcmBalance)
    ) {
      next.ledgerSyncedAt = new Date().toISOString();
    }
    if (partialData && partialData.ledger && typeof partialData.ledger === 'object') {
      next.ledger = Object.assign({}, partialData.ledger, {
        syncedAt: new Date().toISOString(),
      });
    }
    if (partialData && partialData.turnover && partialData.turnoverFy) {
      next.turnoverByFy = Object.assign({}, existing.turnoverByFy || {}, {
        [String(partialData.turnoverFy)]: partialData.turnover,
      });
    }
    await db.authSnapshots.put(next);
    return next;
  }

  async function getAuthSnapshot(gstin) {
    return db.authSnapshots.get(gstin);
  }

  // ------------------ OFFLINE PDF API CACHE, CHALLANS & LEDGERS ------------------
  function returnPayloadId(gstin, fy, returnType, periodKey) {
    return `${String(gstin).toUpperCase()}_${String(fy)}_${String(returnType).toUpperCase()}_${String(periodKey).toUpperCase()}`;
  }

  async function saveReturnPayload(gstin, fy, returnType, periodKey, bundle) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);
    const rt = String(returnType || '').toUpperCase();
    const pk = String(periodKey || '').toUpperCase();
    const id = returnPayloadId(cleanGstin, fyStr, rt, pk);
    await db.returnPayloads.put({
      id,
      gstin: cleanGstin,
      fy: fyStr,
      returnType: rt,
      periodKey: pk,
      bundle,
      savedAt: new Date().toISOString(),
    });
  }

  async function getReturnPayload(gstin, fy, returnType, periodKey) {
    const id = returnPayloadId(gstin, fy, returnType, periodKey);
    const row = await db.returnPayloads.get(id);
    return row ? row.bundle : null;
  }

  async function getCachedPayloadKeysForFY(gstin, fy) {
    const rows = await db.returnPayloads
      .where('[gstin+fy]')
      .equals([String(gstin || '').toUpperCase(), String(fy)])
      .toArray();
    const set = new Set();
    for (const r of rows) {
      set.add(`${r.returnType}_${r.periodKey}`);
    }
    return set;
  }

  // ------------------ STRUCTURED RETURN DATA (GSTR-3B PULL, GSTR-1 JSON META, DROPDOWN) ------------------
  function returnDataId(gstin, fy, returnType, periodKey) {
    return `${String(gstin).toUpperCase()}_${String(fy)}_${String(returnType).toUpperCase()}_${String(periodKey).toUpperCase()}`;
  }

  async function saveReturnData(gstin, fy, returnType, periodKey, data) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy || 'ALL');
    const rt = String(returnType || '').toUpperCase();
    const pk = String(periodKey || 'ALL').toUpperCase();
    const id = returnDataId(cleanGstin, fyStr, rt, pk);
    await db.returnData.put({
      id,
      gstin: cleanGstin,
      fy: fyStr,
      returnType: rt,
      periodKey: pk,
      data,
      updatedAt: new Date().toISOString(),
    });
  }

  async function getReturnData(gstin, fy, returnType, periodKey) {
    const id = returnDataId(gstin, fy, returnType, periodKey);
    const row = await db.returnData.get(id);
    return row ? row.data : null;
  }

  async function getReturnDataForFY(gstin, fy, returnType) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy || 'ALL');
    const rt = String(returnType || '').toUpperCase();
    const rows = await db.returnData
      .where('[gstin+fy]')
      .equals([cleanGstin, fyStr])
      .toArray();
    const map = {};
    for (const r of rows) {
      if (!rt || r.returnType === rt) {
        map[r.periodKey] = r;
      }
    }
    return map;
  }

  async function getAllReturnDataByType(gstin, returnType) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const rt = String(returnType || '').toUpperCase();
    const rows = await db.returnData.where('gstin').equals(cleanGstin).toArray();
    const out = {};
    for (const r of rows) {
      if (r.returnType === rt) {
        out[`${r.fy}_${r.periodKey}`] = r;
      }
    }
    return out;
  }

  async function upsertChallans(gstin, fy, list) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);
    if (!Array.isArray(list) || list.length === 0) return;
    await db.transaction('rw', db.challans, async () => {
      for (const item of list) {
        if (!item || !item.cpin) continue;
        const cpin = String(item.cpin).trim();
        const id = `${cleanGstin}_${fyStr}_${cpin}`;
        const prev = await db.challans.get(id);
        await db.challans.put(
          Object.assign({}, prev || {}, item, {
            id,
            gstin: cleanGstin,
            fy: fyStr,
            cpin,
            pymntDt: item.payment_dt || item.pymnt_dt || item.chln_cre_dt || (prev && prev.pymntDt) || '',
            updatedAt: new Date().toISOString(),
          })
        );
      }
    });
  }

  async function getChallansForFY(gstin, fy) {
    const rows = await db.challans
      .where('[gstin+fy]')
      .equals([String(gstin || '').toUpperCase(), String(fy)])
      .toArray();
    return rows.sort((a, b) => String(b.cpin).localeCompare(String(a.cpin)));
  }

  async function saveChallanReceipt(gstin, fy, cpin, receiptData) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);
    const cleanCpin = String(cpin).trim();
    const id = `${cleanGstin}_${fyStr}_${cleanCpin}`;
    const prev = (await db.challans.get(id)) || { id, gstin: cleanGstin, fy: fyStr, cpin: cleanCpin };
    await db.challans.put(
      Object.assign({}, prev, {
        receiptData,
        updatedAt: new Date().toISOString(),
      })
    );
  }

  async function saveLedgerStatement(gstin, fy, type, payload) {
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    const fyStr = String(fy);
    const cleanType = String(type || 'cash').toLowerCase();
    const id = `${cleanGstin}_${fyStr}_${cleanType}`;
    const stampedPayload =
      payload && typeof payload === 'object'
        ? Object.assign({}, payload, { stmtSchemaVer: 2 })
        : payload;
    await db.ledgerStatements.put({
      id,
      gstin: cleanGstin,
      fy: fyStr,
      type: cleanType,
      payload: stampedPayload,
      updatedAt: new Date().toISOString(),
    });
  }

  async function getLedgerStatement(gstin, fy, type) {
    const id = `${String(gstin || '').toUpperCase()}_${String(fy)}_${String(type || 'cash').toLowerCase()}`;
    const row = await db.ledgerStatements.get(id);
    return row ? row.payload : null;
  }



  async function upsertArn(record) {
    const existing = await db.arns.get(record.arn);
    const merged = Object.assign(
      {
        arn: record.arn,
        label: existing?.label || '',
        status: 'Pending for Processing',
        appType: 'GST Application',
        arnDate: '',
        authority: '',
        gstin: '',
        jurisdiction: '',
        completedStages: [],
        pendingStages: [],
        lastSynced: null,
        syncError: '',
        updatedAt: new Date().toISOString(),
      },
      existing || {},
      record,
      { updatedAt: new Date().toISOString() }
    );
    await db.arns.put(merged);
    return merged;
  }

  async function deleteArn(arn) {
    await db.arns.delete(arn);
  }

  let dataChangeListener = null;

  function setDataChangeListener(fn) {
    dataChangeListener = typeof fn === 'function' ? fn : null;
  }

  function notifyDataChanged() {
    if (dataChangeListener) {
      try {
        dataChangeListener();
      } catch {
        // non-blocking
      }
    }
  }

  for (const tblName of ['taxpayers', 'filingPrefs', 'returns', 'arns', 'authSnapshots', 'challans']) {
    const tbl = db[tblName];
    if (tbl && tbl.hook) {
      tbl.hook('creating', () => notifyDataChanged());
      tbl.hook('updating', () => notifyDataChanged());
      tbl.hook('deleting', () => notifyDataChanged());
    }
  }

  function getBackupSummary(payload) {
    if (!payload || !payload.data || typeof payload.data !== 'object') {
      throw new Error('Invalid GSTPulse backup file.');
    }
    const d = payload.data;
    return {
      version: String(payload.version || ''),
      exportedAt: String(payload.exportedAt || ''),
      clientsCount: Array.isArray(d.taxpayers) ? d.taxpayers.length : 0,
      arnsCount: Array.isArray(d.arns) ? d.arns.length : 0,
      returnsCount: Array.isArray(d.returns) ? d.returns.length : 0,
      snapshotsCount: Array.isArray(d.authSnapshots) ? d.authSnapshots.length : 0,
    };
  }

  const GZ_BACKUP_PREFIX = 'GSTPULSE_GZ1:';

  function uint8ToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToUint8(b64) {
    const bin = atob(String(b64 || '').trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async function encodeCompressedBackup(dumpObj) {
    const jsonText = JSON.stringify(dumpObj);
    if (typeof CompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function') {
      try {
        const rawStream = new Blob([jsonText], { type: 'application/json' }).stream();
        const compressedStream = rawStream.pipeThrough(new CompressionStream('gzip'));
        const gzBuf = await new Response(compressedStream).arrayBuffer();
        const gzBytes = new Uint8Array(gzBuf);
        return `${GZ_BACKUP_PREFIX}${uint8ToBase64(gzBytes)}`;
      } catch (err) {
        console.warn('Gzip backup compression fallback to JSON:', err);
      }
    }
    return jsonText;
  }

  async function decodeBackupPayload(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      throw new Error('Backup file is empty.');
    }
    if (trimmed.startsWith(GZ_BACKUP_PREFIX)) {
      if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function' || typeof Response !== 'function') {
        throw new Error('This device does not support gzip backup decompression.');
      }
      const gzBytes = base64ToUint8(trimmed.slice(GZ_BACKUP_PREFIX.length));
      const decompressedStream = new Blob([gzBytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const plainText = await new Response(decompressedStream).text();
      return JSON.parse(plainText);
    }
    return JSON.parse(trimmed);
  }

  async function getPayloadCacheStats() {
    const [payloads, retData, statements, challans, snapshots, returns] = await Promise.all([
      db.returnPayloads.toArray(),
      db.returnData.toArray(),
      db.ledgerStatements.toArray(),
      db.challans.toArray(),
      db.authSnapshots.toArray(),
      db.returns.toArray(),
    ]);
    let approxBytes = 0;
    for (const item of payloads) approxBytes += JSON.stringify(item).length;
    for (const item of retData) approxBytes += JSON.stringify(item).length;
    for (const item of statements) approxBytes += JSON.stringify(item).length;
    for (const item of challans) approxBytes += JSON.stringify(item).length;
    for (const item of snapshots) approxBytes += JSON.stringify(item).length;
    const sessionCount =
      global.GSTVault && typeof GSTVault.getCachedSessionsList === 'function'
        ? GSTVault.getCachedSessionsList().length
        : 0;
    return {
      payloadCount: payloads.length,
      returnDataCount: retData.length,
      statementCount: statements.length,
      challanCount: challans.length,
      snapshotCount: snapshots.length,
      returnCount: returns.length,
      sessionCount,
      approxBytes,
    };
  }

  async function clearSelectedCaches(options = {}) {
    await db.transaction(
      'rw',
      [db.returnPayloads, db.returnData, db.ledgerStatements, db.challans, db.authSnapshots, db.returns],
      async () => {
        const tasks = [];
        if (options.returnPayloads) tasks.push(db.returnPayloads.clear());
        if (options.returnData) tasks.push(db.returnData.clear());
        if (options.ledgerStatements) tasks.push(db.ledgerStatements.clear());
        if (options.challans) tasks.push(db.challans.clear());
        if (options.authSnapshots) tasks.push(db.authSnapshots.clear());
        if (options.returns) tasks.push(db.returns.clear());
        if (tasks.length > 0) await Promise.all(tasks);
      }
    );
    if (options.sessions && global.GSTVault && typeof GSTVault.clearAllSessionTokens === 'function') {
      await GSTVault.clearAllSessionTokens();
    }
  }

  async function clearPayloadCaches() {
    await clearSelectedCaches({
      returnPayloads: true,
      ledgerStatements: true,
      challans: true,
    });
  }

  async function exportAllData() {
    const [taxpayers, filingPrefs, returns, arns, authSnapshots, settings] = await Promise.all([
      db.taxpayers.toArray(),
      db.filingPrefs.toArray(),
      db.returns.toArray(),
      db.arns.toArray(),
      db.authSnapshots.toArray(),
      db.settings.toArray(),
    ]);

    let vaultBlob = '';
    let vaultEncryptedCount = 0;
    try {
      if (global.GSTVault && typeof global.GSTVault.exportEncryptedVaultBlob === 'function') {
        const vRes = await global.GSTVault.exportEncryptedVaultBlob(taxpayers.map((t) => t.gstin));
        if (vRes && typeof vRes === 'object') {
          vaultBlob = vRes.blob || '';
          vaultEncryptedCount = Number(vRes.count || 0);
        } else if (typeof vRes === 'string') {
          vaultBlob = vRes;
        }
      }
    } catch {}

    let premiumLicenseToken = '';
    try {
      if (global.GSTPremiumLicense && typeof global.GSTPremiumLicense.getActiveToken === 'function') {
        premiumLicenseToken = global.GSTPremiumLicense.getActiveToken() || '';
      }
    } catch {}

    return {
      app: 'GSTPulse',
      version: GSTConfig.APP_VERSION,
      exportedAt: new Date().toISOString(),
      vaultBlob: vaultBlob || undefined,
      vaultEncryptedCount: vaultEncryptedCount || undefined,
      premiumLicenseToken: premiumLicenseToken || undefined,
      data: { taxpayers, filingPrefs, returns, arns, authSnapshots, settings },
    };
  }

  async function importAllData(payload, replaceExisting) {
    if (!payload || !payload.data) {
      throw new Error('Invalid GSTPulse backup file.');
    }
    const d = payload.data;
    await db.transaction(
      'rw',
      db.taxpayers,
      db.filingPrefs,
      db.returns,
      db.arns,
      db.authSnapshots,
      db.settings,
      async () => {
        if (replaceExisting) {
          await Promise.all([
            db.taxpayers.clear(),
            db.filingPrefs.clear(),
            db.returns.clear(),
            db.arns.clear(),
            db.authSnapshots.clear(),
          ]);
        }
        if (Array.isArray(d.taxpayers) && d.taxpayers.length) await db.taxpayers.bulkPut(d.taxpayers);
        if (Array.isArray(d.filingPrefs) && d.filingPrefs.length) await db.filingPrefs.bulkPut(d.filingPrefs);
        if (Array.isArray(d.returns) && d.returns.length) await db.returns.bulkPut(d.returns);
        if (Array.isArray(d.arns) && d.arns.length) await db.arns.bulkPut(d.arns);
        if (Array.isArray(d.authSnapshots) && d.authSnapshots.length) await db.authSnapshots.bulkPut(d.authSnapshots);
        if (Array.isArray(d.settings) && d.settings.length) await db.settings.bulkPut(d.settings);
      }
    );
  }

  async function clearAllData() {
    await db.transaction(
      'rw',
      [db.taxpayers, db.filingPrefs, db.returns, db.arns, db.authSnapshots, db.returnPayloads, db.returnData, db.challans, db.ledgerStatements],
      async () => {
        await Promise.all([
          db.taxpayers.clear(),
          db.filingPrefs.clear(),
          db.returns.clear(),
          db.arns.clear(),
          db.authSnapshots.clear(),
          db.returnPayloads.clear(),
          db.returnData.clear(),
          db.challans.clear(),
          db.ledgerStatements.clear(),
        ]);
      }
    );
  }

  async function seedDemoData() {
    const fy = String(GSTConfig.getCurrentFY());
    const taxpayers = [
      {
        gstin: '29ABCDE1234F1Z5',
        tradeName: 'Demo Retail Traders',
        legalName: 'Demo Retail Enterprises LLP',
        gstType: 'REGULAR',
        status: 'Active',
        activeFrom: '2017-07-01',
        cancelledOn: '',
        einvoice: true,
        lastSynced: new Date().toISOString(),
      },
      {
        gstin: '29FGHIJ5678K1Z2',
        tradeName: 'Sample Wholesale Co',
        legalName: 'Sample Wholesale Distributors',
        gstType: 'REGULAR',
        status: 'Active',
        activeFrom: `${fy}-08-12`,
        cancelledOn: '',
        einvoice: false,
        lastSynced: new Date().toISOString(),
      },
      {
        gstin: '29LMNOP9012Q1Z8',
        tradeName: 'Demo Composition Store',
        legalName: 'Sample Proprietor Name',
        gstType: 'COMPOSITION',
        status: 'Active',
        activeFrom: '2018-04-05',
        cancelledOn: '',
        einvoice: false,
        lastSynced: new Date().toISOString(),
      },
      {
        gstin: '29ABCD00000E1Z5',
        tradeName: 'Sample Dept DDO',
        legalName: 'Sample Government Office',
        gstType: 'TDS',
        status: 'Active',
        activeFrom: '2018-02-10',
        cancelledOn: '',
        einvoice: false,
        lastSynced: new Date().toISOString(),
      },
    ];

    await db.taxpayers.bulkPut(taxpayers);
    await saveFilingPref('29ABCDE1234F1Z5', fy, { Q1: 'M', Q2: 'M', Q3: 'M', Q4: 'M' });
    await saveFilingPref('29FGHIJ5678K1Z2', fy, { Q1: 'Q', Q2: 'Q', Q3: 'Q', Q4: 'Q' });
  }

  global.GSTDB = {
    db,
    getSettings,
    saveSetting,
    saveSettings,
    upsertTaxpayer,
    deleteTaxpayer,
    clearClientSpecificData,
    saveFilingPref,
    getFilingPrefsForFY,
    mergeReturnsForFY,
    getReturnsForFY,
    getReturnsByGstin,
    saveAuthSnapshot,
    getAuthSnapshot,
    saveReturnPayload,
    getReturnPayload,
    getCachedPayloadKeysForFY,
    saveReturnData,
    getReturnData,
    getReturnDataForFY,
    getAllReturnDataByType,
    upsertChallans,
    getChallansForFY,
    saveChallanReceipt,
    saveLedgerStatement,
    getLedgerStatement,
    upsertArn,
    deleteArn,
    encodeCompressedBackup,
    decodeBackupPayload,
    getPayloadCacheStats,
    clearSelectedCaches,
    clearPayloadCaches,
    exportAllData,
    importAllData,
    clearAllData,
    seedDemoData,
    setDataChangeListener,
    getBackupSummary,
  };
})(window);
