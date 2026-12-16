import { el } from './dom.js';
import { parseRef, formatRef, DOCKER_HUB } from './ref.js';
import { apiUrl, apiFetch, getManifest, getJsonBlob } from './api.js';
import { buildSteps, pickPlatforms, platformName, formatSize } from './image.js';
import { createFilesView } from './files.js';

const EXAMPLES = ['nginx', 'python', 'node', 'postgres', 'redis', 'alpine', 'debian', 'ubuntu',
  'code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10'];

const main = document.querySelector('main');
let dispose = () => {};
let generation = 0;

const link = (ref, params = {}) => `#/image?${new URLSearchParams({ ref, ...params })}`;
const go = (value) => { const ref = parseRef(value); if (ref) location.hash = link(formatRef(ref)); };

function searchForm(value = '') {
  const input = el('input', { type: 'search', name: 'ref', value, placeholder: 'Image reference, e.g. nginx:latest or ghcr.io/org/app:1.0', 'aria-label': 'Image reference', autocomplete: 'off', spellcheck: 'false' });
  const results = el('ul', { class: 'results' });
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    // Suggestions come from Docker Hub only, for plain names.
    if (q.length < 3 || /[.:@]/.test(q)) return results.replaceChildren();
    timer = setTimeout(async () => {
      try {
        const body = await (await apiFetch(apiUrl('search', null, { q }))).json();
        if (input.value.trim() !== q) return;
        results.replaceChildren(...(body.results || []).map((r) => el('li', {},
          el('a', { href: link(r.repo_name) }, r.repo_name),
          el('span', { class: 'muted' }, r.short_description || ''))));
      } catch { results.replaceChildren(); }
    }, 300);
  });
  return el('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); go(input.value); } },
    input, el('button', { class: 'primary' }, 'Explore'), results);
}

function home() {
  main.replaceChildren(el('section', { class: 'hero' },
    el('h1', {}, 'Look inside any public image'),
    el('p', { class: 'muted' }, 'Layers, files and configuration, straight from the registry. Nothing to install.'),
    searchForm(),
    el('div', { class: 'examples' }, EXAMPLES.map((name) => el('a', { href: link(name) }, name)))));
}

function layersView(steps, openLayer) {
  const max = Math.max(1, ...steps.map((s) => s.layer?.size || 0));
  return el('ol', { class: 'layers' }, steps.map((s) => el('li', {},
    el('details', {},
      el('summary', {},
        el('span', { class: 'badge' }, String(s.number)),
        el('span', { class: `op ${s.op.toLowerCase()}` }, s.op),
        el('code', {}, s.args),
        el('span', { class: 'num muted' }, s.layer ? formatSize(s.layer.size) : ''),
        s.layer ? el('meter', { max, value: s.layer.size }) : el('span')),
      el('pre', {}, `${s.op} ${s.args}`),
      s.layer ? el('p', { class: 'mono muted' }, s.layer.digest) : null,
      s.layer ? el('button', { onclick: () => openLayer(s.layer.index) }, 'View files changed') : null))));
}

function configView(config) {
  const c = config.config || {};
  const list = (items) => (items?.length ? el('ul', {}, items.map((i) => el('li', { class: 'mono' }, i))) : '-');
  const rows = [
    ['Entrypoint', el('code', {}, c.Entrypoint ? JSON.stringify(c.Entrypoint) : '-')],
    ['Command', el('code', {}, c.Cmd ? JSON.stringify(c.Cmd) : '-')],
    ['Working directory', c.WorkingDir || '/'],
    ['User', c.User || 'root (not set)'],
    ['Exposed ports', list(Object.keys(c.ExposedPorts || {}))],
    ['Volumes', list(Object.keys(c.Volumes || {}))],
    ['Environment', list(c.Env)],
    ['Labels', list(Object.entries(c.Labels || {}).map(([k, v]) => `${k}=${v}`))],
  ];
  return el('dl', {}, rows.map(([name, value]) => [el('dt', {}, name), el('dd', {}, value)]));
}

function tagsView(ref) {
  const list = el('ul', { class: 'tags' });
  const message = el('p', { class: 'muted' });
  const more = el('button', { hidden: true }, 'Load more');
  let last = null;
  let started = false;
  async function load() {
    started = true;
    more.hidden = true;
    message.textContent = 'Loading tags...';
    try {
      const res = await apiFetch(apiUrl('tags', ref, last ? { last } : {}));
      const tags = (await res.json()).tags || [];
      list.append(...tags.map((tag) => el('li', {}, el('a', { href: link(formatRef({ ...ref, tag, digest: null })) }, tag))));
      last = tags.at(-1) || null;
      more.hidden = !(res.headers.get('link') && last);
      message.textContent = list.children.length ? '' : 'No tags.';
    } catch (err) {
      message.textContent = err.message;
      started = false;
    }
  }
  more.addEventListener('click', load);
  return { node: el('div', {}, list, message, more), show() { if (!started) load(); } };
}

async function imagePage(params, current) {
  const ref = parseRef(params.get('ref') || '');
  if (!ref) return home();
  const loading = el('p', { class: 'muted' }, `Loading ${formatRef(ref)}...`);
  main.replaceChildren(searchForm(formatRef(ref)), loading);
  try {
    let { body: manifest, digest } = await getManifest(ref, ref.digest || ref.tag);
    let platforms = [];
    let platform = null;
    if (manifest.manifests) {
      platforms = pickPlatforms(manifest);
      platform = platforms.find((m) => platformName(m.platform) === params.get('platform'))
        || platforms.find((m) => platformName(m.platform) === 'linux/amd64') || platforms[0];
      if (!platform) throw new Error('No runnable platform in this image');
      ({ body: manifest, digest } = await getManifest(ref, platform.digest));
    }
    if (!manifest.config || !manifest.layers) throw new Error('Unsupported manifest format');
    const config = await getJsonBlob(ref, manifest.config.digest);
    if (current !== generation) return;

    const steps = buildSteps(manifest, config);
    const files = createFilesView(ref, steps);
    const tags = tagsView(ref);
    dispose = () => files.dispose();

    const panels = {};
    const tabs = {};
    const select = (name) => {
      for (const key of Object.keys(panels)) {
        panels[key].hidden = key !== name;
        tabs[key].setAttribute('aria-selected', String(key === name));
      }
      if (name === 'files') files.show();
      if (name === 'tags') tags.show();
    };
    const openLayer = (index) => { files.showLayer(index); select('files'); };
    const views = { layers: layersView(steps, openLayer), files: files.node, config: configView(config), tags: tags.node };
    for (const [name, view] of Object.entries(views)) {
      panels[name] = el('section', { role: 'tabpanel' }, view);
      tabs[name] = el('button', { role: 'tab', onclick: () => select(name) }, name[0].toUpperCase() + name.slice(1));
    }

    const size = manifest.layers.reduce((sum, l) => sum + l.size, 0);
    const picker = platforms.length > 1 ? el('select', {
      'aria-label': 'Platform',
      onchange: (e) => { location.hash = link(formatRef(ref), { platform: e.target.value }); },
    }, platforms.map((m) => el('option', { selected: m === platform }, platformName(m.platform)))) : null;

    loading.replaceWith(
      el('header', { class: 'image' },
        el('h2', {}, `${ref.registry === DOCKER_HUB ? '' : `${ref.registry}/`}${ref.repo}`),
        el('p', { class: 'meta muted' },
          el('span', {}, ref.tag || 'by digest'),
          el('span', { class: 'mono', title: digest || '' }, (digest || '').slice(7, 19)),
          el('span', {}, `${formatSize(size)} compressed`),
          el('span', {}, `${manifest.layers.length} layers`),
          el('span', {}, config.created ? new Date(config.created).toLocaleDateString() : ''),
          picker || el('span', {}, `${config.os}/${config.architecture}`)),
        el('code', { class: 'pull' }, `docker pull ${formatRef(ref)}`)),
      el('div', { role: 'tablist' }, Object.values(tabs)),
      ...Object.values(panels));
    select('layers');
  } catch (err) {
    if (current === generation) loading.replaceWith(el('p', { class: 'error' }, err.message));
  }
}

function route() {
  dispose();
  dispose = () => {};
  generation++;
  const [path, query] = location.hash.split(/\?(.*)/s);
  if (path === '#/image') imagePage(new URLSearchParams(query), generation);
  else home();
}

window.addEventListener('hashchange', route);
route();
