(function (global) {
  'use strict';

  let impDatesMap = {};

  function setImportantDates(items) {
    const next = {};
    if (Array.isArray(items)) {
      for (const it of items) {
        if (it && it.fy && it.periodKey && it.returnType && it.dueDate) {
          next[`${it.fy}_${it.periodKey}_${it.returnType}`] = it;
        }
      }
    }
    impDatesMap = next;
  }

  function getImportantDate(fy, periodKey, returnType) {
    return impDatesMap[`${fy}_${periodKey}_${returnType}`] || null;
  }

  function getMonthMeta(monthKey) {
    return GSTConfig.MONTHS_FY.find((m) => m.key === monthKey) || GSTConfig.MONTHS_FY[0];
  }

  function getQuarterMeta(qKey) {
    return GSTConfig.QUARTERS.find((q) => q.key === qKey) || GSTConfig.QUARTERS[0];
  }

  function calendarYearFor(fy, monthNum) {
    const fyNum = Number(fy);
    return monthNum >= 4 ? fyNum : fyNum + 1;
  }

  function toISODate(year, month, day) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function lastDayOfMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function todayISO() {
    const d = new Date();
    return toISODate(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  function getPeriodDateRange(fy, periodKey) {
    if (periodKey.startsWith('Q')) {
      const q = getQuarterMeta(periodKey);
      const startY = calendarYearFor(fy, q.startMonth);
      const endY = calendarYearFor(fy, q.endMonth);
      return {
        start: toISODate(startY, q.startMonth, 1),
        end: toISODate(endY, q.endMonth, lastDayOfMonth(endY, q.endMonth)),
      };
    }
    const m = getMonthMeta(periodKey);
    const y = calendarYearFor(fy, m.num);
    return {
      start: toISODate(y, m.num, 1),
      end: toISODate(y, m.num, lastDayOfMonth(y, m.num)),
    };
  }

  function getNextMonthYear(year, month) {
    return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  }

  function computeDueDate(fy, periodKey, returnType) {
    const liveImp = getImportantDate(fy, periodKey, returnType);
    if (liveImp && liveImp.dueDate) {
      return liveImp.dueDate;
    }
    let endMonth, endYear;
    if (periodKey.startsWith('Q')) {
      const q = getQuarterMeta(periodKey);
      endMonth = q.endMonth;
      endYear = calendarYearFor(fy, q.endMonth);
    } else {
      const m = getMonthMeta(periodKey);
      endMonth = m.num;
      endYear = calendarYearFor(fy, m.num);
    }
    const next = getNextMonthYear(endYear, endMonth);
    let dueDay = 20;
    if (returnType === 'GSTR1') dueDay = periodKey.startsWith('Q') ? 13 : 11;
    else if (returnType === 'GSTR3B') dueDay = periodKey.startsWith('Q') ? 22 : 20;
    else if (returnType === 'CMP08') dueDay = 18;
    else if (returnType === 'GSTR7') dueDay = 10;

    return toISODate(next.year, next.month, dueDay);
  }

  function checkApplicability(taxpayer, fy, periodKey) {
    const range = getPeriodDateRange(fy, periodKey);
    if (taxpayer.activeFrom && taxpayer.activeFrom > range.end) {
      return { applicable: false, reason: 'Not Regd' };
    }
    if (taxpayer.cancelledOn && /cancel/i.test(String(taxpayer.status || '')) && taxpayer.cancelledOn < range.start) {
      return { applicable: false, reason: 'Cancelled' };
    }
    return { applicable: true, reason: '' };
  }

  function formatShortDate(iso) {
    if (!iso) return '';
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return iso;
    return `${m[3]}/${m[2]}/${m[1].slice(-2)}`;
  }

  function formatRelativeTime(iso) {
    if (!iso) return 'Not synced yet';
    const diff = Date.now() - new Date(iso).getTime();
    if (diff < 60000) return 'Synced just now';
    if (diff < 3600000) return `Synced ${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `Synced ${Math.floor(diff / 3600000)}h ago`;
    return `Synced ${new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`;
  }

  function indexReturns(returnsList) {
    const map = {};
    for (const r of returnsList) {
      map[`${r.gstin}_${r.returnType}_${r.periodKey}`] = r;
    }
    return map;
  }

  function findReturnRecord(retIndex, gstin, returnType, periodKey) {
    const direct = retIndex[`${gstin}_${returnType}_${periodKey}`];
    if (direct) return direct;
    if (periodKey.startsWith('Q')) {
      const q = getQuarterMeta(periodKey);
      return retIndex[`${gstin}_${returnType}_${q.endMonthKey}`] || null;
    }
    return null;
  }

  function evaluateTaxpayerPeriod(taxpayer, fy, monthKey, prefsForClient, retIndex, formFilter = 'ALL') {
    const monthMeta = getMonthMeta(monthKey);
    const qKey = monthMeta.quarter;
    const today = todayISO();

    let effectivePeriodKey = monthKey;
    let periodLabel = `${monthMeta.short} ${calendarYearFor(fy, monthMeta.num)}`;
    let requiredTypes = ['GSTR1', 'GSTR3B'];
    let prefBadge = 'Reg · M';

    let effectiveGstType = taxpayer.gstType || 'REGULAR';
    let isMidQuarterComp = false;
    const isPreCmp08Fy = String(fy) === '2017' || String(fy) === '2018';

    if (taxpayer.gstType === 'TDS') {
      effectivePeriodKey = monthKey;
      requiredTypes = ['GSTR7'];
      prefBadge = 'TDS · M';
      effectiveGstType = 'TDS';
    } else {
      const fyStr = String(fy);
      const isGstr4Era = fyStr === '2017' || fyStr === '2018';
      const rawPref = prefsForClient && prefsForClient[qKey];
      const qMonths = GSTConfig.MONTHS_FY.filter((m) => m.quarter === qKey).map((m) => m.key);
      const hasDirect = (rt, pk) => Boolean(retIndex[`${taxpayer.gstin}_${rt}_${pk}`]);
      const hasGstr4ForQ = isGstr4Era && Boolean(
        hasDirect('GSTR4', qKey) ||
        hasDirect('GSTR4X', qKey) ||
        qMonths.some((mk) => hasDirect('GSTR4', mk) || hasDirect('GSTR4X', mk))
      );
      const hasCmpForQ = Boolean(
        hasDirect('CMP08', qKey) ||
        qMonths.some((mk) => hasDirect('CMP08', mk)) ||
        hasGstr4ForQ
      );
      const hasRegOnQKey = hasDirect('GSTR1', qKey) || hasDirect('GSTR3B', qKey);
      const firstRegIdx = qMonths.findIndex((mk) => hasDirect('GSTR1', mk) || hasDirect('GSTR3B', mk));
      const curMonthIdx = qMonths.indexOf(monthKey);
      const hasRegForQ = hasRegOnQKey || firstRegIdx !== -1;

      let effectiveScheme = rawPref;
      if (hasCmpForQ && firstRegIdx !== -1) {
        // Mid-quarter scheme switch (e.g. CMP-08 for Q1 + May/June GSTR-1/3B):
        // Months strictly before the first Regular filing month are covered by CMP-08 / N/A for R1/R3B.
        effectiveScheme = curMonthIdx !== -1 && curMonthIdx < firstRegIdx ? 'C' : 'M';
        if (effectiveScheme === 'C') isMidQuarterComp = true;
      } else if (taxpayer.gstType === 'COMPOSITION') {
        effectiveScheme = rawPref === 'M' || rawPref === 'Q' ? rawPref : 'C';
      } else if (hasCmpForQ && !hasRegForQ) {
        effectiveScheme = 'C';
      } else if (hasRegForQ && !hasCmpForQ) {
        effectiveScheme = hasRegOnQKey || rawPref === 'Q' ? 'Q' : 'M';
      } else if (!effectiveScheme) {
        effectiveScheme = 'M';
      }

      if (effectiveScheme === 'C') {
        effectivePeriodKey = qKey;
        periodLabel = `${qKey} (${monthMeta.qRange})`;
        requiredTypes = ['CMP08'];
        prefBadge = 'Comp · Q';
        effectiveGstType = 'COMPOSITION';
      } else if (effectiveScheme === 'Q') {
        effectivePeriodKey = qKey;
        periodLabel = `${qKey} (${monthMeta.qRange})`;
        requiredTypes = ['GSTR1', 'GSTR3B'];
        prefBadge = 'Reg · QRMP';
        effectiveGstType = 'REGULAR';
      } else {
        effectivePeriodKey = monthKey;
        requiredTypes = ['GSTR1', 'GSTR3B'];
        prefBadge = 'REG · M';
        effectiveGstType = 'REGULAR';
      }
    }

    const isCompNonQEnd =
      effectiveGstType === 'COMPOSITION' &&
      requiredTypes.includes('CMP08') &&
      monthMeta.key !== monthMeta.qEndMonth;

    const appCheck = isCompNonQEnd
      ? { applicable: false, reason: isMidQuarterComp ? 'Comp (CMP-08)' : 'Quarterly (Q-end)' }
      : checkApplicability(taxpayer, fy, effectivePeriodKey);
    const range = getPeriodDateRange(fy, effectivePeriodKey);
    const items = [];

    for (const rType of requiredTypes) {
      if (!appCheck.applicable) {
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'NA',
          label: appCheck.reason,
          dof: '',
          dueDate: '',
        });
        continue;
      }

      const cached =
        findReturnRecord(retIndex, taxpayer.gstin, rType, effectivePeriodKey) ||
        (rType === 'CMP08' && isPreCmp08Fy
          ? findReturnRecord(retIndex, taxpayer.gstin, 'GSTR4', effectivePeriodKey) ||
            findReturnRecord(retIndex, taxpayer.gstin, 'GSTR4X', effectivePeriodKey)
          : null);
      const dueDate = (cached && cached.dueDate) || computeDueDate(fy, effectivePeriodKey, rType);

      if (cached && String(cached.status || '').toLowerCase() === 'filed') {
        const isGstr4Filed = String(cached.returnType || '').toUpperCase().startsWith('GSTR4');
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'FILED',
          label: isGstr4Filed ? 'Filed (GSTR-4)' : 'Filed',
          dof: cached.dof || '',
          arn: cached.arn || '',
          dueDate,
        });
      } else if (rType === 'CMP08' && isPreCmp08Fy) {
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'NA',
          label: 'N/A',
          dof: '',
          dueDate: '',
        });
      } else if (today <= range.end) {
        // Ongoing or future tax period (e.g., Dec during Dec, or Q3 Oct-Dec during Oct/Nov/Dec)
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'NOT_DUE',
          label: 'Not Due Yet',
          dof: '',
          dueDate,
        });
      } else if (today > dueDate) {
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'OVERDUE',
          label: 'Overdue',
          dof: '',
          dueDate,
        });
      } else {
        items.push({
          returnType: rType,
          periodKey: effectivePeriodKey,
          periodLabel,
          state: 'PENDING',
          label: 'Pending',
          dof: '',
          dueDate,
        });
      }
    }

    const activeFilter = String(formFilter || 'ALL').toUpperCase();
    const scopedItems =
      activeFilter !== 'ALL' && requiredTypes.includes(activeFilter)
        ? items.filter((i) => i.returnType === activeFilter)
        : items;

    let overall = 'NA';
    const states = scopedItems.map((i) => i.state);
    const hasOverdue = states.includes('OVERDUE');
    const hasPending = states.includes('PENDING');
    if (states.length === 0 || states.every((s) => s === 'NA')) overall = 'NA';
    else if (states.every((s) => s === 'FILED')) overall = 'FILED';
    else if (hasOverdue) overall = 'OVERDUE';
    else if (hasPending) overall = 'PENDING';
    else if (states.includes('NOT_DUE')) overall = 'NOT_DUE';

    return {
      taxpayer,
      effectiveGstType,
      prefBadge,
      effectivePeriodKey,
      periodLabel,
      applicable: appCheck.applicable,
      overall,
      hasPending,
      hasOverdue,
      items,
      scopedItems,
    };
  }

  function evaluateAnnualReturnsForFY(taxpayer, fy, retIndex) {
    const fyNum = parseInt(String(fy), 10);
    const fyEndIso = `${fyNum + 1}-03-31`;
    const isComp = taxpayer.gstType === 'COMPOSITION';
    const types = isComp ? ['GSTR4'] : ['GSTR9', 'GSTR9C'];
    const items = [];

    for (const rType of types) {
      const rec =
        findReturnRecord(retIndex, taxpayer.gstin, rType, 'ANNUAL') ||
        (rType === 'GSTR4' ? findReturnRecord(retIndex, taxpayer.gstin, 'GSTR4X', 'ANNUAL') : null);
      const isFiled = Boolean(rec && String(rec.status || '').toLowerCase() === 'filed');
      const notApplicableByReg = Boolean(taxpayer.activeFrom && taxpayer.activeFrom > fyEndIso);

      let state = 'NOT_FILED';
      let label = 'Not Filed';
      if (isFiled) {
        state = 'FILED';
        label = 'Filed';
      } else if (notApplicableByReg) {
        state = 'NA';
        label = 'N/A';
      }

      const defaultDue = rType === 'GSTR4' ? `${fyNum + 1}-06-30` : `${fyNum + 1}-12-31`;
      items.push({
        returnType: rType,
        periodKey: 'ANNUAL',
        periodLabel: `FY ${fyNum}-${String(fyNum + 1).slice(-2)}`,
        state,
        label,
        dof: (rec && rec.dof) || '',
        arn: (rec && rec.arn) || '',
        dueDate: (rec && rec.dueDate) || defaultDue,
      });
    }

    const prefBadge = isComp ? 'Comp · Annual' : 'Reg · Annual';
    return {
      taxpayer,
      prefBadge,
      effectivePeriodKey: 'ANNUAL',
      periodLabel: `FY ${fyNum}-${String(fyNum + 1).slice(-2)}`,
      applicable: true,
      overall: items.every((i) => i.state === 'FILED') ? 'FILED' : 'ANNUAL',
      hasPending: false,
      hasOverdue: false,
      items,
      scopedItems: items,
    };
  }

  function computeSmartReminder(evaluations) {
    const today = todayISO();
    const soonLimitDate = new Date();
    soonLimitDate.setDate(soonLimitDate.getDate() + 5);
    const soonLimit = toISODate(soonLimitDate.getFullYear(), soonLimitDate.getMonth() + 1, soonLimitDate.getDate());

    let overdueClients = 0;
    let dueSoonClients = 0;
    let earliestDue = '';
    const dueTypes = new Set();

    const shortMap = { GSTR1: 'R1', GSTR3B: 'R3B', CMP08: 'CMP08', GSTR7: 'R7' };

    for (const ev of evaluations) {
      if (ev.overall === 'NA' || ev.overall === 'FILED') continue;
      let hasOverdue = false;
      let hasSoon = false;

      for (const it of ev.items) {
        if (it.state === 'OVERDUE') {
          hasOverdue = true;
          dueTypes.add(shortMap[it.returnType] || it.returnType);
          if (it.dueDate && (!earliestDue || it.dueDate < earliestDue)) earliestDue = it.dueDate;
        } else if ((it.state === 'PENDING' || it.state === 'NOT_DUE') && it.dueDate && it.dueDate >= today && it.dueDate <= soonLimit) {
          hasSoon = true;
          dueTypes.add(shortMap[it.returnType] || it.returnType);
          if (!earliestDue || it.dueDate < earliestDue) earliestDue = it.dueDate;
        }
      }

      if (hasOverdue) overdueClients++;
      else if (hasSoon) dueSoonClients++;
    }

    if (overdueClients === 0 && dueSoonClients === 0) return null;

    return {
      overdueClients,
      dueSoonClients,
      earliestDue,
      dueTypes: Array.from(dueTypes),
    };
  }

  function computeKPIs(evaluations) {
    let totalActive = 0;
    let filed = 0;
    let pending = 0;
    let overdue = 0;
    for (const ev of evaluations) {
      if (ev.overall === 'NA') continue;
      totalActive++;
      if (ev.overall === 'FILED') filed++;
      if (ev.hasOverdue || ev.overall === 'OVERDUE') overdue++;
      if (ev.hasPending || ev.overall === 'PENDING') pending++;
    }
    return { all: totalActive, active: totalActive, filed, pending, overdue };
  }

  function classifyArnStatus(arnRec) {
    const s = String(arnRec.status || '').toLowerCase();
    if (s.includes('approv') || s.includes('sanction')) return 'APPROVED';
    if (s.includes('reject') || s.includes('cancel')) return 'REJECTED';
    if (
      s.includes('clarif') ||
      (arnRec.completedStages || []).some(
        (st) =>
          st.stageCd.endsWith('_CLR') &&
          !arnRec.completedStages.some((x) => x.stageCd.endsWith('_RSB') || x.stageCd.endsWith('_ARS'))
      )
    ) {
      return 'CLARIFICATION';
    }
    return 'PENDING';
  }

  function isArnTerminal(arnRec) {
    if (arnRec && arnRec.invalidArn) return true;
    const cat = classifyArnStatus(arnRec);
    return cat === 'APPROVED' || cat === 'REJECTED';
  }

  global.GSTEngine = {
    getMonthMeta,
    getQuarterMeta,
    calendarYearFor,
    getPeriodDateRange,
    computeDueDate,
    checkApplicability,
    formatShortDate,
    formatRelativeTime,
    indexReturns,
    evaluateTaxpayerPeriod,
    evaluateAnnualReturnsForFY,
    setImportantDates,
    getImportantDate,
    computeSmartReminder,
    computeKPIs,
    classifyArnStatus,
    isArnTerminal,
  };
})(window);
