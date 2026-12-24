// ==================== 11.2 SHARE WEEK POSTER (v18.2 PURE NATIVE 2x RETINA CANVAS) ====================
function _drawRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function _wrapCanvasLines(ctx, text, maxW, maxLines = 2) {
  const str = String(text || '').trim();
  if (!str) return [''];
  const lines = [];
  let cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\n') {
      lines.push(cur);
      cur = '';
      if (lines.length >= maxLines) break;
      continue;
    }
    const next = cur + ch;
    if (ctx.measureText(next).width > maxW && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else {
      cur = next;
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && str.length > lines.join('').length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines;
}

function _cogganZoneColor(pct) {
  if (pct < 0.56) return '#94A3B8'; // Z1
  if (pct < 0.76) return '#38BDF8'; // Z2
  if (pct < 0.88) return '#2ECC71'; // Z3
  if (pct < 0.96) return '#F39C12'; // Z4 low / SST
  if (pct < 1.06) return '#F97316'; // Z4-Z5
  return '#E74C3C';                 // Z5-Z6+
}

function renderWeekShareCanvas(wk, opts = {}) {
  const theme = opts.theme === 'dark' ? 'dark' : 'light';
  const showWatts = opts.showWatts !== false;
  const includeRest = !!opts.includeRest;
  const includeArchery = opts.includeArchery !== false;
  const ftp = +(STATE.settings && STATE.settings.ftp) || 180;
  const flt = (STATE.planConfig && STATE.planConfig.filters) || {};
  const totalWeeks = (STATE.plan && STATE.plan.weeks && STATE.plan.weeks.length) || (STATE.planConfig && STATE.planConfig.weeks) || 12;
  const planTitle = (STATE.plan && STATE.plan.title) || `${totalWeeks} 周骑行能力提升计划`;
  const coachNote = String(opts.coachNote || wk.focus || wk.focusText || '保持节奏，稳步推进').trim();

  const crossArr = (STATE.weeklyCrossByWeek && STATE.weeklyCrossByWeek[wk.weekNum])
    ? STATE.weeklyCrossByWeek[wk.weekNum].filter(c => c.checked)
    : [];

  // Build rows & weekly KPI totals
  const rows = [];
  let sumSessions = 0, sumMin = 0, sumTss = 0, sumKj = 0, sumArchAtss = 0;

  (wk.days || []).forEach(d => {
    const w = (d.workoutId && !d.skipped && CATALOG_BY_ID[d.workoutId]) ? CATALOG_BY_ID[d.workoutId] : null;
    const dayArch = includeArchery ? crossArr.filter(c => c.dayIdx === d.dayIdx) : [];

    if (w) {
      const segs = getEffectiveSegments(w, flt, d.mod || {});
      const met = calcMetricsFromSegments(segs);
      const npW = Math.round(ftp * (met.ifVal || 0.75));
      const kj = Math.round(npW * met.durationMin * 60 / 1000);
      sumSessions += 1;
      sumMin += met.durationMin;
      sumTss += met.tss;
      sumKj += kj;
      const goalTxt = (getCoachNotes(w, met, ftp)[0] || {}).b || '';
      const badgeType = w.p === 'RECOVERY' ? '恢复' : (d.role === 'LONG' ? '长骑' : '骑行');
      rows.push({ kind: 'ride', d, w, segs, met, npW, goalTxt, badgeType });
    }
    dayArch.forEach(a => {
      const atss = Math.round(a.atss || a.stackedTss || 0);
      const aMin = Math.round(a.T || a.min || 60);
      sumSessions += 1;
      sumMin += aMin;
      sumArchAtss += atss;
      rows.push({ kind: 'archery', d, arch: a, aMin, atss });
    });
    if (!w && !dayArch.length && includeRest) {
      rows.push({ kind: 'rest', d });
    }
  });

  const W = 800;
  const PAD = 24;
  const INNER_W = W - PAD * 2;
  const HEADER_H = 104;
  const COACH_H = 86;
  const KPI_H = 84;
  const FOOTER_H = 56;
  const CARD_GAP = 12;
  const cardsH = rows.reduce((acc, r) => acc + (r.kind === 'ride' ? 148 : 88) + CARD_GAP, 0);
  const H = HEADER_H + 14 + COACH_H + 14 + KPI_H + 16 + Math.max(88, cardsH) + 12 + FOOTER_H;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const pal = theme === 'dark'
    ? {
        bg: '#0B0E11', card: '#151A21', border: '#262E3A', text: '#F3F4F6', muted: '#8B949E',
        subCard: '#0F141B', gradA: '#0E1F2D', gradB: '#151A21', accent: '#00A8E8',
        pillDurBg: '#0EA5E922', pillDurFg: '#38BDF8',
        pillTssBg: '#F39C1222', pillTssFg: '#FBBF24',
        pillWttBg: '#2ECC7122', pillWttFg: '#4ADE80',
        coachBadgeBg: '#007CC3', coachBadgeFg: '#FFFFFF'
      }
    : {
        bg: '#F7FAF7', card: '#FFFFFF', border: '#E5E7EB', text: '#111827', muted: '#6B7280',
        subCard: '#F8FAFC', gradA: '#E6F7EE', gradB: '#FEF9E7', accent: '#059669',
        pillDurBg: '#E0F2FE', pillDurFg: '#0369A1',
        pillTssBg: '#FEF3C7', pillTssFg: '#B45309',
        pillWttBg: '#DCFCE7', pillWttFg: '#15803D',
        coachBadgeBg: '#059669', coachBadgeFg: '#FFFFFF'
      };

  const FONT_SANS = 'Inter, "PingFang SC", "Microsoft YaHei", -apple-system, sans-serif';
  const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

  // Background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  // 1. Top Banner
  const topGrad = ctx.createLinearGradient(0, 0, W, HEADER_H);
  topGrad.addColorStop(0, pal.gradA);
  topGrad.addColorStop(1, pal.gradB);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, HEADER_H); ctx.lineTo(W, HEADER_H); ctx.stroke();

  const fmtMD = s => s ? `${s.slice(5, 7)}/${s.slice(8, 10)}` : '';
  const endDate = wk.startDate ? addDays(wk.startDate, 6) : '';
  const rangeStr = wk.startDate ? `${fmtMD(wk.startDate)}–${fmtMD(endDate)}` : '';

  ctx.fillStyle = pal.text;
  ctx.font = `700 24px ${FONT_SANS}`;
  ctx.fillText(planTitle, PAD, 44);
  ctx.fillStyle = pal.muted;
  ctx.font = `500 14px ${FONT_SANS}`;
  ctx.fillText(`${wk.phase || '训练期'} · 第 ${wk.weekNum}/${totalWeeks} 周 (${rangeStr})`, PAD, 74);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.accent;
  ctx.font = `700 15px ${FONT_MONO}`;
  ctx.fillText('CP (Cycle planning)', W - PAD, 44);
  if (showWatts) {
    ctx.fillStyle = pal.muted;
    ctx.font = `600 13px ${FONT_MONO}`;
    ctx.fillText(`FTP ${ftp}W`, W - PAD, 70);
  }
  ctx.textAlign = 'left';

  // 2. Coach Note Card
  let y = HEADER_H + 14;
  _drawRoundRect(ctx, PAD, y, INNER_W, COACH_H, 12);
  ctx.fillStyle = pal.card; ctx.fill();
  ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.stroke();

  _drawRoundRect(ctx, PAD + 16, y + 14, 62, 24, 6);
  ctx.fillStyle = pal.coachBadgeBg; ctx.fill();
  ctx.fillStyle = pal.coachBadgeFg;
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.fillText('教练说', PAD + 29, y + 30);

  ctx.fillStyle = pal.text;
  ctx.font = `500 14px ${FONT_SANS}`;
  const noteLines = _wrapCanvasLines(ctx, coachNote, INNER_W - 108, 2);
  noteLines.forEach((ln, idx) => {
    ctx.fillText(ln, PAD + 92, y + 31 + idx * 22);
  });

  // 3. 4-Tile KPI Strip
  y += COACH_H + 14;
  const kpiGap = 12;
  const kpiW = (INNER_W - kpiGap * 3) / 4;
  const kpis = [
    { label: '总训练 (次)', val: String(sumSessions), col: pal.accent },
    (includeArchery && sumArchAtss > 0)
      ? { label: '射箭负荷 (A-TSS)', val: String(sumArchAtss), col: '#E74C3C' }
      : { label: '预计做功 (kJ)', val: String(sumKj), col: '#0EA5E9' },
    { label: '总时长 (小时)', val: (sumMin / 60).toFixed(1), col: pal.text },
    { label: '训练负荷 (TSS)', val: String(sumTss), col: '#F39C12' }
  ];
  kpis.forEach((k, idx) => {
    const kx = PAD + idx * (kpiW + kpiGap);
    _drawRoundRect(ctx, kx, y, kpiW, KPI_H, 10);
    ctx.fillStyle = pal.card; ctx.fill();
    ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = pal.muted;
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.fillText(k.label, kx + 14, y + 28);
    ctx.fillStyle = k.col;
    ctx.font = `700 26px ${FONT_MONO}`;
    ctx.fillText(k.val, kx + 14, y + 64);
  });

  // 4. Daily Cards
  y += KPI_H + 16;
  const drawPill = (px, py, txt, bg, fg) => {
    ctx.font = `600 12px ${FONT_MONO}`;
    const tw = ctx.measureText(txt).width;
    const pw = tw + 16;
    _drawRoundRect(ctx, px, py, pw, 22, 11);
    ctx.fillStyle = bg; ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(txt, px + 8, py + 15);
    return pw + 8;
  };

  if (!rows.length) {
    _drawRoundRect(ctx, PAD, y, INNER_W, 76, 12);
    ctx.fillStyle = pal.card; ctx.fill();
    ctx.strokeStyle = pal.border; ctx.stroke();
    ctx.fillStyle = pal.muted;
    ctx.font = `500 14px ${FONT_SANS}`;
    ctx.fillText('本周暂无排定训练日（可勾选「含休息日」显示完整一周）', PAD + 20, y + 44);
    y += 88;
  } else {
    rows.forEach(r => {
      const ch = r.kind === 'ride' ? 148 : 88;
      _drawRoundRect(ctx, PAD, y, INNER_W, ch, 12);
      ctx.fillStyle = pal.card; ctx.fill();
      ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.stroke();

      // Left date column
      const dtStr = r.d && r.d.date ? r.d.date : '';
      const dayNum = dtStr ? dtStr.slice(8, 10) : '--';
      const monNum = dtStr ? `${+dtStr.slice(5, 7)}月` : '';
      const wkDay = DAY_NAMES[r.d ? r.d.dayIdx : 0] || '';

      ctx.fillStyle = pal.text;
      ctx.font = `700 28px ${FONT_MONO}`;
      ctx.fillText(dayNum, PAD + 18, y + 42);
      ctx.fillStyle = pal.muted;
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.fillText(`${monNum} · ${wkDay}`, PAD + 18, y + 64);

      // Divider
      ctx.strokeStyle = pal.border;
      ctx.beginPath(); ctx.moveTo(PAD + 94, y + 14); ctx.lineTo(PAD + 94, y + ch - 14); ctx.stroke();

      const rx = PAD + 110;
      const rw = INNER_W - 126;

      if (r.kind === 'ride') {
        // Type badge + Title
        const badgeCols = {
          '长骑': { bg: '#0EA5E922', fg: '#0284C7' },
          '恢复': { bg: '#2ECC7122', fg: '#16A34A' },
          '骑行': { bg: '#6366F122', fg: '#4F46E5' }
        }[r.badgeType] || { bg: '#0EA5E922', fg: '#0284C7' };
        _drawRoundRect(ctx, rx, y + 14, 44, 22, 6);
        ctx.fillStyle = badgeCols.bg; ctx.fill();
        ctx.fillStyle = theme === 'dark' ? '#38BDF8' : badgeCols.fg;
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.fillText(r.badgeType, rx + 10, y + 29);

        ctx.fillStyle = pal.text;
        ctx.font = `700 16px ${FONT_SANS}`;
        const titleLine = _wrapCanvasLines(ctx, r.w.n, rw - 56, 1)[0];
        ctx.fillText(titleLine, rx + 52, y + 31);

        // 3 Colored Pills
        let px = rx;
        px += drawPill(px, y + 44, `${r.met.durationMin} min`, pal.pillDurBg, pal.pillDurFg);
        px += drawPill(px, y + 44, `TSS ${r.met.tss}`, pal.pillTssBg, pal.pillTssFg);
        if (showWatts) {
          drawPill(px, y + 44, `${r.npW}W`, pal.pillWttBg, pal.pillWttFg);
        }

        // Bottom-left Goal box
        const goalW = Math.round(rw * 0.56);
        const goalY = y + 74;
        const goalH = 60;
        _drawRoundRect(ctx, rx, goalY, goalW, goalH, 8);
        ctx.fillStyle = pal.subCard; ctx.fill();
        ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.stroke();

        ctx.fillStyle = pal.muted;
        ctx.font = `600 11px ${FONT_SANS}`;
        ctx.fillText('训练目标', rx + 10, goalY + 17);
        ctx.fillStyle = pal.text;
        ctx.font = `400 12px ${FONT_SANS}`;
        const gLines = _wrapCanvasLines(ctx, r.goalTxt, goalW - 20, 2);
        gLines.forEach((ln, idx) => ctx.fillText(ln, rx + 10, goalY + 35 + idx * 17));

        // Bottom-right Segmented Power Chart
        const chartX = rx + goalW + 12;
        const chartW = rw - goalW - 12;
        const chartY = goalY;
        const chartH = goalH;
        _drawRoundRect(ctx, chartX, chartY, chartW, chartH, 8);
        ctx.fillStyle = pal.subCard; ctx.fill();
        ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.stroke();

        const segs = r.segs || [];
        const totalSec = segs.reduce((a, s) => a + (s[1] || 0), 0) || 1;
        const maxP = Math.max(1.15, ...segs.map(s => s[4] === 'r' ? Math.max(s[2], s[3]) : 0.8));
        const innerPad = 6;
        const plotW = chartW - innerPad * 2;
        const plotH = chartH - innerPad * 2;
        let sx = chartX + innerPad;
        const baseY = chartY + chartH - innerPad;
        segs.forEach(s => {
          const bw = Math.max(1.5, ((s[1] || 0) / totalSec) * plotW);
          const p1 = s[4] === 'r' ? s[2] : (s[4] === 'w' ? s[2] / Math.max(100, ftp) : 0.55);
          const p2 = s[4] === 'r' ? s[3] : p1;
          const h1 = Math.max(3, (p1 / maxP) * plotH);
          const h2 = Math.max(3, (p2 / maxP) * plotH);
          ctx.fillStyle = _cogganZoneColor((p1 + p2) / 2);
          ctx.beginPath();
          ctx.moveTo(sx, baseY);
          ctx.lineTo(sx, baseY - h1);
          ctx.lineTo(sx + bw, baseY - h2);
          ctx.lineTo(sx + bw, baseY);
          ctx.closePath();
          ctx.fill();
          sx += bw;
        });
      } else if (r.kind === 'archery') {
        _drawRoundRect(ctx, rx, y + 16, 44, 22, 6);
        ctx.fillStyle = '#E74C3C22'; ctx.fill();
        ctx.fillStyle = '#E74C3C';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.fillText('射箭', rx + 10, y + 31);
        ctx.fillStyle = pal.text;
        ctx.font = `700 15px ${FONT_SANS}`;
        ctx.fillText(r.arch.name || '射箭专项', rx + 52, y + 33);
        let px = rx;
        px += drawPill(px, y + 48, `${r.aMin} min`, pal.pillDurBg, pal.pillDurFg);
        px += drawPill(px, y + 48, `A-TSS ${r.atss}`, '#E74C3C22', '#E74C3C');
        if (r.arch.N) drawPill(px, y + 48, `${r.arch.N} 箭`, pal.pillWttBg, pal.pillWttFg);
      } else {
        _drawRoundRect(ctx, rx, y + 16, 44, 22, 6);
        ctx.fillStyle = theme === 'dark' ? '#1E252F' : '#F1F5F9'; ctx.fill();
        ctx.fillStyle = pal.muted;
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.fillText('休息', rx + 10, y + 31);
        ctx.fillStyle = pal.muted;
        ctx.font = `500 14px ${FONT_SANS}`;
        ctx.fillText('完全恢复日 · 保证睡眠与轻量拉伸', rx + 52, y + 33);
        ctx.font = `400 12px ${FONT_SANS}`;
        ctx.fillText('超量恢复窗口：让肌糖原与神经系统充分回弹', rx, y + 64);
      }
      y += ch + CARD_GAP;
    });
  }

  // 5. Footer Brand Bar
  const footY = H - FOOTER_H;
  const footGrad = ctx.createLinearGradient(0, footY, W, H);
  footGrad.addColorStop(0, pal.gradB);
  footGrad.addColorStop(1, pal.gradA);
  ctx.fillStyle = footGrad;
  ctx.fillRect(0, footY, W, FOOTER_H);
  ctx.strokeStyle = pal.border;
  ctx.beginPath(); ctx.moveTo(0, footY); ctx.lineTo(W, footY); ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = pal.muted;
  ctx.font = `600 13px ${FONT_SANS}`;
  ctx.fillText('CP (Cycle planning) · 自适应骑行训练系统', W / 2, footY + 33);
  ctx.textAlign = 'left';

  const filename = `cp_plan_W${wk.weekNum}_${wk.startDate || 'week'}.png`;
  return { canvas, dataUrl: canvas.toDataURL('image/png'), filename };
}

function openShareWeekModal() {
  const wk = getActiveWeek();
  if (!wk) { toast('请先生成或导入训练计划', 'warn'); return; }
  const opts = {
    theme: 'light',
    showWatts: true,
    includeRest: false,
    includeArchery: true,
    coachNote: wk.focus || wk.focusText || '保持节奏，稳步推进'
  };
  let lastRender = null;

  const body = `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-3 bg-[#0B0E11] border border-[#262E3A] rounded p-2.5 text-xs">
        <div class="flex items-center gap-1.5">
          <span class="text-[#8B949E]">主题：</span>
          <button type="button" id="share-theme-light" class="px-2.5 py-1 rounded bg-[#007CC3] text-white font-semibold">浅色</button>
          <button type="button" id="share-theme-dark" class="px-2.5 py-1 rounded bg-[#151A21] text-[#8B949E] border border-[#262E3A]">暗色</button>
        </div>
        <label class="flex items-center gap-1.5 text-[#F3F4F6] cursor-pointer"><input type="checkbox" id="share-opt-watts" checked class="w-4 h-4 accent-[#007CC3]"><span>显示瓦数</span></label>
        <label class="flex items-center gap-1.5 text-[#F3F4F6] cursor-pointer"><input type="checkbox" id="share-opt-rest" class="w-4 h-4 accent-[#007CC3]"><span>含休息日</span></label>
        <label class="flex items-center gap-1.5 text-[#F3F4F6] cursor-pointer"><input type="checkbox" id="share-opt-arch" checked class="w-4 h-4 accent-[#007CC3]"><span>含射箭</span></label>
      </div>
      <div>
        <label class="block text-[11px] text-[#8B949E] mb-1">自定义「教练说」（实时生效）</label>
        <input type="text" id="share-opt-note" value="${esc(opts.coachNote)}" class="w-full px-2.5 py-1.5 text-xs">
      </div>
      <div class="bg-[#0B0E11] border border-[#262E3A] rounded p-2 max-h-[52vh] overflow-y-auto text-center">
        <img id="share-week-preview" alt="本周课表分享图预览" class="w-full h-auto rounded">
      </div>
    </div>`;

  openModal(`分享第 ${wk.weekNum} 周训练海报`, body, [
    {
      label: '复制图片到剪贴板',
      cls: 'px-3.5 py-1.5 rounded-lg bg-[#1E252F] hover:bg-[#262E3A] border border-[#007CC3] text-xs font-semibold text-[#00A8E8]',
      keepOpen: true,
      onClick: () => {
        if (!lastRender || !lastRender.canvas) return;
        if (navigator.clipboard && window.ClipboardItem && lastRender.canvas.toBlob) {
          lastRender.canvas.toBlob(blob => {
            if (!blob) { toast('生成图片失败，请直接下载 PNG', 'err'); return; }
            navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
              .then(() => toast('已复制高清海报到剪贴板！', 'ok'))
              .catch(() => toast('当前浏览器限制剪贴板写图，请点击「下载 PNG 高清图」', 'warn'));
          }, 'image/png');
        } else {
          toast('当前离线/浏览器环境不支持图片剪贴板，请点击「下载 PNG 高清图」', 'info');
        }
      }
    },
    {
      label: '下载 PNG 高清图',
      cls: 'px-3.5 py-1.5 rounded-lg bg-[#007CC3] hover:bg-[#0095E8] text-xs font-semibold text-white',
      keepOpen: true,
      onClick: () => {
        if (!lastRender) return;
        const a = document.createElement('a');
        a.href = lastRender.dataUrl;
        a.download = lastRender.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast(`已下载 ${lastRender.filename}`, 'ok');
      }
    },
    { label: '关闭' }
  ]);

  const refreshPreview = () => {
    lastRender = renderWeekShareCanvas(wk, opts);
    const img = document.getElementById('share-week-preview');
    if (img) img.src = lastRender.dataUrl;
    const btnL = document.getElementById('share-theme-light');
    const btnD = document.getElementById('share-theme-dark');
    if (btnL && btnD) {
      btnL.className = opts.theme === 'light' ? 'px-2.5 py-1 rounded bg-[#007CC3] text-white font-semibold' : 'px-2.5 py-1 rounded bg-[#151A21] text-[#8B949E] border border-[#262E3A]';
      btnD.className = opts.theme === 'dark' ? 'px-2.5 py-1 rounded bg-[#007CC3] text-white font-semibold' : 'px-2.5 py-1 rounded bg-[#151A21] text-[#8B949E] border border-[#262E3A]';
    }
  };
  document.getElementById('share-theme-light')?.addEventListener('click', () => { opts.theme = 'light'; refreshPreview(); });
  document.getElementById('share-theme-dark')?.addEventListener('click', () => { opts.theme = 'dark'; refreshPreview(); });
  document.getElementById('share-opt-watts')?.addEventListener('change', e => { opts.showWatts = e.target.checked; refreshPreview(); });
  document.getElementById('share-opt-rest')?.addEventListener('change', e => { opts.includeRest = e.target.checked; refreshPreview(); });
  document.getElementById('share-opt-arch')?.addEventListener('change', e => { opts.includeArchery = e.target.checked; refreshPreview(); });
  document.getElementById('share-opt-note')?.addEventListener('input', e => { opts.coachNote = e.target.value; refreshPreview(); });
  refreshPreview();
}

document.getElementById('btn-share-week')?.addEventListener('click', openShareWeekModal);
document.getElementById('btn-push-day').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  const d = wk.days[STATE.selectedDayIdx];
  pushEventsToIntervals([d], d ? d.date : null);
});
document.getElementById('btn-push-after-adj').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk) return;
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  const today = localDateStr(new Date());
  const fromDate = today > wk.startDate ? today : wk.startDate;
  const remDays = wk.days.filter(d => d.date >= fromDate);
  pushEventsToIntervals(remDays, fromDate);
});

document.getElementById('btn-copy-dsl').addEventListener('click', () => {
  const text = document.getElementById('det-dsl-pre').textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('已复制 Intervals.icu DSL', 'ok')).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
});
function fallbackCopy(t) {
  const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('已复制 Intervals.icu DSL', 'ok'); } catch (e) {}
  ta.remove();
}

// Swap workout from full 136-workout pool modal (+ v18.0.1 locked/past guard & daily-cap AI search)
document.getElementById('btn-swap-day-open').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk) return;
  if (wk.locked) { toast('当前周为云端锁定锚定周，不可换课', 'warn'); return; }
  const d = wk.days[STATE.selectedDayIdx];
  if (!d) return;
  if (d.past) { toast('已过去的日期不可换课', 'warn'); return; }
  document.getElementById('adj-week-label').textContent = wk.weekNum;
  const pool = getFilteredPool(STATE.planConfig.filters);
  const aiRow = isLlmEnabled()
    ? `<div id="swap-ai-row" class="flex items-center gap-1.5 mb-2"><input type="text" id="swap-ai-input" placeholder="AI 意图找课（如：45分钟以内轻松有氧、自由踏频）" class="flex-1 min-w-0 px-2.5 py-1.5 text-xs"><button type="button" id="btn-swap-ai-search" class="px-3 py-1.5 rounded bg-[#007CC3] hover:bg-[#0095E8] text-xs font-semibold text-white shrink-0">AI 找课</button></div><div id="swap-ai-note" class="hidden text-[11px] text-[#00A8E8] mb-2"></div>`
    : '';
  const body = `
    ${aiRow}
    <input type="text" id="swap-search" placeholder="关键词筛选课程 ID 或名称（如 SST / THRD / VO2 / BASE / OUTDOOR）" class="w-full px-3 py-2 text-xs mb-2">
    <div id="swap-list" class="space-y-1.5 max-h-80 overflow-y-auto scrollbar-thin"></div>`;
  openModal(`更换 ${DAY_NAMES[d.dayIdx]} 课表（当前合规池 ${pool.length} 堂）`, body, [{ label: '关闭' }]);
  const renderSwapItems = items => {
    const box = document.getElementById('swap-list');
    box.innerHTML = '';
    items.forEach(({ w, spacingWarn, qualityDropWarn }) => {
      const b = document.createElement('button');
      b.className = 'w-full text-left p-2.5 rounded bg-[#0B0E11] hover:bg-[#1E252F] border border-[#262E3A] flex items-center justify-between text-xs gap-2';
      b.innerHTML = `<div class="min-w-0"><div class="font-semibold text-[#F3F4F6] truncate">${esc(w.n)}</div><div class="text-[11px] text-[#8B949E] font-mono">${esc(w.id)} · ${esc(w.p)} · Lv${w.lv}${spacingWarn ? ' · <span class="text-[#F39C12]">相邻高强注意48h</span>' : ''}${qualityDropWarn ? ' · <span class="text-[#F39C12]">将替换关键高强课</span>' : ''}</div></div><div class="font-mono text-[#00A8E8] shrink-0">${w.realDm || w.dm}m · ${w.realTss || w.tss} TSS</div>`;
      b.addEventListener('click', () => {
        if (wk.locked || d.past) { toast('锁定或过去日期不可换课', 'warn'); return; }
        pushUndoSnapshot(wk);
        d.workoutId = w.id; d.skipped = false; d.mod = { stretchBand: 5, repDelta: 0, z2DeltaMin: 0 };
        d.role = (w.realDm || w.dm) >= 105 ? 'LONG' : (w.int === 'HIGH' ? 'HI' : 'LOW');
        saveState(); closeModal(); renderAll(); toast(`已更换为 ${w.n}`, 'ok');
      });
      box.appendChild(b);
    });
  };
  const renderSwap = q => {
    const qq = (q || '').toLowerCase();
    const list = pool.filter(w => !qq || w.id.toLowerCase().includes(qq) || w.n.toLowerCase().includes(qq) || w.p.toLowerCase().includes(qq)).slice(0, 45).map(w => ({ w, spacingWarn: false, qualityDropWarn: false }));
    renderSwapItems(list);
  };
  renderSwap('');
  document.getElementById('swap-search').addEventListener('input', e => renderSwap(e.target.value));
  const aiSearchBtn = document.getElementById('btn-swap-ai-search');
  if (aiSearchBtn) {
    aiSearchBtn.addEventListener('click', async () => {
      const q = String(document.getElementById('swap-ai-input')?.value || '').trim();
      const noteEl = document.getElementById('swap-ai-note');
      if (!q) { toast('请输入找课需求', 'warn'); return; }
      aiSearchBtn.disabled = true; aiSearchBtn.textContent = '筛选中...';
      try {
        const prompt = `用户换课诉求：「${cleanUntrustedText(q, 160)}」。请仅输出 JSON 筛选条件：{"minMin":数字,"maxMin":数字,"intensity":"LOW"|"MEDIUM"|"HIGH"|null,"purposes":["BASE"|"RECOVERY"|"ENDURANCE"|"SST"|"THRD"|"VO2MAX"|"TEMPO"|"HILL_REPEATS"],"preferFreeCadence":bool,"avoidVo2":bool,"summary":"一句推荐理由"}`;
        const raw = await callLlmCoach(prompt, { contextPacket: { dayIdx: d.dayIdx, currentRole: d.role, ftp: STATE.settings.ftp } });
        const crit = extractJsonFromLlm(raw);
        const top5 = filterWorkoutsByIntent(crit, pool, d.dayIdx, wk, STATE.planConfig.limits);
        renderSwapItems(top5);
        if (!top5.length) {
          const box = document.getElementById('swap-list');
          if (box) box.innerHTML = '<div class="p-3 rounded bg-[#0B0E11] border border-[#F39C12]/40 text-xs text-[#F39C12]">当前单日时长/TSS 上限下无合规候选，请放宽排课工具中的单日限制或调整筛选条件。</div>';
          if (noteEl) { noteEl.classList.remove('hidden'); noteEl.textContent = '当前单日时长/TSS 上限下无合规候选。'; }
        } else if (noteEl) {
          noteEl.classList.remove('hidden'); noteEl.textContent = `AI 筛选 Top ${top5.length}（已按单日时长/TSS 上限过滤）：${crit.summary || '已按你的需求从合规课池匹配'}`;
        }
      } catch (err) {
        toast(`AI 找课失败：${err.message}`, 'err');
      } finally {
        aiSearchBtn.disabled = false; aiSearchBtn.textContent = 'AI 找课';
      }
    });
  }
});

// Bow switch auto-fills biomechanical defaults
const bowSelEl = document.getElementById('man-cross-bow');
if (bowSelEl) {
  bowSelEl.addEventListener('change', () => {
    const isC = bowSelEl.value === 'compound';
    const setV = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
    setV('man-cross-dw', isC ? 48 : 34);
    setV('man-cross-hold', isC ? 5.0 : 3.5);
    setV('man-cross-frac', isC ? 15 : 55);
    setV('man-cross-rpe', isC ? 5.5 : 6);
  });
}

// Add manual archery load (A-TSS 4-component model)
document.getElementById('btn-add-archery').addEventListener('click', () => {
  const wk = getActiveWeek();
  if (!wk) { toast('请先生成或导入训练计划后再登记射箭负荷', 'warn'); return; }
  const dayIdx = +document.getElementById('man-cross-day').value;
  const T = +document.getElementById('man-cross-min').value || 60;
  const Nraw = document.getElementById('man-cross-arrows').value;
  const bow = document.getElementById('man-cross-bow').value || 'recurve';
  const RPE = +document.getElementById('man-cross-rpe').value || (bow === 'compound' ? 5.5 : 6);
  const DW = +document.getElementById('man-cross-dw').value || (bow === 'compound' ? 48 : 34);
  const hold = +document.getElementById('man-cross-hold').value || (bow === 'compound' ? 5.0 : 3.5);
  const holdFrac = (+document.getElementById('man-cross-frac').value || (bow === 'compound' ? 15 : 55)) / 100;
  const stepsRaw = document.getElementById('man-cross-steps').value;
  const scene = +document.getElementById('man-cross-scene').value || 1.0;
  const calc = calcArcheryLoad({ T, N: Nraw !== '' ? +Nraw : null, bow, DW, hold, holdFrac, RPE, steps: stepsRaw !== '' ? +stepsRaw : null, scene, hrConfidence: 'low' });
  const nativeLoad = Math.round((T / 60) * 22);
  const stackedTss = Math.max(nativeLoad, calc.atss);
  const bowZh = { recurve: '反曲', compound: '复合', barebow: '光弓', traditional: '传统' };
  const arr = STATE.weeklyCrossByWeek[wk.weekNum] || [];
  arr.push({
    id: 'arch_' + Date.now(), dayIdx, date: wk.days[dayIdx]?.date || addDays(wk.startDate, dayIdx), name: `射箭专项(${bowZh[bow] || bow})`,
    min: T, T, N: calc.N, bow, DW: calc.DW, hold: calc.hold, holdFrac: calc.holdFrac, drawT: calc.drawT,
    RPE: calc.RPE, steps: calc.steps, scene, hrConfidence: 'low',
    nativeLoad, atss: calc.atss, parts: calc.parts, estimated: calc.estimated, stackedTss, checked: true
  });
  STATE.weeklyCrossByWeek[wk.weekNum] = arr;
  const prot = applyArcheryNextDayProtection(wk, dayIdx);
  if (prot.triggered) {
    toast(`已登记射箭 A-TSS ${calc.atss}（当日合计 ${prot.dayAtss} ≥ ${prot.thr}）：${prot.msg}${prot.heavy ? '（超周目标25%，建议次日改轻松/休息）' : ''}`, 'warn');
  } else {
    toast(`已登记射箭 A-TSS ${calc.atss}（等效骑行 CTL +${Math.round(calc.atss * 0.30)} / 系统疲劳 +${Math.round(calc.atss * 0.60)}）`, 'ok');
  }
  saveState(); renderAll();
});

// Manual FTP update confirmation modal (with FtpShockAbsorber)
document.getElementById('btn-open-ftp-modal').addEventListener('click', () => {
  const ref = STATE.refFtpStats;
  const capF = computeCapacityFloorFtp(STATE.activities, STATE.settings.ftp);
  if (STATE.settings.ftpBasis) {
    STATE.settings.ftpBasis.alternatives = { ...(STATE.settings.ftpBasis.alternatives || {}), capacityFloor: capF };
  }
  const b = STATE.settings.ftpBasis || { value: STATE.settings.ftp, source: 'manual', cert: 'self_reported' };
  const body = `
    <div class="grid grid-cols-5 gap-2 text-center">
      <div class="bg-[#0d131d] p-2 rounded-lg border border-garmin-border"><div class="text-[10px] text-slate-400">当前采纳</div><div class="text-base font-mono font-bold text-white">${STATE.settings.ftp}W</div></div>
      <div class="bg-[#0d131d] p-2 rounded-lg border border-purple-500/40"><div class="text-[10px] text-purple-300">1350s 判据</div><div class="text-base font-mono font-bold text-purple-400">${ref ? ref.pdc1350s + 'W' : '--'}</div></div>
      <div class="bg-[#0d131d] p-2 rounded-lg border border-garmin-border"><div class="text-[10px] text-slate-400">470s MAP</div><div class="text-base font-mono font-bold text-sky-300">${ref ? ref.map470s + 'W' : '--'}</div></div>
      <div class="bg-[#0d131d] p-2 rounded-lg border border-garmin-border"><div class="text-[10px] text-slate-400">60m P60</div><div class="text-base font-mono font-bold text-slate-200">${ref ? ref.actual60 + 'W' : '--'}</div></div>
      <div class="bg-[#0d131d] p-2 rounded-lg border border-emerald-500/30" title="${capF ? '源自 ' + esc(capF.sourceDate) + ' 实测 ' + capF.rawFloor + 'W（距今 ' + capF.daysSince + ' 天）' : '近90天无≥20m有效持续骑行'}"><div class="text-[10px] text-emerald-300">能力底线</div><div class="text-base font-mono font-bold text-emerald-400">${capF ? capF.decayedFloor + 'W' : '--'}</div></div>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <div>
        <label class="block text-xs text-slate-400 mb-1">新 FTP (W)</label>
        <input type="number" id="modal-new-ftp" value="${ref ? ref.pdc1350s : STATE.settings.ftp}" min="80" max="450" class="w-full px-2.5 py-1.5 text-sm font-mono">
      </div>
      <div>
        <label class="block text-xs text-slate-400 mb-1">基准来源</label>
        <select id="modal-ftp-src" class="w-full px-2 py-1.5 text-xs">
          <option value="pdc_1350s" ${ref ? 'selected' : ''}>1350s 实证判据</option>
          <option value="capacity_floor" ${!ref && capF ? 'selected' : ''}>能力底线衰减模型</option>
          <option value="test_20m" ${!ref && b.source==='test_20m' ? 'selected' : ''}>20分钟实测</option>
          <option value="ramp" ${!ref && b.source==='ramp' ? 'selected' : ''}>Ramp 测试</option>
          <option value="manual" ${!ref && b.source==='manual' ? 'selected' : ''}>手动设定</option>
        </select>
      </div>
      <div>
        <label class="block text-xs text-slate-400 mb-1">认证等级</label>
        <select id="modal-ftp-cert" class="w-full px-2 py-1.5 text-xs">
          <option value="self_reported" selected>自报基准</option>
          <option value="test_activity">测试验证</option>
          <option value="max_effort">最大努力验证</option>
          <option value="lab">实验室认证</option>
        </select>
      </div>
    </div>
    <p class="text-[11px] text-amber-300">防震保护：若新 FTP 涨幅 ≥4%，系统将自动锁定随后 2 周防震缓冲（保留减量硬锁）。</p>`;
  openModal('管理并采纳 FTP 基准模型', body, [
    { label: '取消' },
    {
      label: '确认采纳新基准',
      cls: 'px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white',
      onClick: () => {
        const nv = +document.getElementById('modal-new-ftp').value;
        const src = document.getElementById('modal-ftp-src').value;
        const cert = document.getElementById('modal-ftp-cert').value;
        applyFtpUpdate(nv, src, cert);
      }
    }
  ]);
  const srcSel = document.getElementById('modal-ftp-src'), certSel = document.getElementById('modal-ftp-cert');
  if (srcSel && certSel) {
    const syncCert = () => {
      certSel.value = (srcSel.value === 'test_20m' || srcSel.value === 'ramp') ? 'test_activity' : 'self_reported';
    };
    syncCert();
    srcSel.addEventListener('change', syncCert);
  }
});

document.getElementById('btn-export-backup').addEventListener('click', () => {
  const safeCopy = JSON.parse(JSON.stringify(STATE));
  safeCopy.settings.icuKey = ''; safeCopy.settings.llmKey = ''; safeCopy.settings.garminKey = '';
  safeCopy.coachChat = [];
  const blob = new Blob([JSON.stringify(safeCopy, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `cp_planning_backup_${localDateStr(new Date())}.json`; a.click();
  toast('已导出本地档案（已自动脱敏 API Key 与 AI 对话记录）', 'ok');
});
const btnImpBk = document.getElementById('btn-import-backup');
const inpImpBk = document.getElementById('input-import-backup');
if (btnImpBk && inpImpBk) {
  btnImpBk.addEventListener('click', () => inpImpBk.click());
  inpImpBk.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const prevState = STATE;
    const prevCatalogLen = WORKOUT_CATALOG.length;
    const addedCatalogIds = [];
    const addedStubIds = [];
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || !parsed.planConfig || typeof parsed.planConfig !== 'object') {
        throw new Error('非有效 CP (Cycle planning) 备份文件');
      }
      if (parsed.plan != null && (typeof parsed.plan !== 'object' || !Array.isArray(parsed.plan.weeks))) {
        throw new Error('备份文件中的计划结构无效（缺少 weeks 数组）');
      }
      const curKeys = { icuKey: STATE.settings.icuKey, llmKey: STATE.settings.llmKey, garminKey: STATE.settings.garminKey };
      STATE = {
        ...defaultState(),
        ...parsed,
        settings: { ...defaultState().settings, ...(parsed.settings || {}), icuKey: parsed.settings?.icuKey || curKeys.icuKey, llmKey: parsed.settings?.llmKey || curKeys.llmKey, garminKey: parsed.settings?.garminKey || curKeys.garminKey },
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
      // v0.1.9.8 S1: Sanitize imported plan weeks/days/mod/_returnRamp/phase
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
          if (typeof sanitizeArchivePhase === 'function') wk.phase = sanitizeArchivePhase(wk.phase);
          if (Array.isArray(wk.days)) wk.days.forEach(cleanDayMeta);
          if (Array.isArray(wk.originalDays)) wk.originalDays.forEach(cleanDayMeta);
        });
      }
      if (STATE.remoteWorkoutStubs && typeof STATE.remoteWorkoutStubs === 'object') {
        Object.values(STATE.remoteWorkoutStubs).forEach(st => {
          if (st && st.id && !CATALOG_BY_ID[st.id]) { CATALOG_BY_ID[st.id] = st; addedStubIds.push(st.id); }
        });
      }
      if (Array.isArray(STATE.customWorkouts)) {
        STATE.customWorkouts.forEach(cw => {
          if (cw && cw.id && !CATALOG_BY_ID[cw.id]) { WORKOUT_CATALOG.push(cw); CATALOG_BY_ID[cw.id] = cw; addedCatalogIds.push(cw.id); }
        });
      }
      if (STATE.weeklyCrossByWeek) { Object.values(STATE.weeklyCrossByWeek).forEach(arr => { if (Array.isArray(arr)) arr.forEach(migrateArcheryItem); }); backfillCrossDates(STATE.plan); }
      renderAll();
      saveState();
      toast('已成功导入备份档案（原有 API Key 已自动保留）！', 'ok');
    } catch (err) {
      WORKOUT_CATALOG.length = prevCatalogLen;
      addedCatalogIds.forEach(id => { delete CATALOG_BY_ID[id]; });
      addedStubIds.forEach(id => { delete CATALOG_BY_ID[id]; });
      STATE = prevState;
      try { renderAll(); } catch (_) {}
      toast(`导入备份失败：${err.message}`, 'err');
    }
    inpImpBk.value = '';
  });
}

// Expected Power Calculator & v19.0 Analytics Sub-Tab Bindings
document.querySelectorAll('.ep-preset').forEach(btn => {
  btn.addEventListener('click', () => {
    const inp = document.getElementById('ep-minutes-input');
    if (inp) { inp.value = btn.dataset.epMin; updateExpectedPowerUi(); }
  });
});
const epInp = document.getElementById('ep-minutes-input');
if (epInp) epInp.addEventListener('input', updateExpectedPowerUi);
const epUnitBtn = document.getElementById('ep-unit-toggle');
if (epUnitBtn) {
  epUnitBtn.addEventListener('click', () => {
    epDisplayUnit = epDisplayUnit === 'watts' ? 'wkg' : 'watts';
    updateExpectedPowerUi();
  });
}
document.querySelectorAll('#analytics-subnav [data-ana-subtab]').forEach(btn => {
  btn.addEventListener('click', () => switchAnalyticsSubtab(btn.dataset.anaSubtab));
});
document.querySelectorAll('#ana-butterfly-card [data-bf-win]').forEach(btn => {
  btn.addEventListener('click', () => {
    analyticsButterflyDays = Number(btn.dataset.bfWin) || 28;
    renderZoneButterflyCard();
  });
});
document.querySelectorAll('#ef-trend-card [data-ef-win]').forEach(btn => {
  btn.addEventListener('click', () => {
    efTrendOpts.windowDays = Number(btn.dataset.efWin) || 84;
    const isVis = !document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'hr';
    renderEfTrendCard(isVis);
  });
});
document.querySelectorAll('#ef-trend-card [data-ef-scope]').forEach(btn => {
  btn.addEventListener('click', () => {
    efTrendOpts.scope = btn.dataset.efScope || 'all';
    const isVis = !document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'hr';
    renderEfTrendCard(isVis);
  });
});
document.querySelectorAll('#ef-trend-card [data-ef-steady]').forEach(btn => {
  btn.addEventListener('click', () => {
    efTrendOpts.steadyOnly = btn.dataset.efSteady === '1';
    const isVis = !document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'hr';
    renderEfTrendCard(isVis);
  });
});

// Q8 Keyboard navigation for Analytics sub-tabs (ArrowLeft/ArrowRight/Home/End)
const anaSubnav = document.getElementById('analytics-subnav');
if (anaSubnav) {
  anaSubnav.addEventListener('keydown', e => {
    const btns = Array.from(anaSubnav.querySelectorAll('[data-ana-subtab]'));
    const idx = btns.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % btns.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + btns.length) % btns.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = btns.length - 1;
    else return;
    e.preventDefault();
    btns[next].focus();
    switchAnalyticsSubtab(btns[next].dataset.anaSubtab);
  });
}

// v19.1 + v0.1.9.2 HRDC Bindings
const btnCalcHr = document.getElementById('btn-calc-hr-curve');
if (btnCalcHr) btnCalcHr.addEventListener('click', () => fetchAndComputeHrCurve(false));
const btnForceHr = document.getElementById('btn-force-hr-curve');
if (btnForceHr) btnForceHr.addEventListener('click', () => fetchAndComputeHrCurve(true));
const btnCancelHr = document.getElementById('btn-cancel-hr-curve');
if (btnCancelHr) btnCancelHr.addEventListener('click', () => { if (hrCurveAbortCtrl) hrCurveAbortCtrl.abort(); });

// v19.2 Metabolic & Durability Lab Bindings
document.querySelectorAll('#metabolic-lactate-card [data-meta-track]').forEach(btn => {
  btn.addEventListener('click', () => {
    activeMetabolicTrack = btn.dataset.metaTrack || 'lactate';
    const isVis = !document.getElementById('tab-analytics').classList.contains('hidden') && activeAnalyticsSubtab === 'metabolic';
    renderMetabolicLab(isVis);
  });
});
const btnLacAdd = document.getElementById('btn-lac-add');
if (btnLacAdd) btnLacAdd.addEventListener('click', () => {
  const p = Number(document.getElementById('lac-inp-power')?.value);
  const l = Number(document.getElementById('lac-inp-val')?.value);
  // V16: Unified with HTML input bounds (50–600 W, 0.4–20 mmol/L)
  if (!Number.isFinite(p) || p < 50 || p > 600 || !Number.isFinite(l) || l < 0.4 || l > 20) {
    toast('请输入合理功率 (50–600W) 与血乳酸值 (0.4–20 mmol/L)', 'warn');
    return;
  }
  STATE.lactateTests = sanitizeLactateTests([...(Array.isArray(STATE.lactateTests) ? STATE.lactateTests : []), { power: p, lactate: l }]);
  saveState();
  renderMetabolicLab(true);
});
const btnLacSample = document.getElementById('btn-lac-sample');
if (btnLacSample) btnLacSample.addEventListener('click', () => {
  STATE.lactateTests = [
    { power: 120, lactate: 1.1 }, { power: 150, lactate: 1.3 }, { power: 180, lactate: 1.7 },
    { power: 210, lactate: 2.4 }, { power: 240, lactate: 3.7 }, { power: 270, lactate: 5.9 },
    { power: 300, lactate: 9.2 }
  ];
  saveState();
  renderMetabolicLab(true);
  toast('已填入 7 点示例指尖血乳酸测试数据', 'ok');
});
const btnLacClear = document.getElementById('btn-lac-clear');
if (btnLacClear) btnLacClear.addEventListener('click', () => {
  STATE.lactateTests = [];
  saveState();
  renderMetabolicLab(true);
});

// V11: Validate Mader override ranges (VO2max: 30–88, VLamax: 0.20–1.00)
const bindMaderInp = (id, field, minV, maxV) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('input', () => {
    if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
    const raw = el.value.trim();
    if (raw === '') {
      STATE.durabilitySim[field] = 0;
    } else {
      const val = Number(raw);
      if (!Number.isFinite(val) || val < minV || val > maxV) return;
      STATE.durabilitySim[field] = val;
    }
    saveState();
    renderMetabolicLab(true);
  });
  el.addEventListener('blur', () => {
    if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
    const raw = el.value.trim();
    if (raw === '') return;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < minV || val > maxV) {
      const activeVal = STATE.durabilitySim[field];
      el.value = activeVal > 0 ? String(activeVal) : '';
      toast(`参数超出允许范围 [${minV}–${maxV}]，已恢复为当前生效值${activeVal > 0 ? ` (${activeVal})` : '（自动推算）'}`, 'warn');
    }
  });
};
bindMaderInp('mader-vo2-override', 'vo2maxOverride', 30, 88);
bindMaderInp('mader-vla-override', 'vlamaxOverride', 0.20, 1.00);
const btnMadReset = document.getElementById('btn-mader-reset');
if (btnMadReset) btnMadReset.addEventListener('click', () => {
  if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
  STATE.durabilitySim.vo2maxOverride = 0;
  STATE.durabilitySim.vlamaxOverride = 0;
  setValSafe('mader-vo2-override', '');
  setValSafe('mader-vla-override', '');
  saveState();
  renderMetabolicLab(true);
});

const bindDurControl = (id, evt, getter) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener(evt, () => {
    if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
    getter(el, STATE.durabilitySim);
    saveState();
    renderMetabolicLab(true);
  });
};
bindDurControl('dur-exo-carb', 'input', (el, s) => { s.exoCarbPerHr = Number(el.value) || 0; });
bindDurControl('dur-dual-source', 'change', (el, s) => { s.exoDualSource = !!el.checked; s.exoDualRatio = null; });
bindDurControl('dur-power-pct', 'input', (el, s) => { s.powerPct = Number(el.value) || 75; });
bindDurControl('dur-meal-gap', 'change', (el, s) => { s.mealGap = el.value || '1.5-3h'; });
bindDurControl('dur-phenotype', 'change', (el, s) => { s.phenotype = el.value || 'balanced'; });
document.querySelectorAll('#metabolic-durability-card [data-dur-load]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
    STATE.durabilitySim.loading = btn.dataset.durLoad || 'normal';
    saveState();
    renderMetabolicLab(true);
  });
});
const btnDurSync = document.getElementById('btn-dur-sync-fuel');
if (btnDurSync) btnDurSync.addEventListener('click', () => {
  try {
    const plan = calcFuelingPlan(STATE.fuelingConfig, STATE.settings.weight || 68, STATE.settings.ftp || 180);
    if (!STATE.durabilitySim) STATE.durabilitySim = defaultState().durabilitySim;
    const hrs = Math.max(0.5, (plan.durationMin || 60) / 60);
    STATE.durabilitySim.exoCarbPerHr = Math.min(90, Math.round((plan.totalCarbPlanned || 0) / hrs / 5) * 5);
    // NU-05 + NU-R4: Compute actual dual-source carbohydrate ratio (avoid boolean OR over-counting mixed single/dual plans)
    const fc = STATE.fuelingConfig || {};
    const pk = plan.packing || {};
    const mainDual = !!(fc.gelMain?.dual ?? FUEL_PRESETS?.gelMain?.[fc.gelMain?.preset]?.dual);
    const caffDual = !!(fc.gelCaff?.dual ?? FUEL_PRESETS?.gelCaff?.[fc.gelCaff?.preset]?.dual);
    const drinkDual = !!(fc.drink?.dual ?? FUEL_PRESETS?.drink?.[fc.drink?.preset]?.dual);
    const solidDual = ['banana', 'chews'].includes(fc.solid?.preset);
    const mainCarbG = (pk.mainGel?.count || 0) === 0.5 ? Math.round((pk.mainGel?.carb || 0) * 0.5) : Math.round((pk.mainGel?.count || 0) * (pk.mainGel?.carb || 0));
    const caffCarbG = Math.round((pk.caffGel?.count || 0) * (pk.caffGel?.carb || 0));
    const drinkCarbG = Math.round((pk.drink?.carbBottles || 0) * (pk.drink?.carb || 0));
    const solidCarbG = Math.round((pk.solid?.count || 0) * (pk.solid?.carb || 0));
    const totalCarbG = mainCarbG + caffCarbG + drinkCarbG + solidCarbG;
    const dualCarbG = (mainDual ? mainCarbG : 0) + (caffDual ? caffCarbG : 0) + (drinkDual ? drinkCarbG : 0) + (solidDual ? solidCarbG : 0);
    const dualCarbRatio = totalCarbG > 0 ? (dualCarbG / totalCarbG) : 0;
    const effAbsCap = Math.round(60 + 30 * dualCarbRatio);
    STATE.durabilitySim.exoDualSource = dualCarbRatio >= 0.5;
    STATE.durabilitySim.exoDualRatio = +dualCarbRatio.toFixed(2);
    saveState();
    renderMetabolicLab(true);
    toast(`已同步补给外源补碳约 ${STATE.durabilitySim.exoCarbPerHr} g/h（双源占比 ${Math.round(dualCarbRatio * 100)}%，等效吸收上限约 ${effAbsCap} g/h）`, 'ok');
  } catch (err) {
    toast(`同步补给参数失败：${err.message}`, 'warn');
  }
});

// .zwo Custom Workout Import bindings
const btnZwo = document.getElementById('btn-import-zwo');
const inpZwo = document.getElementById('input-import-zwo');
if (btnZwo && inpZwo) {
  btnZwo.addEventListener('click', () => inpZwo.click());
  inpZwo.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const cw = parseZwoXml(txt, file.name);
      STATE.customWorkouts = STATE.customWorkouts || [];
      STATE.customWorkouts.push(cw);
      WORKOUT_CATALOG.push(cw);
      CATALOG_BY_ID[cw.id] = cw;
      saveState(); renderAll();
      toast(`已成功导入 ${cw.n}（${cw.realDm}m / ${cw.realTss} TSS），可在换课池中使用！`, 'ok');
    } catch (err) {
      toast(`导入 .zwo 失败：${err.message}`, 'err');
    }
    inpZwo.value = '';
  });
}

function populateSettingsInputs() {
  const s = STATE.settings;
  setValSafe('set-ftp', s.ftp);
  setValSafe('set-weight', s.weight || 68);
  setValSafe('set-maxhr', s.maxHr);
  setValSafe('set-rhr', s.rhr);
  setValSafe('set-lthr', s.lthr);
  setValSafe('set-icu-id', s.icuId);
  setValSafe('set-icu-key', s.icuKey);
  setValSafe('set-icu-proxy', s.icuProxy || '');
  document.getElementById('set-session-only').checked = !!s.icuKeySessionOnly;
  const hnEl = document.getElementById('set-holiday-note'); if (hnEl) hnEl.checked = !!s.holidayNotePlaceholder;
  const spEl = document.getElementById('set-single-point-pwr'); if (spEl) spEl.checked = !!s.singlePointPower;
  const acEl = document.getElementById('set-auto-cadence'); if (acEl) acEl.checked = !!s.autoFillCadence;
  setValSafe('set-llm-provider', s.llmProvider);
  setValSafe('set-llm-key', s.llmKey);
  setValSafe('set-llm-baseurl', s.llmBaseUrl || '');
  setValSafe('set-llm-model', s.llmModel || '');
  setValSafe('set-garmin-proxy', s.garminProxy);
  setValSafe('set-garmin-key', s.garminKey);
}

