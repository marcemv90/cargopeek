// Pure helpers to turn manifests and config into what the UI shows.
export function pickPlatforms(index) {
  return (index.manifests || []).filter((m) => m.platform && m.platform.os !== 'unknown');
}

export const platformName = (p) => [p.os, p.architecture, p.variant].filter(Boolean).join('/');

export function cleanCommand(createdBy = '') {
  let text = createdBy.replace(/\s*# buildkit\s*$/, '').trim();
  const nop = text.match(/^\/bin\/sh -c #\(nop\)\s+([\s\S]*)$/);
  if (nop) text = nop[1];
  else if (text.startsWith('/bin/sh -c ')) text = `RUN ${text.slice(11)}`;
  // BuildKit: "RUN |2 A=1 B=2 /bin/sh -c cmd"
  text = text.replace(/^RUN (?:\|\d+ [\s\S]*?)?\/bin\/sh -c /, 'RUN ');
  const match = text.match(/^([A-Z]+)\s+([\s\S]*)$/);
  return match ? { op: match[1], args: match[2] } : { op: 'RUN', args: text };
}

// History entries include metadata-only steps; only the others own a layer.
export function buildSteps(manifest, config) {
  const layers = manifest.layers || [];
  const history = config.history || [];
  const steps = [];
  let next = 0;
  for (const entry of history) {
    const step = { ...cleanCommand(entry.created_by), created: entry.created, layer: null };
    if (!entry.empty_layer && next < layers.length) step.layer = { ...layers[next], index: next++ };
    steps.push(step);
  }
  while (next < layers.length) {
    steps.push({ op: 'LAYER', args: '(no history available)', layer: { ...layers[next], index: next++ } });
  }
  return steps.map((step, i) => ({ ...step, number: i + 1 }));
}

export function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let i = -1;
  do { value /= 1000; i++; } while (value >= 1000 && i < units.length - 1);
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}
