import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DiscretePID,
  bodeOpenLoop,
  makeClosedLoop,
  simulateLoop,
  stepMetrics,
} from '../src/ctrl.js';
import {
  CartPole,
  DelayedFurnace,
  MassSpringDamper,
  firstOrderFreq,
  magPhase,
  secondOrderFreq,
} from '../src/plants.js';

test('纯比例控制存在稳态误差，加入积分后收敛到接近 0', () => {
  const pOnly = makeClosedLoop('msd', { kp: 6, ki: 0, kd: 0, uMin: -30, uMax: 30 });
  const histP = simulateLoop({
    plant: pOnly.plant,
    pid: pOnly.pid,
    duration: 12,
    dt: 0.004,
    setpoint: { amp: 1 },
  });
  const mP = stepMetrics(histP.t, histP.y, histP.r);
  assert.ok(Math.abs(mP.ess) > 0.08, `纯比例稳态误差应明显非零，实测 ${mP.ess}`);

  const pi = makeClosedLoop('msd', { kp: 6, ki: 4.5, kd: 0.4, uMin: -30, uMax: 30 });
  const histI = simulateLoop({
    plant: pi.plant,
    pid: pi.pid,
    duration: 14,
    dt: 0.004,
    setpoint: { amp: 1 },
  });
  const mI = stepMetrics(histI.t, histI.y, histI.r);
  assert.ok(Math.abs(mI.ess) < 0.02, `加入积分后稳态误差应接近 0，实测 ${mI.ess}`);
});

test('增大微分增益可显著降低二阶系统阶跃超调量', () => {
  const lowD = makeClosedLoop('msd', { kp: 16, ki: 2, kd: 0.15, uMin: -40, uMax: 40 });
  const highD = makeClosedLoop('msd', { kp: 16, ki: 2, kd: 5.5, uMin: -40, uMax: 40 });
  const a = simulateLoop({ plant: lowD.plant, pid: lowD.pid, duration: 8, dt: 0.004, setpoint: { amp: 1 } });
  const b = simulateLoop({ plant: highD.plant, pid: highD.pid, duration: 8, dt: 0.004, setpoint: { amp: 1 } });
  const ma = stepMetrics(a.t, a.y, a.r);
  const mb = stepMetrics(b.t, b.y, b.r);
  assert.ok(ma.overshoot > 12, `低阻尼微分应出现明显超调，实测 ${ma.overshoot}`);
  assert.ok(
    mb.overshoot < ma.overshoot * 0.55,
    `增大 Kd 后超调应从 ${ma.overshoot} 明显下降，实测 ${mb.overshoot}`,
  );
});

test('执行器饱和时开启 Anti-Windup 可减小超调与恢复时间', () => {
  const plantOff = new DelayedFurnace({ K: 1.5, T: 1.6, tau: 0.15, uMin: 0, uMax: 1.15 });
  const plantOn = new DelayedFurnace({ K: 1.5, T: 1.6, tau: 0.15, uMin: 0, uMax: 1.15 });
  const pidOff = new DiscretePID({
    kp: 3.2,
    ki: 4.8,
    kd: 0,
    uMin: 0,
    uMax: 1.15,
    antiWindup: 'off',
    incompleteD: false,
    derivativeOn: 'error',
  });
  const pidOn = new DiscretePID({
    kp: 3.2,
    ki: 4.8,
    kd: 0,
    uMin: 0,
    uMax: 1.15,
    antiWindup: 'clamp',
    incompleteD: false,
    derivativeOn: 'error',
  });
  const off = simulateLoop({ plant: plantOff, pid: pidOff, duration: 16, dt: 0.004, setpoint: { amp: 1 } });
  const on = simulateLoop({ plant: plantOn, pid: pidOn, duration: 16, dt: 0.004, setpoint: { amp: 1 } });
  const mOff = stepMetrics(off.t, off.y, off.r);
  const mOn = stepMetrics(on.t, on.y, on.r);
  assert.ok(mOff.overshoot > 8, `关闭抗饱和时应出现明显超调，实测 ${mOff.overshoot}`);
  assert.ok(mOn.overshoot < mOff.overshoot * 0.7, `抗饱和应降低超调：关 ${mOff.overshoot} / 开 ${mOn.overshoot}`);
  assert.ok(mOn.ts < mOff.ts * 0.85, `抗饱和应缩短调节时间：关 ${mOff.ts} / 开 ${mOn.ts}`);
});

test('温控对象纯滞后 τ 准确推迟响应起始时刻', () => {
  const tau = 1.2;
  const dt = 0.004;
  const plant = new DelayedFurnace({ K: 1.2, T: 1.8, tau, uMin: 0, uMax: 10 });
  plant.reset();
  let tStart = null;
  const steps = Math.round(4 / dt);
  for (let k = 1; k <= steps; k++) {
    const y = plant.step(3, dt);
    if (tStart == null && Math.abs(y) > 0.01) tStart = k * dt;
  }
  assert.ok(tStart != null, '滞后结束后应出现温升');
  assert.ok(Math.abs(tStart - tau) < 0.03, `响应起始 ${tStart} 应接近 τ=${tau}`);

  const early = [];
  const plant2 = new DelayedFurnace({ K: 1.2, T: 1.8, tau, uMin: 0, uMax: 10 });
  plant2.reset();
  for (let k = 1; k <= Math.round((tau - 0.05) / dt); k++) early.push(plant2.step(3, dt));
  assert.ok(early.every((v) => Math.abs(v) < 1e-9), '纯滞后期间输出应保持为 0');
});

test('倒立摆在推荐参数下受扰后 3 秒内回到竖直位置', () => {
  const plant = new CartPole({ theta0: 0.16, linear: false });
  const rec = plant.recommendedPid();
  const pid = new DiscretePID({ ...rec, polarity: plant.polarity, antiWindup: 'clamp' });
  const hist = simulateLoop({
    plant,
    pid,
    duration: 3,
    dt: 0.002,
    setpoint: { amp: 0 },
    theta0: 0.16,
    pulseAt: 0.4,
    pulse: 1.1,
  });
  const thetaEnd = hist.y[hist.y.length - 1];
  assert.ok(Math.abs(thetaEnd) < 0.05, `3 秒后 |θ| 应小于 0.05 rad，实测 ${thetaEnd}`);
  const late = hist.y.slice(Math.floor(hist.y.length * 0.75));
  const maxLate = late.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(maxLate < 0.08, `后段摆角应已收敛，最大 |θ|=${maxLate}`);
});

test('Bode 图在已知一阶与二阶传递函数上与解析解误差小于 1e-3', () => {
  const omegas = [0.2, 0.5, 1, 2, 5, 10];
  for (const w of omegas) {
    const g1 = firstOrderFreq(1.4, 2.2, w, 0);
    const a1 = magPhase(g1);
    const mag1 = 1.4 / Math.sqrt(1 + (2.2 * w) ** 2);
    const ph1 = -Math.atan(2.2 * w);
    assert.ok(Math.abs(a1.mag - mag1) < 1e-3, `一阶幅值 ω=${w}`);
    assert.ok(Math.abs(a1.phase - ph1) < 1e-3, `一阶相位 ω=${w}`);

    const g2 = secondOrderFreq(1, 0.55, 4, w);
    const a2 = magPhase(g2);
    const re = 4 - w * w;
    const im = 0.55 * w;
    const mag2 = 1 / Math.hypot(re, im);
    const ph2 = Math.atan2(-im, re);
    assert.ok(Math.abs(a2.mag - mag2) < 1e-3, `二阶幅值 ω=${w}`);
    assert.ok(Math.abs(a2.phase - ph2) < 1e-3, `二阶相位 ω=${w}`);
  }

  const plant = new MassSpringDamper({ m: 1, c: 0.55, k: 4 });
  const pid = new DiscretePID({ kp: 1, ki: 0, kd: 0, incompleteD: false, Tf: 0 });
  const bode = bodeOpenLoop(plant, pid, { wMin: 0.2, wMax: 10, n: 80 });
  for (let i = 0; i < bode.omega.length; i++) {
    const g = secondOrderFreq(1, 0.55, 4, bode.omega[i]);
    const analytic = magPhase(g);
    assert.ok(Math.abs(bode.magDb[i] - analytic.magDb) < 1e-3, `开环幅频应回到对象解析解`);
    const phaseErr = Math.abs(bode.phaseDeg[i] - analytic.phaseDeg);
    assert.ok(phaseErr < 1e-3 || Math.abs(phaseErr - 360) < 1e-3, `开环相频应回到对象解析解`);
  }
});

test('RK4 积分一步后质量-弹簧能量变化与解析阻尼一致', () => {
  const plant = new MassSpringDamper({ m: 1, c: 0, k: 9 });
  plant.x = 1;
  plant.v = 0;
  const dt = 0.001;
  for (let i = 0; i < 2000; i++) plant.step(0, dt);
  assert.ok(Math.abs(plant.x - Math.cos(6)) < 2e-3, `无阻尼自由振动应接近 cos(3t)，实测 ${plant.x}`);
});
