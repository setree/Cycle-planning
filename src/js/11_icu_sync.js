// ==================== 10. INTERVALS.ICU LIVE API SYNC, SAFE PUSH & TRACKING ====================
function icuBaseUrl() {
  return (STATE.settings.icuProxy || 'https://intervals.icu').trim().replace(/\/+$/, '');
}
function icuHeaders() {
  try {
    return { 'Authorization': 'Basic ' + btoa('API_KEY:' + STATE.settings.icuKey.trim()), 'Content-Type': 'application/json' };
  } catch (e) {
    throw new Error('Intervals API Key 包含非法非 ASCII 字符，请检查是否误粘贴了空格或中文');
  }
}
async function icuFetch(path, opts = {}, timeoutMs = 20000) {
  const ac = new AbortController();
  const extSig = opts.signal;
  const onExtAbort = () => ac.abort();
  if (extSig) {
    if (extSig.aborted) { ac.abort(); }
    else extSig.addEventListener('abort', onExtAbort, { once: true });
  }
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(icuBaseUrl() + path, {
      ...opts,
      headers: { ...icuHeaders(), ...(opts.headers || {}) },
      signal: ac.signal
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      if (extSig && extSig.aborted) {
        const ae = new Error('已取消请求');
        ae.name = 'AbortError';
        throw ae;
      }
      throw new Error(`请求超时 (${timeoutMs / 1000}s)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (extSig) extSig.removeEventListener('abort', onExtAbort);
  }
}
function dateDiffDays(aStr, bStr) {
  const [ay, am, ad] = aStr.slice(0, 10).split('-').map(Number);
  const [by, bm, bd] = bStr.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

async function syncIntervalsData() {
  const id = STATE.settings.icuId.trim(), key = STATE.settings.icuKey.trim();
  if (!id || !key) { toast('请先在「系统设置」填入 Intervals.icu Athlete ID 与 API Key', 'warn'); switchTab('settings'); return; }
  toast('正在从 Intervals.icu 拉取近 6 个月活动、体能与 90 天功率曲线...', 'info');
  try {
    const now = new Date();
    const newest = localDateStr(now);
    const old6m = new Date(now); old6m.setDate(now.getDate() - 180);
    const old30d = new Date(now); old30d.setDate(now.getDate() - 35);

    const old28d = new Date(now); old28d.setDate(now.getDate() - 28);
    const next28d = new Date(now); next28d.setDate(now.getDate() + 28);
    const [rAct, rWell, rPc, rPcIn, rRemEv] = await Promise.allSettled([
      icuFetch(`/api/v1/athlete/${id}/activities?oldest=${localDateStr(old6m)}&newest=${newest}`),
      icuFetch(`/api/v1/athlete/${id}/wellness?oldest=${localDateStr(old30d)}&newest=${newest}`),
      icuFetch(`/api/v1/athlete/${id}/power-curves?curves=90d&type=Ride`),
      icuFetch(`/api/v1/athlete/${id}/power-curves?curves=90d&type=VirtualRide`),
      icuFetch(`/api/v1/athlete/${id}/events?oldest=${localDateStr(old28d)}&newest=${localDateStr(next28d)}&category=WORKOUT`)
    ]);
    const epErrors = [];
    if (rAct.status === 'fulfilled' && rAct.value.ok) {
      const rawActs = await rAct.value.json();
      STATE.activities = rawActs.map(a => ({ ...a, name: String(a.name || '').slice(0, 80) }));
    } else {
      throw new Error(`activities 拉取失败 (${rAct.status === 'fulfilled' ? 'HTTP ' + rAct.value.status : rAct.reason.message})`);
    }
    if (rWell.status === 'fulfilled' && rWell.value.ok) {
      STATE.wellness = await rWell.value.json();
      const latestWt = [...STATE.wellness].reverse().find(x => x.weight && x.weight > 35);
      if (latestWt) STATE.settings.weight = +Number(latestWt.weight).toFixed(1);
    } else {
      epErrors.push(`wellness 失败(${rWell.status === 'fulfilled' ? rWell.value.status : rWell.reason.message})`);
    }
    if (rPc.status === 'fulfilled' && rPc.value.ok) {
      const pc = await rPc.value.json();
      const c90 = (pc.list || pc)[0];
      STATE.powerCurve90d = c90;
      STATE.refFtpStats = computeUpperEnvelopeFtp(c90);
      if (STATE.refFtpStats) {
        STATE.settings.ftpBasis.alternatives = {
          pdc1350s: STATE.refFtpStats.pdc1350s,
          map470s: STATE.refFtpStats.map470s,
          ramp250s: STATE.refFtpStats.ramp250s,
          actual60m: STATE.refFtpStats.actual60
        };
      }
    } else {
      epErrors.push(`power-curves(Ride) 失败(${rPc.status === 'fulfilled' ? rPc.value.status : rPc.reason.message})`);
    }
    if (rRemEv.status === 'fulfilled' && rRemEv.value.ok) {
      const rawRem = await rRemEv.value.json();
      STATE.remotePlannedEvents = (rawRem || [])
        .filter(e => String(e.category || '').toUpperCase() === 'WORKOUT' && (!e.type || isRideType(e.type)))
        .map(e => ({
          id: e.id,
          external_id: e.external_id || '',
          start_date_local: e.start_date_local || '',
          name: String(e.name || '').slice(0, 100),
          moving_time: Number(e.moving_time || 0),
          icu_training_load: Number(e.icu_training_load || 0),
          paired_activity_id: e.paired_activity_id || null,
          description: String(e.description || '').slice(0, 2000)
        }));
    } else {
      epErrors.push(`events(WORKOUT) 失败(${rRemEv.status === 'fulfilled' ? rRemEv.value.status : rRemEv.reason.message})`);
    }
    if (rPcIn.status === 'fulfilled' && rPcIn.value.ok) {
      const pcIn = await rPcIn.value.json();
      STATE.powerCurveIndoor90d = (pcIn.list || pcIn)[0] || null;
    } else {
      epErrors.push(`power-curves(Indoor) 失败(${rPcIn.status === 'fulfilled' ? rPcIn.value.status : rPcIn.reason.message})`);
    }

    if (STATE.plan && Array.isArray(STATE.plan.weeks)) {
      const todaySyncStr = localDateStr(new Date());
      for (const wk of STATE.plan.weeks) {
        const wkEnd = addDays(wk.startDate, 6);
        const wkWorkouts = STATE.activities.filter(a => a.type === 'Workout' && (a.start_date_local||'').slice(0,10) >= wk.startDate && (a.start_date_local||'').slice(0,10) <= wkEnd);
        if (!wkWorkouts.length) continue;
        const existing = STATE.weeklyCrossByWeek[wk.weekNum] || [];
        for (const a of wkWorkouts) {
          if (!existing.some(e => e.id === a.id)) {
            const dt = (a.start_date_local||'').slice(0,10);
            const dayIdx = Math.max(0, Math.min(6, dateDiffDays(dt, wk.startDate)));
            const mins = Math.round((a.moving_time || 3600) / 60);
            const nativeLoad = Math.round(a.icu_training_load || 20);
            const isArchery = /射箭|反曲|复合|箭|archery/i.test(a.name || '');
            const bow = /复合|compound/i.test(a.name || '') ? 'compound' : 'recurve';
            const calc = calcArcheryLoad({ T: mins, bow, RPE: bow === 'compound' ? 5.5 : 6, HRavg: a.average_heartrate || null, hrConfidence: 'low' });
            const stackedTss = Math.max(nativeLoad, calc.atss);
            existing.push({
              id: a.id, dayIdx, date: dt, name: String(a.name || '锻炼(候选射箭)').slice(0, 60),
              min: mins, T: mins, N: calc.N, bow, DW: calc.DW, hold: calc.hold, holdFrac: calc.holdFrac, drawT: calc.drawT,
              RPE: calc.RPE, steps: calc.steps, scene: 1.0, HRavg: a.average_heartrate || null, hrConfidence: 'low',
              nativeLoad, atss: calc.atss, parts: calc.parts, estimated: calc.estimated, stackedTss, checked: isArchery
            });
            STATE.weeklyCrossByWeek[wk.weekNum] = existing;
            if (isArchery && !wk.locked && dt >= addDays(todaySyncStr, -1)) applyArcheryNextDayProtection(wk, dayIdx);
          }
        }
        STATE.weeklyCrossByWeek[wk.weekNum] = existing;
      }
    }

    saveState();
    ['coach-health-result', 'coach-weekly-result', 'det-ai-brief-box', 'rev-ai-box'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.classList.add('hidden'); el.innerHTML = ''; }
    });
    renderAll();
    if (epErrors.length) {
      toast(`部分同步完成（${STATE.activities.length} 条活动），但以下端点失败：${epErrors.join('；')}`, 'warn');
    } else {
      toast(`同步完成！已拉取 ${STATE.activities.length} 条记录，90 天参考 FTP ${STATE.refFtpStats ? STATE.refFtpStats.ref26 + 'W' : '--'}`, 'ok');
    }
  } catch (err) {
    toast(`同步失败：${err.message}`, 'err');
  }
}

async function pushEventsToIntervals(daysToPush, deleteFromDate = null) {
  const id = STATE.settings.icuId.trim(), key = STATE.settings.icuKey.trim();
  if (!id || !key) { toast('请先在「系统设置」填写 Intervals.icu 凭证', 'warn'); return; }
  if (!STATE.plan || !STATE.plan.weeks || !STATE.plan.weeks.length) { toast('尚未生成计划', 'warn'); return; }
  const wk = getActiveWeek();
  if (!wk) { toast('尚未选中有效训练周', 'warn'); return; }
  if (wk.locked) { toast('当前周为云端已锁定锚定周，无需重复推送；请切至续写的未来周推送', 'info'); return; }
  // CO-R2 + v0.1.9.5: Hard-block push on active neck_down medical red line; confirm() for other stickyRed injury states
  const pushTodayStr = localDateStr(new Date());
  const pushInj = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, pushTodayStr);
  const hasActiveNeckDown = (STATE.bodyStatus && STATE.bodyStatus.code === 'neck_down' && STATE.bodyStatus.date === pushTodayStr) ||
    (Array.isArray(STATE.injuryLog) && STATE.injuryLog.some(x => x && x.cleared !== true && x.code === 'neck_down' && isValidIsoDate(String(x.date || '').slice(0, 10)) && String(x.date).slice(0, 10) <= pushTodayStr));
  if (hasActiveNeckDown) {
    toast('医学红线（颈下/发烧）已硬阻断课表推送，请在确认恢复后重试', 'err');
    return;
  }
  if (pushInj.level === 'red') {
    const warnMsg = `当前处于伤病/医学红灯状态（${pushInj.label}）。\n\n${pushInj.advice}\n\n确认仍要向 Intervals.icu 推送课表吗？`;
    if (typeof confirm === 'function') {
      if (!confirm(warnMsg)) {
        toast(`已拦截推送：当前处于红灯状态（${pushInj.label}）`, 'warn');
        return;
      }
    } else {
      toast(`已拦截推送：当前处于红灯状态（${pushInj.label}），请恢复确认后再推送`, 'warn');
      return;
    }
  }
  const flt = STATE.planConfig.filters;
  // §6 #1 Calendar Push Contract: skip dates with completed cycling rides (>=20m) or remote HOLIDAY/SICK/INJURED events
  const completedDates = new Set(
    (STATE.activities || [])
      .filter(a => isRideType(a.type) && (a.moving_time || 0) >= 1200)
      .map(a => (a.start_date_local || '').slice(0, 10))
  );
  const cpPrefixAny = 'cp_plan_';
  const legacyPrefixAny = 'cad_plan_';
  const isOwnedPlanExt = (extId) => {
    const s = String(extId || '');
    return s.startsWith(cpPrefixAny) || s.startsWith(legacyPrefixAny);
  };
  const planPrefixCheck = `cp_plan_${STATE.plan.id}_`;
  const occupiedDates = new Set();
  const holidayDates = new Set();
  const holidayFirstDays = new Set();
  const existingCadEvents = [];
  const minPushDate = daysToPush.filter(Boolean).map(d => d.date).sort()[0];
  const maxPushDate = daysToPush.filter(Boolean).map(d => d.date).sort().slice(-1)[0];
  if (minPushDate && maxPushDate) {
    try {
      const rCal = await icuFetch(`/api/v1/athlete/${id}/events?oldest=${minPushDate}&newest=${maxPushDate}`);
      if (rCal.ok) {
        const calEvs = await rCal.json();
        for (const e of calEvs) {
          const cat = String(e.category || '').toUpperCase();
          const sDt = (e.start_date_local || '').slice(0, 10);
          if (!sDt) continue;
          const isCadOwned = isOwnedPlanExt(e.external_id);
          if (['HOLIDAY', 'SICK', 'INJURED'].includes(cat)) {
            holidayFirstDays.add(sDt);
            // P1-1: Intervals.icu end_date_local is exclusive; default missing end to 1 day
            const eDt = e.end_date_local ? e.end_date_local.slice(0, 10) : addDays(sDt, 1);
            let cur = sDt;
            for (let guard = 0; guard < 31 && cur < eDt; guard++) { holidayDates.add(cur); cur = addDays(cur, 1); }
          } else if (isCadOwned) {
            if (!e.paired_activity_id && !completedDates.has(sDt)) existingCadEvents.push(e);
          } else if (cat !== 'NOTE') {
            occupiedDates.add(sDt);
          }
        }
      }
    } catch (_) {}
  }
  const skippedContract = [];
  const payloads = [];
  const holNoteAdded = new Set();
  const todayPushStr = localDateStr(new Date());
  for (const d of daysToPush) {
    if (!d || d.past) continue;
    if (d.date < todayPushStr) {
      if (d.workoutId && !d.skipped) skippedContract.push(`${d.date.slice(5)}(已过去)`);
      continue;
    }
    if (holidayDates.has(d.date)) {
      if (d.workoutId && !d.skipped) skippedContract.push(`${d.date.slice(5)}(假日/病休)`);
      if (STATE.settings.holidayNotePlaceholder && holidayFirstDays.has(d.date) && !holNoteAdded.has(d.date)) {
        holNoteAdded.add(d.date);
        payloads.push({
          _expectSteps: 0, category: 'NOTE', start_date_local: `${d.date}T00:00:00`,
          name: '[CP] 假期休整占位', external_id: `${planPrefixCheck}hol_${d.date}`,
          description: '日历契约占位：假期日自动跳过结构化排课（0 TSS）。'
        });
      }
      continue;
    }
    if (d.redFlagSkipped) { skippedContract.push(`${d.date.slice(5)}(身体红旗休整)`); continue; }
    if (!d.workoutId || d.skipped) continue;
    if (completedDates.has(d.date)) { skippedContract.push(`${d.date.slice(5)}(已完成)`); continue; }
    if (occupiedDates.has(d.date)) { skippedContract.push(`${d.date.slice(5)}(已有手动安排)`); continue; }
    const w = CATALOG_BY_ID[d.workoutId];
    if (!w) { skippedContract.push(`${d.date.slice(5)}(课程缺失)`); continue; }
    const segs = getEffectiveSegments(w, flt, d.mod);
    const dsl = compileIntervalsDsl(w, segs);
    const v = validateDsl(dsl);
    if (!v.ok) {
      toast(`推送已中止：${w.id} 的 DSL 未通过 ASCII 语法校验`, 'err');
      return;
    }
    payloads.push({
      _expectSteps: segs.length,
      category: 'WORKOUT',
      type: 'Ride',
      start_date_local: `${d.date}T00:00:00`,
      name: `[CP W${wk.weekNum}/${STATE.planConfig.weeks || STATE.plan.weeks.length}] ${w.n}`,
      external_id: `cp_plan_${STATE.plan.id}_w${wk.weekNum}of${STATE.planConfig.weeks || STATE.plan.weeks.length}_${d.date}`,
      description: dsl
    });
  }
  if (!payloads.length) { toast(skippedContract.length ? `推送已跳过（日历契约保护）：${skippedContract.join('、')}` : '所选范围没有可推送的有效骑行课表', 'warn'); return; }

  const targetDates = new Set(payloads.map(p => p.start_date_local.slice(0, 10)));
  const previewHtml = `
    <p class="text-xs text-slate-300">${deleteFromDate ? `将先安全写入新课表并校验成功，再清理 <strong>${deleteFromDate}</strong> 起未配对/未完成的旧 CP/CAD 课表（避免失败丢课）。本次` : '将'}写入以下 <strong>${payloads.length}</strong> 堂课表（已通过推送前纯 ASCII 校验，下发后执行步数对齐自检）：</p>
    <ul class="space-y-1 text-xs font-mono text-sky-300 bg-[#0b1018] p-3 rounded-lg border border-garmin-border">
      ${payloads.map(p => `<li>${p.start_date_local.slice(0,10)} · ${esc(p.name)} (${p._expectSteps} 步)</li>`).join('')}
    </ul>
    ${skippedContract.length ? `<p class="text-[11px] text-emerald-300 mt-2">日历契约已自动保护跳过：${esc(skippedContract.join('、'))}</p>` : ''}`;

  openModal('确认推送课表至 Intervals.icu', previewHtml, [
    { label: '取消', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
    {
      label: '确认推送并自检',
      cls: 'px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
      onClick: async () => {
        const succeeded = [], failed = [], createdIds = new Set(), delFailed = [];
        try {
          let stepWarnCnt = 0;
          // R2/R3/R4: Create new events first so partial failure never wipes existing cloud schedule
          for (const p of payloads) {
            const expectSteps = p._expectSteps;
            const bodyObj = { ...p }; delete bodyObj._expectSteps;
            try {
              const res = await icuFetch(`/api/v1/athlete/${id}/events`, { method: 'POST', body: JSON.stringify(bodyObj) });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const created = await res.json();
              if (created && created.id != null) createdIds.add(String(created.id));
              const got = (created.workout_doc && created.workout_doc.steps) ? created.workout_doc.steps.length : 0;
              if (got < expectSteps) stepWarnCnt++;
              succeeded.push(`${p.start_date_local.slice(5,10)}(${got}/${expectSteps}步)`);
            } catch (eItem) {
              failed.push(`${p.start_date_local.slice(5,10)}(${eItem.message})`);
            }
          }
          // Only clean up old unpaired/uncompleted CP/CAD events after ALL POSTs return valid IDs (zero data loss)
          if (!failed.length && createdIds.size === payloads.length && (deleteFromDate || existingCadEvents.length)) {
            const rangeEnd = daysToPush.length === 1 ? maxPushDate : addDays(wk.startDate, 6);
            const rangeStart = deleteFromDate || minPushDate;
            try {
              const rEv = await icuFetch(`/api/v1/athlete/${id}/events?oldest=${rangeStart}&newest=${rangeEnd}`);
              if (rEv.ok) {
                const evs = await rEv.json();
                const toDel = evs.filter(e => {
                  const sDt = (e.start_date_local || '').slice(0, 10);
                  const inScope = deleteFromDate ? (sDt >= deleteFromDate && sDt <= rangeEnd && sDt >= todayPushStr) : targetDates.has(sDt);
                  return inScope && isOwnedPlanExt(e.external_id) && !e.paired_activity_id && !completedDates.has(sDt) && !createdIds.has(String(e.id));
                });
                for (const e of toDel) {
                  const dr = await icuFetch(`/api/v1/athlete/${id}/events/${e.id}`, { method: 'DELETE' });
                  if (!dr.ok) delFailed.push(`${(e.start_date_local||'').slice(5,10)}(HTTP ${dr.status})`);
                }
              }
            } catch (dErr) {
              delFailed.push(dErr.message);
            }
          }
          if (failed.length) {
            toast(`推送部分完成：成功 ${succeeded.length} 堂，失败 ${failed.join('、')}（已保留旧课表未删除）`, 'err');
          } else if (delFailed.length) {
            toast(`已推送 ${succeeded.length} 堂，但清理旧课表失败：${delFailed.join('、')}`, 'warn');
          } else if (stepWarnCnt > 0) {
            toast(`已推送 ${succeeded.length} 堂，但有 ${stepWarnCnt} 堂步数未完全对齐（${succeeded.join(', ')}）`, 'warn');
          } else {
            toast(`成功推送 ${succeeded.length} 堂课表，步数对齐自检全部通过！`, 'ok');
          }
        } catch (err) {
          toast(`推送失败：${err.message}`, 'err');
        }
      }
    }
  ]);
}

function evaluateStreamTracking(wStream, cStream, ftp, matchedW) {
  if (!wStream || wStream.length < 180 || !ftp) return null;
  const mean = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const label = (matchedW && matchedW.tr) ? matchedW.tr.l : '后段功率维持与区间达成评估';
  const kind = (matchedW && matchedW.tr) ? matchedW.tr.k : 'HOLD';
  const kj = Math.round(wStream.reduce((a, v) => a + (v || 0), 0) / 1000);

  // Extract main work blocks along exact workout timeline if matchedW is available
  const workSlices = [];
  if (matchedW && matchedW.segs) {
    let cursor = 0;
    for (const seg of matchedW.segs) {
      const dur = seg[1];
      if (seg[6] === 'M' && seg[7] === 0 && seg[4] === 'r') {
        const s0 = Math.min(cursor, wStream.length);
        const s1 = Math.min(cursor + dur, wStream.length);
        if (s1 - s0 >= 15) {
          workSlices.push({
            watts: wStream.slice(s0, s1).filter(v => v != null),
            cad: (cStream && cStream.length >= s1) ? cStream.slice(s0, s1) : [],
            targetPct: (seg[2] + seg[3]) / 2,
            targetCad: seg[5] || null
          });
        }
      }
      cursor += dur;
    }
  }

  let metricText = '', pass = false, holdPct = 0, completionPct = 0;
  if (kind === 'KJ') {
    pass = kj >= 300;
    metricText = `本次总做功 <span class="font-mono font-bold text-white">${kj} kJ</span>`;
    return { label, kind, holdPct: null, completionPct: null, kj, pass, metricText, verdict: `已完成 ${kj} kJ 有氧消耗（kJ 追踪不计阶梯扣分）` };
  } else if (kind === 'HITS') {
    const hits = workSlices.filter(sl => mean(sl.watts) >= ftp * sl.targetPct * 0.95).length;
    const total = workSlices.length || 1;
    pass = hits >= Math.ceil(total * 0.75);
    metricText = `目标达标组次 <span class="font-mono font-bold text-white">${hits} / ${total}</span>（单组均功 ≥95% 目标）`;
    return { label, kind, holdPct: null, completionPct: Math.round(hits * 100 / total), kj, pass, metricText, verdict: pass ? '冲刺达标，可按计划推进' : '达标次数偏少，建议巩固当前档位' };
  } else if (kind === 'HOLD') {
    if (workSlices.length >= 2) {
      const firstAvg = mean(workSlices[0].watts);
      const lastAvg = mean(workSlices[workSlices.length - 1].watts);
      holdPct = firstAvg > 0 ? Math.round((lastAvg / firstAvg) * 100) : 0;
      metricText = `末组(${Math.round(lastAvg)}W) ÷ 首组(${Math.round(firstAvg)}W) 维持率 <span class="font-mono font-bold text-white">${holdPct}%</span>`;
    } else {
      const active = wStream.filter(v => v != null && v > 20);
      const mid = Math.floor(active.length / 2);
      const f = mean(active.slice(0, mid)), l = mean(active.slice(mid));
      holdPct = f > 0 ? Math.round((l / f) * 100) : 0;
      metricText = `后半程 ÷ 前半程功率维持率 <span class="font-mono font-bold text-white">${holdPct}%</span>`;
    }
    pass = holdPct >= 95;
    return { label, kind, holdPct, completionPct: null, kj, pass, metricText, verdict: pass ? '达标（≥95%），可按计划推进阶梯' : '后段衰减偏大（<95%），建议下周原地巩固' };
  } else {
    // COMPLETION: check power target (±5% FTP) and cadence (±5 rpm) when cadence target exists
    let okPts = 0, totPts = 0, usedCad = false;
    if (workSlices.length) {
      for (const sl of workSlices) {
        const loW = ftp * (sl.targetPct - 0.05), hiW = ftp * (sl.targetPct + 0.05);
        for (let i = 0; i < sl.watts.length; i++) {
          totPts++;
          const wOk = sl.watts[i] >= loW && sl.watts[i] <= hiW;
          let cOk = true;
          if (sl.targetCad && sl.cad.length > i && sl.cad[i] != null) { usedCad = true; cOk = (sl.cad[i] > 0) && (Math.abs(sl.cad[i] - sl.targetCad) <= 5); }
          if (wOk && cOk) okPts++;
        }
      }
    } else {
      const active = wStream.filter(v => v != null && v >= ftp * 0.72);
      totPts = active.length;
      okPts = active.filter(v => v >= ftp * 0.80 && v <= ftp * 0.90).length;
    }
    completionPct = totPts ? Math.round((okPts / totPts) * 100) : 0;
    pass = completionPct >= 80;
    metricText = `${usedCad ? '功率+踏频双达成率' : '目标区间达成率'} <span class="font-mono font-bold text-white">${completionPct}%</span> · 做功 <span class="font-mono">${kj} kJ</span>`;
    return { label, kind, holdPct: null, completionPct, kj, pass, metricText, verdict: pass ? '达成率达标（≥80%），可推进阶梯' : '目标区间达成偏低（<80%），建议巩固当前档位' };
  }
}

async function fetchSelectedStreams() {
  const a = STATE.activities.find(x => x.id === STATE.selectedActivityId);
  if (!a || !STATE.settings.icuKey) return;
  toast('正在拉取秒级功率/心率流并计算 MMP 与 HOLD/COMPLETION...', 'info');
  try {
    const r = await icuFetch(`/api/v1/activity/${a.id}/streams?types=watts,heartrate,cadence`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const streams = await r.json();
    const wStream = (streams.find(s => s.type === 'watts') || {}).data || [];
    if (!wStream.length) { toast('该活动无秒级功率流数据', 'warn'); return; }
    const windows = [10, 30, 60, 180, 300, 1200];
    const mmp = windows.map(win => {
      if (wStream.length < win) return 0;
      let sum = 0, best = 0;
      for (let i = 0; i < wStream.length; i++) {
        sum += (wStream[i] || 0);
        if (i >= win) sum -= (wStream[i - win] || 0);
        if (i >= win - 1 && sum > best) best = sum;
      }
      return Math.round(best / win);
    });
    if (chartRevM) chartRevM.destroy();
    const mmpPh2 = document.getElementById('rev-mmp-placeholder');
    if (mmpPh2) mmpPh2.classList.add('hidden');
    if (chartReady('chart-rev-mmp')) chartRevM = new Chart(document.getElementById('chart-rev-mmp').getContext('2d'), {
      type: 'line',
      data: {
        labels: ['10s','30s','1m','3m','5m','20m'],
        datasets: [{ label: '本次巅峰 MMP (W)', data: mmp, borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.15)', fill: true, tension: 0.25 }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' }, grid: { color: '#1e293b' } } } }
    });

    // Match activity date to planned workout (if any) and compute real HOLD / COMPLETION tracking!
    const actDate = (a.start_date_local || '').slice(0, 10);
    let matchedW = null;
    if (STATE.plan && STATE.plan.weeks) {
      for (const wk of STATE.plan.weeks) {
        const d = wk.days.find(x => x.date === actDate && x.workoutId);
        if (d) { matchedW = CATALOG_BY_ID[d.workoutId]; break; }
      }
    }
    const cStream = (streams.find(s => s.type === 'cadence') || {}).data || [];
    const trRes = evaluateStreamTracking(wStream, cStream, STATE.settings.ftp, matchedW);
    const tBox = document.getElementById('rev-tracking-box');
    if (trRes) {
      const vCls = trRes.pass ? 'text-emerald-400' : 'text-amber-400';
      tBox.innerHTML = `<strong>秒级流专项追踪（${esc(trRes.label)}）：</strong>${trRes.metricText} → <span class="${vCls} font-semibold">${trRes.verdict}</span> <span class="text-[11px] text-slate-400">（本次结果不写入档案）</span>`;
      tBox.classList.remove('hidden');
    } else {
      tBox.classList.add('hidden');
    }
    toast(`流计算完成！5m ${mmp[4]}W · 20m ${mmp[5]}W`, 'ok');
  } catch (err) {
    toast(`流数据拉取失败：${err.message}`, 'err');
  }
}

