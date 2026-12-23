// ==================== 9.6 v19.1 HR DURATION CURVE (HRDC) ====================
const HRDC_DURATIONS = [60, 180, 300, 600, 900, 1200, 1800, 2700, 3600, 7200];
const HRDC_LABELS = ['1m', '3m', '5m', '10m', '15m', '20m', '30m', '45m', '60m', '2h'];

function computeActivityHrCurve(hrArr, timeArr, opts = {}) {
  if (!Array.isArray(hrArr) || !Array.isArray(timeArr) || hrArr.length !== timeArr.length || hrArr.length < 2) {
    return null;
  }
  // V9: Fixed wide physiological bounds [20, 250] bpm; do NOT drop > maxHr+15 silently
  const MIN_HR = 20, MAX_HR = 250;
  const best = {};
  for (const d of HRDC_DURATIONS) best[d] = null;

  let validSpanSec = 0, totalSegments = 0, droppedSpikes = 0, maxHrSeen = 0;

  // V2: Resample contiguous segment strictly by real timestamps onto 1Hz integer-second grid
  const processSegment = segPts => {
    if (segPts.length < 2) return;
    const tStart = segPts[0].t;
    const tEnd = segPts[segPts.length - 1].t;
    const realSpan = tEnd - tStart;
    if (realSpan <= 0) return;
    totalSegments++;
    validSpanSec += realSpan;

    const firstTick = Math.ceil(tStart);
    const lastTick = Math.floor(tEnd);
    const gridLen = lastTick - firstTick + 1;
    if (gridLen < 60 || realSpan < 59) return;

    const seg = new Float64Array(gridLen);
    let j = 0;
    for (let k = 0; k < gridLen; k++) {
      const tk = firstTick + k;
      while (j + 1 < segPts.length && segPts[j + 1].t < tk) j++;
      if (j + 1 >= segPts.length) {
        seg[k] = segPts[segPts.length - 1].hr;
      } else {
        const p0 = segPts[j], p1 = segPts[j + 1];
        const dt = p1.t - p0.t;
        seg[k] = dt > 0 ? (p0.hr + (p1.hr - p0.hr) * ((tk - p0.t) / dt)) : p0.hr;
      }
    }

    const pref = new Float64Array(gridLen + 1);
    for (let i = 0; i < gridLen; i++) pref[i + 1] = pref[i] + seg[i];
    for (const d of HRDC_DURATIONS) {
      // Never produce best[d] if real span is shorter than d (allow 1s fencepost for standard 0..N-1 1Hz streams)
      if (d > gridLen || realSpan + 1.0 < d) continue;
      let maxSum = -1;
      for (let i = d; i <= gridLen; i++) {
        const s = pref[i] - pref[i - d];
        if (s > maxSum) maxSum = s;
      }
      const avg = maxSum / d;
      if (Number.isFinite(avg) && (best[d] == null || avg > best[d])) {
        best[d] = +avg.toFixed(1);
      }
    }
  };

  let segPts = [];
  let prevT = null, prevHr = null;
  for (let i = 0; i < hrArr.length; i++) {
    const t = Number(timeArr[i]);
    const hr = Number(hrArr[i]);
    if (!Number.isFinite(t) || !Number.isFinite(hr) || hr < MIN_HR || hr > MAX_HR) {
      if (segPts.length) { processSegment(segPts); segPts = []; }
      prevT = null; prevHr = null;
      continue;
    }
    if (prevT == null) {
      segPts = [{ t, hr }];
      prevT = t; prevHr = hr;
      if (hr > maxHrSeen) maxHrSeen = hr;
      continue;
    }
    const dt = t - prevT;
    if (dt <= 0) continue; // ignore duplicate/non-monotonic timestamp
    if (dt > 5) {
      processSegment(segPts);
      segPts = [{ t, hr }];
      prevT = t; prevHr = hr;
      if (hr > maxHrSeen) maxHrSeen = hr;
      continue;
    }
    if (Math.abs(hr - prevHr) / dt > 15) {
      droppedSpikes++;
      continue;
    }
    segPts.push({ t, hr });
    if (hr > maxHrSeen) maxHrSeen = hr;
    prevT = t; prevHr = hr;
  }
  if (segPts.length) processSegment(segPts);

  const roundedBest = {};
  for (const d of HRDC_DURATIONS) {
    roundedBest[d] = best[d] != null ? Math.round(best[d]) : null;
  }
  const validSec = Math.round(validSpanSec);
  let skipReason = null;
  if (validSec === 0 && timeArr.length >= 2) {
    let dtSum = 0, dtCnt = 0;
    for (let i = 1; i < timeArr.length; i++) {
      const dti = Number(timeArr[i]) - Number(timeArr[i - 1]);
      if (Number.isFinite(dti) && dti > 0) { dtSum += dti; dtCnt++; }
    }
    if (dtCnt > 0) {
      const avgDt = dtSum / dtCnt;
      if (avgDt > 500) skipReason = `疑似毫秒级时间戳（平均间隔 ${Math.round(avgDt)}），需为秒级 time 流`;
      else if (avgDt > 5) skipReason = `采样间隔过稀（平均 ${avgDt.toFixed(1)}s > 5s）`;
    }
  }
  return {
    best: roundedBest,
    validSec,
    totalSegments,
    droppedSpikes,
    maxHrSeen: Math.round(maxHrSeen),
    ...(skipReason ? { skipReason } : {})
  };
}

function aggregateHrDurationCurve(cacheActs, activities, opts = {}) {
  const windowDays = (Number.isFinite(Number(opts.windowDays)) && Number(opts.windowDays) > 0)
    ? Math.round(Number(opts.windowDays)) : 90;
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  const list = Array.isArray(activities) ? activities : [];
  const cache = (cacheActs && typeof cacheActs === 'object') ? cacheActs : {};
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

  const curve = {};
  for (const d of HRDC_DURATIONS) curve[d] = null;
  let sampleCount = 0, totalValidSec = 0, totalDroppedSpikes = 0, maxHrSeen = 0;

  const actById = {};
  for (const a of list) {
    if (a && a.id != null) actById[String(a.id)] = a;
  }

  const ftpSetting = Number(opts.ftp) > 0 ? Number(opts.ftp) : 0;
  const maxHrSetting = Number(opts.maxHr) > 0 ? Math.round(Number(opts.maxHr)) : 0;
  let lthrBest30m = null, lthrBest20m = null;

  for (const [id, entry] of Object.entries(cache)) {
    if (!entry || !entry.best) continue;
    // V8: Exclude ghost cache entries whose activity no longer exists in STATE.activities
    const act = actById[id];
    if (!act) continue;
    // H1/AN-01: Strict per-entry fingerprint validation (schemaVersion, maxHr, movingTime, date, type)
    if (entry.schemaVersion !== 2) continue;
    if ((Math.round(Number(entry.maxHr) || 0)) !== maxHrSetting) continue;
    const actMt = Math.round(Number(act.moving_time) || 0);
    if (Math.abs((Number(entry.movingTime) || 0) - actMt) > 5) continue;
    const actDate = String(act.start_date_local || '').slice(0, 10);
    if (!isoRe.test(actDate) || entry.date !== actDate) continue;
    if (!isRideType(act.type) || entry.type !== act.type) continue;
    const dStr = actDate;
    const age = dateDiffDays(endDateStr, dStr);
    if (age < 0 || age >= windowDays) continue;

    sampleCount++;
    totalValidSec += Number(entry.validSec) || 0;
    totalDroppedSpikes += Number(entry.droppedSpikes) || 0;
    if ((Number(entry.maxHrSeen) || 0) > maxHrSeen) maxHrSeen = Number(entry.maxHrSeen) || 0;

    for (const d of HRDC_DURATIONS) {
      const val = Number(entry.best[d]);
      if (Number.isFinite(val) && val >= 20 && val <= 250) {
        if (!curve[d] || val > curve[d].bpm) {
          curve[d] = { bpm: Math.round(val), actId: id, date: dStr };
        }
      }
    }

    // V10: Threshold-effort gate for LTHR reference (duration >=20m AND NP/avgW >= 0.85*FTP or IF >= 0.85)
    const durSec = Number(act.moving_time) || Number(entry.validSec) || 0;
    const pwrW = Number(act.icu_weighted_avg_watts) || Number(act.average_watts) || 0;
    const rawIf = Number(act.icu_intensity) || 0;
    const ifNorm = rawIf > 3 ? rawIf / 100 : rawIf;
    const isThresholdEffort = durSec >= 1200 && ((ftpSetting > 0 && pwrW >= 0.85 * ftpSetting) || ifNorm >= 0.85);
    if (isThresholdEffort) {
      const b30 = Number(entry.best[1800]);
      const b20 = Number(entry.best[1200]);
      if (Number.isFinite(b30) && b30 >= 20 && b30 <= 250) {
        if (!lthrBest30m || b30 > lthrBest30m.bpm) lthrBest30m = { bpm: Math.round(b30), actId: id, date: dStr };
      }
      if (Number.isFinite(b20) && b20 >= 20 && b20 <= 250) {
        if (!lthrBest20m || b20 > lthrBest20m.bpm) lthrBest20m = { bpm: Math.round(b20), actId: id, date: dStr };
      }
    }
  }

  let lthrRef = null, lthrSource = null;
  if (lthrBest30m && lthrBest30m.bpm > 0) {
    lthrRef = lthrBest30m.bpm;
    lthrSource = '30m_threshold';
  } else if (lthrBest20m && lthrBest20m.bpm > 0) {
    lthrRef = Math.round(0.95 * lthrBest20m.bpm);
    lthrSource = '20m_threshold_x095';
  }

  const lthrSetting = Number(opts.lthr) > 0 ? Math.round(Number(opts.lthr)) : null;
  const lthrDiff = (lthrRef != null && lthrSetting != null) ? (lthrRef - lthrSetting) : null;
  const check60m = (lthrRef != null && curve[3600] && curve[3600].bpm > 0)
    ? { bpm60: curve[3600].bpm, diff: lthrRef - curve[3600].bpm }
    : null;

  const redFlags = [];
  if (maxHrSeen > 220) redFlags.push(`检测到单场极高心率 ${maxHrSeen} bpm，请核验心率带接触或考虑运动医学评估。`);
  else if (maxHrSetting > 0 && maxHrSeen > maxHrSetting) redFlags.push(`检测到单场最高心率 ${maxHrSeen} bpm 高于当前设置最大心率 (${maxHrSetting} bpm)，建议核验心率带或复核设置。`);
  if (lthrDiff != null && Math.abs(lthrDiff) >= 10) {
    redFlags.push(`阈值努力推算参考 LTHR (${lthrRef} bpm) 与当前设置 (${lthrSetting} bpm) 相差 ${lthrDiff > 0 ? '+' : ''}${lthrDiff} bpm（本页只读提示，不会自动修改设置）。`);
  }
  if (check60m && Math.abs(check60m.diff) > 12) {
    redFlags.push(`阈值推算 LTHR (${lthrRef}) 与 60m 最佳均心率 (${check60m.bpm60}) 差值偏大 (${check60m.diff > 0 ? '+' : ''}${check60m.diff} bpm)，建议复核长时稳态样本。`);
  }

  return {
    version: 'hrdc_v2',
    status: sampleCount > 0 && HRDC_DURATIONS.some(d => curve[d] != null) ? 'ready' : 'empty',
    windowDays,
    asOf: endDateStr,
    sampleCount,
    totalValidHours: +(totalValidSec / 3600).toFixed(1),
    totalDroppedSpikes,
    maxHrSeen,
    curve,
    lthrRef,
    lthrSource,
    lthrSetting,
    lthrDiff,
    check60m,
    redFlags
  };
}

async function fetchAndComputeHrCurve(forceRefresh = false) {
  const id = (STATE.settings.icuId || '').trim();
  const key = (STATE.settings.icuKey || '').trim();
  if (!id || !key) {
    toast('请先在「系统设置」填入 Intervals.icu Athlete ID 与 API Key', 'warn');
    switchTab('settings');
    return;
  }
  if (hrCurveAbortCtrl) return;

  const endStr = localDateStr(new Date());
  const candidates = (STATE.activities || []).filter(a => {
    if (!a || !a.id || !isRideType(a.type)) return false;
    const dStr = String(a.start_date_local || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return false;
    const age = dateDiffDays(endStr, dStr);
    return age >= 0 && age < 90 && (Number(a.average_heartrate) > 0 || a.has_heartrate !== false);
  });

  if (!STATE.hrCurveCache || typeof STATE.hrCurveCache !== 'object') {
    STATE.hrCurveCache = defaultState().hrCurveCache;
  }
  if (!STATE.hrCurveCache.activities || typeof STATE.hrCurveCache.activities !== 'object') {
    STATE.hrCurveCache.activities = {};
  }

  if (forceRefresh) {
    STATE.hrCurveCache.activities = {};
  }
  STATE.hrCurveCache.schemaVersion = 2;
  const curMaxHr = Number(STATE.settings.maxHr) > 0 ? Math.round(Number(STATE.settings.maxHr)) : 0;
  const todo = candidates.filter(a => {
    const ent = STATE.hrCurveCache.activities[String(a.id)];
    if (!ent || !ent.best) return true;
    return ent.schemaVersion !== 2 || (Number(ent.movingTime) || 0) !== (Number(a.moving_time) || 0) || Math.round(Number(ent.maxHr) || 0) !== curMaxHr;
  });
  if (!todo.length) {
    STATE.hrCurveCache.computedAt = new Date().toISOString();
    saveState();
    renderHrCurveCard(!document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'hr');
    toast(candidates.length ? '近 90 天骑行心率曲线已全部缓存，无需重复拉取' : '近 90 天暂无带心率的骑行活动', 'ok');
    return;
  }

  hrCurveAbortCtrl = new AbortController();
  const signal = hrCurveAbortCtrl.signal;
  const btnCalc = document.getElementById('btn-calc-hr-curve');
  const btnCancel = document.getElementById('btn-cancel-hr-curve');
  const pWrap = document.getElementById('hrdc-progress-wrap');
  const pText = document.getElementById('hrdc-progress-text');
  const pPct = document.getElementById('hrdc-progress-pct');
  const pBar = document.getElementById('hrdc-progress-bar');

  if (btnCalc) btnCalc.disabled = true;
  if (btnCancel) btnCancel.classList.remove('hidden');
  if (pWrap) pWrap.classList.remove('hidden');

  let done = 0, okCnt = 0, noStreamCnt = 0, netErrCnt = 0;
  const total = todo.length;
  const updateProg = msg => {
    const pct = total > 0 ? Math.round(done * 100 / total) : 100;
    if (pPct) pPct.textContent = `${pct}%`;
    if (pBar) pBar.style.width = `${pct}%`;
    if (pText) pText.textContent = msg || `正在拉取心率流 (${done}/${total})...`;
  };
  updateProg(`准备拉取 ${total} 场骑行心率流（并发 2）...`);

  let cursor = 0;
  const worker = async () => {
    while (cursor < total && !signal.aborted) {
      const a = todo[cursor++];
      const aid = String(a.id);
      try {
        const res = await icuFetch(`/api/v1/activity/${encodeURIComponent(aid)}/streams?types=heartrate,time`, { signal }, 20000);
        if (!res.ok) { netErrCnt++; }
        else {
          const streams = await res.json();
          const hrStream = Array.isArray(streams) ? streams.find(s => s.type === 'heartrate') : null;
          const timeStream = Array.isArray(streams) ? streams.find(s => s.type === 'time') : null;
          if (!hrStream?.data || !timeStream?.data) {
            noStreamCnt++;
          } else {
            const derived = computeActivityHrCurve(hrStream.data, timeStream.data, { maxHr: STATE.settings.maxHr });
            if (derived && derived.validSec >= 60) {
              STATE.hrCurveCache.activities[aid] = {
                ...derived,
                schemaVersion: 2,
                maxHr: curMaxHr,
                movingTime: Number(a.moving_time) || 0,
                date: String(a.start_date_local || '').slice(0, 10),
                type: a.type
              };
              okCnt++;
            } else {
              noStreamCnt++;
            }
          }
        }
      } catch (err) {
        if (err.name === 'AbortError') break;
        netErrCnt++;
      } finally {
        done++;
        updateProg(`已处理 ${done}/${total} 场 · 成功 ${okCnt} / 无流 ${noStreamCnt} / 异常 ${netErrCnt}`);
      }
    }
  };

  try {
    await Promise.all([worker(), worker()]);
    const allNetFailed = !signal.aborted && okCnt === 0 && netErrCnt > 0;
    STATE.hrCurveCache.computedAt = new Date().toISOString();
    STATE.hrCurveCache.lastError = signal.aborted ? '用户已取消' : (allNetFailed ? `拉取失败：网络或接口异常，0/${total} 成功，请重试` : null);
    saveState();
    const isVis = !document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'hr';
    renderHrCurveCard(isVis);
    if (allNetFailed) {
      const stEl = document.getElementById('hrdc-status');
      if (stEl) stEl.innerHTML = `<span class="text-rose-400 font-semibold">拉取失败：网络或接口异常，0/${total} 成功，请重试</span>`;
      toast(`拉取失败：网络或接口异常，0/${total} 成功，请重试`, 'err');
    } else if (signal.aborted) {
      toast(`已取消心率流拉取（已保留完成缓存 ${okCnt} 场）`, 'warn');
    } else {
      toast(`90 天心率曲线更新完成：成功 ${okCnt} 场，无流 ${noStreamCnt} 场${netErrCnt ? `，异常 ${netErrCnt} 场` : ''}`, netErrCnt > 0 ? 'warn' : 'ok');
    }
  } finally {
    hrCurveAbortCtrl = null;
    if (btnCalc) btnCalc.disabled = false;
    if (btnCancel) btnCancel.classList.add('hidden');
    if (pWrap) pWrap.classList.add('hidden');
  }
}

function renderHrCurveCard(allowChart = false) {
  const badge = document.getElementById('hrdc-coverage-badge');
  const k20 = document.getElementById('hrdc-kpi-20m');
  const k20s = document.getElementById('hrdc-kpi-20m-sub');
  const k30 = document.getElementById('hrdc-kpi-30m');
  const k30s = document.getElementById('hrdc-kpi-30m-sub');
  const k60 = document.getElementById('hrdc-kpi-60m');
  const k60s = document.getElementById('hrdc-kpi-60m-sub');
  const kLthr = document.getElementById('hrdc-kpi-lthr');
  const kLthrS = document.getElementById('hrdc-kpi-lthr-sub');
  const rfEl = document.getElementById('hrdc-redflag');
  const stEl = document.getElementById('hrdc-status');
  const tbody = document.getElementById('hrdc-tbody');
  if (!tbody) return;

  const agg = aggregateHrDurationCurve(STATE.hrCurveCache?.activities, STATE.activities, {
    windowDays: 90,
    lthr: STATE.settings.lthr,
    ftp: STATE.settings.ftp,
    maxHr: STATE.settings.maxHr
  });

  if (badge) {
    badge.textContent = agg.status === 'ready' ? `已覆盖 ${agg.sampleCount} 场 · ${agg.totalValidHours}h` : '待计算';
    badge.className = `pill font-mono ${agg.status === 'ready' ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40' : 'bg-slate-800 text-slate-300 border border-garmin-border'}`;
  }
  const setKpi = (el, sub, obj) => {
    if (el) el.textContent = obj ? `${obj.bpm}` : '--';
    if (sub) sub.textContent = obj ? `bpm · ${obj.date}` : 'bpm';
  };
  setKpi(k20, k20s, agg.curve[1200]);
  setKpi(k30, k30s, agg.curve[1800]);
  setKpi(k60, k60s, agg.curve[3600]);
  if (kLthr) kLthr.textContent = agg.lthrRef != null ? `${agg.lthrRef}` : '--';
  if (kLthrS) {
    if (agg.lthrRef != null) {
      const srcTxt = agg.lthrSource === '30m_threshold' ? '阈值30m最佳' : '0.95×阈值20m';
      kLthrS.textContent = `当前设置 ${agg.lthrSetting ?? '--'} bpm · ${srcTxt}`;
    } else {
      const best2030 = (agg.curve[1800]?.bpm || agg.curve[1200]?.bpm) ?? null;
      kLthrS.textContent = best2030 != null
        ? `实测最高20–30m ${best2030} bpm（非LTHR）`
        : `当前设置 ${agg.lthrSetting ?? '--'} bpm · 无达标阈值样本`;
    }
  }

  if (rfEl) {
    if (agg.redFlags.length) {
      rfEl.classList.remove('hidden');
      rfEl.innerHTML = agg.redFlags.map(x => `<div>• ${esc(x)}</div>`).join('');
    } else {
      rfEl.classList.add('hidden');
      rfEl.innerHTML = '';
    }
  }
  if (stEl) {
    stEl.innerHTML = agg.status === 'ready'
      ? `<span class="text-emerald-300 font-semibold">心率曲线就绪</span> · 统计 ${agg.sampleCount} 场骑行（有效 ${agg.totalValidHours}h，剔除突刺伪影 ${agg.totalDroppedSpikes} 点）。仅缓存派生值，绝不自动覆写 LTHR 设置。`
      : `尚未计算近 90 天心率曲线。点击右上角「计算/更新 90 天心率曲线」后将并发 2 按需拉取心率流（支持中途取消）。`;
  }

  const lthrBase = agg.lthrSetting || agg.lthrRef || 0;
  tbody.innerHTML = HRDC_DURATIONS.map((sec, i) => {
    const item = agg.curve[sec];
    const pctStr = (item && lthrBase > 0) ? `${Math.round(item.bpm * 100 / lthrBase)}%` : '--';
    return `<tr>
      <td class="py-1.5 pr-2 font-semibold text-purple-300">${HRDC_LABELS[i]}</td>
      <td class="py-1.5 px-2">${item ? `${item.bpm} bpm` : '<span class="text-slate-500">--</span>'}</td>
      <td class="py-1.5 px-2 text-slate-300">${pctStr}</td>
      <td class="py-1.5 pl-2 text-right text-slate-400">${item ? item.date : '--'}</td>
    </tr>`;
  }).join('');

  if (!allowChart) return;
  if (chartHrCurve) { chartHrCurve.destroy(); chartHrCurve = null; }
  if (!chartReady('chart-hr-curve')) return;

  const vals = HRDC_DURATIONS.map(sec => agg.curve[sec] ? agg.curve[sec].bpm : null);
  const isMobChart = typeof window !== 'undefined' && window.innerWidth < 640;
  const gcTooltip = { backgroundColor: '#0B0E11', borderColor: '#262E3A', borderWidth: 1, titleColor: '#F3F4F6', bodyColor: '#F3F4F6', cornerRadius: 4, displayColors: true };
  chartHrCurve = new Chart(document.getElementById('chart-hr-curve').getContext('2d'), {
    type: 'line',
    data: {
      labels: HRDC_LABELS,
      datasets: [
        {
          label: '90天最佳均心率 (bpm)',
          data: vals,
          borderColor: '#a855f7',
          backgroundColor: 'rgba(168,85,247,0.12)',
          borderWidth: 2,
          tension: 0.25,
          fill: true,
          spanGaps: true,
          pointRadius: isMobChart ? 2.5 : 3.5
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#484F58', font: { size: 10 } } },
        y: { border: { display: false }, ticks: { color: '#484F58' }, grid: { color: '#21262D', tickLength: 0 } }
      }
    }
  });
}

