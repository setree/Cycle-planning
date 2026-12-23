// ==================== 1. EMBEDDED 133 RIDUCK + 3 OUTDOOR TEMPLATES ====================
const WORKOUT_CATALOG = __CATALOG_JSON__;
const CATALOG_BY_ID = Object.fromEntries(WORKOUT_CATALOG.map(w => [w.id, w]));

// ==================== 2. PERSISTENT STATE (AUTO-SAVE) ====================
const APP_VERSION = 'v0.1.9.4';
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

// v0.1.9.2: High-frequency cycling injury sites & 3-tier evaluation
const INJURY_SITE_META = {
  knee_ant: {
    label: '膝前痛',
    avoid: '禁重齿低踏频、深蹲/大坡硬踩',
    fit: '保持 85–95rpm；排查座垫偏低/偏前、锁片过靠前'
  },
  knee_lat: {
    label: '膝外侧',
    avoid: '禁高强度长爬坡、外八/内扣硬顶',
    fit: '排查座垫偏高、锁片角度/Q-Factor 与髂胫束紧张'
  },
  lower_back: {
    label: '下背/腰',
    avoid: '禁气动低把、长时摇车、大阻力爬坡',
    fit: '抬高把位减少落差；排查把立过长/座垫仰角与核心稳定'
  },
  neck_shoulder: {
    label: '颈肩/上背',
    avoid: '禁长时间趴握下把；同步提醒射箭减量',
    fit: '抬高把位/缩短 Reach；检查头盔重与肩胛上提习惯'
  },
  achilles_foot: {
    label: '跟腱/足底',
    avoid: '禁爬坡、摇车、冲刺',
    fit: '排查锁片偏前/座垫过高与硬底鞋足弓支撑'
  },
  other: {
    label: '其他/坐骨/手腕',
    avoid: '避免诱发疼痛的握把/坐姿与高强发力',
    fit: '排查座垫宽窄角度、手腕折角与骑行姿势压力分布'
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
  if (Array.isArray(STATE.injuryLog)) {
    for (const x of STATE.injuryLog) {
      if (!x || typeof x.date !== 'string') continue;
      const d = x.date.slice(0, 10);
      if (isValidIsoDate(d) && d <= tStr && x.cleared !== true) {
        x.cleared = true;
      }
    }
  }
  STATE.bodyStatus = { code: 'ok', date: tStr };
}

function getInjuryChronicStatus(injuryLog, site, todayStr) {
  const list = Array.isArray(injuryLog) ? injuryLog : [];
  const targetSite = (typeof site === 'string' && hasOwnKey(INJURY_SITE_META, site)) ? site : 'other';
  const relevant = list.filter(x =>
    x && x.date && x.cleared !== true && x.code === 'joint' && (x.site || 'other') === targetSite &&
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
  for (const x of relevant) {
    const d = String(x.date).slice(0, 10);
    if ((!winStart || d >= winStart) && (!todayStr || d <= todayStr)) winDaySet.add(d);
  }
  const recurrences14d = winDaySet.size;
  const isChronic = consecutiveDays >= 3 || recurrences14d >= 3;
  return { isChronic, consecutiveDays, recurrences14d };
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
    const siteHint = `${meta.label}：${meta.avoid}；Fit 排查：${meta.fit}。`;
    if ((vas != null && vas >= 6) || redFlags || chronic.isChronic) {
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
