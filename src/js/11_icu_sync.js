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
    if (d._returnRampPending || d._returnRampHold) { skippedContract.push(`${d.date.slice(5)}(${d._returnRampHold ? '返训暂缓' : '返训待解锁'})`); continue; }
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

// ==================== v0.1.9.6: DUAL-CHANNEL LONG-TERM PLAN ARCHIVE & KEY IMPORT ====================
function genArchiveKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'CP';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

const VALID_ARCHIVE_ROLES = new Set(['REST', 'REC', 'LOW', 'HI', 'LONG']);
function sanitizeArchivePhase(s) {
  const cleaned = String(s ?? '').replace(/[\x00-\x1f\x7f<>"'&]/g, '').trim().slice(0, 40);
  return cleaned || 'BUILD';
}

function validateAndNormalizePlanArchive(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '档案不是有效对象' };
  if (!raw.plan || typeof raw.plan !== 'object') return { ok: false, error: '缺少 plan 对象' };
  if (!Array.isArray(raw.plan.weeks) || raw.plan.weeks.length < 1 || raw.plan.weeks.length > 24) {
    return { ok: false, error: 'plan.weeks 必须为 1–24 周的非空数组' };
  }
  const today = localDateStr(new Date());
  const normDay = (d, idx) => {
    if (!d || typeof d !== 'object') return null;
    if (typeof d.date !== 'string' || !isValidIsoDate(d.date)) return null;
    const role = typeof d.role === 'string' && VALID_ARCHIVE_ROLES.has(d.role) ? d.role : null;
    if (!role) return null;
    let workoutId = null;
    if (d.workoutId != null && d.workoutId !== '') {
      if (typeof d.workoutId !== 'string' || !hasOwnKey(CATALOG_BY_ID, d.workoutId)) return null;
      workoutId = d.workoutId;
    }
    const mod = typeof sanitizeDayMod === 'function' ? sanitizeDayMod(d.mod) : {};
    const out = {
      date: d.date,
      dayIdx: idx,
      past: d.date < today,
      role,
      workoutId,
      skipped: !!d.skipped,
      mod
    };
    if (d.redFlagSkipped) out.redFlagSkipped = true;
    if (d._returnRamp != null) {
      const cleanRamp = typeof sanitizeReturnRampMeta === 'function' ? sanitizeReturnRampMeta(d._returnRamp) : null;
      if (cleanRamp) out._returnRamp = cleanRamp;
    }
    if (d._returnRampPending) out._returnRampPending = true;
    if (d._returnRampHold) out._returnRampHold = true;
    if (d._returnRampNeedsReeval) out._returnRampNeedsReeval = true;
    return out;
  };
  const normWeeks = [];
  for (let wi = 0; wi < raw.plan.weeks.length; wi++) {
    const w = raw.plan.weeks[wi];
    if (!w || typeof w !== 'object') return { ok: false, error: `第 ${wi + 1} 周数据为空或格式无效` };
    const wn = Number(w.weekNum);
    if (!Number.isFinite(wn) || !Number.isInteger(wn) || wn < 1 || wn > 24) {
      return { ok: false, error: `第 ${wi + 1} 周 weekNum 无效（需为 1–24 整数）` };
    }
    if (typeof w.startDate !== 'string' || !isValidIsoDate(w.startDate)) {
      return { ok: false, error: `第 ${wn} 周 startDate 无效` };
    }
    const tss = Number(w.targetWkTss);
    if (!Number.isFinite(tss) || tss < 0 || tss > 2000) {
      return { ok: false, error: `第 ${wn} 周 targetWkTss 无效（需在 0–2000 范围内）` };
    }
    if (!Array.isArray(w.days) || w.days.length !== 7) {
      return { ok: false, error: `第 ${wn} 周 days 必须恰好包含 7 天` };
    }
    const normDays = [];
    for (let di = 0; di < 7; di++) {
      const nd = normDay(w.days[di], di);
      if (!nd) return { ok: false, error: `第 ${wn} 周第 ${di + 1} 天数据无效（日期/角色/课程ID校验失败）` };
      normDays.push(nd);
    }
    const normWk = {
      weekNum: wn,
      startDate: w.startDate,
      phase: sanitizeArchivePhase(w.phase),
      isDeload: !!w.isDeload,
      isTaper: !!w.isTaper,
      isShock: !!w.isShock,
      targetWkTss: Math.round(tss),
      locked: !!w.locked,
      days: normDays
    };
    if (typeof w.focusText === 'string' && w.focusText.trim()) {
      normWk.focusText = w.focusText.replace(/[\x00-\x1f\x7f<>"'&]/g, '').trim().slice(0, 120);
    }
    if (Array.isArray(w.originalDays) && w.originalDays.length === 7) {
      const origNorm = w.originalDays.map((od, di) => normDay(od, di));
      if (origNorm.every(Boolean)) normWk.originalDays = origNorm;
    }
    normWeeks.push(normWk);
  }
  const safeKey = String(raw.key || genArchiveKey()).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || genArchiveKey();
  const safeLabel = String(raw.label || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || `${normWeeks[0].startDate} ${normWeeks.length}周计划`;
  const safeCreatedAt = (typeof raw.createdAt === 'string' && isValidIsoDate(raw.createdAt)) ? raw.createdAt : today;
  const rawCfg = (raw.cfg && typeof raw.cfg === 'object') ? raw.cfg : {};
  const normCfg = {
    startDate: (typeof rawCfg.startDate === 'string' && isValidIsoDate(rawCfg.startDate)) ? rawCfg.startDate : normWeeks[0].startDate,
    weeks: (Number.isFinite(Number(rawCfg.weeks)) && Number(rawCfg.weeks) >= 4 && Number(rawCfg.weeks) <= 24) ? Math.round(Number(rawCfg.weeks)) : normWeeks.length,
    goalMode: typeof rawCfg.goalMode === 'string' ? rawCfg.goalMode.replace(/[^a-z_]/gi, '').slice(0, 20) || 'build' : 'build',
    specialtyType: typeof rawCfg.specialtyType === 'string' ? rawCfg.specialtyType.replace(/[^a-z_]/gi, '').slice(0, 20) || 'climb' : 'climb',
    seed: Number.isFinite(Number(rawCfg.seed)) ? Number(rawCfg.seed) : 1
  };
  const planStart = (typeof raw.plan.startDate === 'string' && isValidIsoDate(raw.plan.startDate)) ? raw.plan.startDate : normCfg.startDate;
  return {
    ok: true,
    archive: {
      v: 1,
      key: safeKey,
      label: safeLabel,
      createdAt: safeCreatedAt,
      cloudSynced: !!raw.cloudSynced,
      cfg: normCfg,
      plan: {
        id: String(raw.plan.id || `arch_${safeKey}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `arch_${safeKey}`,
        startDate: planStart,
        goalMode: typeof raw.plan.goalMode === 'string' ? raw.plan.goalMode.replace(/[^a-z_]/gi, '').slice(0, 20) || normCfg.goalMode : normCfg.goalMode,
        weeks: normWeeks
      }
    }
  };
}

function buildCompactPlanArchive(label, key) {
  if (!STATE.plan || !Array.isArray(STATE.plan.weeks)) return null;
  const k = String(key || genArchiveKey()).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const packDay = d => {
    const out = {
      date: d.date,
      role: d.role,
      workoutId: d.workoutId || null,
      skipped: !!d.skipped
    };
    if (d.mod && Object.keys(d.mod).length) out.mod = d.mod;
    if (d.redFlagSkipped) out.redFlagSkipped = true;
    if (d._returnRamp && typeof d._returnRamp === 'object') out._returnRamp = d._returnRamp;
    if (d._returnRampPending) out._returnRampPending = true;
    if (d._returnRampHold) out._returnRampHold = true;
    return out;
  };
  return {
    v: 1,
    key: k,
    label: String(label || `${STATE.plan.startDate || ''} ${STATE.plan.weeks.length}周计划`).slice(0, 40),
    createdAt: localDateStr(new Date()),
    cfg: {
      startDate: STATE.planConfig.startDate,
      weeks: STATE.planConfig.weeks,
      goalMode: STATE.planConfig.goalMode || 'build',
      specialtyType: STATE.planConfig.specialtyType || 'climb',
      seed: STATE.planConfig.seed || 1
    },
    plan: {
      id: STATE.plan.id,
      startDate: STATE.plan.startDate,
      goalMode: STATE.plan.goalMode || STATE.planConfig.goalMode || 'build',
      weeks: STATE.plan.weeks.map(w => {
        const wkOut = {
          weekNum: w.weekNum,
          startDate: w.startDate,
          phase: sanitizeArchivePhase(w.phase),
          isDeload: !!w.isDeload,
          isTaper: !!w.isTaper,
          isShock: !!w.isShock,
          targetWkTss: w.targetWkTss,
          locked: !!w.locked,
          days: (w.days || []).map(packDay)
        };
        if (w.focusText) wkOut.focusText = String(w.focusText).slice(0, 120);
        if (Array.isArray(w.originalDays) && w.originalDays.length === 7) wkOut.originalDays = w.originalDays.map(packDay);
        return wkOut;
      })
    }
  };
}

function encodeOfflinePlanToken(arch) {
  const json = JSON.stringify(arch);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return 'CP1:' + btoa(bin);
}

function decodeOfflinePlanToken(token) {
  const raw = String(token || '').trim();
  if (!raw.startsWith('CP1:')) throw new Error('离线密钥串格式无效或已损坏');
  let obj;
  try {
    const bin = atob(raw.slice(4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    obj = JSON.parse(json);
  } catch (_) {
    throw new Error('离线密钥串格式无效或已损坏');
  }
  const check = validateAndNormalizePlanArchive(obj);
  return check.ok ? check.archive : null;
}

function applyCompactPlanArchive(arch, opts = {}) {
  const check = validateAndNormalizePlanArchive(arch);
  if (!check.ok) {
    if (typeof toast === 'function') toast(`档案校验失败：${check.error}`, 'err');
    return false;
  }
  const norm = check.archive;
  // Build candidate config & plan on temporary objects first (atomic recovery)
  const candConfig = {
    ...JSON.parse(JSON.stringify(STATE.planConfig || {})),
    startDate: norm.cfg.startDate,
    weeks: norm.cfg.weeks,
    goalMode: norm.cfg.goalMode,
    specialtyType: norm.cfg.specialtyType,
    seed: norm.cfg.seed
  };
  const candPlan = JSON.parse(JSON.stringify(norm.plan));
  // v0.1.9.8 S2: Preserve protection union (locked weeks & today redFlagSkipped / active RED injury)
  const todayStr = localDateStr(new Date());
  const curLockedDates = new Set();
  const curRedFlagDates = new Set();
  if (STATE.plan && Array.isArray(STATE.plan.weeks)) {
    for (const cw of STATE.plan.weeks) {
      if (cw && cw.locked) {
        for (const cd of (cw.days || [])) { if (cd && cd.date) curLockedDates.add(cd.date); }
      }
      for (const cd of (cw.days || [])) {
        if (cd && cd.date && cd.redFlagSkipped) curRedFlagDates.add(cd.date);
      }
    }
  }
  const injNow = typeof evaluateInjuryStatus === 'function' ? evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, todayStr) : { level: 'none' };
  const preservedProtections = [];
  for (const wk of candPlan.weeks) {
    const coversLocked = (wk.days || []).some(d => d && curLockedDates.has(d.date));
    if (coversLocked && !wk.locked) {
      wk.locked = true;
      preservedProtections.push(`W${wk.weekNum} 云端锁定保护`);
    }
    for (const d of (wk.days || [])) {
      if (!d || !d.date) continue;
      if (d.date === todayStr && (curRedFlagDates.has(d.date) || injNow.level === 'red') && !d.redFlagSkipped) {
        d.redFlagSkipped = true;
        d.skipped = true;
        preservedProtections.push(`今日 (${todayStr.slice(5)}) 红灯休整保护`);
      }
    }
  }
  const audit = (typeof auditPlanInvariants === 'function')
    ? auditPlanInvariants(candPlan, candConfig)
    : null;
  const auditFailed = !!(audit && audit.passed < audit.total);
  const allowAuditFail = !!(opts && opts.allowAuditFail === true);

  const commit = () => {
    if (auditFailed && !allowAuditFail) {
      if (typeof toast === 'function') toast(`档案导入已拦截：不变量审计未通过（${audit.passed}/${audit.total}）`, 'err');
      return false;
    }
    // Backup previous state for atomic rollback if renderAll() throws
    const prevUndo = STATE.undoByWeek;
    const prevCfg = STATE.planConfig;
    const prevPlan = STATE.plan;
    const prevActiveWeek = STATE.activeWeek;
    const prevArchives = Array.isArray(STATE.planArchives) ? [...STATE.planArchives] : STATE.planArchives;
    try {
      // Clear stale per-week undo snapshots to prevent cross-plan rollback corruption
      STATE.undoByWeek = {};
      STATE.planConfig = candConfig;
      STATE.plan = candPlan;
      STATE.activeWeek = 1;
      if (opts && opts.saveArchiveOnConfirm) {
        if (!Array.isArray(STATE.planArchives)) STATE.planArchives = [];
        STATE.planArchives = [norm, ...STATE.planArchives.filter(x => x.key !== norm.key)].slice(0, 12);
      }
      renderAll();
      saveState();
    } catch (renderErr) {
      STATE.undoByWeek = prevUndo;
      STATE.planConfig = prevCfg;
      STATE.plan = prevPlan;
      STATE.activeWeek = prevActiveWeek;
      STATE.planArchives = prevArchives;
      try { renderAll(); } catch (_) {}
      if (typeof toast === 'function') toast(`导入失败，已回滚：${renderErr.message || renderErr}`, 'err');
      return false;
    }
    if (typeof opts.onConfirmed === 'function') opts.onConfirmed(norm);
    return true;
  };

  if (opts && opts.skipConfirm === true) {
    return commit();
  }

  const auditLine = audit
    ? (!auditFailed
      ? `<div class="text-emerald-300">不变量审计通过：${audit.passed}/${audit.total}</div>`
      : `<div class="text-rose-300 font-semibold">不变量审计未通过：${audit.passed}/${audit.total}（存在 ${audit.total - audit.passed} 项违反，已阻止导入替换）</div>`)
    : '';
  const protLine = preservedProtections.length
    ? `<div class="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1">已自动保留当前安全保护：${esc([...new Set(preservedProtections)].join('、'))}</div>`
    : '';
  const hasLocks = candPlan.weeks.some(w => w.locked);
  const hasRamp = candPlan.weeks.some(w => (w.days || []).some(d => d._returnRamp || d._returnRampPending || d._returnRampHold));
  const modalActions = [
    { label: '取消', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' }
  ];
  if (!auditFailed || allowAuditFail) {
    modalActions.push({
      label: '确认导入并替换',
      cls: 'px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
      onClick: () => {
        const ok = commit();
        if (ok && !opts.onConfirmed) toast(`已载入计划档案「${norm.label}」（${norm.key}）`, 'ok');
      }
    });
  }
  openModal(
    '确认导入计划档案',
    `<div class="space-y-2 text-xs text-slate-300 leading-relaxed">
      <div>即将替换当前本地计划为：<strong class="text-white">${esc(norm.label)}</strong>（<span class="font-mono text-sky-300">${esc(norm.key)}</span>）</div>
      <div class="text-[11px] text-slate-400">周期：${esc(candPlan.startDate)} 起 · ${candPlan.weeks.length} 周${hasLocks ? ' · 含云端锁定周' : ''}${hasRamp ? ' · 含返训保护标记' : ''}</div>
      ${auditLine}
      ${protLine}
      <div class="text-[11px] text-amber-200/90">注意：导入将清空旧计划的周内撤销历史，并保留档案内的锁定与安全标记。</div>
    </div>`,
    modalActions
  );
  return true;
}

function renderPlanArchiveCard() {
  const rawList = Array.isArray(STATE.planArchives) ? STATE.planArchives : [];
  const list = rawList.filter(a => a && typeof a === 'object' && typeof a.key === 'string');
  const badge = document.getElementById('archive-count-badge');
  if (badge) badge.textContent = `${list.length} 个档案`;
  const box = document.getElementById('arch-list');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = '<div class="text-[11px] text-slate-500">暂无本地计划档案。生成计划后点击上方「建档并生成密钥」即可保存。</div>';
    return;
  }
  box.innerHTML = list.slice(0, 8).map(a => `
    <div class="flex flex-wrap items-center justify-between gap-2 bg-[#151A21] border border-garmin-border rounded px-2.5 py-1.5 text-[11px]">
      <div class="min-w-0">
        <span class="font-mono font-bold text-sky-300 mr-2">${esc(String(a.key || '').replace(/[^A-Z0-9]/gi, '').slice(0, 12))}</span>
        <span class="text-slate-200">${esc(String(a.label || '未命名计划').slice(0, 40))}</span>
        <span class="text-slate-500 ml-1.5">${esc(String(a.createdAt || '').slice(0, 10))} · ${Array.isArray(a.plan?.weeks) ? a.plan.weeks.length : 0}周${a.cloudSynced ? ' · 云端已同步' : ''}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" data-arch-load="${esc(a.key)}" class="px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white">载入</button>
        <button type="button" data-arch-del="${esc(a.key)}" class="px-2 py-0.5 rounded bg-slate-700 hover:bg-rose-600 text-slate-300 hover:text-white">删除</button>
      </div>
    </div>`).join('');
  box.querySelectorAll('[data-arch-load]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = (STATE.planArchives || []).find(x => x.key === btn.dataset.archLoad);
      if (target) applyCompactPlanArchive(target);
    });
  });
  box.querySelectorAll('[data-arch-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      const delKey = btn.dataset.archDel;
      const target = (STATE.planArchives || []).find(x => x.key === delKey);
      if (!target) return;
      openModal(
        '确认删除本地计划档案',
        `<div class="text-xs text-slate-300 leading-relaxed">确定删除本地档案 <strong class="text-white">${esc(String(target.label || '未命名计划').slice(0, 40))}</strong>（<span class="font-mono text-sky-300">${esc(String(target.key || ''))}</span>）？此操作仅移除本地缓存记录，不会影响云端已同步档案。</div>`,
        [
          { label: '取消', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
          {
            label: '确认删除',
            cls: 'px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white',
            onClick: () => {
              STATE.planArchives = (STATE.planArchives || []).filter(x => x.key !== delKey);
              saveState();
              renderPlanArchiveCard();
              toast('已删除该本地档案', 'ok');
            }
          }
        ]
      );
    });
  });
}

let _lastArchivedObj = null;
function initPlanArchiveEvents() {
  const showLastKey = (arch, note) => {
    _lastArchivedObj = arch;
    const kb = document.getElementById('arch-last-key-box');
    const kEl = document.getElementById('arch-last-key');
    const nEl = document.getElementById('arch-last-key-note');
    if (kb) kb.classList.remove('hidden');
    if (kEl) kEl.textContent = arch.key;
    if (nEl) nEl.textContent = note || '';
  };
  const btnLocal = document.getElementById('btn-arch-save-local');
  if (btnLocal) {
    btnLocal.addEventListener('click', () => {
      if (!STATE.plan || !Array.isArray(STATE.plan.weeks)) { toast('请先生成训练计划后再建档', 'warn'); return; }
      const label = document.getElementById('arch-label-input')?.value?.trim() || '';
      const arch = buildCompactPlanArchive(label);
      if (!Array.isArray(STATE.planArchives)) STATE.planArchives = [];
      STATE.planArchives = [arch, ...STATE.planArchives.filter(x => x.key !== arch.key)].slice(0, 12);
      saveState();
      renderPlanArchiveCard();
      showLastKey(arch, '（已存本地档案库）');
      toast(`建档成功！密钥：${arch.key}`, 'ok');
    });
  }
  const btnCloud = document.getElementById('btn-arch-save-cloud');
  if (btnCloud) {
    btnCloud.addEventListener('click', async () => {
      if (!STATE.plan || !Array.isArray(STATE.plan.weeks)) { toast('请先生成训练计划后再建档', 'warn'); return; }
      const id = (STATE.settings.icuId || '').trim(), apiKey = (STATE.settings.icuKey || '').trim();
      if (!id || !apiKey) { toast('请先在「系统设置」配置 Intervals.icu 凭证', 'warn'); return; }
      const label = document.getElementById('arch-label-input')?.value?.trim() || '';
      const arch = buildCompactPlanArchive(label);
      const token = encodeOfflinePlanToken(arch);
      btnCloud.disabled = true;
      try {
        const dt = arch.plan.startDate && isValidIsoDate(arch.plan.startDate) ? arch.plan.startDate : localDateStr(new Date());
        const res = await icuFetch(`/api/v1/athlete/${id}/events`, {
          method: 'POST',
          body: JSON.stringify({
            category: 'NOTE',
            start_date_local: `${dt}T00:00:00`,
            name: `[CP-ARCH:${arch.key}] ${arch.label}`,
            external_id: `cp_arch_${arch.key}`,
            description: `${token}`
          })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        arch.cloudSynced = true;
        if (!Array.isArray(STATE.planArchives)) STATE.planArchives = [];
        STATE.planArchives = [arch, ...STATE.planArchives.filter(x => x.key !== arch.key)].slice(0, 12);
        saveState();
        renderPlanArchiveCard();
        showLastKey(arch, '（已同步至 Intervals.icu 云端 NOTE）');
        toast(`云端建档成功！短密钥：${arch.key}`, 'ok');
      } catch (err) {
        toast(`云端建档失败：${err.message}`, 'err');
      } finally {
        btnCloud.disabled = false;
      }
    });
  }
  const btnCopyKey = document.getElementById('btn-arch-copy-key');
  if (btnCopyKey) btnCopyKey.addEventListener('click', () => {
    if (!_lastArchivedObj) return;
    navigator.clipboard?.writeText(_lastArchivedObj.key).then(() => toast('已复制短密钥', 'ok')).catch(() => toast('复制失败，请手动选中复制', 'warn'));
  });
  const btnCopyTok = document.getElementById('btn-arch-copy-token');
  if (btnCopyTok) btnCopyTok.addEventListener('click', () => {
    if (!_lastArchivedObj) return;
    navigator.clipboard?.writeText(encodeOfflinePlanToken(_lastArchivedObj)).then(() => toast('已复制离线密钥串（可跨设备粘贴导入）', 'ok')).catch(() => toast('复制失败，请手动保存', 'warn'));
  });
  const btnImp = document.getElementById('btn-arch-import');
  if (btnImp) {
    btnImp.addEventListener('click', async () => {
      const raw = (document.getElementById('arch-import-key')?.value || '').trim();
      if (!raw) { toast('请输入短密钥或粘贴 CP1:... 离线密钥串', 'warn'); return; }
      if (raw.startsWith('CP1:')) {
        try {
          const arch = decodeOfflinePlanToken(raw);
          if (!arch) throw new Error('密钥串格式或内容校验无效');
          applyCompactPlanArchive(arch, {
            onConfirmed: (norm) => toast(`已从离线密钥串导入计划「${norm.label || norm.key}」`, 'ok')
          });
        } catch (err) {
          toast(`离线密钥串解析失败：${err.message}`, 'err');
        }
        return;
      }
      const key = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const localHit = (STATE.planArchives || []).find(x => String(x.key || '').toUpperCase() === key);
      if (localHit) {
        applyCompactPlanArchive(localHit, {
          onConfirmed: (norm) => toast(`已从本地档案库导入计划「${norm.label}」（${key}）`, 'ok')
        });
        return;
      }
      const id = (STATE.settings.icuId || '').trim(), apiKey = (STATE.settings.icuKey || '').trim();
      if (!id || !apiKey) { toast(`本地未找到密钥 ${key}；如需从云端检索，请先配置 Intervals.icu 凭证`, 'warn'); return; }
      btnImp.disabled = true;
      try {
        const oldest = addDays(localDateStr(new Date()), -365);
        const newest = addDays(localDateStr(new Date()), 180);
        const res = await icuFetch(`/api/v1/athlete/${id}/events?oldest=${oldest}&newest=${newest}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const evs = await res.json();
        const hit = (evs || []).find(e =>
          String(e.category || '').toUpperCase() === 'NOTE' &&
          (String(e.external_id || '').toUpperCase() === `CP_ARCH_${key}` || String(e.name || '').toUpperCase().includes(`[CP-ARCH:${key}]`))
        );
        if (!hit || !hit.description) { toast(`云端未找到密钥 ${key} 对应的计划档案`, 'warn'); return; }
        const arch = decodeOfflinePlanToken(String(hit.description).trim());
        if (!arch) throw new Error('离线密钥串格式无效或已损坏');
        arch.cloudSynced = true;
        // Do NOT write to STATE.planArchives before user confirms import modal
        applyCompactPlanArchive(arch, {
          saveArchiveOnConfirm: true,
          onConfirmed: (norm) => {
            renderPlanArchiveCard();
            toast(`已从 Intervals.icu 云端导入计划「${norm.label}」（${key}）`, 'ok');
          }
        });
      } catch (err) {
        toast(`云端检索失败：${err.message}`, 'err');
      } finally {
        btnImp.disabled = false;
      }
    });
  }
  renderPlanArchiveCard();
}

