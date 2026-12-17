// Pure helpers to turn manifests and config into what the UI shows.
export interface Descriptor {
  mediaType: string;
  digest: string;
  size: number;
}

export interface Platform {
  os: string;
  architecture: string;
  variant?: string;
}

export interface IndexEntry extends Descriptor {
  platform?: Platform;
}

// Either an image manifest (config + layers) or an index (manifests).
export interface Manifest {
  mediaType?: string;
  config?: Descriptor;
  layers?: Descriptor[];
  manifests?: IndexEntry[];
}

export interface HistoryEntry {
  created?: string;
  created_by?: string;
  empty_layer?: boolean;
}

export interface ContainerConfig {
  Entrypoint?: string[] | null;
  Cmd?: string[] | null;
  WorkingDir?: string;
  User?: string;
  ExposedPorts?: Record<string, unknown>;
  Volumes?: Record<string, unknown>;
  Env?: string[];
  Labels?: Record<string, string>;
  StopSignal?: string;
  Shell?: string[] | null;
  OnBuild?: string[] | null;
  Healthcheck?: {
    Test?: string[];
    Interval?: number;
    Timeout?: number;
    StartPeriod?: number;
    StartInterval?: number;
    Retries?: number;
  } | null;
}

export interface ImageConfig {
  created?: string;
  os?: string;
  architecture?: string;
  config?: ContainerConfig;
  history?: HistoryEntry[];
}

export interface Layer extends Descriptor {
  // Position among the manifest layers (0 is the base).
  index: number;
}

export interface Step {
  op: string;
  args: string;
  created?: string;
  layer: Layer | null;
  number: number;
}

export type PlatformEntry = IndexEntry & { platform: Platform };

export function pickPlatforms(index: Manifest): PlatformEntry[] {
  return (index.manifests || []).filter((m): m is PlatformEntry => !!m.platform && m.platform.os !== 'unknown');
}

export const platformName = (p: Platform): string => [p.os, p.architecture, p.variant].filter(Boolean).join('/');

export function cleanCommand(createdBy = ''): { op: string; args: string } {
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
export function buildSteps(manifest: Manifest, config: ImageConfig): Step[] {
  const layers = manifest.layers || [];
  const history = config.history || [];
  const steps: Omit<Step, 'number'>[] = [];
  let next = 0;
  for (const entry of history) {
    const step: Omit<Step, 'number'> = { ...cleanCommand(entry.created_by), created: entry.created, layer: null };
    if (!entry.empty_layer && next < layers.length) step.layer = { ...layers[next], index: next++ };
    steps.push(step);
  }
  while (next < layers.length) {
    steps.push({ op: 'LAYER', args: '(no history available)', layer: { ...layers[next], index: next++ } });
  }
  return steps.map((step, i) => ({ ...step, number: i + 1 }));
}

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let i = -1;
  do { value /= 1000; i++; } while (value >= 1000 && i < units.length - 1);
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}
