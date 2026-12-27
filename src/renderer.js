const COLORS = {
  bg: '#040912',
  grid: 'rgba(120, 165, 220, 0.12)',
  text: '#8ca3bf',
  accent: '#38bdf8',
  amber: '#fbbf24',
  emerald: '#34d399',
  rose: '#fb7185',
  muted: '#94a3b8',
  card: '#0c1726',
};

function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!canvas.dataset.ratio) {
    canvas.dataset.ratio = String(canvas.height / Math.max(canvas.width, 1));
  }
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, rect.width);
  const cssH = Math.max(1, cssW * Number(canvas.dataset.ratio));
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h: cssH };
}

function cssSize(canvas) {
  const rect = canvas.getBoundingClientRect();
  return { w: rect.width, h: rect.height };
}

function clear(ctx, w, h) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);
}

function drawGrid(ctx, w, h, nx = 8, ny = 4) {
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < nx; i++) {
    const x = (w * i) / nx;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let j = 1; j < ny; j++) {
    const y = (h * j) / ny;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
}

export function drawStage(canvas, plant, extra = {}) {
  const { ctx } = fitCanvas(canvas);
  const { w, h } = cssSize(canvas);
  clear(ctx, w, h);
  drawGrid(ctx, w, h, 10, 5);
  const snap = plant.snapshot();
  if (plant.id === 'msd') drawMsd(ctx, w, h, snap);
  else if (plant.id === 'furnace') drawFurnace(ctx, w, h, snap);
  else if (plant.id === 'motor') drawMotor(ctx, w, h, snap);
  else drawPendulum(ctx, w, h, snap, extra);
}

function drawMsd(ctx, w, h, s) {
  const midY = h * 0.58;
  const wallX = 48;
  const rest = w * 0.42;
  const scale = Math.min(90, w * 0.12);
  const massX = rest + s.x * scale;
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(wallX, midY - 46);
  ctx.lineTo(wallX, midY + 46);
  ctx.stroke();

  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  const coils = 10;
  const x0 = wallX + 6;
  const x1 = massX - 28;
  ctx.moveTo(x0, midY);
  for (let i = 1; i <= coils; i++) {
    const x = x0 + ((x1 - x0) * i) / coils;
    const y = midY + (i % 2 === 0 ? -12 : 12);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(x1, midY);
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = COLORS.amber;
  ctx.lineWidth = 2;
  roundRect(ctx, massX - 28, midY - 24, 56, 48, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.fillText(`x = ${s.x.toFixed(3)} m`, 16, 22);
  ctx.fillText(`m=${s.m.toFixed(2)}  c=${s.c.toFixed(2)}  k=${s.k.toFixed(2)}`, 16, 40);

  ctx.strokeStyle = 'rgba(148,163,184,0.45)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(rest, midY + 40);
  ctx.lineTo(rest, midY + 62);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawFurnace(ctx, w, h, s) {
  const boxX = w * 0.28;
  const boxY = h * 0.22;
  const boxW = w * 0.28;
  const boxH = h * 0.56;
  const heat = Math.max(0, Math.min(1, s.y / 2.2));
  const grd = ctx.createLinearGradient(boxX, boxY + boxH, boxX, boxY);
  grd.addColorStop(0, `rgba(251, 113, 133, ${0.25 + heat * 0.7})`);
  grd.addColorStop(1, `rgba(251, 191, 36, ${0.12 + heat * 0.45})`);
  ctx.fillStyle = grd;
  roundRect(ctx, boxX, boxY, boxW, boxH, 12);
  ctx.fill();
  ctx.strokeStyle = COLORS.amber;
  ctx.stroke();

  const barX = w * 0.58;
  const barY = h * 0.18;
  const barH = h * 0.64;
  ctx.fillStyle = '#0b1626';
  roundRect(ctx, barX, barY, 28, barH, 8);
  ctx.fill();
  const fillH = barH * heat;
  ctx.fillStyle = COLORS.rose;
  ctx.fillRect(barX + 4, barY + barH - fillH, 20, fillH);

  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.fillText(`炉温 y = ${s.y.toFixed(3)}`, 16, 22);
  ctx.fillText(`纯滞后 τ = ${s.tau.toFixed(2)} s`, 16, 40);
  ctx.fillText(`延迟后加热量 ${s.uDelayed.toFixed(2)}`, 16, h - 16);
}

function drawMotor(ctx, w, h, s) {
  const cx = w * 0.38;
  const cy = h * 0.54;
  const r = Math.min(w, h) * 0.22;
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(s.theta);
  ctx.strokeStyle = COLORS.amber;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(r * 0.82, 0);
  ctx.stroke();
  ctx.fillStyle = COLORS.emerald;
  ctx.beginPath();
  ctx.arc(r * 0.82, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.fillText(`ω = ${s.omega.toFixed(3)} rad/s`, 16, 22);
  ctx.fillText(`θ = ${s.theta.toFixed(3)} rad`, 16, 40);
  ctx.fillText(`电枢电流 i = ${s.i.toFixed(3)} A`, 16, 58);
  ctx.fillText(`负载转矩 ${s.load.toFixed(3)}`, 16, 76);
}

function pendulumLayout(w, h, s) {
  const ground = h * 0.72;
  const hudW = Math.min(176, w * 0.28);
  const playLeft = hudW + 28;
  const playRight = w - 28;
  const travel = 4.2;
  const scale = Math.min(42, (playRight - playLeft) / (2 * travel + 1.4));
  const xView = Math.max(-travel, Math.min(travel, s.x));
  const origin = (playLeft + playRight) / 2 + xView * scale;
  const len = Math.min(h * 0.42, 130) * (s.l / 0.55);
  const bx = origin + Math.sin(s.theta) * len;
  const by = ground - 8 - Math.cos(s.theta) * len;
  return { ground, origin, len, bx, by, hudW };
}

function drawPendulum(ctx, w, h, s, extra) {
  const { ground, origin, bx, by, hudW } = pendulumLayout(w, h, s);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(24, ground + 18);
  ctx.lineTo(w - 24, ground + 18);
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 2;
  roundRect(ctx, origin - 36, ground - 8, 72, 26, 6);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = COLORS.amber;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(origin, ground - 8);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.fillStyle = COLORS.rose;
  ctx.beginPath();
  ctx.arc(bx, by, 11, 0, Math.PI * 2);
  ctx.fill();

  if (extra.impulseFlash) {
    ctx.strokeStyle = COLORS.emerald;
    ctx.beginPath();
    ctx.arc(bx, by, 18, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(6, 13, 23, 0.78)';
  roundRect(ctx, 10, 10, hudW, 62, 8);
  ctx.fill();
  ctx.fillStyle = COLORS.text;
  ctx.font = '12px sans-serif';
  ctx.fillText(`θ = ${((s.theta * 180) / Math.PI).toFixed(2)}°`, 18, 28);
  ctx.fillText(`小车 x = ${s.x.toFixed(3)} m`, 18, 46);
  ctx.fillText(s.linear ? '线性化动力学' : '非线性完整动力学', 18, 64);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawScope(canvas, hist, channels) {
  const { ctx } = fitCanvas(canvas);
  const { w, h } = cssSize(canvas);
  clear(ctx, w, h);
  drawGrid(ctx, w, h, 8, 4);
  if (!hist.t.length) return;

  const t0 = hist.t[0];
  const t1 = hist.t[hist.t.length - 1] || 1;
  const left = [
    { data: hist.r, color: COLORS.muted, dash: [5, 4] },
    { data: hist.y, color: COLORS.accent },
  ];
  const right = [{ data: hist.u, color: COLORS.amber }];
  if (channels.p) right.push({ data: hist.p, color: COLORS.emerald });
  if (channels.i) right.push({ data: hist.i, color: '#a78bfa' });
  if (channels.d) right.push({ data: hist.d, color: COLORS.rose });

  const rangeOf = (series) => {
    let ymin = Infinity;
    let ymax = -Infinity;
    for (const s of series) {
      for (let i = 0; i < s.data.length; i++) {
        ymin = Math.min(ymin, s.data[i]);
        ymax = Math.max(ymax, s.data[i]);
      }
    }
    if (!Number.isFinite(ymin) || ymin === ymax) {
      ymin = -1;
      ymax = 1;
    }
    const pad = (ymax - ymin) * 0.12;
    return { ymin: ymin - pad, ymax: ymax + pad };
  };

  const leftRange = rangeOf(left);
  const rightRange = rangeOf(right);
  const xOf = (t) => ((t - t0) / Math.max(t1 - t0, 1e-6)) * (w - 28) + 8;
  const yLeft = (v) => h - 10 - ((v - leftRange.ymin) / (leftRange.ymax - leftRange.ymin)) * (h - 20);
  const yRight = (v) => h - 10 - ((v - rightRange.ymin) / (rightRange.ymax - rightRange.ymin)) * (h - 20);

  const strokeSeries = (series, yOf) => {
    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(s.dash || []);
      ctx.beginPath();
      for (let i = 0; i < s.data.length; i++) {
        const x = xOf(hist.t[i]);
        const y = yOf(s.data[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };

  strokeSeries(left, yLeft);
  strokeSeries(right, yRight);
  ctx.fillStyle = COLORS.text;
  ctx.font = '11px sans-serif';
  ctx.fillText('y / r', 8, 14);
  ctx.fillText('u', w - 22, 14);
}

export function drawBode(canvas, bode) {
  const { ctx } = fitCanvas(canvas);
  const { w, h } = cssSize(canvas);
  clear(ctx, w, h);
  if (!bode || !bode.omega.length) return;

  const mid = h * 0.52;
  drawGrid(ctx, w, mid, 6, 3);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, mid, w, h - mid);
  ctx.clip();
  drawGrid(ctx, w, h, 6, 6);
  ctx.restore();

  const w0 = Math.log10(bode.omega[0]);
  const w1 = Math.log10(bode.omega[bode.omega.length - 1]);
  const xOf = (omega) => ((Math.log10(omega) - w0) / (w1 - w0)) * (w - 16) + 8;

  let magMin = Infinity;
  let magMax = -Infinity;
  let phMin = Infinity;
  let phMax = -Infinity;
  for (let i = 0; i < bode.omega.length; i++) {
    magMin = Math.min(magMin, bode.magDb[i]);
    magMax = Math.max(magMax, bode.magDb[i]);
    phMin = Math.min(phMin, bode.phaseDeg[i]);
    phMax = Math.max(phMax, bode.phaseDeg[i]);
  }
  magMin = Math.min(magMin, -6);
  magMax = Math.max(magMax, 6);
  phMin = Math.min(phMin, -200);
  phMax = Math.max(phMax, 10);

  const yMag = (db) => 8 + ((magMax - db) / (magMax - magMin)) * (mid - 18);
  const yPh = (deg) => mid + 10 + ((phMax - deg) / (phMax - phMin)) * (h - mid - 20);

  ctx.strokeStyle = 'rgba(251,191,36,0.55)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(8, yMag(0));
  ctx.lineTo(w - 8, yMag(0));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(8, yPh(-180));
  ctx.lineTo(w - 8, yPh(-180));
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = 0; i < bode.omega.length; i++) {
    const x = xOf(bode.omega[i]);
    const y = yMag(bode.magDb[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.strokeStyle = COLORS.amber;
  ctx.beginPath();
  for (let i = 0; i < bode.omega.length; i++) {
    const x = xOf(bode.omega[i]);
    const y = yPh(bode.phaseDeg[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = COLORS.emerald;
  if (Number.isFinite(bode.wpm)) {
    const x = xOf(bode.wpm);
    ctx.beginPath();
    ctx.arc(x, yMag(0), 4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (Number.isFinite(bode.wgm)) {
    const x = xOf(bode.wgm);
    ctx.beginPath();
    ctx.arc(x, yPh(-180), 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = COLORS.text;
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('幅频 dB', w - 10, mid - 8);
  ctx.fillText('相频 °', w - 10, h - 8);
  ctx.textAlign = 'left';
}

export function hitPendulum(canvas, plant, clientX, clientY) {
  if (plant.id !== 'pendulum') return null;
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const w = rect.width;
  const h = rect.height;
  const s = plant.snapshot();
  const { ground, origin, bx, by } = pendulumLayout(w, h, s);
  const distBob = Math.hypot(x - bx, y - by);
  const distRod = distToSegment(x, y, origin, ground - 8, bx, by);
  if (distBob < 22 || distRod < 12) {
    const dir = x >= bx ? 1 : -1;
    return { domega: dir * 2.2 };
  }
  return null;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
