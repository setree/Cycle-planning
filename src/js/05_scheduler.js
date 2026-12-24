// ==================== 6. DETERMINISTIC MACROCYCLE SCHEDULER ====================
function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function pickWorkout(pool, filters, limits, criteria, usedRecent) {
  const getTss = w => (w.realTss != null ? w.realTss : (w.tss || 50));
  const getDm = w => (w.realDm != null ? w.realDm : w.dm);
  const forbidP = new Set(criteria.forbidPurposes || []);
  const forbidId = new Set(criteria.forbidIds || []);
  const baseSafe = pool.filter(w => !forbidP.has(w.p) && !forbidId.has(w.id));

  let cands = baseSafe.filter(w => {
    const wt = getTss(w), wd = getDm(w);
    if (criteria.purposes && !criteria.purposes.includes(w.p)) return false;
    if (criteria.minDur && wd < criteria.minDur) return false;
    if (criteria.maxDur && wd > criteria.maxDur) return false;
    if (criteria.minWorkHiSec && w.whs < criteria.minWorkHiSec) return false;
    if (criteria.maxPowerPct && (w.mp || 0) > criteria.maxPowerPct) return false;
    if (criteria.maxWorkHiSec !== undefined && (w.whs || 0) > criteria.maxWorkHiSec) return false;
    if (criteria.minTss && wt < criteria.minTss) return false;
    if (criteria.maxTss && wt > criteria.maxTss) return false;
    return true;
  });
  if (!cands.length && criteria.purposes) {
    cands = baseSafe.filter(w => criteria.purposes.includes(w.p)
      && (!criteria.minDur || getDm(w) >= criteria.minDur)
      && (!criteria.maxDur || getDm(w) <= criteria.maxDur)
      && (!criteria.maxTss || getTss(w) <= criteria.maxTss));
  }
  if (!cands.length && criteria.purposes) {
    cands = baseSafe.filter(w => criteria.purposes.includes(w.p) && (!criteria.maxDur || getDm(w) <= criteria.maxDur) && (!criteria.maxTss || getTss(w) <= criteria.maxTss));
  }
  if (!cands.length) {
    cands = baseSafe.filter(w =>
      (!criteria.minDur || getDm(w) >= criteria.minDur)
      && (!criteria.maxDur || getDm(w) <= criteria.maxDur)
      && (!criteria.maxPowerPct || (w.mp || 0) <= criteria.maxPowerPct)
      && (!criteria.maxTss || getTss(w) <= criteria.maxTss));
  }
  if (!cands.length) {
    cands = baseSafe.filter(w => (!criteria.maxDur || getDm(w) <= criteria.maxDur) && (!criteria.maxTss || getTss(w) <= criteria.maxTss));
  }
  if (!cands.length) cands = baseSafe.filter(w => (!criteria.maxTss || getTss(w) <= criteria.maxTss));
  if (!cands.length) cands = baseSafe.filter(w => (!criteria.maxDur || getDm(w) <= criteria.maxDur));
  if (!cands.length) cands = baseSafe.length ? baseSafe : pool;

  const targetTss = criteria.targetTss || 60;
  const targetDur = criteria.targetDur || null;
  const sameWeekSet = criteria.usedThisWeek || null;
  const usageCounts = criteria.usageCounts || null;
  cands.sort((a, b) => {
    const score = w => {
      let sc = Math.abs(getTss(w) - targetTss) * 1.5;
      if (targetDur) sc += Math.abs(getDm(w) - targetDur) * 0.4;
      if (sameWeekSet && sameWeekSet.has(w.id)) sc += 240;
      else if (usedRecent.has(w.id)) sc += 36;
      if (usageCounts && usageCounts[w.id]) sc += Math.min(usageCounts[w.id], 5) * 8;
      if (criteria.targetWorkHiSec && w.whs) sc += Math.abs(w.whs - criteria.targetWorkHiSec) * 0.008;
      if (criteria.preferApplied && w.f === 'applied-v2') sc -= 5;
      if (criteria.targetTier && w.tier) sc += Math.abs(w.tier - criteria.targetTier) * 4;
      if (criteria.penalizeIds && criteria.penalizeIds.includes(w.id)) sc += 28;
      if (criteria.preferHighDensity && getDm(w) > 0) sc -= (getTss(w) / getDm(w)) * 18;
      return sc;
    };
    return score(a) - score(b);
  });
  // 3-1: Final role -> allowed content gate (never leak hard workouts into LOW/REC slots)
  if (criteria.role) {
    const ifOf = w => calcMetricsFromSegments(getEffectiveSegments(w, filters, {})).ifVal;
    const roleOk = w => {
      if (criteria.role === 'LOW') return w.int !== 'HIGH' && ifOf(w) < 0.85;
      if (criteria.role === 'REC') return w.int === 'LOW' && ifOf(w) < 0.75;
      if (criteria.role === 'LONG') return w.int !== 'HIGH';
      if (criteria.role === 'HI') return (w.int === 'HIGH' || w.int === 'MEDIUM');
      return true;
    };
    const safeRole = cands.filter(roleOk);
    if (safeRole.length) return safeRole[0];
    if (criteria.role === 'LOW' || criteria.role === 'REC') {
      return CATALOG_BY_ID['BASE_60'] || CATALOG_BY_ID['RECOVERY_45'] || pool.find(w => w.int === 'LOW') || null;
    }
  }
  return cands[0];
}

function allocateWeeklyRoles(trainDaysRaw, longDaysRaw, hiPref = 'auto') {
  const trainSet = new Set((trainDaysRaw && trainDaysRaw.length ? trainDaysRaw : [0, 1, 3, 4, 5]).map(Number));
  const trainDays = [...trainSet].sort((a, b) => a - b);
  const longDays = (longDaysRaw && longDaysRaw.length ? longDaysRaw : [5]).map(Number).filter(d => trainSet.has(d)).sort((a, b) => a - b);
  if (!longDays.length && trainDays.length) longDays.push(trainDays[trainDays.length - 1]);

  const roles = ['REST', 'REST', 'REST', 'REST', 'REST', 'REST', 'REST'];
  longDays.forEach((d, idx) => {
    const prevIsLong = idx > 0 && (d - longDays[idx - 1] === 1 || (d === 0 && longDays[idx - 1] === 6));
    roles[d] = prevIsLong ? 'LONG_Z2' : 'LONG';
  });

  // v17.0: 2-3 day schedules default to 1 HI + easy/long (prevents 60+ TSS/h overload; users can still choose hiPref='2')
  const desiredHi = hiPref === '1' ? 1 : (hiPref === '3' && trainDays.length >= 6 ? 3 : (hiPref === '2' ? 2 : (trainDays.length <= 3 ? 1 : 2)));
  const lockPreLong = trainDays.length >= 4 && !(desiredHi === 3 && trainDays.length === 6);
  if (lockPreLong) {
    for (const ld of longDays) {
      const pre = (ld + 6) % 7;
      if (trainSet.has(pre) && roles[pre] === 'REST') roles[pre] = 'REC';
    }
  }

  const longNextSet = new Set(longDays.map(ld => (ld + 1) % 7));
  const freeForHi = trainDays.filter(d => roles[d] === 'REST');
  const preferredHi = freeForHi.filter(d => !longNextSet.has(d));
  const hiPool = preferredHi.length >= desiredHi ? preferredHi : freeForHi;

  const circDist = (a, b) => { const diff = Math.abs(a - b); return Math.min(diff, 7 - diff); };
  let chosenHi = [];
  if (desiredHi === 1 && hiPool.length >= 1) {
    chosenHi = [hiPool[0]];
  } else if (desiredHi === 2 && hiPool.length >= 2) {
    let bestPair = null, bestScore = -1e9;
    for (let i = 0; i < hiPool.length; i++) {
      for (let j = i + 1; j < hiPool.length; j++) {
        const a = hiPool[i], b = hiPool[j], dist = circDist(a, b);
        if (dist < 2) continue;
        let sc = (dist === 3 ? 100 : dist === 2 ? 70 : 80) - (longNextSet.has(a) || longNextSet.has(b) ? 35 : 0);
        if (sc > bestScore) { bestScore = sc; bestPair = [a, b]; }
      }
    }
    chosenHi = bestPair || [hiPool[0]];
  } else if (desiredHi === 3 && hiPool.length >= 3) {
    let bestTri = null, bestScore = -1e9;
    for (let i = 0; i < hiPool.length; i++) {
      for (let j = i + 1; j < hiPool.length; j++) {
        for (let k = j + 1; k < hiPool.length; k++) {
          const a = hiPool[i], b = hiPool[j], c = hiPool[k];
          if (circDist(a, b) < 2 || circDist(b, c) < 2 || circDist(a, c) < 2) continue;
          const sc = circDist(a, b) + circDist(b, c) + circDist(a, c) - (longNextSet.has(a) || longNextSet.has(b) || longNextSet.has(c) ? 30 : 0);
          if (sc > bestScore) { bestScore = sc; bestTri = [a, b, c]; }
        }
      }
    }
    chosenHi = bestTri || hiPool.filter((_, idx) => idx % 2 === 0).slice(0, 2);
  } else if (hiPool.length >= 1) {
    chosenHi = [hiPool[0]];
  }
  chosenHi.sort((a, b) => a - b).forEach((d, idx) => { roles[d] = idx === 0 ? 'HI1' : (idx === 1 ? 'HI2' : 'HI3'); });

  const hiSet = new Set(chosenHi);
  let lowCount = 0;
  for (const d of trainDays) {
    if (roles[d] !== 'REST') continue;
    const prev = (d + 6) % 7;
    if (longDays.includes(prev)) {
      roles[d] = 'REC';
    } else if (hiSet.has(prev)) {
      roles[d] = 'LOW'; lowCount++;
    } else {
      roles[d] = (trainDays.length >= 7 && lowCount >= 1) ? 'REC' : 'LOW';
      if (roles[d] === 'LOW') lowCount++;
    }
  }
  return roles;
}

function estimateWeeklyCapacity(roles, lim) {
  const wdMax = lim.wdDurEn ? lim.wdDurMax : 110;
  const hiMin = lim.wdTssEn ? lim.wdTssMin : Math.round(wdMax * 0.72);
  const hiMax = lim.wdTssEn ? lim.wdTssMax : Math.round(wdMax * 1.15);
  const satMin = lim.satDurEn ? lim.satDurMin : 90;
  const satMax = lim.satDurEn ? lim.satDurMax : 240;
  let capMin = 0, capMax = 0;
  for (const r of roles) {
    if (r === 'REST') continue;
    if (r.startsWith('HI')) { capMin += Math.min(hiMin, Math.round(wdMax * 0.85)); capMax += Math.min(hiMax, Math.round(wdMax * 1.25)); }
    else if (r === 'LOW') { capMin += Math.round(Math.min(wdMax, 45) * 0.55); capMax += Math.round(wdMax * 0.72); }
    else if (r === 'REC') { capMin += 15; capMax += Math.min(35, Math.round(wdMax * 0.55)); }
    else if (r === 'LONG') { capMin += Math.round(satMin * 0.58); capMax += Math.round(satMax * 0.76); }
    else if (r === 'LONG_Z2') { capMin += Math.round(satMin * 0.55); capMax += Math.round(satMax * 0.72); }
  }
  return { capMin, capMax };
}

function buildWeekPlan(wNum, pool, prod, recentIds, contextOpts = {}) {
  const cfg = STATE.planConfig;
  const flt = cfg.filters;
  const lim = cfg.limits;
  const adherence = contextOpts.adherence != null ? contextOpts.adherence : null;
  const avgExecScore = contextOpts.avgExecScore != null ? contextOpts.avgExecScore : null;
  const avgDecoupling = contextOpts.avgDecoupling != null ? contextOpts.avgDecoupling : null;
  const prevSundayHard = !!contextOpts.prevSundayHard;
  const usageCounts = contextOpts.usageCounts || null;

  const wkStart = addDays(cfg.startDate, (wNum - 1) * 7);
  const wkEndDate = addDays(wkStart, 6);
  const ratio = wNum / cfg.weeks;
  // F-11 & v17.1: Race Taper — supports explicit raceDate (T-14..T-0) or fallback to last 1-2 weeks
  const hasExplicitRace = !!(cfg.raceTaper && cfg.raceDate && /^\d{4}-\d{2}-\d{2}$/.test(cfg.raceDate));
  const daysToRaceFromMon = hasExplicitRace ? dateDiffDays(cfg.raceDate, wkStart) : null;
  const taperLen = cfg.raceTaper ? (cfg.weeks >= 6 ? 2 : 1) : 0;
  const isRaceWeek = hasExplicitRace
    ? (cfg.raceDate >= wkStart && cfg.raceDate <= wkEndDate)
    : (cfg.raceTaper && wNum === cfg.weeks);
  const isTaper = hasExplicitRace
    ? (isRaceWeek || (daysToRaceFromMon >= 7 && daysToRaceFromMon <= 13))
    : (taperLen > 0 && wNum > cfg.weeks - taperLen);
  // F-12: Mandatory recovery every 8 weeks when deloadLock is OFF and total weeks >= 12
  const isAutoRecovery = !cfg.deloadLock && cfg.weeks >= 12 && (wNum % 8 === 0);
  const isDeload = !isTaper && ((cfg.deloadLock && (wNum % 4 === 0)) || isAutoRecovery);
  const shStart = STATE.settings.ftpShockStartWeek || (STATE.settings.ftpShockWeeksLeft > 0 ? 1 : 0);
  const shEnd = STATE.settings.ftpShockEndWeek || (STATE.settings.ftpShockWeeksLeft || 0);
  const isShock = (!isDeload && !isTaper && shStart > 0 && wNum >= shStart && wNum <= shEnd);
  const todayStrLive = localDateStr(new Date());
  const isTodayInWeek = (todayStrLive >= wkStart && todayStrLive <= wkEndDate);
  const isPlanStarted = (todayStrLive >= cfg.startDate);
  const activeWkRef = (STATE.plan && STATE.plan.weeks) ? getActiveWeek() : null;
  const isActiveUnlocked = !!(activeWkRef && activeWkRef.weekNum === wNum && !activeWkRef.locked);
  const applyLiveState = (contextOpts.applyLiveState !== undefined)
    ? contextOpts.applyLiveState
    : (isTodayInWeek || (isPlanStarted && isActiveUnlocked) || (!isPlanStarted && wNum === 1));

  let phase = '基础期', targetTier = 1;
  if (isTaper) { phase = isRaceWeek ? 'A级赛前减量与开赛周' : '赛前减量过渡周'; targetTier = 2; }
  else if (isDeload) { phase = isAutoRecovery ? '强制安全恢复周' : '减量恢复与吸收周'; targetTier = 1; }
  else if (ratio <= 0.28) { phase = '基础构建期'; targetTier = 1; }
  else if (ratio <= 0.62) { phase = '甜区与耐力强化期'; targetTier = 2; }
  else if (ratio <= 0.86) { phase = '阈值与有氧上限期'; targetTier = 3; }
  else { phase = '峰值整合期'; targetTier = 4; }

  const wdMax = lim.wdDurEn ? lim.wdDurMax : 120;
  const hiMin = lim.wdTssEn ? lim.wdTssMin : Math.max(25, Math.round(wdMax * 0.70));
  const hiMax = lim.wdTssEn ? lim.wdTssMax : Math.round(wdMax * 1.20);
  const satMin = lim.satDurEn ? lim.satDurMin : 90;
  const satMax = lim.satDurEn ? lim.satDurMax : 240;

  // P2-2: G4 ACWR > 1.50 linkage -> reduce 1 HI slot & scale weekly TSS x0.85 on active live week
  const g4Window = (contextOpts.applyLiveState !== undefined) ? contextOpts.applyLiveState : (isTodayInWeek || (isPlanStarted && isActiveUnlocked) || (!isPlanStarted && wNum <= 2));
  const g4Active = !!(g4Window && !isDeload && !isTaper && prod.acwr != null && prod.acwr > 1.50);
  const liveCriticalRest = !!(applyLiveState && (prod.rCode === 'critical_rest' || (prod.tsb != null && prod.tsb <= -28) || (prod.acwr != null && prod.acwr > 1.50)));
  const g2Active = !!(applyLiveState && (prod.guardrails || []).some(g => g.code === 'G2'));
  const effHiPref = (isDeload && cfg.gentleDeload) ? '1' : (g4Active ? (cfg.hiPref === '3' ? '2' : '1') : cfg.hiPref);
  const roles = allocateWeeklyRoles(cfg.trainDays, cfg.longDays, effHiPref);
  // CO-06: On critical_rest / TSB <= -28 / ACWR > 1.5, downgrade all W1 HI slots to REC/LOW (Z1-Z2)
  if (liveCriticalRest && !isDeload && !isTaper) {
    for (let ri = 0; ri < roles.length; ri++) {
      if (roles[ri].startsWith('HI')) roles[ri] = (ri % 2 === 0 ? 'REC' : 'LOW');
    }
  }
  // Q1: On 6-7 day high-frequency schedules, convert 1 non-key LOW/REC day to full REST during deload weeks
  const rawTrainCount = roles.filter(r => r !== 'REST').length;
  let deloadDayDrop = false;
  if ((isDeload || isTaper) && rawTrainCount >= 6) {
    const dropIdx = roles.findIndex(r => r === 'REC') >= 0 ? roles.findIndex(r => r === 'REC') : roles.findIndex(r => r === 'LOW');
    if (dropIdx >= 0) { roles[dropIdx] = 'REST'; deloadDayDrop = true; }
  }
  const trainCount = roles.filter(r => r !== 'REST').length;
  const { capMin, capMax } = estimateWeeklyCapacity(roles, lim);
  const goalMode = cfg.goalMode || 'build';
  const specType = cfg.specialtyType || 'climb';
  const blockIdx = Math.floor((wNum - 1) / 4);
  const blockPos = (wNum - 1) % 4;
  const isTimeCrunched = (trainCount <= 3 && wdMax <= 65);
  const isCrossTransfer = !!prod.isCrossSportTransfer;

  // §6 #3: Exact CTL weekly response inversion: TSS_wk = 7 * (CTL + 6.52 * weeklyRamp)
  const CTL_INV_K = 1 / (1 - Math.exp(-7 / 42));
  // CO-R4: On stale wellness (>3d), do NOT open high volume using stale high CTL; fall back to conservative no-data baseline.
  const refCtl = prod.isStaleWellness ? null : (isCrossTransfer ? (prod.cyclingCtl || 10) : ((prod.cyclingCtl != null && prod.cyclingCtl > 0) ? prod.cyclingCtl : prod.ctl));

  // Batch H-1: Dual-track cycling anchor >= max(cyclingCtl*7, 28d recent cycling weekly * 0.95)
  let rawMaint;
  if (isCrossTransfer && !prod.isStaleWellness) {
    const cycBase = Math.max(80, Math.round((prod.cyclingCtl || 10) * 7));
    const aeroBonus = Math.min(95, Math.round((prod.ctl - (prod.cyclingCtl || 0)) * 2.2));
    rawMaint = cycBase + aeroBonus;
  } else if (prod.hasRealData && !prod.isStaleWellness && prod.cyclingCtl != null && prod.cyclingCtl > 0) {
    const ctlBase = Math.round(prod.cyclingCtl * 7);
    const rec28Base = prod.cycling28dWeekly > 0 ? Math.round(prod.cycling28dWeekly * 0.95) : 0;
    rawMaint = Math.max(60, Math.min(720, Math.max(ctlBase, rec28Base)));
  } else if (prod.hasRealData && !prod.isStaleWellness && prod.ctl != null) {
    rawMaint = Math.max(60, Math.min(720, Math.round(prod.ctl * 7)));
  } else {
    rawMaint = lim.wkTssEn ? Math.round((lim.wkTssMin + lim.wkTssMax) * 0.46) : Math.round((capMin + capMax) * 0.55);
  }

  const effFloor = lim.wkTssEn ? Math.min(lim.wkTssMin, capMax) : capMin;
  const effCeil = lim.wkTssEn ? Math.min(lim.wkTssMax, Math.round(capMax * 1.05)) : capMax;
  const anchorMaint = Math.max(Math.min(rawMaint, effCeil), Math.min(effFloor, rawMaint));

  // Real CTL differentiation via exact inversion when synced + block progression
  const blockPct = goalMode === 'maintain' ? 0 : (isCrossTransfer ? 0.08 : (goalMode === 'breakthrough' ? 0.06 : 0.05));
  const blockBase = Math.round(anchorMaint * (1 + Math.min(blockIdx * blockPct, isCrossTransfer ? 0.34 : (goalMode === 'breakthrough' ? 0.24 : 0.18))));

  const liveScale = applyLiveState ? prod.wkScale : 1.00;
  const liveStretch = applyLiveState && prod.useStretch;
  const liveFlatLong = applyLiveState && prod.flatLong;
  const liveAllowVo2 = applyLiveState ? prod.allowVo2 : true;
  const lowAdherence = (adherence !== null && adherence < 75);
  const lowExecQuality = (avgExecScore !== null && avgExecScore < 75);
  const highDecoupling = (avgDecoupling !== null && avgDecoupling > 6.0);
  const needConsolidate = lowAdherence || lowExecQuality || highDecoupling;

  let multArr = [1.04, 1.12, 1.20];
  if (goalMode === 'maintain') multArr = [0.96, 1.00, 1.04];
  else if (goalMode === 'breakthrough') multArr = [1.10, 1.18, 1.26];
  else if (goalMode === 'specialty' && specType === 'cadence') multArr = [1.04, 1.12, 1.20];

  const isTcReset = (!isDeload && !isTaper && isTimeCrunched && wNum % 8 === 6);
  const noLockMult = 1.02 + Math.min((wNum - 1) * 0.032, 0.19);
  let wkMult = isDeload ? (cfg.gentleDeload ? 0.65 : 0.72) : (cfg.deloadLock ? (multArr[blockPos] || multArr[2]) : noLockMult);
  if (!isDeload && !isTaper && needConsolidate) { targetTier = Math.max(1, targetTier - 1); wkMult *= 0.90; }
  else if (!isDeload && !isTaper) wkMult *= liveScale;
  if (isShock) wkMult *= 0.94;
  if (g4Active) wkMult *= 0.85;
  else if (liveCriticalRest && !isDeload && !isTaper) wkMult = Math.min(wkMult, 0.84);

  const refBuild = Math.min(lim.wkTssEn ? lim.wkTssMax : capMax, Math.min(capMax, Math.round(blockBase * multArr[1])));
  let targetWkTss = Math.round(blockBase * wkMult);
  let postDeloadCap = null;
  // C1: Unified rampGoal aligned with 12w MODE_TARGET (maintain 0, build +4, breakthrough +7)
  if (prod.hasRealData && refCtl != null && !isDeload && !isTaper && !isTcReset && !g4Active && !liveCriticalRest) {
    const rampGoal = goalMode === 'maintain' ? 0.0 : (goalMode === 'breakthrough' ? 0.85 : 0.45);
    const invWkTss = Math.round(7 * (refCtl + CTL_INV_K * rampGoal * (0.75 + blockPos * 0.25)));
    if (goalMode === 'maintain') {
      const ctlFloorTss = Math.round(refCtl * 7);
      targetWkTss = Math.max(targetWkTss, Math.min(capMax, ctlFloorTss));
    } else if (!lowAdherence && liveScale >= 0.95) {
      targetWkTss = Math.max(targetWkTss, Math.min(capMax, invWkTss));
    }
  }
  if (isTaper) {
    targetWkTss = Math.round(refBuild * (isRaceWeek ? 0.48 : 0.58));
  } else if (isTcReset) {
    targetWkTss = Math.round(Math.min(targetWkTss, refBuild) * 0.85);
  } else if (!isDeload) {
    // v17.3 (Q6) + v17.4 (N3) + CO-R3: Exempt needConsolidate / g4Active / liveCriticalRest from wkTssMin
    if (lim.wkTssEn && !g4Active && !liveCriticalRest && !needConsolidate) targetWkTss = Math.max(Math.min(lim.wkTssMin, capMax), Math.min(lim.wkTssMax, targetWkTss));
    else if (lim.wkTssEn) targetWkTss = Math.min(lim.wkTssMax, targetWkTss);
    targetWkTss = Math.min(targetWkTss, capMax);
    if (needConsolidate) targetWkTss = Math.min(targetWkTss, Math.round(Math.min(lim.wkTssEn ? lim.wkTssMax : capMax, capMax) * 0.90));
    // CO-07: Cap first week after deload to min(prevBuildTss, round(deloadTss * 1.35))
    if (contextOpts.prevDeloadTss != null && contextOpts.prevDeloadTss > 0) {
      postDeloadCap = Math.min(
        contextOpts.prevBuildTss > 0 ? contextOpts.prevBuildTss : Infinity,
        Math.round(contextOpts.prevDeloadTss * 1.35)
      );
      targetWkTss = Math.min(targetWkTss, postDeloadCap);
    }
  } else {
    // v17.3 (Q2) + v0.1.9.8: Wire gentleDeload 0.60 directly into deload target & cap vs prevBuildTss (<=0.72)
    targetWkTss = Math.round(refBuild * (cfg.gentleDeload ? 0.60 : (deloadDayDrop ? 0.61 : (goalMode === 'maintain' ? 0.68 : 0.72))));
    if (contextOpts.prevBuildTss > 0) {
      targetWkTss = Math.min(targetWkTss, Math.round(contextOpts.prevBuildTss * (cfg.gentleDeload ? 0.65 : 0.72)));
    }
  }

  const slotWeight = r => r === 'LONG' ? 1.85 : r === 'LONG_Z2' ? 1.45 : r.startsWith('HI') ? 1.05 : r === 'LOW' ? 0.62 : r === 'REC' ? 0.28 : 0;
  const totalWeight = roles.reduce((acc, r) => acc + slotWeight(r), 0) || 1;

  let indoorSatMax = (rawMaint >= 490 || satMax > 240) ? satMax : Math.min(satMax, Math.max(satMin, 195));
  // N5: True progressive seat-time cap through W6 without being bypassed by satMin
  let effSatMin = satMin;
  if (isCrossTransfer && wNum <= 6) {
    const baseSeat = Math.max(75, Math.min(165, (prod.maxRecentRideMin || 60) + wNum * 15));
    indoorSatMax = Math.min(indoorSatMax, baseSeat);
    effSatMin = Math.min(satMin, indoorSatMax);
  }

  const minWorkHiSec = (isDeload || isTaper) ? 0 : Math.min(900, Math.round(wdMax * 60 * 0.24));
  // Taper keeps short sharp intensity (does NOT forbid VO2!), while deload & maintain forbid VO2
  // CO-06 + CO-R3: When G2 / G4 / critical_rest / !liveAllowVo2 triggers, forbid ALL Z3+/Z4+ high-intensity purposes including APP_BASE/APP_FONDO
  const ALL_HI_PURPOSES = ['VO2MAX', 'APP_VO2', 'ANAEROBIC', 'HIIT', 'THRD', 'OVER_UNDER', 'SST', 'HILL_REPEATS', 'APP_HILL', 'SPRINT', 'APP_SPRINT', 'SPT', 'RPT', 'APP_CRIT', 'APP_ROAD', 'APP_FTP', 'APP_TT', 'APP_CLIMB', 'APP_GRAVEL', 'APP_GROUP', 'APP_FONDO', 'APP_BASE', 'APP_AEROBIC', 'APP_FINISH', 'APP_HEALTH', 'APP_OPENER', 'BAL', 'CLIMB_TEMPO', 'TEMPO', 'FTP_TEST', 'LOW_CADENCE_TORQUE'];
  const forbidAllHi = !!(g2Active || g4Active || liveCriticalRest || (applyLiveState && !liveAllowVo2));
  const forbidVo2 = forbidAllHi ? ALL_HI_PURPOSES : ((goalMode === 'maintain' || isDeload || !liveAllowVo2) ? ['VO2MAX', 'APP_VO2'] : []);
  const forbidIds = (isCrossTransfer && wNum <= 6) ? ['THRD_1X40', 'THRD_2X25'] : [];

  let hi1Purposes = forbidAllHi
    ? ['BASE', 'ENDURANCE', 'APP_RETURN', 'RECOVERY', 'SKILL']
    : (isDeload
      ? (cfg.gentleDeload ? ['APP_BASE', 'BASE', 'TEMPO'] : ['APP_FTP', 'APP_BASE', 'TEMPO', 'SST'])
      : (phase === '阈值与有氧上限期' || phase === '峰值整合期' ? ['THRD', 'APP_FTP', 'SST', 'APP_TT'] : ['SST', 'APP_FTP', 'THRD', 'TEMPO']));
  let hi2Purposes = forbidAllHi
    ? ['BASE', 'ENDURANCE', 'APP_RETURN', 'RECOVERY', 'SKILL']
    : (isDeload
      ? (cfg.gentleDeload ? ['APP_BASE', 'BASE'] : ['APP_FTP', 'APP_BASE', 'TEMPO'])
      : (!liveAllowVo2 ? ['BASE', 'APP_BASE', 'ENDURANCE', 'APP_AEROBIC']
        : (prod.anaPct < 6 ? ['VO2MAX', 'APP_VO2', 'OVER_UNDER', 'THRD']
          : (wNum % 2 === 1 ? ['THRD', 'OVER_UNDER', 'APP_FTP'] : ['VO2MAX', 'APP_VO2', 'OVER_UNDER']))));

  let phenotypeNote = '';
  if (!isDeload && !forbidAllHi) {
    if (isCrossTransfer && wNum <= 4) {
      hi1Purposes = ['SST', 'APP_FTP', 'TEMPO', 'APP_RETURN'];
      hi2Purposes = ['SST', 'OVER_UNDER', 'APP_FTP', 'TEMPO'];
    } else if (goalMode === 'maintain') {
      hi1Purposes = isTimeCrunched ? ['SST', 'THRD', 'APP_FTP', 'TEMPO'] : ['SST', 'TEMPO', 'APP_FTP', 'APP_BASE'];
      hi2Purposes = isTimeCrunched ? ['THRD', 'OVER_UNDER', 'SST', 'APP_FTP'] : ['SST', 'TEMPO', 'APP_FTP', 'APP_BASE'];
    } else if (goalMode === 'breakthrough') {
      hi1Purposes = ['THRD', 'APP_FTP', 'SST', 'APP_TT'];
      hi2Purposes = liveAllowVo2 ? ['VO2MAX', 'APP_VO2', 'OVER_UNDER', 'THRD'] : ['THRD', 'OVER_UNDER', 'SST'];
    } else if (goalMode === 'specialty') {
      if (specType === 'cadence') { hi1Purposes = ['LOW_CADENCE_TORQUE', 'SKILL']; hi2Purposes = ['SST', 'APP_FTP', 'THRD', 'LOW_CADENCE_TORQUE']; }
      else if (specType === 'climb') { hi1Purposes = ['APP_CLIMB', 'CLIMB_TEMPO', 'THRD']; hi2Purposes = ['APP_HILL', 'HILL_REPEATS', 'OVER_UNDER']; }
      else if (specType === 'endurance') { hi1Purposes = ['SST', 'TEMPO', 'BAL', 'APP_AEROBIC']; hi2Purposes = ['SST', 'TEMPO', 'APP_FTP', 'BAL']; }
      else if (specType === 'tt') { hi1Purposes = ['APP_TT', 'THRD', 'SST']; hi2Purposes = ['THRD', 'APP_TT', 'APP_FTP']; }
    } else if (goalMode === 'build' && STATE.refFtpStats) {
      // v17.2: PDC Rider Phenotype-driven workout selection (early blocks address limiter, late blocks sharpen strength)
      const wkgProf = computeWkgProfile(STATE.refFtpStats, STATE.settings.weight, STATE.settings.ftp);
      const rt = wkgProf.riderType;
      if (ratio <= 0.45) {
        if (rt === '冲刺爆发型') { hi1Purposes = ['SST', 'APP_FTP', 'TEMPO', 'THRD']; phenotypeNote = `画像补短(${rt}→拉长有氧TTE)`; }
        else if (rt === '计时巡航型' && liveAllowVo2) { hi2Purposes = ['VO2MAX', 'APP_VO2', 'OVER_UNDER', 'THRD']; phenotypeNote = `画像补短(${rt}→抬升5m MAP)`; }
        else if (rt === '爬坡耐力型') { hi2Purposes = liveAllowVo2 ? ['APP_HILL', 'HILL_REPEATS', 'OVER_UNDER', 'THRD'] : ['SST', 'TEMPO', 'APP_FTP']; phenotypeNote = `画像联动(${rt})`; }
        else if (rt === '突围进攻型') { hi1Purposes = ['THRD', 'APP_FTP', 'SST', 'OVER_UNDER']; phenotypeNote = `画像补短(${rt}→巩固阈值)`; }
      } else {
        if (rt === '计时巡航型') { hi1Purposes = ['APP_TT', 'THRD', 'APP_FTP', 'SST']; phenotypeNote = `画像特化(${rt}→巡航TTE)`; }
        else if (rt === '爬坡耐力型') { hi1Purposes = ['APP_CLIMB', 'THRD', 'APP_FTP', 'SST']; phenotypeNote = `画像特化(${rt}→爬坡阈值)`; }
        else if (rt === '冲刺爆发型' && liveAllowVo2) { hi2Purposes = ['OVER_UNDER', 'VO2MAX', 'APP_VO2', 'THRD']; phenotypeNote = `画像特化(${rt}→高强爆发)`; }
      }
    }
  }
  const hi3Purposes = forbidAllHi ? ['BASE', 'APP_BASE', 'ENDURANCE', 'RECOVERY'] : ['SST', 'TEMPO', 'APP_FTP', 'THRD'];

  const usedThisWeek = new Set();
  const days = [];

  for (let i = 0; i < 7; i++) {
    const r = roles[i];
    const date = addDays(wkStart, i);
    if (r === 'REST') {
      days.push({ dayIdx: i, date, workoutId: null, role: 'REST', mod: {}, skipped: false });
      continue;
    }
    const dayShareTss = Math.round(targetWkTss * (slotWeight(r) / totalWeight));
    let picked = null, uiRole = 'LOW', stBand = 5, z2Pad = 0;

    if (r.startsWith('HI')) {
      uiRole = 'HI';
      if ((liveStretch || isShock) && r === 'HI2') stBand = 3;
      if (r === 'HI2' && flt.enableFtpTest && isDeload && wNum % 8 === 0) {
        picked = CATALOG_BY_ID['FTP_RAMP_L2'] || pool[0];
      } else {
        const purp = r === 'HI1' ? hi1Purposes : (r === 'HI2' ? hi2Purposes : hi3Purposes);
        const slotTarget = (isDeload || isTaper)
          ? Math.max(20, Math.min(hiMax, dayShareTss))
          : Math.max(hiMin, Math.min(hiMax, dayShareTss));
        const slotMin = (isDeload || isTaper)
          ? Math.max(18, Math.round(slotTarget * 0.65))
          : (goalMode === 'specialty' && specType === 'cadence' && r === 'HI1' ? Math.max(30, hiMin - 15) : hiMin);
        const targetWorkHiSec = (isDeload || isTaper) ? null : Math.round(Math.min(wdMax * 60 * 0.62, 1200 + blockIdx * 240 + blockPos * 120));
        picked = pickWorkout(pool, flt, lim, {
          purposes: purp, forbidPurposes: forbidVo2, forbidIds,
          maxDur: wdMax, targetTss: slotTarget, minTss: slotMin, maxTss: (isDeload || isTaper) ? Math.max(35, Math.round(slotTarget * 1.15)) : hiMax,
          minWorkHiSec, targetWorkHiSec, preferApplied: flt.allowApplied, targetTier, preferHighDensity: isTimeCrunched, usedThisWeek, usageCounts
        }, recentIds);
      }
      if (picked && stBand < 5) {
        const testM = calcMetricsFromSegments(getEffectiveSegments(picked, flt, { stretchBand: stBand }));
        if ((lim.wdDurEn && testM.durationMin > wdMax) || (lim.wdTssEn && !isDeload && testM.tss > hiMax)) stBand = 5;
      }
    } else if (r === 'REC') {
      uiRole = 'LOW';
      if (isRaceWeek && CATALOG_BY_ID['APP_OPENER_RACE'] && !usedThisWeek.has('APP_OPENER_RACE')) {
        picked = CATALOG_BY_ID['APP_OPENER_RACE'];
      } else {
        const recTarget = (isDeload || isTaper) ? Math.max(15, Math.round(dayShareTss * 0.85)) : Math.max(18, Math.min(35, dayShareTss));
        picked = pickWorkout(pool, flt, lim, {
          role: 'REC', purposes: ['RECOVERY', 'APP_RETURN', 'APP_HEALTH', 'BASE'], forbidPurposes: ['VO2MAX', 'APP_VO2'],
          maxDur: Math.min(wdMax, 60), maxPowerPct: 70, maxWorkHiSec: 0, targetTss: recTarget, usedThisWeek, usageCounts
        }, recentIds);
      }
    } else if (r === 'LOW') {
      uiRole = 'LOW';
      const lowTarget = Math.max(20, Math.min(Math.round(wdMax * 0.72), dayShareTss));
      picked = pickWorkout(pool, flt, lim, {
        role: 'LOW', purposes: ['BASE', 'APP_RETURN', 'ENDURANCE', 'APP_HEALTH'], forbidPurposes: ['VO2MAX', 'APP_VO2'],
        maxDur: wdMax, maxPowerPct: 75, maxWorkHiSec: 0, targetTss: lowTarget, usedThisWeek, usageCounts
      }, recentIds);
    } else if (r === 'LONG' || r === 'LONG_Z2') {
      uiRole = 'LONG';
      const delSatMax = isTaper ? Math.max(55, Math.round(Math.min(indoorSatMax, satMax) * (isRaceWeek ? 0.50 : 0.62))) : (isDeload ? Math.max(effSatMin, Math.round(Math.min(indoorSatMax, satMax) * 0.78)) : indoorSatMax);
      const outdoorCands = pool.filter(w => w.p === 'OUTDOOR_55KM' && w.realDm >= Math.max(60, satMin - 15) && w.realDm <= satMax);
      const capDur = (isDeload || isTaper) ? delSatMax : (r === 'LONG_Z2' ? satMax : indoorSatMax);
      const useOutdoor = (!isDeload && !isTaper && r === 'LONG' && cfg.altSat && wNum % 2 === 0 && outdoorCands.length > 0 && !isCrossTransfer && trainCount >= 3);
      if (useOutdoor) {
        const outTarget = (lowAdherence || liveFlatLong || goalMode === 'maintain') ? Math.round(dayShareTss * 0.85) : dayShareTss;
        const allowPeakOutdoor = (goalMode === 'breakthrough' || (goalMode === 'specialty' && specType === 'climb'));
        const effOutdoor = allowPeakOutdoor ? outdoorCands : outdoorCands.filter(w => w.id !== 'OUTDOOR_65KM_HILLY_PEAK');
        picked = pickWorkout(effOutdoor.length ? effOutdoor : outdoorCands, flt, lim, {
          minDur: Math.max(60, satMin - 15), maxDur: satMax, targetTss: outTarget, targetTier, usedThisWeek
        }, recentIds);
      } else {
        const lsdPurp = (isDeload || r === 'LONG_Z2' || liveFlatLong || (isCrossTransfer && wNum === 1))
          ? ['ENDURANCE', 'BASE', 'APP_FINISH', 'APP_RETURN']
          : ((goalMode === 'specialty' && specType === 'endurance') ? ['APP_ULTRA', 'APP_FONDO', 'ENDURANCE']
            : (goalMode === 'specialty' && specType === 'tt') ? ['ENDURANCE', 'APP_FONDO']
            : ['ENDURANCE', 'APP_FONDO', 'APP_ULTRA', 'APP_FINISH', 'BASE']);
        const lsdMinDur = (isDeload || isTaper) ? Math.min(effSatMin, capDur) : effSatMin;
        const lsdPool = pool.filter(w => lsdPurp.includes(w.p) && w.realDm >= lsdMinDur && w.realDm <= capDur);
        picked = pickWorkout(lsdPool.length ? lsdPool : pool, flt, lim, {
          role: 'LONG', purposes: lsdPurp, forbidPurposes: forbidVo2,
          minDur: lsdMinDur, maxDur: capDur, targetTss: dayShareTss, targetTier,
          maxPowerPct: (isDeload || r === 'LONG_Z2' || liveFlatLong || trainCount <= 2) ? 76 : undefined,
          preferHighDensity: isTimeCrunched, usedThisWeek,
          penalizeIds: (isDeload || liveFlatLong || satMax < 150) ? [] : ['BASE_180', 'BASE_120']
        }, recentIds);
      }
      // N4 & R2: Post-pick hard duration guard for LONG slot
      if (picked) {
        const pDm = picked.realDm || picked.dm;
        if (isCrossTransfer && wNum <= 6 && pDm > capDur) {
          const safeShort = pool.filter(w => (w.realDm || w.dm) <= capDur && ['BASE','RECOVERY','APP_RETURN','ENDURANCE'].includes(w.p) && !forbidVo2.includes(w.p))
            .sort((a, b) => (b.realDm || b.dm) - (a.realDm || a.dm));
          picked = safeShort[0] || picked;
        } else if (!isDeload && !isTaper && lim.satDurEn && pDm < effSatMin) {
          const fitLong = pool.filter(w => (w.realDm || w.dm) >= effSatMin && (w.realDm || w.dm) <= capDur && !forbidVo2.includes(w.p))
            .sort((a, b) => Math.abs((a.realTss || a.tss) - dayShareTss) - Math.abs((b.realTss || b.tss) - dayShareTss));
          if (fitLong.length) picked = fitLong[0];
          else z2Pad = Math.min(45, Math.max(0, effSatMin - pDm));
        }
      }
    }
    if (picked) usedThisWeek.add(picked.id);
    days.push({ dayIdx: i, date, workoutId: picked ? picked.id : null, role: uiRole, mod: { stretchBand: stBand, repDelta: 0, z2DeltaMin: z2Pad }, skipped: false });
  }

  const calcWkTss = () => days.reduce((acc, d) => {
    if (!d.workoutId) return acc;
    return acc + calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod)).tss;
  }, 0);

  if (isRaceWeek && !hasExplicitRace && CATALOG_BY_ID['APP_OPENER_RACE'] && !days.some(d => d.workoutId === 'APP_OPENER_RACE')) {
    const preIdx = days.findIndex(d => d.role === 'HI' && d.workoutId);
    if (preIdx >= 0) { days[preIdx].workoutId = 'APP_OPENER_RACE'; days[preIdx].role = 'HI'; days[preIdx].isRaceOpener = true; }
  }
  if (prevSundayHard && days[0] && days[0].role === 'HI' && days[0].workoutId) {
    const easyW = pool.find(w => w.int === 'LOW' && (w.realDm || w.dm) <= 65) || CATALOG_BY_ID['BASE_60'] || CATALOG_BY_ID['RECOVERY_45'];
    if (easyW) { days[0].workoutId = easyW.id; days[0].role = 'LOW'; days[0].mod = {}; }
  }

  if (!isDeload && !isTaper) {
    // CO-R3 + CO-R5: Suppress wkTssMin floor on critical_rest / G4 / consolidate / post-deload week
    const suppressWkTssMin = !!(liveCriticalRest || g4Active || needConsolidate || postDeloadCap != null);
    let minAim = Math.min(capMax, (lim.wkTssEn && !suppressWkTssMin) ? Math.max(lim.wkTssMin, targetWkTss - 6) : (targetWkTss - 6));
    if (postDeloadCap != null) minAim = Math.min(minAim, postDeloadCap);
    if (calcWkTss() < minAim) {
      for (const d of days) {
        if (d.role === 'LOW' && d.workoutId && calcWkTss() < minAim) {
          const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
          const add = Math.min(30, Math.floor((wdMax - curM.durationMin) / 5) * 5);
          if (add >= 5) d.mod.z2DeltaMin += add;
        }
      }
      for (const d of days) {
        if (d.role === 'HI' && d.workoutId && calcWkTss() < minAim) {
          for (const step of [15, 10, 5]) {
            const tryMod = { ...d.mod, z2DeltaMin: (d.mod.z2DeltaMin || 0) + step };
            const tm = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, tryMod));
            if (tm.durationMin <= wdMax && tm.tss <= hiMax) { d.mod.z2DeltaMin = tryMod.z2DeltaMin; break; }
          }
        }
      }
      for (const d of days) {
        if (d.role === 'LONG' && d.workoutId && calcWkTss() < minAim) {
          const isOutdoor = d.workoutId.startsWith('OUTDOOR_');
          const capDm = isOutdoor ? satMax : indoorSatMax;
          const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
          const room = capDm - curM.durationMin;
          if (room >= 5) {
            const needed = Math.ceil((minAim - calcWkTss()) / 0.70);
            d.mod.z2DeltaMin += Math.min(room, Math.min(60, Math.ceil(needed / 5) * 5));
          }
        }
      }
    }
    if (lim.wkTssEn && calcWkTss() > lim.wkTssMax) {
      for (const d of days) {
        if (d.role === 'LOW' && d.workoutId && calcWkTss() > lim.wkTssMax) {
          d.mod.z2DeltaMin = Math.max(-20, (d.mod.z2DeltaMin || 0) - 10);
        }
      }
    }
    // v0.1.9.8: Enforce post-deload TSS ceiling so 6d maintain W5 does not overshoot target
    if (postDeloadCap != null && calcWkTss() > Math.round(postDeloadCap * 1.04)) {
      const ceil = Math.round(postDeloadCap * 1.04);
      for (let guard = 0; guard < 12 && calcWkTss() > ceil; guard++) {
        let trimmed = false;
        for (const rolePref of ['LOW', 'LONG', 'HI']) {
          for (const d of days) {
            if (d.role === rolePref && d.workoutId && calcWkTss() > ceil && (d.mod.z2DeltaMin || 0) > -25) {
              const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
              if (curM.durationMin >= 35) {
                d.mod.z2DeltaMin = Math.max(-25, (d.mod.z2DeltaMin || 0) - 10);
                trimmed = true;
                break;
              }
            }
          }
          if (trimmed) break;
        }
        if (!trimmed) break;
      }
    }
    // v0.1.9.8: Apply 64.5 TSS/h weekly density trim on non-deload >=4-day weeks (clean margin below 65.0)
    if (trainCount >= 4) {
      const calcWkMin = () => days.reduce((acc, d) => {
        if (!d.workoutId) return acc;
        return acc + calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod)).durationMin;
      }, 0);
      const wkDens = () => { const m = calcWkMin(); return m > 0 ? calcWkTss() / (m / 60) : 0; };
      for (let guard = 0; guard < 24 && wkDens() > 64.5; guard++) {
        let padded = false;
        const wkCap = lim.wkTssEn ? lim.wkTssMax : 900;
        for (const d of days) {
          if ((d.role === 'LONG' || d.role === 'LOW') && d.workoutId && (d.mod.z2DeltaMin || 0) < 60) {
            const isOut = d.workoutId.startsWith('OUTDOOR_');
            const capDm = d.role === 'LONG' ? (isOut ? satMax : indoorSatMax) : wdMax;
            const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
            if (curM.durationMin + 5 <= capDm && calcWkTss() + 4 <= wkCap) {
              d.mod.z2DeltaMin = (d.mod.z2DeltaMin || 0) + 5;
              padded = true;
              if (wkDens() <= 64.5) break;
            }
          }
        }
        if (!padded) break;
      }
      if (wkDens() > 64.5) {
        const easyZ2 = pool.filter(w => w.int === 'LOW' && /Z2|BASE|ENDUR/i.test(w.id) && (w.realDm || w.dm) >= 90)
          .sort((a, b) => (a.tss / Math.max(1, a.realDm || a.dm)) - (b.tss / Math.max(1, b.realDm || b.dm)))[0];
        if (easyZ2) {
          for (const d of days) {
            if (wkDens() <= 64.5) break;
            if (d.role === 'LONG' && d.workoutId && d.workoutId !== easyZ2.id) {
              const curW = CATALOG_BY_ID[d.workoutId];
              if (curW && (curW.int !== 'LOW' || curW.tss / Math.max(1, curW.realDm || curW.dm) > easyZ2.tss / Math.max(1, easyZ2.realDm || easyZ2.dm))) {
                const prevId = d.workoutId, prevMod = { ...d.mod };
                const prevDens = wkDens();
                d.workoutId = easyZ2.id;
                d.mod = { ...d.mod, z2DeltaMin: Math.max(0, (d.mod.z2DeltaMin || 0)) };
                if (wkDens() >= prevDens) { d.workoutId = prevId; d.mod = prevMod; }
              }
            }
          }
        }
      }
    }
  } else {
    const prevBuildCap = (isDeload && contextOpts.prevBuildTss > 0) ? Math.round(contextOpts.prevBuildTss * 0.72) : Infinity;
    const delMax = Math.min(Math.round(targetWkTss * 1.10), prevBuildCap);
    for (let guard = 0; guard < 8 && calcWkTss() > delMax; guard++) {
      let trimmed = false;
      for (const rolePref of ['LONG', 'LOW', 'HI']) {
        for (const d of days) {
          if (d.role === rolePref && d.workoutId && calcWkTss() > delMax && (d.mod.z2DeltaMin || 0) > -35) {
            const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
            if (curM.durationMin >= 35) {
              d.mod.z2DeltaMin = Math.max(-35, (d.mod.z2DeltaMin || 0) - 10);
              trimmed = true;
              break;
            }
          }
        }
        if (trimmed) break;
      }
      if (!trimmed) break;
    }
  }

  const adjNotes = [];
  const desiredHiCnt = cfg.hiPref === '1' ? 1 : (cfg.hiPref === '3' && rawTrainCount >= 6 ? 3 : (cfg.hiPref === '2' ? 2 : (rawTrainCount <= 2 ? 1 : 2)));
  const actualHiCnt = roles.filter(r => r.startsWith('HI')).length;
  if (!isDeload && !isTaper && actualHiCnt < desiredHiCnt) adjNotes.push(`受长骑与48h间隔约束，本周高强度自动调为 ${actualHiCnt} 堂`);
  if (isCrossTransfer) adjNotes.push(`跑转骑有氧转化保护（纯骑行 CTL ${prod.cyclingCtl} / 总 CTL ${prod.ctl}）`);
  if (applyLiveState && (prod.stateCode === 'OVERREACHED' || prod.stateCode === 'STRAINED')) adjNotes.push(`建表时已按保护档位排课`);
  if (lowAdherence) adjNotes.push(`上周达成率 ${adherence}% 原地巩固`);
  if (lowExecQuality) adjNotes.push(`上周执行均分 ${avgExecScore} (<75) 原地巩固`);
  if (highDecoupling) adjNotes.push(`上周平均解耦 ${avgDecoupling}% (>6%) 原地巩固`);
  if (prevSundayHard) adjNotes.push(`上周日高强→本周一已 48h 降阶保护`);
  if (phenotypeNote) adjNotes.push(phenotypeNote);
  if (isDeload && cfg.gentleDeload) adjNotes.push(`温和减量（同步降强）`);
  const focusText = isTaper
    ? `第 ${wNum} 周 · ${phase}（${trainCount} 练 · 目标 ~${targetWkTss} TSS${hasExplicitRace ? ` · 目标赛 ${cfg.raceDate}` : ''}）：训练量大幅削减 42%–52%，保留短高强刺激与赛前 T-2 Opener 激活，推升 TSB 至 +5~+25 迎接比赛。`
    : (isDeload
      ? `第 ${wNum} 周 · ${phase}（${trainCount} 练 · 目标 ~${targetWkTss} TSS）：约占强化周 ${cfg.gentleDeload ? '60%（温和降强）' : (deloadDayDrop ? '61%' : '68%')}，禁排 VO2max，清除深层疲劳促进超量补偿。`
      : `第 ${wNum} 周 · ${phase}（${trainCount} 练 · 目标 ~${targetWkTss} TSS）：${adjNotes.length ? adjNotes.join('；') + '。' : (applyLiveState ? prod.focusHint : `按 3:1 递进节奏推进「${phase}」静态计划骨架（临近当周可点击「周日滚动刷新」按届时实时状态重排）。`)}`);

  const originalDays = JSON.parse(JSON.stringify(days));
  const floorInfo = (goalMode === 'maintain' && prod.hasRealData && refCtl != null && !isDeload && !isTaper) ? { floor: Math.round(refCtl * 7 * 1.01), applied: targetWkTss >= Math.round(refCtl * 7 * 1.01) } : null;
  const finalFocusText = g4Active ? `[G4 ACWR 保护 -15% / HI-1] ${focusText}` : (floorInfo && !floorInfo.applied ? `${focusText}（维持下限 ${floorInfo.floor} TSS 受当前容量/上限约束）` : focusText);
  return { week: { weekNum: wNum, startDate: wkStart, phase, isDeload, isTaper, isRaceWeek, isShock, g4Active, floorInfo, targetWkTss, postDeloadCap, holdDown: !!(needConsolidate || isTcReset || isTaper || g4Active), audit: {}, focusText: finalFocusText, days, originalDays }, usedIds: usedThisWeek };
}

function enforceMonotonic31(weeks, prod) {
  const cfg = STATE.planConfig, flt = cfg.filters, lim = cfg.limits;
  const wdMax = lim.wdDurEn ? lim.wdDurMax : 120;
  const hiMax = lim.wdTssEn ? lim.wdTssMax : Math.round(wdMax * 1.20);
  const satMin = lim.satDurEn ? lim.satDurMin : 90;
  const satMax = lim.satDurEn ? lim.satDurMax : 240;
  const rawMaint = (prod && prod.cyclingCtl) ? Math.round(prod.cyclingCtl * 7) : 390;
  const indoorSatMax = (rawMaint >= 490 || satMax > 240) ? satMax : Math.min(satMax, Math.max(satMin, 195));
  const wkSum = wk => wk.days.reduce((a, d) => a + ((d.workoutId && !d.skipped && CATALOG_BY_ID[d.workoutId]) ? calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod)).tss : 0), 0);

  const boostWeek = (wk, minTarget) => {
    const baseCap = lim.wkTssEn ? lim.wkTssMax : 900;
    const cap = wk.postDeloadCap ? Math.min(baseCap, wk.postDeloadCap) : baseCap;
    const goal = Math.min(cap, minTarget);
    if (wkSum(wk) >= goal) return;
    for (const d of wk.days) {
      if (d.role === 'LOW' && d.workoutId && wkSum(wk) < goal) {
        const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
        const room = wdMax - curM.durationMin;
        if (room >= 5) d.mod.z2DeltaMin = (d.mod.z2DeltaMin || 0) + Math.min(room, 25);
      }
    }
    for (const d of wk.days) {
      if (d.role === 'HI' && d.workoutId && wkSum(wk) < goal) {
        for (const step of [15, 10, 5]) {
          const tryMod = { ...d.mod, z2DeltaMin: (d.mod.z2DeltaMin || 0) + step };
          const tm = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, tryMod));
          if (tm.durationMin <= wdMax && tm.tss <= hiMax) { d.mod.z2DeltaMin = tryMod.z2DeltaMin; break; }
        }
      }
    }
    for (const d of wk.days) {
      if (d.role === 'LONG' && d.workoutId && wkSum(wk) < goal) {
        const capDm = d.workoutId.startsWith('OUTDOOR_') ? satMax : indoorSatMax;
        const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod));
        const room = capDm - curM.durationMin;
        if (room >= 5) {
          const need = Math.ceil((goal - wkSum(wk)) / 0.70);
          d.mod.z2DeltaMin = (d.mod.z2DeltaMin || 0) + Math.min(room, Math.ceil(need / 5) * 5);
        }
      }
    }
    wk.originalDays = JSON.parse(JSON.stringify(wk.days));
  };

  // Group by absolute 4-week macrocycle block using wk.weekNum so continued plans align properly (C4)
  const byBlock = new Map();
  for (const wk of weeks) {
    if (!wk || wk.locked) continue;
    const bIdx = Math.floor((wk.weekNum - 1) / 4);
    const bPos = (wk.weekNum - 1) % 4;
    if (!byBlock.has(bIdx)) byBlock.set(bIdx, {});
    byBlock.get(bIdx)[bPos] = wk;
  }
  for (const blk of byBlock.values()) {
    const w1 = blk[0], w2 = blk[1], w3 = blk[2];
    if (w1 && w2 && !w1.isDeload && !w2.isDeload && !w1.isTaper && !w2.isTaper && !w2.holdDown) {
      const t1 = wkSum(w1);
      const step = Math.max(6, Math.round(t1 * (cfg.goalMode === 'maintain' ? 0.03 : 0.045)));
      if (wkSum(w2) < t1 + step) boostWeek(w2, t1 + step + 4);
      if (wkSum(w2) < t1) w2.audit = { ...(w2.audit || {}), monotonicUnmet: true, gap: t1 - wkSum(w2) };
    }
    if (w2 && w3 && !w2.isDeload && !w3.isDeload && !w2.isTaper && !w3.isTaper && !w3.holdDown) {
      const t2 = wkSum(w2);
      const step = Math.max(6, Math.round(t2 * (cfg.goalMode === 'maintain' ? 0.03 : 0.045)));
      if (wkSum(w3) < t2 + step) boostWeek(w3, t2 + step + 4);
      if (wkSum(w3) <= wkSum(w2)) {
        const longW2 = w2.days.find(d => d.role === 'LONG' && d.mod && d.mod.z2DeltaMin >= 10);
        if (longW2) { longW2.mod.z2DeltaMin -= 10; w2.originalDays = JSON.parse(JSON.stringify(w2.days)); }
      }
      if (wkSum(w3) < wkSum(w2)) w3.audit = { ...(w3.audit || {}), monotonicUnmet: true, gap: wkSum(w2) - wkSum(w3) };
    }
  }
}

// v17.3 (R1-R5): Cross-week explicit raceDate Taper & T-2 Opener post-pass
function applyExplicitRaceTaper(weeks, cfg = STATE.planConfig) {
  if (!cfg || !cfg.raceTaper || !cfg.raceDate || !Array.isArray(weeks) || !weeks.length) return '';
  const raceDate = String(cfg.raceDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raceDate)) return '';
  const firstDate = weeks[0].startDate;
  const lastDate = addDays(weeks[weeks.length - 1].startDate, 6);
  if (raceDate < firstDate || raceDate > lastDate) {
    return `赛前减量提示：目标比赛日 ${raceDate} 不在当前计划日期范围（${firstDate} ~ ${lastDate}）内，未注入赛前减量。`;
  }
  const flt = cfg.filters || {};
  const openerW = CATALOG_BY_ID['APP_OPENER_RACE'] || CATALOG_BY_ID['BASE_60'];
  const recW = CATALOG_BY_ID['RECOVERY_45'] || CATALOG_BY_ID['BASE_60'];
  const easyW = CATALOG_BY_ID['BASE_60'] || recW;
  const HARD_P = new Set(['VO2MAX','APP_VO2','THRD','APP_FTP','APP_TT','OVER_UNDER','SST','HILL_REPEATS','APP_HILL','ANAEROBIC','SPRINT','SPT','APP_SPRINT','APP_CRIT','HIIT','RPT']);
  const isHardDay = d => {
    if (!d || !d.workoutId || d.skipped) return false;
    const w = CATALOG_BY_ID[d.workoutId];
    return !!(d.role === 'HI' || (w && (w.int === 'HIGH' || HARD_P.has(w.p))));
  };

  const touchedWeeks = new Set();
  for (const wk of weeks) {
    if (!wk || wk.locked) continue;
    for (const d of wk.days) {
      const diff = dateDiffDays(raceDate, d.date);
      if (diff === 0) {
        wk.isRaceWeek = true;
        wk.isTaper = true;
        wk.phase = '赛前减量/比赛周 (Taper)';
        d.workoutId = null; d.role = 'REST'; d.mod = {}; d.skipped = false; d.isRaceDay = true;
        touchedWeeks.add(wk);
      } else if (diff === 1) {
        wk.isTaper = true;
        d.workoutId = null; d.role = 'REST'; d.mod = {}; d.skipped = false;
        touchedWeeks.add(wk);
      } else if (diff === 2) {
        wk.isTaper = true;
        if (openerW) {
          d.workoutId = openerW.id; d.role = 'HI'; d.mod = {}; d.skipped = false; d.isRaceOpener = true;
        }
        touchedWeeks.add(wk);
      } else if (diff === 3) {
        wk.isTaper = true;
        if (isHardDay(d) && recW) {
          d.workoutId = recW.id; d.role = 'REC'; d.mod = {};
        } else if (d.role === 'LONG' && d.workoutId && !d.skipped && easyW) {
          d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
        }
        touchedWeeks.add(wk);
      } else if (diff >= 4 && diff <= 6) {
        wk.isTaper = true;
        if (d.workoutId === 'APP_OPENER_RACE' && easyW) {
          d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
        } else if (d.role === 'LONG' && d.workoutId && !d.skipped && easyW) {
          d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
        } else if (d.role === 'HI' && d.workoutId && !d.skipped) {
          const wObj = CATALOG_BY_ID[d.workoutId];
          if (wObj && Array.isArray(wObj.mut) && wObj.mut.includes('REDUCE_REPETITIONS')) {
            d.mod = { ...(d.mod || {}), repDelta: -1 };
          } else if (easyW) {
            d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
          }
        }
        touchedWeeks.add(wk);
      } else if (diff >= 7 && diff <= 13) {
        wk.isTaper = true;
        if (d.workoutId === 'APP_OPENER_RACE' && easyW) {
          d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
        } else if (d.role === 'LONG' && d.workoutId && !d.skipped) {
          const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod || {}));
          if (curM.durationMin > 95) d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) - 20 };
        } else if (d.role === 'LOW' && d.workoutId && !d.skipped) {
          const curM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod || {}));
          if (curM.durationMin > 55) d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) - 10 };
        }
        touchedWeeks.add(wk);
      } else if (diff < 0) {
        if (d.workoutId === 'APP_OPENER_RACE' && easyW) {
          d.workoutId = easyW.id; d.role = 'LOW'; d.mod = {};
          touchedWeeks.add(wk);
        } else if ((diff === -1 || diff === -2) && isHardDay(d) && recW) {
          d.workoutId = recW.id; d.role = 'REC'; d.mod = {};
          touchedWeeks.add(wk);
        }
      }
    }
  }
  for (const wk of touchedWeeks) {
    if (!wk.isRaceWeek) wk.phase = '赛前减量期 (Taper)';
    if (!String(wk.focusText || '').includes('赛前减量')) {
      wk.focusText = `[赛前减量 Taper · 目标赛日 ${raceDate}] ${wk.focusText || ''}`.trim();
    }
    wk.originalDays = JSON.parse(JSON.stringify(wk.days));
  }
  return '';
}

function generateFullPlan(persist = true) {
  const cfg = STATE.planConfig;
  if (cfg.startDate) cfg.startDate = mondayOfDateStr(cfg.startDate);
  const pool = getFilteredPool(cfg.filters);
  const prod = computeProductiveState();
  const weeks = [];
  let recentIds = new Set();
  const usageCounts = {};

  let lastBuildTss = null;
  let prevDeloadTss = null;
  for (let wNum = 1; wNum <= cfg.weeks; wNum++) {
    const res = buildWeekPlan(wNum, pool, prod, recentIds, { usageCounts, prevBuildTss: lastBuildTss, prevDeloadTss });
    weeks.push(res.week);
    const wkSumTss = getWeekSummary(res.week, cfg.filters).sumTss;
    if (res.week.isDeload) {
      prevDeloadTss = wkSumTss;
    } else {
      lastBuildTss = wkSumTss;
      prevDeloadTss = null;
    }
    recentIds = res.usedIds;
    res.usedIds.forEach(id => { usageCounts[id] = (usageCounts[id] || 0) + 1; });
  }
  // v17.0 (P10) + v17.3 (S2): Mid-week generation prorates W1 by remaining training days; completed rides keep skipped=false
  const todayStr = localDateStr(new Date());
  const completedRideDates = new Set(
    (STATE.activities || [])
      .filter(a => isRideType(a.type) && (a.moving_time || 0) >= 1200)
      .map(a => (a.start_date_local || '').slice(0, 10))
  );
  const w1 = weeks[0];
  if (w1 && w1.startDate < todayStr && addDays(w1.startDate, 6) >= todayStr) {
    const totalTrain = w1.days.filter(d => !!d.workoutId).length;
    let remainTrain = 0, completedTrain = 0;
    for (const d of w1.days) {
      if (d.date < todayStr) {
        d.past = true;
        if (completedRideDates.has(d.date)) {
          d.skipped = false;
          if (d.workoutId) completedTrain++;
        } else {
          d.skipped = true;
        }
      } else if (d.workoutId) {
        remainTrain++;
      }
    }
    const activeTrainDays = remainTrain + completedTrain;
    w1.partial = true;
    w1.remainTrainDays = remainTrain;
    w1.totalTrainDays = totalTrain;
    w1.targetWkTss = totalTrain > 0 ? Math.round((w1.targetWkTss || 200) * (activeTrainDays / totalTrain)) : 0;
    w1.originalDays = JSON.parse(JSON.stringify(w1.days));
  }

  // 1-1: Deterministic post-generation Net CTL calibration (pads LOW/REC z2DeltaMin & LONG only, strictly within caps)
  let floorNote = '';
  const startCtlRef = (prod.hasRealData && !prod.isStaleWellness) ? ((prod.cyclingCtl != null && prod.cyclingCtl > 0) ? prod.cyclingCtl : prod.ctl) : null;
  if (startCtlRef != null && cfg.weeks >= 8) {
    const MODE_TARGET = { maintain: 0.0, build: 4.0, breakthrough: 7.0, specialty: 3.5 };
    const targetNet = (MODE_TARGET[cfg.goalMode || 'build'] ?? 4.0) * (cfg.weeks / 12);
    const flt = cfg.filters, lim = cfg.limits;
    const wdMax = lim.wdDurEn ? lim.wdDurMax : 120;
    const satMax = lim.satDurEn ? lim.satDurMax : 240;
    const wkMaxCap = lim.wkTssEn ? lim.wkTssMax : 9999;
    const dayMet = d => (!d.workoutId || d.skipped || !CATALOG_BY_ID[d.workoutId]) ? { tss: 0, durationMin: 0 } : calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod || {}));
    const wkTssNow = wk => wk.days.reduce((s, d) => s + dayMet(d).tss, 0);
    const projNet = () => {
      let c = startCtlRef;
      for (const wk of weeks) {
        const wt = wkTssNow(wk);
        for (let k = 0; k < 7; k++) c += (wt / 7 - c) / 42;
      }
      return +(c - startCtlRef).toFixed(2);
    };
    // P2-1: Fine-grained step-by-step padding; re-evaluate projNet() after each day & stop immediately once target reached
    let net = projNet();
    for (let pass = 0; pass < 4 && net < targetNet - 0.3; pass++) {
      let changed = false;
      for (const wk of weeks) {
        if (net >= targetNet - 0.3) break;
        if (wk.isDeload || wk.isTaper || wk.partial || wk.g4Active) continue;
        const effWkMaxCap = wk.postDeloadCap ? Math.min(wkMaxCap, wk.postDeloadCap) : wkMaxCap;
        const easyDays = wk.days.filter(d => (d.role === 'LOW' || d.role === 'REC') && d.workoutId && !d.skipped)
          .sort((a, b) => dayMet(a).durationMin - dayMet(b).durationMin).slice(0, 2);
        for (const d of easyDays) {
          if (net >= targetNet - 0.3) break;
          const curM = dayMet(d);
          const room = wdMax - curM.durationMin;
          if (room >= 10 && wkTssNow(wk) + 10 <= effWkMaxCap) {
            const addM = Math.min(15, Math.floor(room / 5) * 5);
            if (addM >= 5) {
              d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) + addM };
              changed = true;
              net = projNet();
            }
          }
        }
        if (net < targetNet - 0.3) {
          for (const d of wk.days.filter(x => x.role === 'LONG' && x.workoutId && !x.skipped)) {
            if (net >= targetNet - 0.3) break;
            const curM = dayMet(d);
            const room = satMax - curM.durationMin;
            if (room >= 10 && wkTssNow(wk) + 12 <= effWkMaxCap) {
              const addM = Math.min(15, Math.floor(room / 5) * 5);
              if (addM >= 5) {
                d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) + addM };
                changed = true;
                net = projNet();
              }
            }
          }
        }
        wk.calibratedTss = wkTssNow(wk);
        wk.originalDays = JSON.parse(JSON.stringify(wk.days));
      }
      if (!changed) break;
    }
    // C1/C2: Bidirectional downward trim (up to 8 passes, incl. HI rep-1 fallback when strongly over target) without erasing wk.targetWkTss
    for (let dpass = 0; dpass < 8 && net > targetNet + 0.5; dpass++) {
      let trimmed = false;
      for (const wk of weeks) {
        if (net <= targetNet + 0.5) break;
        if (wk.isDeload || wk.isTaper || wk.partial) continue;
        const trimTargets = wk.days.filter(d => (d.role === 'LOW' || d.role === 'LONG') && d.workoutId && !d.skipped)
          .sort((a, b) => dayMet(b).durationMin - dayMet(a).durationMin);
        for (const d of trimTargets) {
          if (net <= targetNet + 0.5) break;
          const minFloor = d.role === 'LONG' ? (lim.satDurEn ? lim.satDurMin : 90) : 40;
          const beforeM = dayMet(d).durationMin;
          if (beforeM - 10 >= minFloor) {
            d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) - 10 };
            if (dayMet(d).durationMin < beforeM) {
              trimmed = true;
              net = projNet();
            } else {
              d.mod.z2DeltaMin += 10;
            }
          }
        }
        if (net > targetNet + 1.0) {
          for (const d of wk.days.filter(x => x.role === 'HI' && x.workoutId && !x.skipped)) {
            if (net <= targetNet + 0.5) break;
            const wObj = CATALOG_BY_ID[d.workoutId];
            if (wObj && Array.isArray(wObj.mut) && wObj.mut.includes('REDUCE_REPETITIONS') && (d.mod?.repDelta || 0) > -1) {
              d.mod = { ...(d.mod || {}), repDelta: (d.mod?.repDelta || 0) - 1 };
              trimmed = true;
              net = projNet();
            }
          }
        }
        wk.calibratedTss = wkTssNow(wk);
        wk.originalDays = JSON.parse(JSON.stringify(wk.days));
      }
      if (!trimmed) break;
    }
    if (net < targetNet - 0.5) {
      floorNote = `受当前单日时长/周上限约束，预计 ${cfg.weeks} 周净 CTL 约 ${net >= 0 ? '+' : ''}${net}（目标 ${targetNet >= 0 ? '+' : ''}${targetNet.toFixed(1)}）`;
    } else if (net > targetNet + 1.0) {
      floorNote = `受当前排班与单日/周下限约束（已达可裁减底线），预计 ${cfg.weeks} 周净 CTL 约 +${net}（高于目标 ${targetNet >= 0 ? '+' : ''}${targetNet.toFixed(1)}）`;
    }
  }

  // v17.3 (Q1/Q3): Enforce intra-block monotonicity AFTER Net CTL calibration, then verify deload weeks stay lighter than prior week
  enforceMonotonic31(weeks, prod);
  {
    const fltCap = cfg.filters, limCap = cfg.limits;
    const sumWkM = wk => wk.days.reduce((acc, d) => {
      if (!d.workoutId || d.skipped || !CATALOG_BY_ID[d.workoutId]) return acc;
      const m = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], fltCap, d.mod || {}));
      return { tss: acc.tss + m.tss, min: acc.min + m.durationMin };
    }, { tss: 0, min: 0 });
    for (let wi = 1; wi < weeks.length; wi++) {
      const cur = weeks[wi], prev = weeks[wi - 1];
      if (!cur.isDeload || prev.isDeload || prev.locked || prev.partial) continue;
      const pm = sumWkM(prev);
      let cm = sumWkM(cur);
      const maxAllowedTss = Math.max(90, Math.round(pm.tss * 0.85));
      for (let guard = 0; guard < 8 && (cm.tss >= pm.tss || cm.tss > maxAllowedTss || cm.min > pm.min); guard++) {
        let trimmed = false;
        for (const d of cur.days.filter(x => (x.role === 'LONG' || x.role === 'LOW') && x.workoutId && !x.skipped)) {
          const dmNow = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], fltCap, d.mod || {})).durationMin;
          const floorMin = d.role === 'LONG' ? Math.max(60, (limCap.satDurEn ? limCap.satDurMin : 90) - 20) : 35;
          if (dmNow - 10 >= floorMin) {
            d.mod = { ...(d.mod || {}), z2DeltaMin: (d.mod?.z2DeltaMin || 0) - 10 };
            trimmed = true;
          } else if (d.role === 'LONG' && d.workoutId !== 'BASE_60' && CATALOG_BY_ID['BASE_60']) {
            d.workoutId = 'BASE_60'; d.mod = {}; trimmed = true;
          }
        }
        cm = sumWkM(cur);
        if (!trimmed) break;
      }
      cur.originalDays = JSON.parse(JSON.stringify(cur.days));
    }
  }
  const taperNote = applyExplicitRaceTaper(weeks, cfg);
  if (taperNote) floorNote = floorNote ? `${floorNote}；${taperNote}` : taperNote;

  const prevPlanForCross = STATE.plan;
  STATE.plan = {
    id: 'plan_' + Date.now().toString(36),
    createdAt: new Date().toISOString(),
    baselineCtl: prod.hasRealData ? prod.ctl : null,
    floorNote,
    weeks
  };
  STATE.undoByWeek = {};
  remapCrossByDate(weeks, prevPlanForCross);
  STATE.dismissedProposals = [];
  STATE.activeWeek = 1;
  STATE.selectedDayIdx = 0;
  if (persist) saveState();
}

