export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
export const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
export const title = (word) => word[0].toUpperCase() + word.slice(1);
export const pretty = (obj) => esc(JSON.stringify(obj, null, 2));
export const empty = (text) => `<div class="empty">${esc(text)}</div>`;
export const button = (name, label, attrs = '') =>
  `<button class="icon" title="${label}" aria-label="${label}" ${attrs}>${icon(name, 17)}</button>`;

export async function api(route, args = {}) {
  const response = await fetch('/' + route, {
    method: 'POST',
    headers: { 'X-Dashboard': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || response.statusText);
  return result;
}

let timer;
export function toast(text) {
  $('#toast').textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => ($('#toast').textContent = ''), 3500);
}

export const dialog = $('dialog');
export function modal(name, html, wide = false) {
  if (dialog.open) dialog.close();
  $('#dialog-title').textContent = name;
  $('#modal').innerHTML = html;
  $('#error').textContent = '';
  dialog.classList.toggle('wide', wide);
  dialog.showModal();
}
$('#close').innerHTML = icon('x');
$('#close').onclick = () => dialog.close();
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) {
    const box = dialog.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      dialog.close();
  }
});

export function task(btn, fn) {
  btn.onclick = async () => {
    $('#error').textContent = '';
    btn.disabled = true;
    try {
      await fn();
    } catch (e) {
      if (dialog.open && btn.isConnected) $('#error').textContent = e.message;
      else toast(e.message);
    } finally {
      btn.disabled = false;
    }
  };
}

export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('ros2.' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key, val) {
  localStorage.setItem('ros2.' + key, JSON.stringify(val));
}
