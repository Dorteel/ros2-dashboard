import { $, $$, icon, esc, modal, dialog, pretty, api, task, toast, empty } from './ui.js';

export function edit(p) {
  modal(
    'Edit parameter',
    `
    <h3>${esc(p.name)}</h3><p>${esc(p.node)} · ${esc(p.type)}</p>
    <label>Value (JSON)<textarea id="value" rows="4">${pretty(p.value)}</textarea></label>
    <div class="row end"><button class="primary" id="set">Apply change</button></div>`,
  );
  const submit = $('#set');
  task(submit, async () => {
    await api('parameter', { node: p.node, name: p.name, value: JSON.parse($('#value').value) });
    if (submit.isConnected) dialog.close();
    toast('Parameter updated');
  });
}

export async function interaction(group, row) {
  const action = group === 'actions';
  const params = { group, name: row.name, kind: row.type };
  modal(
    row.name,
    `<p>${esc(row.type)} · ${esc(row.servers.join(', '))}</p>
    <label>${action ? 'Goal' : 'Request'} (JSON)<textarea rows="7" disabled id="payload"></textarea></label>
    <div class="row end"><button class="primary" id="send" disabled>${icon('send', 16)}
    ${action ? 'Send goal' : 'Call service'}</button></div><div id="response"></div>`,
  );
  const btn = $('#send'),
    field = $('#payload');
  try {
    const data = await api('interface', params);
    field.value = JSON.stringify(data, null, 2);
    btn.disabled = field.disabled = false;
  } catch (e) {
    if (btn.isConnected) $('#error').textContent = e.message;
    return;
  }
  task(btn, async () => {
    $('#response').innerHTML = '';
    const result = await api('interface', { ...params, data: JSON.parse(field.value) });
    if (!btn.isConnected) return;
    if (action) {
      dialog.close();
      toast('Goal accepted');
    } else $('#response').innerHTML = '<h3>Response</h3><pre>' + pretty(result) + '</pre>';
  });
}

export function goals(items) {
  const target = $('#goals');
  if (!target) return;
  const html = [...items]
    .reverse()
    .map(
      (g) => `
    <div class="panel job"><div class="row"><strong>${esc(g.name)}</strong>
    <span>${esc(g.status)}</span>${
      g.status === 'Running' ? `<button class="push" data-cancel="${g.id}">Cancel goal</button>` : ''
    }</div>
    <pre>${pretty(g.result || g.feedback || g.error || {})}</pre></div>`,
    )
    .join('');
  if (target.innerHTML === html) return;
  target.innerHTML = html;
  for (const btn of $$('[data-cancel]'))
    task(btn, async () => {
      await api('cancel', { id: btn.dataset.cancel });
      toast('Cancellation requested');
    });
}

export function launch() {
  modal(
    'Launch',
    `
    <div class="segments" id="modes">
      <button class="selected" data-mode="run">${icon('box', 16)} Node</button>
      <button data-mode="launch">${icon('layers', 16)} Launch file</button>
    </div>
    <label>Package<select id="package"></select></label>
    <label><span id="target-label">Executable</span><select id="target"></select></label>
    <label><span id="args-label">Node parameters</span>
      <textarea id="args" rows="3" placeholder="One name:=value per line (optional)"></textarea></label>
    <div class="row end"><button class="primary" id="start" disabled>${icon('play', 16)} Launch node</button></div>
    <h3>Processes</h3><div id="jobs"></div>`,
  );
  const pkg = $('#package'),
    target = $('#target'),
    start = $('#start'),
    jobs = $('#jobs');
  let catalog = [],
    mode = 'run';
  function targets() {
    target.replaceChildren(
      ...catalog
        .filter((t) => t.mode === mode && t.package === pkg.value)
        .map((t) => new Option(t.name, t.name)),
    );
    start.disabled = !target.value;
  }
  function packages() {
    const choices = [...new Set(catalog.filter((t) => t.mode === mode).map((t) => t.package))];
    pkg.replaceChildren(new Option('Choose a package…', ''), ...choices.map((p) => new Option(p, p)));
    targets();
  }
  pkg.onchange = targets;
  for (const btn of $$('[data-mode]'))
    btn.onclick = () => {
      if (mode === btn.dataset.mode) return;
      mode = btn.dataset.mode;
      $('#modes .selected').classList.remove('selected');
      btn.classList.add('selected');
      const run = mode === 'run';
      $('#target-label').textContent = run ? 'Executable' : 'Launch file';
      $('#args-label').textContent = run ? 'Node parameters' : 'Launch arguments';
      $('#args').value = '';
      start.innerHTML = icon('play', 16) + (run ? 'Launch node' : 'Launch file');
      packages();
    };
  api('catalog')
    .then((rows) => {
      catalog = rows;
      packages();
    })
    .catch((e) => {
      if (start.isConnected) $('#error').textContent = e.message;
    });
  task(start, async () => {
    const args = Object.create(null);
    for (const line of $('#args')
      .value.split('\n')
      .map((l) => l.trim())
      .filter(Boolean)) {
      const i = line.indexOf(':=');
      if (i < 1) throw Error('Use name:=value for each argument');
      args[line.slice(0, i)] = line.slice(i + 2);
    }
    await api('start', { mode, package: pkg.value, name: target.value, args });
    toast('Process started');
    if (jobs.isConnected) await refresh();
  });
  async function refresh() {
    const rows = await api('jobs');
    if (!jobs.isConnected) return;
    if (!rows.length) {
      jobs.innerHTML = empty('No processes launched from this dashboard.');
      return;
    }
    $('.empty', jobs)?.remove();
    for (const el of $$('.job', jobs)) if (!rows.some((j) => j.id === el.dataset.id)) el.remove();
    for (const j of [...rows].reverse()) {
      let el = $('[data-id="' + j.id + '"]', jobs);
      if (!el) {
        el = document.createElement('section');
        el.className = 'job panel';
        el.dataset.id = j.id;
        el.innerHTML = `<div class="row"><strong class="grow">${esc(j.package)} / ${esc(j.name)}</strong>
          <span></span><button>Stop</button></div><details><summary>Output</summary><pre></pre></details>`;
        jobs.prepend(el);
        task($('button', el), async () => {
          await api('stop', { id: j.id });
          await refresh();
        });
      }
      $('span', el).textContent =
        j.code === null ? (j.stopping ? 'Stopping' : 'Running') : 'Exit ' + j.code;
      $('button', el).hidden = j.code !== null;
      $('pre', el).textContent = j.logs.join('\n') || 'No output';
    }
  }
  async function watch() {
    if (!dialog.open || !jobs.isConnected) return;
    try {
      await refresh();
    } catch (e) {
      jobs.textContent = e.message;
    }
    setTimeout(watch, 900);
  }
  watch();
}
