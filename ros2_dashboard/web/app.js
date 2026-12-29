import { $, $$, icon, esc, modal, dialog, pretty, api, empty, button, title } from './ui.js';
import { initFeeds, manage, inspect } from './feeds.js';
import { edit, interaction, goals, launch } from './controls.js';
import './theme.js';

const sections = {
  nodes: 'boxes',
  topics: 'radio',
  services: 'workflow',
  actions: 'zap',
  parameters: 'sliders-horizontal',
  sensors: 'radar',
};
const tabs = ['overview', ...Object.keys(sections).slice(0, -1)];
let state,
  page,
  sensorsOnly,
  paused = false,
  logLevel = 0;
$('nav').innerHTML = tabs
  .map((t) => `<a href="#${t}">${icon(sections[t] || 'layout-dashboard', 17)}${title(t)}</a>`)
  .join('');
$('#launch').onclick = launch;
$('#page').innerHTML = empty('Connecting to ROS 2…');

function navigate() {
  const name = location.hash.slice(1);
  sensorsOnly = name === 'sensors';
  page = sensorsOnly ? 'topics' : tabs.includes(name) ? name : 'overview';
  for (const a of $$('nav a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('h1').textContent = title(page);
  if (!state) return;
  if (page === 'overview') overview();
  else browser();
  update();
}
window.addEventListener('hashchange', navigate);
navigate();

function overview() {
  paused = false;
  $('#page').innerHTML = `
    <div class="summary">${Object.entries(sections)
      .map(
        ([k, symbol]) => `
      <a class="panel metric" href="#${k}" style="--tone:var(--${k})">
        <span class="tile">${icon(symbol, 21)}</span>
        <div><div>${title(k)}</div><strong id="count-${k}">–</strong></div>
        ${icon('arrow-up-right', 16)}</a>`,
      )
      .join('')}</div>
    <div id="sensor-heading" class="row section-heading" hidden><h2>Sensor feeds</h2>
      <button id="manage" class="push">${icon('settings-2', 16)} Manage feeds</button></div>
    <section id="feeds"></section>
    <section class="panel log-panel" hidden>
      <div class="row log-heading"><h2>ROS logs</h2>
      <select class="push" id="level" aria-label="Log level">
        <option value="0">All levels</option><option value="10">Debug</option>
        <option value="20">Info</option><option value="30">Warn</option>
        <option value="40">Error</option><option value="50">Fatal</option>
      </select>
      ${button('pause', 'Pause logs', 'id="pause"')}${button('maximize-2', 'Expand logs', 'id="expand-logs"')}
      </div>
      <div id="logs" class="logs"></div>
    </section>`;
  $('#manage').onclick = manage;
  $('#pause').onclick = (e) => {
    paused = !paused;
    const btn = e.currentTarget;
    btn.innerHTML = icon(paused ? 'play' : 'pause', 16);
    btn.title = paused ? 'Resume logs' : 'Pause logs';
    btn.setAttribute('aria-label', btn.title);
    renderLogs();
  };
  $('#level').value = logLevel;
  $('#level').onchange = (e) => {
    logLevel = Number(e.target.value);
    renderLogs(true);
  };
  $('#expand-logs').onclick = () =>
    modal('ROS logs', `<div class="logs" id="full-logs">${$('#logs').innerHTML}</div>`, true);
}

const localTime = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
});
function renderLogs(force = false) {
  $('.log-panel').hidden = !state.logs.length;
  if (paused && !force) return;
  const levels = { 10: 'Debug', 20: 'Info', 30: 'Warn', 40: 'Error', 50: 'Fatal' };
  const rows = state.logs.filter((r) => !logLevel || r.level === logLevel).reverse();
  const html =
    rows
      .map(
        (r) => `
    <div class="log-row"><time>${localTime.format(r.time * 1000)}</time>
    <span class="level l${r.level}">${levels[r.level] || 'Log'}</span>
    <code>/${esc(r.node)}</code><span>${esc(r.message)}</span></div>`,
      )
      .join('') || empty('No matching log messages.');
  for (const el of $$('.logs')) if (el.innerHTML !== html) el.innerHTML = html;
}

const columns = {
  nodes: ['Node', 'Namespace', 'Publishers', 'Subscribers', 'Services'],
  topics: ['Topic', 'Type', 'Publishers', 'Subscribers'],
  services: ['Service', 'Type', 'Servers'],
  actions: ['Action', 'Type', 'Servers'],
  parameters: ['Parameter', 'Node', 'Type', 'Value'],
};
function browser() {
  $('#page').innerHTML = `
    <section class="panel">
      <div class="row filters">
        <label class="search">${icon('search', 17)}
        <input type="search" aria-label="Search ${page}" placeholder="Search ${page}…"></label>
        ${
          page === 'topics'
            ? `<div class="segments"><a href="#topics" class="${sensorsOnly ? '' : 'selected'}">All topics</a>
        <a href="#sensors" class="${sensorsOnly ? 'selected' : ''}">${icon('radar', 16)} Sensors</a></div>`
            : ''
        }
        ${sensorsOnly ? '<button id="manage" hidden>Manage feeds</button>' : ''}
        <span id="results" class="push"></span>
      </div>
      <div class="table-wrap"><table><thead><tr>
        ${columns[page].map((c) => `<th>${c}</th>`).join('')}<th></th>
      </tr></thead><tbody></tbody></table></div>
    </section><div id="goals"></div>`;
  if (sensorsOnly) $('#manage').onclick = manage;
  $('input[type=search]').oninput = renderRows;
}
function renderRows() {
  const q = $('input[type=search]').value.toLowerCase();
  const items = (page === 'topics' ? publishedTopics() : state[page]).filter(
    (t) => (!sensorsOnly || t.sensor) && JSON.stringify(Object.values(t)).toLowerCase().includes(q),
  );
  $('#results').textContent = items.length + ' ' + (sensorsOnly ? 'sensor topics' : page);
  const html =
    items
      .map((t, i) => {
        let cells, label;
        if (page === 'nodes') {
          cells = [t.name, t.namespace, t.publishers, t.subscribers, t.services];
          label = 'Details';
        }
        if (page === 'topics') {
          cells = [t.name, t.type, t.publishers.length, t.subscribers.length];
          label = 'View';
        }
        if (page === 'parameters') {
          cells = [t.name, t.node, t.type, JSON.stringify(t.value)];
          label = 'Edit';
        }
        if (page === 'actions' || page === 'services') {
          cells = [t.name, t.type, t.servers.join(', ')];
          label = page === 'actions' ? 'Send goal' : 'Call';
        }
        return `<tr data-row="${i}">${cells.map((c) => `<td>${esc(c)}</td>`).join('')}
      <td><button class="link">${label}${icon('chevron-right', 15)}</button></td></tr>`;
      })
      .join('') ||
    (page === 'topics' && !q
      ? ''
      : '<tr><td colspan="6">' + empty('No matching ' + page + '.') + '</td></tr>');
  const body = $('tbody');
  if (body.innerHTML !== html) body.innerHTML = html;
  body.onclick = (e) => {
    const row = e.target.closest('[data-row]');
    if (!row) return;
    const t = items[row.dataset.row];
    if (page === 'topics') inspect(t);
    else if (page === 'parameters') edit(t);
    else if (page === 'nodes') {
      const topics = (role) => state.topics.filter((r) => r[role].includes(t.name)).map((r) => r.name);
      const servers = (k) => state[k].filter((r) => r.servers.includes(t.name)).map((r) => r.name);
      modal(
        t.name,
        `<pre>${pretty({
          ...t,
          publishers: topics('publishers'),
          subscribers: topics('subscribers'),
          services: servers('services'),
          actions: servers('actions'),
        })}</pre>`,
      );
    } else interaction(page, t);
  };
  if (page === 'actions') goals(state.goals);
}

// Keep subscriber-only endpoints in node details, but omit them from topic views.
function publishedTopics() {
  return state.topics.filter((topic) => topic.publishers.length > 0);
}

function update() {
  const errors = state.nodes.filter((n) => n.parameter_error);
  $('#warning').textContent =
    state.error ||
    (page === 'parameters' && errors.length
      ? 'Could not load parameters for ' + errors.map((n) => n.name).join(', ')
      : '');
  $('#status').innerHTML =
    `<span class="connected ${state.error ? 'bad' : ''}">${state.error ? 'Discovery error' : 'Connected'}</span>
    <span>${state.demo ? 'Demo · ' : ''}ROS 2 ${esc(state.distro)}</span>
    <span>Domain ${state.domain}</span>`;
  $('#launch').innerHTML =
    icon('play', 16) + 'Launch' + (state.running ? ' (' + state.running + ')' : '');
  const topics = publishedTopics();
  const sensors = topics.filter((t) => t.sensor);
  initFeeds(state, sensors);
  if (sensorsOnly) $('#manage').hidden = !sensors.length;
  if (page !== 'overview') return renderRows();
  const counts = { ...state, topics, sensors };
  for (const k of Object.keys(sections)) $('#count-' + k).textContent = counts[k].length;
  renderLogs();
}
dialog.addEventListener('close', () => {
  if (state && page === 'overview') update();
});
async function sync() {
  try {
    const next = await api('state');
    const first = !state;
    state = next;
    if (first) navigate();
    else update();
  } catch (e) {
    $('#status').innerHTML = '<span class="connected bad">Disconnected</span>';
    $('#warning').textContent = e.message + ' · Retrying…';
  }
  setTimeout(sync, 1300);
}
sync();
