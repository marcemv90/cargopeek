// "Files" tab: merged filesystem and per-layer changes.
import { el } from './dom.js';
import { formatSize } from './image.js';
import { createTree, applyLayer, computeSizes, findNode, search, formatMode } from './fs.js';
import { indexLayer, extractFile } from './layers.js';

const CONFIRM_ABOVE = 500e6;

export function createFilesView(ref, steps) {
  const owners = steps.filter((s) => s.layer);
  const total = owners.reduce((sum, s) => sum + s.layer.size, 0);
  const root = el('div');
  const abort = new AbortController();
  const state = { tree: null, changes: [], path: '', query: '', layer: null };
  let started = false;

  async function load() {
    started = true;
    const status = el('p', { class: 'muted' });
    const bar = el('progress', { max: total || 1, value: 0 });
    root.replaceChildren(status, bar);
    const received = new Array(owners.length).fill(0);
    const results = new Array(owners.length);
    let next = 0;
    let done = 0;
    const update = () => {
      bar.value = received.reduce((a, b) => a + b, 0);
      status.textContent = `Reading layers: ${done} of ${owners.length} (${formatSize(bar.value)} of ${formatSize(total)})`;
    };
    const work = async () => {
      while (next < owners.length) {
        const i = next++;
        const { layer } = owners[i];
        results[i] = await indexLayer(ref, layer, (n) => { received[i] = n; update(); }, abort.signal);
        received[i] = layer.size;
        done++;
        update();
      }
    };
    update();
    try {
      await Promise.all([work(), work(), work()]);
    } catch (err) {
      if (abort.signal.aborted) return;
      started = false;
      root.replaceChildren(el('p', { class: 'error' }, err.message), el('button', { onclick: load }, 'Retry'));
      return;
    }
    state.tree = createTree();
    state.changes = results.map((entries, i) => applyLayer(state.tree, entries, i));
    computeSizes(state.tree);
    render();
  }

  const badge = (index) => el('span', { class: 'badge', title: owners[index].args }, String(owners[index].number));

  async function preview(path, node) {
    const body = el('pre', {}, 'Loading...');
    const dialog = el('dialog', {},
      el('header', {}, el('strong', {}, `/${path}`), el('button', { onclick: () => dialog.close() }, 'Close')),
      body);
    const cancel = new AbortController();
    dialog.addEventListener('close', () => { cancel.abort(); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
    try {
      const result = await extractFile(ref, owners[node.layer].layer, path, cancel.signal);
      if (!result) body.textContent = 'File not found in layer.';
      else if (result.tooLarge) body.textContent = 'File is larger than 1 MB, preview not available.';
      else if (result.bytes.includes(0)) body.textContent = 'Binary file.';
      else body.textContent = new TextDecoder().decode(result.bytes);
    } catch (err) {
      body.textContent = err.message;
    }
  }

  function row(name, path, node) {
    const open = () => {
      if (node.type === 'dir') { state.path = path; state.query = ''; render(); }
      else if (node.type === 'file') preview(path, node);
    };
    const clickable = node.type === 'dir' || node.type === 'file';
    return el('tr', {},
      el('td', {}, el('span', { class: `icon ${node.type}` }),
        clickable ? el('button', { class: 'link', onclick: open }, name) : name,
        node.link ? el('span', { class: 'muted' }, ` -> ${node.link}`) : null),
      el('td', {}, badge(node.layer)),
      el('td', { class: 'cmd' }, `${owners[node.layer].op} ${owners[node.layer].args}`),
      el('td', { class: 'mono muted' }, formatMode(node.type, node.mode)),
      el('td', { class: 'num' }, formatSize(node.size)));
  }

  const table = (head, rows) => el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, head.map((h) => el('th', {}, h)))),
    el('tbody', {}, rows)));

  function treeTable() {
    let rows;
    if (state.query) {
      rows = search(state.tree, state.query).map(({ path, node }) => row(path, path, node));
    } else {
      const dir = findNode(state.tree, state.path) || state.tree;
      rows = [...dir.children]
        .sort(([a, x], [b, y]) => (y.type === 'dir') - (x.type === 'dir') || a.localeCompare(b))
        .map(([name, node]) => row(name, state.path ? `${state.path}/${name}` : name, node));
    }
    if (!rows.length) return el('p', { class: 'muted' }, 'Nothing here.');
    return table(['Name', 'Layer', 'Instruction', 'Mode', 'Size'], rows);
  }

  function changesTable() {
    const list = state.changes[state.layer];
    const shown = list.filter((c) => c.path.toLowerCase().includes(state.query.toLowerCase())).slice(0, 1000);
    return el('div', {},
      el('p', { class: 'muted' }, `${list.length} changes. Showing ${shown.length}.`),
      table(['Change', 'Path', 'Size'], shown.map((c) => el('tr', {},
        el('td', {}, el('span', { class: `tag ${c.change}` }, c.change)),
        el('td', { class: 'mono' }, `/${c.path}`),
        el('td', { class: 'num' }, c.change === 'deleted' ? '' : formatSize(c.size))))));
  }

  function render() {
    const content = el('div');
    const paint = () => content.replaceChildren(state.layer === null ? treeTable() : changesTable());
    const select = el('select', {
      'aria-label': 'Layer',
      onchange: (e) => { state.layer = e.target.value === '' ? null : Number(e.target.value); render(); },
    },
      el('option', { value: '' }, 'All layers'),
      owners.map((s, i) => el('option', { value: i, selected: state.layer === i }, `${s.number}. ${s.op} ${s.args.slice(0, 60)}`)));
    const find = el('input', {
      type: 'search', placeholder: 'Find file', value: state.query,
      oninput: (e) => { state.query = e.target.value; paint(); },
    });
    const parts = state.path.split('/').filter(Boolean);
    const crumbs = el('nav', { class: 'crumbs' },
      el('button', { class: 'link', onclick: () => { state.path = ''; render(); } }, 'root'),
      parts.map((part, i) => [' / ', el('button', { class: 'link', onclick: () => { state.path = parts.slice(0, i + 1).join('/'); render(); } }, part)]));
    paint();
    root.replaceChildren(el('div', { class: 'toolbar' }, select, find), state.layer === null ? crumbs : '', content);
  }

  return {
    node: root,
    show() {
      if (started) return;
      if (total <= CONFIRM_ABOVE) return load();
      root.replaceChildren(
        el('p', {}, `Browsing files needs to download ${formatSize(total)} of layers.`),
        el('button', { class: 'primary', onclick: load }, 'Load files'));
    },
    showLayer(index) {
      state.layer = index;
      state.query = '';
      if (state.tree) render();
    },
    dispose() { abort.abort(); },
  };
}
