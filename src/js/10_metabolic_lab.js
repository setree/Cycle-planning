// ==================== 9.7 v19.2 METABOLIC & DURABILITY LAB (PURE LOCAL) ====================
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    if (pivot !== col) { const tmp = M[col]; M[col] = M[pivot]; M[pivot] = tmp; }
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) sum -= M[r][c] * x[c];
    x[r] = sum / M[r][r];
    if (!Number.isFinite(x[r])) return null;
  }
  return x;
}

function fitPoly3(xs, ys) {
  const deg = 3, m = deg + 1;
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const b = new Array(m).fill(0);
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    for (let r = 0; r < m; r++) {
      b[r] += y * Math.pow(x, r);
      for (let c = 0; c < m; c++) A[r][c] += Math.pow(x, r + c);
    }
  }
  return solveLinearSystem(A, b);
}

function computeLactateFitModel(rawPoints) {
  // V1: Always sanitize input first
  const cleanList = sanitizeLactateTests(rawPoints);
  const byP = {};
  for (const pt of cleanList) {
    const p = pt.power, l = pt.lactate;
    if (!byP[p]) byP[p] = { sum: 0, cnt: 0 };
    byP[p].sum += l; byP[p].cnt += 1;
  }
  const pts = Object.keys(byP).map(Number).sort((a, b) => a - b).map(p => ({ power: p, lactate: +(byP[p].sum / byP[p].cnt).toFixed(3) }));
  // V7: Require at least 5 distinct power points (4 points exhausts 4-parameter degrees of freedom)
  if (pts.length < 5) {
    return {
      version: 'lactate_fit_v2',
      status: 'insufficient',
      reason: `至少需要 5 个不同功率的有效测试点（当前 ${pts.length} 个），以避免 3 阶多项式自由度耗尽`,
      points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }
  // V7: Monotonicity / decreasing sample guard
  const minY = Math.min(...pts.map(p => p.lactate));
  const maxY = Math.max(...pts.map(p => p.lactate));
  if (maxY - minY < 0.2) {
    return {
      version: 'lactate_fit_v2',
      status: 'unreliable',
      reason: `样本血乳酸变化幅度过小（极差 ${(maxY - minY).toFixed(2)} mmol/L < 0.20），呈全平台/近平特征，不输出阈值结果`,
      points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }
  if (pts[pts.length - 1].lactate < pts[0].lactate) {
    return {
      version: 'lactate_fit_v2',
      status: 'unreliable',
      reason: '样本整体呈下降趋势（末点乳酸低于首点），请检查阶梯测试顺序或数据录入',
      points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }

  // Center/scale x for numerical stability of 3rd-order normal equations
  const minP = pts[0].power, maxP = pts[pts.length - 1].power;
  const span = Math.max(1, maxP - minP);
  const xs = pts.map(p => (p.power - minP) / span);
  const ys = pts.map(p => p.lactate);
  const coeffs = fitPoly3(xs, ys);
  if (!coeffs) {
    return {
      version: 'lactate_fit_v2',
      status: 'insufficient',
      reason: '回归矩阵奇异，无法拟合，请检查测试点功率分布',
      points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }
  const evalP = p => {
    const u = (p - minP) / span;
    return coeffs[0] + coeffs[1] * u + coeffs[2] * u * u + coeffs[3] * u * u * u;
  };

  // V7 & M1/AN-02 & C1-5: Check dense grid for pathological overshoot (< 0 or > 25 mmol/L) or interior decline (step drop or cumulative peak-to-trough drop)
  let prevGridY = null;
  let peakY = -Infinity;
  let hasInternalDrop = false;
  for (let p = minP; p <= maxP; p++) {
    const v = evalP(p);
    if (!Number.isFinite(v) || v < 0 || v > 25) {
      return {
        version: 'lactate_fit_v2',
        status: 'unreliable',
        reason: `拟合曲线出现病态过冲（${p}W 处约 ${Number.isFinite(v) ? v.toFixed(1) : 'NaN'} mmol/L，超出 0–25 合理范围），不输出阈值结果`,
        points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
      };
    }
    if (v > peakY) peakY = v;
    const stepDrop = prevGridY != null ? (v - prevGridY) : 0;
    const cumDrop = peakY - v;
    if (cumDrop > 0.05 || (prevGridY != null && stepDrop < -0.005)) {
      hasInternalDrop = true;
      const detail = cumDrop > 0.05
        ? `累计峰谷回落 -${cumDrop.toFixed(2)} mmol/L`
        : `单瓦下降 Δ = ${stepDrop.toFixed(3)} mmol/L`;
      return {
        version: 'lactate_fit_v2',
        status: 'unreliable',
        reason: `拟合曲线在 ${p}W 处出现内部下降（${detail}），存在振荡过拟合风险，不输出阈值结果`,
        points: pts, coeffs: null, r2: null, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
      };
    }
    prevGridY = v;
  }

  const yMean = ys.reduce((s, v) => s + v, 0) / ys.length;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < pts.length; i++) {
    ssTot += Math.pow(ys[i] - yMean, 2);
    ssRes += Math.pow(ys[i] - evalP(pts[i].power), 2);
  }
  const r2 = ssTot > 1e-12 ? +Math.max(0, Math.min(1, 1 - ssRes / ssTot)).toFixed(4) : null;
  if (r2 != null && r2 < 0.85) {
    return {
      version: 'lactate_fit_v2',
      status: 'unreliable',
      reason: `拟合优度过低（R² = ${r2.toFixed(3)} < 0.85），请检查离群点或补充有效阶梯数据`,
      points: pts, coeffs: null, r2, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }

  const curve = [];
  const step = Math.max(1, Math.round(span / 80));
  for (let p = minP; p <= maxP; p += step) curve.push({ power: p, lactate: +Math.max(0, evalP(p)).toFixed(3) });
  if (curve[curve.length - 1].power !== maxP) curve.push({ power: maxP, lactate: +Math.max(0, evalP(maxP)).toFixed(3) });

  const findCrossing = target => {
    for (let p = minP + 1; p <= maxP; p++) {
      const y0 = evalP(p - 1), y1 = evalP(p);
      if (y0 <= target && y1 >= target && (y1 - y0) > 1e-9) {
        return Math.round((p - 1) + (target - y0) / (y1 - y0));
      }
    }
    return null;
  };

  let minFitLac = Infinity;
  for (let p = minP; p <= maxP; p++) {
    const v = evalP(p);
    if (v < minFitLac) minFitLac = v;
  }
  const lt1Base05 = findCrossing(minFitLac + 0.5);
  const obla2 = findCrossing(2.0);
  const obla4 = findCrossing(4.0);

  // LT1 Log-Log: optimal bilinear split in (ln P, ln L)
  let lt1LogLog = null, bestSse = Infinity;
  const ols = arr => {
    const n = arr.length;
    if (n < 2) return null;
    const xm = arr.reduce((s, p) => s + p.x, 0) / n;
    const ym = arr.reduce((s, p) => s + p.y, 0) / n;
    let sxx = 0, sxy = 0;
    for (const p of arr) { sxx += (p.x - xm) * (p.x - xm); sxy += (p.x - xm) * (p.y - ym); }
    const m = sxx > 1e-12 ? sxy / sxx : 0;
    const c = ym - m * xm;
    const sse = arr.reduce((s, p) => s + Math.pow(p.y - (m * p.x + c), 2), 0);
    return { m, c, sse };
  };
  const llPts = pts.map(p => ({ x: Math.log(p.power), y: Math.log(Math.max(0.1, p.lactate)) }));
  for (let k = 2; k <= llPts.length - 2; k++) {
    const r1 = ols(llPts.slice(0, k));
    const r2l = ols(llPts.slice(k));
    if (!r1 || !r2l) continue;
    const sse = r1.sse + r2l.sse;
    if (sse < bestSse && Math.abs(r2l.m - r1.m) > 1e-6) {
      const ix = (r1.c - r2l.c) / (r2l.m - r1.m);
      const pw = Math.exp(ix);
      if (Number.isFinite(pw) && pw >= minP && pw <= maxP) {
        bestSse = sse;
        lt1LogLog = Math.round(pw);
      }
    }
  }

  // LT2 Modified Dmax (Bishop 1998)
  let minRawIdx = 0;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].lactate < pts[minRawIdx].lactate) minRawIdx = i;
  }
  let startP = pts[minRawIdx].power;
  for (let i = minRawIdx + 1; i < pts.length - 1; i++) {
    if (pts[i].lactate - pts[minRawIdx].lactate >= 0.4) {
      startP = pts[Math.max(minRawIdx, i - 1)].power;
      break;
    }
  }
  const x1 = startP, y1 = evalP(startP), x2 = maxP, y2 = evalP(maxP);
  const dx = x2 - x1, dy = y2 - y1;
  const chordLen = Math.hypot(dx, dy);
  let lt2ModDmax = null, maxDist = -1;
  if (chordLen > 1e-9 && dx > 2) {
    for (let p = x1; p <= x2; p++) {
      const y = evalP(p);
      // Distance below chord line from (x1,y1) to (x2,y2)
      const lineY = y1 + (dy / dx) * (p - x1);
      const signedDrop = lineY - y;
      if (signedDrop > maxDist) {
        maxDist = signedDrop;
        lt2ModDmax = Math.round(p);
      }
    }
  }

  if (lt1LogLog != null && lt2ModDmax != null && lt1LogLog > lt2ModDmax) {
    return {
      version: 'lactate_fit_v2',
      status: 'unreliable',
      reason: `计算阈值自相矛盾（LT1 ${lt1LogLog}W > LT2 ${lt2ModDmax}W），请检查测试点分布`,
      points: pts, coeffs: null, r2, curve: [], lt1LogLog: null, lt1Base05: null, lt2ModDmax: null, obla2: null, obla4: null
    };
  }

  return {
    version: 'lactate_fit_v2',
    status: 'ready',
    points: pts,
    coeffs,
    r2,
    curve,
    lt1LogLog,
    lt1Base05,
    lt2ModDmax,
    obla2,
    obla4
  };
}

function computeMaderMetabolicModel(opts = {}) {
  const ftp = Number(opts.ftp) > 0 ? Number(opts.ftp) : 180;
  const weightKg = Math.max(35, Number(opts.weightKg) > 0 ? Number(opts.weightKg) : 68);
  const p5m = Number(opts.p5m) > 0 ? Number(opts.p5m) : null;
  const vo2Ovr = Number(opts.vo2maxOverride) > 0 ? Number(opts.vo2maxOverride) : null;
  const vlaOvr = Number(opts.vlamaxOverride) > 0 ? Number(opts.vlamaxOverride) : null;

  // V4: Flat PDC guard depends ONLY on !vlaOvr (overriding VO2max alone cannot bypass VLamax inversion guard)
  if (!vlaOvr && p5m != null && ftp > 0 && (p5m / ftp) < 1.12) {
    return {
      version: 'mader_v2',
      status: 'abstain',
      reason: `PDC 过于扁平（P5m/FTP = ${(p5m / ftp).toFixed(2)} < 1.12），自动弃权不强行反解 VLamax`,
      vo2max: null, vlamax: null, mlssWatts: null, fatMaxWatts: null, fatMaxGPerHr: null, curve: []
    };
  }

  const vo2maxRaw = vo2Ovr != null ? vo2Ovr : (p5m != null ? (10.8 * p5m / weightKg + 7.0) : (10.8 * (ftp * 1.20) / weightKg + 7.0));
  const vo2max = Math.max(30, Math.min(88, vo2maxRaw));

  // Heuristic Mader-inspired steady-state production (vLaSs) vs clearance (vLaOx) proxy in mmol/L/min
  const kOx = 0.135; // calibrated so ~3.4 W/kg FTP & 4.3 W/kg 5m yields VLamax ~0.50-0.55 mmol/L/s
  const ks2 = 16.0;
  const vo2AtP = p => Math.min(vo2max, 7.0 + 10.8 * Math.max(0, p) / weightKg);
  const vLaSsAt = (p, vlamax) => {
    const vo2 = vo2AtP(p);
    const frac = Math.min(0.995, Math.max(0.05, vo2 / vo2max));
    const adpProxy = Math.pow(frac / Math.max(0.02, 1 - frac * 0.72), 1.8);
    return (vlamax * 60) / (1 + ks2 / Math.max(0.01, adpProxy));
  };
  const vLaOxAt = p => {
    const vo2 = vo2AtP(p);
    return kOx * vo2;
  };

  let vlamax = vlaOvr;
  if (vlamax == null) {
    let lo = 0.20, hi = 1.00;
    for (let iter = 0; iter < 40; iter++) {
      const mid = (lo + hi) / 2;
      const diff = vLaSsAt(ftp, mid) - vLaOxAt(ftp);
      if (diff > 0) hi = mid; else lo = mid;
    }
    vlamax = (lo + hi) / 2;
    if (vlamax <= 0.205 || vlamax >= 0.995) {
      return {
        version: 'mader_v2',
        status: 'abstain',
        reason: `反解 VLamax 超出生理合理范围 [0.20, 1.00] mmol/L/s，已自动弃权`,
        vo2max: +vo2max.toFixed(1), vlamax: null, mlssWatts: null, fatMaxWatts: null, fatMaxGPerHr: null, curve: []
      };
    }
  } else {
    vlamax = Math.max(0.20, Math.min(1.00, vlamax));
  }

  const pStart = Math.max(50, Math.round(ftp * 0.30));
  const pEnd = Math.round(ftp * 1.25);
  const step = Math.max(5, Math.round((pEnd - pStart) / 36));
  const curve = [];
  let mlssWatts = null, fatMaxWatts = null, fatMaxGPerHr = -1;
  let prevNet = null, prevP = null;

  for (let p = pStart; p <= pEnd; p += step) {
    const ss = vLaSsAt(p, vlamax);
    const ox = vLaOxAt(p);
    const net = ss - ox;
    if (mlssWatts == null && prevNet != null) {
      // C1-4: Only accept a true negative->positive zero crossing or saturation from negative to zero
      if (prevNet < 0 && Math.abs(net) <= 1e-6) {
        mlssWatts = Math.round(p);
      } else if (prevNet <= 0 && net >= 0 && prevNet !== net && (net - prevNet) > 1e-9) {
        mlssWatts = Math.round(prevP + (p - prevP) * (-prevNet / (net - prevNet)));
      }
    }
    prevNet = net; prevP = p;

    const vo2 = vo2AtP(p);
    const relInt = vo2 / vo2max;
    const kcalPerMin = (p * 0.06) / (4.184 * 0.22);
    // Substrate split shifted by VLamax (higher VLamax suppresses fat oxidation)
    const vlaShift = (vlamax - 0.50) * 0.35;
    const choFrac = Math.max(0.15, Math.min(1.0, 0.25 + 0.90 * Math.pow(Math.max(0, relInt - 0.20), 1.35) + vlaShift));
    const fatFrac = Math.max(0, 1 - choFrac);
    const fatGPerHr = +(kcalPerMin * fatFrac * 60 / 9.0).toFixed(1);
    const carbGPerHr = +(kcalPerMin * choFrac * 60 / 4.0).toFixed(1);
    if (fatGPerHr > fatMaxGPerHr) {
      fatMaxGPerHr = fatGPerHr;
      fatMaxWatts = p;
    }
    curve.push({ watts: p, vLaSs: +ss.toFixed(2), vLaOx: +ox.toFixed(2), netLa: +net.toFixed(2), fatGPerHr, carbGPerHr });
  }

  // V3 & M2/AN-06: Never fabricate mlssWatts or FatMax when outside model equilibrium range
  if (mlssWatts == null) {
    return {
      version: 'mader_v2',
      status: 'outside_model_range',
      reason: '在当前功率网格内未出现 vLaSs = vLaOx 平衡交叉点，请检查 VO2max / VLamax 覆写范围',
      vo2max: +vo2max.toFixed(1),
      vlamax: +vlamax.toFixed(2),
      mlssWatts: null,
      fatMaxWatts: null,
      fatMaxGPerHr: null,
      curve
    };
  }

  return {
    version: 'mader_v2',
    status: 'ready',
    vo2max: +vo2max.toFixed(1),
    vlamax: +vlamax.toFixed(2),
    mlssWatts,
    fatMaxWatts,
    fatMaxGPerHr: fatMaxGPerHr > 0 ? fatMaxGPerHr : 0,
    curve
  };
}

function computeDurabilitySim(opts = {}) {
  const weightKg = Math.max(35, Number(opts.weightKg) > 0 ? Number(opts.weightKg) : 68);
  const ftp = Math.max(50, Number(opts.ftp) > 0 ? Number(opts.ftp) : 180);
  const powerPct = Math.max(50, Math.min(100, Number(opts.powerPct) || 75));
  const exoDualSource = opts.exoDualSource !== undefined ? !!opts.exoDualSource : true;
  const hasRatio = opts.exoDualRatio !== null && opts.exoDualRatio !== undefined && Number.isFinite(Number(opts.exoDualRatio));
  const clampedDualRatio = hasRatio ? Math.max(0, Math.min(1, Number(opts.exoDualRatio))) : null;
  const exoCap = clampedDualRatio !== null ? Math.round(60 + 30 * clampedDualRatio) : (exoDualSource ? 90 : 60);
  const rawExo = Math.max(0, Number(opts.exoCarbPerHr) || 0);
  const cappedExoPerHr = Math.min(exoCap, rawExo);
  const loading = ['depleted', 'normal', 'full'].includes(opts.loading) ? opts.loading : 'normal';
  const mealGap = ['<1.5h', '1.5-3h', '>3h_fasted'].includes(opts.mealGap) ? opts.mealGap : '1.5-3h';
  const phenotype = ['fat_adapted', 'balanced', 'glycolytic'].includes(opts.phenotype) ? opts.phenotype : 'balanced';

  const loadFactor = loading === 'depleted' ? 2.5 : (loading === 'full' ? 7.0 : 4.8);
  const baseMuscleG = weightKg * loadFactor;
  const baseLiverG = mealGap === '<1.5h' ? 105 : (mealGap === '>3h_fasted' ? 55 : 85);
  const phenoShift = phenotype === 'fat_adapted' ? -0.08 : (phenotype === 'glycolytic' ? 0.08 : 0);

  const targetWatts = Math.round(ftp * (powerPct / 100));
  const ge = 0.22;
  // V6: Dynamic substrate oxidation helper recalculated from current effective power each minute
  const calcOxAtWatts = watts => {
    const w = Math.max(0, watts);
    const relInt = w / ftp;
    const kcalPerMin = (w * 0.06) / (4.184 * ge);
    const choFrac = Math.max(0.20, Math.min(0.98, 0.22 + 0.88 * Math.pow(Math.max(0, relInt - 0.30) / 0.70, 1.45) + phenoShift));
    const fatFrac = Math.max(0, 1 - choFrac);
    return {
      kcalPerMin,
      totalChoPerMin: (kcalPerMin * choFrac) / 4.0,
      fatPerMin: (kcalPerMin * fatFrac) / 9.0
    };
  };
  const baseOx = calcOxAtWatts(targetWatts);
  const fatOxPerHr = +(baseOx.fatPerMin * 60).toFixed(1);
  const choOxPerHr = +(baseOx.totalChoPerMin * 60).toFixed(1);
  // V5: Cap effective oxidized exogenous carb to actual total carb oxidation demand
  const effExoPerHr = +Math.min(cappedExoPerHr, choOxPerHr).toFixed(1);
  const unoxidizedExoPerHr = +Math.max(0, rawExo - effExoPerHr).toFixed(1);

  const runScenario = (scale, exoPerHrOverride = cappedExoPerHr) => {
    const mInit = baseMuscleG * scale;
    const lInit = baseLiverG * scale;
    let m = mInit, l = lInit;
    let bonkMin = null, limiter = null;
    const timeline = [];
    for (let t = 0; t <= 360; t++) {
      const mPct = Math.max(0, (m / mInit) * 100);
      const lPct = Math.max(0, (l / lInit) * 100);
      let phase = 'fresh', effFactor = 1.0;
      if (mPct <= 15 || lPct <= 15) {
        phase = 'locked';
        effFactor = 0.62;
        if (bonkMin == null) {
          bonkMin = t;
          if (mPct <= 15 && lPct <= 15) limiter = '双室同步低谷';
          else if (lPct <= 15) limiter = '肝糖原耗竭';
          else limiter = '肌糖原耗竭';
        }
      } else if (mPct <= 35 || lPct <= 35) {
        phase = 'decline';
        effFactor = 0.85 + 0.15 * ((Math.min(mPct, lPct) - 15) / 20);
      }
      const curWatts = targetWatts * effFactor;
      if (t % 5 === 0) {
        timeline.push({
          min: t,
          musclePct: +mPct.toFixed(1),
          liverPct: +lPct.toFixed(1),
          effWatts: Math.round(curWatts),
          phase
        });
      }
      if (t === 360) break;
      // V6: Recalculate energy & substrate oxidation from current effective watts (energy conservation)
      const curOx = calcOxAtWatts(curWatts);
      const ramp = Math.min(1, t / 20);
      // V5: Effective exogenous carb oxidized this minute cannot exceed current carb oxidation demand
      const effExoMin = Math.min((exoPerHrOverride / 60) * ramp, curOx.totalChoPerMin);
      const endoDemand = Math.max(0, curOx.totalChoPerMin - effExoMin);
      const liverShare = mPct < 30 ? 0.30 : 0.20;
      const lDrain = endoDemand * liverShare;
      const mDrain = endoDemand * (1 - liverShare);
      m = Math.max(0, m - mDrain);
      l = Math.max(0, l - lDrain);
    }
    return { bonkMin, limiter: limiter || '360m内未撞墙', timeline };
  };

  const cons = runScenario(0.85);
  const mid = runScenario(1.0);
  const opt = runScenario(1.15);
  const noCarb = runScenario(1.0, 0);

  const bonkMidVal = mid.bonkMin;
  const noCarbVal = noCarb.bonkMin;
  const gainMin = (noCarbVal != null && bonkMidVal != null)
    ? Math.max(0, bonkMidVal - noCarbVal)
    : (noCarbVal != null && bonkMidVal == null ? (360 - noCarbVal) : 0);

  const lockedEffWatts = Math.round(targetWatts * 0.62);
  const lockedOx = calcOxAtWatts(lockedEffWatts);
  const lockedChoOxPerHr = +(lockedOx.totalChoPerMin * 60).toFixed(1);
  const lockedFatOxPerHr = +(lockedOx.fatPerMin * 60).toFixed(1);

  const notices = [];
  if (rawExo > exoCap) notices.push(`吸收上限约 ${exoCap} g/h，超出部分未计入有效氧化。${exoDualSource ? '' : '勾选 1:0.8 双源可将上限提升至 90 g/h。'}`);
  if (unoxidizedExoPerHr > 0.5 && effExoPerHr < cappedExoPerHr) {
    notices.push(`设定补碳 (${rawExo} g/h) 超过目标强度总碳水氧化需求 (${choOxPerHr} g/h)，约 ${unoxidizedExoPerHr} g/h 未氧化（可能带来胃肠负担），未计入有效糖原节省。`);
  }
  if (powerPct >= 88) notices.push('当前强度接近阈值/甜区，高糖酵解消耗会导致糖原快速下降，建议按区间窗保守端安排补碳。');
  if (bonkMidVal != null) {
    const exoCoversLocked = cappedExoPerHr >= lockedChoOxPerHr;
    notices.push(`第 ${bonkMidVal}m 进入受限阶段（功率降至 ${lockedEffWatts}W），碳水/脂肪氧化降至 ${lockedChoOxPerHr} / ${lockedFatOxPerHr} g/h${exoCoversLocked ? '，外源补碳覆盖全部需求故平台停滞' : ''}。`);
  }

  return {
    version: 'durability_sim_v2',
    status: 'ready',
    targetWatts,
    lockedEffWatts,
    lockedChoOxPerHr,
    lockedFatOxPerHr,
    effExoPerHr,
    unoxidizedExoPerHr,
    exoCap,
    choOxPerHr,
    fatOxPerHr,
    muscleInitG: Math.round(baseMuscleG),
    liverInitG: Math.round(baseLiverG),
    bonkMinLow: cons.bonkMin,
    bonkMinMid: bonkMidVal,
    bonkMinHigh: opt.bonkMin,
    limiter: mid.limiter,
    noCarbBonkMid: noCarbVal,
    gainMin,
    notices,
    timeline: mid.timeline
  };
}

function renderLactatePointsList() {
  const box = document.getElementById('lac-points-list');
  if (!box) return;
  // V1: Sanitize before rendering and escape HTML values
  const pts = sanitizeLactateTests(STATE.lactateTests);
  STATE.lactateTests = pts;
  if (!pts.length) {
    box.innerHTML = '<span class="text-slate-500">尚未添加阶梯测试点（至少需 5 个不同功率点）</span>';
    return;
  }
  box.innerHTML = pts.map((p, idx) => `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-800 border border-garmin-border text-slate-200">${esc(String(Number(p.power)))}W / ${esc(Number(p.lactate).toFixed(1))}<button type="button" data-lac-del="${idx}" class="text-rose-400 hover:text-rose-300 font-bold" aria-label="删除测试点">×</button></span>`).join('');
  box.querySelectorAll('[data-lac-del]').forEach(btn => {
    btn.addEventListener('click', () => {
      STATE.lactateTests.splice(Number(btn.dataset.lacDel), 1);
      saveState();
      renderMetabolicLab(true);
    });
  });
}

function renderMetabolicLab(allowChart = false) {
  const card = document.getElementById('metabolic-lactate-card');
  if (!card) return;
  card.querySelectorAll('[data-meta-track]').forEach(b => {
    const isAct = b.dataset.metaTrack === activeMetabolicTrack;
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });
  const pLac = document.getElementById('meta-panel-lactate');
  const pMad = document.getElementById('meta-panel-mader');
  const badge = document.getElementById('meta-track-badge');
  if (pLac) pLac.classList.toggle('hidden', activeMetabolicTrack !== 'lactate');
  if (pMad) pMad.classList.toggle('hidden', activeMetabolicTrack !== 'mader');
  if (badge) {
    badge.textContent = activeMetabolicTrack === 'lactate' ? '轨道 A · 实测血乳酸拟合' : '轨道 B · Mader 启发式模拟（估算）';
  }

  renderLactatePointsList();
  const ftp = Math.max(50, Number(STATE.settings.ftp) || 180);
  const wt = Math.max(35, Number(STATE.settings.weight) || 68);
  // V13 & M5/AN-09: Only treat P5m as measured when 90d PDC spans across 300s (min <= 300 && max >= 300)
  const pdcSecs = (STATE.powerCurve90d && Array.isArray(STATE.powerCurve90d.secs) && STATE.powerCurve90d.secs.length)
    ? STATE.powerCurve90d.secs.map(Number).filter(Number.isFinite) : [];
  const minPdcSec = pdcSecs.length ? Math.min(...pdcSecs) : Infinity;
  const maxPdcSec = pdcSecs.length ? Math.max(...pdcSecs) : 0;
  const p5m = (minPdcSec <= 300 && maxPdcSec >= 300) ? expectedPowerFromCurve(STATE.powerCurve90d, 300) : null;

  const lacRes = computeLactateFitModel(STATE.lactateTests);
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('lac-kpi-lt1-ll', lacRes.lt1LogLog != null ? `${lacRes.lt1LogLog} W` : '--');
  setTxt('lac-kpi-lt1-b05', lacRes.lt1Base05 != null ? `${lacRes.lt1Base05} W` : '--');
  setTxt('lac-kpi-lt2-mdmax', lacRes.lt2ModDmax != null ? `${lacRes.lt2ModDmax} W` : '--');
  setTxt('lac-kpi-obla', (lacRes.obla2 != null || lacRes.obla4 != null) ? `${lacRes.obla2 ?? '--'} / ${lacRes.obla4 ?? '--'} W` : '--');
  const lacSt = document.getElementById('lac-status');
  if (lacSt) {
    if (lacRes.status === 'ready') {
      lacSt.innerHTML = `<span class="text-emerald-300 font-semibold">3 阶多项式拟合就绪</span> · ${lacRes.points.length} 个实测点 · R² = ${lacRes.r2 != null ? lacRes.r2.toFixed(3) : '--'}。`;
    } else if (lacRes.status === 'unreliable') {
      lacSt.innerHTML = `<span class="text-rose-300 font-semibold">拟合不可靠（已拦截）</span> · ${esc(lacRes.reason || '曲线出现异常波动')}`;
    } else {
      lacSt.innerHTML = `当前 ${lacRes.points.length}/5 个有效测试点，添加至少 5 个不同功率点的血乳酸数据后自动拟合 LT1/LT2/OBLA。`;
    }
  }

  const dSimState = STATE.durabilitySim || defaultState().durabilitySim;
  // V11: Echo persisted Mader override values back to inputs (leave empty when 0)
  const elMadVo2 = document.getElementById('mader-vo2-override');
  const elMadVla = document.getElementById('mader-vla-override');
  if (elMadVo2 && document.activeElement !== elMadVo2) {
    elMadVo2.value = dSimState.vo2maxOverride > 0 ? String(dSimState.vo2maxOverride) : '';
  }
  if (elMadVla && document.activeElement !== elMadVla) {
    elMadVla.value = dSimState.vlamaxOverride > 0 ? String(dSimState.vlamaxOverride) : '';
  }
  const madRes = computeMaderMetabolicModel({
    p5m,
    ftp,
    weightKg: wt,
    vo2maxOverride: dSimState.vo2maxOverride || 0,
    vlamaxOverride: dSimState.vlamaxOverride || 0
  });
  setTxt('mader-kpi-vo2', madRes.vo2max != null ? `${madRes.vo2max}` : '--');
  setTxt('mader-kpi-vla', madRes.vlamax != null ? `${madRes.vlamax}` : '--');
  setTxt('mader-kpi-mlss', madRes.mlssWatts != null ? `${madRes.mlssWatts} W` : '--');
  setTxt('mader-kpi-fatmax', madRes.fatMaxWatts != null ? `${madRes.fatMaxWatts} W` : '--');
  setTxt('mader-kpi-fatmax-sub', madRes.fatMaxGPerHr != null ? `${madRes.fatMaxGPerHr} g/h` : '-- g/h');
  const madSt = document.getElementById('mader-status');
  if (madSt) {
    const ovrNote = [
      dSimState.vo2maxOverride > 0 ? `VO2max 覆写=${dSimState.vo2maxOverride}` : '',
      dSimState.vlamaxOverride > 0 ? `VLamax 覆写=${dSimState.vlamaxOverride}` : ''
    ].filter(Boolean).join('、');
    if (madRes.status === 'ready') {
      madSt.innerHTML = `<span class="text-emerald-300 font-semibold">启发式模拟就绪</span> · 基于 ${p5m ? `90d P5m=${p5m}W（实测覆盖）` : '1.20×FTP 估算（曲线未覆盖 5m）'} 与 FTP=${ftp}W、体重 ${wt}kg${ovrNote ? `（已生效：${esc(ovrNote)}）` : ''}。由 FTP 锚定的启发式构造值（未实测血乳酸）。`;
    } else if (madRes.status === 'outside_model_range') {
      madSt.innerHTML = `<span class="text-amber-300 font-semibold">超出模型平衡范围</span> · ${esc(madRes.reason)}`;
    } else {
      madSt.innerHTML = `<span class="text-amber-300 font-semibold">已自动弃权</span> · ${esc(madRes.reason)}`;
    }
  }

  // Durability Sim controls sync & computation
  const elExo = document.getElementById('dur-exo-carb');
  const elDual = document.getElementById('dur-dual-source');
  const elPwr = document.getElementById('dur-power-pct');
  const elGap = document.getElementById('dur-meal-gap');
  const elPh = document.getElementById('dur-phenotype');
  if (elExo) elExo.value = dSimState.exoCarbPerHr;
  if (elDual) elDual.checked = !!dSimState.exoDualSource;
  if (elPwr) elPwr.value = dSimState.powerPct;
  if (elGap) elGap.value = dSimState.mealGap || '1.5-3h';
  if (elPh) elPh.value = dSimState.phenotype || 'balanced';
  document.querySelectorAll('#metabolic-durability-card [data-dur-load]').forEach(b => {
    const isAct = b.dataset.durLoad === (dSimState.loading || 'normal');
    b.classList.toggle('active', isAct);
    b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });

  const durRes = computeDurabilitySim({
    weightKg: wt,
    ftp,
    powerPct: dSimState.powerPct,
    exoCarbPerHr: dSimState.exoCarbPerHr,
    exoDualSource: dSimState.exoDualSource,
    exoDualRatio: dSimState.exoDualRatio,
    loading: dSimState.loading,
    mealGap: dSimState.mealGap,
    phenotype: dSimState.phenotype
  });
  setTxt('dur-exo-carb-val', `${dSimState.exoCarbPerHr} g/h`);
  const durDualHintEl = document.getElementById('dur-dual-ratio-hint');
  if (durDualHintEl) {
    const hasSyncRatio = dSimState.exoDualRatio !== null && dSimState.exoDualRatio !== undefined && Number.isFinite(Number(dSimState.exoDualRatio));
    const effRatio = hasSyncRatio ? Math.max(0, Math.min(1, Number(dSimState.exoDualRatio))) : (dSimState.exoDualSource ? 1 : 0);
    const effCap = effRatio > 0 ? Math.min(90, Math.round(60 + 30 * effRatio)) : 60;
    durDualHintEl.textContent = hasSyncRatio
      ? `已同步补给双源占比 ${Math.round(effRatio * 100)}% → 有效吸收上限 ${effCap} g/h`
      : (dSimState.exoDualSource ? '双源模式 (100%) → 有效吸收上限 90 g/h' : '单源模式 → 有效吸收上限 60 g/h');
  }
  setTxt('dur-power-pct-val', `${dSimState.powerPct}% FTP`);
  setTxt('dur-power-watts-sub', `约 ${durRes.targetWatts} W · 肌 ${durRes.muscleInitG}g / 肝 ${durRes.liverInitG}g`);

  // V15: Proper right-censored display for Durability window & gain
  const fmtBonk = v => v == null ? '>360m' : `${v}m`;
  const winTxt = (durRes.bonkMinLow == null && durRes.bonkMinHigh == null)
    ? '>360m'
    : `${fmtBonk(durRes.bonkMinLow)}–${fmtBonk(durRes.bonkMinHigh)}`;
  const hasLockedStage = Array.isArray(durRes.timeline) && durRes.timeline.some(pt => pt.phase === 'locked');
  setTxt('dur-kpi-window', winTxt);
  setTxt('dur-kpi-mid', hasLockedStage
    ? `含受限/锁定阶段 · 中性估算 ${fmtBonk(durRes.bonkMinMid)}（详见下方曲线与提示）`
    : `目标强度参考值 · 中性估算 ${fmtBonk(durRes.bonkMinMid)}`);
  setTxt('dur-kpi-limiter', durRes.limiter);
  const gainTxt = (durRes.bonkMinMid == null && durRes.noCarbBonkMid != null)
    ? `>+${360 - durRes.noCarbBonkMid} min`
    : (durRes.gainMin > 0 ? `+${durRes.gainMin} min` : (durRes.bonkMinMid == null ? '未撞墙' : '0 min'));
  setTxt('dur-kpi-gain', gainTxt);
  setTxt('dur-kpi-nocarb', `0g/h 约 ${fmtBonk(durRes.noCarbBonkMid)}`);
  setTxt('dur-kpi-ox', `${durRes.choOxPerHr} / ${durRes.fatOxPerHr} g/h`);
  setTxt('dur-kpi-exo', durRes.unoxidizedExoPerHr > 0.5
    ? `有效外源 ${durRes.effExoPerHr} g/h（未氧化 ${durRes.unoxidizedExoPerHr}）`
    : `有效外源 ${durRes.effExoPerHr} g/h`);

  const phaseBar = document.getElementById('dur-phase-bar');
  if (phaseBar) {
    phaseBar.innerHTML = durRes.timeline.slice(0, -1).map(pt => {
      const col = pt.phase === 'locked' ? 'bg-rose-500' : (pt.phase === 'decline' ? 'bg-amber-400' : 'bg-emerald-500');
      return `<div class="h-full ${col} flex-1" title="${pt.min}m: ${pt.phase}"></div>`;
    }).join('');
  }
  const durNot = document.getElementById('dur-notice');
  if (durNot) {
    if (durRes.notices.length) {
      durNot.classList.remove('hidden');
      durNot.innerHTML = durRes.notices.map(x => `<div>• ${esc(x)}</div>`).join('');
    } else {
      durNot.classList.add('hidden');
      durNot.innerHTML = '';
    }
  }

  if (!allowChart) return;
  const isMobChart = typeof window !== 'undefined' && window.innerWidth < 640;
  const gcTooltip = { backgroundColor: '#0B0E11', borderColor: '#262E3A', borderWidth: 1, titleColor: '#F3F4F6', bodyColor: '#F3F4F6', cornerRadius: 4, displayColors: true };

  // Chart 1: Dual-Track Lactate / Mader
  if (chartLactateMeta) { chartLactateMeta.destroy(); chartLactateMeta = null; }
  if (chartReady('chart-metabolic-lactate')) {
    if (activeMetabolicTrack === 'lactate') {
      chartLactateMeta = new Chart(document.getElementById('chart-metabolic-lactate').getContext('2d'), {
        type: 'scatter',
        data: {
          datasets: [
            { label: '实测血乳酸点', data: lacRes.points.map(p => ({ x: p.power, y: p.lactate })), backgroundColor: '#f59e0b', borderColor: '#fbbf24', pointRadius: 5 },
            ...(lacRes.curve.length ? [{ type: 'line', label: '3阶拟合曲线', data: lacRes.curve.map(p => ({ x: p.power, y: p.lactate })), borderColor: '#a855f7', borderWidth: 2, pointRadius: 0, fill: false, tension: 0.2 }] : [])
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip },
          scales: {
            x: { type: 'linear', title: { display: true, text: '功率 (W)', color: '#8B949E' }, grid: { color: '#21262D' }, ticks: { color: '#484F58' } },
            y: { title: { display: true, text: '血乳酸 (mmol/L)', color: '#8B949E' }, grid: { color: '#21262D' }, ticks: { color: '#484F58' }, beginAtZero: true }
          }
        }
      });
    } else if (madRes.curve.length) {
      chartLactateMeta = new Chart(document.getElementById('chart-metabolic-lactate').getContext('2d'), {
        type: 'line',
        data: {
          labels: madRes.curve.map(p => `${p.watts}W`),
          datasets: [
            { label: '乳酸产生 vLaSs', data: madRes.curve.map(p => p.vLaSs), borderColor: '#f43f5e', borderWidth: 2, pointRadius: 0, tension: 0.25 },
            { label: '乳酸清除 vLaOx', data: madRes.curve.map(p => p.vLaOx), borderColor: '#10b981', borderWidth: 2, pointRadius: 0, tension: 0.25 },
            { label: '脂肪氧化 (g/h)', data: madRes.curve.map(p => p.fatGPerHr), borderColor: '#38bdf8', borderDash: [5, 4], borderWidth: 1.8, pointRadius: 0, tension: 0.25, yAxisID: 'y1' }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip },
          scales: {
            x: { grid: { display: false }, ticks: { color: '#484F58', maxTicksLimit: isMobChart ? 5 : 10 } },
            y: { title: { display: true, text: 'mmol/L/min', color: '#8B949E' }, grid: { color: '#21262D' }, ticks: { color: '#484F58' } },
            y1: { position: 'right', title: { display: true, text: '脂肪 g/h', color: '#38bdf8' }, grid: { drawOnChartArea: false }, ticks: { color: '#38bdf8' } }
          }
        }
      });
    }
  }

  // Chart 2: Durability Dual-Compartment Glycogen Bonk Simulator
  if (chartDurability) { chartDurability.destroy(); chartDurability = null; }
  if (chartReady('chart-durability')) {
    chartDurability = new Chart(document.getElementById('chart-durability').getContext('2d'), {
      type: 'line',
      data: {
        labels: durRes.timeline.map(p => `${p.min}m`),
        datasets: [
          { label: '肌糖原储备 (%)', data: durRes.timeline.map(p => p.musclePct), borderColor: '#007CC3', borderWidth: 2, pointRadius: 0, tension: 0.2 },
          { label: '肝糖原储备 (%)', data: durRes.timeline.map(p => p.liverPct), borderColor: '#f59e0b', borderWidth: 2, pointRadius: 0, tension: 0.2 },
          { label: '有效持续功率 (W)', data: durRes.timeline.map(p => p.effWatts), borderColor: '#10b981', borderDash: [5, 4], borderWidth: 1.8, pointRadius: 0, tension: 0.15, yAxisID: 'y1' }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#484F58', maxTicksLimit: isMobChart ? 5 : 10 } },
          y: { min: 0, max: 100, title: { display: true, text: '糖原储备 (%)', color: '#8B949E' }, grid: { color: '#21262D' }, ticks: { color: '#484F58' } },
          y1: { position: 'right', title: { display: true, text: '有效功率 (W)', color: '#10b981' }, grid: { drawOnChartArea: false }, ticks: { color: '#10b981' } }
        }
      }
    });
  }
}

function switchAnalyticsSubtab(subtab) {
  const valid = ['overview', 'power', 'hr', 'metabolic'];
  activeAnalyticsSubtab = valid.includes(subtab) ? subtab : 'overview';
  valid.forEach(k => {
    const p = document.getElementById(`ana-panel-${k}`);
    if (p) p.classList.toggle('hidden', k !== activeAnalyticsSubtab);
  });
  document.querySelectorAll('#analytics-subnav [data-ana-subtab]').forEach(btn => {
    const isAct = btn.dataset.anaSubtab === activeAnalyticsSubtab;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    btn.setAttribute('tabindex', isAct ? '0' : '-1');
  });
  renderAnalyticsTab();
}

function renderAnalyticsTab() {
  const prod = computeProductiveState();
  document.getElementById('hdr-status-badge').textContent = prod.status;
  document.getElementById('hdr-status-badge').className = `pill ${prod.badgeCls}`;
  const rBadge = document.getElementById('ana-readiness-badge');
  const gBadge = document.getElementById('ana-growth-badge');
  if (rBadge) { rBadge.textContent = prod.rLabel; rBadge.className = `pill ${prod.rBadgeCls}`; }
  if (gBadge) { gBadge.textContent = prod.gLabel; gBadge.className = `pill ${prod.gBadgeCls}`; }

  document.getElementById('ana-ctl').textContent = prod.ctl != null ? prod.ctl : '--';
  document.getElementById('ana-atl').textContent = prod.atl != null ? prod.atl : '--';
  document.getElementById('ana-acwr').textContent = prod.acwr != null ? prod.acwr : '--';
  document.getElementById('ana-ready').textContent = prod.readiness != null ? `${prod.readiness}` : '--';
  document.getElementById('ana-ready').className = `text-lg font-mono font-bold ${prod.readiness == null ? 'text-slate-400' : prod.readiness >= 70 ? 'text-emerald-400' : prod.readiness >= 65 ? 'text-amber-400' : 'text-rose-400'}`;
  document.getElementById('ana-wellness-line').textContent = prod.wellnessSummary;
  document.getElementById('ana-prod-desc').textContent = prod.focusHint;
  const gBar = document.getElementById('ana-guardrails-bar');
  if (gBar) {
    const gs = prod.guardrails || [];
    gBar.innerHTML = gs.length
      ? gs.map(g => `<span class="pill ${g.severity === 'danger' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40' : g.severity === 'warn' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'}" title="${esc(g.detail)}">${g.code} · ${esc(g.label)}</span>`).join('')
      : (prod.hasRealData ? '<span class="pill bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">G1–G4 安全护栏全部正常</span>' : '');
  }

  document.getElementById('lf-low-pct').textContent = `${prod.lowPct}%`;
  document.getElementById('lf-low-bar').style.width = `${prod.lowPct}%`;
  document.getElementById('lf-high-pct').textContent = `${prod.highPct}%`;
  document.getElementById('lf-high-bar').style.width = `${prod.highPct}%`;
  document.getElementById('lf-ana-pct').textContent = `${prod.anaPct}%`;
  document.getElementById('lf-ana-bar').style.width = `${prod.anaPct}%`;

  // Structured FTP Basis card (250s / 470s / 1350s)
  const basis = STATE.settings.ftpBasis || { value: STATE.settings.ftp, source: 'manual', cert: 'self_reported', appliedAt: '' };
  const srcLabels = { manual: '手动设定', pdc_1350s: '1350s 判据', capacity_floor: '能力底线衰减', test_20m: '20m 实测', ramp: 'Ramp 测试', eftp: 'Intervals eFTP' };
  const certLabels = { self_reported: '自报基准', max_effort: '最大努力验证', test_activity: '测试验证', lab: '实验室认证' };
  document.getElementById('ftp-cur-val').textContent = `${STATE.settings.ftp}W`;
  document.getElementById('ftp-basis-meta').innerHTML = `
    <span class="pill bg-slate-800 text-slate-200 border border-garmin-border">来源: ${srcLabels[basis.source] || '手动'}</span>
    <span class="pill bg-purple-500/15 text-purple-300 border border-purple-500/30">${certLabels[basis.cert] || '自报'}</span>
    ${basis.appliedAt ? `<span class="text-slate-500 font-mono">生效 ${basis.appliedAt}</span>` : ''}`;

  if (STATE.refFtpStats) {
    document.getElementById('ftp-env-val').textContent = `${STATE.refFtpStats.pdc1350s}W`;
    document.getElementById('ftp-act-val').textContent = `${STATE.refFtpStats.map470s}/${STATE.refFtpStats.ramp250s}W`;
    document.getElementById('ftp-advice-note').textContent = `1350s(22.5m) 实证判据为 ${STATE.refFtpStats.pdc1350s}W（P60 ${STATE.refFtpStats.actual60}W）；点击右上角可对比全部备选口径并手动采纳。`;
  }

  // Expected Power Calculator & Normalized W/kg Profile
  updateExpectedPowerUi();
  const wkg = computeWkgProfile(STATE.refFtpStats, STATE.settings.weight, STATE.settings.ftp);
  const tBadge = document.getElementById('wkg-tier-badge');
  if (tBadge) { tBadge.textContent = `${wkg.tier} · 5m归一化 ${wkg.norm5m} W/kg`; tBadge.className = `pill ${wkg.tierCls}`; }
  const wtBadge = document.getElementById('wkg-type-badge');
  if (wtBadge) wtBadge.textContent = `${wkg.riderType} · 体重 ${wkg.weight}kg`;
  const wGrid = document.getElementById('wkg-bars-grid');
  if (wGrid) {
    wGrid.innerHTML = wkg.dims.map(d => `
      <div class="bg-[#0d131d] border border-garmin-border rounded-lg p-2.5 space-y-1.5">
        <div class="text-[11px] text-slate-400">${d.k}</div>
        <div class="flex items-baseline justify-between font-mono">
          <span class="text-sm font-bold text-white">${d.wkg}</span>
          <span class="text-[11px] text-slate-400">${d.w}W</span>
        </div>
        <div class="h-1.5 bg-slate-800 rounded-full overflow-hidden"><div class="h-full ${d.col}" style="width:${d.sc}%"></div></div>
      </div>`).join('');
  }

  // Render non-canvas v19.0–v19.2 cards
  renderZoneButterflyCard();
  renderPeakPowerTable();
  const isAnaVisible = !document.getElementById('tab-analytics').classList.contains('hidden');
  renderEfTrendCard(isAnaVisible && activeAnalyticsSubtab === 'hr');
  renderHrCurveCard(isAnaVisible && activeAnalyticsSubtab === 'hr');
  renderMetabolicLab(isAnaVisible && activeAnalyticsSubtab === 'metabolic');

  // Lazy chart render: skip creating hidden 0x0 Chart instances when Analytics tab or subtab is hidden
  if (!isAnaVisible) return;
  const isMobChart = typeof window !== 'undefined' && window.innerWidth < 640;
  const gcTooltip = { backgroundColor: '#0B0E11', borderColor: '#262E3A', borderWidth: 1, titleColor: '#F3F4F6', bodyColor: '#F3F4F6', cornerRadius: 4, displayColors: true };

  if (activeAnalyticsSubtab === 'overview') {
    // PMC Chart
    if (chartPmc) chartPmc.destroy();
    const well = STATE.wellness.slice(-30);
    const labels = well.length ? well.map(w => w.id.slice(5)) : ['D-28','D-21','D-14','D-7','今日'];
    const ctlData = well.length ? well.map(w => +(w.ctl||0).toFixed(1)) : [48,50,51,53,55];
    const atlData = well.length ? well.map(w => +(w.atl||0).toFixed(1)) : [45,52,55,58,60];
    if (chartReady('chart-pmc')) chartPmc = new Chart(document.getElementById('chart-pmc').getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: 'CTL 体能', data: ctlData, borderColor: '#007CC3', borderWidth: 2, tension: 0.25, pointRadius: isMobChart ? 0 : 2 },
          { label: 'ATL 疲劳', data: atlData, borderColor: '#F39C12', borderWidth: 2, tension: 0.25, pointRadius: isMobChart ? 0 : 2 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip }, scales: { x: { grid: { display: false }, ticks: { color: '#484F58', maxTicksLimit: isMobChart ? 3 : 8 } }, y: { border: { display: false }, ticks: { color: '#484F58' }, grid: { color: '#21262D', tickLength: 0 } } } }
    });
  }

  if (activeAnalyticsSubtab === 'power') {
    // Dual Indoor vs Outdoor PDC Chart with 250s / 470s / 1350s criteria
    if (chartPdc) chartPdc.destroy();
    const pdcSecs = [180, 250, 300, 470, 720, 1200, 1350, 3600];
    const pdcLabels = ['3m', '250s(RAMP)', '5m', '470s(MAP)', '12m', '20m', '1350s(FTP)', '60m'];
    const allVals = STATE.powerCurve90d ? pdcSecs.map(sec => expectedPowerFromCurve(STATE.powerCurve90d, sec)) : [220,210,205,191,180,174,174,168];
    const datasets = [{ label: '90天综合/户外 PDC (W)', data: allVals, borderColor: '#2ECC71', backgroundColor: 'rgba(46,204,113,0.10)', borderWidth: 2, fill: true, tension: 0.25 }];
    if (STATE.powerCurveIndoor90d) {
      const inVals = pdcSecs.map(sec => expectedPowerFromCurve(STATE.powerCurveIndoor90d, sec));
      datasets.push({ label: '90天室内骑行台 PDC (W)', data: inVals, borderColor: '#00A8E8', borderWidth: 2, borderDash: [5, 4], tension: 0.25 });
    }
    if (chartReady('chart-pdc')) chartPdc = new Chart(document.getElementById('chart-pdc').getContext('2d'), {
      type: 'line',
      data: { labels: pdcLabels, datasets },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: !isMobChart, labels: { color: '#8B949E', font: { size: 11 } } }, tooltip: gcTooltip }, scales: { x: { grid: { display: false }, ticks: { color: '#484F58', font: { size: 10 }, maxTicksLimit: isMobChart ? 4 : 8 } }, y: { border: { display: false }, ticks: { color: '#484F58' }, grid: { color: '#21262D', tickLength: 0 } } } }
    });
  }
}

