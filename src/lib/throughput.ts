// Download speed and time left, from cumulative byte counts over time.
export interface Sample {
  t: number;
  bytes: number;
}

// Bytes per second over the last windowMs, or null when there is not enough data yet.
export function estimateSpeed(samples: Sample[], windowMs = 4000): number | null {
  if (samples.length < 2) return null;
  const last = samples[samples.length - 1];
  const first = samples.find((s) => last.t - s.t <= windowMs) ?? samples[0];
  const span = last.t - first.t;
  if (span < 500 || last.bytes < first.bytes) return null;
  return ((last.bytes - first.bytes) / span) * 1000;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return 'less than a second';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${Math.round(seconds % 60)} s`;
}
