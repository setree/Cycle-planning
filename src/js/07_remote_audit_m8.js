// ==================== REMOTE PLAN MIRROR, RECONCILIATION & CONTINUATION ENGINE (R1-R4) ====================
function parseRemoteCycleTag(ev) {
  if (!ev) return { planId: null, weekNum: null, totalWeeks: null, hasTag: false, tagConflict: false };
  const ext = String(ev.external_id || '');
  const mExt = ext.match(/(?:cp|cad)_plan_([a-z0-9_]+)_w(\d+)(?:of(\d+))?_/i);
  const name = String(ev.name || '');
  const mName = name.match(/\[(?:CP|CAD)\s+W(\d+)(?:\/(\d+))?\]/i);
  const extW = mExt ? +mExt[2] : null;
  const nameW = mName ? +mName[1] : null;
  const tagConflict = !!(extW != null && nameW != null && extW !== nameW);
  if (mName || mExt) {
    // B4: When external_id and visible title [CP Wx/Y] (or legacy [CAD Wx/Y]) conflict, prefer visible title & flag conflict
    const weekNum = nameW != null ? nameW : extW;
    const totalWeeks = (mName && mName[2]) ? +mName[2] : ((mExt && mExt[3]) ? +mExt[3] : null);
    return { planId: mExt ? mExt[1] : null, weekNum, totalWeeks, hasTag: true, tagConflict };
  }
  return { planId: null, weekNum: null, totalWeeks: null, hasTag: false, tagConflict: false };
}

function mondayOfDateStr(dateStr) {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - dow);
  return localDateStr(dt);
}

function resolveRemoteWorkoutToLocal(ev) {
  const cleanName = String(ev.name || '').replace(/^\[(?:CP|CAD)[^\]]*\]\s*/i, '').trim();
  const byName = WORKOUT_CATALOG.find(w => w.n === cleanName || w.id === cleanName);
  if (byName) return { workout: byName, isStub: false };
  const stubId = 'REMOTE_' + String(ev.id || Math.random().toString(36).slice(2, 8)).replace(/[^a-zA-Z0-9_]/g, '');
  if (!CATALOG_BY_ID[stubId]) {
    const durMin = Math.max(20, Math.round((ev.moving_time || 3600) / 60));
    const tss = Math.max(10, Math.round(ev.icu_training_load || Math.round(durMin * 0.72)));
    const estIf = +Math.min(1.05, Math.max(0.55, Math.sqrt(tss / (100 * Math.max(0.25, durMin / 60))))).toFixed(2);
    const isHi = estIf >= 0.85 || /vo2|thr|sst|sweet|interval|sprint|ramp|ftp|阈值|甜区|间歇/i.test(cleanName);
    const stub = {
      id: stubId, f: 'remote', n: cleanName || 'Intervals 云端课表',
      cat: isHi ? 'HIGH-INTENSITY' : 'ENDURANCE', p: isHi ? 'THRD' : 'ENDURANCE',
      int: isHi ? 'HIGH' : 'LOW', dm: durMin, realDm: durMin, tss, realTss: tss,
      lv: 5, mlv: 1, tier: 1, tc: 1, obj: ['REMOTE'], cm: 'ERG', ms: 300, mp: Math.round(estIf * 100),
      cad: [85, 90, 95], pureCT: 0, whs: isHi ? Math.round(durMin * 25) : 0,
      mut: ['KEEP'], out: 'SUPPORTED', oalt: [], rs: null, tr: null, isRemoteStub: true,
      segs: [['S', durMin * 60, estIf, estIf, 'r', null, 'M', 0]]
    };
    CATALOG_BY_ID[stubId] = stub;
  }
  if (!STATE.remoteWorkoutStubs || typeof STATE.remoteWorkoutStubs !== 'object') STATE.remoteWorkoutStubs = {};
  STATE.remoteWorkoutStubs[stubId] = CATALOG_BY_ID[stubId];
  return { workout: CATALOG_BY_ID[stubId], isStub: true };
}

function buildRemoteAnchorWeeks(remoteEvents = STATE.remotePlannedEvents) {
  const evs = (remoteEvents || []).filter(e => e.start_date_local).sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
  if (!evs.length) return { weeks: [], hasCycleTag: false, detectedWeekNum: null, detectedTotalWeeks: null, detectedPlanId: null, defaultContinueDate: localDateStr(new Date()), usedIds: new Set(), lastHardDayIdx: null, lastWeekWasDeload: false, consecutiveHighWeeks: 0 };

  const byMon = {};
  let detectedWeekNum = null, detectedWeekMon = null, detectedTotalWeeks = null, detectedPlanId = null, hasCycleTag = false, tagConflict = false;
  const usedIds = new Set();

  for (const ev of evs) {
    const dt = ev.start_date_local.slice(0, 10);
    const mon = mondayOfDateStr(dt);
    if (!byMon[mon]) byMon[mon] = [];
    byMon[mon].push(ev);
    const tag = parseRemoteCycleTag(ev);
    if (tag.hasTag) {
      hasCycleTag = true;
      if (tag.tagConflict) tagConflict = true;
      if (tag.weekNum != null && (!detectedWeekMon || mon >= detectedWeekMon)) {
        detectedWeekNum = tag.weekNum;
        detectedWeekMon = mon;
      }
      if (tag.totalWeeks != null) detectedTotalWeeks = tag.totalWeeks;
      if (tag.planId) detectedPlanId = tag.planId;
    }
  }

  const mons = Object.keys(byMon).sort();
  const recentMons = mons.slice(-4);
  const anchorWeeks = [];
  const wkTssList = [];

  recentMons.forEach((mon, wIdx) => {
    const days = [];
    let wkTss = 0;
    for (let dIdx = 0; dIdx < 7; dIdx++) {
      const dStr = addDays(mon, dIdx);
      const dayEvs = byMon[mon].filter(e => e.start_date_local.slice(0, 10) === dStr);
      if (dayEvs.length) {
        const primary = dayEvs.sort((a, b) => (b.icu_training_load || 0) - (a.icu_training_load || 0))[0];
        const { workout } = resolveRemoteWorkoutToLocal(primary);
        if (!workout.isRemoteStub) usedIds.add(workout.id);
        const role = (workout.realDm || workout.dm) >= 105 ? 'LONG' : (workout.int === 'HIGH' ? 'HI' : 'LOW');
        wkTss += (workout.realTss || workout.tss || 0);
        days.push({ dayIdx: dIdx, date: dStr, role, workoutId: workout.id, mod: {}, skipped: false, fromRemote: true, remoteEventId: primary.id });
      } else {
        days.push({ dayIdx: dIdx, date: dStr, role: 'REST', workoutId: null, mod: {}, skipped: false, fromRemote: true });
      }
    }
    wkTssList.push(wkTss);
    anchorWeeks.push({
      weekNum: wIdx + 1, startDate: mon, phase: 'Intervals 云端锚定周',
      isDeload: false, isTaper: false, isRaceWeek: false, isShock: false, locked: true,
      targetWkTss: wkTss, holdDown: false, audit: {},
      focusText: `Intervals.icu 已同步云端锚定周（只读锁定，总负荷 ~${wkTss} TSS，不参与覆盖改写）。`,
      days, originalDays: JSON.parse(JSON.stringify(days))
    });
  });

  const lastWk = anchorWeeks[anchorWeeks.length - 1];
  if (detectedWeekNum != null && detectedWeekMon && lastWk && lastWk.startDate > detectedWeekMon) {
    const wkDelta = Math.round(dateDiffDays(lastWk.startDate, detectedWeekMon) / 7);
    if (wkDelta > 0) detectedWeekNum = detectedWeekNum + wkDelta;
  }
  const lastHardDays = lastWk ? lastWk.days.filter(d => d.role === 'HI' && d.workoutId).map(d => d.dayIdx) : [];
  const lastHardDayIdx = lastHardDays.length ? Math.max(...lastHardDays) : null;
  const avgPrevTss = wkTssList.length >= 2 ? wkTssList.slice(0, -1).reduce((a, b) => a + b, 0) / (wkTssList.length - 1) : (wkTssList[0] || 300);
  const lastWkTss = wkTssList[wkTssList.length - 1] || 0;
  const lastWeekWasDeload = wkTssList.length >= 2 && avgPrevTss > 120 && lastWkTss < avgPrevTss * 0.75;
  const consecutiveHighWeeks = wkTssList.filter(t => t >= Math.max(150, avgPrevTss * 0.85)).length;
  const defaultContinueDate = lastWk ? addDays(lastWk.startDate, 7) : localDateStr(new Date());

  return {
    weeks: anchorWeeks, hasCycleTag, tagConflict, detectedWeekNum, detectedTotalWeeks, detectedPlanId,
    defaultContinueDate, usedIds, lastHardDayIdx, lastWeekWasDeload, consecutiveHighWeeks
  };
}

function continuePlanFromRemote({ anchorWeekNum = 1, totalWeeks = null, continueStartDate = null, keepLockedWeeks = null, persist = true } = {}) {
  const cfg = STATE.planConfig;
  const rem = buildRemoteAnchorWeeks(STATE.remotePlannedEvents);
  const effTotal = Math.max(anchorWeekNum + 1, Math.min(24, Number(totalWeeks) || cfg.weeks || 12));
  cfg.weeks = effTotal;

  const startStr = continueStartDate || rem.defaultContinueDate;
  const contMon = mondayOfDateStr(startStr);
  const cycleStartDate = addDays(contMon, -anchorWeekNum * 7);

  // B1/B2: Number anchor weeks relative to the last remote anchor Monday (NOT user-edited contMon),
  // so shifting continueStartDate later never renumbers or silently drops locked anchor weeks.
  const validRemWks = rem.weeks.filter(wk => wk.startDate < contMon && wk.days.some(d => d.workoutId && !d.skipped));
  const lastAnchorMon = validRemWks.length ? validRemWks[validRemWks.length - 1].startDate : null;
  const anchorWks = Array.isArray(keepLockedWeeks)
    ? keepLockedWeeks.filter(wk => wk && wk.startDate < contMon).map(wk => JSON.parse(JSON.stringify(wk)))
    : (lastAnchorMon ? validRemWks.map(wk => {
        const weeksBeforeLast = Math.round(dateDiffDays(lastAnchorMon, wk.startDate) / 7);
        const wNum = anchorWeekNum - weeksBeforeLast;
        return { ...wk, weekNum: wNum, phase: `W${wNum} · Intervals 云端锚定` };
      }).filter(wk => wk.weekNum >= 1 && wk.weekNum <= anchorWeekNum).slice(-2) : []);

  const pool = getFilteredPool(cfg.filters);
  const prod = computeProductiveState();
  let recentIds = new Set(rem.usedIds);
  const continuedWeeks = [];

  const origStart = cfg.startDate;
  cfg.startDate = cycleStartDate;

  // v17.1: Compute adherence on last remote anchor week from synced activities for first continued week
  let remAdherence = null;
  if (anchorWks.length && (STATE.activities || []).length) {
    const lastAnc = anchorWks[anchorWks.length - 1];
    const ancEnd = addDays(lastAnc.startDate, 6);
    const ancActs = STATE.activities.filter(a => {
      const dt = (a.start_date_local || '').slice(0, 10);
      return dt >= lastAnc.startDate && dt <= ancEnd && isRideType(a.type);
    });
    const ancPlanTss = lastAnc.targetWkTss || getWeekSummary(lastAnc, cfg.filters).sumTss;
    if (ancActs.length && ancPlanTss > 0) {
      const ancActTss = Math.round(ancActs.reduce((s, a) => s + (a.icu_training_load || 0), 0));
      remAdherence = Math.round((ancActTss / ancPlanTss) * 100);
    }
  }

  const usageCountsCont = {};
  rem.usedIds.forEach(id => { usageCountsCont[id] = 1; });
  try {
    for (let wNum = anchorWeekNum + 1; wNum <= effTotal; wNum++) {
      const isFirstCont = (wNum === anchorWeekNum + 1);
      const res = buildWeekPlan(wNum, pool, prod, recentIds, { applyLiveState: isFirstCont, adherence: isFirstCont ? remAdherence : null, usageCounts: usageCountsCont });
      res.usedIds.forEach(id => { usageCountsCont[id] = (usageCountsCont[id] || 0) + 1; });
      const wk = res.week;

      if (isFirstCont && rem.lastWeekWasDeload && wk.isDeload) {
        wk.isDeload = false;
        wk.phase = '块周期构建期（跳过重复减量）';
      }
      if (isFirstCont && rem.lastHardDayIdx === 6 && wk.days[0] && wk.days[0].role === 'HI' && wk.days[0].workoutId) {
        const easyW = pool.find(w => w.int === 'LOW' && (w.realDm || w.dm) <= 65) || CATALOG_BY_ID['BASE_60'] || CATALOG_BY_ID['RECOVERY_45'];
        if (easyW) {
          wk.days[0].workoutId = easyW.id;
          wk.days[0].role = 'LOW';
          wk.days[0].mod = {};
          wk.focusText = `[跨周48h保护: 上周日云端高强] ${wk.focusText}`;
        }
      }
      if (isFirstCont && startStr > contMon) {
        const totTr = wk.days.filter(d => !!d.workoutId).length;
        let remTr = 0;
        for (const d of wk.days) {
          if (d.date < startStr) { d.skipped = true; d.past = true; }
          else if (d.workoutId) remTr++;
        }
        wk.partial = true;
        wk.remainTrainDays = remTr;
        wk.totalTrainDays = totTr;
        wk.targetWkTss = totTr > 0 ? Math.round((wk.targetWkTss || 200) * (remTr / totTr)) : 0;
      }

      wk.originalDays = JSON.parse(JSON.stringify(wk.days));
      continuedWeeks.push(wk);
      recentIds = res.usedIds;
    }
  } finally {
    cfg.startDate = origStart;
  }

  enforceMonotonic31(continuedWeeks, prod);
  const allWeeks = [...anchorWks, ...continuedWeeks];
  const taperNoteCont = applyExplicitRaceTaper(allWeeks, cfg);

  const prevPlanForCross = STATE.plan;
  STATE.plan = {
    id: rem.detectedPlanId || ('plan_' + Date.now().toString(36)),
    createdAt: new Date().toISOString(),
    baselineCtl: prod.hasRealData ? prod.ctl : null,
    continuedFromRemote: true,
    cycleStartDate,
    floorNote: taperNoteCont || '',
    weeks: allWeeks
  };
  STATE.undoByWeek = {};
  remapCrossByDate(allWeeks, prevPlanForCross);
  STATE.dismissedProposals = [];
  STATE.activeWeek = continuedWeeks.length ? continuedWeeks[0].weekNum : (allWeeks[0] ? allWeeks[0].weekNum : 1);
  STATE.selectedDayIdx = 0;
  if (persist) saveState();
  return STATE.plan;
}

function openContinueFromRemoteModal() {
  const rem = buildRemoteAnchorWeeks(STATE.remotePlannedEvents);
  if (!rem.weeks.length) {
    toast('未检测到 Intervals.icu 云端课表，请先在顶部点击「同步数据」', 'warn');
    return;
  }
  const defAnchor = rem.detectedWeekNum || 1;
  const conflictWarn = rem.tagConflict
    ? `<div class="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded-lg px-3 py-2">注意：检测到云端事件 <code>external_id</code> 与标题 <code>[CP Wx/Y]</code> 周号不一致，已优先按可见标题识别为 W${defAnchor}，请核对下方周次。</div>` : '';
  const cycleDoneWarn = (rem.detectedTotalWeeks && defAnchor >= rem.detectedTotalWeeks)
    ? `<div class="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/35 rounded-lg px-3 py-2">提示：云端已达原定第 ${defAnchor}/${rem.detectedTotalWeeks} 周末。如需继续延伸可调大总周数，或直接前往「排课工具」开启新周期。</div>` : '';
  const defTotal = Math.max(defAnchor + 1, Math.min(24, rem.detectedTotalWeeks || STATE.planConfig.weeks || 12));
  const defStart = rem.defaultContinueDate;
  const remRangeTxt = rem.weeks.map(w => w.startDate.slice(5)).join('、');
  const tagHint = rem.hasCycleTag
    ? `<div class="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">已自动识别周期标签：云端最后一周为 <strong>W${defAnchor}</strong>${rem.detectedTotalWeeks ? ` / 共 ${rem.detectedTotalWeeks} 周` : ''}（可按需手动调整）。</div>`
    : `<div class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/35 rounded-lg px-3 py-2">未检测到周期周数标签（[CP Wx/Y]），请手动指定续写起始日期与当前所处周次。</div>`;

  const body = `
    <div class="space-y-3">
      ${tagHint}
      ${conflictWarn}
      ${cycleDoneWarn}
      <div class="text-xs text-slate-400">已检测到 Intervals.icu 云端课表周（周一：${esc(remRangeTxt)}）；将按周期周序锁定最多最近 <strong>2</strong> 个有效周期内锚定周（低于 W1 的历史旧周自动忽略），并继承去重与跨周 48h 高强保护。</div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <label class="block">续写起始日期
          <input type="date" id="rem-cont-date" value="${defStart}" min="${defStart}" class="w-full mt-1 px-2 py-1.5 font-mono">
        </label>
        <label class="block">云端最后一周视为第几周
          <input type="number" id="rem-anchor-wk" value="${defAnchor}" min="1" max="23" class="w-full mt-1 px-2 py-1.5 font-mono">
        </label>
        <label class="block">计划总周数
          <input type="number" id="rem-total-wk" value="${defTotal}" min="4" max="24" class="w-full mt-1 px-2 py-1.5 font-mono">
        </label>
      </div>
      <div id="rem-phase-preview" class="text-[11px] font-mono text-sky-300 bg-[#0b1018] border border-garmin-border rounded-lg p-2.5"></div>
    </div>`;

  openModal('从 Intervals.icu 导入并续写后续周', body, [
    { label: '取消' },
    {
      label: '确认导入并续写',
      cls: 'px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
      onClick: () => {
        const rawDt = document.getElementById('rem-cont-date').value || defStart;
        const dt = rawDt < defStart ? defStart : rawDt;
        if (rawDt < defStart) toast(`续写起始日不能早于最后锚定周次周，已自动对齐至 ${defStart}`, 'warn');
        const aw = Math.max(1, Math.min(23, +document.getElementById('rem-anchor-wk').value || defAnchor));
        const tw = Math.max(aw + 1, Math.min(24, +document.getElementById('rem-total-wk').value || defTotal));
        continuePlanFromRemote({ anchorWeekNum: aw, totalWeeks: tw, continueStartDate: dt, persist: true });
        if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
      renderAll();
        switchTab('workouts');
        toast(`已锁定云端锚定周并续写 W${aw + 1}–W${tw}（共 ${tw - aw} 周）！`, 'ok');
      }
    }
  ]);

  const updPrev = () => {
    const dt = document.getElementById('rem-cont-date')?.value || defStart;
    const contMon = mondayOfDateStr(dt < defStart ? defStart : dt);
    const aw = Math.max(1, Math.min(23, +document.getElementById('rem-anchor-wk').value || defAnchor));
    const tw = Math.max(aw + 1, Math.min(24, +document.getElementById('rem-total-wk').value || defTotal));
    const deloadOn = STATE.planConfig.deloadLock;
    const validW = rem.weeks.filter(w => w.startDate < contMon);
    const lastMon = validW.length ? validW[validW.length - 1].startDate : null;
    const lockedPreview = lastMon
      ? validW.map(w => ({ wNum: aw - Math.round(dateDiffDays(lastMon, w.startDate) / 7), mon: w.startDate }))
          .filter(x => x.wNum >= 1 && x.wNum <= aw).slice(-2)
          .map(x => `W${x.wNum}(${x.mon.slice(5)})`).join('、')
      : '无';
    const gapWks = (lastMon && contMon > addDays(lastMon, 7)) ? Math.round(dateDiffDays(contMon, addDays(lastMon, 7)) / 7) : 0;
    const gapTxt = gapWks > 0 ? ` → [中间留空 ${gapWks} 周]` : '';
    const seq = [];
    for (let w = aw + 1; w <= tw; w++) {
      const isD = deloadOn && w % 4 === 0;
      seq.push(`W${w}${isD ? '(减量)' : ''}`);
    }
    const el = document.getElementById('rem-phase-preview');
    if (el) el.textContent = `锁定：${lockedPreview}${gapTxt} → 从 ${contMon.slice(5)} 续写：${seq.join(' · ')}`;
  };
  updPrev();
  ['rem-cont-date', 'rem-anchor-wk', 'rem-total-wk'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.addEventListener('input', updPrev); el.addEventListener('change', updPrev); }
  });
}

// ==================== M4: TiZ 0-100 EXECUTION SCORE (Domestique-inspired) ====================
function computeExecutionScore(act, plan = STATE.plan, remoteEvents = STATE.remotePlannedEvents) {
  if (!act) return null;
  const dt = (act.start_date_local || '').slice(0, 10);
  let w = null, pm = null, sourceLabel = '本地计划';

  const remList = remoteEvents || [];
  const remMatch = remList.find(e => e.paired_activity_id && String(e.paired_activity_id) === String(act.id))
                || remList.find(e => (e.start_date_local || '').slice(0, 10) === dt);
  if (remMatch) {
    const resolved = resolveRemoteWorkoutToLocal(remMatch);
    w = resolved.workout;
    pm = {
      durationMin: remMatch.moving_time ? Math.round(remMatch.moving_time / 60) : (w.realDm || w.dm),
      tss: remMatch.icu_training_load ? Math.round(remMatch.icu_training_load) : (w.realTss || w.tss)
    };
    sourceLabel = 'Intervals 云端课表';
  } else if (plan && plan.weeks) {
    let matchedDay = null;
    for (const wk of plan.weeks) {
      const f = wk.days.find(d => d.date === dt && d.workoutId && !d.skipped);
      if (f) { matchedDay = f; break; }
    }
    if (matchedDay && CATALOG_BY_ID[matchedDay.workoutId]) {
      w = CATALOG_BY_ID[matchedDay.workoutId];
      pm = calcMetricsFromSegments(getEffectiveSegments(w, STATE.planConfig.filters, matchedDay.mod || {}));
    }
  }
  if (!w || !pm) return null;
  const actMin = (act.moving_time || 0) / 60;
  const actTss = Number(act.icu_training_load || 0);

  const durRatio = pm.durationMin > 0 ? actMin / pm.durationMin : null;
  const loadRatio = pm.tss > 0 ? actTss / pm.tss : null;

  const pType = (w.p || '').toUpperCase();
  // P1-1: Complete 38-key mapping aligned with exact runtime WORKOUT_CATALOG w.p values
  const bandMap = {
    VO2MAX: { idxs: [4, 5], exp: 0.25 }, APP_VO2: { idxs: [4, 5], exp: 0.25 },
    HIIT: { idxs: [4, 5], exp: 0.24 }, RPT: { idxs: [4, 5], exp: 0.24 },
    THRD: { idxs: [2, 3], exp: 0.42 }, APP_FTP: { idxs: [2, 3, 4], exp: 0.40 },
    APP_TT: { idxs: [3, 4], exp: 0.42 }, APP_OPENER: { idxs: [3, 4, 5], exp: 0.18 },
    OVER_UNDER: { idxs: [3, 4], exp: 0.40 }, HILL_REPEATS: { idxs: [3, 4], exp: 0.42 },
    APP_HILL: { idxs: [3, 4], exp: 0.42 }, APP_CLIMB: { idxs: [2, 3, 4], exp: 0.42 },
    SST: { idxs: [2, 3], exp: 0.45 }, TEMPO: { idxs: [2, 3], exp: 0.45 },
    CLIMB_TEMPO: { idxs: [2, 3], exp: 0.45 }, BAL: { idxs: [1, 2, 3], exp: 0.55 },
    LOW_CADENCE_TORQUE: { idxs: [2, 3], exp: 0.40 }, FTP_TEST: { idxs: [3, 4], exp: 0.35 },
    SPRINT: { idxs: [5, 6], exp: 0.10 }, SPT: { idxs: [5, 6], exp: 0.10 },
    APP_SPRINT: { idxs: [5, 6], exp: 0.10 }, APP_FINISH: { idxs: [4, 5, 6], exp: 0.15 },
    ANAEROBIC: { idxs: [4, 5, 6], exp: 0.18 }, APP_CRIT: { idxs: [4, 5, 6], exp: 0.20 },
    ENDURANCE: { idxs: [0, 1], exp: 0.72 }, BASE: { idxs: [0, 1], exp: 0.72 },
    APP_BASE: { idxs: [0, 1], exp: 0.72 }, APP_AEROBIC: { idxs: [0, 1], exp: 0.70 },
    APP_RETURN: { idxs: [0, 1], exp: 0.78 }, APP_HEALTH: { idxs: [0, 1], exp: 0.75 },
    APP_ULTRA: { idxs: [0, 1, 2], exp: 0.72 }, APP_FONDO: { idxs: [1, 2], exp: 0.65 },
    APP_GRAVEL: { idxs: [1, 2, 3], exp: 0.65 }, APP_GROUP: { idxs: [1, 2, 3], exp: 0.60 },
    APP_ROAD: { idxs: [1, 2, 3], exp: 0.60 }, OUTDOOR_55KM: { idxs: [1, 2, 3], exp: 0.65 },
    RECOVERY: { idxs: [0, 1], exp: 0.80 }, SKILL: { idxs: [0, 1], exp: 0.75 }
  };
  const bSpec = bandMap[pType] || (w.int === 'LOW' ? { idxs: [0, 1], exp: 0.70 } : { idxs: [2, 3, 4], exp: 0.38 });
  const zt = act.icu_zone_times || [];
  let tizRatio = null;
  if (zt.length >= 5) {
    const totZ = zt.slice(0, 7).reduce((s, z) => s + zoneSec(z), 0);
    if (totZ > 300) {
      const inBand = bSpec.idxs.reduce((s, idx) => s + zoneSec(zt[idx]), 0);
      tizRatio = (inBand / totZ) / bSpec.exp;
    }
  }

  const parts = [];
  if (durRatio != null) parts.push({ w: 0.30, v: Math.min(1, durRatio) });
  if (loadRatio != null && actTss > 0) parts.push({ w: 0.30, v: Math.min(1, loadRatio) });
  if (tizRatio != null) parts.push({ w: 0.40, v: Math.min(1, tizRatio) });
  if (!parts.length) return null;
  const wSum = parts.reduce((a, p) => a + p.w, 0);
  const score = Math.round(100 * parts.reduce((a, p) => a + (p.w / wSum) * p.v, 0));

  let verdict = 'ON_TARGET', label = '精准达标', badgeCls = 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40';
  if ((loadRatio != null && loadRatio > 1.25) || (durRatio != null && durRatio > 1.30)) {
    verdict = 'OVER_EXECUTED'; label = '超额完成'; badgeCls = 'bg-amber-500/15 text-amber-300 border border-amber-500/40';
  } else if (score < 65) {
    verdict = 'UNDER_EXECUTED'; label = '完成度偏低'; badgeCls = 'bg-rose-500/15 text-rose-300 border border-rose-500/40';
  } else if (score < 82) {
    verdict = 'PARTIAL'; label = '基本达标'; badgeCls = 'bg-sky-500/15 text-sky-300 border border-sky-500/40';
  }
  return {
    score, verdict, label, badgeCls, matchedWorkoutName: w.n, sourceLabel,
    axes: {
      durPct: durRatio != null ? Math.round(durRatio * 100) : null,
      loadPct: loadRatio != null && actTss > 0 ? Math.round(loadRatio * 100) : null,
      tizPct: tizRatio != null ? Math.round(Math.min(1.25, tizRatio) * 100) : null
    }
  };
}

// ==================== M5: 12 INDEPENDENT PLAN INVARIANTS AUDIT ====================
function auditPlanInvariants(plan = STATE.plan, cfg = STATE.planConfig) {
  if (!plan || !plan.weeks || !plan.weeks.length) return { passed: 0, total: 12, items: [] };
  const flt = cfg.filters, lim = cfg.limits;
  const tdSet = new Set(cfg.trainDays || [0, 1, 3, 4, 5]);
  // P1-2: Strict content-based invariant criteria
  const HARD_P = new Set(['VO2MAX','APP_VO2','THRD','APP_FTP','APP_TT','OVER_UNDER','SST','HILL_REPEATS','APP_HILL','ANAEROBIC','SPRINT','SPT','APP_SPRINT','APP_CRIT','HIIT','RPT']);
  const isHardW = (w, m) => !!(w && (w.int === 'HIGH' || HARD_P.has(w.p) || (m && m.ifVal >= 0.85)));

  const violations = {
    hard_day_spacing: [], weekly_volume_cap: [], under_delivery: [], rest_days_respected: [],
    daily_duration_cap: [], slot_file_coherence: [], easy_slot_content: [], hard_share_cap: [],
    stepback_lightest: [], stepback_looks_lighter: [], acwr_ramp_cap: [], no_empty_training_week: []
  };

  const wkTotals = [];
  let prevLastHardIdx = null;
  for (let wi = 0; wi < plan.weeks.length; wi++) {
    const wk = plan.weeks[wi];
    let wkTss = 0, wkMin = 0, hardTss = 0, sesCnt = 0;
    const hardDays = [];
    for (const d of wk.days) {
      const isTaperExempt = !!(d.isRaceOpener || d.workoutId === 'APP_OPENER_RACE' || (wk.isRaceWeek && d.role === 'REC'));
      if (!wk.locked && !tdSet.has(d.dayIdx) && d.workoutId && !d.skipped && !isTaperExempt) violations.rest_days_respected.push(`W${wk.weekNum}D${d.dayIdx+1}`);
      if (d.role === 'REST' && d.workoutId && !d.skipped) violations.slot_file_coherence.push(`W${wk.weekNum}D${d.dayIdx+1}:REST挂课`);
      if (!d.workoutId || d.skipped) continue;
      const w = CATALOG_BY_ID[d.workoutId];
      if (!w) { violations.slot_file_coherence.push(`W${wk.weekNum}:${d.workoutId}`); continue; }
      sesCnt++;
      const m = calcMetricsFromSegments(getEffectiveSegments(w, flt, d.mod || {}));
      wkTss += m.tss; wkMin += m.durationMin;
      const hardContent = isHardW(w, m);
      if (d.role === 'HI' || (d.role !== 'LONG' && hardContent)) { hardDays.push(d.dayIdx); hardTss += m.tss; }
      if ((d.role === 'LOW' || d.role === 'REC') && hardContent) violations.easy_slot_content.push(`W${wk.weekNum}D${d.dayIdx+1}:${w.p}`);
      const stretchPad = (d.mod && d.mod.stretchBand && d.mod.stretchBand <= 2) ? 30 : ((d.mod && d.mod.stretchBand && d.mod.stretchBand < 5) ? 18 : 8);
      if (d.role !== 'LONG' && lim.wdDurEn && m.durationMin > lim.wdDurMax + stretchPad) violations.daily_duration_cap.push(`W${wk.weekNum}D${d.dayIdx+1}:${m.durationMin}m`);
      if (d.role === 'LONG' && lim.satDurEn && m.durationMin > lim.satDurMax + 15) violations.daily_duration_cap.push(`W${wk.weekNum}L:${m.durationMin}m`);
    }
    const hasRedFlagSkip = wk.days.some(d => d.redFlagSkipped);
    const hasReturnRamp = wk.days.some(d => d._returnRampHold || d._returnRamp);
    if (sesCnt === 0 && !wk.partial && !wk.isRaceWeek && !hasRedFlagSkip && !hasReturnRamp) violations.no_empty_training_week.push(`W${wk.weekNum}`);
    if (!wk.isDeload && !wk.isTaper && !wk.partial && !wk.locked && !hasRedFlagSkip && !hasReturnRamp) {
      if (wkTss < 90 || (wk.targetWkTss && wk.targetWkTss > 150 && wkTss < wk.targetWkTss * 0.50)) {
        violations.under_delivery.push(`W${wk.weekNum}:${wkTss}/${wk.targetWkTss || '?'}`);
      }
    }
    const maxCapTol = Math.max(Math.round(lim.wkTssMax * 1.05), lim.wkTssMax + 15);
    if (lim.wkTssEn && wkTss > maxCapTol) violations.weekly_volume_cap.push(`W${wk.weekNum}:${wkTss}`);
    if (hardDays.length > 3 || (!wk.isTaper && !wk.partial && sesCnt >= 4 && wkTss > 0 && (hardTss / wkTss) > 0.60)) {
      violations.hard_share_cap.push(`W${wk.weekNum}:${hardDays.length}堂/${Math.round(hardTss*100/Math.max(1,wkTss))}%`);
    }
    if (!wk.isTaper && !wk.isDeload && !wk.partial && !wk.locked && sesCnt >= 4 && wkMin > 0 && (wkTss / (wkMin / 60)) > 65) {
      violations.hard_share_cap.push(`W${wk.weekNum}:密度${Math.round(wkTss / (wkMin / 60))}TSS/h>65`);
    }
    for (let i = 0; i < hardDays.length; i++) {
      for (let j = i + 1; j < hardDays.length; j++) {
        if (Math.abs(hardDays[i] - hardDays[j]) < 2) violations.hard_day_spacing.push(`W${wk.weekNum}`);
      }
    }
    if (prevLastHardIdx !== null && hardDays.length > 0 && ((hardDays[0] + 7) - prevLastHardIdx) < 2) {
      violations.hard_day_spacing.push(`W${wk.weekNum - 1}->W${wk.weekNum}`);
    }
    prevLastHardIdx = hardDays.length ? Math.max(...hardDays) : null;
    wkTotals.push({ wk, wkTss, wkMin, hasRedFlagSkip });
  }
  for (let i = 1; i < wkTotals.length; i++) {
    const cur = wkTotals[i], prev = wkTotals[i - 1];
    if (cur.wk.isDeload && !prev.wk.isDeload && !prev.wk.locked && !prev.wk.isTaper && !prev.wk.isRaceWeek) {
      if (cur.wkTss >= prev.wkTss) violations.stepback_lightest.push(`W${cur.wk.weekNum}`);
      if (cur.wkMin > prev.wkMin + 15) violations.stepback_looks_lighter.push(`W${cur.wk.weekNum}`);
    }
    if (!cur.wk.isDeload && !cur.wk.locked && !cur.wk.isTaper && !cur.wk.isRaceWeek && !prev.wk.isTaper && !prev.wk.isRaceWeek && !cur.hasRedFlagSkip && i >= 3) {
      const prevWin = wkTotals.slice(Math.max(0, i - 4), i).filter(x => !x.wk.locked && !x.wk.isTaper && !x.wk.isRaceWeek && !x.hasRedFlagSkip);
      if (prevWin.length >= 3) {
        const avg4 = prevWin.reduce((s, x) => s + x.wkTss, 0) / prevWin.length;
        if (avg4 > 60 && cur.wkTss / avg4 > 1.50) violations.acwr_ramp_cap.push(`W${cur.wk.weekNum}:${(cur.wkTss/avg4).toFixed(2)}`);
      }
    }
  }
  const meta = [
    ['hard_day_spacing', '高强度间隔 ≥48h'],
    ['weekly_volume_cap', '周总负荷不超上限'],
    ['under_delivery', '正常周无异常空载'],
    ['rest_days_respected', '非训练日严格留空'],
    ['daily_duration_cap', '单日时长不超硬帽'],
    ['slot_file_coherence', '全部课程ID有效可解析'],
    ['easy_slot_content', '轻松/恢复槽无高强渗透'],
    ['hard_share_cap', '周高强课 ≤3 堂'],
    ['stepback_lightest', '减量周 TSS 低于前周'],
    ['stepback_looks_lighter', '减量周时长不高于前周'],
    ['acwr_ramp_cap', '周预测 ACWR ≤1.50'],
    ['no_empty_training_week', '无完全空白训练周']
  ];
  const items = meta.map(([id, name]) => ({
    id, name, ok: violations[id].length === 0,
    detail: violations[id].length ? `异常: ${violations[id].slice(0, 3).join(', ')}` : '通过'
  }));
  return { passed: items.filter(x => x.ok).length, total: items.length, items };
}

// ==================== M9: CAPACITY FLOOR FTP DECAY MODEL (Apex-Velo-Lab) ====================
function computeCapacityFloorFtp(activities = STATE.activities, currentFtp = STATE.settings.ftp || 175, curve90d = STATE.powerCurve90d) {
  const todayStr = localDateStr(new Date());
  let best = null;
  for (const a of (activities || [])) {
    if (!isRideType(a.type)) continue;
    const dt = (a.start_date_local || '').slice(0, 10);
    if (!dt) continue;
    const daysSince = dt <= todayStr ? Math.round((new Date(todayStr + 'T00:00:00') - new Date(dt + 'T00:00:00')) / 86400000) : 0;
    if (daysSince > 90) continue;
    const sec = Number(a.moving_time || 0);
    const np = Number(a.icu_weighted_avg_watts || a.icu_average_watts || a.average_watts || 0);
    if (sec < 1200 || np <= 0) continue;
    const mult = sec >= 3600 ? 1.00 : (sec >= 2700 ? 0.97 : 0.93);
    const rawFloor = Math.round(np * mult);
    const decayed = daysSince > 14 ? Math.round(rawFloor * Math.pow(0.997, daysSince - 14)) : rawFloor;
    if (!best || decayed > best.decayedFloor) {
      best = { rawFloor, decayedFloor: decayed, daysSince, sourceDate: dt, sourceName: a.name || a.type, lowConfidence: rawFloor < currentFtp * 0.85, basis: 'ride_np' };
    }
  }
  if (curve90d && curve90d.secs && curve90d.secs.length) {
    const p60 = expectedPowerFromCurve(curve90d, 3600) || 0;
    const p45 = expectedPowerFromCurve(curve90d, 2700) || 0;
    const p20 = expectedPowerFromCurve(curve90d, 1200) || 0;
    const pdcRaw = Math.round(Math.max(p60, 0.97 * p45, 0.93 * p20));
    if (pdcRaw > 0 && (!best || pdcRaw > best.rawFloor)) {
      const ds = best ? best.daysSince : 0;
      const dec = ds > 14 ? Math.round(pdcRaw * Math.pow(0.997, ds - 14)) : pdcRaw;
      best = { rawFloor: pdcRaw, decayedFloor: dec, daysSince: ds, sourceDate: best ? best.sourceDate : todayStr, sourceName: '90d PDC (P60/P45/P20)', lowConfidence: pdcRaw < currentFtp * 0.85, basis: 'pdc_90d' };
    }
  }
  return best;
}

// ==================== M8: NON-SILENT ADJUSTMENT PROPOSALS ====================
// P2-4: Priority ladder (P1 HI > P2 LONG > P3 LOW > P4 REC) for drop/refit ordering
function planPriority(role) {
  return role === 'HI' ? 1 : role === 'LONG' ? 2 : role === 'LOW' ? 3 : 4;
}
function dropLowestPrioritySessions(wk, count = 1) {
  if (!wk || !wk.days || count <= 0) return [];
  const active = wk.days.filter(d => d.workoutId && !d.skipped && !d.past && planPriority(d.role) >= 3)
    .sort((a, b) => planPriority(b.role) - planPriority(a.role));
  const dropped = [];
  for (const d of active.slice(0, count)) { d.skipped = true; dropped.push(d.dayIdx); }
  return dropped;
}

function buildPlanProposals() {
  if (!STATE.plan || !STATE.plan.weeks || !STATE.plan.weeks.length) return [];
  const dismissed = new Set(STATE.dismissedProposals || []);
  const proposals = [];
  const todayStr = localDateStr(new Date());
  const prod = computeProductiveState();
  const curWk = STATE.plan.weeks.find(w => todayStr >= w.startDate && todayStr <= addDays(w.startDate, 6)) || getActiveWeek();

  // v17.0 + v0.1.9.3: 3-tier Body Red-Flag & Injury Interceptor (with locked-week guard & 7d lookahead)
  const inj = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, todayStr);
  const bf = inj.code;
  const suppressMissedHi = inj.level === 'red' || (bf === 'joint' && ((inj.vas != null && inj.vas >= 3) || inj.redFlags || inj.isChronic));
  if (curWk && (inj.level === 'red' || inj.level === 'yellow')) {
    const todayDay = curWk.days.find(d => d.date === todayStr && d.workoutId && !d.skipped);
    const shouldIntercept = todayDay && (
      inj.restriction === 'rest' ||
      (inj.restriction === 'no_hi_long' && (todayDay.role === 'HI' || todayDay.role === 'LONG')) ||
      (inj.restriction === 'no_hi' && todayDay.role === 'HI')
    );
    if (shouldIntercept) {
      const pid = `body_redflag_${curWk.weekNum}_${todayDay.dayIdx}_${todayStr}_${bf}_${inj.restriction}_${inj.site || 'none'}_${inj.vas ?? 'na'}_${inj.redFlags ? 1 : 0}_${curWk.locked ? 'lk' : 'op'}`;
      if (!dismissed.has(pid)) {
        const isLocked = !!curWk.locked;
        const lockNote = isLocked ? '【云端锁定周】当前周已锁定，请前往 Intervals.icu 手动休整/跳过。' : '';
        const meta = inj.restriction === 'rest'
          ? { title: `${inj.label} · 今日${isLocked ? '休整提醒（锁定周）' : '强制休整建议'}`, desc: `${inj.advice}${lockNote ? ' ' + lockNote : ''}`, action: 'rest' }
          : (bf === 'joint'
            ? { title: `${inj.label} · 今日${isLocked ? '降级提醒（锁定周）' : '降级保护建议'}`, desc: `${inj.advice}${lockNote ? ' ' + lockNote : ''}`, action: 'easy' }
            : { title: `颈上轻症 · 今日高强降阶${isLocked ? '提醒（锁定周）' : '建议'}`, desc: `${inj.advice}${lockNote ? ' ' + lockNote : ''}`, action: 'easy' });
        proposals.push({ id: pid, kind: 'body_redflag', locked: isLocked, weekNum: curWk.weekNum, dayIdx: todayDay.dayIdx, bfAction: meta.action, title: meta.title, desc: meta.desc });
      }
    }
    // CO-03 + CO-R2: For active joint or neck_down restriction, also check upcoming 7 days (excl. today) for HI/LONG sessions
    if ((bf === 'joint' || bf === 'neck_down') && (inj.level === 'red' || inj.level === 'yellow')) {
      const next7End = addDays(todayStr, 6);
      const upcomingRestricted = [];
      for (const wk of STATE.plan.weeks) {
        for (const d of (wk.days || [])) {
          if (d.date > todayStr && d.date <= next7End && d.workoutId && !d.skipped && (d.role === 'HI' || d.role === 'LONG')) {
            upcomingRestricted.push(`${d.date.slice(5)}(${DAY_NAMES[d.dayIdx]} ${d.role === 'HI' ? '高强' : '长骑'})`);
          }
        }
      }
      if (upcomingRestricted.length) {
        const upPid = `inj_7d_warn_${todayStr}_${bf}_${inj.level}_${inj.site || 'none'}_${upcomingRestricted.length}`;
        if (!dismissed.has(upPid)) {
          proposals.push({
            id: upPid, kind: 'injury_7d_advisory', locked: true, weekNum: curWk.weekNum, dayIdx: 0,
            title: `${inj.label} · 未来 7 天受限课提醒`,
            desc: `未来 7 天内安排了 ${upcomingRestricted.length} 堂重点课：${upcomingRestricted.join('、')}。如症状未缓解，建议提前降载为轻松 Z1/Z2 或休整（提醒，未自动修改远期计划）。`
          });
        }
      }
    }
  }

  const createdDay = (STATE.plan.createdAt || '').slice(0, 10);
  if (curWk && STATE.activities.length && !suppressMissedHi) {
    const rideDates = new Set(STATE.activities.filter(a => isRideType(a.type) && (a.moving_time || 0) >= 1200).map(a => (a.start_date_local || '').slice(0, 10)));
    const missedHi = curWk.days.find(d => d.role === 'HI' && d.workoutId && !d.skipped && d.date < todayStr && (!createdDay || d.date >= createdDay) && !rideDates.has(d.date));
    if (missedHi) {
      const otherHiIdxs = curWk.days.filter(d => d.role === 'HI' && d.date !== missedHi.date && !d.skipped).map(d => d.dayIdx);
      const targetDay = curWk.days.filter(d => d.date >= todayStr && !d.skipped && d.role !== 'LONG' && (d.role === 'LOW' || d.role === 'REC' || !d.workoutId) && otherHiIdxs.every(h => Math.abs(h - d.dayIdx) >= 2)).sort((a, b) => planPriority(b.role) - planPriority(a.role))[0];
      if (targetDay) {
        const pid = `missed_hi_${STATE.plan.id}_${curWk.weekNum}_${missedHi.dayIdx}_${targetDay.dayIdx}`;
        if (!dismissed.has(pid)) {
          const wName = (CATALOG_BY_ID[missedHi.workoutId] || {}).n || missedHi.workoutId;
          const dstName = targetDay.workoutId && CATALOG_BY_ID[targetDay.workoutId] ? `（将替换当日轻松课「${CATALOG_BY_ID[targetDay.workoutId].n}」）` : '';
          const isLocked = !!curWk.locked;
          proposals.push({
            id: pid, kind: 'missed_hi', locked: isLocked, weekNum: curWk.weekNum, fromIdx: missedHi.dayIdx, toIdx: targetDay.dayIdx,
            title: `缺席核心课周内顺延${isLocked ? '提醒（锁定周）' : '建议'}`,
            desc: `检测到 ${DAY_NAMES[missedHi.dayIdx]} (${missedHi.date.slice(5)}) 的高强课「${wName}」未打卡，建议顺延至 ${DAY_NAMES[targetDay.dayIdx]} (${targetDay.date.slice(5)})${dstName}，保持高强间距 ≥48h。${isLocked ? ' 云端锁定周，请前往 Intervals.icu 手动调整。' : ''}`
          });
        }
      }
    }
  }

  // v17.1 + v17.3 (S5): Consecutive 2-day low HRV or <6h sleep (freshness <=2d, max 1 downgrade/wk) -> propose downgrading next upcoming HI to easy Z2
  if (curWk && !curWk.locked && (STATE.wellness || []).length >= 2 && !curWk.days.some(d => d._lowRecDowngraded)) {
    const wRecent2 = STATE.wellness.slice(-2);
    const lastWObj = wRecent2[wRecent2.length - 1] || {};
    const latestWDate = String(lastWObj.date || lastWObj.id || '').slice(0, 10);
    const isFreshWell = !!(/^\d{4}-\d{2}-\d{2}$/.test(latestWDate) && latestWDate >= addDays(todayStr, -2));
    const hrv2 = wRecent2.map(x => x.hrv || x.hrvSDNN || null).filter(v => v != null && v > 10);
    const sleep2 = wRecent2.map(x => x.sleepSecs ? x.sleepSecs / 3600 : null).filter(v => v != null && v > 1);
    const lowHrv2d = !!(isFreshWell && hrv2.length === 2 && prod.avgHrv != null && hrv2.every(v => v < prod.avgHrv * 0.93));
    const lowSleep2d = !!(isFreshWell && sleep2.length === 2 && sleep2.every(v => v < 6.0));
    if (lowHrv2d || lowSleep2d) {
      const nextHi = curWk.days.find(d => d.date >= todayStr && d.role === 'HI' && d.workoutId && !d.skipped);
      if (nextHi) {
        const pid = `low_rec_2d_${curWk.weekNum}_${nextHi.dayIdx}_${todayStr}`;
        if (!dismissed.has(pid)) {
          const why = [lowHrv2d ? '连续 2 天 HRV 低于基线 93%' : '', lowSleep2d ? '连续 2 晚睡眠 <6h' : ''].filter(Boolean).join(' + ');
          proposals.push({
            id: pid, kind: 'low_recovery_streak', weekNum: curWk.weekNum, dayIdx: nextHi.dayIdx,
            title: '连续 2 天低恢复信号 · 建议降级下次高强',
            desc: `检测到${why}，建议将 ${DAY_NAMES[nextHi.dayIdx]} (${nextHi.date.slice(5)}) 的高强课降级为轻松 Z2 有氧，避免累积过度疲劳。`
          });
        }
      }
    }
  }

  if (curWk && (prod.rCode === 'critical_rest' || (prod.guardrails || []).some(g => g.code === 'G2' || g.code === 'G1' || g.code === 'G4'))) {
    const todayHi = curWk.days.find(d => d.date === todayStr && d.role === 'HI' && d.workoutId && !d.skipped);
    if (todayHi) {
      const pid = `guard_down_${curWk.weekNum}_${todayHi.dayIdx}_${todayStr}`;
      if (!dismissed.has(pid)) {
        const reasons = (prod.guardrails || []).map(g => g.label).join(' / ') || prod.rLabel;
        const isLocked = !!curWk.locked;
        proposals.push({
          id: pid, kind: 'guardrail_downshift', locked: isLocked, weekNum: curWk.weekNum, dayIdx: todayHi.dayIdx,
          title: `安全护栏触发 · 今日高强降阶${isLocked ? '提醒（锁定周）' : '建议'}`,
          desc: `触发信号：${reasons}。建议将今日高强课降阶为轻松有氧/恢复骑行，避免过度负荷。${isLocked ? ' 云端锁定周，请前往 Intervals.icu 手动调整。' : ''}`
        });
      }
    }
  }

  if (prod.hasRealData && prod.ctl != null && STATE.plan.baselineCtl && STATE.plan.baselineCtl >= 15) {
    const expCtl = STATE.plan.baselineCtl;
    const driftPct = Math.round(((prod.ctl - expCtl) / expCtl) * 100);
    if (Math.abs(driftPct) >= 15 && Math.abs(prod.ctl - expCtl) >= 6) {
      const pid = `ctl_drift_${Math.round(prod.ctl)}_${Math.round(expCtl)}`;
      if (!dismissed.has(pid)) {
        proposals.push({
          id: pid, kind: 'ctl_drift',
          title: `体能基线漂移 ${driftPct > 0 ? '+' : ''}${driftPct}% · 重算建议`,
          desc: `当前实测 CTL (${prod.ctl}) 较建表基线 (${expCtl}) 偏离超过 15%，建议按最新体能重建剩余周负荷阶梯。`
        });
      }
    }
  }
  // R2: Non-silent Local vs Cloud calendar drift detection on current week
  if (curWk && !curWk.locked && (STATE.remotePlannedEvents || []).length) {
    const wkEnd = addDays(curWk.startDate, 6);
    const remCur = STATE.remotePlannedEvents.filter(e => {
      const dt = (e.start_date_local || '').slice(0, 10);
      return dt >= curWk.startDate && dt <= wkEnd;
    });
    if (remCur.length) {
      let diffCnt = 0;
      for (const d of curWk.days) {
        if (d.past) continue;
        const rEv = remCur.find(e => (e.start_date_local || '').slice(0, 10) === d.date);
        const locName = d.workoutId && !d.skipped && CATALOG_BY_ID[d.workoutId] ? CATALOG_BY_ID[d.workoutId].n : null;
        const remName = rEv ? resolveRemoteWorkoutToLocal(rEv).workout.n : null;
        if (locName !== remName) diffCnt++;
      }
      if (diffCnt > 0) {
        const pid = `remote_drift_${STATE.plan.id}_${curWk.weekNum}_${diffCnt}`;
        if (!dismissed.has(pid)) {
          proposals.push({
            id: pid, kind: 'remote_sync_drift', weekNum: curWk.weekNum,
            title: `检测到 Intervals 云端日历变更（${diffCnt} 天差异）`,
            desc: `你在 Intervals.icu 日历上可能手动拖动或修改了第 ${curWk.weekNum} 周课表。是否以云端课表为准同步到本地计划？`
          });
        }
      }
    }
  }
  // v0.1.9.6: Post-injury / illness progressive 3-day return-to-training ramp proposal
  if (STATE.lastInjuryCleared && isValidIsoDate(STATE.lastInjuryCleared.date)) {
    const daysSince = dateDiffDays(todayStr, STATE.lastInjuryCleared.date);
    if (daysSince >= 0 && daysSince <= 2) {
      const pid = `injury_return_ramp_${STATE.plan.id}_${STATE.lastInjuryCleared.date}`;
      if (!dismissed.has(pid)) {
        const hasEditable = STATE.plan.weeks.some(w => !w.locked && (w.days || []).some(d => !d.past && d.date >= todayStr && d.workoutId && !d.skipped));
        if (hasEditable) {
          proposals.push({
            id: pid, kind: 'injury_return_ramp', weekNum: curWk ? curWk.weekNum : null,
            title: '伤病/病休后渐进返训建议（按分型与停练天数）',
            desc: `你在 ${STATE.lastInjuryCleared.date} 解除了红灯保护。点击「采纳调整」打开恢复阶梯预览（按病后/伤后与停练天数自动匹配低强度过渡课表，并附部位禁忌与 24h 通行标准）。`
          });
        }
      }
    }
  }
  return proposals;
}

function applyPlanProposal(prop) {
  if (!prop || !STATE.plan) return;
  if (prop.kind === 'missed_hi') {
    const wk = getWeekByNum(prop.weekNum);
    if (!wk || wk.locked) return;
    pushUndoSnapshot(wk);
    const src = wk.days[prop.fromIdx], dst = wk.days[prop.toIdx];
    const oldDstWid = dst.workoutId, oldDstRole = dst.role, oldDstMod = { ...(dst.mod || {}) };
    dst.workoutId = src.workoutId; dst.role = 'HI'; dst.mod = { ...(src.mod || {}) }; dst.skipped = false;
    src.workoutId = oldDstWid || src.workoutId; src.role = oldDstWid ? oldDstRole : src.role; src.mod = oldDstWid ? oldDstMod : src.mod; src.skipped = true;
    toast(`已采纳：将核心课顺延至 ${DAY_NAMES[prop.toIdx]}`, 'ok');
  } else if (prop.kind === 'body_redflag') {
    const wk = getWeekByNum(prop.weekNum);
    if (!wk || wk.locked) return;
    pushUndoSnapshot(wk);
    const d = wk.days[prop.dayIdx];
    if (prop.bfAction === 'rest') {
      d.skipped = true;
      d.redFlagSkipped = true;
      toast('已采纳红线保护：今日课表设为休息（跳过不补）', 'ok');
    } else {
      const rec = CATALOG_BY_ID['RECOVERY_45'] || getFilteredPool(STATE.planConfig.filters).find(w => w.int === 'LOW');
      if (rec) {
        d.workoutId = rec.id; d.role = 'REC'; d.mod = {}; d.skipped = false;
        toast(`已采纳康复降级：今日课表改为「${rec.n}」`, 'ok');
      }
    }
  } else if (prop.kind === 'guardrail_downshift' || prop.kind === 'low_recovery_streak') {
    const wk = getWeekByNum(prop.weekNum);
    if (!wk || wk.locked) return;
    pushUndoSnapshot(wk);
    const pool = getFilteredPool(STATE.planConfig.filters);
    const easy = pool.find(w => w.int === 'LOW' && (w.realDm || w.dm) <= 65) || pool.find(w => w.int === 'LOW');
    if (easy) {
      wk.days[prop.dayIdx].workoutId = easy.id;
      wk.days[prop.dayIdx].role = 'REC';
      wk.days[prop.dayIdx].mod = {};
      if (prop.kind === 'low_recovery_streak') wk.days[prop.dayIdx]._lowRecDowngraded = true;
      toast(`已采纳：今日课表降阶为「${easy.n}」`, 'ok');
    }
  } else if (prop.kind === 'remote_sync_drift') {
    const wk = getWeekByNum(prop.weekNum);
    if (wk && !wk.locked) {
      pushUndoSnapshot(wk);
      const wkEnd = addDays(wk.startDate, 6);
      const remCur = (STATE.remotePlannedEvents || []).filter(e => { const dt = (e.start_date_local||'').slice(0,10); return dt >= wk.startDate && dt <= wkEnd; });
      for (const d of wk.days) {
        if (d.past) continue;
        const rEv = remCur.find(e => (e.start_date_local || '').slice(0, 10) === d.date);
        if (rEv) {
          const { workout } = resolveRemoteWorkoutToLocal(rEv);
          d.workoutId = workout.id; d.skipped = false; d.mod = {};
          d.role = (workout.realDm || workout.dm) >= 105 ? 'LONG' : (workout.int === 'HIGH' ? 'HI' : 'LOW');
        } else {
          d.workoutId = null; d.role = 'REST'; d.skipped = false; d.mod = {};
        }
      }
      toast(`已以 Intervals 云端日历为准同步第 ${wk.weekNum} 周课表`, 'ok');
    }
  } else if (prop.kind === 'injury_return_ramp') {
    const clr = STATE.lastInjuryCleared || {};
    const defType = clr.code === 'joint' ? 'injury' : 'illness';
    const defSite = clr.site || 'other';
    const defDays = typeof getDefaultReturnDaysOff === 'function' ? getDefaultReturnDaysOff(STATE.injuryLog, localDateStr(new Date())) : '4_7';
    if (typeof openReturnToTrainingModal === 'function') {
      openReturnToTrainingModal({ type: defType, daysOff: defDays, site: defSite });
      return;
    }
    const prev = buildReturnRampPreview({ type: defType, daysOff: defDays, site: defSite });
    const applied = applyReturnRampPlan(prev);
    toast(applied ? `已审核 ${prev.auditCount ?? prev.targets.length} 堂 / 实际变更 ${applied} 堂渐进返训过渡课表` : '未找到可调整的未来未锁定课表', applied ? 'ok' : 'warn');
    return;
  } else if (prop.kind === 'ctl_drift') {
    const lockedWks = (STATE.plan && STATE.plan.weeks) ? STATE.plan.weeks.filter(w => w.locked) : [];
    if (lockedWks.length) {
      const lastLk = lockedWks[lockedWks.length - 1];
      continuePlanFromRemote({ anchorWeekNum: lastLk.weekNum, totalWeeks: STATE.planConfig.weeks, continueStartDate: addDays(lastLk.startDate, 7), persist: true });
      if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
      renderAll();
      toast('已保留云端锁定周并按最新实测 CTL 重建剩余周计划', 'ok');
    } else {
      generateFullPlan(true);
      if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
      renderAll();
      toast('已按最新实测 CTL 重建训练计划', 'ok');
    }
    return;
  }
  STATE.dismissedProposals = [...new Set([...(STATE.dismissedProposals || []), prop.id])];
  saveState(); renderAll();
}

function dismissPlanProposal(pid) {
  STATE.dismissedProposals = [...new Set([...(STATE.dismissedProposals || []), pid])];
  saveState(); renderAll();
}

function renderHistoryTab() {
  const todayStr = localDateStr(new Date());
  const curCalMon = mondayOfDateStr(todayStr);
  const planWk = getActiveWeek();
  const ridesInRange = (sDate, eDate) => (STATE.activities || []).filter(a => {
    const dt = (a.start_date_local || '').slice(0, 10);
    return dt >= sDate && dt <= eDate && isRideType(a.type);
  });

  // v17.5 / v0.1.9.8: Fall back to current calendar week when no plan exists OR activeWeek is a future week with 0 rides while current calendar week has synced rides; check ALL plan weeks for curCalMon before falling back to null
  let usePlanWk = !!planWk;
  if (planWk && planWk.startDate > todayStr) {
    const planActs = ridesInRange(planWk.startDate, addDays(planWk.startDate, 6));
    const calActs = ridesInRange(curCalMon, addDays(curCalMon, 6));
    if (!planActs.length && calActs.length) usePlanWk = false;
  }
  let wk = usePlanWk ? planWk : null;
  if (!wk && STATE.plan && Array.isArray(STATE.plan.weeks)) {
    const curMatchWk = STATE.plan.weeks.find(w => w && w.startDate && (w.startDate === curCalMon || (curCalMon >= w.startDate && curCalMon <= addDays(w.startDate, 6))));
    if (curMatchWk) wk = curMatchWk;
  }
  const wkStart = wk ? wk.startDate : curCalMon;
  const wkEnd = addDays(wkStart, 6);
  const wkActs = ridesInRange(wkStart, wkEnd);

  let crossTssH = 0;
  if (wk) {
    crossTssH = (STATE.weeklyCrossByWeek[wk.weekNum] || []).filter(c => c.checked).reduce((a, c) => a + c.stackedTss, 0);
  } else {
    const seenCross = new Set();
    Object.values(STATE.weeklyCrossByWeek || {}).forEach(arr => {
      if (!Array.isArray(arr)) return;
      for (const c of arr) {
        if (!c || !c.checked || !c.date || c.date < wkStart || c.date > wkEnd) continue;
        if (c.id && seenCross.has(c.id)) continue;
        if (c.id) seenCross.add(c.id);
        crossTssH += (c.stackedTss || 0);
      }
    });
  }
  const actTss = Math.round(wkActs.reduce((s, a) => s + (a.icu_training_load || 0), 0)) + crossTssH;
  const actMin = Math.round(wkActs.reduce((s, a) => s + (a.moving_time || 0) / 60, 0));
  const decs = wkActs.map(a => a.decoupling).filter(v => typeof v === 'number' && Math.abs(v) < 30);
  const avgDec = decs.length ? (decs.reduce((a, b) => a + b, 0) / decs.length).toFixed(1) + '%' : '--';

  let planTss = null;
  const remWkEvs = (STATE.remotePlannedEvents || []).filter(e => { const d = (e.start_date_local || '').slice(0, 10); return d >= wkStart && d <= wkEnd; });
  if (remWkEvs.length) {
    planTss = Math.round(remWkEvs.reduce((s, e) => s + (e.icu_training_load || resolveRemoteWorkoutToLocal(e).workout.realTss || 0), 0));
  } else if (wk) {
    planTss = 0;
    wk.days.forEach(d => {
      if (d.workoutId && !d.skipped && CATALOG_BY_ID[d.workoutId]) planTss += calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], STATE.planConfig.filters, d.mod)).tss;
    });
  }
  const hasPlanTss = planTss != null && planTss > 0;
  const adherence = hasPlanTss ? Math.round((actTss / planTss) * 100) : null;
  const execScoresH = wkActs.map(a => computeExecutionScore(a, STATE.plan, STATE.remotePlannedEvents)).filter(Boolean).map(x => x.score);
  const avgExecH = execScoresH.length ? Math.round(execScoresH.reduce((s, v) => s + v, 0) / execScoresH.length) : null;

  const hasAnySynced = (STATE.activities || []).length > 0;
  let verdictTxt = '同步 Intervals 后自动核算本周达成率';
  if (wk && hasPlanTss && wkActs.length) {
    verdictTxt = `第 ${wk.weekNum} 周达成率 ${adherence}%`;
  } else if (!wk && wkActs.length) {
    verdictTxt = `本周实际 ${wkActs.length} 场 · ${actTss} TSS（日历周 ${wkStart.slice(5)}~${wkEnd.slice(5)} · 尚未生成计划）`;
  } else if (wk && !wkActs.length && hasAnySynced) {
    verdictTxt = `第 ${wk.weekNum} 周（${wkStart.slice(5)}~${wkEnd.slice(5)}）暂无骑行记录`;
  } else if (!wk && !wkActs.length && hasAnySynced) {
    verdictTxt = `本周（${wkStart.slice(5)}~${wkEnd.slice(5)}）暂无骑行记录`;
  }

  let adviceTxt = hasAnySynced ? '本周暂无记录' : '等待同步';
  if (wkActs.length) {
    if (adherence == null) {
      adviceTxt = '按日历周统计（生成计划后评估）';
    } else if (adherence >= 90 && (avgExecH == null || avgExecH >= 75)) {
      adviceTxt = '按期推进 T+1';
    } else if (adherence >= 80 && (avgExecH == null || avgExecH >= 70)) {
      adviceTxt = '基本达标 · 稳步推进';
    } else {
      adviceTxt = '原地巩固当前阶梯';
    }
  }

  document.getElementById('wk-report-verdict').textContent = verdictTxt;
  document.getElementById('wk-report-grid').innerHTML = `
    <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-3"><div class="text-[11px] text-[#8B949E]">计划 / 实际 TSS</div><div class="font-mono font-bold text-[#F3F4F6] mt-0.5">${planTss != null ? planTss : '--'} / <span class="text-[#00A8E8]">${actTss}</span></div></div>
    <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-3"><div class="text-[11px] text-[#8B949E]">本周实际骑行</div><div class="font-mono font-bold text-[#F3F4F6] mt-0.5">${wkActs.length} 场 · ${(actMin/60).toFixed(1)}h</div></div>
    <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-3"><div class="text-[11px] text-[#8B949E]">平均有氧解耦</div><div class="font-mono font-bold text-[#2ECC71] mt-0.5">${avgDec}</div></div>
    <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-3"><div class="text-[11px] text-[#8B949E]">达成率评估</div><div class="font-mono font-bold text-[#F39C12] mt-0.5">${(wkActs.length && adherence != null) ? adherence + '%' : '--'}</div></div>
    <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-3"><div class="text-[11px] text-[#8B949E]">下周排课建议</div><div class="font-semibold text-xs text-[#00A8E8] mt-1">${adviceTxt}</div></div>`;

  // v0.1.9.6: Plan vs Actual daily comparison table
  const pvaSumEl = document.getElementById('hist-pva-summary');
  const pvaTblEl = document.getElementById('hist-pva-table');
  if (pvaTblEl) {
    let plannedCnt = 0, doneCnt = 0;
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const dt = addDays(wkStart, i);
      const dayPlan = (wk && Array.isArray(wk.days)) ? wk.days[i] : null;
      const remEv = remWkEvs.find(e => (e.start_date_local || '').slice(0, 10) === dt);
      let pName = '休息 / 未排课', pMin = 0, pTss = 0, hasPlanDay = false;
      if (dayPlan && dayPlan.workoutId && !dayPlan.skipped && CATALOG_BY_ID[dayPlan.workoutId]) {
        const w = CATALOG_BY_ID[dayPlan.workoutId];
        const m = calcMetricsFromSegments(getEffectiveSegments(w, STATE.planConfig.filters, dayPlan.mod || {}));
        pName = w.n; pMin = m.durationMin; pTss = m.tss; hasPlanDay = true;
      } else if (remEv) {
        const { workout } = resolveRemoteWorkoutToLocal(remEv);
        pName = remEv.name || workout.n;
        pMin = remEv.moving_time ? Math.round(remEv.moving_time / 60) : (workout.realDm || workout.dm || 0);
        pTss = remEv.icu_training_load ? Math.round(remEv.icu_training_load) : (workout.realTss || workout.tss || 0);
        hasPlanDay = true;
      } else if (dayPlan && dayPlan.skipped) {
        pName = dayPlan.redFlagSkipped ? '红旗跳过' : '已跳过';
      }
      const dayActs = wkActs.filter(a => (a.start_date_local || '').slice(0, 10) === dt);
      const aMin = Math.round(dayActs.reduce((s, a) => s + (a.moving_time || 0) / 60, 0));
      const aTss = Math.round(dayActs.reduce((s, a) => s + (a.icu_training_load || 0), 0));
      const aName = dayActs.length ? dayActs.map(a => esc(a.name || a.type)).join(' / ') : '--';
      if (hasPlanDay) plannedCnt++;
      let badge = '<span class="text-slate-500">—</span>';
      if (hasPlanDay && dayActs.length) {
        const pct = pTss > 0 ? Math.round((aTss / pTss) * 100) : 100;
        const normName = s => String(s || '').replace(/^\[CAD[^\]]*\]\s*/i, '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
        const pNorm = normName(pName);
        const isMatched = !!(
          (remEv && remEv.paired_activity_id && dayActs.some(a => String(a.id) === String(remEv.paired_activity_id))) ||
          (pNorm.length >= 3 && dayActs.some(a => {
            const aNorm = normName(a.name);
            return aNorm.length >= 3 && (aNorm === pNorm || aNorm.includes(pNorm) || pNorm.includes(aNorm));
          }))
        );
        if (pct >= 80 && isMatched) {
          doneCnt++;
          badge = `<span class="pill bg-emerald-500/20 text-emerald-300">已完成（匹配） ${pct}%</span>`;
        } else if (pct >= 80) {
          badge = `<span class="pill bg-amber-500/20 text-amber-300">负荷达标（课程不同） ${pct}%</span>`;
        } else {
          badge = `<span class="pill bg-amber-500/20 text-amber-300">部分完成 ${pct}%</span>`;
        }
      } else if (!hasPlanDay && dayActs.length) {
        badge = '<span class="pill bg-sky-500/20 text-sky-300">计划外</span>';
      } else if (hasPlanDay && dt < todayStr) {
        badge = '<span class="pill bg-rose-500/15 text-rose-300">未完成</span>';
      } else if (hasPlanDay) {
        badge = '<span class="pill bg-slate-800 text-slate-400">待执行</span>';
      }
      rows.push(`<tr class="border-t border-garmin-border/40 text-[11px]">
        <td class="py-1.5 pr-2 font-mono text-slate-400 whitespace-nowrap">${DAY_NAMES[i]} ${dt.slice(5)}</td>
        <td class="py-1.5 pr-2 text-slate-200 max-w-[180px] truncate" title="${esc(pName)}">${esc(pName)}</td>
        <td class="py-1.5 pr-2 font-mono text-slate-400 whitespace-nowrap">${hasPlanDay ? `${pMin}m / ${pTss}` : '--'}</td>
        <td class="py-1.5 pr-2 text-sky-300 max-w-[180px] truncate">${aName}</td>
        <td class="py-1.5 pr-2 font-mono text-slate-200 whitespace-nowrap">${dayActs.length ? `${aMin}m / ${aTss}` : '--'}</td>
        <td class="py-1.5 text-right whitespace-nowrap">${badge}</td>
      </tr>`);
    }
    if (pvaSumEl) pvaSumEl.textContent = plannedCnt ? `已达标 ${doneCnt}/${plannedCnt} 堂` : `${wkStart.slice(5)}~${wkEnd.slice(5)}`;
    pvaTblEl.innerHTML = `<table class="w-full text-left border-collapse">
      <thead><tr class="text-[10px] text-slate-500 uppercase font-mono"><th class="pb-1 pr-2">日期</th><th class="pb-1 pr-2">计划课表</th><th class="pb-1 pr-2">计划量</th><th class="pb-1 pr-2">实际活动</th><th class="pb-1 pr-2">实际量</th><th class="pb-1 text-right">状态</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>`;
  }

  // Filter activities (sorted newest-first; paginate 40 with expand-all button)
  const fType = document.getElementById('hist-type-filter').value;
  const filtered = STATE.activities
    .filter(a => fType === 'ALL' || a.type === fType)
    .slice()
    .sort((a, b) => String(b.start_date_local || '').localeCompare(String(a.start_date_local || '')));
  const hList = document.getElementById('hist-list');
  if (!filtered.length) {
    hList.innerHTML = '<div class="text-xs text-slate-500 py-8 text-center">暂无记录。请在「系统设置」配置 Intervals.icu 凭证后点击「同步数据」。</div>';
    return;
  }
  if (typeof window._histShowAll === 'undefined') window._histShowAll = false;
  const showList = window._histShowAll ? filtered : filtered.slice(0, 40);
  hList.innerHTML = '';
  showList.forEach(a => {
    const dt = (a.start_date_local || '').slice(0, 10);
    const active = a.id === STATE.selectedActivityId;
    const tag = a.type === 'Ride' ? '户外' : a.type === 'VirtualRide' ? '室内' : a.type === 'GravelRide' ? '砾石' : a.type === 'MountainBikeRide' ? '山地' : a.type === 'Workout' ? '候选射箭' : a.type;
    const item = document.createElement('button');
    item.className = `w-full text-left p-3 rounded-xl border transition ${active ? 'bg-garmin-card2 border-sky-500' : 'bg-[#0d131d] border-garmin-border hover:border-slate-500'}`;
    item.innerHTML = `
      <div class="flex items-center justify-between text-xs">
        <span class="font-semibold text-white truncate max-w-[200px]">${esc(a.name || a.type)}</span>
        <span class="font-mono text-[11px] text-slate-400">${dt}</span>
      </div>
      <div class="flex items-center justify-between text-[11px] font-mono text-slate-400 mt-1.5">
        <span class="text-sky-300">${esc(tag)} · ${Math.round((a.moving_time||0)/60)}m</span>
        <span>NP ${Math.round(a.icu_weighted_avg_watts||0)}W · ${Math.round(a.icu_training_load||0)} TSS</span>
      </div>`;
    item.addEventListener('click', () => { STATE.selectedActivityId = a.id; renderHistoryDetail(a); renderHistoryTab(); });
    hList.appendChild(item);
  });
  if (!window._histShowAll && filtered.length > 40) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.id = 'btn-hist-show-more';
    moreBtn.className = 'w-full mt-2 py-2 rounded-lg border border-garmin-border bg-[#0d131d] hover:bg-slate-800 text-xs font-semibold text-sky-300 transition';
    moreBtn.textContent = `显示更多（已显示 40 / 共 ${filtered.length} 条）`;
    moreBtn.addEventListener('click', () => { window._histShowAll = true; renderHistoryTab(); });
    hList.appendChild(moreBtn);
  }
}

function renderHistoryDetail(a) {
  document.getElementById('rev-title').textContent = `${a.name || a.type} (${(a.start_date_local||'').slice(0,10)})`;
  document.getElementById('rev-sub').textContent = `${a.type} · 移动 ${Math.round((a.moving_time||0)/60)}m · 距离 ${((a.distance||0)/1000).toFixed(1)}km · 爬升 ${Math.round(a.total_elevation_gain||0)}m`;
  document.getElementById('btn-fetch-streams').classList.toggle('hidden', !STATE.settings.icuKey);
  const tb = document.getElementById('rev-tracking-box'); if (tb) tb.classList.add('hidden');
  const revAiB = document.getElementById('rev-ai-box');
  if (revAiB) { revAiB.classList.add('hidden'); revAiB.innerHTML = ''; }
  const mmpPh = document.getElementById('rev-mmp-placeholder');
  if (mmpPh) {
    mmpPh.textContent = STATE.settings.icuKey ? '点击右上角「拉取秒级流高阶复盘」后生成本次 MMP 峰值曲线' : '请先在「系统设置」填入 Intervals.icu API Key';
    mmpPh.classList.remove('hidden');
  }
  if (chartRevM) { chartRevM.destroy(); chartRevM = null; }

  const ef = (a.icu_weighted_avg_watts && a.average_heartrate) ? (a.icu_weighted_avg_watts / a.average_heartrate).toFixed(2) : '--';
  const kpis = [
    ['标准化功率 NP', `${Math.round(a.icu_weighted_avg_watts||0)}W`],
    ['平均功率', `${Math.round(a.icu_average_watts||a.average_watts||0)}W`],
    ['训练负荷 TSS', `${Math.round(a.icu_training_load||0)}`],
    ['强度系数 IF', `${((a.icu_intensity||0)/100).toFixed(2)}`],
    ['平均心率', `${Math.round(a.average_heartrate||0)} bpm`],
    ['平均踏频', `${Math.round(a.average_cadence||0)} rpm`],
    ['有氧效率 EF', ef],
    ['有氧解耦 Pw:HR', a.decoupling != null && Math.abs(a.decoupling) < 40 ? `${a.decoupling.toFixed(1)}%` : '--']
  ];
  document.getElementById('rev-kpi-grid').innerHTML = kpis.map(([k, v]) => `
    <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2.5">
      <div class="text-[11px] text-slate-400">${k}</div>
      <div class="text-sm font-mono font-bold text-white mt-0.5">${v}</div>
    </div>`).join('');

  // Zone bar chart
  const zt = a.icu_zone_times || [];
  if (chartRevP) chartRevP.destroy();
  if (chartReady('chart-rev-power')) {
  const ctxP = document.getElementById('chart-rev-power').getContext('2d');
  chartRevP = new Chart(ctxP, {
    type: 'bar',
    data: {
      labels: zt.length ? zt.slice(0,7).map((z, i) => (z && typeof z === 'object' && z.id) ? z.id : 'Z' + (i + 1)) : ['Z1','Z2','Z3','Z4','Z5','Z6','Z7'],
      datasets: [{ label: '分钟', data: zt.length ? zt.slice(0,7).map(z => +(zoneSec(z)/60).toFixed(1)) : [0,0,0,0,0,0,0], backgroundColor: ['#64748b','#0ea5e9','#10b981','#f59e0b','#f97316','#ef4444','#a855f7'] }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' }, grid: { color: '#1e293b' } } } }
  });
  }

  const decStr = a.decoupling != null && Math.abs(a.decoupling) < 40
    ? (a.decoupling < 5 ? `有氧解耦 ${a.decoupling.toFixed(1)}%（稳健）` : `有氧解耦 ${a.decoupling.toFixed(1)}%（后半程存在心率漂移，注意散热与补给）`)
    : '无有效解耦数据';
  const execSc = computeExecutionScore(a, STATE.plan);
  const execHtml = execSc
    ? `<div class="mt-2 pt-2 border-t border-garmin-border/60 flex flex-wrap items-center gap-2"><span class="pill ${execSc.badgeCls}">执行评分 ${execSc.score}/100 · ${execSc.label}</span><span class="text-[11px] font-mono text-slate-400">对照（${execSc.sourceLabel || '本地计划'}）「${esc(execSc.matchedWorkoutName)}」· 时长 ${execSc.axes.durPct ?? '--'}% · 负荷 ${execSc.axes.loadPct ?? '--'}% · 处方区间 ${execSc.axes.tizPct ?? '--'}%</span></div>`
    : '';
  const streamHint = STATE.settings.icuKey ? '点击右上角「拉取秒级流高阶复盘」可实时计算 MMP 峰值曲线与踏频相关性。' : '请先在「系统设置」填入 Intervals.icu API Key 后即可拉取秒级流计算 MMP 峰值曲线与踏频相关性。';
  document.getElementById('rev-coach-box').innerHTML = `<strong>单日复盘结论：</strong>本场完成 ${Math.round((a.moving_time||0)/60)} 分钟、NP ${Math.round(a.icu_weighted_avg_watts||0)}W、负荷 ${Math.round(a.icu_training_load||0)} TSS，有氧效率 EF ${ef}；${decStr}。${streamHint}${execHtml}`;
}

function updateExpectedPowerUi() {
  const inp = document.getElementById('ep-minutes-input');
  const outW = document.getElementById('ep-result-watts');
  const outM = document.getElementById('ep-result-meta');
  const unitBtn = document.getElementById('ep-unit-toggle');
  if (unitBtn) {
    unitBtn.textContent = epDisplayUnit === 'wkg' ? '单位: W/kg' : '单位: W';
    unitBtn.classList.toggle('active', epDisplayUnit === 'wkg');
  }
  if (!inp || !outW) return;
  const rawMins = Number(inp.value) || 22.5;
  const clampedHigh = rawMins > 240;
  const mins = Math.max(0.1, Math.min(240, rawMins));
  if (clampedHigh) inp.value = '240';
  const secs = Math.round(mins * 60);
  const ftp = STATE.settings.ftp || 180;
  const wt = Math.max(35, Number(STATE.settings.weight) || 68);
  const ep = STATE.powerCurve90d ? expectedPowerFromCurve(STATE.powerCurve90d, secs) : null;
  if (ep != null) {
    const wkgStr = (ep / wt).toFixed(2);
    outW.textContent = epDisplayUnit === 'wkg' ? `${wkgStr} W/kg` : `${ep} W`;
    outM.textContent = `${mins} 分钟 (${secs}s) 预期持续功率 ${ep}W · 占当前 FTP ${Math.round(ep * 100 / ftp)}% · 功重比 ${wkgStr} W/kg${secs > 3600 ? '（超1h指数外推）' : ''}${clampedHigh ? ' · 已钳位至上限 240 分钟' : ''}`;
  } else {
    outW.textContent = epDisplayUnit === 'wkg' ? '-- W/kg' : '-- W';
    outM.textContent = clampedHigh ? '输入时长超过 240 分钟，已自动钳位至 240 分钟。同步 Intervals.icu 90 天功率曲线后可实时插值。' : '同步 Intervals.icu 90 天功率曲线后可实时插值任意时长预期功率。';
  }
}

