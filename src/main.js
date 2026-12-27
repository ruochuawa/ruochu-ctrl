import {
  DiscretePID,
  SensorLpf,
  bodeOpenLoop,
  setpointAt,
  stepMetrics,
  tunePlant,
} from './ctrl.js';
import { createPlant } from './plants.js';
import { drawBode, drawScope, drawStage, hitPendulum } from './renderer.js';
import {
  FROM_LABELS,
  buildLabUrl,
  mountSuiteSwitcher,
  parseCtrlHandoff,
  showHandoffBanner,
} from './suite.js';

const DT = 0.004;
const HIST = 900;

const state = {
  plantId: 'msd',
  plant: createPlant('msd'),
  pid: new DiscretePID(),
  running: true,
  spMode: 'step',
  amp: 1,
  t: 0,
  y: 0,
  lastU: 0,
  acc: 0,
  lastTs: 0,
  impulseFlash: 0,
  channels: { p: true, i: false, d: false },
  hist: emptyHist(),
  metricHist: emptyHist(),
  bode: null,
  lpf: new SensorLpf({ enabled: false, fc: 8, stages: 2 }),
};

function emptyHist() {
  return { t: [], r: [], y: [], u: [], p: [], i: [], d: [] };
}

function $(id) {
  return document.getElementById(id);
}

function applyRecommended(method = 'recommend') {
  const tuned = tunePlant(state.plant, method);
  state.pid.configure({
    kp: tuned.kp,
    ki: tuned.ki,
    kd: tuned.kd,
    uMin: state.plant.id === 'furnace' ? 0 : -tuned.uMax,
    uMax: tuned.uMax,
    polarity: state.plant.polarity,
  });
  $('sl-kp').value = String(tuned.kp);
  $('sl-ki').value = String(tuned.ki);
  $('sl-kd').value = String(tuned.kd);
  $('sl-umax').value = String(tuned.uMax);
  syncPidLabels();
}

function syncPidLabels() {
  $('val-kp').textContent = Number($('sl-kp').value).toFixed(2);
  $('val-ki').textContent = Number($('sl-ki').value).toFixed(2);
  $('val-kd').textContent = Number($('sl-kd').value).toFixed(2);
  $('val-umax').textContent = Number($('sl-umax').value).toFixed(1);
  $('val-amp').textContent = Number($('sl-amp').value).toFixed(2);
}

function readPidFromUi() {
  const umax = Number($('sl-umax').value);
  state.pid.configure({
    kp: Number($('sl-kp').value),
    ki: Number($('sl-ki').value),
    kd: Number($('sl-kd').value),
    uMax: umax,
    uMin: state.plant.id === 'furnace' ? 0 : -umax,
    polarity: state.plant.polarity,
  });
}

function plantParamHtml() {
  const id = state.plantId;
  if (id === 'msd') {
    return `
      <div class="sec-title">对象参数</div>
      <label class="field"><span>质量 m <strong id="val-m">1.00</strong></span><input id="sl-m" type="range" min="0.2" max="3" step="0.05" value="1" /></label>
      <label class="field"><span>阻尼 c <strong id="val-c">0.55</strong></span><input id="sl-c" type="range" min="0" max="3" step="0.05" value="0.55" /></label>
      <label class="field"><span>刚度 k <strong id="val-k">4.00</strong></span><input id="sl-k" type="range" min="0.5" max="12" step="0.1" value="4" /></label>`;
  }
  if (id === 'furnace') {
    return `
      <div class="sec-title">对象参数</div>
      <label class="field"><span>增益 K <strong id="val-K">1.40</strong></span><input id="sl-K" type="range" min="0.4" max="3" step="0.05" value="1.4" /></label>
      <label class="field"><span>时间常数 T <strong id="val-T">2.20</strong></span><input id="sl-T" type="range" min="0.4" max="6" step="0.05" value="2.2" /></label>
      <label class="field"><span>纯滞后 τ <strong id="val-tau">1.20</strong></span><input id="sl-tau" type="range" min="0" max="3" step="0.05" value="1.2" /></label>`;
  }
  if (id === 'motor') {
    return `
      <div class="sec-title">对象参数</div>
      <div class="chip-row">
        <button class="chip active" data-mode="speed" type="button">转速控制</button>
        <button class="chip" data-mode="angle" type="button">角度控制</button>
      </div>
      <label class="field"><span>电枢电阻 R <strong id="val-R">1.20</strong></span><input id="sl-R" type="range" min="0.3" max="4" step="0.05" value="1.2" /></label>
      <label class="field"><span>电枢电感 L <strong id="val-L">0.35</strong></span><input id="sl-L" type="range" min="0.05" max="1.2" step="0.01" value="0.35" /></label>
      <label class="field"><span>转动惯量 J <strong id="val-J">0.020</strong></span><input id="sl-J" type="range" min="0.005" max="0.08" step="0.001" value="0.02" /></label>`;
  }
  return `
    <div class="sec-title">对象参数</div>
    <div class="chip-row">
      <button class="chip active" data-dyn="nonlinear" type="button">非线性完整动力学</button>
      <button class="chip" data-dyn="linear" type="button">线性化模型</button>
    </div>
    <label class="field"><span>小车质量 M <strong id="val-M">1.00</strong></span><input id="sl-M" type="range" min="0.4" max="2.5" step="0.05" value="1" /></label>
    <label class="field"><span>摆杆质量 m <strong id="val-m">0.12</strong></span><input id="sl-m" type="range" min="0.04" max="0.4" step="0.01" value="0.12" /></label>
    <label class="field"><span>摆长 l <strong id="val-l">0.55</strong></span><input id="sl-l" type="range" min="0.25" max="1.1" step="0.01" value="0.55" /></label>`;
}

function bindPlantParams() {
  const box = $('plant-params');
  box.innerHTML = plantParamHtml();
  box.querySelectorAll('input[type="range"]').forEach((el) => {
    el.addEventListener('input', () => {
      const key = el.id.slice(3);
      const val = Number(el.value);
      const label = document.getElementById(`val-${key}`);
      if (label) label.textContent = key === 'J' ? val.toFixed(3) : val.toFixed(2);
      state.plant.setParam(key, val);
      refreshBode();
    });
  });
  box.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      box.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      state.plant.setParam('mode', btn.dataset.mode);
      applyRecommended('recommend');
      resetSim(false);
    });
  });
  box.querySelectorAll('[data-dyn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      box.querySelectorAll('[data-dyn]').forEach((b) => b.classList.toggle('active', b === btn));
      state.plant.setParam('linear', btn.dataset.dyn === 'linear');
    });
  });
}

function resetSim(keepPid = true) {
  const theta0 = state.plantId === 'pendulum' ? 0.12 : 0;
  state.plant.reset(theta0);
  if (state.plantId === 'pendulum') state.plant.theta = 0.12;
  state.pid.reset();
  state.lpf.reset();
  state.pid.polarity = state.plant.polarity;
  state.t = 0;
  state.y = state.plant.getOutput();
  state.lastU = 0;
  state.hist = emptyHist();
  state.metricHist = emptyHist();
  if (!keepPid) applyRecommended('recommend');
  refreshBode();
}

function switchPlant(id) {
  state.plantId = id;
  state.plant = createPlant(id);
  document.querySelectorAll('#plant-btns .chip').forEach((b) => {
    b.classList.toggle('active', b.dataset.plant === id);
  });
  $('scene-title').textContent = state.plant.name;
  bindPlantParams();
  applyRecommended('recommend');
  resetSim(true);
}

function pushSeries(h, r, y, cmd, limit) {
  h.t.push(state.t);
  h.r.push(r);
  h.y.push(y);
  h.u.push(cmd.u);
  h.p.push(cmd.p);
  h.i.push(cmd.i);
  h.d.push(cmd.d);
  if (limit && h.t.length > limit) {
    h.t.shift();
    h.r.shift();
    h.y.shift();
    h.u.shift();
    h.p.shift();
    h.i.shift();
    h.d.shift();
  }
}

function pushHist(r, y, cmd) {
  pushSeries(state.hist, r, y, cmd, HIST);
  if (state.metricHist.t.length < 4000) pushSeries(state.metricHist, r, y, cmd, 0);
}

function refreshBode() {
  try {
    state.bode = bodeOpenLoop(state.plant, state.pid, {
      wMin: 0.05,
      wMax: 60,
      n: 220,
      sensorLpf: state.lpf,
    });
    const gm = Number.isFinite(state.bode.gm) ? `${state.bode.gm.toFixed(2)} dB` : '∞';
    const pm = Number.isFinite(state.bode.pm) ? `${state.bode.pm.toFixed(1)}°` : '∞';
    const lpfNote = state.lpf.enabled ? ` · LPF ${state.lpf.fc.toFixed(1)} Hz` : '';
    $('bode-meta').textContent = `GM ${gm} · PM ${pm}${lpfNote}`;
  } catch {
    state.bode = null;
    $('bode-meta').textContent = '当前对象暂不能绘制开环 Bode 图';
  }
}

function updateMetrics() {
  const h = state.metricHist;
  if (h.t.length < 20 || (state.spMode !== 'step' && state.plantId !== 'pendulum')) {
    $('m-tr').textContent = '—';
    $('m-os').textContent = '—';
    $('m-ts').textContent = '—';
    $('m-ess').textContent = '—';
    return;
  }
  if (state.plantId === 'pendulum') {
    const zeros = h.y.map(() => 0);
    const m = stepMetrics(h.t, h.y.map((v) => -Math.abs(v)), zeros);
    $('m-tr').textContent = Number.isFinite(m.tr) ? `${m.tr.toFixed(2)} s` : '—';
    $('m-os').textContent = `${(Math.max(...h.y.map((v) => Math.abs(v))) * 180 / Math.PI).toFixed(1)}°`;
    let ts = h.t[h.t.length - 1] - h.t[0];
    for (let k = h.y.length - 1; k >= 0; k--) {
      if (Math.abs(h.y[k]) > 0.05) {
        ts = h.t[Math.min(k + 1, h.t.length - 1)] - h.t[0];
        break;
      }
      if (k === 0) ts = 0;
    }
    $('m-ts').textContent = `${ts.toFixed(2)} s`;
    $('m-ess').textContent = h.y[h.y.length - 1].toFixed(3);
    return;
  }
  const m = stepMetrics(h.t, h.y, h.r);
  $('m-tr').textContent = Number.isFinite(m.tr) ? `${m.tr.toFixed(2)} s` : '—';
  $('m-os').textContent = Number.isFinite(m.overshoot) ? `${m.overshoot.toFixed(1)}%` : '—';
  $('m-ts').textContent = Number.isFinite(m.ts) ? `${m.ts.toFixed(2)} s` : '—';
  $('m-ess').textContent = Number.isFinite(m.ess) ? m.ess.toFixed(3) : '—';
}

function stepSim(dt) {
  const r = typeof state.plant.trackSetpoint === 'function'
    ? state.plant.trackSetpoint()
    : setpointAt(state.spMode, state.t, { amp: state.amp });
  const yFb = state.lpf.step(state.y, dt);
  const cmd = state.pid.step(r, yFb, dt);
  let force = cmd.u;
  if (typeof state.plant.holdForce === 'function') force += state.plant.holdForce();
  if (state.plantId === 'motor' && state.t > 4.5) state.plant.setLoad(state.plant.loadStep);
  state.y = state.plant.step(force, dt);
  state.t += dt;
  state.lastU = cmd.u;
  pushHist(r, state.y, cmd);
}

function frame(ts) {
  if (!state.lastTs) state.lastTs = ts;
  const elapsed = Math.min(0.05, (ts - state.lastTs) / 1000);
  state.lastTs = ts;
  if (state.running) {
    state.acc += elapsed;
    while (state.acc >= DT) {
      stepSim(DT);
      state.acc -= DT;
    }
  }
  if (state.impulseFlash > 0) state.impulseFlash -= elapsed;
  drawStage($('stage'), state.plant, { impulseFlash: state.impulseFlash > 0 });
  drawScope($('scope'), state.hist, state.channels);
  drawBode($('bode'), state.bode);
  $('scene-live').textContent = `y = ${state.y.toFixed(3)} · u = ${state.lastU.toFixed(3)} · t = ${state.t.toFixed(2)} s`;
  updateMetrics();
  requestAnimationFrame(frame);
}

function bindUi() {
  $('btn-toggle').addEventListener('click', () => {
    state.running = !state.running;
    $('btn-toggle').textContent = state.running ? '暂停' : '继续';
  });
  $('btn-reset').addEventListener('click', () => resetSim(true));
  $('btn-pulse').addEventListener('click', () => {
    state.plant.applyPulse();
    if (state.plantId === 'motor') state.plant.setLoad(state.plant.loadStep);
    state.impulseFlash = 0.35;
  });
  $('btn-tune').addEventListener('click', () => {
    applyRecommended('recommend');
    refreshBode();
  });
  $('btn-zn').addEventListener('click', () => {
    applyRecommended('zn');
    refreshBode();
  });
  $('plant-btns').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-plant]');
    if (btn) switchPlant(btn.dataset.plant);
  });
  $('sp-btns').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-sp]');
    if (!btn) return;
    state.spMode = btn.dataset.sp;
    $('sp-btns').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    resetSim(true);
  });
  ['sl-kp', 'sl-ki', 'sl-kd', 'sl-umax', 'sl-amp'].forEach((id) => {
    $(id).addEventListener('input', () => {
      state.amp = Number($('sl-amp').value);
      readPidFromUi();
      syncPidLabels();
      refreshBode();
    });
  });
  $('btn-aw').addEventListener('click', () => {
    const on = !$('btn-aw').classList.contains('active');
    $('btn-aw').classList.toggle('active', on);
    if (on) $('btn-bc').classList.remove('active');
    state.pid.antiWindup = on ? 'clamp' : ($('btn-bc').classList.contains('active') ? 'backcalc' : 'off');
  });
  $('btn-bc').addEventListener('click', () => {
    const on = !$('btn-bc').classList.contains('active');
    $('btn-bc').classList.toggle('active', on);
    if (on) $('btn-aw').classList.remove('active');
    state.pid.antiWindup = on ? 'backcalc' : ($('btn-aw').classList.contains('active') ? 'clamp' : 'off');
  });
  $('btn-dmeas').addEventListener('click', () => {
    const on = !$('btn-dmeas').classList.contains('active');
    $('btn-dmeas').classList.toggle('active', on);
    state.pid.derivativeOn = on ? 'measurement' : 'error';
  });
  $('btn-lpf').addEventListener('click', () => {
    const on = !$('btn-lpf').classList.contains('active');
    $('btn-lpf').classList.toggle('active', on);
    state.pid.incompleteD = on;
  });
  document.querySelectorAll('[data-ch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ch = btn.dataset.ch;
      state.channels[ch] = !state.channels[ch];
      btn.classList.toggle('active', state.channels[ch]);
    });
  });
  $('btn-sensor-lpf').addEventListener('click', () => {
    state.lpf.configure({ enabled: !state.lpf.enabled });
    $('btn-sensor-lpf').classList.toggle('active', state.lpf.enabled);
    resetSim(true);
    refreshBode();
  });
  $('sl-lpf').addEventListener('input', () => {
    state.lpf.configure({ fc: Number($('sl-lpf').value) });
    $('val-lpf').textContent = `${state.lpf.fc.toFixed(1)} Hz`;
    state.lpf.reset();
    refreshBode();
  });
  $('btn-to-dsp').addEventListener('click', () => {
    window.location.href = buildLabUrl('ruochu-dsp', {
      from: 'ctrl',
      fc: Number(state.lpf.fc.toFixed(1)),
      type: 'lowpass',
      label: state.lpf.enabled ? `反馈低通 fc=${state.lpf.fc.toFixed(1)} Hz` : '控制环反馈通道',
    });
  });
  $('stage').addEventListener('pointerdown', (ev) => {
    const hit = hitPendulum($('stage'), state.plant, ev.clientX, ev.clientY);
    if (!hit) return;
    state.plant.applyImpulse(hit.domega);
    state.impulseFlash = 0.4;
  });
}

function applyHandoff() {
  const handoff = parseCtrlHandoff(window.location.search);
  if (!handoff) return;
  state.lpf.configure({ enabled: true, fc: handoff.filterFc, stages: Math.max(1, Math.min(3, Math.round(handoff.filterOrder / 16) || 2)) });
  $('btn-sensor-lpf').classList.add('active');
  $('sl-lpf').value = String(handoff.filterFc);
  $('val-lpf').textContent = `${handoff.filterFc.toFixed(1)} Hz`;
  state.spMode = 'step';
  $('sp-btns').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b.dataset.sp === 'step'));
  const src = FROM_LABELS.dsp;
  const mappedNote = handoff.mapped
    ? `原 filterFc = ${Number(handoff.originalFc).toFixed(1)} Hz，已折算为 ${handoff.filterFc.toFixed(1)} Hz`
    : `filterFc = ${handoff.filterFc.toFixed(1)} Hz`;
  showHandoffBanner(`🔗 已从 ${src} 导入：${handoff.label || handoff.filterType} ${mappedNote}`);
}

function boot() {
  bindUi();
  mountSuiteSwitcher(document.querySelector('.top-actions'), 'ruochu-ctrl');
  applyHandoff();
  switchPlant('msd');
  requestAnimationFrame(frame);
}

boot();
