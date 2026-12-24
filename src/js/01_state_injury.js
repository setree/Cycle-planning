// ==================== 1. EMBEDDED 133 RIDUCK + 3 OUTDOOR TEMPLATES ====================
const WORKOUT_CATALOG = __CATALOG_JSON__;
const CATALOG_BY_ID = Object.fromEntries(WORKOUT_CATALOG.map(w => [w.id, w]));

// ==================== 2. PERSISTENT STATE (AUTO-SAVE) ====================
const APP_VERSION = 'v0.1.9.8';
const isRideType = t => /Ride$/i.test(String(t || ''));
const zoneSec = z => { const v = (typeof z === 'number') ? z : (z && z.secs != null ? z.secs : 0); return (Number.isFinite(Number(v)) && Number(v) > 0) ? Number(v) : 0; };
const hasOwnKey = (obj, k) => !!(obj && typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k));
const VALID_BODY_CODES = new Set(['ok', 'doms', 'joint', 'neck_up', 'neck_down']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function isValidIsoDate(s) {
  if (typeof s !== 'string') return false;
  const d = s.slice(0, 10);
  if (!ISO_DATE_RE.test(d)) return false;
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)), day = Number(d.slice(8, 10));
  if (m < 1 || m > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day;
}

const VALID_RAMP_TYPES = new Set(['illness', 'injury']);
const VALID_RAMP_DAYS_OFF = new Set(['1_3', '4_7', '8_plus']);
const VALID_RAMP_STATUSES = new Set(['active', 'pending', 'done', 'regressed', 'hold']);

function sanitizeDayMod(mod) {
  if (!mod || typeof mod !== 'object' || Array.isArray(mod)) return {};
  const out = {};
  if (hasOwnKey(mod, 'repDelta') && mod.repDelta !== '' && mod.repDelta != null) {
    const n = Number(mod.repDelta);
    if (Number.isFinite(n)) out.repDelta = Math.max(-2, Math.min(2, Math.round(n)));
  }
  if (hasOwnKey(mod, 'stretchBand') && mod.stretchBand !== '' && mod.stretchBand != null) {
    const n = Number(mod.stretchBand);
    if (Number.isFinite(n)) out.stretchBand = Math.max(1, Math.min(5, Math.round(n)));
  }
  if (hasOwnKey(mod, 'z2DeltaMin') && mod.z2DeltaMin !== '' && mod.z2DeltaMin != null) {
    const n = Number(mod.z2DeltaMin);
    if (Number.isFinite(n)) out.z2DeltaMin = Math.max(-30, Math.min(60, Math.round(n)));
  }
  return out;
}

function sanitizeReturnRampMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const status = (typeof raw.status === 'string' && VALID_RAMP_STATUSES.has(raw.status)) ? raw.status : null;
  if (!status) return null;
  const type = (typeof raw.type === 'string' && VALID_RAMP_TYPES.has(raw.type)) ? raw.type : 'illness';
  const daysOff = (typeof raw.daysOff === 'string' && VALID_RAMP_DAYS_OFF.has(raw.daysOff)) ? raw.daysOff : '4_7';
  const site = (typeof raw.site === 'string' && typeof INJURY_SITE_META === 'object' && hasOwnKey(INJURY_SITE_META, raw.site)) ? raw.site : null;
  const rawStep = Number(raw.step);
  const stepMin = status === 'hold' ? 0 : 1;
  const step = Number.isFinite(rawStep) ? Math.max(stepMin, Math.min(6, Math.round(rawStep))) : stepMin;
  const rawTotal = Number(raw.total);
  const total = Number.isFinite(rawTotal) ? Math.max(1, Math.min(6, Math.round(rawTotal))) : 1;
  const out = { type, daysOff, site, step, total, status };
  if (typeof raw.completedAt === 'string' && isValidIsoDate(raw.completedAt.slice(0, 10))) {
    out.completedAt = raw.completedAt.slice(0, 10);
  }
  if (typeof raw.regressedAt === 'string' && isValidIsoDate(raw.regressedAt.slice(0, 10))) {
    out.regressedAt = raw.regressedAt.slice(0, 10);
  }
  return out;
}
const STORAGE_KEY = 'CP_PLANNING_V21_STATE';
const LEGACY_STORAGE_KEY = 'CAD_PLANNING_V21_STATE';
const SESSION_SECRET_KEY = 'CP_PLANNING_SESSION_SECRETS';
const LEGACY_SESSION_SECRET_KEY = 'CAD_PLANNING_SESSION_SECRETS';
const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

// V1: Shared lactate sample sanitizer (keeps only finite 50–600W & 0.4–20 mmol/L objects)
function sanitizeLactateTests(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const pt of arr) {
    if (!pt || typeof pt !== 'object') continue;
    const p = Number(pt.power);
    const l = Number(pt.lactate);
    if (!Number.isFinite(p) || !Number.isFinite(l)) continue;
    if (p < 50 || p > 600 || l < 0.4 || l > 20) continue;
    out.push({ power: Math.round(p), lactate: +l.toFixed(2) });
  }
  out.sort((a, b) => a.power - b.power);
  return out;
}

// v0.1.9.2 + v0.1.9.6: High-frequency cycling injury sites & rich unified guidance
const INJURY_SITE_META = {
  knee_ant: {
    label: '膝前痛',
    cause: '常见于股四头肌过度牵拉髌腱、突增爬坡量或重齿比发力',
    avoid: '禁重齿低踏频、深蹲/大坡硬踩与高功率间歇',
    fit: '保持 85–95rpm；排查座垫偏低/偏前、锁片过靠前',
    redFlagGuide: '若出现膝盖明显肿胀、卡锁/打软腿、上下楼锐痛或静息痛，请停练就医',
    watch: '观察 48–72h；热身 15 分钟内疼痛不退或加重立即终止骑行'
  },
  knee_lat: {
    label: '膝外侧',
    cause: '常见于髂胫束摩擦、髋外展肌群无力或长下坡/长里程叠加',
    avoid: '禁高强度长爬坡、外八/内扣硬顶与单次过长耐力骑',
    fit: '排查座垫偏高、锁片角度/Q-Factor 与髂胫束/臀中肌紧张',
    redFlagGuide: '若外侧压痛扩散、出现弹响伴剧痛或步行即痛，请停练评估',
    watch: '建议冰敷+泡沫轴滚臀外侧（避开骨突），48h 无缓解转休息'
  },
  lower_back: {
    label: '下背/腰',
    cause: '常见于骨盆后倾、核心抗伸展不足或把位落差过大',
    avoid: '禁气动低把、长时摇车、大阻力爬坡',
    fit: '抬高把位减少落差；排查把立过长/座垫仰角与核心稳定',
    redFlagGuide: '若伴臀部/下肢放射麻木、刺痛或咳嗽打喷嚏加重，立即就医',
    watch: '骑行间歇站立伸展腰椎，若 24h 后晨僵加重请降级休整'
  },
  neck_shoulder: {
    label: '颈肩/上背',
    cause: '常见于耸肩握把、把距过长，或叠加上肢/射箭等长负荷',
    avoid: '禁长时间趴握下把；同步提醒射箭/上肢力量减量',
    fit: '抬高把位/缩短 Reach；检查头盔重量与肩胛下沉习惯',
    redFlagGuide: '若伴手臂放射麻木、握力下降或眩晕头痛，请立即停练就医',
    watch: '每 20 分钟做耸肩放松与胸椎伸展，48h 未缓解排查姿态'
  },
  achilles_foot: {
    label: '跟腱/足底',
    cause: '常见于锁片过度靠前、踮脚踩踏或小腿三头肌离心负荷过高',
    avoid: '禁爬坡、摇车、冲刺与高踏频踮脚发力',
    fit: '排查锁片后移 3–5mm、座垫是否过高及硬底鞋足弓支撑',
    redFlagGuide: '若出现跟腱晨起剧痛、局部红肿增粗或压痛明显，谨防肌腱炎加重',
    watch: '避免强力拉伸急性痛点，可先做轻柔小腿放松并观察 72h'
  },
  other: {
    label: '其他/坐骨/手腕',
    cause: '常见于座垫压迫分布不均、手腕过伸承重或新器材适应期',
    avoid: '避免诱发疼痛的握把/坐姿与高强发力，及时调整接触点压力',
    fit: '排查座垫宽窄/倾角、车把胶带缓冲与手腕中立折角',
    redFlagGuide: '若出现会阴/手指持续麻木、皮肤破溃感染或剧烈压痛，立即停练',
    watch: '检查骑行裤衬垫与姿势分布，若连续 2 次骑行复发请做 Fit 排查'
  }
};

const BODY_FLAG_DETAIL = {
  doms: {
    title: '轻度肌肉酸痛（DOMS）',
    desc: '常见于力量/爬坡/间歇后 24–48h。建议充分热身 15–20 分钟、保持高踏频（85–95rpm），优先 Z1/Z2 主动恢复；若热身后酸痛不减反增或伴单侧锐痛，请切换为「关节·肌腱·腰背痛」记录。'
  },
  neck_up: {
    title: '颈部以上轻症（鼻塞/轻微咽痛/喷嚏）',
    desc: '可做「颈部测试」：无发烧、无胸闷气短且无全身乏力时，仅限轻松 Z1/Z2（≤45–60 分钟、心率低于 LT1），严禁高强与冷风受凉；补足水分与睡眠，若症状下移至胸口/发热请立即切换「颈下/发烧」。'
  },
  neck_down: {
    title: '医学红线（颈下症状 / 发烧 / 胸闷 / 全身乏力）',
    desc: '严禁任何训练，以防心肌炎或感染加重！建议充分休息、补水退热并密切监测静息心率（若较平时升高 ≥10bpm 持续休息），必要时及时就医。此状态启用「粘性红灯」保护（刷新不丢失），待症状完全消失并恢复正常体温 24–48h 后，点击右侧「已评估/恢复确认」即可解锁并触发渐进返训建议。'
  }
};

function sanitizeInjuryLog(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const x of arr) {
    if (!x || typeof x !== 'object') continue;
    const date = typeof x.date === 'string' ? x.date.slice(0, 10) : '';
    if (!isValidIsoDate(date)) continue;
    const code = VALID_BODY_CODES.has(x.code) ? x.code : null;
    if (code !== 'joint' && code !== 'neck_down') continue;
    let site = null;
    if (code === 'joint') {
      site = (typeof x.site === 'string' && hasOwnKey(INJURY_SITE_META, x.site)) ? x.site : 'other';
    }
    let vas = null;
    if (code === 'joint' && x.vas != null && x.vas !== '') {
      const nv = Number(x.vas);
      if (Number.isFinite(nv) && nv >= 0 && nv <= 10) vas = nv;
    }
    const redFlags = code === 'neck_down' ? true : (x.redFlags === true);
    const cleared = x.cleared === true;
    out.push({ date, code, site, vas, redFlags, ...(cleared ? { cleared: true } : {}) });
  }
  return out;
}

function sanitizeBodyStatus(bs) {
  if (!bs || typeof bs !== 'object') return { code: 'ok', date: '' };
  const code = VALID_BODY_CODES.has(bs.code) ? bs.code : 'ok';
  const date = (typeof bs.date === 'string' && isValidIsoDate(bs.date.slice(0, 10))) ? bs.date.slice(0, 10) : '';
  if (code === 'joint') {
    const site = (typeof bs.site === 'string' && hasOwnKey(INJURY_SITE_META, bs.site)) ? bs.site : null;
    let vas = null;
    if (bs.vas != null && bs.vas !== '') {
      const nv = Number(bs.vas);
      if (Number.isFinite(nv) && nv >= 0 && nv <= 10) vas = nv;
    }
    return { code: 'joint', date, site, vas, redFlags: bs.redFlags === true };
  }
  if (code === 'neck_down') {
    return { code: 'neck_down', date, redFlags: true };
  }
  return { code, date };
}

function recordInjuryLog(entry) {
  if (!entry || !entry.date || !isValidIsoDate(String(entry.date).slice(0, 10))) return;
  if (entry.code !== 'joint' && entry.code !== 'neck_down') return;
  if (!Array.isArray(STATE.injuryLog)) STATE.injuryLog = [];
  const date = String(entry.date).slice(0, 10);
  if (entry.code === 'neck_down') {
    const rec = { date, code: 'neck_down', site: null, vas: null, redFlags: true, cleared: false };
    const idx = STATE.injuryLog.findIndex(x => x && x.date === date && x.code === 'neck_down');
    if (idx >= 0) STATE.injuryLog[idx] = rec;
    else STATE.injuryLog.push(rec);
  } else {
    const site = (typeof entry.site === 'string' && hasOwnKey(INJURY_SITE_META, entry.site)) ? entry.site : 'other';
    const rawVas = (entry.vas != null && entry.vas !== '' && Number.isFinite(Number(entry.vas)) && Number(entry.vas) >= 0 && Number(entry.vas) <= 10) ? Number(entry.vas) : null;
    const newRed = entry.redFlags === true;
    const idx = STATE.injuryLog.findIndex(x => x && x.date === date && x.code === 'joint' && (x.site || 'other') === site);
    if (idx >= 0 && !entry._reset) {
      const old = STATE.injuryLog[idx];
      if (old.cleared === true) {
        // C1-3: Cleared historical entry must never resurrect via Math.max merge
        STATE.injuryLog[idx] = { date, code: 'joint', site, vas: rawVas, redFlags: newRed, cleared: false };
      } else {
        const oldVas = (old.vas != null && Number.isFinite(Number(old.vas))) ? Number(old.vas) : null;
        const mergedVas = (oldVas != null && rawVas != null) ? Math.max(oldVas, rawVas) : (rawVas != null ? rawVas : oldVas);
        const mergedRed = (old.redFlags === true) || newRed;
        STATE.injuryLog[idx] = { date, code: 'joint', site, vas: mergedVas, redFlags: mergedRed, cleared: false };
      }
    } else {
      STATE.injuryLog.push({ date, code: 'joint', site, vas: rawVas, redFlags: newRed, cleared: false });
    }
  }
  const cutoff = addDays(date, -30);
  STATE.injuryLog = STATE.injuryLog.filter(x => x && typeof x.date === 'string' && x.date >= cutoff);
}

function clearInjuryRedFlags(todayStr) {
  const tStr = (typeof todayStr === 'string' && isValidIsoDate(todayStr.slice(0, 10))) ? todayStr.slice(0, 10) : localDateStr(new Date());
  let prevCode = (STATE.bodyStatus && STATE.bodyStatus.code) ? STATE.bodyStatus.code : 'ok';
  let prevSite = (STATE.bodyStatus && STATE.bodyStatus.site) ? STATE.bodyStatus.site : null;
  if (Array.isArray(STATE.injuryLog)) {
    const uncleared = [];
    STATE.injuryLog.forEach((x, idx) => {
      if (!x || typeof x.date !== 'string') return;
      const d = x.date.slice(0, 10);
      if (isValidIsoDate(d) && d <= tStr && x.cleared !== true) {
        uncleared.push({ entry: x, date: d, idx });
      }
    });
    if (uncleared.length) {
      // Pick chronologically latest uncleared entry (last on same-date tie)
      const latest = uncleared.slice().sort((a, b) => a.date.localeCompare(b.date) || (a.idx - b.idx)).slice(-1)[0].entry;
      prevCode = latest.code || prevCode;
      prevSite = latest.site || null;
      for (const item of uncleared) item.entry.cleared = true;
    }
  }
  STATE.lastInjuryCleared = { date: tStr, code: prevCode, site: prevSite };
  STATE.bodyStatus = { code: 'ok', date: tStr };
}

function getInjuryChronicStatus(injuryLog, site, todayStr) {
  const list = Array.isArray(injuryLog) ? injuryLog : [];
  const targetSite = (typeof site === 'string' && hasOwnKey(INJURY_SITE_META, site)) ? site : 'other';
  // v0.1.9.7 P0-A: Retain cleared historical records inside 30d/14d window so chronic recurrence risk is never erased
  const relevant = list.filter(x =>
    x && x.date && x.code === 'joint' && (x.site || 'other') === targetSite &&
    ((x.vas != null && Number(x.vas) >= 3) || x.redFlags === true)
  );
  const daySet = new Set(relevant.map(x => String(x.date).slice(0, 10)));
  let consecutiveDays = 0;
  let cur = String(todayStr || '').slice(0, 10);
  while (cur && daySet.has(cur)) {
    consecutiveDays++;
    cur = addDays(cur, -1);
  }
  const winStart = todayStr ? addDays(String(todayStr).slice(0, 10), -13) : '';
  const winDaySet = new Set();
  let hasUnclearedInWin = false;
  for (const x of relevant) {
    const d = String(x.date).slice(0, 10);
    if ((!winStart || d >= winStart) && (!todayStr || d <= todayStr)) {
      winDaySet.add(d);
      if (x.cleared !== true) hasUnclearedInWin = true;
    }
  }
  const recurrences14d = winDaySet.size;
  const isChronic = consecutiveDays >= 3 || recurrences14d >= 3;
  const hasUnclearedConsec = consecutiveDays >= 3 && relevant.some(x => x.cleared !== true && String(x.date).slice(0, 10) >= addDays(String(todayStr || '').slice(0, 10), -(consecutiveDays - 1)) && String(x.date).slice(0, 10) <= String(todayStr || '').slice(0, 10));
  const hasUnclearedChronic = isChronic && (hasUnclearedInWin || hasUnclearedConsec);
  return { isChronic, consecutiveDays, recurrences14d, hasUnclearedChronic };
}

function getUnclearedStickyRed(injuryLog, todayStr) {
  const list = Array.isArray(injuryLog) ? injuryLog : [];
  if (!todayStr || !isValidIsoDate(String(todayStr).slice(0, 10))) return null;
  const tStr = String(todayStr).slice(0, 10);
  const chronicCache = new Map();
  const getChronic = (site, refDate) => {
    const key = `${(typeof site === 'string' && hasOwnKey(INJURY_SITE_META, site)) ? site : 'other'}|${refDate}`;
    if (!chronicCache.has(key)) chronicCache.set(key, getInjuryChronicStatus(list, site, refDate));
    return chronicCache.get(key);
  };
  const candidates = list.filter(x => {
    if (!x || typeof x.date !== 'string' || x.cleared === true) return false;
    const d = x.date.slice(0, 10);
    if (!isValidIsoDate(d) || d > tStr) return false;
    if (x.code === 'neck_down' || x.redFlags === true) return true;
    if (x.code === 'joint' && x.vas != null && Number(x.vas) >= 6) return true;
    if (x.code === 'joint' && (getChronic(x.site || 'other', tStr).isChronic || getChronic(x.site || 'other', d).isChronic)) return true;
    return false;
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return candidates.length ? candidates[0] : null;
}

function evaluateInjuryStatus(bodyStatus, injuryLog, todayStr) {
  const bs = (bodyStatus && bodyStatus.date === todayStr) ? sanitizeBodyStatus(bodyStatus) : { code: 'ok', date: '' };
  const code = bs.code || 'ok';
  const stickyRec = getUnclearedStickyRed(injuryLog, todayStr);
  if (code === 'neck_down') {
    return { code, level: 'red', site: null, vas: null, redFlags: true, isChronic: false, consecutiveDays: 0, recurrences14d: 0, stickyRed: true, restriction: 'rest', advice: '出现发烧、胸闷或颈部以下症状时严禁训练，请充分休息并必要时就医。恢复后请点击「已评估/恢复确认」。', label: '医学红线（颈下/发烧）' };
  }
  const hasJointDetail = (code === 'joint') && !(bs.site == null && bs.vas == null && bs.redFlags !== true);
  if (hasJointDetail) {
    const hasVas = bs.vas != null && Number.isFinite(Number(bs.vas));
    const vas = hasVas ? Number(bs.vas) : null;
    const redFlags = bs.redFlags === true;
    const site = (typeof bs.site === 'string' && hasOwnKey(INJURY_SITE_META, bs.site)) ? bs.site : 'other';
    const meta = INJURY_SITE_META[site];
    const chronic = getInjuryChronicStatus(injuryLog, site, todayStr);
    const siteHint = `${meta.label}：诱因——${meta.cause}；禁忌——${meta.avoid}；Fit 排查——${meta.fit}；观察——${meta.watch}；就医指征——${meta.redFlagGuide}。`;
    if ((vas != null && vas >= 6) || redFlags || (chronic.isChronic && (chronic.hasUnclearedChronic || vas == null || vas >= 3))) {
      const why = [
        vas != null && vas >= 6 ? `重度疼痛 (VAS ${vas})` : '',
        redFlags ? '伴麻木/放射痛/肿胀/静息痛' : '',
        chronic.isChronic ? `慢性劳损警示（连续 ${chronic.consecutiveDays} 天 / 14 天复发 ${chronic.recurrences14d} 次）` : ''
      ].filter(Boolean).join(' · ');
      return {
        code, level: 'red', site, vas, redFlags, ...chronic, stickyRed: true,
        restriction: 'rest',
        advice: `红灯停练：${why}。${siteHint}${chronic.isChronic ? ' 建议停练评估并做专业 Bike Fit 排查。' : ''} 恢复后请点击「已评估/恢复确认」。`,
        label: `伤痛红灯（${meta.label}）`
      };
    }
    if (stickyRec) {
      return {
        code, level: 'red', site, vas, redFlags, ...chronic, stickyRed: true, stickyDate: stickyRec.date,
        restriction: 'rest',
        advice: `存在未清除的历史红灯记录（${stickyRec.date}），当前保持粘性红灯保护。待评估确认恢复后可点击「已评估/恢复确认」。${siteHint}`,
        label: `伤痛红灯持续（待复核 · ${meta.label}）`
      };
    }
    if (chronic.isChronic && !chronic.hasUnclearedChronic && vas != null && vas <= 2 && !redFlags) {
      return {
        code, level: 'yellow', site, vas, redFlags, ...chronic, stickyRed: false,
        restriction: 'no_hi_long',
        advice: `慢性史监测黄灯（VAS ${vas}）：该部位曾有已清除的慢性劳损记录（14 天 ${chronic.recurrences14d} 次），今日轻度不适已降级为黄灯监测，禁高强/长骑。若痛感升至 ≥3 或出现红旗症状立即停练。${siteHint}`,
        label: `伤痛监测黄灯（${meta.label} · 既往慢性史）`
      };
    }
    if (vas == null || vas >= 3) {
      return {
        code, level: 'yellow', site, vas, redFlags, ...chronic, stickyRed: false,
        restriction: 'no_hi_long',
        advice: `黄灯降级：建议拦截今日高强/长骑。${siteHint}${vas == null ? '（未记录严重度，按保守黄灯处理）' : ''}`,
        label: `伤痛黄灯（${meta.label}）`
      };
    }
    return {
      code, level: 'green', site, vas, redFlags, ...chronic, stickyRed: false,
      restriction: 'monitor',
      advice: `轻度观察（VAS ${vas}）：不强制取消常规课，热身阶段留意疼痛变化，如加重立即降阶。${siteHint}`,
      label: `轻度不适（${meta.label}）`
    };
  }
  // C0-2 + CO-R1: Sticky RED ALWAYS precedes pendingDetail / YELLOW / GREEN / NONE
  if (stickyRec) {
    const sLabel = stickyRec.code === 'neck_down' ? '医学红线（颈下/发烧）' : (INJURY_SITE_META[stickyRec.site] ? INJURY_SITE_META[stickyRec.site].label : '伤痛');
    const sChronic = stickyRec.code === 'joint' ? getInjuryChronicStatus(injuryLog, stickyRec.site || 'other', stickyRec.date) : { isChronic: false, consecutiveDays: 0, recurrences14d: 0 };
    return {
      code: stickyRec.code, level: 'red', site: stickyRec.site || null, vas: stickyRec.vas ?? null,
      redFlags: stickyRec.redFlags === true, isChronic: sChronic.isChronic, consecutiveDays: sChronic.consecutiveDays, recurrences14d: sChronic.recurrences14d,
      stickyRed: true, stickyDate: stickyRec.date, restriction: 'rest',
      advice: `历史记录（${stickyRec.date}）存在未清除的红灯信号（${sLabel}${sChronic.isChronic ? ' · 慢性劳损' : ''}），系统保持粘性红灯保护。若已完全恢复，请点击「已评估/恢复确认」。`,
      label: `红灯持续（待复核 · ${sLabel}）`
    };
  }
  if (code === 'joint') {
    return {
      code, level: 'yellow', site: null, vas: null, redFlags: false, pendingDetail: true, stickyRed: false,
      isChronic: false, consecutiveDays: 0, recurrences14d: 0,
      restriction: 'no_hi_long',
      advice: '请选择具体不适部位、严重度或红旗症状以完成评估并写入伤病日志（暂按保守黄灯保护提示）。',
      label: '伤痛待确认（请选择部位/严重度）'
    };
  }
  if (code === 'neck_up') {
    return { code, level: 'yellow', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, stickyRed: false, restriction: 'no_hi', advice: '颈部以上轻症：建议降为轻松 Z1/Z2，禁高强。', label: '颈上轻症' };
  }
  if (code === 'doms') {
    return { code, level: 'green', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, stickyRed: false, restriction: 'monitor', advice: '肌肉轻度酸痛：充分热身，关注后程体感。', label: '轻度酸痛' };
  }
  return { code: 'ok', level: 'none', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, stickyRed: false, restriction: 'none', advice: '身体信号正常，按计划执行。', label: '状态正常' };
}

// ==================== v0.1.9.6: POST-INJURY / POST-ILLNESS RETURN-TO-TRAINING PLANNER ====================
const RETURN_RAMP_MATRIX = {
  illness: {
    '1_3': [{ min: 30, max: 45, role: 'REC', tag: 'Z1 唤醒' }, { min: 45, max: 60, role: 'LOW', tag: '轻松 Z2' }],
    '4_7': [{ min: 30, max: 45, role: 'REC', tag: 'Z1 唤醒' }, { min: 45, max: 60, role: 'LOW', tag: '轻松 Z2' }, { min: 60, max: 75, role: 'LOW', tag: '常规 Z2' }],
    '8_plus': [
      { min: 25, max: 35, role: 'REC', tag: 'Z1 轻唤醒' },
      { min: 35, max: 45, role: 'REC', tag: 'Z1/Z2 过渡' },
      { min: 45, max: 55, role: 'LOW', tag: '轻松 Z2' },
      { min: 55, max: 65, role: 'LOW', tag: '稳态 Z2' },
      { min: 65, max: 75, role: 'LOW', tag: '有氧耐力 Z2' }
    ]
  },
  injury: {
    '1_3': [{ min: 30, max: 45, role: 'REC', tag: '高踏频轻踩' }, { min: 45, max: 60, role: 'LOW', tag: '轻松 Z2 观察' }],
    '4_7': [{ min: 30, max: 45, role: 'REC', tag: 'Z1 轻踩' }, { min: 45, max: 60, role: 'LOW', tag: '轻松 Z2 观察' }, { min: 60, max: 75, role: 'LOW', tag: '常规 Z2 巩固' }],
    '8_plus': [
      { min: 25, max: 35, role: 'REC', tag: 'Z1 回归测试' },
      { min: 40, max: 50, role: 'REC', tag: 'Z1/Z2 轻稳态' },
      { min: 55, max: 65, role: 'LOW', tag: '稳态 Z2 观察' },
      { min: 65, max: 75, role: 'LOW', tag: '有氧 Z2 巩固' }
    ]
  }
};

function getReturnPassGate(type, site) {
  if (type === 'illness') {
    return '病后放行标准（每堂课后 + 次日晨起核验）：无发烧/胸闷/心悸，晨起静息心率回到基线 ±5 bpm 以内，主观疲劳正常，方可进入下一阶梯或恢复高强课。';
  }
  const siteLbl = (site && INJURY_SITE_META[site]) ? INJURY_SITE_META[site].label : '伤痛部位';
  return `伤后放行标准（${siteLbl} · 每堂课后 + 次日晨起核验）：热身及骑行全程痛感 VAS ≤ 2，无肿胀/卡锁/放射麻木，次日晨起无明显僵痛加重，方可推进下一阶梯；若加重立即停练并回退记录。`;
}

function getDefaultReturnDaysOff(injuryLog, todayStr) {
  const list = Array.isArray(injuryLog) ? injuryLog : [];
  const tStr = (typeof todayStr === 'string' && isValidIsoDate(todayStr.slice(0, 10))) ? todayStr.slice(0, 10) : localDateStr(new Date());
  const valid = list.filter(x => x && typeof x.date === 'string' && isValidIsoDate(x.date.slice(0, 10)) && x.date.slice(0, 10) <= tStr);
  if (!valid.length) return '4_7';
  const uncleared = valid.filter(x => x.cleared !== true);
  let refEnd = tStr;
  let pool = uncleared;
  if (!pool.length) {
    const clrDate = (STATE.lastInjuryCleared && isValidIsoDate(String(STATE.lastInjuryCleared.date || '').slice(0, 10)))
      ? String(STATE.lastInjuryCleared.date).slice(0, 10)
      : valid.map(x => x.date.slice(0, 10)).sort().slice(-1)[0];
    refEnd = clrDate;
    const winStart = addDays(clrDate, -30);
    pool = valid.filter(x => x.date.slice(0, 10) >= winStart && x.date.slice(0, 10) <= clrDate);
  }
  if (!pool.length) return '4_7';
  const dates = [...new Set(pool.map(x => x.date.slice(0, 10)))].sort();
  // Walk backwards from most recent entry, grouping dates within 3 days as the same episode
  let epStart = dates[dates.length - 1];
  for (let i = dates.length - 2; i >= 0; i--) {
    if (dateDiffDays(dates[i + 1], dates[i]) <= 3) epStart = dates[i];
    else break;
  }
  const span = Math.max(1, dateDiffDays(refEnd, epStart) + 1);
  if (span <= 3) return '1_3';
  if (span <= 7) return '4_7';
  return '8_plus';
}

function _calcReturnWorkoutMetrics(w, flt) {
  if (!w) return { durationMin: 0, tss: 0, ifVal: 0 };
  if (typeof calcMetricsFromSegments === 'function' && typeof getEffectiveSegments === 'function') {
    const m = calcMetricsFromSegments(getEffectiveSegments(w, flt || {}, {}));
    return { durationMin: m.durationMin || w.realDm || w.dm || 0, tss: m.tss || 0, ifVal: m.ifVal || 0 };
  }
  return { durationMin: w.realDm || w.dm || 0, tss: w.tss || 0, ifVal: w.ifVal || 0 };
}

function getReturnToTrainingSteps({ type = 'illness', daysOff = '4_7', site = 'other', filters = null } = {}) {
  const normType = type === 'injury' ? 'injury' : 'illness';
  const normDays = (daysOff === '1_3' || daysOff === '8_plus') ? daysOff : '4_7';
  const spec = RETURN_RAMP_MATRIX[normType][normDays];
  const flt = filters || (STATE && STATE.planConfig ? STATE.planConfig.filters : {});
  const rawPool = (typeof getFilteredPool === 'function' ? getFilteredPool(flt) : WORKOUT_CATALOG)
    .filter(w => w && w.int === 'LOW');
  const sensitiveSites = new Set(['knee_ant', 'knee_lat', 'lower_back', 'achilles_foot']);
  const avoidRe = /climb|爬坡|sprint|冲刺|torque|force|低踏频|扭矩|sfr/i;
  const safePool = (normType === 'injury' && sensitiveSites.has(site))
    ? rawPool.filter(w => !avoidRe.test(`${w.id || ''} ${w.n || ''} ${w.cat || ''}`))
    : rawPool;
  const pool = safePool.length ? safePool : rawPool;
  const enriched = pool.map(w => ({ w, m: _calcReturnWorkoutMetrics(w, flt) }));
  // Sort ascending by duration, then lowest TSS/IF first
  const byEasyAsc = (a, b) => (a.m.tss - b.m.tss) || (a.m.ifVal - b.m.ifVal) || (a.m.durationMin - b.m.durationMin);
  const used = new Set();
  let prevDur = 0;
  let prevTss = 0;
  let prevEntry = null;
  return spec.map((st, idx) => {
    const mid = (st.min + st.max) / 2;
    // 1) Hard bounds [min, max] + monotonically non-decreasing (duration & TSS)
    const inBoundsAll = enriched.filter(e => e.m.durationMin >= st.min && e.m.durationMin <= st.max);
    const inBoundsMono = inBoundsAll
      .filter(e => !used.has(e.w.id) && e.m.durationMin >= prevDur && e.m.tss >= prevTss)
      .sort(byEasyAsc);
    let picked = inBoundsMono[0] || null;
    // 2) Allow reusing an in-bound workout only if strictly needed to preserve monotonicity
    if (!picked) {
      const inBoundsMonoReuse = inBoundsAll
        .filter(e => e.m.durationMin >= prevDur && e.m.tss >= prevTss)
        .sort(byEasyAsc);
      picked = inBoundsMonoReuse[0] || null;
    }
    // 3) Fallback ONLY if hard bounds yield no monotonic match: pick closest >= prevDur && >= prevTss
    if (!picked) {
      const monoAny = enriched
        .filter(e => e.m.durationMin >= prevDur && e.m.tss >= prevTss)
        .sort((a, b) => (Math.abs(a.m.durationMin - mid) - Math.abs(b.m.durationMin - mid)) || byEasyAsc(a, b));
      picked = monoAny.find(e => !used.has(e.w.id)) || monoAny[0] || null;
    }
    // 4) Strict monotonicity floor fallback: repeat previous step's workout if pool has nothing >= prev
    if (!picked) {
      picked = prevEntry || enriched.slice().sort(byEasyAsc)[0] || null;
    }
    if (picked) {
      used.add(picked.w.id);
      prevDur = Math.max(prevDur, picked.m.durationMin);
      prevTss = Math.max(prevTss, picked.m.tss);
      prevEntry = picked;
    }
    return { step: idx + 1, ...st, workout: picked ? picked.w : null };
  });
}

function buildReturnRampPreview({ type = 'illness', daysOff = '4_7', site = 'other', startDate = null } = {}) {
  const normType = type === 'injury' ? 'injury' : 'illness';
  const normDays = (daysOff === '1_3' || daysOff === '8_plus') ? daysOff : '4_7';
  const normSite = (normType === 'injury' && hasOwnKey(INJURY_SITE_META, site)) ? site : (normType === 'injury' ? 'other' : null);
  const today = localDateStr(new Date());
  const minDt = (startDate && isValidIsoDate(startDate) && startDate >= today) ? startDate : today;
  const steps = getReturnToTrainingSteps({ type: normType, daysOff: normDays, site: normSite, filters: STATE.planConfig.filters });
  const targets = [];
  const targetDates = new Set();
  const skippedLocked = [];
  const affectedWeeks = new Set();
  if (STATE.plan && Array.isArray(STATE.plan.weeks)) {
    for (const wk of STATE.plan.weeks) {
      for (const d of (wk.days || [])) {
        if (targets.length >= steps.length) break;
        if (!d || d.past || !d.date || d.date < minDt) continue;
        if (!d.workoutId || d.skipped) continue;
        if (wk.locked) {
          skippedLocked.push(d.date);
          continue;
        }
        const st = steps[targets.length];
        if (!st || !st.workout) continue;
        targets.push({
          weekNum: wk.weekNum,
          dayIdx: d.dayIdx,
          date: d.date,
          oldWorkoutId: d.workoutId,
          oldRole: d.role,
          oldMod: d.mod ? { ...d.mod } : {},
          newWorkout: st.workout,
          newRole: st.role,
          tag: st.tag,
          step: st.step,
          pending: st.step > 1
        });
        targetDates.add(d.date);
        affectedWeeks.add(wk.weekNum);
      }
      if (targets.length >= steps.length) break;
    }
  }
  // v0.1.9.7 P0-A: Hold any trailing unlocked non-past ride days inside affected return week(s)
  // so the rider cannot hit a 160T LONG/HI workout right after a gentle return step.
  const heldDays = [];
  if (STATE.plan && Array.isArray(STATE.plan.weeks) && affectedWeeks.size > 0) {
    const firstRampDate = targets[0].date;
    for (const wk of STATE.plan.weeks) {
      if (!affectedWeeks.has(wk.weekNum) || wk.locked) continue;
      for (const d of (wk.days || [])) {
        if (!d || d.past || !d.date || d.date < firstRampDate) continue;
        if (!d.workoutId || d.skipped || targetDates.has(d.date)) continue;
        heldDays.push({
          weekNum: wk.weekNum,
          dayIdx: d.dayIdx,
          date: d.date,
          oldWorkoutId: d.workoutId,
          oldRole: d.role,
          oldMod: d.mod ? { ...d.mod } : {},
          reason: (d.role === 'HI' || d.role === 'LONG') ? '返训周暂缓高强/长骑' : '返训周暂缓常规课'
        });
      }
    }
  }
  const auditCount = targets.length + heldDays.length + skippedLocked.length;
  const changedCount = targets.filter(t => t.oldWorkoutId !== t.newWorkout.id || t.oldRole !== t.newRole || t.step > 1).length + heldDays.length;
  return {
    type: normType,
    daysOff: normDays,
    site: normSite,
    siteMeta: normSite ? INJURY_SITE_META[normSite] : null,
    passGate: getReturnPassGate(normType, normSite),
    steps,
    targets,
    heldDays,
    skippedLocked,
    auditCount,
    changedCount
  };
}

function applyReturnRampPlan(preview) {
  if (!preview || !Array.isArray(preview.targets) || !preview.targets.length || !STATE.plan) return 0;
  const snapWks = new Set();
  let count = 0;
  for (const t of preview.targets) {
    const wk = STATE.plan.weeks.find(w => w.weekNum === t.weekNum);
    if (!wk || wk.locked) continue;
    const d = (wk.days || []).find(x => x.date === t.date);
    if (!d || d.past) continue;
    if (!snapWks.has(wk.weekNum)) { pushUndoSnapshot(wk); snapWks.add(wk.weekNum); }
    const changed = (d.workoutId !== t.newWorkout.id) || (d.role !== t.newRole) || (t.step > 1);
    d.workoutId = t.newWorkout.id;
    d.role = t.newRole;
    d.mod = {};
    d.skipped = t.step > 1;
    d.redFlagSkipped = false;
    d._returnRampHold = false;
    d._returnRampPending = t.step > 1;
    delete d._returnRampNeedsReeval;
    d._returnRamp = {
      type: preview.type,
      daysOff: preview.daysOff,
      site: preview.site,
      step: t.step,
      total: preview.targets.length,
      status: t.step === 1 ? 'active' : 'pending'
    };
    if (changed) count++;
  }
  const heldDays = Array.isArray(preview.heldDays) ? preview.heldDays : [];
  for (const h of heldDays) {
    const wk = STATE.plan.weeks.find(w => w.weekNum === h.weekNum);
    if (!wk || wk.locked) continue;
    const d = (wk.days || []).find(x => x.date === h.date);
    if (!d || d.past) continue;
    if (!snapWks.has(wk.weekNum)) { pushUndoSnapshot(wk); snapWks.add(wk.weekNum); }
    d.skipped = true;
    d._returnRampHold = true;
    d._returnRampPending = false;
    d._returnRamp = {
      type: preview.type,
      daysOff: preview.daysOff,
      site: preview.site,
      step: 0,
      total: preview.targets.length,
      status: 'hold'
    };
    count++;
  }
  if (snapWks.size > 0) {
    STATE.dismissedProposals = [...new Set([...(STATE.dismissedProposals || []), ...(STATE.lastInjuryCleared ? [`injury_return_ramp_${STATE.plan.id}_${STATE.lastInjuryCleared.date}`] : [])])];
    saveState();
    renderAll();
  }
  return count;
}

function completeReturnRampStep(weekNum, date, opts = {}) {
  if (!STATE.plan || !Array.isArray(STATE.plan.weeks)) return false;
  const wk = STATE.plan.weeks.find(w => w.weekNum === weekNum);
  if (!wk || wk.locked) return false;
  const d = (wk.days || []).find(x => x.date === date);
  if (!d || !d._returnRamp || d._returnRamp.step < 1 || d._returnRamp.status !== 'active') return false;
  pushUndoSnapshot(wk);
  const curStep = d._returnRamp.step;
  const todayStr = localDateStr(new Date());
  d._returnRamp = { ...d._returnRamp, status: 'done', completedAt: todayStr };
  d._returnRampPending = false;
  delete d._returnRampNeedsReeval;
  let unlockedNext = false;
  for (const w of STATE.plan.weeks) {
    for (const nd of (w.days || [])) {
      if (nd._returnRamp && nd._returnRamp.step === curStep + 1 && nd._returnRamp.status === 'pending') {
        nd._returnRamp = { ...nd._returnRamp, status: 'active' };
        nd._returnRampPending = false;
        nd.skipped = false;
        delete nd._returnRampNeedsReeval;
        unlockedNext = true;
        break;
      }
    }
    if (unlockedNext) break;
  }
  // Check if all ramp steps across the plan are now done; if so, auto-release all hold days
  const allSteps = [];
  for (const w of STATE.plan.weeks) {
    for (const nd of (w.days || [])) {
      if (nd._returnRamp && nd._returnRamp.step >= 1) allSteps.push(nd);
    }
  }
  if (allSteps.length > 0 && allSteps.every(nd => nd._returnRamp.status === 'done')) {
    const releasedWks = new Set();
    for (const w of STATE.plan.weeks) {
      if (w.locked) continue;
      for (const hd of (w.days || [])) {
        if (hd._returnRampHold || (hd._returnRamp && hd._returnRamp.status === 'hold')) {
          if (w.weekNum !== wk.weekNum && !releasedWks.has(w.weekNum)) {
            pushUndoSnapshot(w);
            releasedWks.add(w.weekNum);
          }
          hd.skipped = false;
          delete hd._returnRampHold;
          if (hd._returnRamp && hd._returnRamp.status === 'hold') delete hd._returnRamp;
        }
      }
    }
  }
  if (!opts || opts.silent !== true) {
    saveState();
    renderAll();
  }
  return true;
}

function regressReturnRampStep(weekNum, date) {
  if (!STATE.plan || !Array.isArray(STATE.plan.weeks)) return false;
  const wk = STATE.plan.weeks.find(w => w.weekNum === weekNum);
  if (!wk || wk.locked) return false;
  const d = (wk.days || []).find(x => x.date === date);
  if (!d || !d._returnRamp || d._returnRamp.step < 1 || d._returnRamp.status !== 'active') return false;
  pushUndoSnapshot(wk);
  const todayStr = localDateStr(new Date());
  d._returnRamp = { ...d._returnRamp, status: 'regressed', regressedAt: todayStr };
  d._returnRampPending = false;
  d.skipped = true;
  // Flag all remaining pending steps as requiring re-evaluation (no dead-end pending state)
  for (const w of STATE.plan.weeks) {
    for (const nd of (w.days || [])) {
      if (nd._returnRamp && nd._returnRamp.status === 'pending') {
        nd._returnRampNeedsReeval = true;
        nd.skipped = true;
      }
    }
  }
  saveState();
  renderAll();
  return true;
}
