import { $, $$, api, button, dialog, empty, esc, icon, modal, pretty, read, save } from './ui.js';

const viewers = {
  Image: ['camera', 'Camera'],
  CompressedImage: ['camera', 'Camera'],
  LaserScan: ['scan-line', 'Laser scan'],
  PointCloud2: ['boxes', 'Point cloud'],
  Imu: ['activity', 'IMU'],
  Range: ['radar', 'Range'],
  Temperature: ['thermometer', 'Temperature'],
  NavSatFix: ['satellite', 'GPS'],
  MagneticField: ['navigation', 'Magnetometer'],
  BatteryState: ['zap', 'Battery'],
  FluidPressure: ['wind', 'Pressure'],
};
const kind = (t) => t.type.split('/').pop();
const key = (t) => t.name + ' ' + t.type;
const pair = (t) => [t.name, t.type];
let storage,
  sensors = [],
  selected = [];
export function initFeeds(state) {
  sensors = state.topics.filter((t) => t.sensor);
  storage = 'feeds.' + state.domain + (state.demo ? '.demo' : '');
  const rank = ['Image', 'CompressedImage', 'LaserScan', 'Imu', 'PointCloud2'];
  const score = (t) =>
    (t.publishers.length ? 0 : 20) + (rank.includes(kind(t)) ? rank.indexOf(kind(t)) : 8);
  const preferred = [...sensors].sort((a, b) => score(a) - score(b));
  const distinct = preferred.filter((t, i) => preferred.findIndex((o) => kind(o) === kind(t)) === i);
  const defaults = [...new Set([...distinct, ...preferred])].slice(0, 3).map(key);
  selected = read(storage, defaults);
}
export function renderFeeds() {
  const active = selected.map((k) => sensors.find((t) => key(t) === k)).filter(Boolean);
  const target = $('#feeds');
  const signature = JSON.stringify(active.map(key));
  if (target.dataset.feeds === signature) return;
  target.dataset.feeds = signature;
  target.innerHTML = active.length
    ? active.map((t) => card(t)).join('')
    : empty(
        sensors.length
          ? 'Select sensor topics in Manage feeds.'
          : 'No sensors discovered. Use Launch to start a sensor driver on this domain.',
      );
  for (const [i, el] of $$('.feed', target).entries()) bind(el, active[i]);
}

export function manage() {
  modal(
    'Manage feeds',
    `<p>Choose up to 12 topics for the overview.</p>
    <div class="choices">${
      sensors
        .map(
          (t, i) => `<label class="choice">
      <input type="checkbox" value="${i}" ${selected.includes(key(t)) ? 'checked' : ''}>
      <span>${esc(t.name)}<small>${esc(t.type)}</small></span></label>`,
        )
        .join('') || empty('No sensor topics discovered.')
    }</div>
    <div class="row end"><button id="auto">Auto-select</button><button class="primary" id="apply">Apply</button></div>`,
  );
  const list = [...sensors];
  $('#auto').onclick = () => {
    localStorage.removeItem('ros2.' + storage);
    dialog.close();
  };
  $('#apply').onclick = () => {
    const keys = $$('.choice input:checked').map((el) => key(list[el.value]));
    if (keys.length > 12) {
      $('#error').textContent = 'Select up to 12 feeds.';
      return;
    }
    save(storage, keys);
    dialog.close();
  };
}

function card(t, large = false) {
  const type = t.type.startsWith('sensor_msgs/msg/') ? kind(t) : t.type;
  const [symbol, label] = viewers[type] || ['radio', type];
  const plot = ['LaserScan', 'PointCloud2'].includes(type);
  const imu = type === 'Imu';
  const image = ['Image', 'CompressedImage'].includes(type);
  const name = image && t.name.includes('front') ? 'Front camera' : label;
  return `<article class="panel feed">
    <div class="feed-head row">${icon(symbol, 21)}
      <div class="grow"><h3>${esc(name)}</h3><div class="path" title="${esc(t.name)}">${esc(t.name)}</div></div>
      ${large ? '' : button('maximize-2', 'Expand ' + esc(t.name), 'data-expand')}
    </div>
    <div class="viewport ${plot || image ? 'night' : ''}">
      ${image ? '<img alt="Camera frame" hidden>' : imu || plot ? '<canvas></canvas>' : '<pre></pre>'}
      ${imu ? '<div class="legend"><span>rad/s</span><b>X</b><b>Y</b><b>Z</b></div>' : ''}
      ${plot ? `<div class="zoom">${button('plus', 'Zoom in')}${button('minus', 'Zoom out')}</div>` : ''}
      <div class="waiting">Waiting for data…</div>
    </div>
    <div class="feed-foot row"><span>${esc(t.type.replace('/msg/', '/'))}</span><span class="rate push">— Hz</span></div>
  </article>`;
}

function bind(el, topic) {
  el.topic = pair(topic);
  el.zoom = 1;
  const expand = $('[data-expand]', el);
  if (expand) expand.onclick = () => inspect(topic);
  $$('.zoom button', el).forEach(
    (btn, i) =>
      (btn.onclick = () => {
        el.zoom = Math.min(20, Math.max(0.05, el.zoom * (i ? 0.75 : 4 / 3)));
        if (el.sample) paint(el, el.sample);
      }),
  );
}
export function inspect(topic) {
  modal(
    topic.name,
    card(topic, true) +
      `<details><summary>Topic details</summary>
    <pre>${pretty(topic)}</pre></details>`,
    true,
  );
  bind($('#modal .feed'), topic);
}

function paint(el, data) {
  const canvas = $('canvas', el);
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.font = '11px Inter, sans-serif';
  const style = getComputedStyle(el);
  const color = (key) => style.getPropertyValue('--' + key);
  function line(x, y, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  if (data.points) {
    const cx = w / 2,
      cy = h / 2,
      px = Math.min(w / 12, h / 7) * el.zoom;
    ctx.strokeStyle = '#273347';
    ctx.lineWidth = 0.8;
    const step = px * (px < 10 ? 5 : 1);
    for (let i = 0; i < cx; i += step) for (const x of [cx - i, cx + i]) line(x, 0, x, h);
    for (let i = 0; i < cy; i += step) for (const y of [cy - i, cy + i]) line(0, y, w, y);
    ctx.strokeStyle = '#46556b';
    ctx.setLineDash([3, 4]);
    for (let i = step; i < Math.hypot(cx, cy); i += step) {
      ctx.beginPath();
      ctx.arc(cx, cy, i, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = ctx.strokeStyle = color('points');
    ctx.lineWidth = 0.7;
    ctx.globalAlpha = 0.07;
    if (el.topic[1].endsWith('/LaserScan')) {
      data.points.forEach(([x, y], i) => {
        if (i % 4 === 0) line(cx, cy, cx + x * px, cy - y * px);
      });
    }
    ctx.globalAlpha = 0.94;
    for (const [x, y] of data.points) ctx.fillRect(cx + x * px - 1, cy - y * px - 1, 2.1, 2.1);
    ctx.globalAlpha = 1;
    ctx.translate(cx, cy);
    ctx.fillStyle = '#8276ff';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-8, -7);
    ctx.lineTo(-5, 0);
    ctx.lineTo(-8, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.translate(-cx, -cy);
    const scale = px > 90 ? 0.25 : px < 15 ? 5 : 1;
    ctx.fillStyle = 'white';
    line(16, h - 15, 16 + px * scale, h - 15);
    ctx.fillText(scale + ' m', 16, h - 22);
    return;
  }
  const history = data.history;
  if (!history.length) return;
  const left = 45,
    right = w - 20,
    top = 43,
    bottom = h - 29;
  const max = Math.max(1, ...history.flatMap((r) => r.slice(1).map(Math.abs)));
  const limit = Math.ceil(max * 2) / 2;
  const end = history.at(-1)[0];
  const yPos = (v) => (top + bottom) / 2 - ((v / limit) * (bottom - top)) / 2;
  ctx.fillStyle = color('muted');
  ctx.textAlign = 'right';
  ctx.strokeStyle = color('line');
  for (let i = -2; i <= 2; i++) {
    const v = (i * limit) / 2,
      y = yPos(v);
    line(left, y, right, y);
    ctx.fillText(+v.toFixed(2), left - 10, y + 4);
  }
  ctx.textAlign = 'center';
  for (let i = 0; i <= 5; i++) {
    const x = right - (i * (right - left)) / 5;
    line(x, top, x, bottom);
    ctx.fillText(i ? '-' + i + 's' : '0s', x, bottom + 19);
  }
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ['x', 'y', 'z'].forEach((k, i) => {
    ctx.strokeStyle = color(k);
    ctx.beginPath();
    for (const row of history) {
      if (row[0] < end - 5 || row[i + 1] == null) continue;
      ctx.lineTo(right + ((row[0] - end) / 5) * (right - left), yPos(row[i + 1]));
    }
    ctx.stroke();
  });
}

function update(el, data) {
  const note = $('.waiting', el),
    rate = $('.rate', el);
  note.textContent = data.error || (data.seq ? '' : 'Waiting for data…');
  const live = data.age < 2.5;
  rate.classList.toggle('live', live);
  rate.textContent = data.seq ? (live ? data.hz + ' Hz' : 'Stale') : '— Hz';
  if (!data.seq || data.error) return;
  el.sample = data;
  if (data.image) {
    const img = $('img', el);
    if (img.dataset.seq !== String(data.seq)) {
      img.hidden = false;
      img.src = 'data:image/jpeg;base64,' + data.image;
      img.dataset.seq = data.seq;
    }
  } else if ($('canvas', el)) paint(el, data);
  else $('pre', el).textContent = JSON.stringify(data.message, null, 2);
}
async function poll() {
  const feeds = $$(dialog.open ? 'dialog .feed' : 'main .feed').filter((el) => el.topic);
  try {
    if (feeds.length && !document.hidden) {
      const samples = await api('samples', { topics: feeds.map((el) => el.topic) });
      feeds.forEach((el, i) => {
        if (el.isConnected) update(el, samples[i]);
      });
    }
  } catch (e) {
    feeds.forEach((el) => update(el, { error: e.message }));
  }
  setTimeout(poll, feeds.length ? 120 : 350);
}
poll();
