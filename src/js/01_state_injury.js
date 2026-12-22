// ==================== 1. EMBEDDED 133 RIDUCK + 3 OUTDOOR TEMPLATES ====================
const WORKOUT_CATALOG = __CATALOG_JSON__;
const CATALOG_BY_ID = Object.fromEntries(WORKOUT_CATALOG.map(w => [w.id, w]));

// ==================== 2. PERSISTENT STATE (AUTO-SAVE) ====================
const APP_VERSION = 'v0.1.9.2';
const isRideType = t => /Ride$/i.test(String(t || ''));
const STORAGE_KEY = 'CAD_PLANNING_V21_STATE';
const SESSION_SECRET_KEY = 'CAD_PLANNING_SESSION_SECRETS';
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

function recordInjuryLog(entry) {
  if (!entry || !entry.date || entry.code !== 'joint') return;
  if (!Array.isArray(STATE.injuryLog)) STATE.injuryLog = [];
  const site = INJURY_SITE_META[entry.site] ? entry.site : 'other';
  const rec = {
    date: String(entry.date).slice(0, 10),
    code: 'joint',
    site,
    vas: (entry.vas != null && Number.isFinite(Number(entry.vas))) ? Number(entry.vas) : null,
    redFlags: !!entry.redFlags
  };
  const idx = STATE.injuryLog.findIndex(x => x && x.date === rec.date && (x.site || 'other') === rec.site);
  if (idx >= 0) STATE.injuryLog[idx] = rec;
  else STATE.injuryLog.push(rec);
  const cutoff = addDays(rec.date, -30);
  STATE.injuryLog = STATE.injuryLog.filter(x => x && typeof x.date === 'string' && x.date >= cutoff);
}

function getInjuryChronicStatus(injuryLog, site, todayStr) {
  const list = Array.isArray(injuryLog) ? injuryLog : [];
  const targetSite = site || 'other';
  const relevant = list.filter(x =>
    x && x.date && (x.site || 'other') === targetSite &&
    ((x.vas != null && Number(x.vas) >= 3) || x.redFlags)
  );
  const daySet = new Set(relevant.map(x => String(x.date).slice(0, 10)));
  let consecutiveDays = 0;
  let cur = String(todayStr || '').slice(0, 10);
  while (cur && daySet.has(cur)) {
    consecutiveDays++;
    cur = addDays(cur, -1);
  }
  const winStart = todayStr ? addDays(String(todayStr).slice(0, 10), -13) : '';
  const recurrences14d = relevant.filter(x => {
    const d = String(x.date).slice(0, 10);
    return (!winStart || d >= winStart) && (!todayStr || d <= todayStr);
  }).length;
  const isChronic = consecutiveDays >= 3 || recurrences14d >= 3;
  return { isChronic, consecutiveDays, recurrences14d };
}

function evaluateInjuryStatus(bodyStatus, injuryLog, todayStr) {
  const bs = (bodyStatus && bodyStatus.date === todayStr) ? bodyStatus : { code: 'ok', date: '' };
  const code = bs.code || 'ok';
  if (code === 'neck_down') {
    return { code, level: 'red', site: null, vas: null, redFlags: true, isChronic: false, consecutiveDays: 0, recurrences14d: 0, restriction: 'rest', advice: '出现发烧、胸闷或颈部以下症状时严禁训练，请充分休息并必要时就医。', label: '医学红线（颈下/发烧）' };
  }
  if (code === 'joint') {
    const hasVas = bs.vas != null && Number.isFinite(Number(bs.vas));
    const vas = hasVas ? Number(bs.vas) : null;
    const redFlags = !!bs.redFlags;
    const site = INJURY_SITE_META[bs.site] ? bs.site : 'other';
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
        code, level: 'red', site, vas, redFlags, ...chronic,
        restriction: 'rest',
        advice: `红灯停练：${why}。${siteHint}${chronic.isChronic ? ' 建议停练评估并做专业 Bike Fit 排查。' : ''}`,
        label: `伤痛红灯（${meta.label}）`
      };
    }
    if (vas == null || vas >= 3) {
      return {
        code, level: 'yellow', site, vas, redFlags, ...chronic,
        restriction: 'no_hi_long',
        advice: `黄灯降级：拦截今日高强/长骑。${siteHint}${vas == null ? '（旧存档未记录严重度，按保守黄灯处理）' : ''}`,
        label: `伤痛黄灯（${meta.label}）`
      };
    }
    return {
      code, level: 'green', site, vas, redFlags, ...chronic,
      restriction: 'monitor',
      advice: `轻度观察（VAS ${vas}）：不强制取消常规课，热身阶段留意疼痛变化，如加重立即降阶。${siteHint}`,
      label: `轻度不适（${meta.label}）`
    };
  }
  if (code === 'neck_up') {
    return { code, level: 'yellow', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, restriction: 'no_hi', advice: '颈部以上轻症：建议降为轻松 Z1/Z2，禁高强。', label: '颈上轻症' };
  }
  if (code === 'doms') {
    return { code, level: 'green', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, restriction: 'monitor', advice: '肌肉轻度酸痛：充分热身，关注后程体感。', label: '轻度酸痛' };
  }
  return { code: 'ok', level: 'none', site: null, vas: null, redFlags: false, isChronic: false, consecutiveDays: 0, recurrences14d: 0, restriction: 'none', advice: '身体信号正常，按计划执行。', label: '状态正常' };
}
