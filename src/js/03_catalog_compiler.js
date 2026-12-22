// ==================== 4. POOL FILTER & ±5 RPM COMPILER ====================
function getFilteredPool(filters) {
  return WORKOUT_CATALOG.filter(w => {
    if (w.p === 'FTP_TEST') return false; // Never leak FTP test workouts into regular training slots
    if (w.f === 'outdoor') return true;
    if (!filters.allowApplied && w.f === 'applied-v2') return false;
    if (!filters.allowMicro && w.ms < 60) return false;
    if (!filters.allowPowerMode && w.cm === 'POWER') return false;
    if (!filters.allowAbnormalCad && w.pureCT === 1) return false;
    return true;
  });
}

// M3: Measured-capacity short-rep ceiling (only lowers when real 5s Pmax exists; never raises)
function applyPmaxCapacityCap(segs, ftp, pmax5s) {
  if (!pmax5s || !ftp || pmax5s <= ftp * 1.15) {
    return { segs, cappedCount: 0, maxOrigW: 0, maxCappedW: 0 };
  }
  let cappedCount = 0, maxOrigW = 0, maxCappedW = 0;
  const out = segs.map(s => {
    const ns = [...s];
    if (ns[4] === 'r' && ns[7] === 0 && ns[1] > 0 && ns[1] <= 60 && Math.max(ns[2], ns[3]) > 1.15) {
      const pEnv = ftp + (pmax5s - ftp) * Math.exp(-ns[1] / 26.0);
      const maxRatio = +(pEnv / ftp).toFixed(3);
      let changed = false;
      if (ns[2] > maxRatio) { maxOrigW = Math.max(maxOrigW, Math.round(ns[2] * ftp)); ns[2] = maxRatio; changed = true; }
      if (ns[3] > maxRatio) { maxOrigW = Math.max(maxOrigW, Math.round(ns[3] * ftp)); ns[3] = maxRatio; changed = true; }
      if (changed) {
        cappedCount++;
        maxCappedW = Math.max(maxCappedW, Math.round(Math.max(ns[2], ns[3]) * ftp));
      }
    }
    return ns;
  });
  return { segs: out, cappedCount, maxOrigW, maxCappedW };
}

function getEffectiveSegments(w, filters, mod = {}) {
  let segs = w.segs.map(s => [...s]); // [type, dur, from, to, basis, cad, role, rec]
  // Strip abnormal cadence (<80 or >100) on compound endurance/climb rides when allowAbnormalCad is OFF
  if (!filters.allowAbnormalCad) {
    segs = segs.map(s => {
      if (s[5] && (s[5] < 80 || s[5] > 100)) s[5] = null;
      return s;
    });
  }
  // Apply recoveryStretch band (1..4 stretches recovery segments)
  const band = mod.stretchBand || 5;
  if (band < 5 && w.rs) {
    const mult = 1 + (5 - band) * 0.25;
    segs = segs.map(s => (s[7] === 1 ? [s[0], Math.round(s[1] * mult), s[2], s[3], s[4], s[5], s[6], s[7]] : s));
  }
  // Apply ±1 rep adjustment on work/recovery pairs if requested
  if (mod.repDelta && mod.repDelta !== 0) {
    const steps = Math.abs(mod.repDelta);
    for (let k = 0; k < steps; k++) {
      let workIdxs = segs.map((s, i) => (s[6] === 'M' && s[7] === 0 ? i : -1)).filter(i => i >= 0);
      if (!workIdxs.length) workIdxs = segs.map((s, i) => (s[0] === 'I' && s[7] === 0 ? i : -1)).filter(i => i >= 0);
      if (mod.repDelta < 0 && workIdxs.length >= 2) {
        const lastW = workIdxs[workIdxs.length - 1];
        segs.splice(lastW, segs[lastW + 1] && segs[lastW + 1][7] === 1 ? 2 : 1);
      } else if (mod.repDelta > 0 && workIdxs.length > 0) {
        const lastW = workIdxs[workIdxs.length - 1];
        const clone = [[...segs[lastW]]];
        if (segs[lastW + 1] && segs[lastW + 1][7] === 1) clone.push([...segs[lastW + 1]]);
        segs.splice(lastW + clone.length, 0, ...clone);
      }
    }
  }
  // Apply trailing Z2 pad/trim (minutes) — trim low-power SteadyState or long Warmup/Cooldown (keeping >=5m floor)
  if (mod.z2DeltaMin && mod.z2DeltaMin > 0) {
    const cdIdx = segs.findIndex(s => s[0] === 'C');
    const pad = ['S', mod.z2DeltaMin * 60, 0.66, 0.66, 'r', 90, 'C', 0];
    if (cdIdx >= 0) segs.splice(cdIdx, 0, pad); else segs.push(pad);
  } else if (mod.z2DeltaMin && mod.z2DeltaMin < 0) {
    let rem = Math.abs(mod.z2DeltaMin) * 60;
    for (let i = segs.length - 1; i >= 0 && rem > 0; i--) {
      const isLowS = segs[i][4] === 'r' && Math.max(segs[i][2], segs[i][3]) <= 0.74 && segs[i][0] === 'S' && segs[i][1] > 360;
      const isLongWC = (segs[i][0] === 'C' || segs[i][0] === 'W') && segs[i][1] > 360;
      if (isLowS || isLongWC) {
        const cut = Math.min(rem, segs[i][1] - 300);
        if (cut > 0) { segs[i][1] -= cut; rem -= cut; }
      }
    }
  }
  // Optional: Auto-fill recommended cadence on free-cadence steady/ramp segments when enabled
  if (typeof STATE !== 'undefined' && STATE.settings && STATE.settings.autoFillCadence) {
    segs = segs.map(s => {
      if (!s[5] && s[4] === 'r' && s[1] > 30) {
        const avgP = (s[2] + s[3]) / 2;
        s[5] = avgP <= 0.65 ? 85 : (avgP <= 0.95 ? 90 : 95);
      }
      return s;
    });
  }
  // M3: Apply real measured 5s Pmax short-sprint cap (downward only) when 90d PDC has measured Pmax
  const measPmax = (typeof STATE !== 'undefined' && STATE.refFtpStats && STATE.refFtpStats.pmax5s) ? STATE.refFtpStats.pmax5s : null;
  if (measPmax && !mod.disablePmaxCap) {
    const capped = applyPmaxCapacityCap(segs, STATE.settings.ftp || 175, measPmax);
    segs = capped.segs;
  }
  return segs;
}

// v17.0: Standard 30-second rolling-average Normalized Power (NP) so short sprints/micro-intervals match Coggan/Intervals TSS
function calcMetricsFromSegments(segs) {
  let totalSec = 0, workHiSec = 0;
  const win = new Float64Array(30);
  let winIdx = 0, winSum = 0, rollSum4 = 0, rollCnt = 0;
  const ftpRef = Math.max(100, (typeof STATE !== 'undefined' && STATE.settings && STATE.settings.ftp) ? STATE.settings.ftp : 180);

  for (const s of segs) {
    const dur = Math.max(0, Math.round(s[1] || 0));
    if (dur === 0) continue;
    const isRel = s[4] === 'r';
    const pStart = isRel ? s[2] : (s[4] === 'w' ? s[2] / ftpRef : 0.65);
    const pEnd = isRel ? s[3] : pStart;
    if (isRel && Math.max(s[2], s[3]) >= 0.85 && s[7] === 0) workHiSec += dur;

    const span = Math.max(1, dur - 1);
    const isRamp = Math.abs(pEnd - pStart) > 1e-6;
    for (let k = 0; k < dur; k++) {
      const p = isRamp ? (pStart + (pEnd - pStart) * (k / span)) : pStart;
      if (totalSec >= 30) winSum -= win[winIdx];
      win[winIdx] = p;
      winSum += p;
      winIdx = (winIdx + 1) % 30;
      totalSec++;
      if (totalSec >= 30) {
        const avg30 = winSum / 30;
        const a2 = avg30 * avg30;
        rollSum4 += a2 * a2;
        rollCnt++;
      }
    }
  }
  let npIf = 0;
  if (rollCnt > 0) {
    npIf = Math.pow(rollSum4 / rollCnt, 0.25);
  } else if (totalSec > 0) {
    npIf = winSum / totalSec;
  }
  const tss = Math.round((totalSec / 3600) * npIf * npIf * 100);
  return { durationMin: Math.round(totalSec / 60), tss, ifVal: +npIf.toFixed(2), workHiMin: Math.round(workHiSec / 60) };
}

// Single Source of Truth: precompute exact segment-based realTss & realDm for every workout in catalog
WORKOUT_CATALOG.forEach(w => {
  const m = calcMetricsFromSegments(w.segs);
  w.realTss = m.tss;
  w.realDm = m.durationMin;
});

function compileIntervalsDsl(w, segs) {
  // Bulletproof Flat Explicit ASCII Steps for Intervals.icu (no fragile Nx loop headers)
  const lines = [];
  let lastRole = null;
  const roleNames = { W: 'Warmup', M: 'Main Set', R: 'Main Set', C: 'Cooldown' };
  for (const s of segs) {
    const rLabel = roleNames[s[6]] || 'Main Set';
    if (rLabel !== lastRole) {
      if (lines.length > 0) lines.push('');
      lines.push(rLabel);
      lastRole = rLabel;
    }
    const durStr = (s[1] >= 60 && s[1] % 60 === 0) ? `${s[1] / 60}m` : `${s[1]}s`;
    let pwr = 'freeride';
    if (s[4] === 'r') {
      const f = Math.round(s[2] * 100), t = Math.round(s[3] * 100);
      const ftpCur = (typeof STATE !== 'undefined' && STATE.settings && STATE.settings.ftp) ? STATE.settings.ftp : 175;
      const useSingle = !!(typeof STATE !== 'undefined' && STATE.settings && STATE.settings.singlePointPower);
      const isFtpTestStep = !!(w && w.p === 'FTP_TEST');
      const isFtpTestSustained = !!(isFtpTestStep && !/RAMP/i.test(w.id || '') && s[1] >= 300 && Math.max(s[2], s[3]) >= 0.90);
      const isAllOutSprint = !!((w && ['SPRINT','SPT','APP_SPRINT'].includes(w.p) && s[1] <= 45 && Math.max(s[2], s[3]) >= 1.35) || (s[1] <= 30 && Math.max(s[2], s[3]) >= 1.50));
      if (isFtpTestSustained) {
        pwr = 'freeride';
      } else if (f === t) {
        if (useSingle || isAllOutSprint || isFtpTestStep) {
          pwr = `${f}%`;
        } else {
          const halfPct = Math.min(3, Math.max(1, Math.floor((7.5 / Math.max(100, ftpCur)) * 100)));
          const lo = Math.max(40, f - halfPct), hi = f + halfPct;
          pwr = `${lo}-${hi}%`;
        }
      } else {
        pwr = `ramp ${f}-${t}%`;
      }
    } else if (s[4] === 'w') {
      pwr = `${Math.round(s[2])}w`;
    }
    const cadStr = s[5] ? ` ${s[5] - 5}-${s[5] + 5}rpm` : '';
    lines.push(`- ${durStr} ${pwr}${cadStr}`);
  }
  return lines.join('\n');
}

function validateDsl(dsl) {
  const stepLines = dsl.split('\n').filter(l => l.trim().startsWith('- '));
  const hasNonAscii = stepLines.some(l => /[^\x00-\x7F]/.test(l));
  const stepRe = /^-\s+\d+[ms]\s+(?:freeride|ramp\s+\d+-\d+%|\d+(?:-\d+)?%|\d+w)(?:\s+\d+-\d+rpm)?$/;
  const invalidSteps = stepLines.filter(l => !stepRe.test(l.trim()));
  return { ok: stepLines.length > 0 && !hasNonAscii && invalidSteps.length === 0, steps: stepLines.length, hasNonAscii, invalidCount: invalidSteps.length };
}

