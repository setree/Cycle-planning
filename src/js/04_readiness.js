// ==================== 5. PRODUCTIVE STATE & LOAD FOCUS ENGINE ====================
function computeCyclingOnlyCtl(activities) {
  const rides = (activities || []).filter(a => isRideType(a.type));
  if (!rides.length) return { cyclingCtl: null, cycling28dWeekly: 0, maxRecentRideMin: 0 };
  const byDate = {};
  let maxRecentRideMin = 0;
  const now = new Date();
  const cut28 = new Date(now); cut28.setDate(now.getDate() - 28);
  const cut28Str = localDateStr(cut28);
  let sum28 = 0;
  for (const a of rides) {
    const dt = (a.start_date_local || '').slice(0, 10);
    if (!dt) continue;
    const load = Number(a.icu_training_load || 0);
    byDate[dt] = (byDate[dt] || 0) + load;
    if (dt >= cut28Str) {
      sum28 += load;
      const m = Math.round((a.moving_time || 0) / 60);
      if (m > maxRecentRideMin) maxRecentRideMin = m;
    }
  }
  // 180-day 42d-EMA replay for pure cycling CTL (<1.4% zero-seed residual)
  let cCtl = 0;
  const start = new Date(now); start.setDate(now.getDate() - 179);
  for (let i = 0; i < 180; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = localDateStr(d);
    cCtl = cCtl + ((byDate[ds] || 0) - cCtl) / 42;
  }
  return { cyclingCtl: +cCtl.toFixed(1), cycling28dWeekly: Math.round(sum28 / 4), maxRecentRideMin };
}

function computeProductiveState() {
  const latestW = STATE.wellness.length ? STATE.wellness[STATE.wellness.length - 1] : null;
  const hasWellness = !!(latestW && latestW.ctl != null);
  let archDelta7 = 0;
  if (STATE.weeklyCrossByWeek) {
    // v17.3 (S1): Strictly aggregate archery load within the trailing 7-day calendar window (never sum all weeks when STATE.plan=null)
    const todayArchStr = localDateStr(new Date());
    const cut7ArchStr = addDays(todayArchStr, -6);
    const seenIds = new Set();
    const allArch = Object.values(STATE.weeklyCrossByWeek).flat().filter(Boolean);
    for (const rawA of allArch) {
      const it = migrateArcheryItem(rawA);
      if (!it || !it.checked) continue;
      if (it.id && seenIds.has(it.id)) continue;
      if (it.date) {
        if (it.date < cut7ArchStr || it.date > todayArchStr) continue;
      } else {
        // Legacy fallback only if active calendar week exists
        const calCurWk = (STATE.plan && STATE.plan.weeks)
          ? STATE.plan.weeks.find(w => todayArchStr >= w.startDate && todayArchStr <= addDays(w.startDate, 6))
          : null;
        if (!calCurWk || !(STATE.weeklyCrossByWeek[calCurWk.weekNum] || []).includes(rawA)) continue;
      }
      if (it.id) seenIds.add(it.id);
      archDelta7 += Math.max(0, (it.atss || 0) - (it.nativeLoad || 0));
    }
  }
  const archCountCtl = STATE.settings.archeryCountCtl !== false;
  const archCtlBonus = (archCountCtl && archDelta7 > 0) ? +(0.30 * archDelta7 / 7).toFixed(1) : 0;
  const archAtlBonus = archDelta7 > 0 ? +(0.60 * archDelta7 / 7).toFixed(1) : 0;
  const ctl = hasWellness ? +(Number(latestW.ctl) + archCtlBonus).toFixed(1) : null;
  const atl = hasWellness ? +(Number(latestW.atl || 0) + archAtlBonus).toFixed(1) : null;
  const tsb = hasWellness ? +(ctl - atl).toFixed(1) : null;
  // v17.0: Symmetric archery weighting in ACWR prevents steady-state archery from inflating ATL/CTL by 2x
  const acwrSymArch = (archCountCtl && archDelta7 > 0) ? (0.30 * archDelta7 / 7) : 0;
  const acwr = hasWellness ? +((Number(latestW.atl || 0) + acwrSymArch) / Math.max(5, Number(latestW.ctl) + acwrSymArch)).toFixed(2) : null;
  const cycStats = computeCyclingOnlyCtl(STATE.activities);
  const cyclingCtl = cycStats.cyclingCtl;
  // Detect strong cross-sport aerobic base (e.g. long-term runner transitioning to cycling)
  const isCrossSportTransfer = !!(hasWellness && ctl >= 35 && cyclingCtl !== null && cyclingCtl < ctl * 0.50);

  // 28-day Load Focus from Intervals activities (or balanced defaults if unsynced)
  let zLow = 0, zHigh = 0, zAna = 0;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 28);
  const cutStr = localDateStr(cutoff);
  const recActs = STATE.activities.filter(a => (a.start_date_local || '').slice(0, 10) >= cutStr && isRideType(a.type));
  for (const a of recActs) {
    const zt = a.icu_zone_times || [];
    if (zt.length >= 5) {
      zLow += zoneSec(zt[0]) + zoneSec(zt[1]);
      zHigh += zoneSec(zt[2]) + zoneSec(zt[3]);
      zAna += zoneSec(zt[4]) + zoneSec(zt[5]) + zoneSec(zt[6]);
    } else {
      const m = a.moving_time || 3600;
      const iff = (a.icu_intensity || 70) / 100;
      if (iff < 0.75) zLow += m; else if (iff < 0.95) zHigh += m; else zAna += m;
    }
  }
  const tot = zLow + zHigh + zAna;
  const lowPct = tot > 0 ? Math.round(zLow * 100 / tot) : 56;
  const highPct = tot > 0 ? Math.round(zHigh * 100 / tot) : 32;
  const anaPct = tot > 0 ? Math.max(0, 100 - lowPct - highPct) : 12;

  // M1: Median-filtered noise-resistant Readiness (0-100) + HRV SD deviation
  const medianVal = arr => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const stdevVal = (arr, mu) => arr.length < 2 ? 0 : Math.sqrt(arr.reduce((acc, v) => acc + Math.pow(v - mu, 2), 0) / (arr.length - 1));

  // P2-3: Separate baseline window (excluding recent 4d) from recent 4d window; abstain SD if <7 baseline samples
  const wAll = STATE.wellness.slice(-35);
  const w14 = wAll.slice(-14);
  const wRecent = wAll.slice(-4);
  const wBase = wAll.length > 4 ? wAll.slice(0, -4) : [];
  const sleeps = w14.map(x => x.sleepSecs ? x.sleepSecs / 3600 : null).filter(v => v != null && v > 2);
  const sScores = w14.map(x => x.sleepScore != null ? Number(x.sleepScore) : null).filter(v => v != null && v > 0);
  const hrvsRecent = wRecent.map(x => x.hrv || x.hrvSDNN || null).filter(v => v != null && v > 10);
  const hrvsBase = wBase.map(x => x.hrv || x.hrvSDNN || null).filter(v => v != null && v > 10);
  const hrvs = w14.map(x => x.hrv || x.hrvSDNN || null).filter(v => v != null && v > 10);
  const rhrsRecent = wRecent.map(x => x.restingHR || null).filter(v => v != null && v > 30);
  const rhrsBase = wBase.map(x => x.restingHR || null).filter(v => v != null && v > 30);
  const rhrs = w14.map(x => x.restingHR || null).filter(v => v != null && v > 30);
  const steps7 = wAll.slice(-7).map(x => x.steps != null ? Number(x.steps) : null).filter(v => v != null && v > 0);
  const highStepDays = steps7.filter(v => v >= 12000).length;

  const lastSleep = sleeps.length ? sleeps[sleeps.length - 1] : null;
  const avgSleep = sleeps.length ? sleeps.reduce((a,b)=>a+b,0) / sleeps.length : null;
  const lastSleepScore = sScores.length ? sScores[sScores.length - 1] : null;
  const lastHrv = hrvs.length ? hrvs[hrvs.length - 1] : null;
  const hrvRecentMed = medianVal(hrvsRecent.length ? hrvsRecent : hrvs.slice(-4));
  const avgHrv = hrvsBase.length >= 4 ? (hrvsBase.reduce((a,b)=>a+b,0) / hrvsBase.length) : (hrvs.length >= 5 ? hrvs.reduce((a,b)=>a+b,0) / hrvs.length : null);
  const hrvBaseSd = hrvsBase.length >= 7 ? stdevVal(hrvsBase, avgHrv) : 0;
  const hrvDeviationSd = (hrvRecentMed != null && avgHrv != null && hrvsBase.length >= 7 && hrvBaseSd > 0.5)
    ? +((hrvRecentMed - avgHrv) / hrvBaseSd).toFixed(2) : null;
  const lastRhr = rhrs.length ? rhrs[rhrs.length - 1] : null;
  const rhrRecentMed = medianVal(rhrsRecent.length ? rhrsRecent : rhrs.slice(-4));
  const avgRhr = rhrsBase.length >= 4 ? medianVal(rhrsBase) : (rhrs.length >= 5 ? medianVal(rhrs) : null);
  const rhrDeltaBpm = (rhrRecentMed != null && avgRhr != null) ? +(rhrRecentMed - avgRhr).toFixed(1) : null;
  const rampRate = (latestW && latestW.rampRate != null) ? +Number(latestW.rampRate).toFixed(1) : null;

  // M2: G1 (Foster Monotony), G2 (48h Z5+ <= 25 min), G3 (Treff Polarization Index), G4 (ACWR > 1.5)
  const todayStr = localDateStr(new Date());
  const dailyMap = {};
  for (let i = 0; i < 7; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    dailyMap[localDateStr(d)] = 0;
  }
  const cut48h = new Date(); cut48h.setDate(cut48h.getDate() - 2);
  const cut48Str = localDateStr(cut48h);
  let z5Plus48hSec = 0;
  for (const a of STATE.activities) {
    const dt = (a.start_date_local || '').slice(0, 10);
    if (dt in dailyMap) dailyMap[dt] += Number(a.icu_training_load || 0);
    if (dt >= cut48Str && dt <= todayStr && isRideType(a.type)) {
      const zt = a.icu_zone_times || [];
      if (zt.length >= 5) {
        z5Plus48hSec += zoneSec(zt[4]) + zoneSec(zt[5]) + zoneSec(zt[6]);
      } else if ((a.icu_intensity || 0) >= 105) {
        z5Plus48hSec += Math.round((a.moving_time || 0) * 0.35);
      }
    }
  }
  const d7Arr = Object.values(dailyMap);
  const sum7 = d7Arr.reduce((a, b) => a + b, 0);
  const mean7 = sum7 / 7;
  const sd7 = stdevVal(d7Arr, mean7);
  const monotony = (sum7 >= 120 && sd7 > 1) ? +(mean7 / sd7).toFixed(2) : null;
  const z5Plus48hMin = +(z5Plus48hSec / 60).toFixed(1);
  const t1 = tot > 0 ? zLow / tot : 0, t2 = tot > 0 ? zHigh / tot : 0, t3 = tot > 0 ? zAna / tot : 0;
  const treffPi = (tot >= 3600 && t1 > 0 && t2 > 0 && t3 > 0) ? +Math.log10((t1 / t2) * t3 * 100).toFixed(2) : null;
  const guardrails = [];
  if (monotony != null && sum7 >= 200 && monotony > 2.0) {
    guardrails.push({ code: 'G1', label: `单调性偏高 (${monotony})`, detail: '近7天负荷波动过小，建议增加高低日反差或插入完全休息日', severity: 'warn' });
  }
  if (z5Plus48hMin > 25) {
    guardrails.push({ code: 'G2', label: `48h Z5+ ${z5Plus48hMin}m 超限`, detail: '近48小时高强度累计超过25分钟安全线，已自动禁用今日 VO2 课', severity: 'danger' });
  }
  // P2-1: Trigger G3 on deviation vs 55/32/13 target (highPct > 40% or lowPct < 45%), showing Z3-Z4% + Treff (2019) PI
  if (tot >= 10800 && (highPct > 40 || lowPct < 45)) {
    guardrails.push({ code: 'G3', label: `高有氧 ${highPct}% (目标32% · PI ${treffPi ?? '--'})`, detail: '近28天 Z3–Z4 超目标 +8% 或 Z1–Z2 低于目标 −10%，注意防中等强度疲劳陷阱', severity: 'info' });
  }
  if (acwr != null && acwr > 1.50) {
    guardrails.push({ code: 'G4', label: `ACWR ${acwr} > 1.5`, detail: '急性负荷高于慢性负荷 1.5 倍，排课已自动联动减量 15% 并减少 1 堂高强', severity: 'danger' });
  }
  if (steps7.length >= 4 && highStepDays >= 4) {
    guardrails.push({ code: 'STEPS', label: `步行负荷高 (${highStepDays}/7天≥1.2万步)`, detail: '近7天高频长步行/徒步，可能产生隐性下肢疲劳', severity: 'warn' });
  }

  let readiness = 76;
  if (tsb < -28) readiness -= 22;
  else if (tsb < -20) readiness -= 10;
  else if (tsb >= 0) readiness += 8;

  if (lastSleepScore != null) {
    if (lastSleepScore < 55) readiness -= 16;
    else if (lastSleepScore < 68) readiness -= 8;
    else if (lastSleepScore >= 80) readiness += 6;
  } else if (lastSleep != null) {
    if (lastSleep < 5.8) readiness -= 14;
    else if (lastSleep < 6.8) readiness -= 5;
    else if (lastSleep >= 7.5) readiness += 5;
  }

  if (hrvRecentMed != null && avgHrv != null) {
    const hrvRatio = hrvRecentMed / avgHrv;
    if (hrvRatio < 0.88 || (hrvDeviationSd != null && hrvDeviationSd <= -1.2)) readiness -= 14;
    else if (hrvRatio < 0.93 || (hrvDeviationSd != null && hrvDeviationSd <= -0.7)) readiness -= 6;
    else if (hrvRatio >= 1.03) readiness += 5;
    const lowStreak = hrvs.slice(-3).filter(v => v < avgHrv * 0.93).length;
    if (lowStreak >= 2) readiness -= 6;
  }
  if (rhrDeltaBpm != null && rhrDeltaBpm >= 4) readiness -= 8;
  if (z5Plus48hMin > 25) readiness -= 8;
  if (steps7.length >= 4 && highStepDays >= 4) readiness -= 5;
  readiness = Math.max(15, Math.min(100, Math.round(readiness)));

  // 2D STATE MACHINE: readiness (5 levels) x growth (6 levels) — decoupled daily protection vs weekly load direction
  let rCode = 'neutral', rLabel = '中性平稳', rBadgeCls = 'bg-slate-700/60 text-slate-200 border border-slate-500/40';
  let gCode = 'maintaining', gLabel = '体能维持', gBadgeCls = 'bg-sky-500/15 text-sky-300 border border-sky-500/30';
  let stateCode = 'PRODUCTIVE', status = '中性平稳 · 稳步渐进', badgeCls = 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';
  let wkScale = 1.00, allowVo2 = true, useStretch = false, flatLong = false;
  let focusHint = '准备度与体能趋势均衡，按 3:1 递进斜坡执行。';

  const lastWDateStr = latestW ? String(latestW.date || latestW.id || '').slice(0, 10) : '';
  const wellnessAgeDays = /^\d{4}-\d{2}-\d{2}$/.test(lastWDateStr) ? Math.max(0, dateDiffDays(todayStr, lastWDateStr)) : null;
  const isStaleWellness = !!(hasWellness && wellnessAgeDays != null && wellnessAgeDays > 3);

  if (!hasWellness) {
    rCode = 'neutral'; rLabel = '待同步'; rBadgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    gCode = 'maintaining'; gLabel = '待同步'; gBadgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    stateCode = 'UNSYNCED'; status = '待同步数据'; badgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    focusHint = '尚未同步 Intervals.icu 数据，当前按排班天数与时长/TSS 预算比例排课。';
  } else if (isStaleWellness) {
    rCode = 'stale'; rLabel = '数据过期'; rBadgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    gCode = 'maintaining'; gLabel = '待同步'; gBadgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    stateCode = 'STALE'; status = '数据过期 · 待同步'; badgeCls = 'bg-slate-700/60 text-slate-300 border border-slate-600';
    wkScale = 1.0; allowVo2 = true; useStretch = false; flatLong = false;
    focusHint = `最新 wellness 距今已 ${wellnessAgeDays} 天（>3 天），已暂停使用陈旧 HRV/RHR/睡眠计算准备度，请同步最新数据。`;
  } else {
    // Axis 1: Readiness (5 levels) -> controls single-day protection
    if (readiness < 45 || tsb < -28) {
      rCode = 'critical_rest'; rLabel = '极度疲劳'; rBadgeCls = 'bg-rose-500/20 text-rose-300 border border-rose-500/40';
      allowVo2 = false; useStretch = true; flatLong = true;
    } else if (readiness < 65 || tsb < -20) {
      rCode = 'tired'; rLabel = '轻度疲劳'; rBadgeCls = 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
      allowVo2 = true; useStretch = true; flatLong = false;
    } else if (readiness < 78) {
      rCode = 'neutral'; rLabel = '中性平稳'; rBadgeCls = 'bg-slate-700/70 text-slate-200 border border-slate-500/40';
    } else if (readiness < 88) {
      rCode = 'good'; rLabel = '状态良好'; rBadgeCls = 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35';
    } else {
      rCode = 'peak'; rLabel = '巅峰充沛'; rBadgeCls = 'bg-purple-500/20 text-purple-300 border border-purple-500/40';
    }

    // Axis 2: Growth (6 levels) -> controls weekly load direction
    const activeWkObj = getActiveWeek();
    if (acwr > 1.35 || (rampRate != null && rampRate > 6.5)) {
      gCode = 'overreaching'; gLabel = '过度负荷'; gBadgeCls = 'bg-rose-500/20 text-rose-300 border border-rose-500/40';
      wkScale = 0.84; allowVo2 = false; useStretch = true; flatLong = true;
    } else if (activeWkObj && activeWkObj.isTaper) {
      gCode = 'taper'; gLabel = '赛前减量'; gBadgeCls = 'bg-purple-500/20 text-purple-300 border border-purple-500/40';
      wkScale = 1.00;
    } else if (acwr < 0.85 || (rampRate != null && rampRate < -1.5)) {
      gCode = 'insufficient'; gLabel = '刺激不足'; gBadgeCls = 'bg-sky-500/20 text-sky-300 border border-sky-500/40';
      wkScale = 1.04;
    } else if (acwr >= 1.05 && acwr <= 1.25 && (rampRate == null || rampRate >= 1.5)) {
      gCode = 'optimal'; gLabel = '高效理想'; gBadgeCls = 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
      wkScale = 1.00;
    } else if (acwr >= 0.96 && acwr < 1.25 && (rampRate == null || rampRate >= 0.3)) {
      gCode = 'progressive'; gLabel = '稳步渐进'; gBadgeCls = 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      wkScale = 1.00;
    } else {
      gCode = 'maintaining'; gLabel = '体能维持'; gBadgeCls = 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
      wkScale = 1.02;
    }

    // Harmonize wkScale when readiness is critical/tired
    if (rCode === 'critical_rest') wkScale = Math.min(wkScale, 0.84);
    else if (rCode === 'tired') wkScale = Math.min(wkScale, 0.94);

    // Backward-compatible stateCode + composite 2D header status & actionable advice
    stateCode = (rCode === 'critical_rest' || gCode === 'overreaching') ? 'OVERREACHED'
      : (rCode === 'tired') ? 'STRAINED'
      : (gCode === 'insufficient') ? 'RECOVERY' : 'PRODUCTIVE';
    status = `${rLabel} · ${gLabel}`;
    badgeCls = stateCode === 'OVERREACHED' ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
      : stateCode === 'STRAINED' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
      : stateCode === 'RECOVERY' ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
      : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';

    const rAdvice = {
      critical_rest: '身体处于深度疲劳，优先安排完全休息或极轻恢复骑行',
      tired: '恢复信号偏弱，建议降一档强度并对次高强日挂恢复拉伸',
      neutral: '恢复平稳，可按计划正常推进',
      good: '恢复充沛，适合按计划稳步完成主项质量',
      peak: '巅峰准备状态，适合挑战关键阈值/VO2 课或测试'
    };
    const gAdvice = {
      insufficient: '近期刺激偏少，建议确保周中有效高强功量',
      taper: '正处于赛前减量窗口，保持短高强唤醒并充分蓄力',
      maintaining: '体能处于维持平台，如需进阶可切至增长/突破档',
      progressive: '体能稳步上升中，保持当前 3:1 节奏',
      optimal: '处于高效增长甜区，注意睡眠保障吸收',
      overreaching: '短期负荷超载，已自动触发降载与禁 VO2 保护'
    };
    focusHint = isCrossSportTransfer
      ? `强跨项有氧转化（纯骑行 CTL ${cyclingCtl} / 总 CTL ${ctl}）：${rAdvice[rCode]}。`
      : `【${rLabel} × ${gLabel}】${rAdvice[rCode]}；${gAdvice[gCode]}。`;
  }

  const sleepTxt = lastSleep != null ? `${lastSleep.toFixed(1)}h${lastSleepScore != null ? `(${Math.round(lastSleepScore)}分)` : ''}` : '--';
  const rampTxt = rampRate != null ? ` · 变化率 ${rampRate > 0 ? '+' : ''}${rampRate}/周` : '';
  const cycTxt = isCrossSportTransfer ? ` · 纯骑行 CTL ${cyclingCtl}` : '';
  if (z5Plus48hMin > 25) allowVo2 = false;
  if (monotony != null && sum7 >= 200 && monotony > 2.0) useStretch = true;
  const hrvSdTxt = hrvDeviationSd != null ? `(${hrvDeviationSd >= 0 ? '+' : ''}${hrvDeviationSd}σ)` : '';
  const wellnessSummary = `睡眠 ${sleepTxt} · HRV中位 ${hrvRecentMed != null ? Math.round(hrvRecentMed) + 'ms' + hrvSdTxt : '--'} · 静息心率 ${rhrRecentMed != null ? Math.round(rhrRecentMed) + 'bpm' : '--'}${rampTxt}${cycTxt}`;

  return {
    ctl, atl, tsb, acwr, rampRate, cyclingCtl, cycling28dWeekly: cycStats.cycling28dWeekly,
    maxRecentRideMin: cycStats.maxRecentRideMin, isCrossSportTransfer,
    lowPct, highPct, anaPct,
    rCode, rLabel, rBadgeCls, gCode, gLabel, gBadgeCls,
    stateCode, status, badgeCls, wkScale, allowVo2, useStretch, flatLong, focusHint,
    hasRealData: hasWellness || recActs.length > 0, readiness: (hasWellness && !isStaleWellness) ? readiness : null,
    wellnessAgeDays, isStaleWellness,
    lastSleep, avgSleep, lastHrv, hrvRecentMed, avgHrv, hrvDeviationSd, lastRhr, rhrRecentMed, rhrDeltaBpm,
    monotony, z5Plus48hMin, treffPi, guardrails, wellnessSummary
  };
}

