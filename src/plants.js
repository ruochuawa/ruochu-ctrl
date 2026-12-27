/** 四阶龙格-库塔定步长积分与四个经典被控对象。 */

export function rk4(state, dt, deriv) {
  const n = state.length;
  const k1 = deriv(state);
  const s2 = new Float64Array(n);
  const s3 = new Float64Array(n);
  const s4 = new Float64Array(n);
  for (let i = 0; i < n; i++) s2[i] = state[i] + 0.5 * dt * k1[i];
  const k2 = deriv(s2);
  for (let i = 0; i < n; i++) s3[i] = state[i] + 0.5 * dt * k2[i];
  const k3 = deriv(s3);
  for (let i = 0; i < n; i++) s4[i] = state[i] + dt * k3[i];
  const k4 = deriv(s4);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = state[i] + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }
  return out;
}

export class DelayLine {
  constructor(tau, dt) {
    this.configure(tau, dt);
  }

  configure(tau, dt) {
    this.tau = Math.max(0, tau);
    this.dt = dt;
    this.n = this.tau <= 0 ? 0 : Math.max(1, Math.round(this.tau / dt));
    this.buf = new Float64Array(Math.max(1, this.n));
    this.i = 0;
    this.buf.fill(0);
  }

  reset() {
    this.buf.fill(0);
    this.i = 0;
  }

  push(u) {
    if (this.n === 0) return u;
    const delayed = this.buf[this.i];
    this.buf[this.i] = u;
    this.i = (this.i + 1) % this.n;
    return delayed;
  }

  get actualTau() {
    return this.n * this.dt;
  }
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export class MassSpringDamper {
  constructor(opts = {}) {
    this.id = 'msd';
    this.name = '二阶质量-弹簧-阻尼';
    this.m = opts.m ?? 1;
    this.c = opts.c ?? 0.55;
    this.k = opts.k ?? 4;
    this.polarity = 1;
    this.uMin = opts.uMin ?? -20;
    this.uMax = opts.uMax ?? 20;
    this.reset();
  }

  reset() {
    this.x = 0;
    this.v = 0;
    this.t = 0;
  }

  setParam(name, value) {
    if (name === 'm') this.m = Math.max(0.05, value);
    if (name === 'c') this.c = Math.max(0, value);
    if (name === 'k') this.k = Math.max(0.05, value);
  }

  getOutput() {
    return this.x;
  }

  snapshot() {
    return { x: this.x, v: this.v, t: this.t, m: this.m, c: this.c, k: this.k };
  }

  applyPulse(amp = 2.4) {
    this.v += amp;
  }

  step(u, dt) {
    const force = clamp(u, this.uMin, this.uMax);
    const m = this.m;
    const c = this.c;
    const k = this.k;
    const next = rk4(Float64Array.of(this.x, this.v), dt, (s) => {
      const acc = (force - c * s[1] - k * s[0]) / m;
      return Float64Array.of(s[1], acc);
    });
    this.x = next[0];
    this.v = next[1];
    this.t += dt;
    return this.x;
  }

  freqResp(omega) {
    const re = this.k - this.m * omega * omega;
    const im = this.c * omega;
    const den = re * re + im * im;
    return { re: re / den, im: -im / den };
  }

  recommendedPid() {
    return { kp: 18, ki: 10, kd: 4.2, uMin: -20, uMax: 20 };
  }
}

export class DelayedFurnace {
  constructor(opts = {}) {
    this.id = 'furnace';
    this.name = '一阶惯性 + 纯滞后温控炉';
    this.K = opts.K ?? 1.4;
    this.T = opts.T ?? 2.2;
    this.tau = opts.tau ?? 1.2;
    this.dtHint = opts.dt ?? 0.004;
    this.polarity = 1;
    this.uMin = opts.uMin ?? 0;
    this.uMax = opts.uMax ?? 8;
    this.delay = new DelayLine(this.tau, this.dtHint);
    this.reset();
  }

  reset() {
    this.y = 0;
    this.t = 0;
    this.delay.configure(this.tau, this.dtHint);
    this.delay.reset();
    this.uDelayed = 0;
  }

  setParam(name, value) {
    if (name === 'K') this.K = Math.max(0.05, value);
    if (name === 'T') this.T = Math.max(0.05, value);
    if (name === 'tau') {
      this.tau = Math.max(0, value);
      this.delay.configure(this.tau, this.dtHint);
    }
  }

  getOutput() {
    return this.y;
  }

  snapshot() {
    return {
      y: this.y,
      t: this.t,
      K: this.K,
      T: this.T,
      tau: this.delay.actualTau,
      uDelayed: this.uDelayed,
    };
  }

  applyPulse(amp = 0.35) {
    this.y += amp;
  }

  step(u, dt) {
    if (Math.abs(dt - this.dtHint) > 1e-12) {
      this.dtHint = dt;
      this.delay.configure(this.tau, dt);
    }
    const delayed = this.delay.push(clamp(u, this.uMin, this.uMax));
    this.uDelayed = delayed;
    const K = this.K;
    const T = this.T;
    const next = rk4(Float64Array.of(this.y), dt, (s) => {
      return Float64Array.of((K * delayed - s[0]) / T);
    });
    this.y = next[0];
    this.t += dt;
    return this.y;
  }

  freqResp(omega) {
    const re0 = this.K;
    const denRe = 1;
    const denIm = this.T * omega;
    const den = denRe * denRe + denIm * denIm;
    const gRe = (re0 * denRe) / den;
    const gIm = (-re0 * denIm) / den;
    const phase = -omega * this.delay.actualTau;
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    return { re: gRe * c - gIm * s, im: gRe * s + gIm * c };
  }

  recommendedPid() {
    return { kp: 1.2, ki: 0.35, kd: 0.25, uMin: 0, uMax: 8 };
  }
}

export class DcMotor {
  constructor(opts = {}) {
    this.id = 'motor';
    this.name = '直流电机转速 / 角度';
    this.R = opts.R ?? 1.2;
    this.L = opts.L ?? 0.35;
    this.Ke = opts.Ke ?? 0.08;
    this.Kt = opts.Kt ?? 0.08;
    this.J = opts.J ?? 0.02;
    this.b = opts.b ?? 0.08;
    this.mode = opts.mode ?? 'speed';
    this.load = 0;
    this.loadStep = opts.loadStep ?? 0.04;
    this.polarity = 1;
    this.uMin = opts.uMin ?? -12;
    this.uMax = opts.uMax ?? 12;
    this.reset();
  }

  reset() {
    this.i = 0;
    this.omega = 0;
    this.theta = 0;
    this.t = 0;
    this.load = 0;
  }

  setParam(name, value) {
    if (name === 'R') this.R = Math.max(0.05, value);
    if (name === 'L') this.L = Math.max(0.01, value);
    if (name === 'J') this.J = Math.max(0.002, value);
    if (name === 'b') this.b = Math.max(0, value);
    if (name === 'mode') this.mode = value === 'angle' ? 'angle' : 'speed';
    if (name === 'loadStep') this.loadStep = value;
  }

  getOutput() {
    return this.mode === 'angle' ? this.theta : this.omega;
  }

  snapshot() {
    return {
      i: this.i,
      omega: this.omega,
      theta: this.theta,
      t: this.t,
      load: this.load,
      mode: this.mode,
      R: this.R,
      L: this.L,
      J: this.J,
      b: this.b,
    };
  }

  applyPulse(amp = 0.06) {
    this.load += amp;
  }

  setLoad(tau) {
    this.load = tau;
  }

  step(u, dt) {
    const volt = clamp(u, this.uMin, this.uMax);
    const { R, L, Ke, Kt, J, b, load } = this;
    const next = rk4(Float64Array.of(this.i, this.omega, this.theta), dt, (s) => {
      const di = (volt - R * s[0] - Ke * s[1]) / L;
      const dw = (Kt * s[0] - b * s[1] - load) / J;
      return Float64Array.of(di, dw, s[1]);
    });
    this.i = next[0];
    this.omega = next[1];
    this.theta = next[2];
    this.t += dt;
    return this.getOutput();
  }

  freqResp(omega) {
    const jwL_re = this.R;
    const jwL_im = this.L * omega;
    const mechRe = this.b;
    const mechIm = this.J * omega;
    const elecMechRe = jwL_re * mechRe - jwL_im * mechIm;
    const elecMechIm = jwL_re * mechIm + jwL_im * mechRe;
    const denRe = elecMechRe + this.Kt * this.Ke;
    const denIm = elecMechIm;
    const den = denRe * denRe + denIm * denIm;
    const spdRe = (this.Kt * denRe) / den;
    const spdIm = (-this.Kt * denIm) / den;
    if (this.mode !== 'angle') return { re: spdRe, im: spdIm };
    if (omega === 0) return { re: 0, im: -1e12 };
    return { re: spdIm / omega, im: -spdRe / omega };
  }

  recommendedPid() {
    if (this.mode === 'angle') return { kp: 18, ki: 2.2, kd: 3.4, uMin: -12, uMax: 12 };
    return { kp: 8.5, ki: 22, kd: 0.12, uMin: -12, uMax: 12 };
  }
}

export class CartPole {
  constructor(opts = {}) {
    this.id = 'pendulum';
    this.name = '非线性小车倒立摆';
    this.M = opts.M ?? 1.0;
    this.m = opts.m ?? 0.12;
    this.l = opts.l ?? 0.55;
    this.g = opts.g ?? 9.81;
    this.b = opts.b ?? 0.08;
    this.linear = Boolean(opts.linear);
    this.polarity = -1;
    this.uMin = opts.uMin ?? -18;
    this.uMax = opts.uMax ?? 18;
    this.xHold = opts.xHold ?? 0.12;
    this.vHold = opts.vHold ?? 0.42;
    this.reset(opts.theta0 ?? 0);
  }

  reset(theta0 = 0) {
    this.x = 0;
    this.v = 0;
    this.theta = theta0;
    this.omega = 0;
    this.t = 0;
  }

  setParam(name, value) {
    if (name === 'M') this.M = Math.max(0.1, value);
    if (name === 'm') this.m = Math.max(0.02, value);
    if (name === 'l') this.l = Math.max(0.1, value);
    if (name === 'linear') this.linear = Boolean(value);
    if (name === 'theta0') this.reset(value);
  }

  getOutput() {
    return this.theta;
  }

  snapshot() {
    return {
      x: this.x,
      v: this.v,
      theta: this.theta,
      omega: this.omega,
      t: this.t,
      M: this.M,
      m: this.m,
      l: this.l,
      linear: this.linear,
    };
  }

  applyPulse(amp = 1.8) {
    this.omega += amp;
  }

  applyImpulse(domega) {
    this.omega += domega;
  }

  nonlinearAccel(x, v, theta, omega, force) {
    const { M, m, l, g, b } = this;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    const tot = M + m;
    const temp = (force - b * v + m * l * omega * omega * s) / tot;
    const den = l * (1 - (m * c * c) / tot);
    const thetaAcc = (g * s - c * temp) / den;
    const xAcc = temp - (m * l * thetaAcc * c) / tot;
    return { xAcc, thetaAcc };
  }

  linearAccel(theta, omega, force, v) {
    const { M, m, l, g, b } = this;
    const a = ((M + m) * g) / (M * l);
    const thetaAcc = a * theta - force / (M * l) - 0.02 * omega;
    const xAcc = (force - b * v - m * l * thetaAcc) / (M + m);
    return { xAcc, thetaAcc };
  }

  step(u, dt) {
    const force = clamp(u, this.uMin, this.uMax);
    const self = this;
    const next = rk4(Float64Array.of(this.x, this.v, this.theta, this.omega), dt, (s) => {
      const acc = self.linear
        ? self.linearAccel(s[2], s[3], force, s[1])
        : self.nonlinearAccel(s[0], s[1], s[2], s[3], force);
      return Float64Array.of(s[1], acc.xAcc, s[3], acc.thetaAcc);
    });
    this.x = next[0];
    this.v = next[1];
    this.theta = next[2];
    this.omega = next[3];
    this.t += dt;
    if (this.x > 8) this.x = 8;
    if (this.x < -8) this.x = -8;
    return this.theta;
  }

  freqResp(omega) {
    const a = ((this.M + this.m) * this.g) / (this.M * this.l);
    const b = 1 / (this.M * this.l);
    const den = -omega * omega - a;
    return { re: -b / den, im: 0 };
  }

  recommendedPid() {
    return { kp: 42, ki: 4, kd: 9.5, uMin: -18, uMax: 18 };
  }

  holdForce() {
    return -this.xHold * this.x - this.vHold * this.v;
  }

  trackSetpoint() {
    if (Math.abs(this.theta) > 0.04 || Math.abs(this.omega) > 0.55) return 0;
    const ref = -0.022 * this.x - 0.016 * this.v;
    return Math.max(-0.035, Math.min(0.035, ref));
  }
}

export const PLANT_CATALOG = [
  { id: 'msd', title: '质量-弹簧-阻尼', create: (opts) => new MassSpringDamper(opts) },
  { id: 'furnace', title: '滞后温控炉', create: (opts) => new DelayedFurnace(opts) },
  { id: 'motor', title: '直流电机', create: (opts) => new DcMotor(opts) },
  { id: 'pendulum', title: '小车倒立摆', create: (opts) => new CartPole(opts) },
];

export function createPlant(id, opts = {}) {
  const item = PLANT_CATALOG.find((p) => p.id === id) || PLANT_CATALOG[0];
  return item.create(opts);
}

export function firstOrderFreq(K, T, omega, tau = 0) {
  const den = 1 + (T * omega) * (T * omega);
  const gRe = K / den;
  const gIm = (-K * T * omega) / den;
  const phase = -omega * tau;
  const c = Math.cos(phase);
  const s = Math.sin(phase);
  return { re: gRe * c - gIm * s, im: gRe * s + gIm * c };
}

export function secondOrderFreq(m, c, k, omega) {
  const re = k - m * omega * omega;
  const im = c * omega;
  const den = re * re + im * im;
  return { re: re / den, im: -im / den };
}

export function magPhase(cpx) {
  const mag = Math.hypot(cpx.re, cpx.im);
  const phase = Math.atan2(cpx.im, cpx.re);
  return { mag, phase, magDb: 20 * Math.log10(Math.max(mag, 1e-18)), phaseDeg: (phase * 180) / Math.PI };
}
