// Checks an inventory against OSV: which records match each component, then
// the records themselves, then the findings.
import type { Finding } from './findings';
import { buildFindings, sortFindings } from './findings';
import type { Component } from './inventory';
import { loadRecords } from './osv';
import type { OsvClient, VulnCache } from './osv';

export type ScanProgress = { phase: 'matching' } | { phase: 'details'; done: number; total: number };

export interface ScanResult {
  findings: Finding[];
  // Components asked about, and how many of them have at least one finding.
  checked: number;
  affected: number;
  // Records OSV listed but that could not be read. Their findings are missing.
  unreadable: number;
}

export async function scanComponents(
  components: Component[],
  client: OsvClient,
  cache: VulnCache | null,
  onProgress: (progress: ScanProgress) => void,
  signal?: AbortSignal,
): Promise<ScanResult> {
  onProgress({ phase: 'matching' });
  const hits = await client.queryBatch(components.map(({ ecosystem, name, version }) => ({ ecosystem, name, version })), signal);
  const { records, failed } = await loadRecords(hits.flat(), client, cache, (done, total) => onProgress({ phase: 'details', done, total }), signal);

  const findings: Finding[] = [];
  let affected = 0;
  components.forEach((component, i) => {
    const found = buildFindings(component, hits[i].flatMap((hit) => records.get(hit.id) ?? []));
    if (found.length) affected++;
    findings.push(...found);
  });
  return { findings: sortFindings(findings), checked: components.length, affected, unreadable: failed.length };
}
