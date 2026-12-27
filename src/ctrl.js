/** 工业离散 PID、闭环仿真、时域指标、开环 Bode 与 Ziegler-Nichols 整定。 */

import { createPlant, magPhase } from './plants.js';

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export class SensorLpf {
  constructor(opts = {}) {
    this.enabled = Boolean(opts.enabled);
    this.fc = opts.fc ?? 8;
    this.stages = opts.stages ?? 2;
    this.reset();
  }

  configure(opts = {}) {
    if (opts.enabled != null) this.enabled = Boolean(opts.enabled);
    if (opts.fc != null) this.fc = Math.max(0.2, opts.fc);
    if (opts.stages != null) this.stages = opts.stages;
  }

  reset() {
    this.z = Array.from({ length: this.stages }, () => 0);
    this.primed = false;
  }

  step(y, dt) {
    if (!this.enabled) return y;
    if (!this.primed) {
      this.z = this.z.map(() => y);
      this.primed = true;
      return y;
    }
    const rc = 1 / (2 * Math.PI * Math.max(this.fc, 0.2));
    const alpha = dt / (rc + dt);
    let v = y;
    for (let i = 0; i < this.z.length; i++) {
      this.z[i] += alpha * (v - this.z[i]);
      v = this.z[i];
    }
    return v;
  }

  freqResp(omega) {
    if (!this.enabled) return { re: 1, im: 0 };
    const wc = 2 * Math.PI * Math.max(this.fc, 0.2);
    let re = 1;
    let im = 0;
    for (let i = 0; i < this.stages; i++) {
      const den = wc * wc + omega * omega;
      const hRe = (wc * wc) / den;
      const hIm = (-wc * omega) / den;
      const nRe = re * hRe - im * hIm;
      im = re * hIm + im * hRe;
      re = nRe;
    }
    return { re, im };
  }
}

export class DiscretePID {
  constructor(opts = {}) {
    this.kp = opts.kp ?? 1;
    this.ki = opts.ki ?? 0;
    this.kd = opts.kd ?? 0;
    this.uMin = opts.uMin ?? -10;
    this.uMax = opts.uMax ?? 10;
    this.antiWindup = opts.antiWindup ?? 'clamp';
    this.Tt = opts.Tt ?? 0.4;
    this.derivativeOn = opts.derivativeOn ?? 'measurement';
    this.incompleteD = opts.incompleteD ?? true;
    this.Tf = opts.Tf ?? 0.02;
    this.polarity = opts.polarity ?? 1;
    this.reset();
  }

  configure(opts = {}) {
    if (opts.kp != null) this.kp = opts.kp;
    if (opts.ki != null) this.ki = opts.ki;
    if (opts.kd != null) this.kd = opts.kd;
    if (opts.uMin != null) this.uMin = opts.uMin;
    if (opts.uMax != null) this.uMax = opts.uMax;
    if (opts.antiWindup != null) this.antiWindup = opts.antiWindup;
    if (opts.Tt != null) this.Tt = opts.Tt;
    if (opts.derivativeOn != null) this.derivativeOn = opts.derivativeOn;
    if (opts.incompleteD != null) this.incompleteD = opts.incompleteD;
    if (opts.Tf != null) this.Tf = opts.Tf;
    if (opts.polarity != null) this.polarity = opts.polarity;
  }

  reset() {
    this.integ = 0;
    this.dFilt = 0;
    this.ePrev = 0;
    this.yPrev = 0;
    this.rPrev = 0;
    this.primed = false;
    this.last = { u: 0, p: 0, i: 0, d: 0, e: 0, uUnsat: 0, saturated: false };
  }

  step(r, y, dt) {
    const e = this.polarity * (r - y);
    const p = this.kp * e;

    let dRaw = 0;
    if (this.primed && dt > 0) {
      if (this.derivativeOn === 'measurement') {
        const dy = (y - this.yPrev) / dt;
        dRaw = -this.kd * this.polarity * dy;
      } else {
        dRaw = this.kd * (e - this.ePrev) / dt;
      }
    }

    let d = dRaw;
    if (this.incompleteD && this.Tf > 0 && dt > 0) {
      const alpha = this.Tf / (this.Tf + dt);
      d = alpha * this.dFilt + (1 - alpha) * dRaw;
    }

    const iCand = this.integ + this.ki * e * dt;
    const uUnsat = p + iCand + d;
    const u = clamp(uUnsat, this.uMin, this.uMax);
    const saturated = u !== uUnsat;

    if (this.antiWindup === 'off') {
      this.integ = iCand;
    } else if (this.antiWindup === 'backcalc') {
      const Tt = Math.max(this.Tt, 1e-4);
      this.integ = iCand + (dt / Tt) * (u - uUnsat);
    } else if (saturated) {
      const pushingHigh = uUnsat > this.uMax && e > 0;
      const pushingLow = uUnsat < this.uMin && e < 0;
      if (!(pushingHigh || pushingLow)) this.integ = iCand;
    } else {
      this.integ = iCand;
    }

    this.dFilt = d;
    this.ePrev = e;
    this.yPrev = y;
    this.rPrev = r;
    this.primed = true;
    this.last = { u, p, i: this.integ, d, e, uUnsat, saturated };
    return this.last;
  }

  freqResp(omega, Tf = this.incompleteD ? this.Tf : 0) {
    const w = Math.max(omega, 1e-9);
    let dRe = 0;
    let dIm = this.kd * w;
    if (Tf > 0) {
      const den = 1 + (Tf * w) * (Tf * w);
      dRe = (this.kd * Tf * w * w) / den;
      dIm = (this.kd * w) / den;
    }
    return {
      re: this.kp + dRe,
      im: -this.ki / w + dIm,
    };
  }
}

export function setpointAt(mode, t, cfg = {}) {
  const amp = cfg.amp ?? 1;
  const bias = cfg.bias ?? 0;
  const period = Math.max(cfg.period ?? 6, 0.2);
  const freq = cfg.freq ?? 0.15;
  if (mode === 'square') {
    const phase = ((t % period) + period) % period;
    return bias + (phase < period / 2 ? amp : -amp);
  }
  if (mode === 'sine') {
    return bias + amp * Math.sin(2 * Math.PI * freq * t);
  }
  return bias + amp;
}

export function simulateLoop(opts) {
  const plant = opts.plant;
  const pid = opts.pid;
  const dt = opts.dt ?? 0.004;
  const duration = opts.duration ?? 8;
  const mode = opts.setpointMode ?? 'step';
  const sp = opts.setpoint ?? { amp: 1 };
  const pulseAt = opts.pulseAt;
  const pulse = opts.pulse ?? 0;
  const loadAt = opts.loadAt;
  const n = Math.round(duration / dt);
  const t = new Float64Array(n + 1);
  const r = new Float64Array(n + 1);
  const y = new Float64Array(n + 1);
  const u = new Float64Array(n + 1);
  const p = new Float64Array(n + 1);
  const i = new Float64Array(n + 1);
  const d = new Float64Array(n + 1);

  plant.reset(opts.theta0);
  pid.reset();
  pid.polarity = plant.polarity ?? 1;
  if (opts.sensorLpf) opts.sensorLpf.reset();

  let yNow = plant.getOutput();
  let rNow = typeof plant.trackSetpoint === 'function' ? plant.trackSetpoint() : setpointAt(mode, 0, sp);
  t[0] = 0;
  r[0] = rNow;
  y[0] = yNow;

  for (let k = 1; k <= n; k++) {
    const tk = k * dt;
    rNow = typeof plant.trackSetpoint === 'function' ? plant.trackSetpoint() : setpointAt(mode, tk, sp);
    if (pulseAt != null && Math.abs(tk - pulseAt) < dt * 0.51 && typeof plant.applyPulse === 'function') {
      plant.applyPulse(pulse || undefined);
    }
    if (loadAt != null && tk >= loadAt && typeof plant.setLoad === 'function') {
      plant.setLoad(opts.load ?? plant.loadStep ?? 0.04);
    }
    const yMeas = opts.sensorLpf ? opts.sensorLpf.step(yNow, dt) : yNow;
    const cmd = pid.step(rNow, yMeas, dt);
    let force = cmd.u;
    if (typeof plant.holdForce === 'function') force += plant.holdForce();
    yNow = plant.step(force, dt);
    t[k] = tk;
    r[k] = rNow;
    y[k] = yNow;
    u[k] = cmd.u;
    p[k] = cmd.p;
    i[k] = cmd.i;
    d[k] = cmd.d;
  }

  return { t, r, y, u, p, i, d, dt, plant, pid };
}

export function stepMetrics(t, y, r, opt = {}) {
  const band = opt.band ?? 0.02;
  const n = y.length;
  if (n < 4) {
    return { tr: NaN, overshoot: NaN, ts: NaN, ess: NaN, yss: NaN, rFinal: NaN };
  }

  let k0 = 0;
  for (let k = 1; k < n; k++) {
    if (Math.abs(r[k] - r[k - 1]) > 1e-9) {
      k0 = k;
      break;
    }
  }

  const rFinal = r[n - 1];
  const y0 = y[k0];
  const span = rFinal - y0;
  const tail = Math.max(4, Math.floor(n * 0.08));
  let yss = 0;
  for (let k = n - tail; k < n; k++) yss += y[k];
  yss /= tail;
  const ess = rFinal - yss;

  let yPeak = y[k0];
  let kPeak = k0;
  const rising = span >= 0;
  for (let k = k0; k < n; k++) {
    if (rising ? y[k] > yPeak : y[k] < yPeak) {
      yPeak = y[k];
      kPeak = k;
    }
  }
  const overshoot = Math.abs(span) < 1e-9 ? 0 : Math.max(0, ((rising ? yPeak - rFinal : rFinal - yPeak) / Math.abs(span)) * 100);

  const y10 = y0 + 0.1 * span;
  const y90 = y0 + 0.9 * span;
  let t10 = NaN;
  let t90 = NaN;
  for (let k = k0; k < n; k++) {
    if (Number.isNaN(t10) && (rising ? y[k] >= y10 : y[k] <= y10)) t10 = t[k];
    if (Number.isNaN(t90) && (rising ? y[k] >= y90 : y[k] <= y90)) {
      t90 = t[k];
      break;
    }
  }
  const tr = Number.isFinite(t10) && Number.isFinite(t90) ? t90 - t10 : NaN;

  const tol = band * Math.max(Math.abs(span), Math.abs(rFinal), 1e-6);
  let ts = t[n - 1] - t[k0];
  for (let k = n - 1; k >= k0; k--) {
    if (Math.abs(y[k] - rFinal) > tol) {
      ts = t[Math.min(k + 1, n - 1)] - t[k0];
      break;
    }
    if (k === k0) ts = 0;
  }

  return { tr, overshoot, ts, ess, yss, rFinal, tPeak: t[kPeak], yPeak, k0 };
}

function unwrapPhase(prev, current) {
  let p = current;
  while (p - prev > Math.PI) p -= 2 * Math.PI;
  while (p - prev < -Math.PI) p += 2 * Math.PI;
  return p;
}

export function bodeOpenLoop(plant, pid, opt = {}) {
  const wMin = opt.wMin ?? 0.05;
  const wMax = opt.wMax ?? 80;
  const n = opt.n ?? 240;
  const omega = new Float64Array(n);
  const magDb = new Float64Array(n);
  const phaseDeg = new Float64Array(n);
  const logMin = Math.log10(wMin);
  const logMax = Math.log10(wMax);
  let prevPhase = 0;

  for (let i = 0; i < n; i++) {
    const w = 10 ** (logMin + ((logMax - logMin) * i) / (n - 1));
    const g = plant.freqResp(w);
    const c = pid.freqResp(w);
    const h = opt.sensorLpf ? opt.sensorLpf.freqResp(w) : { re: 1, im: 0 };
    const ghRe = g.re * h.re - g.im * h.im;
    const ghIm = g.re * h.im + g.im * h.re;
    const loopRe = (c.re * ghRe - c.im * ghIm) * (plant.polarity ?? 1);
    const loopIm = (c.re * ghIm + c.im * ghRe) * (plant.polarity ?? 1);
    const mp = magPhase({ re: loopRe, im: loopIm });
    const phase = i === 0 ? mp.phase : unwrapPhase(prevPhase, mp.phase);
    prevPhase = phase;
    omega[i] = w;
    magDb[i] = mp.magDb;
    phaseDeg[i] = (phase * 180) / Math.PI;
  }

  return { omega, magDb, phaseDeg, ...stabilityMargins({ omega, magDb, phaseDeg }) };
}

export function stabilityMargins(bode) {
  const { omega, magDb, phaseDeg } = bode;
  let gm = Infinity;
  let wgm = NaN;
  let pm = Infinity;
  let wpm = NaN;

  for (let i = 1; i < omega.length; i++) {
    const p0 = phaseDeg[i - 1];
    const p1 = phaseDeg[i];
    for (const target of [-180, 180]) {
      if ((p0 - target) * (p1 - target) <= 0 && p0 !== p1) {
        const a = (target - p0) / (p1 - p0);
        const mag = magDb[i - 1] + a * (magDb[i] - magDb[i - 1]);
        const w = omega[i - 1] + a * (omega[i] - omega[i - 1]);
        const cand = -mag;
        if (cand < gm) {
          gm = cand;
          wgm = w;
        }
      }
    }
    const m0 = magDb[i - 1];
    const m1 = magDb[i];
    if (m0 * m1 <= 0 && m0 !== m1) {
      const a = (0 - m0) / (m1 - m0);
      const phase = phaseDeg[i - 1] + a * (phaseDeg[i] - phaseDeg[i - 1]);
      const w = omega[i - 1] + a * (omega[i] - omega[i - 1]);
      const cand = 180 + phase;
      if (Math.abs(cand) < Math.abs(pm) || !Number.isFinite(pm)) {
        pm = cand;
        wpm = w;
      }
    }
  }

  return {
    gm: Number.isFinite(gm) ? gm : Infinity,
    pm: Number.isFinite(pm) ? pm : Infinity,
    wgm,
    wpm,
  };
}

export function identifyReactionCurve(t, y, uStep) {
  const n = y.length;
  const y0 = y[0];
  const yss = y[n - 1];
  const dy = yss - y0;
  if (Math.abs(dy) < 1e-6 || Math.abs(uStep) < 1e-9) return null;
  const K = dy / uStep;

  let maxSlope = 0;
  let kInf = 1;
  for (let k = 1; k < n; k++) {
    const slope = (y[k] - y[k - 1]) / Math.max(t[k] - t[k - 1], 1e-9);
    if (Math.abs(slope) > Math.abs(maxSlope)) {
      maxSlope = slope;
      kInf = k;
    }
  }
  if (Math.abs(maxSlope) < 1e-9) return null;
  const tInf = t[kInf];
  const yInf = y[kInf];
  const t0 = tInf - (yInf - y0) / maxSlope;
  const t1 = tInf + (yss - yInf) / maxSlope;
  const L = Math.max(t0 - t[0], 1e-3);
  const T = Math.max(t1 - t0, 1e-3);
  return { K, L, T, tInf, maxSlope };
}

export function zieglerNicholsFromCurve(curve) {
  if (!curve) return null;
  const { K, L, T } = curve;
  if (!(K > 0) || !(L > 0) || !(T > 0)) return null;
  const kp = (1.2 * T) / (K * L);
  const ti = 2 * L;
  const td = 0.5 * L;
  return { kp, ki: kp / ti, kd: kp * td, L, T, K };
}

export function openLoopStep(plant, uStep, duration, dt) {
  plant.reset();
  const n = Math.round(duration / dt);
  const t = new Float64Array(n + 1);
  const y = new Float64Array(n + 1);
  y[0] = plant.getOutput();
  for (let k = 1; k <= n; k++) {
    y[k] = plant.step(uStep, dt);
    t[k] = k * dt;
  }
  return { t, y };
}

export function tunePlant(plant, method = 'recommend') {
  const rec = plant.recommendedPid();
  if (method !== 'zn' || plant.id === 'pendulum') return { ...rec, method: 'recommend' };
  const dt = 0.004;
  const uStep = plant.id === 'furnace' ? 2 : 1;
  const duration = plant.id === 'furnace' ? 16 : 10;
  const { t, y } = openLoopStep(plant, uStep, duration, dt);
  const curve = identifyReactionCurve(t, y, uStep);
  const zn = zieglerNicholsFromCurve(curve);
  plant.reset();
  if (!zn) return { ...rec, method: 'recommend' };
  return {
    kp: clamp(zn.kp, 0.05, 80),
    ki: clamp(zn.ki, 0, 60),
    kd: clamp(zn.kd, 0, 30),
    uMin: rec.uMin,
    uMax: rec.uMax,
    method: 'zn',
    curve: zn,
  };
}

export function makeClosedLoop(plantId, pidOpt = {}, plantOpt = {}) {
  const plant = createPlant(plantId, plantOpt);
  const rec = plant.recommendedPid();
  const pid = new DiscretePID({ ...rec, ...pidOpt, polarity: plant.polarity });
  return { plant, pid };
}

export { createPlant };
