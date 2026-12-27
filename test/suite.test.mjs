import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAB_SUITE, buildLabUrl, mapCtrlFilterFc, parseCtrlHandoff } from '../src/suite.js';
import { SensorLpf, bodeOpenLoop, makeClosedLoop, simulateLoop, stepMetrics } from '../src/ctrl.js';

test('LAB_SUITE 含 9 站且 ctrl 端口为 4189', () => {
  assert.equal(LAB_SUITE.length, 9);
  assert.equal(LAB_SUITE.find((item) => item.id === 'ruochu-ctrl').port, 4189);
});

test('buildLabUrl 生成 DSP 回跳地址', () => {
  const url = buildLabUrl('ruochu-dsp', { from: 'ctrl', fc: 4, type: 'lowpass', label: '反馈低通' }, { hostname: '127.0.0.1' });
  assert.equal(url, 'http://127.0.0.1:4190/?from=ctrl&fc=4&type=lowpass&label=%E5%8F%8D%E9%A6%88%E4%BD%8E%E9%80%9A');
});

test('parseCtrlHandoff 只接受 from=dsp，并把过高 filterFc 折到演示带宽', () => {
  assert.equal(parseCtrlHandoff('?from=lab&filterFc=8'), null);
  const ok = parseCtrlHandoff('?from=dsp&filterFc=6&filterOrder=31&filterType=lowpass&label=FIR');
  assert.equal(ok.filterFc, 6);
  assert.equal(ok.mapped, false);
  const high = parseCtrlHandoff('?from=dsp&filterFc=80&filterType=lowpass');
  assert.equal(high.mapped, true);
  assert.ok(high.filterFc >= 1 && high.filterFc <= 10);
  const mapped = mapCtrlFilterFc(80);
  assert.equal(mapped.mapped, true);
});

test('反馈低通默认关闭时不改变开环 Bode，开启后相位裕度下降', () => {
  const { plant, pid } = makeClosedLoop('msd');
  const base = bodeOpenLoop(plant, pid, { wMin: 0.2, wMax: 20, n: 120 });
  const off = new SensorLpf({ enabled: false, fc: 2 });
  const same = bodeOpenLoop(plant, pid, { wMin: 0.2, wMax: 20, n: 120, sensorLpf: off });
  assert.ok(Math.abs(base.pm - same.pm) < 1e-9);

  const heavy = new SensorLpf({ enabled: true, fc: 0.8, stages: 2 });
  const lagged = bodeOpenLoop(plant, pid, { wMin: 0.2, wMax: 20, n: 120, sensorLpf: heavy });
  assert.ok(lagged.pm < base.pm - 2, `开启重滤波后 PM 应从 ${base.pm} 下降，实测 ${lagged.pm}`);
});

test('反馈低通开启后阶跃超调不小于关闭状态', () => {
  const plain = makeClosedLoop('msd', { kp: 16, ki: 2, kd: 0.4, uMin: -40, uMax: 40 });
  const filtered = makeClosedLoop('msd', { kp: 16, ki: 2, kd: 0.4, uMin: -40, uMax: 40 });
  const a = simulateLoop({ plant: plain.plant, pid: plain.pid, duration: 8, dt: 0.004, setpoint: { amp: 1 } });
  const lpf = new SensorLpf({ enabled: true, fc: 0.7, stages: 2 });
  const b = simulateLoop({
    plant: filtered.plant,
    pid: filtered.pid,
    duration: 8,
    dt: 0.004,
    setpoint: { amp: 1 },
    sensorLpf: lpf,
  });
  const ma = stepMetrics(a.t, a.y, a.r);
  const mb = stepMetrics(b.t, b.y, b.r);
  assert.ok(mb.overshoot + 0.4 >= ma.overshoot, `滤波后超调 ${mb.overshoot} 应不低于未滤波 ${ma.overshoot}`);
});
