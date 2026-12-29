import { $, $$, icon, modal, read, save, title } from './ui.js';

const defaults = {
  accent: '#6254e7',
  nodes: '#6358e8',
  topics: '#2080e9',
  services: '#099b83',
  actions: '#e68918',
  parameters: '#b152dc',
  sensors: '#eb5779',
  x: '#6458ed',
  y: '#0aad9b',
  z: '#f19828',
  points: '#4ce9db',
};
const light = {
  background: '#f6f7fb',
  surface: '#ffffff',
  text: '#171b2e',
  muted: '#687287',
  line: '#e3e6ee',
};
const dark = {
  background: '#10131c',
  surface: '#1b2030',
  text: '#f2f4ff',
  muted: '#abb6ce',
  line: '#333a50',
};
const colors = read('theme', { ...defaults, ...light });
function apply() {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(colors)) root.style.setProperty('--' + k, v);
  const rgb = colors.accent.match(/[0-9a-f]{2}/gi).map((s) => parseInt(s, 16));
  root.style.setProperty(
    '--on-accent',
    rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 158 ? '#15192a' : 'white',
  );
  save('theme', colors);
}
apply();
$('#theme').innerHTML = icon('palette', 20);
$('#theme').onclick = () => {
  function group(label, keys) {
    return `<h3>${label}</h3><div class="swatches">${keys
      .map(
        (k) => `<label><input type="color" data-color="${k}" value="${colors[k]}">${title(k)}</label>`,
      )
      .join('')}</div>`;
  }
  modal(
    'Customize colors',
    `
    <div class="row"><button id="light">${icon('sun')} Light</button><button id="dark">${icon('moon')} Dark</button>
    <button id="reset" class="link push">${icon('rotate-ccw', 15)} Reset</button></div>
    ${group('Interface', ['accent', ...Object.keys(light)])}
    ${group('Overview', Object.keys(defaults).slice(1, 7))}
    ${group('Sensor plots', ['x', 'y', 'z', 'points'])}
    <p>Changes are saved in this browser.</p>`,
  );
  for (const input of $$('[data-color]'))
    input.oninput = () => {
      colors[input.dataset.color] = input.value;
      apply();
    };
  function preset(values) {
    Object.assign(colors, values);
    apply();
    for (const input of $$('[data-color]')) input.value = colors[input.dataset.color];
  }
  $('#light').onclick = () => preset({ ...light, accent: defaults.accent });
  $('#dark').onclick = () => preset({ ...dark, accent: '#a197ff' });
  $('#reset').onclick = () => preset({ ...defaults, ...light });
};
