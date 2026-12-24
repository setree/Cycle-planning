// ==================== 7. RENDERING: TAB 1 (WORKOUTS) ====================
// 4-1: 8-entry graded sport science evidence bank (offline, zero-LLM)
const EVIDENCE_BANK = {
  tid:         { grade: 'A', topic: '强度分布', plain: '大部分时间要真的轻松，高强日才能练出有效质量', ref: 'Seiler & Kjerland 2006' },
  threshold:   { grade: 'C', topic: '阈值甜区', plain: '先拉长甜区/阈值的有效持续时间，再逐步提高难度', ref: 'Seiler 2010' },
  vo2_long:    { grade: 'A', topic: '长间歇',   plain: '3–8 分钟高强间歇对抬升最大摄氧量天花板最有效', ref: 'Helgerud 2007' },
  vo2_short:   { grade: 'B', topic: '短间歇',   plain: '30/15 等短间歇更易在可控疲劳下堆够高强累计时间', ref: 'Rønnestad 2015' },
  progression: { grade: 'C', topic: '周期进阶', plain: '每周稳步微调负荷，每 3–4 周安排减量周完成超量恢复', ref: 'Issurin 2010' },
  taper:       { grade: 'A', topic: '赛前减量', plain: '赛前 1–2 周减量 40–60%，但必须保留短促高强神经唤醒', ref: 'Bosquet 2007' },
  recovery:    { grade: 'B', topic: '恢复优先', plain: '优先保证 7–9 小时睡眠；疲劳时先降强度而非先砍轻松有氧', ref: 'Walsh 2021' },
  fueling:     { grade: 'A', topic: '碳水补给', plain: '按时长×强度二维补碳：45–75m 15–30g/h，75–150m 45–65g/h，>150m 55–90g/h（>60g/h 需 1:0.8 双源）', ref: 'Jeukendrup 2014' }
};
function getCarbMatrixPerHr(durationMin, zone = 'Z3') {
  const z = ['Z2', 'Z3', 'Z4', 'Z5+'].includes(zone) ? zone : 'Z3';
  if (durationMin < 45) return 0;
  if (durationMin <= 75) return { Z2: 15, Z3: 25, Z4: 30, 'Z5+': 30 }[z];
  if (durationMin <= 150) return { Z2: 45, Z3: 60, Z4: 65, 'Z5+': 65 }[z];
  return { Z2: 55, Z3: 70, Z4: 85, 'Z5+': 90 }[z];
}
const FUEL_ZONE_IF_BOUNDS = { z3Min: 0.76, z4Min: 0.91, z5Min: 1.05 };
function inferZoneFromIf(ifVal) {
  const v = +ifVal || 0.75;
  return v > FUEL_ZONE_IF_BOUNDS.z5Min ? 'Z5+' : (v >= FUEL_ZONE_IF_BOUNDS.z4Min ? 'Z4' : (v >= FUEL_ZONE_IF_BOUNDS.z3Min ? 'Z3' : 'Z2'));
}
function evidenceCards(goalMode, isLong = false) {
  const keys = goalMode === 'maintain' ? ['tid', 'recovery', 'progression']
    : goalMode === 'breakthrough' ? ['vo2_long', 'vo2_short', 'progression', 'recovery']
    : ['tid', 'threshold', 'progression'];
  if (isLong && !keys.includes('fueling')) keys.push('fueling');
  return keys.slice(0, 4).map(k => EVIDENCE_BANK[k]).filter(Boolean);
}
function fuelNote(w, met, role = '') {
  const min = (met && met.durationMin) || w.realDm || w.dm || 0;
  if (min < 90) return '';
  const z = inferZoneFromIf(met && met.ifVal);
  const cHr = getCarbMatrixPerHr(min, z);
  const totalC = Math.round((min / 60) * cHr);
  const dualHint = cHr > 60 ? '（>60g/h 需 1:0.8 双源碳水）' : '';
  const paceHint = role === 'LONG' ? '，建议每 25–30 分钟定时补给一次' : '';
  return `本场约 ${min} 分钟（${z}）：骑行中碳水目标 ${cHr} g/h（合计约 ${totalC} g${dualHint}${paceHint}），出发前 1–2 小时补充 1–1.5 g/kg 碳水。`;
}

function getRehabMicroPrescription(sel, wk) {
  const crossArr = (wk && STATE.weeklyCrossByWeek && STATE.weeklyCrossByWeek[wk.weekNum]) ? STATE.weeklyCrossByWeek[wk.weekNum].filter(c => c.checked) : [];
  const hasArcheryNear = crossArr.some(c => c.dayIdx === sel.dayIdx || c.dayIdx === sel.dayIdx - 1);
  if (hasArcheryNear) {
    return {
      t: '🩺 射箭+骑行康复微处方（10分钟）',
      b: '1) 弹力带肩袖外旋激活 2×15（稳定肩胛）；2) 胸小肌门框拉伸每侧 30s×2；3) 前臂屈肌离心松解 + 胸椎开合旋转 2×8（对冲拉弓不对称等长负荷）。'
    };
  }
  if (!sel.workoutId || sel.skipped) {
    return {
      t: '🩺 休息日康复微处方（10分钟）',
      b: '1) 90/90 髋关节流动性 2×60s；2) 髂腰肌弓步拉伸每侧 30s×2；3) 臀中肌蚌式开合 2×15；4) 胸椎泡沫轴伸展 2×10（缓解骑行长期屈髋与圆肩）。'
    };
  }
  if (sel.role === 'LONG' || sel.role === 'HI') {
    return {
      t: '🩺 高强/长骑后恢复微处方（10分钟）',
      b: '1) 股四头肌与髂胫束轻滚轴各 60s（避开膝盖骨）；2) 单腿臀桥激活 2×12；3) 小腿腓肠肌/比目鱼肌台阶拉伸 30s×2；4) 仰卧抱膝腰椎减压 60s。'
    };
  }
  return null;
}

function getCoachNotes(w, metrics, ftp) {
  const goalMap = {
    SST: `在 85–95% FTP 甜区积累高性价比有氧与乳酸阈值耐力（主项有效做功 ${metrics.workHiMin} 分钟），在可控疲劳下推动 FTP 上升。`,
    THRD: `贴近当前阈值（${Math.round(ftp*0.95)}–${ftp}W）持续巡航，拉长 TTE 持续时间并提升乳酸清除效率。`,
    APP_FTP: `阶梯式 FTP 专项追踪课，重点守住最后一组功率不掉速（课后自动核算 HOLD 维持率）。`,
    VO2MAX: `刺激最大摄氧量天花板，拉开有氧上限；保持前几组克制，把最后两组质量顶满。`,
    OVER_UNDER: `在阈值上下反复穿梭，训练高乳酸环境下的边骑边代谢能力，为户外拉扯打基础。`,
    OUTDOOR_55KM: `对标你的 55km 实测路骑画像，通过多组甜区+阈值组合模拟真实巡航与加速，控制 VI 在 1.08–1.12。`,
    BASE: `纯有氧耐力底座构建（60–65% FTP），强化毛细血管密度与脂肪氧化，抑制长途后半程心率解耦。`,
    ENDURANCE: `长距离耐力与补给演练，全程保持稳定踩踏与低心率漂移。`,
    RECOVERY: `低负荷活性恢复，严格限制功率 ≤60% FTP，促进下肢血流排酸。`
  };
  const goal = goalMap[w.p] || `按结构化 %FTP 分段完成 ${metrics.durationMin} 分钟训练，预计产生 ${metrics.tss} TSS。`;
  const focus = w.cm === 'POWER'
    ? '本课需关闭骑行台 ERG 模式，提前切好齿比；主项专注踩踏发力与姿态稳定。'
    : '保持上肢放松、核心稳定；遵循分段踏频范围（±5 rpm），避免前半程过度发力导致后程崩盘。';
  const zEst = inferZoneFromIf(metrics && metrics.ifVal);
  const cHr = getCarbMatrixPerHr(metrics.durationMin, zEst);
  const fuel = cHr >= 45
    ? `本场 ${metrics.durationMin}m (${zEst})：课前 1.5h 补充碳水，骑行中目标 ${cHr}g/h 碳水${cHr > 60 ? '（建议 1:0.8 双源）' : ''} + 500–800ml/h 电解质水，每 20–30 分钟定时补给。`
    : (cHr > 0 ? `本场 ${metrics.durationMin}m (${zEst})：课中按 ${cHr}g/h 轻量补碳（约 1 瓶淡碳水/电解质水或半支胶），保证后半程控瓦质量。` : '短时低强度课：正常补水/电解质即可，无需额外高糖补给。');
  const rec = metrics.tss >= 90
    ? '课后 30 分钟内按 3:1 补充碳水与蛋白，拉伸股四头肌/髂腰肌，今晚确保 ≥7.5h 睡眠。'
    : '完成冷身后再下车，轻量拉伸下肢并补充水分，观察明日静息心率与双腿体感。';
  return [
    { t: '🎯 训练目标', b: goal },
    { t: '⚡ 执行重点', b: focus },
    { t: '🍌 补给策略', b: fuel },
    { t: '🛌 课后恢复', b: rec }
  ];
}

function renderPowerSvg(segs, ftp, w = null) {
  const totalSec = segs.reduce((a, s) => a + s[1], 0) || 1;
  const maxP = Math.max(1.15, ...segs.map(s => s[4] === 'r' ? Math.max(s[2], s[3]) : 0.8));
  const W = 720, H = 150, padB = 24, padL = 36, chartW = W - padL - 10, chartH = H - padB - 12;
  let x = padL, bars = '';
  const colorFor = p => p < 0.56 ? '#484F58' : p < 0.76 ? '#00A8E8' : p < 0.88 ? '#2ECC71' : p < 0.96 ? '#F39C12' : '#E74C3C';
  const roleZh = { W: '热身', M: '主项', R: '恢复', C: '冷身' };
  const halfPct = Math.min(3, Math.max(1, Math.floor((7.5 / Math.max(100, ftp || 175)) * 100)));

  segs.forEach((s, idx) => {
    const bw = Math.max(2, (s[1] / totalSec) * chartW);
    const p1 = s[4] === 'r' ? s[2] : (s[4] === 'w' ? s[2] / Math.max(100, ftp) : 0.5);
    const p2 = s[4] === 'r' ? s[3] : p1;
    const h1 = (p1 / maxP) * chartH, h2 = (p2 / maxP) * chartH;
    const y1 = H - padB - h1, y2 = H - padB - h2, yb = H - padB;
    const col = colorFor((p1 + p2) / 2);
    const durStr = s[1] >= 60 ? (s[1] % 60 === 0 ? `${s[1] / 60}m` : `${Math.floor(s[1]/60)}m${s[1]%60}s`) : `${s[1]}s`;
    const rName = s[7] === 1 ? '恢复段' : (roleZh[s[6]] || '主项');
    let pwrTip = '自由骑行';
    if (s[4] === 'r') {
      const f = Math.round(s[2] * 100), t = Math.round(s[3] * 100);
      const isFtpTestStep = !!(w && w.p === 'FTP_TEST');
      const isFtpTestSustained = !!(isFtpTestStep && !/RAMP/i.test(w.id || '') && s[1] >= 300 && Math.max(s[2], s[3]) >= 0.90);
      const isAllOutSprint = !!((w && ['SPRINT','SPT','APP_SPRINT'].includes(w.p) && s[1] <= 45 && Math.max(s[2], s[3]) >= 1.35) || (s[1] <= 30 && Math.max(s[2], s[3]) >= 1.50));
      if (isFtpTestSustained) {
        pwrTip = `全力测试 (freeride · 不设上下限)`;
      } else if (f === t && isAllOutSprint) {
        pwrTip = `${f}% FTP (${Math.round(ftp*f/100)}W · 全力冲刺)`;
      } else if (f === t && isFtpTestStep) {
        pwrTip = `${f}% FTP (${Math.round(ftp*f/100)}W · 测试台阶)`;
      } else if (f === t) {
        const lo = Math.max(40, f - halfPct), hi = f + halfPct;
        pwrTip = `${lo}–${hi}% FTP (${Math.round(ftp*lo/100)}–${Math.round(ftp*hi/100)}W · 中值 ${Math.round(ftp*f/100)}W)`;
      } else {
        pwrTip = `斜坡 ${f}→${t}% FTP (${Math.round(ftp*f/100)}→${Math.round(ftp*t/100)}W)`;
      }
    } else if (s[4] === 'w') {
      pwrTip = `${Math.round(s[2])}W`;
    }
    const cadTip = s[5] ? `${s[5] - 5}–${s[5] + 5} rpm` : '自由踏频';
    bars += `<polygon class="svg-seg cursor-crosshair transition-opacity hover:opacity-100" data-title="${rName} · ${durStr}" data-pwr="${pwrTip}" data-cad="${cadTip}" points="${x.toFixed(1)},${yb} ${x.toFixed(1)},${y1.toFixed(1)} ${(x+bw).toFixed(1)},${y2.toFixed(1)} ${(x+bw).toFixed(1)},${yb}" fill="${col}" fill-opacity="0.82" stroke="#080b10" stroke-width="0.6"/>`;
    x += bw;
  });
  const ftpY = (H - padB - (1.0 / maxP) * chartH).toFixed(1);
  const midY = (H - padB - (0.65 / maxP) * chartH).toFixed(1);
  return `<div class="relative touch-none select-none"><svg viewBox="0 0 ${W} ${H}" class="w-full h-36">
    <line x1="${padL}" y1="${midY}" x2="${W-10}" y2="${midY}" stroke="#21262D" stroke-width="1" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${ftpY}" x2="${W-10}" y2="${ftpY}" stroke="#F39C12" stroke-width="1" stroke-dasharray="4,3"/>
    <text x="${padL-4}" y="${+ftpY+4}" text-anchor="end" font-size="10" fill="#F39C12" font-family="JetBrains Mono">FTP</text>
    ${bars}
    <line id="svg-crosshair" x1="0" y1="8" x2="0" y2="${H-padB}" stroke="#F3F4F6" stroke-width="1" stroke-dasharray="2,2" opacity="0"/>
    <line x1="${padL}" y1="${H-padB}" x2="${W-10}" y2="${H-padB}" stroke="#262E3A" stroke-width="1"/>
    <text x="${padL}" y="${H-6}" font-size="10" fill="#484F58" font-family="JetBrains Mono">0m</text>
    <text x="${W/2}" y="${H-6}" text-anchor="middle" font-size="10" fill="#484F58" font-family="JetBrains Mono">${Math.round(totalSec/120)}m</text>
    <text x="${W-10}" y="${H-6}" text-anchor="end" font-size="10" fill="#484F58" font-family="JetBrains Mono">${Math.round(totalSec/60)}m (${ftp}W)</text>
  </svg><div id="svg-seg-tooltip" class="hidden pointer-events-none absolute z-20 px-2.5 py-1.5 rounded bg-[#0B0E11] border border-[#262E3A] text-[11px] leading-snug text-[#F3F4F6] max-w-[calc(100%-8px)] whitespace-normal font-mono tabular-nums"></div></div>`;
}

function getWeekSummary(wk, flt) {
  let sumMin = 0, sumTss = 0, activeDays = 0;
  const dayBriefs = wk.days.map((d, idx) => {
    const w = d.workoutId ? CATALOG_BY_ID[d.workoutId] : null;
    if (w && !d.skipped) {
      const m = calcMetricsFromSegments(getEffectiveSegments(w, flt, d.mod));
      sumMin += m.durationMin; sumTss += m.tss; activeDays++;
      return { idx, date: d.date, role: d.role, name: w.n, dm: m.durationMin, tss: m.tss, skipped: false };
    }
    return { idx, date: d.date, role: d.role, name: d.skipped ? '已跳过' : '休息', dm: 0, tss: 0, skipped: d.skipped };
  });
  return { sumMin, sumTss, activeDays, dayBriefs };
}

function renderWorkoutsTab() {
  const emptyEl = document.getElementById('plan-empty-state');
  const activeEl = document.getElementById('plan-active-wrapper');
  if (!STATE.plan || !STATE.plan.weeks || !STATE.plan.weeks.length) {
    emptyEl.classList.remove('hidden');
    activeEl.classList.add('hidden');
    return;
  }
  emptyEl.classList.add('hidden');
  activeEl.classList.remove('hidden');

  const wk = getActiveWeek();
  if (!wk) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  STATE.activeWeek = wk.weekNum;
  const flt = STATE.planConfig.filters;
  const lim = STATE.planConfig.limits;
  const ftp = STATE.settings.ftp;

  // Toggle Single-Week vs All-Weeks Overview (Runyala-style)
  const isOverview = STATE.workoutsViewMode === 'overview';
  document.getElementById('all-weeks-overview').classList.toggle('hidden', !isOverview);
  document.getElementById('single-week-view').classList.toggle('hidden', isOverview);
  document.getElementById('btn-view-single').className = `px-2.5 py-1 rounded-md text-xs font-semibold transition ${!isOverview ? 'bg-garmin-blue text-white' : 'text-slate-400 hover:text-white'}`;
  document.getElementById('btn-view-overview').className = `px-2.5 py-1 rounded-md text-xs font-semibold transition ${isOverview ? 'bg-garmin-blue text-white' : 'text-slate-400 hover:text-white'}`;

  document.getElementById('plan-title-display').textContent = `${STATE.planConfig.weeks} 周骑行能力提升计划`;
  const pmaxCnt = (STATE.refFtpStats && STATE.refFtpStats.pmax5s)
    ? wk.days.filter(d => d.workoutId && !d.skipped && CATALOG_BY_ID[d.workoutId] && applyPmaxCapacityCap(getEffectiveSegments(CATALOG_BY_ID[d.workoutId], flt, { ...(d.mod || {}), disablePmaxCap: true }), ftp, STATE.refFtpStats.pmax5s).cappedCount > 0).length
    : 0;
  document.getElementById('plan-goal-badge').textContent = getGoalLabel(STATE.planConfig) + (pmaxCnt > 0 ? ` · Pmax封顶 ${pmaxCnt}堂` : '');
  document.getElementById('week-phase-badge').textContent = wk.phase;
  document.getElementById('week-deload-badge').classList.toggle('hidden', !wk.isDeload);
  const lkB = document.getElementById('week-locked-badge'); if (lkB) lkB.classList.toggle('hidden', !wk.locked);
  document.getElementById('week-shock-badge').classList.toggle('hidden', !wk.isShock);
  const todayFocusStr = localDateStr(new Date());
  const isCurWkFocus = (todayFocusStr >= wk.startDate && todayFocusStr <= addDays(wk.startDate, 6)) || wk.weekNum === 1;
  const liveProdNow = computeProductiveState();
  const liveSuffix = (isCurWkFocus && liveProdNow.hasRealData) ? ` · [实时体能：${liveProdNow.status} · 准备度 ${liveProdNow.readiness ?? '--'}]` : '';
  document.getElementById('week-focus-text').textContent = wk.focusText + liveSuffix + (STATE.plan.floorNote ? ` · ${STATE.plan.floorNote}` : '');
  // M5: 12 Independent Plan Invariants badge
  const invAudit = auditPlanInvariants(STATE.plan, STATE.planConfig);
  const invBtn = document.getElementById('plan-invariants-badge');
  if (invBtn) {
    invBtn.textContent = `不变量 ${invAudit.passed}/${invAudit.total}`;
    invBtn.className = `pill cursor-pointer ${invAudit.passed === invAudit.total ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25' : 'bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25'}`;
    invBtn.onclick = () => {
      const rows = invAudit.items.map(it => `<div class="flex items-center justify-between text-xs py-1.5 border-b border-garmin-border/60"><span class="text-slate-200">${it.name}</span><span class="font-mono ${it.ok ? 'text-emerald-400' : 'text-amber-300'}">${it.detail}</span></div>`).join('');
      const aiExplainArea = isLlmEnabled()
        ? `<div class="pt-2 space-y-2"><button type="button" id="btn-audit-ai-explain" class="px-3 py-1.5 rounded bg-[#1E252F] hover:bg-[#262E3A] border border-[#007CC3] text-xs font-semibold text-[#00A8E8] transition">AI 解释原因与调整建议</button><div id="audit-ai-box" class="hidden bg-[#0B0E11] border border-[#007CC3] rounded p-3 text-xs text-[#F3F4F6] leading-relaxed"></div></div>`
        : '';
      openModal(`计划独立不变量审计（${invAudit.passed}/${invAudit.total} 通过）`, `<div class="space-y-1">${rows}</div>${aiExplainArea}`, [{ label: '关闭' }]);
      const aiBtn = document.getElementById('btn-audit-ai-explain');
      if (aiBtn) {
        aiBtn.addEventListener('click', async () => {
          const box = document.getElementById('audit-ai-box');
          aiBtn.disabled = true;
          if (box) { box.classList.remove('hidden'); box.innerHTML = '<span class="text-[#8B949E]">AI 正在解读 12 项不变量审计明细...</span>'; }
          try {
            const reply = await callLlmCoach(
              `请用通俗中文解读当前计划的 12 项独立不变量审计结果（通过 ${invAudit.passed}/${invAudit.total}），重点解释未通过项的原因（若全部通过则简要点评关键安全约束亮点），并给出 1–3 条可直接执行的微调建议。`,
              { contextPacket: buildCoachContextPacket({ auditDetail: invAudit.items }) }
            );
            if (box) box.innerHTML = `${renderSafeMarkdown(reply)}<div class="text-[10px] text-[#8B949E] mt-1.5 pt-1 border-t border-[#262E3A]">免责声明：仅作排课规则解读，最终修改需手动确认。</div>`;
          } catch (err) {
            if (box) box.innerHTML = `<span class="text-[#E74C3C]">解读失败：${esc(err.message)}</span>`;
          } finally {
            aiBtn.disabled = false;
          }
        });
      }
    };
  }
  // Body Red-Flag selector sync (v17.0 + v0.1.9.3 Injury Management)
  const todayBfStr = localDateStr(new Date());
  const injEval = evaluateInjuryStatus(STATE.bodyStatus, STATE.injuryLog, todayBfStr);
  const curBf = injEval.code;
  const bfMeta = {
    ok: { cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50', hint: '身体信号正常，按计划执行' },
    doms: { cls: 'bg-sky-500/20 text-sky-300 border-sky-500/50', hint: '肌肉轻度酸痛：充分热身，关注后程体感' },
    joint: {
      cls: injEval.level === 'red' ? 'bg-rose-500/25 text-rose-300 border-rose-500/55' : (injEval.level === 'green' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50' : 'bg-amber-500/25 text-amber-300 border-amber-500/50'),
      hint: injEval.level === 'red' ? (injEval.stickyRed ? '伤痛红灯持续：建议停练休整（待确认）' : '伤痛红灯：建议拦截今日全部课表，待确认') : (injEval.level === 'green' ? '轻度不适：观察热身响应，不强制取消常规课' : (injEval.pendingDetail ? '请选择部位/严重度以完成伤痛评估' : '伤痛黄灯：建议拦截今日高强/长骑，待确认'))
    },
    neck_up: { cls: 'bg-amber-500/20 text-amber-200 border-amber-500/45', hint: '颈部以上轻症：建议今日降为轻松 Z1/Z2，待确认' },
    neck_down: { cls: 'bg-rose-500/25 text-rose-300 border-rose-500/55', hint: '医学红线（颈下/发烧）：严禁训练，建议拦截今日课表（待确认）' }
  };
  document.querySelectorAll('#body-flag-group button[data-bflag]').forEach(btn => {
    const on = btn.dataset.bflag === curBf;
    btn.className = `px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${on ? (bfMeta[curBf]?.cls || '') : 'bg-[#0d131d] text-slate-400 border-garmin-border hover:text-white'}`;
  });
  const bfHintEl = document.getElementById('body-flag-hint');
  if (bfHintEl) bfHintEl.textContent = (bfMeta[curBf] || bfMeta.ok).hint;
  const clearInjBtn = document.getElementById('btn-injury-clear');
  if (clearInjBtn) clearInjBtn.classList.toggle('hidden', !(injEval.stickyRed || injEval.level === 'red' || curBf === 'joint' || curBf === 'neck_down'));
  const injInfoBox = document.getElementById('injury-status-info');
  if (injInfoBox) {
    const infoMeta = (curBf !== 'joint' && curBf !== 'ok' && typeof BODY_FLAG_DETAIL !== 'undefined') ? BODY_FLAG_DETAIL[curBf] : null;
    injInfoBox.classList.toggle('hidden', !infoMeta);
    if (infoMeta) {
      const tEl = document.getElementById('injury-status-title');
      const dEl = document.getElementById('injury-status-desc');
      if (tEl) {
        tEl.textContent = infoMeta.title;
        tEl.className = `font-semibold ${curBf === 'neck_down' ? 'text-rose-300' : (curBf === 'neck_up' ? 'text-amber-300' : 'text-sky-300')}`;
      }
      if (dEl) dEl.textContent = infoMeta.desc;
      injInfoBox.className = `mt-2 p-2.5 rounded-lg bg-[#0d131d] border text-xs space-y-1 ${curBf === 'neck_down' ? 'border-rose-500/45' : (curBf === 'neck_up' ? 'border-amber-500/35' : 'border-garmin-border')}`;
    }
  }
  const injSyncPanel = document.getElementById('injury-sync-panel');
  if (injSyncPanel) {
    const showSync = curBf === 'joint' || curBf === 'neck_up' || curBf === 'neck_down' || injEval.stickyRed;
    injSyncPanel.classList.toggle('hidden', !showSync);
    if (showSync) {
      const sInp = document.getElementById('inj-sync-start');
      const eInp = document.getElementById('inj-sync-end');
      const cSel = document.getElementById('inj-sync-cat');
      if (sInp && !sInp.value) sInp.value = todayBfStr;
      if (eInp && !eInp.value) eInp.value = addDays(todayBfStr, curBf === 'neck_down' ? 3 : 2);
      if (cSel && !cSel.dataset.userSet) cSel.value = curBf === 'joint' ? 'INJURED' : 'SICK';
    }
  }
  const injBar = document.getElementById('injury-detail-bar');
  if (injBar) {
    const showInj = curBf === 'joint';
    injBar.classList.toggle('hidden', !showInj);
    if (showInj) {
      const curSite = injEval.site || null;
      const curVas = injEval.vas;
      injBar.querySelectorAll('[data-inj-site]').forEach(b => {
        const on = curSite != null && b.dataset.injSite === curSite;
        b.className = `px-2 py-1 rounded border text-[11px] transition ${on ? 'bg-amber-500/25 text-amber-200 border-amber-500/60 font-semibold' : 'bg-[#151A21] text-slate-400 border-garmin-border hover:text-white'}`;
      });
      injBar.querySelectorAll('[data-inj-vas]').forEach(b => {
        const v = Number(b.dataset.injVas);
        const on = curVas != null && (v === 2 ? curVas <= 2 : (v === 4 ? (curVas >= 3 && curVas <= 5) : curVas >= 6));
        const activeCls = v === 7 ? 'bg-rose-500/25 text-rose-200 border-rose-500/60 font-semibold' : (v === 4 ? 'bg-amber-500/25 text-amber-200 border-amber-500/60 font-semibold' : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/50 font-semibold');
        b.className = `px-2 py-1 rounded border text-[11px] transition ${on ? activeCls : 'bg-[#151A21] text-slate-400 border-garmin-border hover:text-white'}`;
      });
      const rfChk = document.getElementById('inj-redflags');
      if (rfChk) rfChk.checked = !!injEval.redFlags;
      const advEl = document.getElementById('injury-site-advice');
      if (advEl) {
        advEl.textContent = injEval.advice;
        advEl.className = `text-[11px] leading-relaxed ${injEval.level === 'red' ? 'text-rose-300 font-medium' : (injEval.level === 'green' ? 'text-emerald-300' : 'text-amber-200/90')}`;
      }
    }
  }

  // M8: Non-silent adjustment proposals bar
  const propBar = document.getElementById('plan-proposals-bar');
  if (propBar) {
    const props = buildPlanProposals();
    if (!props.length) {
      propBar.classList.add('hidden'); propBar.innerHTML = '';
    } else {
      propBar.classList.remove('hidden'); propBar.innerHTML = '';
      props.forEach(p => {
        const box = document.createElement('div');
        box.className = 'bg-amber-500/10 border border-amber-500/35 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5';
        const actBtnHtml = p.locked
          ? `<span class="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-600/60 text-slate-300 text-[11px]">${p.kind === 'injury_7d_advisory' ? '7日提醒' : '云端锁定周，请前往 Intervals.icu 手动调整'}</span>`
          : `<button data-act="accept" class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition">采纳调整</button>`;
        box.innerHTML = `<div class="text-xs"><div class="font-bold text-amber-300">${esc(p.title)}</div><div class="text-slate-300 mt-0.5">${esc(p.desc)}</div></div><div class="flex items-center gap-2 shrink-0">${actBtnHtml}<button data-act="dismiss" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition">忽略</button></div>`;
        const accBtn = box.querySelector('[data-act="accept"]');
        if (accBtn) accBtn.addEventListener('click', () => applyPlanProposal(p));
        box.querySelector('[data-act="dismiss"]').addEventListener('click', () => dismissPlanProposal(p.id));
        propBar.appendChild(box);
      });
    }
  }

  // Week tabs
  const wtBox = document.getElementById('week-tabs');
  wtBox.innerHTML = '';
  STATE.plan.weeks.forEach(w => {
    const b = document.createElement('button');
    const active = w.weekNum === STATE.activeWeek;
    b.className = `px-3 py-1.5 rounded-lg text-xs font-mono font-semibold shrink-0 border transition ${active ? 'bg-garmin-blue text-white border-sky-400' : (w.isDeload ? 'bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20' : 'bg-garmin-card2 text-slate-300 border-garmin-border hover:text-white')}`;
    b.textContent = `W${w.weekNum}${w.isDeload ? ' 减量' : ''}`;
    b.title = `${w.startDate} 起 · ${w.phase}`;
    b.addEventListener('click', () => { STATE.activeWeek = w.weekNum; saveState(); renderAll(); });
    wtBox.appendChild(b);
  });

  // Render All-Weeks Overview (Runyala-style)
  const ovBox = document.getElementById('all-weeks-overview');
  if (isOverview) {
    ovBox.innerHTML = '';
    STATE.plan.weeks.forEach(w => {
      const sm = getWeekSummary(w, flt);
      const isCur = w.weekNum === STATE.activeWeek;
      const wkEnd = addDays(w.startDate, 6);
      const row = document.createElement('div');
      row.className = `card p-4 transition ${isCur ? 'ring-1 ring-sky-500/70 bg-garmin-card2/60' : 'hover:border-slate-500'}`;
      const pillsHtml = sm.dayBriefs.map(db => {
        const cls = db.role === 'HI' ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          : db.role === 'LONG' ? 'border-purple-500/40 bg-purple-500/10 text-purple-200'
          : db.role === 'LOW' ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
          : 'border-slate-700/60 bg-slate-900/60 text-slate-500';
        return `<button data-ov-w="${esc(w.weekNum)}" data-ov-d="${db.idx}" title="${esc(db.name)}" aria-label="${esc(`${DAY_NAMES[db.idx]} ${String(db.date || '').slice(5)} ${db.name} ${db.dm ? `${db.dm}m ${db.tss} TSS` : '休息'}`)}" class="text-left p-1.5 rounded-lg border ${cls} hover:brightness-125 transition min-w-0">
          <div class="flex items-center justify-between text-[10px] font-mono opacity-80"><span>${DAY_NAMES[db.idx]}</span><span>${esc(String(db.date || '').slice(5))}</span></div>
          <div class="text-[10.5px] font-semibold line-clamp-2 break-words min-h-[2.2em] leading-tight mt-1">${esc(db.name)}</div>
          <div class="text-[10px] font-mono opacity-80 mt-0.5">${db.dm ? `${db.dm}m · ${db.tss}` : 'REST'}</div>
        </button>`;
      }).join('');
      row.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div class="flex flex-wrap items-center gap-2">
            <button data-ov-w="${esc(w.weekNum)}" data-ov-d="0" class="font-mono text-sm font-bold text-white hover:text-sky-400 transition">W${esc(w.weekNum)} · ${esc(String(w.startDate || '').slice(5))} ~ ${esc(String(wkEnd || '').slice(5))}</button>
            <span class="pill ${w.isDeload ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'}">${esc(w.phase)}</span>
            ${w.isShock ? '<span class="pill bg-purple-500/20 text-purple-300">FTP防震</span>' : ''}
          </div>
          <div class="flex items-center gap-3 text-xs font-mono">
            <span class="text-slate-300">${(sm.sumMin/60).toFixed(1)}h</span>
            <span class="text-sky-400 font-bold">${sm.sumTss} TSS</span>
            <button data-ov-w="${esc(w.weekNum)}" data-ov-d="0" class="px-2.5 py-1 rounded bg-garmin-card2 hover:bg-garmin-blue text-slate-200 hover:text-white text-[11px] font-sans font-semibold transition">进入本周</button>
          </div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">${pillsHtml}</div>`;
      ovBox.appendChild(row);
    });
    ovBox.querySelectorAll('button[data-ov-w]').forEach(btn => {
      btn.addEventListener('click', () => {
        STATE.activeWeek = +btn.dataset.ovW;
        STATE.selectedDayIdx = +btn.dataset.ovD;
        STATE.workoutsViewMode = 'single';
        saveState(); renderAll();
      });
    });
  }

  // 7-day cards & weekly sums
  let sumMin = 0, sumTss = 0, activeDays = 0, violations = [];
  const crossItems = (STATE.weeklyCrossByWeek[wk.weekNum] || []).filter(c => c.checked);
  const crossTss = crossItems.reduce((a, c) => a + c.stackedTss, 0);

  const grid = document.getElementById('week-days-grid');
  grid.innerHTML = '';
  wk.days.forEach((d, idx) => {
    const w = d.workoutId ? CATALOG_BY_ID[d.workoutId] : null;
    const isSelected = idx === STATE.selectedDayIdx;
    let m = { durationMin: 0, tss: 0, ifVal: 0 };
    if (w && !d.skipped) {
      const segs = getEffectiveSegments(w, flt, d.mod);
      m = calcMetricsFromSegments(segs);
      sumMin += m.durationMin;
      sumTss += m.tss;
      activeDays++;
      if (lim.wdDurEn && d.role !== 'LONG' && m.durationMin > lim.wdDurMax) violations.push(`${DAY_NAMES[idx]}超时`);
      if (lim.wdTssEn && !wk.isDeload && !wk.isTaper && d.role === 'HI' && m.tss > lim.wdTssMax) violations.push(`${DAY_NAMES[idx]}HI超TSS`);
      if (lim.satDurEn && !wk.isDeload && !wk.isTaper && d.role === 'LONG' && (m.durationMin < lim.satDurMin || m.durationMin > lim.satDurMax)) violations.push(`${DAY_NAMES[idx]}长骑时长越界`);
    }
    const orig = (wk.originalDays && wk.originalDays[idx]) ? wk.originalDays[idx] : null;
    let origM = { durationMin: 0, tss: 0 };
    if (orig && orig.workoutId && !orig.skipped && CATALOG_BY_ID[orig.workoutId]) {
      origM = calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[orig.workoutId], flt, orig.mod || {}));
    }
    const diffTags = [];
    if (orig) {
      const safeMod = (m) => ({
        repDelta: Number.isFinite(Number(m?.repDelta)) ? Math.max(-2, Math.min(2, Math.round(Number(m.repDelta)))) : 0,
        stretchBand: Number.isFinite(Number(m?.stretchBand)) ? Math.max(1, Math.min(5, Math.round(Number(m.stretchBand)))) : 5,
        z2DeltaMin: Number.isFinite(Number(m?.z2DeltaMin)) ? Math.max(-30, Math.min(60, Math.round(Number(m.z2DeltaMin)))) : 0
      });
      const curS = safeMod(d.mod);
      const origS = safeMod(orig.mod);
      if (d.skipped !== orig.skipped) diffTags.push(d.skipped ? '已跳过' : '已恢复');
      else if (d.workoutId !== orig.workoutId) diffTags.push(d.workoutId ? '已换/顺延' : '改为休息');
      else {
        if (curS.repDelta !== origS.repDelta) diffTags.push(`组数${curS.repDelta > 0 ? '+' : ''}${curS.repDelta}`);
        if (curS.stretchBand !== origS.stretchBand) diffTags.push(`Band ${curS.stretchBand}`);
        if (curS.z2DeltaMin !== origS.z2DeltaMin) diffTags.push(`Z2 ${curS.z2DeltaMin > 0 ? '+' : ''}${curS.z2DeltaMin}m`);
      }
    }
    const isMod = diffTags.length > 0;

    const card = document.createElement('button');
    card.className = `text-left card p-3.5 transition flex flex-col justify-between min-h-[136px] ${isSelected ? 'ring-2 ring-sky-400 bg-garmin-card2' : (isMod ? 'border-amber-500/60 hover:border-amber-400' : 'hover:border-slate-500')} ${d.skipped ? 'opacity-60' : ''}`;
    const roleColor = d.role === 'HI' ? 'text-amber-400' : d.role === 'LONG' ? 'text-purple-400' : d.role === 'LOW' ? 'text-emerald-400' : 'text-slate-500';
    const tssDiffStr = isMod && origM.tss !== m.tss ? `<span class="text-slate-500 line-through mr-1">${origM.tss}</span><span class="text-amber-300 font-bold">${m.tss} TSS</span>` : `<span class="text-slate-300">${w && !d.skipped ? `${m.tss} TSS` : '-'}</span>`;
    const hasDoneRide = d.past && (STATE.activities || []).some(a => (a.start_date_local || '').slice(0, 10) === d.date && isRideType(a.type) && (a.moving_time || 0) >= 1200);
    const rampBadge = d._returnRampHold
      ? '<span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-medium">返训暂缓</span>'
      : (d._returnRampPending
        ? `<span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">返训S${esc(d._returnRamp?.step || '?')}·待通关</span>`
        : (d._returnRamp && d._returnRamp.status === 'active'
          ? `<span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/35 font-medium">返训S${esc(d._returnRamp.step)}·24h确认</span>`
          : (d._returnRamp && d._returnRamp.status === 'done'
            ? `<span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-medium">返训S${esc(d._returnRamp.step)}·已通关</span>`
            : '')));
    card.innerHTML = `
      <div>
        <div class="flex items-center justify-between text-xs">
          <span class="font-bold text-slate-200">${DAY_NAMES[idx]}</span>
          <span class="font-mono text-[11px] text-slate-400">${esc(String(d.date || '').slice(5))}</span>
        </div>
        ${(isMod || rampBadge) ? `<div class="mt-1 flex flex-wrap gap-1">${isMod ? `<span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-medium">${esc(diffTags.join(' · '))}</span>` : ''}${rampBadge}</div>` : ''}
        <div class="text-xs font-semibold mt-1.5 line-clamp-2 ${w && !d.skipped ? 'text-white' : 'text-slate-500'}">
          ${d.past ? (hasDoneRide ? (w ? `${esc(w.n)} · 已完成` : '已完成骑行') : '已过去（建表前）') : (d.skipped ? (d._returnRampHold ? '返训暂缓（REST）' : '已跳过（漏练不补）') : (w ? esc(w.n) : '完全休息日'))}
        </div>
      </div>
      <div class="mt-2.5 pt-2 border-t border-garmin-border/70 flex items-center justify-between text-[11px] font-mono">
        <span class="${roleColor}">${w && !d.skipped ? `${m.durationMin}m` : 'REST'}</span>
        <span>${tssDiffStr}</span>
      </div>`;
    card.addEventListener('click', () => { STATE.selectedDayIdx = idx; saveState(); renderWorkoutsTab(); });
    grid.appendChild(card);
  });

  if (lim.wkTssEn && !wk.isDeload && (sumTss + crossTss) > lim.wkTssMax) violations.push('周TSS偏高');
  if (wk.audit && wk.audit.monotonicUnmet) violations.push('受上限约束未达3:1递增');

  document.getElementById('wk-stat-hours').textContent = `${(sumMin / 60).toFixed(1)}h`;
  document.getElementById('wk-stat-tss').textContent = crossTss > 0 ? `${sumTss} + ${crossTss}` : `${sumTss}`;
  const tDiffEl = document.getElementById('wk-stat-target-diff');
  if (tDiffEl && (wk.targetWkTss != null)) {
    if (wk.partial) {
      const remTrain = wk.remainTrainDays != null ? wk.remainTrainDays : wk.days.filter(d => !d.past && d.workoutId).length;
      const totTrain = wk.totalTrainDays != null ? wk.totalTrainDays : Math.max(remTrain, (STATE.planConfig.trainDays || []).length || 5);
      tDiffEl.textContent = remTrain > 0 ? `部分周（剩余 ${remTrain}/${totTrain} 个训练日，目标 ${wk.targetWkTss}）` : '部分周（本周已无剩余训练日）';
      tDiffEl.className = 'text-[11px] font-mono mt-0.5 text-slate-400';
    } else if (wk.targetWkTss > 0) {
      const gapPct = Math.round(((sumTss - wk.targetWkTss) / wk.targetWkTss) * 100);
      tDiffEl.textContent = `目标 ${wk.targetWkTss} · 偏差 ${gapPct >= 0 ? '+' : ''}${gapPct}%`;
      tDiffEl.className = `text-[11px] font-mono mt-0.5 ${Math.abs(gapPct) > 8 ? 'text-amber-300' : 'text-slate-400'}`;
      if (Math.abs(gapPct) > 8 && !wk.isDeload && !wk.isTaper && !wk.partial) violations.push(`目标偏差${gapPct >= 0 ? '+' : ''}${gapPct}%`);
    }
  }
  const wkEndD = addDays(wk.startDate, 6);
  const otherSportTss = Math.round(STATE.activities.filter(a => ['Run','Swim','Hike'].includes(a.type) && (a.start_date_local||'').slice(0,10) >= wk.startDate && (a.start_date_local||'').slice(0,10) <= wkEndD).reduce((acc, a) => acc + (a.icu_training_load || 0), 0));
  const extraParts = [];
  if (crossItems.length) extraParts.push(`+${crossItems.length} 射箭`);
  if (otherSportTss > 0) extraParts.push(`跨项 ${otherSportTss} TSS`);
  document.getElementById('wk-stat-days').textContent = extraParts.length ? `${activeDays} 天 · ${extraParts.join(' / ')}` : `${activeDays} 天`;
  const aud = document.getElementById('wk-stat-audit');
  aud.textContent = violations.length ? `提示: ${violations.join(' / ')}` : '硬约束全部通过';
  aud.className = `text-sm font-semibold mt-1.5 ${violations.length ? 'text-amber-400' : 'text-emerald-400'}`;

  // Selected Day Detail
  const sel = wk.days[STATE.selectedDayIdx];
  const sw = sel.workoutId && !sel.skipped ? CATALOG_BY_ID[sel.workoutId] : null;
  document.getElementById('det-date-badge').textContent = `${DAY_NAMES[sel.dayIdx]} · ${sel.date}`;
  if (!sw) {
    document.getElementById('det-title').textContent = sel.past ? '已过去（建表前），不补' : (sel.skipped ? '已跳过（漏练默认不补）' : '完全休息日');
    document.getElementById('det-id-badge').textContent = '';
    document.getElementById('det-meta').textContent = '今日无骑行课表，注意睡眠、补水与轻量拉伸恢复。';
    document.getElementById('det-cadence-note').textContent = '';
    document.getElementById('det-svg-container').innerHTML = '<div class="text-center text-xs text-slate-500 py-8">休息日无功率分段</div>';
    const restRehab = getRehabMicroPrescription(sel, wk);
    document.getElementById('det-coach-grid').innerHTML = restRehab ? `
      <div class="bg-[#0d131d] border border-emerald-500/30 rounded-xl p-3 sm:col-span-2">
        <div class="text-xs font-bold text-emerald-300 mb-1">${restRehab.t}</div>
        <div class="text-xs text-slate-300 leading-relaxed">${restRehab.b}</div>
      </div>` : '';
    const diffBannerR = document.getElementById('det-diff-banner');
    const origSelR = (wk.originalDays && wk.originalDays[sel.dayIdx]) ? wk.originalDays[sel.dayIdx] : null;
    if (origSelR && !sel.past && (sel.skipped !== origSelR.skipped || sel.workoutId !== origSelR.workoutId)) {
      const oname = origSelR.workoutId && CATALOG_BY_ID[origSelR.workoutId] ? CATALOG_BY_ID[origSelR.workoutId].n : '休息日';
      document.getElementById('det-diff-inner').innerHTML = `<span>⚡ 本日已变更：原计划为「${esc(oname)}」</span><button id="btn-det-reset-day" class="ml-auto px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 font-semibold">复位本日</button>`;
      diffBannerR.classList.remove('hidden');
      document.getElementById('btn-det-reset-day').addEventListener('click', () => {
        pushUndoSnapshot(wk);
        wk.days[sel.dayIdx] = JSON.parse(JSON.stringify(origSelR));
        saveState(); renderAll(); toast(`已复位 ${DAY_NAMES[sel.dayIdx]} 初始课表`, 'info');
      });
    } else diffBannerR.classList.add('hidden');
    document.getElementById('det-dsl-pre').textContent = '// Rest Day';
    return;
  }

  const segs = getEffectiveSegments(sw, flt, sel.mod);
  const met = calcMetricsFromSegments(segs);
  const dsl = compileIntervalsDsl(sw, segs);
  const v = validateDsl(dsl);

  document.getElementById('det-title').textContent = sw.n;
  const detAiB = document.getElementById('det-ai-brief-box');
  if (detAiB) { detAiB.classList.add('hidden'); detAiB.innerHTML = ''; }
  document.getElementById('det-id-badge').textContent = `[${sw.id}]`;
  const setsCnt = countWorkSets(sw);
  const trNote = sw.tr ? ` · 追踪目标: ${sw.tr.l}` : '';
  const pmaxCheck = (STATE.refFtpStats && STATE.refFtpStats.pmax5s) ? applyPmaxCapacityCap(getEffectiveSegments(sw, flt, { ...(sel.mod || {}), disablePmaxCap: true }), ftp, STATE.refFtpStats.pmax5s) : { cappedCount: 0 };
  const pmaxNote = pmaxCheck.cappedCount > 0 ? ` · Pmax封顶(${pmaxCheck.maxOrigW}→${pmaxCheck.maxCappedW}W)` : '';
  // v17.2 + v17.5 (O4): Compare main work average target power against athlete's 90d PDC at cumulative main-work duration
  let pdcNote = '';
  if (STATE.powerCurve90d) {
    const workSegs = segs.filter(s => s[6] === 'M' && s[7] === 0 && s[4] === 'r' && s[1] >= 30);
    if (workSegs.length) {
      const totWorkSec = workSegs.reduce((s, x) => s + x[1], 0);
      const weightedAvgPct = workSegs.reduce((s, x) => s + ((x[2] + x[3]) / 2) * x[1], 0) / Math.max(1, totWorkSec);
      const targetW = Math.round(ftp * weightedAvgPct);
      const refSec = Math.min(3600, Math.max(60, totWorkSec));
      const pdcW = expectedPowerFromCurve(STATE.powerCurve90d, refSec);
      if (pdcW > 0) pdcNote = ` · 主项对比PDC(${Math.round(refSec / 60)}m参考) ${targetW}W/预期${pdcW}W(${Math.round(targetW * 100 / pdcW)}%)`;
    }
  }
  document.getElementById('det-meta').textContent = `${met.durationMin} 分钟 · 预计 ${met.tss} TSS · IF ${met.ifVal} · ${setsCnt ? `主项 ${setsCnt} 段` : '连续耐力（无间歇段）'} · 有效高强 ${met.workHiMin}m · ${sw.cm}${sel.mod.stretchBand && sel.mod.stretchBand < 5 ? ` · 恢复 Band ${sel.mod.stretchBand}` : ''}${trNote}${pmaxNote}${pdcNote}`;
  const diffBanner = document.getElementById('det-diff-banner');
  const origSel = (wk.originalDays && wk.originalDays[sel.dayIdx]) ? wk.originalDays[sel.dayIdx] : null;
  const selChanged = origSel && JSON.stringify({ id: sel.workoutId, sk: sel.skipped, m: sel.mod }) !== JSON.stringify({ id: origSel.workoutId, sk: origSel.skipped, m: origSel.mod || {} });
  if (selChanged) {
    const om = (origSel.workoutId && CATALOG_BY_ID[origSel.workoutId]) ? calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[origSel.workoutId], flt, origSel.mod || {})) : { durationMin: 0, tss: 0 };
    const origName = origSel.workoutId && CATALOG_BY_ID[origSel.workoutId] ? CATALOG_BY_ID[origSel.workoutId].n : '休息日';
    document.getElementById('det-diff-inner').innerHTML = `<span>⚡ 本日已微调：原「${esc(origName)}」(${om.durationMin}m / ${om.tss} TSS) → 现 ${met.durationMin}m / ${met.tss} TSS</span><button id="btn-det-reset-day" class="ml-auto px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 font-semibold">复位本日</button>`;
    diffBanner.classList.remove('hidden');
    document.getElementById('btn-det-reset-day').addEventListener('click', () => {
      pushUndoSnapshot(wk);
      wk.days[sel.dayIdx] = JSON.parse(JSON.stringify(origSel));
      saveState(); renderAll(); toast(`已复位 ${DAY_NAMES[sel.dayIdx]} 初始课表`, 'info');
    });
  } else {
    diffBanner.classList.add('hidden');
  }
  document.getElementById('det-cadence-note').textContent = flt.allowAbnormalCad ? '踏频：原基准 ±5 rpm' : '踏频：常规 80–100 rpm（复合课异常踏频已剥离）';
  const svgBox = document.getElementById('det-svg-container');
  svgBox.innerHTML = renderPowerSvg(segs, ftp, sw);
  const tipEl = svgBox.querySelector('#svg-seg-tooltip');
  const crossEl = svgBox.querySelector('#svg-crosshair');
  const svgEl = svgBox.querySelector('svg');
  if (tipEl && svgEl) {
    const host = tipEl.parentElement || svgBox;
    const showSegAt = (clientX, clientY, poly) => {
      if (!poly) return;
      const rect = host.getBoundingClientRect();
      tipEl.innerHTML = `<div class="font-bold text-[#F3F4F6]">${poly.dataset.title}</div><div class="text-[#00A8E8]">功率：${poly.dataset.pwr}</div><div class="text-[#F39C12]">踏频：${poly.dataset.cad}</div>`;
      tipEl.classList.remove('hidden');
      const tw = tipEl.offsetWidth || 224;
      const th = tipEl.offsetHeight || 58;
      const left = Math.min(Math.max(4, clientX - rect.left + 10), Math.max(4, rect.width - tw - 4));
      const top = Math.min(Math.max(4, clientY - rect.top - th - 10), Math.max(4, rect.height - th - 4));
      tipEl.style.left = left + 'px';
      tipEl.style.top = top + 'px';
      if (crossEl && rect.width > 0) {
        let vx = ((clientX - rect.left) / rect.width) * 720;
        if (typeof svgEl.createSVGPoint === 'function' && typeof svgEl.getScreenCTM === 'function') {
          const ctm = svgEl.getScreenCTM();
          if (ctm) {
            const pt = svgEl.createSVGPoint();
            pt.x = clientX; pt.y = clientY;
            vx = pt.matrixTransform(ctm.inverse()).x;
          }
        }
        vx = Math.min(710, Math.max(36, vx));
        crossEl.setAttribute('x1', vx.toFixed(1));
        crossEl.setAttribute('x2', vx.toFixed(1));
        crossEl.setAttribute('opacity', '0.65');
      }
    };
    const hideTip = () => {
      tipEl.classList.add('hidden');
      if (crossEl) crossEl.setAttribute('opacity', '0');
    };
    svgBox.querySelectorAll('.svg-seg').forEach(poly => {
      poly.addEventListener('mousemove', e => showSegAt(e.clientX, e.clientY, poly));
    });
    svgEl.addEventListener('mouseleave', hideTip);
    const scrubTouch = e => {
      const t = e.touches && e.touches[0];
      if (!t) return;
      const el = document.elementFromPoint(t.clientX, t.clientY);
      const poly = el && el.classList && el.classList.contains('svg-seg') ? el : null;
      if (poly) { e.preventDefault(); showSegAt(t.clientX, t.clientY, poly); }
    };
    svgEl.addEventListener('touchstart', scrubTouch, { passive: false });
    svgEl.addEventListener('touchmove', scrubTouch, { passive: false });
    svgEl.addEventListener('touchend', hideTip);
  }
  document.getElementById('det-dsl-pre').textContent = dsl;
  const chk = document.getElementById('det-dsl-check');
  chk.textContent = v.ok ? `语法通过 (${v.steps} 步)` : '存在非 ASCII 字符';
  chk.className = `pill ${v.ok ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`;

  let notes = getCoachNotes(sw, met, ftp);
  const fTxt = fuelNote(sw, met, sel.role);
  if (fTxt) {
    notes = notes.filter(n => !String(n.t || '').includes('补给策略'));
    notes.push({ t: '碳水补给建议（≥90m）', b: fTxt });
  }
  const rehabCard = getRehabMicroPrescription(sel, wk);
  if (rehabCard) notes.push(rehabCard);
  if (isLlmEnabled()) {
    notes.push({
      t: 'AI 科学依据与出处',
      b: `<div id="ai-ev-box" class="space-y-1.5 text-[11px] text-slate-300"><div class="text-slate-400">基于当前课程结构与运动科学共识，按需生成带可信来源的训练依据说明。</div><button type="button" id="btn-ai-workout-evidence" class="px-2.5 py-1 rounded bg-[#1E252F] hover:bg-[#262E3A] border border-[#007CC3] text-[11px] font-semibold text-[#00A8E8] transition">生成 AI 科学依据</button></div>`
    });
  }
  document.getElementById('det-coach-grid').innerHTML = notes.map(n => `
    <div class="bg-[#0d131d] border border-garmin-border rounded-xl p-3">
      <div class="text-xs font-bold text-sky-300 mb-1">${n.t}</div>
      <div class="text-xs text-slate-300 leading-relaxed">${n.b}</div>
    </div>`).join('');
  const btnAiEv = document.getElementById('btn-ai-workout-evidence');
  if (btnAiEv) {
    btnAiEv.addEventListener('click', async () => {
      const box = document.getElementById('ai-ev-box');
      if (!box || !isLlmEnabled()) return;
      btnAiEv.disabled = true;
      btnAiEv.textContent = 'AI 生成中...';
      try {
        const prompt = `请针对当前骑行课程「${sw.n}」（主分类 ${sw.cat || '通用'}，时长 ${met.durationMin} 分钟，TSS ${met.tss}，IF ${met.ifVal}，有效主项时长 ${met.workHiMin} 分钟），结合权威运动科学共识（如 Seiler 极化模型、Coggan 区间/NP、Jeukendrup 碳水氧化或 ACSM/NSCA 等公认来源），给出 2–3 条简洁可执行的科学依据与来源提示。请诚实注明哪些属于一般性群体共识而非个体处方。`;
        const reply = await callLlmCoach(prompt, { contextPacket: { today: localDateStr(new Date()), workout: { name: sw.n, durationMin: met.durationMin, tss: met.tss, ifVal: met.ifVal, role: sel.role } } });
        box.innerHTML = `<div class="leading-relaxed">${renderSafeMarkdown(reply)}</div><div class="text-[10px] text-slate-500 pt-1 border-t border-garmin-border/60">提示：AI 依据摘要仅供参考，请结合实际体感与恢复指标执行。</div>`;
      } catch (err) {
        box.innerHTML = `<div class="text-rose-300">AI 生成失败：${esc(err.message)}</div>`;
      }
    });
  }
}

// ==================== 8. RENDERING: TAB 2 (PLANNER & ADJUSTMENTS) ====================
function setValSafe(id, val) {
  const el = document.getElementById(id);
  if (el && document.activeElement !== el) el.value = val;
}

function renderPlannerTab() {
  const cfg = STATE.planConfig;
  setValSafe('cfg-start-date', cfg.startDate);
  setValSafe('cfg-weeks', cfg.weeks);
  setValSafe('cfg-goal-mode', cfg.goalMode || 'build');
  setValSafe('cfg-specialty-type', cfg.specialtyType || 'climb');
  const isSpec = (cfg.goalMode === 'specialty');
  document.getElementById('cfg-specialty-row').classList.toggle('hidden', !isSpec);
  const specHints = {
    cadence: '自动联动开启高/低踏频课程开关，每周融入扭矩与踏频专项课',
    climb: '优先匹配 16 堂爬坡与坡顶加速课，双周户外切入丘陵峰值模板',
    endurance: '强化长途抗衰减与有氧效率，降低极高强度无氧消耗',
    tt: '侧重长巡航阈值与计时赛稳态巡航，拉长 TTE 持续时间'
  };
  document.getElementById('cfg-specialty-hint').textContent = specHints[cfg.specialtyType || 'climb'] || '';
  document.getElementById('cfg-alt-sat').checked = cfg.altSat;
  document.getElementById('cfg-deload-lock').checked = cfg.deloadLock;
  const gdEl = document.getElementById('cfg-gentle-deload'); if (gdEl) gdEl.checked = !!cfg.gentleDeload;
  document.getElementById('cfg-race-taper').checked = !!cfg.raceTaper;
  const awChk = document.getElementById('cfg-nextwk-archery-win');
  if (awChk) awChk.checked = !!cfg.detectArcheryWindow;
  const rdRow = document.getElementById('cfg-race-date-row');
  if (rdRow) rdRow.classList.toggle('hidden', !cfg.raceTaper);
  setValSafe('cfg-race-date', cfg.raceDate || '');
  const rdInp = document.getElementById('cfg-race-date');
  if (rdInp && cfg.startDate) {
    const planMon = mondayOfDateStr(cfg.startDate);
    rdInp.min = planMon;
    rdInp.max = addDays(planMon, (cfg.weeks || 12) * 7 - 1);
  }
  setValSafe('cfg-hi-pref', cfg.hiPref || 'auto');

  // Render dynamic weekly training days & long days toggles
  const tdSet = new Set(cfg.trainDays || [0, 1, 3, 4, 5]);
  const ldSet = new Set((cfg.longDays || [5]).filter(d => tdSet.has(d)));
  const tdBox = document.getElementById('cfg-train-days-box');
  const ldBox = document.getElementById('cfg-long-days-box');
  tdBox.innerHTML = ''; ldBox.innerHTML = '';
  const shortDay = ['一','二','三','四','五','六','日'];
  for (let i = 0; i < 7; i++) {
    const on = tdSet.has(i);
    const b1 = document.createElement('button');
    b1.type = 'button';
    b1.className = `py-1.5 rounded text-xs font-semibold border transition ${on ? 'bg-garmin-blue text-white border-sky-400' : 'bg-[#080b10] text-slate-500 border-garmin-border hover:text-slate-300'}`;
    b1.textContent = shortDay[i];
    b1.addEventListener('click', () => {
      if (tdSet.has(i)) {
        if (tdSet.size <= 2) { toast('每周至少保留 2 个训练日', 'warn'); return; }
        tdSet.delete(i); ldSet.delete(i);
      } else {
        tdSet.add(i);
      }
      cfg.trainDays = [...tdSet].sort((a,b)=>a-b);
      if (!ldSet.size) ldSet.add(cfg.trainDays[cfg.trainDays.length - 1]);
      cfg.longDays = [...ldSet].sort((a,b)=>a-b);
      saveState(); renderPlannerTab();
    });
    tdBox.appendChild(b1);

    const isL = ldSet.has(i);
    const b2 = document.createElement('button');
    b2.type = 'button';
    b2.disabled = !on;
    b2.className = `py-1.5 rounded text-xs font-semibold border transition ${!on ? 'bg-[#080b10]/40 text-slate-700 border-slate-800 cursor-not-allowed' : (isL ? 'bg-purple-600 text-white border-purple-400' : 'bg-[#080b10] text-slate-400 border-garmin-border hover:text-white')}`;
    b2.textContent = shortDay[i];
    b2.addEventListener('click', () => {
      if (!on) return;
      if (ldSet.has(i)) {
        if (ldSet.size <= 1) { toast('每周至少保留 1 个长距离日', 'warn'); return; }
        ldSet.delete(i);
      } else {
        if (ldSet.size >= 2) { toast('每周最多指定 2 个长距离日', 'warn'); return; }
        ldSet.add(i);
      }
      cfg.longDays = [...ldSet].sort((a,b)=>a-b);
      saveState(); renderPlannerTab();
    });
    ldBox.appendChild(b2);
  }
  const previewRoles = allocateWeeklyRoles(cfg.trainDays, cfg.longDays, cfg.hiPref);
  const roleShort = { HI1: 'HI₁', HI2: 'HI₂', HI3: 'HI₃', LOW: '纯Z2', REC: '恢复', LONG: '长骑', LONG_Z2: '长Z2', REST: '休' };
  document.getElementById('cfg-days-summary').textContent = `每周 ${tdSet.size} 练 · 长距离：${[...ldSet].sort((a,b)=>a-b).map(i=>'周'+shortDay[i]).join('/')}`;
  document.getElementById('cfg-skeleton-preview').textContent = previewRoles.map((r, i) => `${shortDay[i]}:${roleShort[r]}`).join(' | ');
  const capWarnEl = document.getElementById('cfg-capacity-warn');
  if (capWarnEl) {
    const pLive = computeProductiveState();
    const lim = cfg.limits;
    const hiCap = lim.wdTssEn ? lim.wdTssMax : 105;
    const z2Cap = Math.round((lim.wdDurEn ? lim.wdDurMax : 110) * 0.70);
    const satCap = Math.round((lim.satDurEn ? lim.satDurMax : 240) * 0.85);
    const { capMax: estCap } = estimateWeeklyCapacity(previewRoles, lim);
    const refCtl = pLive.isCrossSportTransfer ? pLive.cyclingCtl : pLive.ctl;
    const needMaint = refCtl != null ? Math.round(refCtl * 7) : 0;
    if (pLive.hasRealData && refCtl != null && needMaint > estCap) {
      capWarnEl.textContent = `容量提示：当前 CTL ${pLive.ctl} 维持体能约需 ${needMaint} TSS/周，而当前 ${tdSet.size} 练与单日约束的物理上限约 ${estCap} TSS/周；如需推高体能，建议增至 6–7 练或放宽工作日/周六限制。`;
      capWarnEl.classList.remove('hidden');
    } else {
      capWarnEl.classList.add('hidden');
    }
    const ctlPrevEl = document.getElementById('cfg-ctl-preview');
    if (ctlPrevEl) {
      const startCtl = (pLive.hasRealData && pLive.ctl != null) ? pLive.ctl : 45;
      const g = cfg.goalMode || 'build';
      const wCnt = cfg.weeks || 12;
      const multM = g === 'maintain' ? [1.02,1.06,1.10] : (g === 'breakthrough' ? [1.10,1.18,1.26] : [1.05,1.13,1.21]);
      const bPct = g === 'maintain' ? 0 : (g === 'breakthrough' ? 0.06 : 0.05);
      const baseW = Math.min(estCap, Math.max(pLive.cyclingCtl ? Math.round(pLive.cyclingCtl * 7) : startCtl * 7, pLive.cycling28dWeekly ? Math.round(pLive.cycling28dWeekly * 0.95) : 0));
      let simCtl = startCtl;
      for (let wi = 1; wi <= wCnt; wi++) {
        const bI = Math.floor((wi - 1) / 4), bP = (wi - 1) % 4;
        const isD = (cfg.deloadLock && wi % 4 === 0) || (!cfg.deloadLock && wCnt >= 12 && wi % 8 === 0);
        const bb = baseW * (1 + Math.min(bI * bPct, g === 'breakthrough' ? 0.24 : 0.18));
        const wt = Math.min(estCap, isD ? bb * multM[1] * (g === 'maintain' ? 0.68 : 0.72) : bb * (multM[bP] || multM[1]));
        const dayT = wt / 7;
        for (let k = 0; k < 7; k++) simCtl = simCtl + (dayT - simCtl) / 42;
      }
      const delta = +(simCtl - startCtl).toFixed(1);
      ctlPrevEl.textContent = `预计 ${wCnt} 周体能推演（${getGoalLabel(cfg)}）：CTL ${startCtl.toFixed(1)} → ${simCtl.toFixed(1)}（${delta >= 0 ? '+' : ''}${delta}）`;
    }
  }

  document.getElementById('lim-wd-dur-en').checked = cfg.limits.wdDurEn;
  setValSafe('lim-wd-dur-max', cfg.limits.wdDurMax);
  document.getElementById('lim-wd-tss-en').checked = cfg.limits.wdTssEn;
  setValSafe('lim-wd-tss-min', cfg.limits.wdTssMin);
  setValSafe('lim-wd-tss-max', cfg.limits.wdTssMax);
  document.getElementById('lim-sat-dur-en').checked = cfg.limits.satDurEn;
  setValSafe('lim-sat-dur-min', cfg.limits.satDurMin);
  setValSafe('lim-sat-dur-max', cfg.limits.satDurMax);
  document.getElementById('lim-wk-tss-en').checked = cfg.limits.wkTssEn;
  setValSafe('lim-wk-tss-min', cfg.limits.wkTssMin);
  setValSafe('lim-wk-tss-max', cfg.limits.wkTssMax);

  document.getElementById('flt-micro').checked = cfg.filters.allowMicro;
  document.getElementById('flt-micro-warn').classList.toggle('hidden', !cfg.filters.allowMicro);
  document.getElementById('flt-cadence').checked = cfg.filters.allowAbnormalCad;
  document.getElementById('flt-power-mode').checked = cfg.filters.allowPowerMode;
  document.getElementById('flt-ftp-test').checked = cfg.filters.enableFtpTest;
  document.getElementById('flt-applied').checked = cfg.filters.allowApplied;

  const pool = getFilteredPool(cfg.filters);
  document.getElementById('pool-active-count').textContent = `常规池 ${pool.length} / ${WORKOUT_CATALOG.length}（含4测试隔离）`;
  const remHintEl = document.getElementById('remote-plan-status-hint');
  if (remHintEl) {
    const remN = (STATE.remotePlannedEvents || []).length;
    remHintEl.textContent = remN ? `已同步 Intervals 云端课表 ${remN} 堂（可点击右侧按钮一键锁定云端周并按当前参数续写后续周）。` : '同步 Intervals.icu 后，可基于云端已有课表无缝续写后续周期。';
  }
  const wdCap = cfg.limits.wdDurEn ? cfg.limits.wdDurMax : 120;
  const hiCnt = pool.filter(w => (w.int === 'HIGH' || w.int === 'MEDIUM') && (w.realDm || w.dm) <= wdCap && w.whs >= Math.min(900, Math.round(wdCap * 60 * 0.24))).length;
  const loCnt = pool.filter(w => w.int === 'LOW' && w.dm <= 95).length;
  const lgCnt = pool.filter(w => w.dm >= 105).length;
  document.getElementById('pool-slot-breakdown').innerHTML = `
    <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-lg font-mono font-bold text-amber-400">${hiCnt}</div><div class="text-[11px] text-slate-400">高/中强模板</div></div>
    <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-lg font-mono font-bold text-emerald-400">${loCnt}</div><div class="text-[11px] text-slate-400">低强恢复</div></div>
    <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2"><div class="text-lg font-mono font-bold text-purple-400">${lgCnt}</div><div class="text-[11px] text-slate-400">长距离/路骑</div></div>`;

  // Render Intra-week adjustments
  if (!STATE.plan || !STATE.plan.weeks || !STATE.plan.weeks.length) {
    document.getElementById('adj-days-list').innerHTML = '<div class="text-xs text-slate-500 py-4 text-center">尚未生成训练计划，请先在「长期计划与课程池筛选」生成计划后再进行周内微调。</div>';
    document.getElementById('adj-cross-list').innerHTML = '<div class="text-xs text-slate-500 py-2">生成计划后可登记当周射箭叠加负荷。</div>';
    return;
  }
  const wk = getActiveWeek();
  if (!wk) return;
  const isLockedWk = !!wk.locked;
  ['btn-adj-prio-trim', 'btn-adj-undo', 'btn-adj-reset-week'].forEach(bid => {
    const bEl = document.getElementById(bid);
    if (!bEl) return;
    bEl.disabled = isLockedWk;
    bEl.classList.toggle('opacity-50', isLockedWk);
    bEl.classList.toggle('cursor-not-allowed', isLockedWk);
  });
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  const list = document.getElementById('adj-days-list');
  list.innerHTML = '';
  if (isLockedWk) {
    const banner = document.createElement('div');
    banner.className = 'bg-sky-500/10 border border-sky-500/35 rounded-lg px-3 py-2 text-xs text-sky-200';
    banner.textContent = '云端锁定周为只读，如需改动请前往 Intervals.icu';
    list.appendChild(banner);
  }
  const disAttr = isLockedWk ? ' disabled' : '';
  const disCls = isLockedWk ? ' opacity-50 cursor-not-allowed' : '';
  wk.days.forEach((d, idx) => {
    const w = d.workoutId ? CATALOG_BY_ID[d.workoutId] : null;
    const orig = (wk.originalDays && wk.originalDays[idx]) ? wk.originalDays[idx] : null;
    const isMod = orig && JSON.stringify({ id: d.workoutId, sk: d.skipped, m: d.mod }) !== JSON.stringify({ id: orig.workoutId, sk: orig.skipped, m: orig.mod || {} });
    const row = document.createElement('div');
    row.className = `bg-[#0d131d] border ${isMod ? 'border-amber-500/50' : 'border-garmin-border'} rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2`;
    const canRep = w && w.mut.includes('REDUCE_REPETITIONS');
    const canStretch = w && w.rs;
    const curM = w && !d.skipped ? calcMetricsFromSegments(getEffectiveSegments(w, STATE.planConfig.filters, d.mod)) : { durationMin: 0, tss: 0 };
    const origM = orig && orig.workoutId && CATALOG_BY_ID[orig.workoutId] ? calcMetricsFromSegments(getEffectiveSegments(CATALOG_BY_ID[orig.workoutId], STATE.planConfig.filters, orig.mod || {})) : { durationMin: 0, tss: 0 };
    const isRampDay = !!(d._returnRamp || d._returnRampPending || d._returnRampHold);
    const rampRowBadge = d._returnRampHold
      ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">返训暂缓 · REST</span>'
      : (d._returnRampPending
        ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">返训第${esc(d._returnRamp?.step || '?')}步 · 待24h通关解锁</span>`
        : (d._returnRamp && d._returnRamp.status === 'active'
          ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/35">返训第${esc(d._returnRamp.step)}步 · 24h通关确认</span>`
          : (d._returnRamp && d._returnRamp.status === 'done'
            ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">返训第${esc(d._returnRamp.step)}步 · 已通关</span>`
            : '')));
    row.innerHTML = `
      <div>
        <div class="text-xs font-bold text-white flex flex-wrap items-center gap-1.5">
          <span>${DAY_NAMES[idx]} (${esc(String(d.date || '').slice(5))}) · ${d.skipped ? (d._returnRampHold ? '<span class="text-rose-300">返训暂缓</span>' : '<span class="text-rose-400">已跳过</span>') : (w ? esc(w.n) : '<span class="text-slate-500">休息日</span>')}</span>
          ${rampRowBadge}
          ${isMod ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">${origM.tss}→${curM.tss} TSS</span>` : ''}
        </div>
        ${w && !d.skipped ? `<div class="text-[11px] text-slate-400 font-mono mt-0.5">${curM.durationMin}m · 恢复 Band ${esc(String(Number.isFinite(Number(d.mod?.stretchBand)) ? Math.max(1, Math.min(5, Math.round(Number(d.mod.stretchBand)))) : 5))} · 组数 ${esc(String(Number.isFinite(Number(d.mod?.repDelta)) ? Math.max(-2, Math.min(2, Math.round(Number(d.mod.repDelta)))) : 0))} · 尾段Z2 ${esc(String(Number.isFinite(Number(d.mod?.z2DeltaMin)) ? Math.max(-30, Math.min(60, Math.round(Number(d.mod.z2DeltaMin)))) : 0))}m</div>` : ''}
      </div>
      <div class="flex flex-wrap gap-1.5">
        ${d._returnRamp && d._returnRamp.step >= 1 && d._returnRamp.status === 'active' ? `<button data-act="ret-pass" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-[11px] text-white font-semibold${disCls}">完成本步</button><button data-act="ret-regress" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-rose-700/80 hover:bg-rose-600 text-[11px] text-white${disCls}">加重回退</button>` : ''}
        ${w ? `<button data-act="skip" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200${disCls}">${d.skipped ? '恢复' : '跳过'}</button>` : ''}
        ${w && !d.skipped && !isRampDay && idx < 6 ? `<button data-act="shift" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-amber-300${disCls}">顺延1天</button>` : ''}
        ${canRep && !d.skipped ? `<button data-act="rep-1" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-300${disCls}">-1组</button>${!isRampDay ? `<button data-act="rep+1" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-300${disCls}">+1组</button>` : ''}` : ''}
        ${canStretch && !d.skipped ? `<button data-act="stretch" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-purple-300${disCls}">拉长恢复</button>` : ''}
        ${w && !d.skipped ? `${!isRampDay ? `<button data-act="z2+10" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-emerald-300${disCls}">+10m Z2</button>` : ''}<button data-act="z2-10" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-emerald-300${disCls}">-10m Z2</button>` : ''}
        ${isMod ? `<button data-act="reset-day" data-idx="${idx}"${disAttr} class="px-2 py-1 rounded bg-rose-950/70 hover:bg-rose-900 border border-rose-500/30 text-[11px] text-rose-200${disCls}">复位</button>` : ''}
      </div>`;
    list.appendChild(row);
  });

  list.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (wk.locked) return;
      const idx = +btn.dataset.idx, act = btn.dataset.act;
      const d = wk.days[idx];
      if (act === 'ret-pass') {
        if (typeof completeReturnRampStep === 'function' && completeReturnRampStep(wk.weekNum, d.date)) {
          toast('已确认 24h 通关，下一返训阶梯已解锁', 'ok');
        }
        return;
      }
      if (act === 'ret-regress') {
        if (typeof regressReturnRampStep === 'function' && regressReturnRampStep(wk.weekNum, d.date)) {
          toast('已标记加重回退并暂停当日课表，请休息并重新评估身体信号', 'warn');
        }
        return;
      }
      const isRampDay = !!(d._returnRamp || d._returnRampPending || d._returnRampHold);
      if (isRampDay && (act === 'z2+10' || act === 'rep+1' || act === 'shift')) {
        toast('返训过渡期禁止加量、加组或顺延', 'warn'); return;
      }
      if (isRampDay && (act === 'reset-day' || act === 'skip')) {
        const isReset = act === 'reset-day';
        openModal(
          isReset ? '解除返训保护并复位' : '解除返训保护并切换跳过状态',
          `<div class="text-xs text-slate-300 leading-relaxed">当日（<strong class="text-white">${esc(d.date)}</strong>）处于<strong class="text-amber-300">伤后/病后返训保护</strong>中。${isReset ? '复位为初始课表将移除返训阶梯/暂缓保护标记，可能恢复高强或长骑课表。' : '手动切换跳过/恢复将移除该日的返训锁定标记。'}确认继续吗？</div>`,
          [
            { label: '保持返训保护', cls: 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs text-slate-200' },
            {
              label: isReset ? '确认复位并解除保护' : '确认切换并解除保护',
              cls: 'px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white',
              onClick: () => {
                pushUndoSnapshot(wk);
                if (isReset && wk.originalDays && wk.originalDays[idx]) {
                  wk.days[idx] = JSON.parse(JSON.stringify(wk.originalDays[idx]));
                  toast(`已复位 ${DAY_NAMES[idx]} 初始课表并解除返训保护`, 'warn');
                } else {
                  d.skipped = !d.skipped;
                  delete d._returnRamp;
                  delete d._returnRampPending;
                  delete d._returnRampHold;
                  delete d._returnRampNeedsReeval;
                  toast(d.skipped ? '已标记跳过并解除返训保护' : '已恢复该日课表并解除返训保护', 'warn');
                }
                saveState(); renderAll();
              }
            }
          ]
        );
        return;
      }
      if (act === 'shift' && wk.days[idx + 1].role === 'LONG' && wk.days[idx + 1].workoutId) {
        toast('警告：顺延将与次日长距离冲突，已拦截！请手动换课或跳过。', 'warn'); return;
      }
      pushUndoSnapshot(wk);
      if (act === 'reset-day' && wk.originalDays && wk.originalDays[idx]) {
        wk.days[idx] = JSON.parse(JSON.stringify(wk.originalDays[idx]));
        toast(`已复位 ${DAY_NAMES[idx]} 初始课表`, 'info');
      }
      else if (act === 'skip') { d.skipped = !d.skipped; toast(d.skipped ? '已标记跳过（默认不补）' : '已恢复该日课表', 'info'); }
      else if (act === 'shift') {
        wk.days[idx + 1].workoutId = d.workoutId; wk.days[idx + 1].role = d.role; wk.days[idx + 1].skipped = false;
        d.workoutId = null; d.role = 'REST';
      }
      else if (act === 'rep-1') { d.mod.repDelta = Math.max(-2, (d.mod.repDelta || 0) - 1); toast('已减少 1 组主项', 'ok'); }
      else if (act === 'rep+1') { d.mod.repDelta = Math.min(2, (d.mod.repDelta || 0) + 1); toast('已增加 1 组主项', 'ok'); }
      else if (act === 'stretch') { d.mod.stretchBand = d.mod.stretchBand <= 1 ? 5 : (d.mod.stretchBand || 5) - 1; toast(`恢复拉伸切至 Band ${d.mod.stretchBand}`, 'ok'); }
      else if (act === 'z2+10') { d.mod.z2DeltaMin = Math.min(60, (d.mod.z2DeltaMin || 0) + 10); toast('已在尾段追加 10 分钟 Z2', 'ok'); }
      else if (act === 'z2-10') { d.mod.z2DeltaMin = Math.max(-30, (d.mod.z2DeltaMin || 0) - 10); toast('已裁切 10 分钟 Z2', 'ok'); }
      saveState(); renderAll();
    });
  });

  // Render week-scoped archery / cross-sport list
  const archCtlCb = document.getElementById('arch-count-ctl');
  if (archCtlCb) {
    archCtlCb.checked = STATE.settings.archeryCountCtl !== false;
    archCtlCb.onchange = e => { STATE.settings.archeryCountCtl = e.target.checked; saveState(); renderAll(); toast(e.target.checked ? '已开启：射箭 A-TSS 按 0.30 计入等效 CTL' : '已关闭：射箭 A-TSS 仅计入系统疲劳与次日保护', 'info'); };
  }
  const cList = document.getElementById('adj-cross-list');
  const items = STATE.weeklyCrossByWeek[wk.weekNum] || [];
  if (!items.length) {
    cList.innerHTML = '<div class="text-xs text-slate-500 py-2">本周暂无同步或手动登记的射箭/锻炼记录。</div>';
  } else {
    cList.innerHTML = '';
    const bowZh = { recurve: '反曲', compound: '复合', barebow: '光弓', traditional: '传统' };
    items.forEach(rawItem => {
      const item = migrateArcheryItem(rawItem);
      const p = item.parts || { iso: 0, neu: 0, met: 0, stand: 0 };
      const pScale = item.atss > 0 ? (item.atss / Math.max(0.001, 0.38*p.iso + 0.32*p.neu + 0.20*p.met + 0.10*p.stand)) : 0;
      const pIso = Math.round(0.38 * p.iso * pScale), pNeu = Math.round(0.32 * p.neu * pScale);
      const pMet = Math.round(0.20 * p.met * pScale), pStd = Math.max(0, item.atss - pIso - pNeu - pMet);
      const badges = [];
      if (item.hrConfidence === 'low') badges.push('<span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">HR低置信</span>');
      if (item.estimated && item.estimated.N) badges.push('<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">箭数估算</span>');
      const el = document.createElement('div');
      el.className = 'bg-[#0d131d] border border-garmin-border rounded-lg p-2.5 text-xs space-y-1.5';
      el.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <label class="flex items-start gap-2 cursor-pointer flex-1">
            <input type="checkbox" ${item.checked ? 'checked' : ''} class="mt-0.5 accent-rose-500">
            <div>
              <div class="font-semibold text-white flex flex-wrap items-center gap-1.5"><span>🏹 ${esc(item.name)} (${DAY_NAMES[item.dayIdx]})</span>${badges.join('')}</div>
              <div class="text-[11px] text-slate-400 font-mono mt-0.5">${item.T}m · ${item.N}箭 · ${bowZh[item.bow] || item.bow}${item.DW}lb · RPE ${item.RPE}</div>
              <div class="text-[11px] text-slate-400 font-mono">Garmin 原生 ${item.nativeLoad || 0} / <span class="text-rose-400 font-bold">A-TSS ${item.atss}</span> <span class="text-slate-500">(等长${pIso}+神经${pNeu}+代谢${pMet}+姿势${pStd})</span></div>
            </div>
          </label>
          <button type="button" data-edit="1" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-300 shrink-0">编辑</button>
        </div>`;
      el.querySelector('input').addEventListener('change', e => {
        item.checked = e.target.checked;
        const prot = applyArcheryNextDayProtection(wk, item.dayIdx);
        if (item.checked && prot.triggered) {
          toast(`射箭 A-TSS ${prot.dayAtss} ≥ ${prot.thr}：${prot.msg}${prot.heavy ? '（超周目标25%，建议次日改轻松/休息）' : ''}`, 'warn');
        } else if (!item.checked && prot.dayAtss < prot.thr) {
          toast('已取消勾选射箭负荷，若触发过次日保护已自动恢复原课表参数', 'info');
        }
        saveState(); renderAll();
      });
      el.querySelector('[data-edit="1"]').addEventListener('click', () => {
        const body = `
          <div class="grid grid-cols-2 gap-2 text-xs">
            <label>总时长(m)<input type="number" id="ed-arch-t" value="${item.T}" class="w-full mt-1 px-2 py-1 font-mono"></label>
            <label>总箭数<input type="number" id="ed-arch-n" value="${item.N}" class="w-full mt-1 px-2 py-1 font-mono"></label>
            <label>弓种<select id="ed-arch-bow" class="w-full mt-1 px-2 py-1"><option value="recurve" ${item.bow==='recurve'?'selected':''}>反曲</option><option value="compound" ${item.bow==='compound'?'selected':''}>复合</option><option value="barebow" ${item.bow==='barebow'?'selected':''}>光弓</option><option value="traditional" ${item.bow==='traditional'?'selected':''}>传统</option></select></label>
            <label>拉重(lb)<input type="number" id="ed-arch-dw" value="${item.DW}" class="w-full mt-1 px-2 py-1 font-mono"></label>
            <label>RPE(1-10)<input type="number" id="ed-arch-rpe" value="${item.RPE}" step="0.5" min="1" max="10" class="w-full mt-1 px-2 py-1 font-mono"></label>
            <label>场景<select id="ed-arch-scene" class="w-full mt-1 px-2 py-1"><option value="1" ${item.scene==1?'selected':''}>练习 1.0</option><option value="1.08" ${item.scene==1.08?'selected':''}>高温 1.08</option><option value="1.12" ${item.scene==1.12?'selected':''}>比赛 1.12</option></select></label>
          </div>`;
        openModal('编辑射箭训练参数（重算 A-TSS）', body, [
          { label: '取消' },
          {
            label: '保存重算', cls: 'px-4 py-1.5 rounded-lg bg-rose-600 text-xs font-semibold text-white',
            onClick: () => {
              item.T = +document.getElementById('ed-arch-t').value || item.T;
              item.min = item.T;
              item.N = +document.getElementById('ed-arch-n').value || item.N;
              item.bow = document.getElementById('ed-arch-bow').value;
              item.DW = +document.getElementById('ed-arch-dw').value || item.DW;
              item.holdFrac = item.bow === 'compound' ? 0.15 : 0.55;
              item.hold = item.bow === 'compound' ? 5.0 : 3.5;
              item.drawT = item.bow === 'compound' ? 2.5 : 2.0;
              item.RPE = +document.getElementById('ed-arch-rpe').value || item.RPE;
              item.scene = +document.getElementById('ed-arch-scene').value || 1.0;
              const r = calcArcheryLoad(item);
              Object.assign(item, { atss: r.atss, parts: r.parts, estimated: r.estimated, stackedTss: Math.max(item.nativeLoad || 0, r.atss) });
              applyArcheryNextDayProtection(wk, item.dayIdx);
              saveState(); renderAll(); toast(`已更新射箭 A-TSS 为 ${item.atss}`, 'ok');
            }
          }
        ]);
      });
      cList.appendChild(el);
    });
  }
}

// ==================== 9. RENDERING: TAB 3 (HISTORY) & TAB 4 (ANALYTICS) ====================
let chartPmc = null, chartPdc = null, chartEfTrend = null, chartHrCurve = null, chartLactateMeta = null, chartDurability = null, chartRevP = null, chartRevM = null;
let activeAnalyticsSubtab = 'overview';
let analyticsButterflyDays = 28;
let epDisplayUnit = 'watts';
let efTrendOpts = { windowDays: 84, scope: 'all', steadyOnly: true };
let hrCurveAbortCtrl = null;
let activeMetabolicTrack = 'lactate';
let durabilityUiOpts = { exoCarbPerHr: 60, exoDualSource: false, powerPct: 72, loading: 'partial', mealGap: '1.5-3h', phenotype: 'balanced', durationMin: 0 };

const PDC_STD_SECS = [1,5,15,30,60,120,180,240,250,300,360,420,470,480,540,600,720,900,1200,1350,1500,1800,2400,3600,7200,14400];

function buildCurveMap(curve) {
  if (!curve || !curve.secs || !curve.watts) return null;
  const pts = {};
  curve.secs.forEach((sec, i) => { if (curve.watts[i] != null) pts[sec] = curve.watts[i]; });
  return { secs: curve.secs, watts: curve.watts, pts };
}

// A1: Piecewise linear interpolation on 90d PDC + long-duration extrapolation (7200s / 14400s)
function expectedPowerFromCurve(curve, targetSec) {
  if (!curve || !curve.secs || !curve.watts || !curve.secs.length) return null;
  const secs = curve.secs, watts = curve.watts;
  const interpRaw = t => {
    if (t <= secs[0]) return watts[0];
    if (t >= secs[secs.length - 1]) return watts[secs.length - 1];
    for (let i = 1; i < secs.length; i++) {
      if (t >= secs[i - 1] && t <= secs[i]) {
        const ratio = (t - secs[i - 1]) / Math.max(1, secs[i] - secs[i - 1]);
        return watts[i - 1] + (watts[i] - watts[i - 1]) * ratio;
      }
    }
    return watts[watts.length - 1];
  };
  const maxS = secs[secs.length - 1];
  if (targetSec <= maxS) return Math.round(interpRaw(targetSec));
  // Extrapolate >3600s via p7200 = p3600 * (p3600 / p1200)
  const p1200 = interpRaw(1200), p3600 = interpRaw(3600);
  if (!p1200 || !p3600) return Math.round(watts[watts.length - 1]);
  const decay = Math.max(0.75, Math.min(0.98, p3600 / p1200));
  const p7200 = p3600 * decay;
  const p14400 = p7200 * decay;
  if (targetSec <= 7200) return Math.round(p3600 + (p7200 - p3600) * ((targetSec - 3600) / 3600));
  return Math.round(p7200 + (p14400 - p7200) * Math.min(1, (targetSec - 7200) / 7200));
}

// A3: Empirical FTP Criteria Durations (250s RAMP / 470s MAP / 1350s FTP) + PMAX/P60
function computeUpperEnvelopeFtp(curve) {
  if (!curve || !curve.secs || !curve.watts || !curve.secs.length) return null;
  const p5 = expectedPowerFromCurve(curve, 5);
  const p60 = expectedPowerFromCurve(curve, 60);
  const p180 = expectedPowerFromCurve(curve, 180);
  const p250 = expectedPowerFromCurve(curve, 250);   // RAMP criterion
  const p300 = expectedPowerFromCurve(curve, 300);   // 5m MAP
  const p470 = expectedPowerFromCurve(curve, 470);   // MAP criterion
  const p480 = expectedPowerFromCurve(curve, 480);
  const p720 = expectedPowerFromCurve(curve, 720);
  const p1200 = expectedPowerFromCurve(curve, 1200);
  const p1350 = expectedPowerFromCurve(curve, 1350); // FTP criterion (22m30s)
  const p1560 = expectedPowerFromCurve(curve, 1560);
  const p3600 = expectedPowerFromCurve(curve, 3600); // P60

  // Empirical 1350s FTP criterion replaces overestimating flat-plateau blend!
  const ref1350 = p1350 || Math.round((p1200 || 170) * 0.95);
  return {
    ref26: ref1350, // Backward-compatible alias pointing to empirical 1350s criterion
    pdc1350s: ref1350,
    map470s: p470,
    ramp250s: p250,
    pmax5s: p5,
    p1m: p60,
    p5m: p300,
    actual20: p1200,
    actual26: p1560,
    actual60: p3600,
    rawPts: [p180, p250, p300, p470, p720, p1200, p1350, p3600]
  };
}

// A4: Original Public-Standard Normalized W/kg Classification & Rider Profile (no proprietary Riduck table)
function computeWkgProfile(refStats, weightKg, ftp) {
  const w = Math.max(35, Number(weightKg) || 68);
  const p5 = refStats ? refStats.pmax5s : Math.round(ftp * 4.5);
  const p1m = refStats ? refStats.p1m : Math.round(ftp * 1.9);
  const p5m = refStats ? refStats.p5m : Math.round(ftp * 1.2);
  const pFtp = refStats ? refStats.pdc1350s : ftp;

  const wkg5s = +(p5 / w).toFixed(2);
  const wkg1m = +(p1m / w).toFixed(2);
  const wkg5m = +(p5m / w).toFixed(2);
  const wkgFtp = +(pFtp / w).toFixed(2);

  // Mild body-mass normalization around 68kg reference for flat/all-round fairness
  const norm5m = +(wkg5m + (w - 68) * 0.008).toFixed(2);
  let tier = '入门骑游', tierCls = 'bg-slate-700/70 text-slate-200 border border-slate-500/40';
  if (norm5m >= 6.4) { tier = '职业门槛'; tierCls = 'bg-rose-500/20 text-rose-300 border border-rose-500/40'; }
  else if (norm5m >= 5.5) { tier = '区域赛手'; tierCls = 'bg-purple-500/20 text-purple-300 border border-purple-500/40'; }
  else if (norm5m >= 4.7) { tier = '精英业余'; tierCls = 'bg-amber-500/20 text-amber-300 border border-amber-500/40'; }
  else if (norm5m >= 3.9) { tier = '俱乐部车手'; tierCls = 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'; }
  else if (norm5m >= 3.1) { tier = '进阶健身'; tierCls = 'bg-sky-500/20 text-sky-300 border border-sky-500/40'; }

  // Normalized 0..100 scores against amateur-to-elite benchmarks
  const sc5s = Math.min(100, Math.round((wkg5s / 20) * 100));
  const sc1m = Math.min(100, Math.round((wkg1m / 9.5) * 100));
  const sc5m = Math.min(100, Math.round((wkg5m / 6.2) * 100));
  const scFtp = Math.min(100, Math.round((wkgFtp / 5.0) * 100));

  let riderType = '全能型';
  if (sc5s >= scFtp + 15 && sc5s >= sc5m + 10) riderType = '冲刺爆发型';
  else if (scFtp >= sc5s + 12 && sc5m >= sc5s + 8) riderType = '爬坡耐力型';
  else if (scFtp >= sc5m + 8) riderType = '计时巡航型';
  else if (sc1m >= scFtp + 12) riderType = '突围进攻型';

  return {
    weight: w, norm5m, tier, tierCls, riderType,
    dims: [
      { k: 'PMAX (5s)', w: p5, wkg: wkg5s, sc: sc5s, col: 'bg-rose-500' },
      { k: '无氧 (1m)', w: p1m, wkg: wkg1m, sc: sc1m, col: 'bg-amber-500' },
      { k: 'MAP (5m)', w: p5m, wkg: wkg5m, sc: sc5m, col: 'bg-purple-500' },
      { k: 'FTP (1350s)', w: pFtp, wkg: wkgFtp, sc: scFtp, col: 'bg-sky-500' }
    ]
  };
}

// Bonus 2: Pure-Frontend .zwo XML Workout Parser
function parseZwoXml(xmlText, fileName = 'custom.zwo') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('无效的 .zwo XML 文件');
  const name = (doc.querySelector('name')?.textContent || fileName.replace(/\.zwo$/i, '')).trim().slice(0, 60);
  const wNode = doc.querySelector('workout');
  if (!wNode) throw new Error('未找到 <workout> 分段节点');
  const segs = [];
  for (const el of Array.from(wNode.children)) {
    const tag = el.tagName;
    const attr = (k, def = null) => el.getAttribute(k) ?? el.getAttribute(k.toLowerCase()) ?? def;
    const cad = attr('Cadence') ? Math.round(Number(attr('Cadence'))) : null;
    if (tag === 'Warmup' || tag === 'Cooldown' || tag === 'Ramp') {
      const dur = Math.max(10, Math.round(Number(attr('Duration', 300))));
      const pLo = Number(attr('PowerLow', 0.55)), pHi = Number(attr('PowerHigh', tag === 'Cooldown' ? 0.45 : 0.75));
      const tCode = tag === 'Cooldown' ? 'C' : 'W';
      segs.push([tCode, dur, +pLo.toFixed(3), +pHi.toFixed(3), 'r', cad, tCode, 0]);
    } else if (tag === 'SteadyState') {
      const dur = Math.max(10, Math.round(Number(attr('Duration', 300))));
      const p = Number(attr('Power', 0.70));
      const isRec = p < 0.60 ? 1 : 0;
      segs.push(['S', dur, +p.toFixed(3), +p.toFixed(3), 'r', cad, p >= 0.80 ? 'M' : (isRec ? 'R' : 'W'), isRec]);
    } else if (tag === 'IntervalsT') {
      const reps = Math.max(1, Math.min(30, Math.round(Number(attr('Repeat', 3)))));
      const onD = Math.max(10, Math.round(Number(attr('OnDuration', 60))));
      const offD = Math.max(10, Math.round(Number(attr('OffDuration', 60))));
      const onP = Number(attr('OnPower', 1.0)), offP = Number(attr('OffPower', 0.55));
      const cadRest = attr('CadenceResting') ? Math.round(Number(attr('CadenceResting'))) : null;
      for (let i = 0; i < reps; i++) {
        segs.push(['I', onD, +onP.toFixed(3), +onP.toFixed(3), 'r', cad, 'M', 0]);
        segs.push(['I', offD, +offP.toFixed(3), +offP.toFixed(3), 'r', cadRest, 'R', 1]);
      }
    } else if (tag === 'FreeRide') {
      const dur = Math.max(30, Math.round(Number(attr('Duration', 300))));
      segs.push(['F', dur, 0, 0, 'n', cad, 'M', 0]);
    }
  }
  if (!segs.length) throw new Error('未解析出任何有效功率分段');
  const met = calcMetricsFromSegments(segs);
  const maxP = Math.round(Math.max(...segs.map(s => s[4] === 'r' ? Math.max(s[2], s[3]) : 0.65)) * 100);
  const minSeg = Math.min(...segs.map(s => s[1]));
  const id = 'ZWO_' + Date.now().toString(36).toUpperCase();
  const workout = {
    id, f: 'custom', n: `[导入] ${name}`, cat: maxP >= 90 ? 'HIGH-INTENSITY' : (maxP >= 78 ? 'MEDIUM-INTENSITY' : 'LOW-INTENSITY'),
    p: maxP >= 90 ? 'THRD' : (maxP >= 78 ? 'TEMPO' : 'BASE'),
    int: maxP >= 90 ? 'HIGH' : (maxP >= 78 ? 'MEDIUM' : 'LOW'),
    dm: met.durationMin, realDm: met.durationMin, tss: met.tss, realTss: met.tss,
    lv: 6, mlv: 1, tier: 1, tc: 1, obj: ['CUSTOM'], cm: 'ERG', ms: minSeg, mp: maxP,
    cad: segs.map(s => s[5]).filter(Boolean), pureCT: 0, whs: met.workHiMin * 60,
    mut: ['KEEP', 'MOVE_WITHIN_WEEK', 'REDUCE_DURATION'], out: 'SUPPORTED', oalt: [],
    rs: segs.some(s => s[7] === 1) ? { recSegs: segs.filter(s => s[7] === 1).length } : null,
    tr: null, segs
  };
  return workout;
}



