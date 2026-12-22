// ==================== 9.5 ANALYTICS PURE MODELS (v19.0 P0 & P1) ====================
function addDaysToIso(dateStr, deltaDays) {
  const [y, m, d] = String(dateStr || '2026-01-01').slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + Math.round(deltaDays || 0)));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function computeZoneButterflyModel(activities, opts = {}) {
  const list = Array.isArray(activities) ? activities : [];
  const windowDays = (Number.isFinite(Number(opts.windowDays)) && Number(opts.windowDays) > 0)
    ? Math.round(Number(opts.windowDays)) : 28;
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  let endDateStr = (typeof opts.endDateStr === 'string' && isoRe.test(opts.endDateStr.slice(0, 10)))
    ? opts.endDateStr.slice(0, 10) : '';
  if (!endDateStr) {
    let maxD = '';
    for (const a of list) {
      if (!a || !isRideType(a.type)) continue;
      const d = String(a.start_date_local || '').slice(0, 10);
      if (isoRe.test(d) && d > maxD) maxD = d;
    }
    endDateStr = maxD || localDateStr(new Date());
  }

  const pwrSecs = [0, 0, 0, 0, 0, 0, 0];
  const hrSecs = [0, 0, 0, 0, 0];
  let sampleCount = 0, pwrSampleCount = 0, hrSampleCount = 0, pwrHasOverflow = false;

  for (const a of list) {
    if (!a || !isRideType(a.type)) continue;
    const dStr = String(a.start_date_local || '').slice(0, 10);
    if (!isoRe.test(dStr)) continue;
    const age = dateDiffDays(endDateStr, dStr);
    if (age < 0 || age >= windowDays) continue;
    sampleCount++;

    const pzt = a.icu_zone_times;
    if (Array.isArray(pzt) && pzt.length) {
      let actPwr = 0;
      for (let i = 0; i < pzt.length; i++) {
        const v = typeof pzt[i] === 'number' ? pzt[i] : Number(pzt[i]?.secs || 0);
        if (Number.isFinite(v) && v > 0) {
          const idx = Math.min(6, i);
          if (i >= 7) pwrHasOverflow = true;
          pwrSecs[idx] += v;
          actPwr += v;
        }
      }
      if (actPwr > 0) pwrSampleCount++;
    }

    const hzt = a.icu_hr_zone_times;
    if (Array.isArray(hzt) && hzt.length) {
      let actHr = 0;
      for (let i = 0; i < hzt.length; i++) {
        const v = typeof hzt[i] === 'number' ? hzt[i] : Number(hzt[i]?.secs || 0);
        if (Number.isFinite(v) && v > 0) {
          const idx = Math.min(4, i);
          hrSecs[idx] += v;
          actHr += v;
        }
      }
      if (actHr > 0) hrSampleCount++;
    }
  }

  const totalPwrSec = pwrSecs.reduce((s, v) => s + v, 0);
  const totalHrSec = hrSecs.reduce((s, v) => s + v, 0);
  const pwrPcts = totalPwrSec > 0 ? pwrSecs.map(s => +(s * 100 / totalPwrSec).toFixed(1)) : [0, 0, 0, 0, 0, 0, 0];
  const hrPcts = totalHrSec > 0 ? hrSecs.map(s => +(s * 100 / totalHrSec).toFixed(1)) : [0, 0, 0, 0, 0];

  return {
    version: 'zone_butterfly_v1',
    status: (totalPwrSec > 0 || totalHrSec > 0) ? 'ready' : 'empty',
    windowDays,
    asOf: endDateStr,
    sampleCount,
    pwrSampleCount,
    hrSampleCount,
    pwrSecs,
    hrSecs,
    pwrPcts,
    hrPcts,
    totalPwrSec,
    totalHrSec,
    pwrHasOverflow
  };
}

function computeEfTrendModel(activities, opts = {}) {
  const list = Array.isArray(activities) ? activities : [];
  const windowDays = (Number.isFinite(Number(opts.windowDays)) && Number(opts.windowDays) > 0)
    ? Math.round(Number(opts.windowDays)) : 84;
  const scope = (opts.scope === 'outdoor' || opts.scope === 'indoor') ? opts.scope : 'all';
  const steadyOnly = opts.steadyOnly !== undefined ? !!opts.steadyOnly : true;
  const ftp = (Number.isFinite(Number(opts.ftp)) && Number(opts.ftp) > 0) ? Number(opts.ftp) : 180;
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;

  let endDateStr = (typeof opts.endDateStr === 'string' && isoRe.test(opts.endDateStr.slice(0, 10)))
    ? opts.endDateStr.slice(0, 10) : '';
  if (!endDateStr) {
    let maxD = '';
    for (const a of list) {
      if (!a || !isRideType(a.type)) continue;
      const d = String(a.start_date_local || '').slice(0, 10);
      if (isoRe.test(d) && d > maxD) maxD = d;
    }
    endDateStr = maxD || localDateStr(new Date());
  }

  const reasons = {};
  const bumpReason = k => { reasons[k] = (reasons[k] || 0) + 1; };
  const byDate = {};
  let sampleCount = 0;

  for (const a of list) {
    if (!a || !isRideType(a.type)) continue;
    const dStr = String(a.start_date_local || '').slice(0, 10);
    if (!isoRe.test(dStr)) continue;
    const age = dateDiffDays(endDateStr, dStr);
    if (age < 0 || age >= windowDays) continue;
    if (scope === 'outdoor' && a.type === 'VirtualRide') continue;
    if (scope === 'indoor' && a.type !== 'VirtualRide') continue;

    const mov = Number(a.moving_time);
    if (!Number.isFinite(mov) || mov < 1800) { bumpReason('short_duration'); continue; }

    const hr = Number(a.average_heartrate);
    if (!Number.isFinite(hr) || hr < 40 || hr > 225) { bumpReason('missing_hr'); continue; }

    const np = Number(a.icu_weighted_avg_watts);
    if (!Number.isFinite(np) || np <= 0) { bumpReason('missing_np'); continue; }

    if (steadyOnly) {
      let ifVal = null;
      const rawInt = Number(a.icu_intensity);
      if (Number.isFinite(rawInt) && rawInt > 0) {
        ifVal = rawInt > 3 ? rawInt / 100 : rawInt;
      } else if (ftp > 0) {
        ifVal = np / ftp;
      }
      if (ifVal != null && (ifVal < 0.55 || ifVal > 0.82)) { bumpReason('outside_steady_if'); continue; }

      const rawIcuAvg = Number(a.icu_average_watts);
      const rawAvgP = (Number.isFinite(rawIcuAvg) && rawIcuAvg > 0) ? rawIcuAvg : Number(a.average_watts);
      if (Number.isFinite(rawAvgP) && rawAvgP > 0) {
        const vi = np / rawAvgP;
        if (vi > 1.08) { bumpReason('high_vi'); continue; }
      }
    }

    sampleCount++;
    const w = mov / 3600;
    const ef = np / hr;
    if (!byDate[dStr]) byDate[dStr] = { wSum: 0, efWSum: 0, npWSum: 0, hrWSum: 0, count: 0 };
    byDate[dStr].wSum += w;
    byDate[dStr].efWSum += w * ef;
    byDate[dStr].npWSum += w * np;
    byDate[dStr].hrWSum += w * hr;
    byDate[dStr].count += 1;
  }

  const dates = Object.keys(byDate).sort();
  const firstValidDate = dates.length ? dates[0] : null;
  const rawPoints = dates.map(d => {
    const b = byDate[d];
    return {
      date: d,
      x: dateDiffDays(d, firstValidDate),
      ef: b.efWSum / b.wSum,
      weightHours: b.wSum,
      np: b.npWSum / b.wSum,
      avgHr: b.hrWSum / b.wSum,
      excluded: false,
      sourceCount: b.count
    };
  });

  // Q1 Fix: Robust single-pass outlier day screening using unweighted daily median + max(0.15*median, 2.5*MAD)
  let includedCount = 0, excludedCount = 0;
  if (rawPoints.length > 0) {
    const sortedEfs = rawPoints.map(p => p.ef).sort((a, b) => a - b);
    const medOf = arr => {
      const m = arr.length >> 1;
      return arr.length % 2 ? arr[m] : (arr[m - 1] + arr[m]) / 2;
    };
    const efMedian = medOf(sortedEfs);
    const absDevs = rawPoints.map(p => Math.abs(p.ef - efMedian)).sort((a, b) => a - b);
    const efMad = medOf(absDevs);
    const halfBand = Math.max(0.15 * efMedian, 2.5 * efMad);
    const lo = efMedian - halfBand, hi = efMedian + halfBand;
    for (const p of rawPoints) {
      if (p.ef < lo || p.ef > hi) {
        p.excluded = true;
        excludedCount++;
      } else {
        p.excluded = false;
        includedCount++;
      }
    }
    if (excludedCount > 0) reasons.outlier_day = excludedCount;
  }

  const minDays = windowDays <= 45 ? 8 : 12;
  const minSpan = windowDays <= 45 ? 28 : 42;
  const included = rawPoints.filter(p => !p.excluded);
  const spanDays = included.length >= 2 ? (included[included.length - 1].x - included[0].x) : 0;
  const status = (included.length >= minDays && spanDays >= minSpan) ? 'ready' : 'insufficient';

  let intercept = null, slopePerDay = null, slopePerWeek = null, deltaSpan = null, deltaWindow = null, weightedEf = null, r2 = null;
  if (status === 'ready') {
    const W = included.reduce((s, p) => s + p.weightHours, 0);
    const xBar = included.reduce((s, p) => s + p.weightHours * p.x, 0) / W;
    const yBar = included.reduce((s, p) => s + p.weightHours * p.ef, 0) / W;
    let sxx = 0, sxy = 0, syy = 0;
    for (const p of included) {
      const dx = p.x - xBar, dy = p.ef - yBar;
      sxx += p.weightHours * dx * dx;
      sxy += p.weightHours * dx * dy;
      syy += p.weightHours * dy * dy;
    }
    const rawSlope = sxx > 1e-12 ? (sxy / sxx) : 0;
    const rawIntercept = yBar - rawSlope * xBar;
    let rawR2 = null;
    if (sxx > 1e-12 && syy > 1e-12) {
      let ssRes = 0;
      for (const p of included) {
        const err = p.ef - (rawIntercept + rawSlope * p.x);
        ssRes += p.weightHours * err * err;
      }
      const calcR2 = 1 - ssRes / syy;
      if (Number.isFinite(calcR2)) rawR2 = Math.max(0, Math.min(1, calcR2));
    }
    const safeRound = (v, d) => (Number.isFinite(v) ? +v.toFixed(d) : null);
    intercept = safeRound(rawIntercept, 5);
    slopePerDay = safeRound(rawSlope, 6);
    slopePerWeek = safeRound(rawSlope * 7, 5);
    deltaSpan = safeRound(rawSlope * spanDays, 4);
    deltaWindow = safeRound(rawSlope * windowDays, 4);
    weightedEf = safeRound(yBar, 4);
    r2 = safeRound(rawR2, 4);
  }

  return {
    version: 'ef_trend_v1',
    status,
    windowDays,
    scope,
    steadyOnly,
    asOf: endDateStr,
    sampleCount,
    validDayCount: rawPoints.length,
    includedCount,
    excludedCount,
    reasons,
    thresholds: { minDays, minSpan },
    metrics: {
      intercept,
      slopePerDay,
      slopePerWeek,
      deltaSpan,
      deltaWindow,
      weightedEf,
      r2,
      spanDays
    },
    points: rawPoints.map(p => ({
      date: p.date,
      x: p.x,
      ef: +p.ef.toFixed(4),
      weightHours: +p.weightHours.toFixed(2),
      np: Math.round(p.np),
      avgHr: Math.round(p.avgHr),
      excluded: p.excluded,
      sourceCount: p.sourceCount
    }))
  };
}

function renderZoneButterflyCard() {
  const body = document.getElementById('ana-butterfly-body');
  const meta = document.getElementById('ana-butterfly-meta');
  if (!body) return;
  document.querySelectorAll('#ana-butterfly-card [data-bf-win]').forEach(b => {
    const isAct = Number(b.dataset.bfWin) === analyticsButterflyDays;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });
  const m = computeZoneButterflyModel(STATE.activities, { windowDays: analyticsButterflyDays });
  if (meta) {
    meta.textContent = m.status === 'ready'
      ? `近 ${m.windowDays} 天（截至 ${m.asOf}）· 功率臂 ${m.pwrSampleCount} 场 (${(m.totalPwrSec / 3600).toFixed(1)}h) / 心率臂 ${m.hrSampleCount} 场 (${(m.totalHrSec / 3600).toFixed(1)}h)${m.pwrHasOverflow ? ' · Z8+已归入Z7+' : ''}`
      : `近 ${m.windowDays} 天暂无有效功率/心率区间时长数据`;
  }
  if (m.status !== 'ready') {
    body.innerHTML = `<div class="bg-[#0d131d] border border-garmin-border rounded-lg px-3 py-5 text-center text-xs text-slate-400">近 ${m.windowDays} 天暂无骑行功率/心率区间分布数据；同步 Intervals.icu 活动记录后将自动绘制两套独立区间分布。</div>`;
    return;
  }
  const pwrCols = ['bg-slate-400', 'bg-sky-500', 'bg-emerald-500', 'bg-amber-500', 'bg-orange-500', 'bg-rose-500', 'bg-purple-500'];
  const hrCols = ['bg-slate-400', 'bg-sky-400', 'bg-emerald-400', 'bg-amber-400', 'bg-rose-500'];
  const maxPct = Math.max(10, ...m.pwrPcts, ...m.hrPcts);
  const fmtH = sec => sec >= 3600 ? `${(sec / 3600).toFixed(1)}h` : `${Math.round(sec / 60)}m`;

  const headerRow = `
    <div class="ana-bf-grid text-[11px] font-semibold text-slate-400 pb-1 border-b border-garmin-border/60">
      <div class="text-right text-sky-300">功率 7 区 (n=${m.pwrSampleCount} · ${fmtH(m.totalPwrSec)})</div>
      <div class="text-center">区间</div>
      <div class="text-left text-rose-300">心率 5 区 (n=${m.hrSampleCount} · ${fmtH(m.totalHrSec)})</div>
    </div>`;
  const rows = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const pPct = m.pwrPcts[i] || 0;
    const pW = Math.min(100, Math.round(pPct * 100 / maxPct));
    const hasHr = i < 5 && m.totalHrSec > 0;
    const hPct = hasHr ? (m.hrPcts[i] || 0) : 0;
    const hW = hasHr ? Math.min(100, Math.round(hPct * 100 / maxPct)) : 0;
    const zLbl = (i === 6 && m.pwrHasOverflow) ? 'Z7+' : `Z${i + 1}`;
    return `
      <div class="ana-bf-grid text-[11px] font-mono">
        <div class="flex items-center justify-end gap-1.5 min-w-0">
          <span class="text-slate-400 shrink-0">${pPct.toFixed(1)}%<span class="hidden sm:inline text-slate-500"> (${fmtH(m.pwrSecs[i])})</span></span>
          <div class="w-full max-w-[140px] sm:max-w-[220px] h-3 bg-slate-800/90 rounded-sm overflow-hidden flex justify-end">
            <div class="h-full ${pwrCols[i]}" style="width:${pW}%"></div>
          </div>
        </div>
        <div class="text-center font-bold text-slate-200 bg-[#0d131d] border border-garmin-border/70 rounded py-0.5">${zLbl}</div>
        <div class="flex items-center justify-start gap-1.5 min-w-0">
          ${hasHr
            ? `<div class="w-full max-w-[140px] sm:max-w-[220px] h-3 bg-slate-800/90 rounded-sm overflow-hidden"><div class="h-full ${hrCols[i]}" style="width:${hW}%"></div></div><span class="text-slate-400 shrink-0">${hPct.toFixed(1)}%<span class="hidden sm:inline text-slate-500"> (${fmtH(m.hrSecs[i])})</span></span>`
            : `<span class="text-slate-600">—</span>`}
        </div>
      </div>`;
  }).join('');
  body.innerHTML = headerRow + rows;
}

function renderPeakPowerTable() {
  const tbody = document.getElementById('ana-peak-tbody');
  const note = document.getElementById('ana-peak-note');
  if (!tbody) return;
  const ftp = Math.max(50, Number(STATE.settings.ftp) || 180);
  const wt = Math.max(35, Number(STATE.settings.weight) || 68);
  const durations = [
    { label: '15s', sec: 15 }, { label: '30s', sec: 30 }, { label: '1m', sec: 60 },
    { label: '3m', sec: 180 }, { label: '5m', sec: 300 }, { label: '10m', sec: 600 },
    { label: '20m', sec: 1200 }, { label: '30m', sec: 1800 }, { label: '45m', sec: 2700 },
    { label: '1h', sec: 3600 }, { label: '2h', sec: 7200 }, { label: '3h', sec: 10800 }
  ];
  const hasAll = !!(STATE.powerCurve90d && STATE.powerCurve90d.secs && STATE.powerCurve90d.secs.length);
  const hasIn = !!(STATE.powerCurveIndoor90d && STATE.powerCurveIndoor90d.secs && STATE.powerCurveIndoor90d.secs.length);
  const minAllSec = hasAll ? Math.min(...STATE.powerCurve90d.secs) : Infinity;
  const maxAllSec = hasAll ? Math.max(...STATE.powerCurve90d.secs) : 0;
  const minInSec = hasIn ? Math.min(...STATE.powerCurveIndoor90d.secs) : Infinity;
  const maxInSec = hasIn ? Math.max(...STATE.powerCurveIndoor90d.secs) : 0;
  const allExact = new Set(hasAll ? STATE.powerCurve90d.secs : []);
  const inExact = new Set(hasIn ? STATE.powerCurveIndoor90d.secs : []);
  if (note) {
    note.textContent = hasAll
      ? `FTP ${ftp}W · 体重 ${wt}kg · Ride 覆盖 ${Math.round(minAllSec)}s–${Math.round(maxAllSec / 60)}m（* 为相邻实测点线性插值估算，非直接实测；越界显示 --）`
      : '同步 Intervals.icu 90 天功率曲线后自动填充峰值记录（* 为线性插值估算，不外推）';
  }
  const peakEntry = (curve, minSec, maxSec, exactSet, sec) => {
    if (!curve || sec < minSec || sec > maxSec) return null;
    const w = expectedPowerFromCurve(curve, sec);
    return w != null ? { w, interp: !exactSet.has(sec) } : null;
  };
  const fmtPeak = ent => ent != null
    ? `${ent.w}W${ent.interp ? '<sup class="text-amber-300"><em>*</em></sup>' : ''} <span class="text-slate-400">(${(ent.w / wt).toFixed(2)})</span>`
    : '<span class="text-slate-500">--</span>';
  tbody.innerHTML = durations.map(d => {
    const allEnt = hasAll ? peakEntry(STATE.powerCurve90d, minAllSec, maxAllSec, allExact, d.sec) : null;
    const inEnt = hasIn ? peakEntry(STATE.powerCurveIndoor90d, minInSec, maxInSec, inExact, d.sec) : null;
    const pctStr = allEnt != null ? `${Math.round(allEnt.w * 100 / ftp)}%` : '--';
    return `<tr>
      <td class="py-1.5 pr-2 font-semibold text-sky-300">${d.label}</td>
      <td class="py-1.5 px-2">${fmtPeak(allEnt)}</td>
      <td class="py-1.5 px-2 text-slate-300">${fmtPeak(inEnt)}</td>
      <td class="py-1.5 pl-2 text-right text-slate-300">${pctStr}</td>
    </tr>`;
  }).join('');
}

function renderEfTrendCard(allowChart = false) {
  const card = document.getElementById('ef-trend-card');
  if (!card) return;
  card.querySelectorAll('[data-ef-win]').forEach(b => {
    const isAct = Number(b.dataset.efWin) === efTrendOpts.windowDays;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });
  card.querySelectorAll('[data-ef-scope]').forEach(b => {
    const isAct = b.dataset.efScope === efTrendOpts.scope;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });
  card.querySelectorAll('[data-ef-steady]').forEach(b => {
    const isAct = (b.dataset.efSteady === '1') === efTrendOpts.steadyOnly;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });

  const res = computeEfTrendModel(STATE.activities, {
    windowDays: efTrendOpts.windowDays,
    scope: efTrendOpts.scope,
    steadyOnly: efTrendOpts.steadyOnly,
    ftp: STATE.settings.ftp || 180
  });

  const elDays = document.getElementById('ef-kpi-days');
  const elSpan = document.getElementById('ef-kpi-span');
  const elBase = document.getElementById('ef-kpi-base');
  const elSlope = document.getElementById('ef-kpi-slope');
  const elSlopeSub = document.getElementById('ef-kpi-slope-sub');
  const elR2 = document.getElementById('ef-kpi-r2');
  const elR2Sub = document.getElementById('ef-kpi-r2-sub');
  const elStatus = document.getElementById('ef-trend-status');

  const reasonLabels = {
    short_duration: '时长<30m',
    missing_hr: '缺心率',
    missing_np: '缺NP',
    outside_steady_if: '超出IF区间',
    high_vi: 'VI>1.08',
    outlier_day: '异常日'
  };
  const reasonParts = Object.entries(res.reasons || {}).filter(([, v]) => v > 0).map(([k, v]) => `${reasonLabels[k] || k} ${v}`);
  const reasonSuffix = reasonParts.length ? ` · 筛除明细：${reasonParts.join(' / ')}` : '';

  if (res.status === 'ready') {
    if (elDays) elDays.textContent = `${res.includedCount} / ${res.validDayCount} 天`;
    if (elSpan) elSpan.textContent = `跨度 ${res.metrics.spanDays} 天${res.excludedCount ? ` · 剔除异常 ${res.excludedCount} 天` : ''}`;
    if (elBase) elBase.textContent = res.metrics.weightedEf != null ? res.metrics.weightedEf.toFixed(2) : '--';
    const spw = res.metrics.slopePerWeek;
    const r2Val = res.metrics.r2;
    const showArrow = r2Val != null && r2Val >= 0.10 && spw != null && Math.abs(spw) > 1e-4;
    const arrow = showArrow ? (spw > 0 ? ' ↑' : ' ↓') : '';
    if (elSlope) {
      elSlope.textContent = spw != null ? `${spw >= 0 ? '+' : ''}${spw.toFixed(3)}${arrow}` : '--';
      elSlope.className = `text-base font-mono font-bold mt-0.5 ${!showArrow ? 'text-slate-200' : spw > 0 ? 'text-emerald-400' : 'text-amber-400'}`;
    }
    if (elSlopeSub) {
      elSlopeSub.textContent = res.metrics.deltaSpan != null
        ? `跨度变化 ${res.metrics.deltaSpan >= 0 ? '+' : ''}${res.metrics.deltaSpan.toFixed(3)}`
        : '窗口变化 --';
    }
    if (elR2) elR2.textContent = r2Val != null ? r2Val.toFixed(2) : '--';
    if (elR2Sub) {
      elR2Sub.textContent = r2Val == null
        ? 'EF无变化，R²不适用（隐藏箭头）'
        : (r2Val >= 0.10 ? '样本内具备线性趋势特征' : 'R² < 0.10（离散度偏高，隐藏箭头）');
    }
    if (elStatus) {
      elStatus.innerHTML = `<span class="text-emerald-300 font-semibold">模型就绪</span> · 窗口 ${res.windowDays} 天（截至 ${res.asOf}），候选 <strong>${res.sampleCount}</strong> 场有效骑行（入模 ${res.includedCount} 天${res.excludedCount ? `，另剔除 ${res.excludedCount} 个异常日已空心灰点标出` : ''}）${reasonSuffix}。`;
    }
  } else {
    if (elDays) elDays.textContent = '--';
    if (elSpan) elSpan.textContent = `当前 ${res.includedCount}/${res.thresholds.minDays} 天 · 跨度 ${res.metrics.spanDays}/${res.thresholds.minSpan} 天`;
    if (elBase) elBase.textContent = '--';
    if (elSlope) { elSlope.textContent = '--'; elSlope.className = 'text-base font-mono font-bold text-slate-400 mt-0.5'; }
    if (elSlopeSub) elSlopeSub.textContent = '样本不足，不输出斜率';
    if (elR2) elR2.textContent = '--';
    if (elR2Sub) elR2Sub.textContent = 'R² ≥ 0.10 显箭头';
    const needDays = Math.max(0, res.thresholds.minDays - res.includedCount);
    const needSpan = Math.max(0, res.thresholds.minSpan - res.metrics.spanDays);
    const missParts = [];
    if (needDays > 0) missParts.push(`还差 ${needDays} 个有效日`);
    if (needSpan > 0) missParts.push(`时间跨度还差 ${needSpan} 天`);
    if (elStatus) {
      elStatus.innerHTML = `<span class="text-amber-300 font-semibold">样本不足</span> · 需至少 ${res.thresholds.minDays} 个有效日且跨度 ≥ ${res.thresholds.minSpan} 天（当前 ${res.includedCount} 日 / 跨度 ${res.metrics.spanDays} 天，${missParts.join('，') || '请同步更多带心率与功率的骑行'}）${reasonSuffix}。`;
    }
  }

  if (!allowChart) return;
  if (chartEfTrend) { chartEfTrend.destroy(); chartEfTrend = null; }
  if (!chartReady('chart-ef-trend')) return;

  const isMobChart = typeof window !== 'undefined' && window.innerWidth < 640;
  const gcTooltip = { backgroundColor: '#0B0E11', borderColor: '#262E3A', borderWidth: 1, titleColor: '#F3F4F6', bodyColor: '#F3F4F6', cornerRadius: 4, displayColors: true };
  const incPts = res.points.filter(p => !p.excluded).map(p => ({ x: p.x, y: p.ef, date: p.date, np: p.np, hr: p.avgHr, h: p.weightHours, srcCnt: p.sourceCount }));
  const excPts = res.points.filter(p => p.excluded).map(p => ({ x: p.x, y: p.ef, date: p.date, np: p.np, hr: p.avgHr, h: p.weightHours, srcCnt: p.sourceCount }));
  const firstDate = res.points.length ? res.points[0].date : res.asOf;

  const datasets = [
    {
      label: '纳入有效日 EF',
      data: incPts,
      backgroundColor: '#007CC3',
      borderColor: '#38bdf8',
      borderWidth: 1.5,
      pointRadius: isMobChart ? 3.5 : 4.5,
      pointHoverRadius: 6
    }
  ];
  if (excPts.length) {
    datasets.push({
      label: '异常日（已剔除回归）',
      data: excPts,
      backgroundColor: 'rgba(11,14,17,0.2)',
      borderColor: '#64748b',
      borderWidth: 1.8,
      pointRadius: isMobChart ? 3.5 : 4.5,
      pointHoverRadius: 6
    });
  }
  if (res.status === 'ready' && incPts.length >= 2 && res.metrics.intercept != null && res.metrics.slopePerDay != null) {
    const x0 = incPts[0].x, x1 = incPts[incPts.length - 1].x;
    datasets.push({
      type: 'line',
      label: '加权趋势线',
      data: [
        { x: x0, y: +(res.metrics.intercept + res.metrics.slopePerDay * x0).toFixed(4) },
        { x: x1, y: +(res.metrics.intercept + res.metrics.slopePerDay * x1).toFixed(4) }
      ],
      borderColor: '#10b981',
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false
    });
  }

  chartEfTrend = new Chart(document.getElementById('chart-ef-trend').getContext('2d'), {
    type: 'scatter',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } },
        tooltip: {
          ...gcTooltip,
          callbacks: {
            label: ctx => {
              const raw = ctx.raw || {};
              if (raw.date) {
                if (raw.srcCnt > 1) return `${raw.date} (${raw.srcCnt}场) · 加权 EF ${Number(raw.y).toFixed(2)}（逐场EF加权；均NP ${raw.np}W / 均HR ${raw.hr}bpm · ${raw.h}h，非NP÷HR）`;
                return `${raw.date} · EF ${Number(raw.y).toFixed(2)} (NP ${raw.np}W / HR ${raw.hr}bpm · ${raw.h}h)`;
              }
              return `${ctx.dataset.label}: ${Number(raw.y).toFixed(2)}`;
            }
          }
        }
      },
      scales: {
        x: {
          type: 'linear',
          grid: { display: false },
          ticks: {
            color: '#484F58',
            maxTicksLimit: isMobChart ? 4 : 8,
            callback: val => addDaysToIso(firstDate, val).slice(5)
          }
        },
        y: {
          border: { display: false },
          ticks: { color: '#484F58' },
          grid: { color: '#21262D', tickLength: 0 }
        }
      }
    }
  });
}

