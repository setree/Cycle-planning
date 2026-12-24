// ==================== ARCHERY A-TSS 4-COMPONENT LOAD ENGINE (v1.1) ====================
function calcArcheryLoad(o = {}) {
  const clampV = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const bow = o.bow || 'recurve';
  const isCompound = bow === 'compound';
  const T = +o.T || +o.min || 0;
  const rawN = o.N != null && o.N !== '' ? +o.N : null;
  const N = rawN != null ? rawN : Math.round(T * 1.2);
  if (T < 5 || N < 1) {
    return { atss: 0, parts: { iso: 0, neu: 0, met: 0, stand: 0 }, N: 0, T: Math.max(0, T), RPE: 6, estimated: { N: !rawN, HR: true, steps: true }, hrConfidence: 'low' };
  }
  const DW = +o.DW || (isCompound ? 48 : 34);
  const drawT = +o.drawT || (isCompound ? 2.5 : 2.0);
  const hold = +o.hold || (isCompound ? 5.0 : 3.5);
  const frac = (o.holdFrac != null && o.holdFrac !== '') ? +o.holdFrac : (isCompound ? 0.15 : 0.55);
  const RPE = clampV(+(o.RPE ?? o.rpe ?? (isCompound ? 5.5 : 6)), 1, 10);
  const scene = +o.scene || 1.0;
  const steps = (o.steps != null && o.steps !== '') ? +o.steps : Math.round(T * 25);
  const lowHR = o.hrConfidence === 'low' || !o.HRavg;
  const HRrest = +o.HRrest || (typeof STATE !== 'undefined' && STATE.settings ? STATE.settings.rhr : 54) || 54;
  const LTHR = +o.LTHR || (typeof STATE !== 'undefined' && STATE.settings ? STATE.settings.lthr : 172) || 172;
  const HRr = lowHR ? 0.30 : clampV((+o.HRavg - HRrest) / Math.max(40, LTHR - HRrest), 0, 1.2);

  const REF_ISO = 15900, REF_MET = 0.545;
  const isoPerArrow = drawT * 0.5 * DW + hold * DW * frac;
  const isoN = (N * isoPerArrow) / REF_ISO;
  const neuN = Math.sqrt(N / 150) * scene;
  const metN = (T / 120) * (0.3 + 0.7 * HRr) / REF_MET;
  const standN = (T / 120) * (0.4 + 0.6 * Math.min(1, steps / 6000));
  const Index = 0.38 * isoN + 0.32 * neuN + 0.20 * metN + 0.10 * standN;
  const atss = Math.round(80 * Index * (RPE / 6));

  return {
    atss,
    parts: { iso: +isoN.toFixed(3), neu: +neuN.toFixed(3), met: +metN.toFixed(3), stand: +standN.toFixed(3) },
    N, T, RPE, DW, drawT, hold, holdFrac: frac, steps, scene, bow,
    estimated: { N: rawN == null, HR: lowHR, steps: o.steps == null || o.steps === '' },
    hrConfidence: lowHR ? 'low' : 'ok'
  };
}

function migrateArcheryItem(item) {
  if (!item) return item;
  if (item.T == null || item.atss == null || !item.parts) {
    item.T = item.T || item.min || 60;
    item.bow = item.bow || (/复合|compound/i.test(item.name || '') ? 'compound' : 'recurve');
    item.RPE = item.RPE ?? item.rpe ?? (item.bow === 'compound' ? 5.5 : 6);
    item.hrConfidence = item.hrConfidence || 'low';
    const r = calcArcheryLoad(item);
    item.N = r.N; item.DW = r.DW; item.hold = r.hold; item.holdFrac = r.holdFrac;
    item.drawT = r.drawT; item.steps = r.steps; item.scene = r.scene;
    item.atss = r.atss; item.parts = r.parts; item.estimated = r.estimated;
    item.stackedTss = Math.max(item.nativeLoad || 0, r.atss);
  }
  return item;
}

function applyArcheryNextDayProtection(wk, dayIdx) {
  if (!wk || !wk.days || dayIdx >= 6) return { triggered: false, heavy: false, dayAtss: 0, thr: 50, mode: 'none', msg: '', doms48h: false };
  const arr = (STATE.weeklyCrossByWeek[wk.weekNum] || []).map(migrateArcheryItem);
  const dayAtss = arr.filter(x => x.checked && x.dayIdx === dayIdx).reduce((s, x) => s + (x.atss || 0), 0);
  const wkTarget = wk.targetWkTss || 400;
  const thr = Math.max(50, Math.round(0.12 * wkTarget));
  const heavy = dayAtss >= Math.round(0.25 * wkTarget);
  const nextD = wk.days[dayIdx + 1];
  const day2D = dayIdx + 2 <= 6 ? wk.days[dayIdx + 2] : null;
  const doms48h = !!(heavy && day2D && day2D.role === 'HI' && day2D.workoutId && !day2D.skipped);
  let triggered = false, mode = 'none', msg = '';
  if (dayAtss >= thr && nextD && nextD.role === 'HI' && nextD.workoutId && !nextD.skipped) {
    const nextW = CATALOG_BY_ID[nextD.workoutId];
    if (!nextD._archProtPrev) nextD._archProtPrev = JSON.parse(JSON.stringify(nextD.mod || {}));
    // v17.0: Prefer reducing reps first (lowers total load & duration), then stretchBand, then manual advice
    if (nextW && Array.isArray(nextW.mut) && nextW.mut.includes('REDUCE_REPETITIONS')) {
      nextD.mod.repDelta = Math.max(-2, (nextD._archProtPrev.repDelta || 0) - 1);
      triggered = true; mode = 'rep'; msg = '次日高强度已自动减 1 组主项降载';
    } else if (nextW && nextW.rs && nextW.rs.recSegs > 0) {
      nextD.mod.stretchBand = 2;
      triggered = true; mode = 'stretch'; msg = '次日高强度恢复段已切入 Band 2（拉长组间恢复）';
    } else {
      triggered = true; mode = 'advice'; msg = '次日高强度无减组/恢复拉伸位，建议手动换为轻松有氧或休息';
    }
    if (doms48h) msg += '（重箭量提示：后天亦为高强，注意 48h 延迟性酸痛）';
  } else if (dayAtss < thr && nextD && nextD._archProtPrev) {
    nextD.mod = JSON.parse(JSON.stringify(nextD._archProtPrev));
    delete nextD._archProtPrev;
  }
  return { triggered, heavy, dayAtss, thr, mode, msg, doms48h };
}

function countWorkSets(w) {
  if (!w || !w.segs) return 0;
  const m = w.segs.filter(s => s[6] === 'M' && s[7] === 0).length;
  return m || w.segs.filter(s => s[0] === 'I' && s[7] === 0).length;
}
function chartReady(canvasId, msg = '图表库未加载（离线模式），以下核心数据与排课仍完全可用') {
  const c = document.getElementById(canvasId);
  if (!c) return false;
  const fbId = canvasId + '__offline_fb';
  if (typeof Chart !== 'undefined') {
    c.style.display = '';
    const fb = document.getElementById(fbId);
    if (fb && fb.remove) fb.remove();
    return true;
  }
  c.style.display = 'none';
  if (!document.getElementById(fbId) && c.insertAdjacentHTML) {
    c.insertAdjacentHTML('afterend', `<div id="${fbId}" class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">${msg}</div>`);
  }
  return false;
}

function localDateStr(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function defaultState() {
  const now = new Date();
  const day = now.getDay();
  const diffToMon = (day === 0 ? -6 : 1 - day);
  const mon = new Date(now);
  mon.setDate(now.getDate() + diffToMon);
  const startDate = localDateStr(mon);
  return {
    settings: {
      ftp: 180, prevFtp: 180, weight: 68,
      ftpBasis: { value: 180, source: 'manual', cert: 'self_reported', appliedAt: '', alternatives: {} },
      ftpShockWeeksLeft: 0, ftpShockStartWeek: 0, ftpShockEndWeek: 0, maxHr: 190, rhr: 54, lthr: 172,
      icuId: '', icuKey: '', icuProxy: '', icuKeySessionOnly: false, holidayNotePlaceholder: false, singlePointPower: false, archeryCountCtl: true, autoFillCadence: false, llmProvider: 'none', llmKey: '', llmBaseUrl: '', llmModel: '', llmProfiles: { deepseek: { baseUrl: '', model: '' }, gemini: { baseUrl: '', model: '' }, openai_compat: { baseUrl: '', model: '' } }, garminProxy: '', garminKey: ''
    },
    planConfig: {
      startDate, weeks: 12, goalMode: 'build', specialtyType: 'climb', _savedCadFilter: null, altSat: true, deloadLock: true, gentleDeload: false, raceTaper: false, raceDate: '',
      trainDays: [0, 1, 3, 4, 5], longDays: [5], hiPref: 'auto',
      filters: { allowMicro: false, allowAbnormalCad: false, allowPowerMode: false, enableFtpTest: false, allowApplied: true },
      limits: {
        wdDurEn: true, wdDurMax: 90,
        wdTssEn: true, wdTssMin: 60, wdTssMax: 90,
        satDurEn: true, satDurMin: 120, satDurMax: 240,
        wkTssEn: true, wkTssMin: 350, wkTssMax: 500
      }
    },
    plan: null,
    activeWeek: 1,
    selectedDayIdx: 0,
    workoutsViewMode: 'single', // 'single' | 'overview',
    weeklyCrossByWeek: {}, // { [weekNum]: [{ id, dayIdx, name, min, nativeLoad, rpe, stackedTss, checked }] }
    undoByWeek: {}, // { [weekNum]: [daysSnapshotJSON, ...] }
    garminWellness: null,
    activities: [],
    wellness: [],
    powerCurve90d: null,
    powerCurveIndoor90d: null,
    customWorkouts: [],
    remoteWorkoutStubs: {},
    bodyStatus: { code: 'ok', date: '' },
    injuryLog: [],
    dismissedProposals: [],
    remotePlannedEvents: [],
    refFtpStats: null,
    selectedActivityId: null,
    coachChat: [],
    fuelingConfig: defaultFuelingConfig(),
    fuelingPantry: defaultFuelingPantry(),
    hrCurveCache: { schemaVersion: 2, windowDays: 90, computedAt: '', activities: {}, lastError: null },
    lactateTests: [],
    durabilitySim: { powerPct: 75, exoCarbPerHr: 45, exoDualSource: true, loading: 'normal', mealGap: '1.5-3h', phenotype: 'balanced', vo2maxOverride: 0, vlamaxOverride: 0 }
  };
}

const FUEL_PRESETS = {
  gelMain: {
    normal: { label: '普通能量胶 (单糖)', carb: 22, sodium: 50, dual: false },
    dual: { label: '双效能量胶 (1:0.8)', carb: 40, sodium: 60, dual: true },
    electrolyte: { label: '电解质能量胶', carb: 22, sodium: 200, dual: false }
  },
  gelCaff: {
    caff: { label: '咖啡因能量胶', carb: 25, sodium: 50, caff: 75, dual: false },
    dual_caff: { label: '双效咖啡因胶', carb: 40, sodium: 60, caff: 100, dual: true }
  },
  drink: {
    elec_powder: { label: '电解质粉', carb: 0, sodium: 500, dual: false },
    carb_drink: { label: '等渗碳水电解质粉', carb: 35, sodium: 500, dual: false },
    effervescent: { label: '电解质泡腾片', carb: 2, sodium: 350, dual: false }
  },
  saltCap: {
    salt_std: { label: '标准盐丸', sodium: 250 },
    salt_hi: { label: '高钠盐丸', sodium: 350 }
  },
  solid: {
    oat_bar: { label: '燕麦棒/能量棒', carb: 35, sodium: 120 },
    chews: { label: '能量糖', carb: 24, sodium: 70 },
    banana: { label: '香蕉 (1根)', carb: 25, sodium: 1 },
    cracker: { label: '苏打/能量饼干', carb: 30, sodium: 180 },
    rice_cake: { label: '自制米饼/饭团', carb: 32, sodium: 150 }
  }
};

const RACE_BREAKFAST_ITEMS = [
  { id: 'rice', name: '白米饭 / 稠粥 (1碗)', carb: 40, protein: 3, fat: 0.5 },
  { id: 'toast', name: '白吐司 / 面包 (1片)', carb: 15, protein: 2.5, fat: 1 },
  { id: 'bagel', name: '馒头 / 贝果 (1个)', carb: 45, protein: 7, fat: 1.5 },
  { id: 'oats', name: '即食燕麦 (50g干重)', carb: 33, protein: 6, fat: 3.5 },
  { id: 'banana', name: '熟香蕉 (1根)', carb: 25, protein: 1, fat: 0.3 },
  { id: 'honey', name: '蜂蜜 / 果酱 (1勺)', carb: 15, protein: 0, fat: 0 },
  { id: 'drink', name: '运动饮料 / 果汁 (350ml)', carb: 25, protein: 0, fat: 0 },
  { id: 'egg', name: '水煮蛋 (1个·低脂蛋白)', carb: 0, protein: 6, fat: 5 }
];

function defaultFuelingConfig() {
  return {
    mode: 'outdoor', // 'indoor' | 'outdoor' | 'race'
    indoorDurMin: 75,
    indoorZone: 'Z3',
    indoorHeat: 'normal', // 'cool_fan' | 'normal' | 'hot_humid'
    mealGap: '1.5-3h', // '<1.5h' | '1.5-3h' | '>3h_fasted'
    indoorStartHour: 19,
    indoorCaffEnabled: false,
    distanceKm: 90,
    elevationM: 800,
    avgSpeedKmh: 28,
    durationOverrideMin: 0,
    zone: 'Z3', // 'Z2' | 'Z3' | 'Z4' | 'Z5+'
    temp: 'moderate', // 'cool' | 'moderate' | 'hot'
    sweatRate: 'med', // 'low' | 'med' | 'high'
    saltySweat: false,
    bottleMl: 600,
    carryLimitPerLeg: 2,
    refillStops: 1,
    carrySpareGel: true,
    midBreakfast: false,
    midBreakfastMin: 90,
    midBreakfastType: 'light_carb', // 'light_carb' | 'heavy_protein_fat'
    midBreakfastCarb: 70,
    racePreHours: 2, // 1 | 2 | 3
    raceBreakfast: { rice: 1, toast: 2, bagel: 0, oats: 0, banana: 1, honey: 1, drink: 1, egg: 1 },
    gelMain: { preset: 'dual', carb: 40, sodium: 60, dual: true },
    gelCaff: { enabled: true, preset: 'caff', carb: 25, sodium: 50, caff: 75, dual: false },
    drink: { preset: 'elec_powder', carb: 0, sodium: 500, dual: false },
    saltCap: { enabled: true, preset: 'salt_std', sodium: 250 },
    solid: { enabled: true, preset: 'oat_bar', carb: 35, sodium: 120 }
  };
}

function mergeFuelingConfig(raw) {
  const def = defaultFuelingConfig();
  if (!raw || typeof raw !== 'object') return def;
  return {
    ...def,
    ...raw,
    raceBreakfast: { ...def.raceBreakfast, ...(raw.raceBreakfast || {}) },
    gelMain: { ...def.gelMain, ...(raw.gelMain || {}) },
    gelCaff: { ...def.gelCaff, ...(raw.gelCaff || {}) },
    drink: { ...def.drink, ...(raw.drink || {}) },
    saltCap: { ...def.saltCap, ...(raw.saltCap || {}) },
    solid: { ...def.solid, ...(raw.solid || {}) }
  };
}

function getWeekByNum(wNum, plan = STATE.plan) {
  if (!plan || !plan.weeks || !plan.weeks.length) return null;
  return plan.weeks.find(w => w.weekNum === wNum) || null;
}
function getActiveWeekIdx(plan = STATE.plan) {
  if (!plan || !plan.weeks || !plan.weeks.length) return -1;
  const idx = plan.weeks.findIndex(w => w.weekNum === STATE.activeWeek);
  return idx >= 0 ? idx : 0;
}
function getActiveWeek(plan = STATE.plan) {
  const idx = getActiveWeekIdx(plan);
  return idx >= 0 ? plan.weeks[idx] : null;
}
// B3/v16.3: Backfill missing date on legacy pre-v16.2 archery items from a plan's weekNum+dayIdx
function backfillCrossDates(plan = STATE.plan) {
  if (!STATE.weeklyCrossByWeek || !plan || !Array.isArray(plan.weeks)) return;
  for (const [wn, arr] of Object.entries(STATE.weeklyCrossByWeek)) {
    if (!Array.isArray(arr)) continue;
    const wk = plan.weeks.find(w => w.weekNum === +wn);
    if (!wk || !Array.isArray(wk.days)) continue;
    for (const it of arr) {
      if (it && !it.date && wk.days[it.dayIdx]) it.date = wk.days[it.dayIdx].date;
    }
  }
}
// B3: Re-map cross-sport/archery items by real calendar date when plan changes (with legacy backfill)
function remapCrossByDate(weeks, oldPlan = STATE.plan) {
  backfillCrossDates(oldPlan);
  const allItems = Object.values(STATE.weeklyCrossByWeek || {}).flat().filter(Boolean);
  const nextMap = {};
  let dropped = 0;
  for (const it of allItems) {
    if (!it.date) { dropped++; continue; }
    const wk = (weeks || []).find(w => it.date >= w.startDate && it.date <= addDays(w.startDate, 6));
    if (!wk) { dropped++; continue; }
    const dayIdx = Math.max(0, Math.min(6, dateDiffDays(it.date, wk.startDate)));
    if (!nextMap[wk.weekNum]) nextMap[wk.weekNum] = [];
    if (!nextMap[wk.weekNum].some(e => e.id === it.id)) {
      nextMap[wk.weekNum].push({ ...it, dayIdx });
    }
  }
  STATE.weeklyCrossByWeek = nextMap;
  return dropped;
}

let STATE = defaultState();
let _saveWarned = false;
function defaultFuelingPantry() {
  return [
    { id: 'sku_gel_main', name: '普通能量胶 (单糖)', category: 'gel', carb: 22, sodium: 50, caff: 0, dual: false, stock: 6, price: 12 },
    { id: 'sku_gel_caff', name: '咖啡因胶 (75mg)', category: 'caff_gel', carb: 25, sodium: 50, caff: 75, dual: false, stock: 4, price: 16 },
    { id: 'sku_drink_elec', name: '电解质粉 (每壶)', category: 'drink', carb: 0, sodium: 500, caff: 0, dual: false, stock: 10, price: 5 },
    { id: 'sku_salt_std', name: '标准盐丸', category: 'salt', carb: 0, sodium: 250, caff: 0, dual: false, stock: 20, price: 1.5 },
    { id: 'sku_solid_oat', name: '燕麦能量棒', category: 'solid', carb: 35, sodium: 120, caff: 0, dual: false, stock: 4, price: 10 }
  ];
}

function sanitizeFuelingPantry(arr, allowEmpty = false) {
  if (!Array.isArray(arr)) return allowEmpty ? [] : defaultFuelingPantry();
  if (!arr.length) return allowEmpty ? [] : defaultFuelingPantry();
  const validCats = ['gel', 'caff_gel', 'drink', 'salt', 'solid'];
  const clamp = (v, lo, hi, def = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
  };
  const out = [];
  const seen = new Set();
  for (let i = 0; i < arr.length && out.length < 40; i++) {
    const raw = arr[i];
    if (!raw || typeof raw !== 'object') continue;
    const cat = validCats.includes(raw.category) ? raw.category : 'gel';
    const rawId = String(raw.id || `sku_${i}_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || `sku_${i}`;
    if (seen.has(rawId)) continue;
    seen.add(rawId);
    const name = String(raw.name || '未命名补给品').trim().slice(0, 32) || '未命名补给品';
    out.push({
      id: rawId,
      name,
      category: cat,
      carb: Math.round(clamp(raw.carb, 0, 120, 0)),
      sodium: Math.round(clamp(raw.sodium, 0, 2000, 0)),
      caff: Math.round(clamp(raw.caff, 0, 300, 0)),
      dual: !!raw.dual,
      stock: Math.round(clamp(raw.stock, 0, 999, 0)),
      price: Math.round(clamp(raw.price, 0, 999, 0) * 10) / 10
    });
  }
  return out.length ? out : (allowEmpty ? [] : defaultFuelingPantry());
}

function loadState() {
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    let migratedLegacy = false;
    if (raw) {
      try {
        if (localStorage.getItem(LEGACY_STORAGE_KEY) !== null) {
          localStorage.removeItem(LEGACY_STORAGE_KEY);
        }
      } catch (_) {}
    } else {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) { raw = legacyRaw; migratedLegacy = true; }
    }
    if (raw) {
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch (parseErr) {
        try { localStorage.setItem(STORAGE_KEY + '_corrupt', raw); } catch (_) {}
        setTimeout(() => toast('本地档案损坏，已备份原文至 _corrupt 键并重置默认状态', 'err'), 300);
        return;
      }
      STATE = {
        ...defaultState(),
        ...parsed,
        settings: { ...defaultState().settings, ...(parsed.settings || {}) },
        planConfig: {
          ...defaultState().planConfig,
          ...(parsed.planConfig || {}),
          filters: { ...defaultState().planConfig.filters, ...((parsed.planConfig || {}).filters || {}) },
          limits: { ...defaultState().planConfig.limits, ...((parsed.planConfig || {}).limits || {}) }
        },
        fuelingConfig: mergeFuelingConfig(parsed.fuelingConfig),
        fuelingPantry: sanitizeFuelingPantry(parsed.fuelingPantry),
        hrCurveCache: {
          ...defaultState().hrCurveCache,
          ...(parsed.hrCurveCache && typeof parsed.hrCurveCache === 'object' ? parsed.hrCurveCache : {}),
          activities: { ...((parsed.hrCurveCache && typeof parsed.hrCurveCache.activities === 'object') ? parsed.hrCurveCache.activities : {}) }
        },
        lactateTests: sanitizeLactateTests(parsed.lactateTests),
        injuryLog: sanitizeInjuryLog(parsed.injuryLog),
        bodyStatus: sanitizeBodyStatus(parsed.bodyStatus),
        durabilitySim: {
          ...defaultState().durabilitySim,
          ...(parsed.durabilitySim && typeof parsed.durabilitySim === 'object' ? parsed.durabilitySim : {})
        }
      };
      // v0.1.9.8 S1: Sanitize persisted plan day mod & _returnRamp metadata
      if (STATE.plan && Array.isArray(STATE.plan.weeks)) {
        const cleanDayMeta = d => {
          if (!d || typeof d !== 'object') return;
          d.mod = typeof sanitizeDayMod === 'function' ? sanitizeDayMod(d.mod) : {};
          if (d._returnRamp != null) {
            const cleanRamp = typeof sanitizeReturnRampMeta === 'function' ? sanitizeReturnRampMeta(d._returnRamp) : null;
            if (cleanRamp) d._returnRamp = cleanRamp;
            else delete d._returnRamp;
          }
        };
        STATE.plan.weeks.forEach(wk => {
          if (!wk || typeof wk !== 'object') return;
          if (Array.isArray(wk.days)) wk.days.forEach(cleanDayMeta);
          if (Array.isArray(wk.originalDays)) wk.originalDays.forEach(cleanDayMeta);
        });
      }
    }
    if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
    if (Array.isArray(STATE.customWorkouts)) {
      STATE.customWorkouts.forEach(cw => {
        if (!CATALOG_BY_ID[cw.id]) { WORKOUT_CATALOG.push(cw); CATALOG_BY_ID[cw.id] = cw; }
      });
    }
    if (STATE.remoteWorkoutStubs && typeof STATE.remoteWorkoutStubs === 'object') {
      Object.values(STATE.remoteWorkoutStubs).forEach(st => {
        if (st && st.id && !CATALOG_BY_ID[st.id]) CATALOG_BY_ID[st.id] = st;
      });
    }
    if (Array.isArray(STATE.remotePlannedEvents) && STATE.remotePlannedEvents.length) {
      STATE.remotePlannedEvents.forEach(ev => {
        try { resolveRemoteWorkoutToLocal(ev); } catch (_) {}
      });
    }
    if (!STATE.settings.ftpBasis || !STATE.settings.ftpBasis.value) {
      STATE.settings.ftpBasis = { value: STATE.settings.ftp || 180, source: 'manual', cert: 'self_reported', appliedAt: '', alternatives: {} };
    }
    let legacySRaw = null;
    try { legacySRaw = sessionStorage.getItem(LEGACY_SESSION_SECRET_KEY); } catch (_) {}
    if (STATE.settings.icuKeySessionOnly) {
      let sRaw = null;
      try { sRaw = sessionStorage.getItem(SESSION_SECRET_KEY); } catch (_) {}
      let migratedLegacySecret = false;
      if (!sRaw && legacySRaw) {
        sRaw = legacySRaw;
        migratedLegacySecret = true;
      }
      if (sRaw) {
        const sec = JSON.parse(sRaw);
        STATE.settings.icuKey = sec.icuKey || '';
        STATE.settings.llmKey = sec.llmKey || '';
        STATE.settings.garminKey = sec.garminKey || '';
        if (migratedLegacySecret) {
          try { sessionStorage.setItem(SESSION_SECRET_KEY, sRaw); } catch (_) {}
        }
      }
    }
    if (legacySRaw !== null) {
      try { sessionStorage.removeItem(LEGACY_SESSION_SECRET_KEY); } catch (_) {}
    }
    if (migratedLegacy) {
      saveState();
      try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch (_) {}
    }
  } catch (e) {
    setTimeout(() => toast('读取本地存储受限，当前仅在内存运行', 'warn'), 300);
  }
}
function saveState() {
  try {
    const persist = JSON.parse(JSON.stringify(STATE));
    if (STATE.settings.icuKeySessionOnly) {
      sessionStorage.setItem(SESSION_SECRET_KEY, JSON.stringify({
        icuKey: STATE.settings.icuKey || '',
        llmKey: STATE.settings.llmKey || '',
        garminKey: STATE.settings.garminKey || ''
      }));
      persist.settings.icuKey = '';
      persist.settings.llmKey = '';
      persist.settings.garminKey = '';
    } else {
      try { sessionStorage.removeItem(SESSION_SECRET_KEY); } catch (_) {}
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persist));
    _saveWarned = false;
  } catch (e) {
    if (!_saveWarned) {
      _saveWarned = true;
      toast('本地保存失败（可能超出浏览器存储配额或处于隐私模式），请及时导出 JSON 备份', 'err');
    }
  }
}

// ==================== 3. UI HELPERS (TOAST & MODAL) ====================
function toast(msg, type = 'info') {
  const box = document.getElementById('toast-box');
  const el = document.createElement('div');
  const colors = {
    info: 'bg-slate-800 border-sky-500/50 text-sky-200',
    ok: 'bg-emerald-950/95 border-emerald-500/60 text-emerald-200',
    warn: 'bg-amber-950/95 border-amber-500/60 text-amber-200',
    err: 'bg-rose-950/95 border-rose-500/60 text-rose-200'
  };
  el.className = `pointer-events-auto px-4 py-2.5 rounded-xl border text-xs font-medium shadow-xl transition ${colors[type] || colors.info}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3400);
}

let _modalPrevFocus = null;
function _getModalFocusable() {
  const dlg = document.getElementById('modal-backdrop');
  if (!dlg) return [];
  return Array.from(dlg.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter(el => el.offsetParent !== null);
}
function _onModalKeydown(e) {
  const bd = document.getElementById('modal-backdrop');
  if (!bd || bd.classList.contains('hidden')) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key === 'Tab') {
    const focusables = _getModalFocusable();
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !bd.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !bd.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
}
function openModal(title, bodyHtml, actions) {
  const bd = document.getElementById('modal-backdrop');
  if (bd.classList.contains('hidden')) _modalPrevFocus = document.activeElement || null;
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  const actBox = document.getElementById('modal-actions');
  actBox.innerHTML = '';
  actions.forEach(a => {
    const btn = document.createElement('button');
    btn.className = a.cls || 'px-3.5 py-1.5 rounded-lg bg-slate-700 text-xs font-semibold text-white';
    btn.textContent = a.label;
    btn.addEventListener('click', () => { if (a.onClick) a.onClick(); if (!a.keepOpen) closeModal(); });
    actBox.appendChild(btn);
  });
  bd.classList.remove('hidden');
  document.addEventListener('keydown', _onModalKeydown);
  const focusables = _getModalFocusable();
  if (focusables.length) focusables[0].focus();
}
function closeModal() {
  const bd = document.getElementById('modal-backdrop');
  if (bd) bd.classList.add('hidden');
  document.removeEventListener('keydown', _onModalKeydown);
  if (_modalPrevFocus && typeof _modalPrevFocus.focus === 'function') {
    try { _modalPrevFocus.focus(); } catch (_) {}
  }
  _modalPrevFocus = null;
}
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-backdrop').addEventListener('click', e => { if (e.target.id === 'modal-backdrop' || e.target.id === 'modal-center') closeModal(); });

