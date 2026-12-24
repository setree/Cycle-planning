// ==================== 11. NAVIGATION & EVENT BINDINGS ====================
function switchTab(tabName) {
  if (tabName === 'coach' && !isLlmEnabled()) tabName = 'workouts';
  ['workouts','planner','fueling','history','analytics','settings','coach'].forEach(t => {
    const sec = document.getElementById(`tab-${t}`);
    if (sec) sec.classList.toggle('hidden', t !== tabName);
  });
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  if (tabName === 'analytics') renderAnalyticsTab();
  if (tabName === 'history') renderHistoryTab();
  if (tabName === 'planner') renderPlannerTab();
  if (tabName === 'fueling') renderFuelingTab();
  if (tabName === 'coach') renderCoachTab();
}

document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
function findLatestTodayJoint(today) {
  const cur = (STATE.bodyStatus && STATE.bodyStatus.date === today && STATE.bodyStatus.code === 'joint' && STATE.bodyStatus.cleared !== true) ? STATE.bodyStatus : null;
  if (cur && (cur.site != null || cur.vas != null || cur.redFlags === true)) return cur;
  const list = Array.isArray(STATE.injuryLog) ? STATE.injuryLog : [];
  const sameDay = list.filter(x => x && x.date === today && x.code === 'joint' && x.cleared !== true);
  return sameDay.length ? sameDay[sameDay.length - 1] : null;
}

document.querySelectorAll('#body-flag-group button[data-bflag]').forEach(btn => {
  btn.addEventListener('click', () => {
    const code = btn.dataset.bflag;
    const today = localDateStr(new Date());
    const curEval = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, today);
    if (curEval.stickyRed && code !== 'neck_down') {
      const sLabel = curEval.code === 'neck_down' ? '颈下/发烧（医学红线）' : (curEval.label || '伤痛红灯');
      openModal(
        '粘性红灯保护中',
        `<div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>当前存在未解除的 <strong class="text-rose-300">${esc(sLabel)}</strong>${curEval.stickyDate ? `（记录日期：${esc(curEval.stickyDate)}）` : ''}。</p>
          <p>为避免误触或刷新后丢失安全保护，系统会持续锁定红灯状态，直接点击其他按钮不会覆盖。</p>
          <p class="text-amber-200">如你已确认症状完全消失、评估无碍，可点击下方「我已恢复，解除红灯」（解除后系统会提示渐进返训方案）。</p>
        </div>`,
        [
          { label: '保持红灯保护', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
          {
            label: '我已恢复，解除红灯',
            cls: 'px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
            keepOpen: true,
            onClick: () => {
              clearInjuryRedFlags(today);
              if (code === 'doms' || code === 'neck_up') {
                STATE.bodyStatus = { code, date: today };
              }
              saveState(); renderAll();
              toast('已解除粘性红灯，请确认渐进返训阶梯方案', 'ok');
              const clr = STATE.lastInjuryCleared || {};
              if (STATE.plan && Array.isArray(STATE.plan.weeks) && STATE.plan.weeks.length && typeof openReturnToTrainingModal === 'function') {
                openReturnToTrainingModal({
                  type: clr.code === 'joint' ? 'injury' : 'illness',
                  daysOff: getDefaultReturnDaysOff(STATE.injuryLog, today),
                  site: clr.site || 'knee_ant'
                });
              } else {
                closeModal();
              }
            }
          }
        ]
      );
      return;
    }
    if (code === 'joint') {
      // QA-02 & QA-03: Only expand detail bar without auto-writing default knee_ant/VAS 4; preserve same-day saved entry if present
      const prev = findLatestTodayJoint(today);
      STATE.bodyStatus = prev
        ? { code: 'joint', date: today, site: prev.site ?? null, vas: prev.vas ?? null, redFlags: prev.redFlags === true }
        : { code: 'joint', date: today, site: null, vas: null, redFlags: false };
    } else if (code === 'neck_down') {
      STATE.bodyStatus = { code: 'neck_down', date: today, redFlags: true };
      recordInjuryLog(STATE.bodyStatus);
    } else {
      STATE.bodyStatus = { code, date: today };
    }
    saveState(); renderAll();
  });
});
const injSyncCatSel = document.getElementById('inj-sync-cat');
if (injSyncCatSel) injSyncCatSel.addEventListener('change', () => { injSyncCatSel.dataset.userSet = '1'; });
const btnInjSyncIcu = document.getElementById('btn-injury-sync-icu');
if (btnInjSyncIcu) {
  btnInjSyncIcu.addEventListener('click', async () => {
    const id = (STATE.settings.icuId || '').trim(), key = (STATE.settings.icuKey || '').trim();
    if (!id || !key) { toast('请先在「系统设置」填入 Intervals.icu Athlete ID 与 API Key', 'warn'); return; }
    const sDate = document.getElementById('inj-sync-start')?.value || '';
    const eDate = document.getElementById('inj-sync-end')?.value || '';
    const cat = document.getElementById('inj-sync-cat')?.value === 'INJURED' ? 'INJURED' : 'SICK';
    if (!isValidIsoDate(sDate) || !isValidIsoDate(eDate) || eDate < sDate) {
      toast('请选择有效的伤病/病休起止日期（结束日不能早于开始日）', 'warn'); return;
    }
    const label = cat === 'INJURED' ? '伤病休整' : '病休恢复';
    const injEval = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, localDateStr(new Date()));
    const extId = `cp_inj_${cat.toLowerCase()}_${sDate}_${eDate}`;
    const siteLabel = (injEval.site && INJURY_SITE_META[injEval.site]) ? INJURY_SITE_META[injEval.site].label : '';
    const payload = {
      category: cat,
      start_date_local: `${sDate}T00:00:00`,
      end_date_local: `${addDays(eDate, 1)}T00:00:00`,
      name: `[CP] ${label}${siteLabel ? ' · ' + siteLabel : ''}`,
      external_id: extId,
      description: `由 CP (Cycle planning) 同步：${injEval.label || label}。期间推送课表将自动跳过此区间。`
    };
    const doSync = async () => {
      btnInjSyncIcu.disabled = true;
      try {
        const res = await icuFetch(`/api/v1/athlete/${id}/events`, { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!Array.isArray(STATE.injurySyncHistory)) STATE.injurySyncHistory = [];
        STATE.injurySyncHistory = [
          { externalId: extId, category: cat, startDate: sDate, endDate: eDate, syncedAt: new Date().toISOString() },
          ...STATE.injurySyncHistory.filter(x => x && x.externalId !== extId)
        ].slice(0, 30);
        saveState();
        toast(`已同步 ${label}（${sDate} 至 ${eDate}）到 Intervals.icu${siteLabel ? `（隐私提示：事件名包含部位标签「${siteLabel}」）` : ''}`, 'ok');
      } catch (err) {
        toast(`同步伤病事件失败：${err.message}`, 'err');
      } finally {
        btnInjSyncIcu.disabled = false;
      }
    };
    const dup = Array.isArray(STATE.injurySyncHistory) && STATE.injurySyncHistory.find(x => x && x.externalId === extId);
    if (dup) {
      openModal(
        '重复同步伤病事件确认',
        `<div class="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>区间 <span class="font-mono text-sky-300">${esc(sDate)} ~ ${esc(eDate)}</span>（${esc(label)}）已在本地记录过同步（<span class="font-mono">${esc(String(dup.syncedAt || '').slice(0, 10))}</span>）。</p>
          ${siteLabel ? `<p class="text-[11px] text-amber-200/90">隐私提示：同步至 Intervals.icu 的事件标题将包含部位标签「${esc(siteLabel)}」。</p>` : ''}
        </div>`,
        [
          { label: '取消', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
          { label: '仍要重新同步', cls: 'px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white', onClick: () => { doSync(); } }
        ]
      );
      return;
    }
    doSync();
  });
}
document.querySelectorAll('#injury-detail-bar [data-inj-site]').forEach(btn => {
  btn.addEventListener('click', () => {
    const today = localDateStr(new Date());
    const prev = findLatestTodayJoint(today) || { code: 'joint', date: today, site: null, vas: null, redFlags: false };
    STATE.bodyStatus = { code: 'joint', date: today, site: btn.dataset.injSite || 'other', vas: prev.vas ?? null, redFlags: prev.redFlags === true };
    recordInjuryLog(STATE.bodyStatus);
    saveState(); renderAll();
  });
});
document.querySelectorAll('#injury-detail-bar [data-inj-vas]').forEach(btn => {
  btn.addEventListener('click', () => {
    const today = localDateStr(new Date());
    const prev = findLatestTodayJoint(today) || { code: 'joint', date: today, site: 'other', vas: null, redFlags: false };
    const nextSite = prev.site || 'other';
    STATE.bodyStatus = { code: 'joint', date: today, site: nextSite, vas: Number(btn.dataset.injVas), redFlags: prev.redFlags === true };
    recordInjuryLog(STATE.bodyStatus);
    saveState(); renderAll();
  });
});
const injRedChk = document.getElementById('inj-redflags');
if (injRedChk) {
  injRedChk.addEventListener('change', () => {
    const today = localDateStr(new Date());
    const prev = findLatestTodayJoint(today) || { code: 'joint', date: today, site: 'other', vas: null, redFlags: false };
    const nextSite = prev.site || 'other';
    STATE.bodyStatus = { code: 'joint', date: today, site: nextSite, vas: prev.vas ?? null, redFlags: !!injRedChk.checked };
    recordInjuryLog(STATE.bodyStatus);
    saveState(); renderAll();
  });
}
// v0.1.9.6: Interactive Return-to-Training Recovery Modal
function openReturnToTrainingModal(defaults = {}) {
  if (!STATE.plan || !Array.isArray(STATE.plan.weeks) || !STATE.plan.weeks.length) {
    toast('请先生成训练计划，再生成伤后/病后恢复课表', 'warn');
    return;
  }
  const clr = STATE.lastInjuryCleared || {};
  const todayRef = localDateStr(new Date());
  const initType = defaults.type || (clr.code === 'joint' ? 'injury' : 'illness');
  const initDays = defaults.daysOff || (typeof getDefaultReturnDaysOff === 'function' ? getDefaultReturnDaysOff(STATE.injuryLog, todayRef) : '4_7');
  const initSite = defaults.site || clr.site || 'knee_ant';
  const siteOpts = Object.entries(INJURY_SITE_META).map(([k, v]) => `<option value="${k}" ${k === initSite ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  let curPreview = buildReturnRampPreview({ type: initType, daysOff: initDays, site: initSite });

  const renderPreviewInner = (p) => {
    const flt = STATE.planConfig.filters;
    const heldArr = Array.isArray(p.heldDays) ? p.heldDays : [];
    const rampRows = p.targets.map(t => {
      const ow = CATALOG_BY_ID[t.oldWorkoutId];
      const om = ow ? calcMetricsFromSegments(getEffectiveSegments(ow, flt, t.oldMod)) : { durationMin: 0, tss: 0 };
      const nm = calcMetricsFromSegments(getEffectiveSegments(t.newWorkout, flt, {}));
      const gatePill = t.step === 1
        ? '<span class="pill bg-emerald-500/20 text-emerald-300 ml-1">立即解锁</span>'
        : '<span class="pill bg-amber-500/15 text-amber-300 ml-1">24h 通关确认解锁</span>';
      return `<tr class="border-t border-garmin-border/60 text-[11px]">
        <td class="py-1.5 pr-2 font-mono text-slate-300 whitespace-nowrap">${DAY_NAMES[t.dayIdx] || ''} ${esc(String(t.date || '').slice(5))}</td>
        <td class="py-1.5 pr-2 text-slate-400">${ow ? `${esc(ow.n)} <span class="font-mono">(${om.durationMin}m/${om.tss})</span>` : '原课'}</td>
        <td class="py-1.5 text-emerald-300 font-medium">${esc(t.newWorkout.n)} <span class="font-mono text-slate-300">(${nm.durationMin}m/${nm.tss})</span> <span class="pill bg-sky-500/15 text-sky-300 ml-1">${esc(t.tag)}</span>${gatePill}</td>
      </tr>`;
    });
    const holdRows = heldArr.map(h => {
      const ow = CATALOG_BY_ID[h.oldWorkoutId];
      const om = ow ? calcMetricsFromSegments(getEffectiveSegments(ow, flt, h.oldMod || {})) : { durationMin: 0, tss: 0 };
      return `<tr class="border-t border-garmin-border/60 text-[11px] bg-rose-500/5">
        <td class="py-1.5 pr-2 font-mono text-slate-300 whitespace-nowrap">${DAY_NAMES[h.dayIdx] || ''} ${esc(String(h.date || '').slice(5))}</td>
        <td class="py-1.5 pr-2 text-slate-400">${ow ? `${esc(ow.n)} <span class="font-mono">(${om.durationMin}m/${om.tss})</span>` : '原课'}</td>
        <td class="py-1.5 text-rose-300 font-medium">REST / 返训暂缓 <span class="pill bg-rose-500/15 text-rose-300 ml-1">${esc(h.reason || '防高强/长骑')}</span></td>
      </tr>`;
    });
    const allRows = [...rampRows, ...holdRows];
    const rows = allRows.length
      ? allRows.join('')
      : `<tr><td colspan="3" class="py-3 text-center text-slate-400 text-[11px]">当前计划未来未锁定日期内暂无可替换的骑行课表</td></tr>`;
    const auditCnt = Number.isFinite(p.auditCount) ? p.auditCount : (p.targets.length + heldArr.length + p.skippedLocked.length);
    const chgCnt = Number.isFinite(p.changedCount) ? p.changedCount : (p.targets.length + heldArr.length);
    const countLine = `<div class="text-[11px] text-slate-300 font-mono">已审核 ${auditCnt} 堂 / 实际变更 ${chgCnt} 堂（返训阶梯 ${p.targets.length} 堂 · 返训周暂缓 ${heldArr.length} 堂）</div>`;
    const siteHint = p.siteMeta
      ? `<div class="bg-[#151A21] border border-amber-500/35 rounded p-2 text-[11px] text-amber-200/90 leading-relaxed"><strong>${esc(p.siteMeta.label)} 禁忌与排查：</strong>${esc(p.siteMeta.avoid)}；Fit 排查：${esc(p.siteMeta.fit)}${p.site === 'neck_shoulder' ? '（同步暂停射箭拉弓）' : ''}</div>`
      : '';
    const lockWarn = p.skippedLocked.length
      ? `<div class="text-[11px] text-amber-300">注意：以下云端锁定周日期已自动跳过，如需调整请在 Intervals.icu 手动修改：${esc(p.skippedLocked.map(d => d.slice(5)).join('、'))}</div>`
      : '';
    return `${countLine}${siteHint}${lockWarn}
      <div class="overflow-x-auto bg-[#0b1018] border border-garmin-border rounded-lg p-2">
        <table class="w-full text-left border-collapse">
          <thead><tr class="text-[10px] text-slate-500 font-mono"><th class="pb-1 pr-2">日期</th><th class="pb-1 pr-2">原计划课表</th><th class="pb-1">恢复过渡课表（严禁高强）</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="bg-emerald-500/10 border border-emerald-500/30 rounded p-2 text-[11px] text-emerald-200 leading-relaxed"><strong>24h 进阶通行标准：</strong>${esc(p.passGate)}</div>`;
  };

  const bodyHtml = `<div class="space-y-3 text-xs">
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <div>
        <label class="block text-[11px] text-slate-400 mb-1">恢复类型</label>
        <select id="ret-type-sel" class="w-full px-2 py-1.5 text-xs">
          <option value="illness" ${initType === 'illness' ? 'selected' : ''}>病后恢复（发烧/感冒/胸闷）</option>
          <option value="injury" ${initType === 'injury' ? 'selected' : ''}>伤后恢复（关节/肌腱/腰背）</option>
        </select>
      </div>
      <div>
        <label class="block text-[11px] text-slate-400 mb-1">实际停练天数</label>
        <select id="ret-days-sel" class="w-full px-2 py-1.5 text-xs">
          <option value="1_3" ${initDays === '1_3' ? 'selected' : ''}>1–3 天（短休 2 堂过渡）</option>
          <option value="4_7" ${initDays === '4_7' ? 'selected' : ''}>4–7 天（中休 3 堂过渡）</option>
          <option value="8_plus" ${initDays === '8_plus' ? 'selected' : ''}>8 天以上（长休 4–5 堂过渡）</option>
        </select>
      </div>
      <div id="ret-site-wrap" class="${initType === 'injury' ? '' : 'hidden'}">
        <label class="block text-[11px] text-slate-400 mb-1">伤痛部位（自动过滤禁忌课）</label>
        <select id="ret-site-sel" class="w-full px-2 py-1.5 text-xs">${siteOpts}</select>
      </div>
    </div>
    <div id="ret-preview-box" class="space-y-2">${renderPreviewInner(curPreview)}</div>
    <div class="text-[10px] text-slate-500">提示：应用前会自动保存撤销快照，可随时在「周内微调」一键撤销；如需同步云端请手动点击「推送至 Intervals.icu」。</div>
  </div>`;

  openModal('生成伤后 / 病后渐进恢复课表', bodyHtml, [
    { label: '暂不调整', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
    {
      label: '确认应用恢复课表',
      cls: 'px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
      onClick: () => {
        const applied = applyReturnRampPlan(curPreview);
        const auditCnt = Number.isFinite(curPreview.auditCount) ? curPreview.auditCount : (curPreview.targets?.length || 0);
        toast(applied ? `已审核 ${auditCnt} 堂 / 实际变更 ${applied} 堂（仅第 1 步立即解锁，可随时撤销）` : '未找到需要变更的未来未锁定课表', applied ? 'ok' : 'warn');
      }
    }
  ]);

  const refresh = () => {
    const t = document.getElementById('ret-type-sel')?.value || 'illness';
    const d = document.getElementById('ret-days-sel')?.value || '4_7';
    const s = document.getElementById('ret-site-sel')?.value || 'other';
    const sw = document.getElementById('ret-site-wrap');
    if (sw) sw.classList.toggle('hidden', t !== 'injury');
    curPreview = buildReturnRampPreview({ type: t, daysOff: d, site: s });
    const pb = document.getElementById('ret-preview-box');
    if (pb) pb.innerHTML = renderPreviewInner(curPreview);
  };
  ['ret-type-sel', 'ret-days-sel', 'ret-site-sel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refresh);
  });
}

const btnInjReturnPlan = document.getElementById('btn-injury-return-plan');
if (btnInjReturnPlan) {
  btnInjReturnPlan.addEventListener('click', () => {
    const today = localDateStr(new Date());
    const ev = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, today);
    const type = ev.code === 'joint' ? 'injury' : (ev.code === 'neck_down' ? 'illness' : (STATE.lastInjuryCleared?.code === 'joint' ? 'injury' : 'illness'));
    const site = ev.site || STATE.lastInjuryCleared?.site || 'knee_ant';
    openReturnToTrainingModal({ type, daysOff: getDefaultReturnDaysOff(STATE.injuryLog, today), site });
  });
}

const btnInjClear = document.getElementById('btn-injury-clear');
if (btnInjClear) {
  btnInjClear.addEventListener('click', () => {
    const today = localDateStr(new Date());
    clearInjuryRedFlags(today);
    saveState(); renderAll();
    toast('已清除所有未清除的粘性红灯标记，恢复正常评估', 'ok');
    const clr = STATE.lastInjuryCleared || {};
    if (STATE.plan && Array.isArray(STATE.plan.weeks) && STATE.plan.weeks.length) {
      openReturnToTrainingModal({ type: clr.code === 'joint' ? 'injury' : 'illness', daysOff: getDefaultReturnDaysOff(STATE.injuryLog, today), site: clr.site || 'knee_ant' });
    }
  });
}

document.getElementById('subtab-long-btn').addEventListener('click', () => {
  document.getElementById('planner-long-panel').classList.remove('hidden');
  document.getElementById('planner-adj-panel').classList.add('hidden');
  document.getElementById('subtab-long-btn').className = 'px-4 py-2 rounded-lg text-sm font-semibold bg-garmin-blue text-white';
  document.getElementById('subtab-adj-btn').className = 'px-4 py-2 rounded-lg text-sm font-semibold bg-garmin-card2 text-slate-300 border border-garmin-border';
});
document.getElementById('subtab-adj-btn').addEventListener('click', () => {
  document.getElementById('planner-long-panel').classList.add('hidden');
  document.getElementById('planner-adj-panel').classList.remove('hidden');
  document.getElementById('subtab-adj-btn').className = 'px-4 py-2 rounded-lg text-sm font-semibold bg-garmin-blue text-white';
  document.getElementById('subtab-long-btn').className = 'px-4 py-2 rounded-lg text-sm font-semibold bg-garmin-card2 text-slate-300 border border-garmin-border';
  renderPlannerTab();
});

// Auto-save bindings for Settings & Plan Config (non-clobbering numeric editing)
function bindAutoSave(id, setter, rerender = false, numBounds = null) {
  const el = document.getElementById(id);
  const ev = (el.type === 'checkbox' || el.type === 'date' || el.tagName === 'SELECT') ? 'change' : 'input';
  el.addEventListener(ev, () => {
    if (el.type === 'checkbox') {
      setter(el.checked);
    } else if (el.type === 'number') {
      const raw = el.value.trim();
      if (raw === '') return; // Allow clearing digits freely while typing
      const num = Number(raw);
      if (isNaN(num)) return;
      if (numBounds && (num < numBounds[0] || num > numBounds[1])) return;
      setter(num);
    } else {
      setter(el.value);
    }
    saveState();
    if (rerender) renderAll();
  });
  if (el.type === 'number' && numBounds) {
    el.addEventListener('blur', () => {
      const raw = el.value.trim();
      const num = Number(raw);
      if (raw === '' || isNaN(num)) {
        // Restore last saved valid value
        populateSettingsInputs();
        renderPlannerTab();
      } else {
        const clamped = Math.max(numBounds[0], Math.min(numBounds[1], Math.round(num)));
        el.value = clamped;
        setter(clamped);
        saveState();
        if (Math.round(num) !== clamped) toast(`输入超出范围 [${numBounds[0]}–${numBounds[1]}]，已按允许范围调整为 ${clamped}`, 'warn');
        if (rerender) renderAll();
      }
    });
  }
}

function applyFtpUpdate(nv, source = 'manual', cert = 'self_reported') {
  const num = Math.round(Number(nv));
  if (!num || num < 80 || num > 450) return false;
  const old = STATE.settings.ftp || num;
  const prevAlts = (STATE.settings.ftpBasis && STATE.settings.ftpBasis.alternatives) || {};
  STATE.settings.ftpBasis = { value: num, source, cert, appliedAt: localDateStr(new Date()), alternatives: prevAlts };
  if (num === old) { saveState(); renderAll(); return true; }
  STATE.settings.prevFtp = old;
  STATE.settings.ftp = num;
  if (old > 0 && num / old >= 1.04) {
    const curWObj = getActiveWeek();
    const maxWNum = (STATE.plan && STATE.plan.weeks && STATE.plan.weeks.length) ? STATE.plan.weeks[STATE.plan.weeks.length - 1].weekNum : 1;
    const startW = curWObj ? Math.min(curWObj.weekNum + 1, maxWNum) : 1;
    STATE.settings.ftpShockWeeksLeft = 2;
    STATE.settings.ftpShockStartWeek = startW;
    STATE.settings.ftpShockEndWeek = startW + 1;
    toast(`FTP 更新为 ${num}W（涨幅 ${Math.round((num/old - 1) * 100)}%），已自动锁定第 ${startW}–${startW + 1} 周防震缓冲！`, 'warn');
  } else {
    STATE.settings.ftpShockWeeksLeft = 0;
    STATE.settings.ftpShockStartWeek = 0;
    STATE.settings.ftpShockEndWeek = 0;
    toast(`FTP 已更新为 ${num}W`, 'ok');
  }
  saveState();
  renderAll();
  return true;
}

// Unified Settings FTP input: allow free backspace/typing; commit & run shock check on blur or Enter
{
  const ftpEl = document.getElementById('set-ftp');
  const commitFtp = () => {
    const raw = ftpEl.value.trim();
    const num = Number(raw);
    if (raw === '' || isNaN(num)) { ftpEl.value = STATE.settings.ftp; return; }
    const clamped = Math.max(80, Math.min(450, Math.round(num)));
    ftpEl.value = clamped;
    applyFtpUpdate(clamped);
    if (Math.round(num) !== clamped) toast(`FTP 超出允许范围 [80–450W]，已按允许范围调整为 ${clamped}W`, 'warn');
  };
  ftpEl.addEventListener('blur', commitFtp);
  ftpEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ftpEl.blur(); } });
}
bindAutoSave('set-weight', v => STATE.settings.weight = v, true, [35, 150]);
bindAutoSave('set-maxhr', v => STATE.settings.maxHr = v, false, [120, 230]);
bindAutoSave('set-rhr', v => STATE.settings.rhr = v, false, [35, 100]);
bindAutoSave('set-lthr', v => STATE.settings.lthr = v, false, [110, 210]);
bindAutoSave('set-icu-id', v => STATE.settings.icuId = v);
bindAutoSave('set-icu-key', v => STATE.settings.icuKey = v);
bindAutoSave('set-icu-proxy', v => STATE.settings.icuProxy = v);
bindAutoSave('set-session-only', v => STATE.settings.icuKeySessionOnly = v);
bindAutoSave('set-holiday-note', v => STATE.settings.holidayNotePlaceholder = v);
bindAutoSave('set-single-point-pwr', v => STATE.settings.singlePointPower = v, true);
bindAutoSave('set-auto-cadence', v => STATE.settings.autoFillCadence = v, true);
function switchLlmProvider(nextProv) {
  const s = STATE.settings;
  const prevProv = s.llmProvider || 'none';
  s.llmProfiles = s.llmProfiles || { deepseek: { baseUrl: '', model: '' }, gemini: { baseUrl: '', model: '' }, openai_compat: { baseUrl: '', model: '' } };
  if (prevProv !== 'none') {
    s.llmProfiles[prevProv] = { baseUrl: s.llmBaseUrl || '', model: s.llmModel || '' };
  }
  s.llmProvider = nextProv;
  if (nextProv !== 'none') {
    const prof = s.llmProfiles[nextProv] || { baseUrl: '', model: '' };
    s.llmBaseUrl = prof.baseUrl || '';
    s.llmModel = prof.model || '';
    const stEl = document.getElementById('llm-test-status');
    if (stEl && prevProv !== 'none' && prevProv !== nextProv && s.llmKey) {
      stEl.textContent = `已切换至 ${nextProv}，请核对并更换对应平台的 API Key`;
    }
  } else {
    s.llmBaseUrl = '';
    s.llmModel = '';
  }
  syncLlmUiVisibility();
}
bindAutoSave('set-llm-provider', v => switchLlmProvider(v), true);
bindAutoSave('set-llm-key', v => STATE.settings.llmKey = v);
bindAutoSave('set-llm-baseurl', v => {
  STATE.settings.llmBaseUrl = v;
  const p = STATE.settings.llmProvider;
  if (p && p !== 'none') {
    STATE.settings.llmProfiles = STATE.settings.llmProfiles || {};
    STATE.settings.llmProfiles[p] = { ...(STATE.settings.llmProfiles[p] || {}), baseUrl: v };
  }
});
bindAutoSave('set-llm-model', v => {
  STATE.settings.llmModel = v;
  const p = STATE.settings.llmProvider;
  if (p && p !== 'none') {
    STATE.settings.llmProfiles = STATE.settings.llmProfiles || {};
    STATE.settings.llmProfiles[p] = { ...(STATE.settings.llmProfiles[p] || {}), model: v };
  }
}, true);
bindAutoSave('set-garmin-proxy', v => STATE.settings.garminProxy = v);
bindAutoSave('set-garmin-key', v => STATE.settings.garminKey = v);

{
  const btnTestLlm = document.getElementById('btn-test-llm');
  if (btnTestLlm) {
    btnTestLlm.addEventListener('click', async () => {
      const stEl = document.getElementById('llm-test-status');
      if (!isLlmEnabled()) { toast('请先选择 DeepSeek / Gemini / 自定义 OpenAI 兼容引擎', 'warn'); return; }
      if (stEl) stEl.textContent = '连接测试中...';
      try {
        const reply = await callLlmCoach('请用一句话确认你已就绪，并复述我当前的 FTP 数值。', { contextPacket: { ftp: STATE.settings.ftp } });
        if (stEl) stEl.textContent = `连接成功：${reply.slice(0, 60)}`;
        toast('LLM 引擎连接成功！', 'ok');
      } catch (err) {
        if (stEl) stEl.textContent = `失败：${err.message}`;
        toast(`LLM 测试失败：${err.message}`, 'err');
      }
    });
  }

  const sendCoachMsg = async qText => {
    const q = String(qText || '').trim();
    if (!q) return;
    if (!isLlmEnabled()) { toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return; }
    if (!(STATE.wellness || []).length && !(STATE.activities || []).length && !STATE.plan) {
      toast('提示：尚未同步 Intervals 数据或生成计划，AI 仅能基于通用知识回答', 'info');
    }
    const nowT = new Date().toTimeString().slice(0, 5);
    STATE.coachChat = STATE.coachChat || [];
    STATE.coachChat.push({ role: 'user', content: q, at: nowT });
    if (STATE.coachChat.length > 24) STATE.coachChat = STATE.coachChat.slice(-24);
    const inp = document.getElementById('coach-chat-input');
    if (inp) inp.value = '';
    renderCoachTab();
    const btnS = document.getElementById('btn-coach-send');
    if (btnS) { btnS.disabled = true; btnS.textContent = '思考中...'; }
    try {
      const reply = await callLlmCoach(q, { contextPacket: buildCoachContextPacket(), history: STATE.coachChat.slice(0, -1) });
      STATE.coachChat.push({ role: 'assistant', content: reply, at: new Date().toTimeString().slice(0, 5) });
      saveState(); renderCoachTab();
    } catch (err) {
      STATE.coachChat.push({ role: 'assistant', content: `请求失败：${err.message}`, at: new Date().toTimeString().slice(0, 5) });
      renderCoachTab();
      toast(`AI 教练响应失败：${err.message}`, 'err');
    } finally {
      if (btnS) { btnS.disabled = false; btnS.textContent = '发送'; }
    }
  };

  const btnCoachSend = document.getElementById('btn-coach-send');
  if (btnCoachSend) btnCoachSend.addEventListener('click', () => sendCoachMsg(document.getElementById('coach-chat-input')?.value));
  const inpCoach = document.getElementById('coach-chat-input');
  if (inpCoach) inpCoach.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendCoachMsg(inpCoach.value); } });
  const btnCoachClr = document.getElementById('btn-coach-clear');
  if (btnCoachClr) btnCoachClr.addEventListener('click', () => { STATE.coachChat = []; saveState(); renderCoachTab(); toast('已清空 AI 教练对话', 'info'); });

  const wkSelEl = document.getElementById('coach-weekly-select');
  if (wkSelEl) wkSelEl.addEventListener('change', () => {
    const resEl = document.getElementById('coach-weekly-result');
    if (resEl) { resEl.classList.add('hidden'); resEl.innerHTML = ''; }
    renderCoachTab();
  });

  const btnHealthEval = document.getElementById('btn-coach-health-eval');
  if (btnHealthEval) {
    btnHealthEval.addEventListener('click', async () => {
      const box = document.getElementById('coach-health-result');
      if (!isLlmEnabled()) { toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return; }
      if (!(STATE.wellness || []).length && !(STATE.activities || []).length) {
        if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
        toast('暂无同步的健康或活动数据，请先同步 Intervals.icu 数据', 'warn'); return;
      }
      const pkt = buildCoachContextPacket();
      const dec = pkt.decision;
      const vBadgeCls = dec.verdict.code === 'RED' ? 'text-[#E74C3C]' : (dec.verdict.code === 'YELLOW' ? 'text-[#F39C12]' : 'text-[#2ECC71]');
      btnHealthEval.disabled = true;
      if (box) { box.classList.remove('hidden'); box.innerHTML = '<span class="text-[#8B949E]">AI 教练正在基于引擎结论与 Intervals.icu 健康/恢复数据生成解读...</span>'; }
      try {
        const reply = await callLlmCoach(
          `确定性引擎已给出今日状态结论「${dec.verdict.label}」（依据：${dec.verdict.reasons.join('；')}）。请严格遵循该结论（不得改写红黄绿定级；若有不同意见可单独写「AI 异议」），结合 Intervals.icu 近 7–14 天 HRV/RHR/睡眠/步数、佳明活动 RPE 与今日身体红旗，给出：1) 关键恢复指标趋势解释；2) 对今日课表与射箭叠加的具体执行/恢复建议；3) 数据缺失项说明（如有）。`,
          { contextPacket: pkt }
        );
        if (box) box.innerHTML = `<div class="flex items-center justify-between"><strong class="${vBadgeCls}">引擎结论：${esc(dec.verdict.label)}</strong><button type="button" onclick="this.parentElement.parentElement.classList.add('hidden')" class="text-[#8B949E] hover:text-white">&times;</button></div><div class="text-[11px] font-mono text-[#8B949E]">依据：${esc(dec.verdict.reasons.join(' · '))}</div><div>${renderSafeMarkdown(reply)}</div><div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">免责声明：以上仅为训练数据分析参考，非医疗诊断；如出现发烧、胸痛或关节红肿请停止训练并就医。</div>`;
      } catch (err) {
        if (box) box.innerHTML = `<span class="text-[#E74C3C]">评估失败：${esc(err.message)}</span>`;
      } finally {
        btnHealthEval.disabled = false;
      }
    });
  }

  const btnWeeklyEval = document.getElementById('btn-coach-weekly-eval');
  if (btnWeeklyEval) {
    btnWeeklyEval.addEventListener('click', async () => {
      const box = document.getElementById('coach-weekly-result');
      if (!isLlmEnabled()) { toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return; }
      const selMon = document.getElementById('coach-weekly-select')?.value || mondayOfDateStr(localDateStr(new Date()));
      const pkt = buildWeeklyReviewContextPacket(selMon);
      const snap = pkt.evaluatedWeekSnapshot;
      const dec = pkt.decision;
      if (snap.actCount === 0 && snap.planTss == null) {
        if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
        toast('该周期既无同步活动也无计划课表，请先同步数据或切换其他周期', 'warn'); return;
      }
      const isHist = pkt.reviewMode === 'historical_review';
      const isMid = pkt.reviewMode === 'midweek_preview';
      btnWeeklyEval.disabled = true;
      if (box) { box.classList.remove('hidden'); box.innerHTML = `<span class="text-[#8B949E]">AI 教练正在${isHist ? '按历史时间节点复盘' : (isMid ? '生成周中预复盘' : '评价')} ${snap.weekStart} ~ ${snap.weekEnd} ...</span>`; }
      try {
        const promptTxt = isHist
          ? `确定性引擎对该历史周（${snap.weekStart} ~ ${snap.weekEnd}）的结论为「${dec.verdict.label}」。请严格锚定该历史周时间节点回溯复盘（禁用今天状态，不推断未来）：1) 评价该周完成度（计划 ${snap.planTss ?? '--'} vs 实际 ${snap.actTss} TSS，达成率 ${snap.adherence ?? '--'}%，骑行 ${snap.actCount} 场 / ${snap.actHours}h，射箭 ${snap.crossTss} A-TSS）；2) 结合佳明 RPE（${snap.avgRpe ?? '--'}）、解耦（${snap.avgDec ?? '--'}%）与执行分（${snap.avgExec ?? '--'}）点评执行质量；3) 基于该周末（asOfDate）的 CTL/ATL/TSB/ACWR 与 HRV/睡眠评价当时疲劳吸收；4) 结合实际发生的次周（followingWeek）总结经验。`
          : (isMid
            ? `本周（${snap.weekStart} ~ ${snap.weekEnd}）尚未结束（数据截至 ${dec.asOf}），请按「周中预复盘」口径分析已完成部分（实际 ${snap.actTss} TSS / ${snap.actCount} 场，佳明 RPE ${snap.avgRpe ?? '--'}），不要把未到日期的课表误判为缺练；结合本周剩余课表与近 7 天 HRV/睡眠给出后半周执行与恢复建议。`
            : `确定性引擎对本周（${snap.weekStart} ~ ${snap.weekEnd}）的结论为「${dec.verdict.label}」。请严格遵循引擎结论解释（若有不同意见单列「AI 异议」）：1) 评价课程落实与负荷达成（计划 ${snap.planTss ?? '--'} vs 实际 ${snap.actTss} TSS，达成率 ${snap.adherence ?? '--'}%，骑行 ${snap.actCount} 场 / ${snap.actHours}h，射箭 ${snap.crossTss} A-TSS）；2) 结合佳明 RPE（${snap.avgRpe ?? '--'}）、解耦（${snap.avgDec ?? '--'}%）与执行分（${snap.avgExec ?? '--'}）点评质量；3) 结合本周末 CTL/ATL/TSB/ACWR 与本周 HRV/睡眠评价疲劳吸收；4) 结合下一周计划（followingWeek）给出具体衔接建议。`);
        const reply = await callLlmCoach(promptTxt, { contextPacket: pkt });
        const titleLabel = isHist
          ? `AI 历史周回溯复盘（${esc(snap.weekStart.slice(5))}~${esc(snap.weekEnd.slice(5))}）`
          : (isMid ? `AI 周中预复盘（截至 ${esc(dec.asOf.slice(5))}）` : `AI 周日复盘评估（${esc(snap.weekStart.slice(5))}~${esc(snap.weekEnd.slice(5))}）`);
        if (box) box.innerHTML = `<div class="flex items-center justify-between"><strong class="text-[#F39C12]">${titleLabel} · 引擎：${esc(dec.verdict.label)}</strong><button type="button" onclick="this.parentElement.parentElement.classList.add('hidden')" class="text-[#8B949E] hover:text-white">&times;</button></div><div>${renderSafeMarkdown(reply)}</div><div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">免责声明：以上仅为训练复盘参考，非医疗诊断。</div>`;
      } catch (err) {
        if (box) box.innerHTML = `<span class="text-[#E74C3C]">周度评估失败：${esc(err.message)}</span>`;
      } finally {
        btnWeeklyEval.disabled = false;
      }
    });
  }

  const btnAiDay = document.getElementById('btn-ai-day-brief');
  if (btnAiDay) {
    btnAiDay.addEventListener('click', async () => {
      const box = document.getElementById('det-ai-brief-box');
      const wk = getActiveWeek();
      const sel = wk ? wk.days[STATE.selectedDayIdx] : null;
      const sw = sel && sel.workoutId ? CATALOG_BY_ID[sel.workoutId] : null;
      if (!sel || !sw) { toast('当前选中日为休息日，无需解读课表', 'info'); return; }
      btnAiDay.disabled = true;
      if (box) { box.classList.remove('hidden'); box.innerHTML = '<span class="text-[#8B949E]">AI 教练正在结合本课分段结构生成执行建议...</span>'; }
      try {
        const todayD = localDateStr(new Date());
        const isPastDay = sel.date < todayD;
        const met = calcMetricsFromSegments(getEffectiveSegments(sw, STATE.planConfig.filters, sel.mod || {}));
        const segsSummary = summarizeWorkoutSegs(sw, STATE.planConfig.filters, sel.mod || {});
        const pkt = buildCoachContextPacket({
          selectedDay: { date: sel.date, isPastDay, role: sel.role, workout: cleanUntrustedText(sw.n, 60), durationMin: met.durationMin, tss: met.tss, ifVal: met.ifVal, segsSummary }
        });
        const dec = pkt.decision;
        const dayPrompt = isPastDay
          ? `选中的课程「${sw.n}」日期为过去日期 ${sel.date}（${met.durationMin}m / ${met.tss} TSS / IF ${met.ifVal}，主项结构见 selectedDay.segsSummary）。请按历史课表解析口径说明：1) 该课的设计训练目的与主项 %FTP/踏频重点；2) 常规补给与恢复要点（不要套用今天的实时状态去判断是否降阶）。`
          : `确定性引擎当前状态结论为「${dec.verdict.label}」。请针对选中的课程「${sw.n}」（${met.durationMin}m / ${met.tss} TSS / IF ${met.ifVal}，日期 ${sel.date}，槽位 ${sel.role}，主项结构见 selectedDay.segsSummary）给出简洁执行要点：1) 遵循引擎状态定级说明按计划执行或降阶方式；2) 结合主项 %FTP 与踏频目标给出控瓦与踏频重点；3) 补给与课后恢复建议。`;
        const reply = await callLlmCoach(dayPrompt, { contextPacket: pkt });
        const dayHeader = isPastDay ? `AI 历史课表结构解析（${esc(sel.date)}）` : `AI 教练单日解读 · 引擎：${esc(dec.verdict.label)}`;
        if (box) box.innerHTML = `<div class="flex items-center justify-between"><strong class="text-[#00A8E8]">${dayHeader}</strong><button type="button" onclick="this.parentElement.parentElement.classList.add('hidden')" class="text-[#8B949E] hover:text-white">&times;</button></div><div>${renderSafeMarkdown(reply)}</div><div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">免责声明：以上仅为训练执行建议，非医疗诊断。</div>`;
      } catch (err) {
        if (box) box.innerHTML = `<span class="text-[#E74C3C]">AI 解读失败：${esc(err.message)}</span>`;
      } finally {
        btnAiDay.disabled = false;
      }
    });
  }

  const btnAiRev = document.getElementById('btn-ai-rev-brief');
  if (btnAiRev) {
    btnAiRev.addEventListener('click', async () => {
      const box = document.getElementById('rev-ai-box');
      const a = (STATE.activities || []).find(x => x.id === STATE.selectedActivityId);
      if (!a) { toast('请先在左侧选择一条骑行活动记录', 'warn'); return; }
      btnAiRev.disabled = true;
      if (box) { box.classList.remove('hidden'); box.innerHTML = '<span class="text-[#8B949E]">AI 教练正在按该场活动日期与下一堂课表生成深度复盘...</span>'; }
      try {
        const pkt = buildActivityReviewContextPacket(a);
        const sa = pkt.selectedActivity;
        const nw = pkt.nextScheduledWorkout;
        const nextHint = nw ? `下一堂已排课表为 ${nw.date} 的「${nw.workoutName}」（${nw.durationMin}m / ${nw.tss} TSS，槽位 ${nw.role}）` : '该场活动后 7 天内暂无已排课表（历史记录不跨周衔接当前最新课表）';
        const reply = await callLlmCoach(
          `请深度复盘 ${sa.date} 的活动「${sa.name}」（时长 ${sa.min}m，NP ${sa.np}W，TSS ${sa.tss}，解耦 ${sa.decoupling != null ? sa.decoupling + '%' : '--'}，佳明 RPE ${sa.rpe ?? '--'}），仅点评单场执行质量与恢复负荷（不要仅凭单场夸大长期生理适应），并严格针对「${nextHint}」（见 nextScheduledWorkout）给出具体的下一堂课衔接建议。`,
          { contextPacket: pkt }
        );
        if (box) box.innerHTML = `<div class="flex items-center justify-between"><strong class="text-[#00A8E8]">AI 教练深度复盘（${esc(sa.date)}${nw ? ' → 衔接 ' + esc(nw.date.slice(5)) : ''}）</strong><button type="button" onclick="this.parentElement.parentElement.classList.add('hidden')" class="text-[#8B949E] hover:text-white">&times;</button></div><div>${renderSafeMarkdown(reply)}</div><div class="text-[10px] text-[#8B949E] pt-1 border-t border-[#262E3A]">免责声明：以上仅为训练数据分析参考，非医疗诊断。</div>`;
      } catch (err) {
        if (box) box.innerHTML = `<span class="text-[#E74C3C]">AI 复盘失败：${esc(err.message)}</span>`;
      } finally {
        btnAiRev.disabled = false;
      }
    });
  }
  // v18.0 Module 1: Natural-Language Plan Edit handler on Workouts tab
  const btnNlEdit = document.getElementById('btn-nl-edit-run');
  const inpNlEdit = document.getElementById('nl-edit-input');
  const runNlEdit = async () => {
    const txt = String(inpNlEdit?.value || '').trim();
    if (!txt) { toast('请先输入想调整课表的自然语言指令', 'warn'); return; }
    if (!isLlmEnabled()) { toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return; }
    const wk = getActiveWeek();
    if (!wk) { toast('请先生成训练计划', 'warn'); return; }
    if (btnNlEdit) { btnNlEdit.disabled = true; btnNlEdit.textContent = '解析中...'; }
    try {
      const sampleIds = getFilteredPool(STATE.planConfig.filters).slice(0, 30).map(w => `${w.id}(${w.p}/${w.realDm || w.dm}m)`).join(', ');
      const prompt = [
        `用户改课指令：「${cleanUntrustedText(txt, 200)}」`,
        `当前查看周为 W${wk.weekNum}（${wk.startDate} ~ ${addDays(wk.startDate, 6)}）。`,
        `仅输出合法 JSON（不要多余解释），格式：{"summary":"简短意图说明","actions":[...]}`,
        `actions 仅允许 4 种 op：`,
        `1) {"op":"move","fromDate":"YYYY-MM-DD","toDate":"YYYY-MM-DD"}`,
        `2) {"op":"skip","date":"YYYY-MM-DD"}`,
        `3) {"op":"mod","date":"YYYY-MM-DD","z2DeltaMin":30,"repDelta":0}`,
        `4) {"op":"swap","date":"YYYY-MM-DD","workoutId":"ID"}（常用参考ID：RECOVERY_45, BASE_60, ENDURANCE_90, SST_2X20, THRD_3X12, ${sampleIds}）`
      ].join('\n');
      const raw = await callLlmCoach(prompt, { contextPacket: buildCoachContextPacket() });
      const parsed = extractJsonFromLlm(raw);
      const res = dryRunPlanEditIntent(parsed, STATE.plan, STATE.planConfig);
      if (!res.applied.length) {
        toast(`改课被引擎拦截：${res.rejected.join('；') || '无有效变更'}`, 'warn');
        return;
      }
      const auditColor = res.auditDegraded ? 'text-[#E74C3C]' : (res.afterAudit.passed === res.afterAudit.total ? 'text-[#2ECC71]' : 'text-[#F39C12]');
      const failedDiff = res.afterAudit.items.filter(x => !x.ok).map(x => `${x.name}(${x.detail})`).join('；');
      const decV = res.decision?.verdict;
      const decCls = decV?.code === 'RED' ? 'text-[#E74C3C]' : (decV?.code === 'YELLOW' ? 'text-[#F39C12]' : 'text-[#2ECC71]');
      const injWarn = (res.inj && (res.inj.level === 'red' || res.inj.level === 'yellow'))
        ? `<div class="text-xs ${res.inj.level === 'red' ? 'text-[#E74C3C]' : 'text-[#F39C12]'}">伤病门控：${esc(res.inj.label)} — ${esc(res.inj.advice)}</div>` : '';
      const previewHtml = `
        ${decV ? `<div class="text-xs font-semibold ${decCls}">引擎判定：${esc(decV.label)}${decV.reasons?.length ? ' · ' + esc(decV.reasons.join(' / ')) : ''}</div>` : ''}
        ${injWarn}
        ${parsed.summary ? `<div class="text-xs text-[#00A8E8]">解析意图：${esc(parsed.summary)}</div>` : ''}
        <ul class="space-y-1 text-xs font-mono bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 text-[#F3F4F6]">
          ${res.applied.map(s => `<li>• ${esc(s)}</li>`).join('')}
        </ul>
        ${(res.warnings && res.warnings.length) ? `<div class="text-xs text-[#F39C12]">⚠️ 提示：${esc(res.warnings.join('；'))}</div>` : ''}
        ${res.rejected.length ? `<div class="text-xs text-[#E74C3C]">已自动拦截项：${esc(res.rejected.join('；'))}</div>` : ''}
        <div class="text-xs font-mono ${auditColor}">12 项不变量预演：${res.beforeAudit.passed}/${res.beforeAudit.total} → ${res.afterAudit.passed}/${res.afterAudit.total}${failedDiff ? '（违例：' + esc(failedDiff) + '）' : '（全部通过）'}</div>`;
      const modalBtns = [{ label: '关闭' }];
      if (res.ok) {
        modalBtns.push({
          label: '确认应用变更',
          cls: 'px-4 py-1.5 rounded bg-[#007CC3] hover:bg-[#0095E8] text-xs font-semibold text-white',
          onClick: () => {
            const recheck = dryRunPlanEditIntent(parsed, STATE.plan, STATE.planConfig);
            if (!recheck.ok) {
              toast(`应用前复检未通过：${recheck.reason || recheck.rejected.join('；') || '健康或审计门禁拦截'}`, 'err');
              return;
            }
            recheck.affectedWeekNums.forEach(wn => { const wOrig = getWeekByNum(wn); if (wOrig) pushUndoSnapshot(wOrig); });
            STATE.plan = recheck.previewPlan;
            if (inpNlEdit) inpNlEdit.value = '';
            saveState(); renderAll();
            toast(`已应用 ${recheck.applied.length} 项改课（可在微调页一键撤销）`, 'ok');
          }
        });
      }
      openModal(res.auditDegraded ? 'AI 改课未通过审计门禁（已拦截）' : 'AI 自然语言改课预演确认', previewHtml, modalBtns);
    } catch (err) {
      toast(`AI 改课解析失败：${err.message}`, 'err');
    } finally {
      if (btnNlEdit) { btnNlEdit.disabled = false; btnNlEdit.textContent = '解析并预览变更'; }
    }
  };
  if (btnNlEdit) btnNlEdit.addEventListener('click', runNlEdit);
  if (inpNlEdit) inpNlEdit.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runNlEdit(); } });

  // v18.0 Module 3: AI Smart Onboarding Wizard Modal
  const openAiOnboardingModal = () => {
    if (!isLlmEnabled()) { toast('请先在「系统设置」启用 LLM 引擎', 'warn'); return; }
    const body = `
      <p class="text-xs text-[#8B949E]">用自然语言描述你的每周可练日、周末长骑时长、目标（维持/增长/突破/专项）、比赛日期以及偏好，AI 将解析为排课参数供你核对填入（绝不静默覆盖现有计划）。</p>
      <textarea id="ai-onboard-input" rows="3" placeholder="例如：我每周一二四五六能练，周六有3小时骑长距离，备战12周后的爬坡赛，不想练极短冲刺，希望减量周柔和一点。" class="w-full px-2.5 py-2 text-xs resize-none"></textarea>
      <div id="ai-onboard-preview" class="hidden space-y-2"></div>`;
    openModal('AI 智能建档向导（参数预填）', body, [
      { label: '关闭' },
      {
        label: '解析为排课参数',
        cls: 'px-4 py-1.5 rounded bg-[#007CC3] hover:bg-[#0095E8] text-xs font-semibold text-white',
        keepOpen: true,
        onClick: async () => {
          const txt = String(document.getElementById('ai-onboard-input')?.value || '').trim();
          const prevBox = document.getElementById('ai-onboard-preview');
          if (!txt) { toast('请先描述你的训练目标与可用时间', 'warn'); return; }
          if (prevBox) { prevBox.classList.remove('hidden'); prevBox.innerHTML = '<div class="text-xs text-[#8B949E]">AI 正在解析排课参数...</div>'; }
          try {
            const prompt = [
              `用户建档描述：「${cleanUntrustedText(txt, 300)}」`,
              `仅输出合法 JSON，允许字段：weeks(4-24), goalMode("maintain"|"build"|"breakthrough"|"specialty"), specialtyType("climb"|"tt"|"endurance"|"cadence"), trainDays(0=周一..6=周日数组), longDays(子集数组), gentleDeload(bool), raceTaper(bool), raceDate("YYYY-MM-DD"), wdDurMax(分钟), satDurMax(分钟), allowMicro(bool), allowAbnormalCad(bool), medicalRedFlag(bool), summary(简短说明)。未提及字段省略。`
            ].join('\n');
            const raw = await callLlmCoach(prompt, { contextPacket: { today: localDateStr(new Date()), currentConfig: STATE.planConfig } });
            const parsed = extractJsonFromLlm(raw);
            const { patch, medicalWarning, note } = sanitizeOnboardingDraft(parsed, txt);
            const entries = Object.entries(patch);
            const rows = entries.map(([k, v]) => `<div class="flex justify-between text-xs py-1 border-b border-[#262E3A] font-mono"><span class="text-[#8B949E]">${esc(k)}</span><span class="text-[#00A8E8]">${esc(JSON.stringify(v))}</span></div>`).join('');
            const medBanner = medicalWarning
              ? '<div class="p-2.5 rounded bg-[#E74C3C]/15 border border-[#E74C3C]/50 text-xs text-[#E74C3C]">⚠️ 检测到医学红旗描述（发热/胸痛/急性关节红肿或术后）：本工具非医疗系统，建议先咨询医生确认安全后再开始训练。</div>'
              : '';
            if (prevBox) {
              const canApplyOb = entries.length > 0 && !medicalWarning;
              prevBox.innerHTML = `${medBanner}${note ? `<div class="text-xs text-[#F3F4F6]">${esc(note)}</div>` : ''}<div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2.5">${rows || '<div class="text-xs text-[#8B949E]">未提取到需要修改的字段</div>'}</div>${canApplyOb ? '<button type="button" id="btn-ai-onboard-apply" class="w-full py-2 rounded bg-[#2ECC71]/20 hover:bg-[#2ECC71]/30 border border-[#2ECC71]/60 text-xs font-semibold text-[#2ECC71]">确认填入排课参数（不覆盖当前计划）</button>' : (medicalWarning ? '<div class="text-xs text-[#E74C3C] font-semibold">已触发医学红旗保护：禁止一键填入训练参数，请先咨询医生确认安全。</div>' : '')}`;
              const appBtn = document.getElementById('btn-ai-onboard-apply');
              if (appBtn) {
                appBtn.addEventListener('click', () => {
                  const cfg = STATE.planConfig;
                  if (patch.weeks != null) cfg.weeks = patch.weeks;
                  if (patch.goalMode) cfg.goalMode = patch.goalMode;
                  if (patch.specialtyType) cfg.specialtyType = patch.specialtyType;
                  if (patch.trainDays) cfg.trainDays = patch.trainDays;
                  if (patch.longDays) cfg.longDays = patch.longDays;
                  if (patch.gentleDeload != null) cfg.gentleDeload = patch.gentleDeload;
                  if (patch.raceTaper != null) cfg.raceTaper = patch.raceTaper;
                  if (patch.raceDate) cfg.raceDate = patch.raceDate;
                  if (patch.wdDurMax != null) cfg.limits.wdDurMax = patch.wdDurMax;
                  if (patch.satDurMax != null) cfg.limits.satDurMax = patch.satDurMax;
                  if (patch.allowMicro != null) cfg.filters.allowMicro = patch.allowMicro;
                  if (patch.allowAbnormalCad != null) cfg.filters.allowAbnormalCad = patch.allowAbnormalCad;
                  syncCadenceSpecialtyLink();
                  saveState(); closeModal(); renderAll(); switchTab('planner');
                  toast('已将 AI 建议填入排课参数，请核对后点击「生成计划」', 'ok');
                });
              }
            }
          } catch (err) {
            if (prevBox) prevBox.innerHTML = `<div class="text-xs text-[#E74C3C]">解析失败：${esc(err.message)}</div>`;
          }
        }
      }
    ]);
  };
  ['btn-empty-ai-onboard', 'btn-planner-ai-onboard'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', openAiOnboardingModal);
  });
}

// Fixed cfg-start-date: never mutate input.value while editing; align to Monday on blur with clear hint
const _cfgStartEl = document.getElementById('cfg-start-date');
if (_cfgStartEl) {
  const _cfgStartHint = document.getElementById('cfg-start-date-hint');
  const updateStartHint = (val) => {
    if (!_cfgStartHint) return;
    if (!val || !isValidIsoDate(val)) { _cfgStartHint.classList.add('hidden'); return; }
    const mon = mondayOfDateStr(val);
    if (mon !== val) {
      _cfgStartHint.textContent = `离开输入框后将自动对齐至周一：${mon}`;
      _cfgStartHint.classList.remove('hidden');
    } else {
      _cfgStartHint.classList.add('hidden');
    }
  };
  _cfgStartEl.addEventListener('change', () => {
    const v = (_cfgStartEl.value || '').trim();
    if (!v || !isValidIsoDate(v)) return;
    const yr = Number(v.slice(0, 4));
    if (yr < 2020 || yr > 2035) return;
    STATE.planConfig.startDate = mondayOfDateStr(v);
    saveState();
    updateStartHint(v);
  });
  _cfgStartEl.addEventListener('blur', () => {
    const v = (_cfgStartEl.value || '').trim();
    if (!v || !isValidIsoDate(v)) return;
    const yr = Number(v.slice(0, 4));
    if (yr < 2020 || yr > 2035) return;
    const mon = mondayOfDateStr(v);
    STATE.planConfig.startDate = mon;
    if (mon !== v) {
      _cfgStartEl.value = mon;
      toast(`计划起始日已自动对齐至该周周一 (${mon})`, 'info');
    }
    if (_cfgStartHint) _cfgStartHint.classList.add('hidden');
    saveState();
  });
}
bindAutoSave('cfg-nextwk-archery-win', v => { STATE.planConfig.detectArcheryWindow = !!v; });
bindAutoSave('cfg-weeks', v => STATE.planConfig.weeks = v, false, [4, 24]);
function getGoalLabel(cfg) {
  const mMap = { maintain: '维持', build: '增长', breakthrough: '突破', specialty: '专项' };
  const sMap = { cadence: '踏频', climb: '爬坡', endurance: '耐力', tt: '计时赛' };
  if (cfg.goalMode === 'specialty') return `专项 · ${sMap[cfg.specialtyType] || '爬坡'}`;
  return mMap[cfg.goalMode] || '增长';
}

function syncCadenceSpecialtyLink() {
  const cfg = STATE.planConfig;
  const needCad = (cfg.goalMode === 'specialty' && cfg.specialtyType === 'cadence');
  if (needCad) {
    if (!cfg.filters.allowAbnormalCad) {
      cfg._savedCadFilter = false;
      cfg.filters.allowAbnormalCad = true;
      toast('踏频专项已自动联动开启高/低踏频课程开关', 'info');
    }
  } else if (cfg._savedCadFilter !== null && cfg._savedCadFilter !== undefined) {
    cfg.filters.allowAbnormalCad = cfg._savedCadFilter;
    cfg._savedCadFilter = null;
    toast('已退出踏频专项，恢复原有高/低踏频过滤设置', 'info');
  }
}

bindAutoSave('cfg-goal-mode', v => { STATE.planConfig.goalMode = v; syncCadenceSpecialtyLink(); }, true);
bindAutoSave('cfg-specialty-type', v => { STATE.planConfig.specialtyType = v; syncCadenceSpecialtyLink(); }, true);
bindAutoSave('cfg-alt-sat', v => STATE.planConfig.altSat = v);
bindAutoSave('cfg-deload-lock', v => STATE.planConfig.deloadLock = v);
bindAutoSave('cfg-gentle-deload', v => STATE.planConfig.gentleDeload = v);
bindAutoSave('cfg-race-taper', v => { STATE.planConfig.raceTaper = v; }, true);
bindAutoSave('cfg-race-date', v => { STATE.planConfig.raceDate = v || ''; });
bindAutoSave('cfg-hi-pref', v => STATE.planConfig.hiPref = v, true);

function pushUndoSnapshot(wk) {
  if (!STATE.undoByWeek) STATE.undoByWeek = {};
  const stack = STATE.undoByWeek[wk.weekNum] || [];
  stack.push(JSON.stringify(wk.days));
  if (stack.length > 15) stack.shift();
  STATE.undoByWeek[wk.weekNum] = stack;
}

const prioTrimBtn = document.getElementById('btn-adj-prio-trim');
if (prioTrimBtn) {
  prioTrimBtn.addEventListener('click', () => {
    const wk = getActiveWeek();
    if (!wk || wk.locked) return;
    pushUndoSnapshot(wk);
    const dropped = dropLowestPrioritySessions(wk, 1);
    if (dropped.length) {
      saveState(); renderAll();
      toast(`已按优先级阶梯（保 HI/长骑）裁减 ${DAY_NAMES[dropped[0]]} 轻松课`, 'ok');
    } else {
      toast('本周无可裁减的恢复/轻松日（HI 与长骑受保护）', 'info');
    }
  });
}
document.getElementById('btn-adj-undo').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk || wk.locked) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  const stack = (STATE.undoByWeek && STATE.undoByWeek[wk.weekNum]) || [];
  if (!stack.length) { toast('本周暂无可撤销的操作', 'info'); return; }
  wk.days = JSON.parse(stack.pop());
  saveState(); renderAll(); toast('已撤销上一步微调', 'ok');
});
document.getElementById('btn-adj-reset-week').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk || wk.locked) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  if (!wk.originalDays) { toast('未找到本周初始快照', 'warn'); return; }
  openModal(`恢复第 ${wk.weekNum} 周初始课表`, '<p class="text-xs text-slate-300">将撤销本周所有的换课、跳课、顺延与组数/Z2 微调，恢复为生成时的原始排课。</p>', [
    { label: '取消' },
    { label: '确认恢复', cls: 'px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white', onClick: () => {
      if (wk.locked) return;
      pushUndoSnapshot(wk);
      wk.days = JSON.parse(JSON.stringify(wk.originalDays));
      saveState(); renderAll(); toast(`已恢复第 ${wk.weekNum} 周初始课表`, 'ok');
    }}
  ]);
});

bindAutoSave('lim-wd-dur-en', v => STATE.planConfig.limits.wdDurEn = v);
bindAutoSave('lim-wd-dur-max', v => STATE.planConfig.limits.wdDurMax = v, false, [30, 180]);
bindAutoSave('lim-wd-tss-en', v => STATE.planConfig.limits.wdTssEn = v);
bindAutoSave('lim-wd-tss-min', v => STATE.planConfig.limits.wdTssMin = v, false, [20, 150]);
bindAutoSave('lim-wd-tss-max', v => STATE.planConfig.limits.wdTssMax = v, false, [40, 200]);
bindAutoSave('lim-sat-dur-en', v => STATE.planConfig.limits.satDurEn = v);
bindAutoSave('lim-sat-dur-min', v => STATE.planConfig.limits.satDurMin = v, false, [60, 300]);
bindAutoSave('lim-sat-dur-max', v => STATE.planConfig.limits.satDurMax = v, false, [90, 360]);
bindAutoSave('lim-wk-tss-en', v => STATE.planConfig.limits.wkTssEn = v);
bindAutoSave('lim-wk-tss-min', v => STATE.planConfig.limits.wkTssMin = v, false, [150, 700]);
bindAutoSave('lim-wk-tss-max', v => STATE.planConfig.limits.wkTssMax = v, false, [200, 900]);

bindAutoSave('flt-micro', v => STATE.planConfig.filters.allowMicro = v, true);
bindAutoSave('flt-cadence', v => STATE.planConfig.filters.allowAbnormalCad = v, true);
bindAutoSave('flt-power-mode', v => STATE.planConfig.filters.allowPowerMode = v, true);
bindAutoSave('flt-ftp-test', v => STATE.planConfig.filters.enableFtpTest = v, true);
bindAutoSave('flt-applied', v => STATE.planConfig.filters.allowApplied = v, true);

// Empty state CTA & View mode switcher & Prev/Next week
document.getElementById('btn-empty-goto-settings').addEventListener('click', () => switchTab('settings'));
document.getElementById('btn-empty-goto-planner').addEventListener('click', () => switchTab('planner'));
document.getElementById('btn-view-single').addEventListener('click', () => { STATE.workoutsViewMode = 'single'; saveState(); renderWorkoutsTab(); });
document.getElementById('btn-view-overview').addEventListener('click', () => { STATE.workoutsViewMode = 'overview'; saveState(); renderWorkoutsTab(); });
document.getElementById('btn-prev-week').addEventListener('click', () => {
  const idx = getActiveWeekIdx();
  if (idx <= 0) return;
  STATE.activeWeek = STATE.plan.weeks[idx - 1].weekNum; saveState(); renderAll();
});
document.getElementById('btn-next-week').addEventListener('click', () => {
  const idx = getActiveWeekIdx();
  if (idx < 0 || idx >= STATE.plan.weeks.length - 1) return;
  STATE.activeWeek = STATE.plan.weeks[idx + 1].weekNum; saveState(); renderAll();
});
document.getElementById('btn-clear-plan').addEventListener('click', () => {
  openModal('确认清空当前计划', '<p class="text-xs text-slate-300">将清空已生成的全部周课表，你的 FTP、Intervals.icu 凭证与课程池筛选设置会完整保留。</p>', [
    { label: '取消' },
    { label: '确认清空', cls: 'px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white', onClick: () => {
      STATE.plan = null; STATE.activeWeek = 1; STATE.selectedDayIdx = 0; saveState(); renderAll(); toast('已清空当前计划', 'info');
    }}
  ]);
});

// Buttons
const btnContRem = document.getElementById('btn-continue-from-remote');
if (btnContRem) btnContRem.addEventListener('click', openContinueFromRemoteModal);
const btnEmptyRem = document.getElementById('btn-empty-import-remote');
if (btnEmptyRem) btnEmptyRem.addEventListener('click', openContinueFromRemoteModal);
document.getElementById('btn-generate-plan').addEventListener('click', () => {
  const startInp = document.getElementById('cfg-start-date');
  if (startInp && startInp.value) STATE.planConfig.startDate = startInp.value;
  const userStart = STATE.planConfig.startDate;
  const lockedWks = (STATE.plan && STATE.plan.weeks) ? STATE.plan.weeks.filter(w => w.locked) : [];
  if (lockedWks.length) {
    const lastLk = lockedWks[lockedWks.length - 1];
    const nextContDate = addDays(lastLk.startDate, 7);
    const hasFutureGap = !!(userStart && userStart > nextContDate);
    const lkDesc = lockedWks.map(w => `W${w.weekNum}(${w.startDate.slice(5)})`).join('、');
    const modalMsg = hasFutureGap
      ? `<p class="text-xs text-slate-300">检测到你设定的起始日为 <strong>${esc(userStart)}</strong>，与当前已锁定的云端锚定周（<strong>${esc(lkDesc)}</strong>）之间存在间隔。请选择处理方式：</p>`
      : `<p class="text-xs text-slate-300">检测到已锁定的 Intervals 云端锚定周：<strong>${esc(lkDesc)}</strong>。直接重排会清空这些锁定周，请选择处理方式：</p>`;
    openModal('当前计划包含云端锁定周', modalMsg, [
      { label: '取消' },
      {
        label: hasFutureGap ? `保留锁定周，从 ${userStart} 起排后续周（中间留空）` : `保留锁定周，从 ${nextContDate} 续排后续周`,
        cls: hasFutureGap ? 'px-3.5 py-1.5 rounded-lg bg-garmin-card2 hover:bg-slate-700 border border-garmin-border text-xs font-semibold text-slate-200' : 'px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white',
        onClick: () => {
          const contDt = hasFutureGap ? userStart : nextContDate;
          continuePlanFromRemote({
            anchorWeekNum: lastLk.weekNum,
            totalWeeks: STATE.planConfig.weeks,
            continueStartDate: contDt,
            keepLockedWeeks: hasFutureGap ? lockedWks : null,
            persist: true
          });
          if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
      renderAll(); switchTab('workouts');
          toast(`已保留锁定周，并从 ${contDt} 起排 W${lastLk.weekNum + 1}–W${STATE.planConfig.weeks}！`, 'ok');
        }
      },
      {
        label: hasFutureGap ? `按 ${userStart} 开启全新周期（清空旧锁定周）` : `清空锁定周，按 ${userStart} 完全重排`,
        cls: hasFutureGap ? 'px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white' : 'px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white',
        onClick: () => {
          generateFullPlan(); renderAll(); switchTab('workouts');
          toast(`已按 ${userStart} 生成全新 ${STATE.planConfig.weeks} 周计划！`, 'ok');
        }
      }
    ]);
    return;
  }
  if (STATE.plan && Array.isArray(STATE.plan.weeks) && STATE.plan.weeks.length) {
    openModal(
      '确认重新生成训练计划',
      `<p class="text-xs text-slate-300">当前已存在 <strong>${STATE.plan.weeks.length} 周</strong> 训练计划。重新生成将<strong>覆盖当前计划、所有手工微调与撤销栈</strong>，是否继续？</p>`,
      [
        { label: '取消' },
        {
          label: '确认覆盖并重新生成',
          cls: 'px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white',
          onClick: () => {
            generateFullPlan(); renderAll(); switchTab('workouts');
            toast(`已使用本地确定性引擎生成 ${STATE.planConfig.weeks} 周计划！`, 'ok');
          }
        }
      ]
    );
    return;
  }
  generateFullPlan(); renderAll(); switchTab('workouts');
  toast(`已使用本地确定性引擎生成 ${STATE.planConfig.weeks} 周计划！`, 'ok');
});
// v0.1.9.6: Detect safe archery windows inside a planned week without impairing recovery or cycling capacity
function findSafeArcheryWindows(weekPlan, prod, flt, todayStr) {
  if (!weekPlan || !Array.isArray(weekPlan.days)) return { blockedReason: '暂无可评估的周计划', windows: [], summary: '' };
  const injEval = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, todayStr);
  if (injEval.level === 'red' || injEval.stickyRed) {
    return { blockedReason: `当前处于伤病/红灯保护（${injEval.label}），本周不建议安排射箭训练。`, windows: [], summary: '无安全窗口（红灯保护中）' };
  }
  if (injEval.code === 'joint' && injEval.site === 'neck_shoulder') {
    return { blockedReason: '当前存在颈肩/上背不适，射箭拉弓等长负荷会加重症状，本周暂停射箭。', windows: [], summary: '无安全窗口（颈肩不适）' };
  }
  if (prod && (prod.rCode === 'critical_rest' || (prod.readiness != null && prod.readiness < 55) || (prod.acwr != null && prod.acwr > 1.35))) {
    return { blockedReason: `综合准备度偏低（${prod.readiness ?? '--'}/100，ACWR ${prod.acwr ?? '--'}），本周优先恢复，不建议额外叠加射箭负荷。`, windows: [], summary: '无安全窗口（准备度偏低）' };
  }
  const days = weekPlan.days;
  const windows = [];
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const prev = i > 0 ? days[i - 1] : null;
    const next = i < days.length - 1 ? days[i + 1] : null;
    const w = (d.workoutId && !d.skipped) ? CATALOG_BY_ID[d.workoutId] : null;
    const dm = w ? calcMetricsFromSegments(getEffectiveSegments(w, flt, d.mod || {})).durationMin : 0;
    const isRampProtected = !!(d._returnRamp || d._returnRampPending || d._returnRampHold);
    const isHardDay = d.role === 'HI' || d.role === 'LONG';
    const isRest = !w || d.skipped || d.role === 'REST';
    const isEasy = !isHardDay && !isRest && dm <= 60;
    const beforeHard = !!(next && (next.role === 'HI' || next.role === 'LONG') && next.workoutId && !next.skipped);
    const afterLong = !!(prev && prev.role === 'LONG' && prev.workoutId && !prev.skipped);
    if (isRampProtected) {
      windows.push({ dayIdx: i, date: d.date, level: 'avoid', label: '返训保护', reason: '返训过渡/暂缓期，暂停射箭以免额外疲劳或加重伤痛' });
    } else if (isHardDay) {
      windows.push({ dayIdx: i, date: d.date, level: 'avoid', label: '避免', reason: d.role === 'LONG' ? '长骑日，能量与核心消耗大' : '高强日，避免叠加肩背/中枢疲劳' });
    } else if (afterLong) {
      windows.push({ dayIdx: i, date: d.date, level: 'avoid', label: '恢复优先', reason: '长骑次日，优先下肢与全身恢复' });
    } else if (isRest && !beforeHard) {
      windows.push({ dayIdx: i, date: d.date, level: 'best', label: '推荐窗口', reason: '休息日且次日无高强/长骑（建议轻/常规磅数 ≤48 箭）' });
    } else if (isEasy && !beforeHard) {
      windows.push({ dayIdx: i, date: d.date, level: 'good', label: '可行窗口', reason: `轻松骑行日(${dm}m)且次日非核心课（建议错开时段 ≤36 箭）` });
    } else if (beforeHard) {
      windows.push({ dayIdx: i, date: d.date, level: 'caution', label: '谨慎', reason: `次日为${next.role === 'LONG' ? '长骑' : '高强'}，仅建议技术轻练 ≤24 箭` });
    } else {
      windows.push({ dayIdx: i, date: d.date, level: 'caution', label: '谨慎', reason: '当日骑行时长偏长，留意肩背疲劳' });
    }
  }
  const best = windows.filter(x => x.level === 'best' || x.level === 'good');
  const summary = best.length
    ? `识别到 ${best.length} 个安全射箭窗口：${best.map(x => `${DAY_NAMES[x.dayIdx]}(${x.date.slice(5)})`).join('、')}`
    : '本周课表紧凑，暂无无干扰的理想射箭窗口（仅建议极轻技术练习或休整）';
  return { blockedReason: null, windows, summary };
}

document.getElementById('btn-sunday-refresh').addEventListener('click', () => {
  if (!STATE.plan || !STATE.plan.weeks.length) return;
  const curIdx = getActiveWeekIdx();
  const curWk = STATE.plan.weeks[curIdx];
  if (!curWk) return;
  if (curIdx >= STATE.plan.weeks.length - 1) {
    toast('当前已是计划最后一周，没有可刷新的次周', 'info');
    return;
  }
  const nextIdx = curIdx + 1;
  const oldNextWk = STATE.plan.weeks[nextIdx];
  if (!oldNextWk) return;
  if (oldNextWk.locked) { toast('目标次周为云端锁定周，无需刷新', 'info'); return; }
  const todayRefStr = localDateStr(new Date());
  const nextWkEnd = addDays(oldNextWk.startDate, 6);
  if (nextWkEnd < todayRefStr) {
    toast(`第 ${oldNextWk.weekNum} 周（${oldNextWk.startDate.slice(5)} ~ ${nextWkEnd.slice(5)}）已过去，无需刷新为次周`, 'warn');
    return;
  }
  const nextW = oldNextWk.weekNum;
  const flt = STATE.planConfig.filters;
  const prod = computeProductiveState();

  // Compute current week actual TSS adherence from synced Intervals activities
  const wkEnd = addDays(curWk.startDate, 6);
  const wkActs = STATE.activities.filter(a => {
    const dt = (a.start_date_local || '').slice(0, 10);
    return dt >= curWk.startDate && dt <= wkEnd && isRideType(a.type);
  });
  const crossTssS = (STATE.weeklyCrossByWeek[curWk.weekNum] || []).filter(c => c.checked).reduce((a, c) => a + c.stackedTss, 0);
  const actTss = Math.round(wkActs.reduce((acc, a) => acc + (a.icu_training_load || 0), 0)) + crossTssS;
  const fullPlanTss = getWeekSummary(curWk, flt).sumTss;
  const elapsedPlanTss = (todayRefStr >= curWk.startDate && todayRefStr < wkEnd)
    ? curWk.days.reduce((s, d) => {
        if (d.date > todayRefStr || !d.workoutId || d.skipped || !CATALOG_BY_ID[d.workoutId]) return s;
        return s + calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, d.mod || {})).tss;
      }, 0)
    : fullPlanTss;
  const planTss = elapsedPlanTss > 0 ? elapsedPlanTss : fullPlanTss;
  const adherence = ((wkActs.length || crossTssS > 0) && planTss > 0) ? Math.round((actTss / planTss) * 100) : null;
  // v17.1: Execution quality feedback (M4 score + aerobic decoupling) & cross-week Sunday-HI 48h check
  const execScores = wkActs.map(a => computeExecutionScore(a, STATE.plan, STATE.remotePlannedEvents)).filter(Boolean).map(x => x.score);
  const avgExecScore = execScores.length ? Math.round(execScores.reduce((s, v) => s + v, 0) / execScores.length) : null;
  const decVals = wkActs.map(a => a.decoupling).filter(v => typeof v === 'number' && Math.abs(v) < 30);
  const avgDecoupling = decVals.length ? +(decVals.reduce((s, v) => s + v, 0) / decVals.length).toFixed(1) : null;
  const sunDay = curWk.days[6];
  const sunDate = sunDay ? sunDay.date : wkEnd;
  const sunActHard = wkActs.some(a => (a.start_date_local || '').slice(0, 10) === sunDate && (Number(a.icu_intensity || 0) >= 85 || Number(a.icu_training_load || 0) >= 70));
  const prevSundayHard = !!(sunActHard || (sunDay && sunDay.role === 'HI' && sunDay.workoutId && !sunDay.skipped));

  const recentIds = new Set(curWk.days.map(d => d.workoutId).filter(Boolean));
  const pool = getFilteredPool(flt);
  const origCfgStart = STATE.planConfig.startDate;
  STATE.planConfig.startDate = STATE.plan.cycleStartDate || addDays(oldNextWk.startDate, -(nextW - 1) * 7);
  let rebuilt;
  try {
    rebuilt = buildWeekPlan(nextW, pool, prod, recentIds, { adherence, avgExecScore, avgDecoupling, prevSundayHard, applyLiveState: true });
  } finally {
    STATE.planConfig.startDate = origCfgStart;
  }
  const newNextWk = rebuilt.week;
  const archWinInfo = findSafeArcheryWindows(newNextWk, prod, flt, todayRefStr);
  const showArchWinInit = !!STATE.planConfig.detectArcheryWindow;

  const oldSum = getWeekSummary(oldNextWk, flt);
  const newSum = getWeekSummary(newNextWk, flt);
  const rowsHtml = newNextWk.days.map((nd, i) => {
    const od = oldNextWk.days[i];
    const ow = od.workoutId && !od.skipped ? CATALOG_BY_ID[od.workoutId] : null;
    const nw = nd.workoutId && !nd.skipped ? CATALOG_BY_ID[nd.workoutId] : null;
    const om = ow ? calcMetricsFromSegments(getEffectiveSegments(ow, flt, od.mod)) : { durationMin: 0, tss: 0 };
    const nm = nw ? calcMetricsFromSegments(getEffectiveSegments(nw, flt, nd.mod)) : { durationMin: 0, tss: 0 };
    const changed = (od.workoutId !== nd.workoutId) || (od.mod?.stretchBand !== nd.mod?.stretchBand) || (od.mod?.z2DeltaMin !== nd.mod?.z2DeltaMin);
    const aw = archWinInfo.windows[i];
    const awBadge = aw ? (aw.level === 'best' ? '<span class="pill bg-emerald-500/20 text-emerald-300">🏹 推荐</span>' : aw.level === 'good' ? '<span class="pill bg-sky-500/20 text-sky-300">🏹 可行</span>' : aw.level === 'caution' ? '<span class="pill bg-amber-500/15 text-amber-300">谨慎</span>' : '<span class="text-slate-500">避开</span>') : '<span class="text-slate-500">—</span>';
    return `<tr class="border-t border-garmin-border/60 ${changed ? 'bg-sky-500/10' : ''}">
      <td class="py-1.5 pr-2 font-mono text-slate-300 whitespace-nowrap">${DAY_NAMES[i]} <span class="text-slate-500">${nd.date.slice(5)}</span></td>
      <td class="py-1.5 pr-2 text-slate-400">${ow ? `${esc(ow.n)} <span class="font-mono">(${om.tss})</span>` : '休息'}</td>
      <td class="py-1.5 pr-2 font-medium ${changed ? 'text-sky-300' : 'text-slate-300'}">${nw ? `${esc(nw.n)} <span class="font-mono">(${nm.tss})</span>` : '休息'}</td>
      <td class="py-1.5 text-right whitespace-nowrap modal-arch-col ${showArchWinInit ? '' : 'hidden'}" title="${esc(aw ? aw.reason : '')}">${awBadge}</td>
    </tr>`;
  }).join('');

  const previewBody = `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
      <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-[10px] text-slate-400">CTL / ATL / TSB</div><div class="font-mono font-bold text-white">${prod.ctl}/${prod.atl}/${prod.tsb}</div></div>
      <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-[10px] text-slate-400">综合准备度</div><div class="font-mono font-bold ${prod.readiness>=70?'text-emerald-400':prod.readiness>=55?'text-amber-400':'text-rose-400'}">${prod.readiness} / 100</div></div>
      <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-[10px] text-slate-400">本周达成 / 执行 / 解耦</div><div class="font-mono font-bold text-sky-400">${adherence !== null ? adherence + '%' : '--'} · ${avgExecScore !== null ? avgExecScore + '分' : '--'} · ${avgDecoupling !== null ? avgDecoupling + '%' : '--'}</div></div>
      <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-[10px] text-slate-400">次周总 TSS</div><div class="font-mono font-bold text-amber-300">${oldSum.sumTss} → ${newSum.sumTss}</div></div>
    </div>
    <div class="text-xs text-slate-300 bg-[#0d131d] border border-garmin-border rounded-lg p-2.5">${esc(newNextWk.focusText)}</div>
    <div class="bg-[#0d131d] border border-purple-500/35 rounded-lg p-2.5 space-y-1.5 text-xs">
      <label class="inline-flex items-center gap-2 cursor-pointer text-purple-200 font-semibold">
        <input type="checkbox" id="modal-archery-win-chk" class="w-4 h-4 accent-purple-500" ${showArchWinInit ? 'checked' : ''}>
        <span>识别次周安全射箭窗口（不影响恢复与骑行能力）</span>
      </label>
      <div id="modal-archery-win-summary" class="${showArchWinInit ? '' : 'hidden'} text-[11px] ${archWinInfo.blockedReason ? 'text-amber-300' : 'text-emerald-300'} leading-relaxed">${esc(archWinInfo.blockedReason || archWinInfo.summary)}</div>
    </div>
    <div class="overflow-x-auto">
      <table class="w-full text-left text-[11px]">
        <thead><tr class="text-slate-400"><th class="pb-1.5 whitespace-nowrap">日期</th><th class="pb-1.5">原第 ${nextW} 周课表</th><th class="pb-1.5">刷新后第 ${nextW} 周建议</th><th class="pb-1.5 text-right whitespace-nowrap modal-arch-col ${showArchWinInit ? '' : 'hidden'}">射箭窗口</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;

  openModal(`周日滚动刷新预览 · 第 ${nextW} 周（${oldNextWk.startDate.slice(5)} ~ ${nextWkEnd.slice(5)}）`, previewBody, [
    { label: '取消' },
    {
      label: '确认应用刷新',
      cls: 'px-4 py-1.5 rounded-lg bg-garmin-blue hover:bg-sky-600 text-xs font-semibold text-white',
      onClick: () => {
        pushUndoSnapshot(oldNextWk);
        STATE.plan.weeks[nextIdx] = newNextWk;
        STATE.activeWeek = nextW;
        saveState(); renderAll();
        toast(`已应用第 ${nextW} 周（次周）刷新方案，可随时在微调页撤销`, 'ok');
      }
    }
  ]);
  const mArchChk = document.getElementById('modal-archery-win-chk');
  if (mArchChk) {
    mArchChk.addEventListener('change', () => {
      const on = !!mArchChk.checked;
      STATE.planConfig.detectArcheryWindow = on;
      const pChk = document.getElementById('cfg-nextwk-archery-win');
      if (pChk) pChk.checked = on;
      saveState();
      const sEl = document.getElementById('modal-archery-win-summary');
      if (sEl) sEl.classList.toggle('hidden', !on);
      document.querySelectorAll('.modal-arch-col').forEach(el => el.classList.toggle('hidden', !on));
    });
  }
});
document.getElementById('btn-sync-top').addEventListener('click', syncIntervalsData);
const mobSyncBtn = document.getElementById('btn-sync-mobile');
if (mobSyncBtn) mobSyncBtn.addEventListener('click', syncIntervalsData);
document.getElementById('btn-test-icu').addEventListener('click', syncIntervalsData);
document.getElementById('btn-fetch-streams').addEventListener('click', fetchSelectedStreams);
document.getElementById('hist-type-filter').addEventListener('change', renderHistoryTab);

document.getElementById('btn-push-week').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  pushEventsToIntervals(wk.days, wk.startDate);
});

