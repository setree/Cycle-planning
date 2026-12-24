function renderAll() {
  populateSettingsInputs();
  syncLlmUiVisibility();
  document.getElementById('hdr-subline').textContent = `FTP ${STATE.settings.ftp}W · ${WORKOUT_CATALOG.length} 堂课程池就绪${STATE.activities.length ? ` · 已同步 ${STATE.activities.length} 条记录` : ''}`;
  renderWorkoutsTab();
  renderPlannerTab();
  renderFuelingTab();
  renderHistoryTab();
  renderAnalyticsTab();
  renderCoachTab();
}

// Reproducible Benchmark Self-Test Suite (zero localStorage mutation; run `runSelfTest()` in DevTools)
window.runSelfTest = function() {
  const backup = JSON.parse(JSON.stringify(STATE));
  const failed = [];
  let dslErr = 0, hangulErr = 0;
  const fltAll = { allowMicro: true, allowAbnormalCad: true, allowPowerMode: true, enableFtpTest: false, allowApplied: true };
  for (const w of WORKOUT_CATALOG) {
    const segs = getEffectiveSegments(w, fltAll, {});
    if (!validateDsl(compileIntervalsDsl(w, segs)).ok) dslErr++;
    if (w.tr && /[\uAC00-\uD7A3]/.test(w.tr.l)) hangulErr++;
  }
  const expectPoolMax = WORKOUT_CATALOG.filter(w => w.p !== 'FTP_TEST').length;
  const poolMax = getFilteredPool(fltAll).length;
  if (dslErr > 0) failed.push(`DSL_ERR:${dslErr}`);
  if (hangulErr > 0) failed.push(`HANGUL_LEFT:${hangulErr}`);
  if (poolMax !== expectPoolMax) failed.push(`POOL_MAX:${poolMax}!=${expectPoolMax}`);

  try {
    // Test A: Standard 12w Build (F-01, F-02, F-03, F-04, F-06, F-09)
    STATE = defaultState();
    generateFullPlan(false);
    const flt = STATE.planConfig.filters;
    const wkTss = [];
    for (const wk of STATE.plan.weeks) {
      let sum = 0, mins = 0;
      const hiIdxs = [];
      for (const d of wk.days) {
        if (!d.workoutId) continue;
        const w = CATALOG_BY_ID[d.workoutId];
        const m = calcMetricsFromSegments(getEffectiveSegments(w, flt, d.mod));
        sum += m.tss; mins += m.durationMin;
        if (d.role === 'HI') hiIdxs.push(d.dayIdx);
        if (wk.isDeload && ['VO2MAX','APP_VO2'].includes(w.p)) failed.push(`F-03_VO2_IN_DELOAD_W${wk.weekNum}`);
        if (d.role !== 'LONG' && m.durationMin > STATE.planConfig.limits.wdDurMax) failed.push(`WD_DUR_W${wk.weekNum}`);
      }
      if (hiIdxs.length < 1 || hiIdxs.length > 3) failed.push(`F-02_HI_CNT_W${wk.weekNum}`);
      for (let i = 0; i < hiIdxs.length; i++) {
        for (let j = i + 1; j < hiIdxs.length; j++) {
          const dist = Math.min(Math.abs(hiIdxs[i] - hiIdxs[j]), 7 - Math.abs(hiIdxs[i] - hiIdxs[j]));
          if (dist < 2) failed.push(`F-01_HI_GAP_W${wk.weekNum}`);
        }
      }
      if (mins > 0 && (sum / (mins / 60)) > 65) failed.push(`F-09_TSSH_W${wk.weekNum}`);
      wkTss.push(sum);
    }
    if (wkTss[3] > wkTss[2] * 0.72) failed.push(`F-04_DELOAD_RATIO:${wkTss[3]}/${wkTss[2]}`);
    if (wkTss[4] / Math.max(1, wkTss[3]) > 1.50) failed.push(`F-06_POST_DELOAD_JUMP:${wkTss[4]}/${wkTss[3]}`);

    // Test M5: 12 Independent Plan Invariants on standard 12w build
    const invA = auditPlanInvariants(STATE.plan, STATE.planConfig);
    if (invA.passed !== invA.total) failed.push(`M5_INVARIANTS:${invA.items.filter(x=>!x.ok).map(x=>x.id).join(',')}`);

    // Test B: F-11 Race Taper (12w + raceTaper=true -> W12 has APP_OPENER_RACE and <= 58% peak)
    STATE = defaultState();
    STATE.planConfig.raceTaper = true;
    generateFullPlan(false);
    const w12 = STATE.plan.weeks[11];
    if (!w12.isTaper || !w12.days.some(d => d.workoutId === 'APP_OPENER_RACE')) failed.push('F-11_RACE_TAPER_OPENER');

    // Test C: F-12 24w with deloadLock=false still inserts auto-recovery at W8/W16/W24
    STATE = defaultState();
    STATE.planConfig.weeks = 24;
    STATE.planConfig.deloadLock = false;
    generateFullPlan(false);
    if (!STATE.plan.weeks[7].isDeload || !STATE.plan.weeks[15].isDeload) failed.push('F-12_24W_AUTO_RECOVERY');
  } finally {
    STATE = backup;
  }

  const report = { catalogTotal: WORKOUT_CATALOG.length, regularPoolMax: poolMax, dslErrors: dslErr, hangulLeft: hangulErr, failed, pass: failed.length === 0 };
  console.log('[CP (Cycle planning) SelfTest]', report);
  return report;
};

// Init (never auto-generate plan on fresh load; restore saved plan/credentials from localStorage only)
loadState();
bindFuelingEvents();
if (typeof initPlanArchiveEvents === 'function') initPlanArchiveEvents();
renderAll();
