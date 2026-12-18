// Client for the OSV.dev API (https://google.github.io/osv.dev/api/). It is
// called straight from the browser: only package names and versions leave it.
// Everything the API says is untrusted, so records are copied into our own
// shape, field by field, and anything unexpected is dropped.

import { ratingOf } from './severity';
import type { Rating } from './severity';

export const OSV_API = 'https://api.osv.dev';

export interface OsvQuery {
  ecosystem: string;
  name: string;
  version: string;
}

// What a query matched: the id of a record and when it last changed.
export interface OsvHit {
  id: string;
  modified: string;
}

export interface AffectedEvent {
  introduced?: string;
  fixed?: string;
  last_affected?: string;
}

export interface AffectedPackage {
  ecosystem: string;
  name: string;
  ranges: { type: string; events: AffectedEvent[] }[];
}

export interface VulnRecord {
  id: string;
  modified: string;
  // Other ids for the same problem (CVE, GHSA...), including "upstream" ones.
  aliases: string[];
  summary: string;
  details: string;
  references: { type: string; url: string }[];
  affected: AffectedPackage[];
  withdrawn: boolean;
  // How serious the record says it is, when it says.
  rating: Rating | null;
}

const BATCH = 500;
const CONCURRENCY = 8;
const MAX_DETAILS = 4000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function parseVuln(raw: unknown): VulnRecord | null {
  if (!isObject(raw) || !str(raw.id)) return null;
  const affected: AffectedPackage[] = [];
  for (const entry of list(raw.affected)) {
    if (!isObject(entry) || !isObject(entry.package)) continue;
    const ranges = list(entry.ranges).flatMap((range) => {
      if (!isObject(range)) return [];
      const events = list(range.events).flatMap((event): AffectedEvent[] => {
        if (!isObject(event)) return [];
        const out: AffectedEvent = {};
        for (const key of ['introduced', 'fixed', 'last_affected'] as const) if (typeof event[key] === 'string') out[key] = event[key];
        return Object.keys(out).length ? [out] : [];
      });
      return [{ type: str(range.type), events }];
    });
    affected.push({ ecosystem: str(entry.package.ecosystem), name: str(entry.package.name), ranges });
  }
  return {
    id: str(raw.id),
    modified: str(raw.modified),
    aliases: [...strings(raw.aliases), ...strings(raw.upstream)],
    summary: str(raw.summary).trim(),
    details: str(raw.details).slice(0, MAX_DETAILS),
    references: list(raw.references).flatMap((ref) => (isObject(ref) && str(ref.url) ? [{ type: str(ref.type), url: str(ref.url) }] : [])),
    affected,
    withdrawn: Boolean(str(raw.withdrawn)),
    rating: ratingOf(raw),
  };
}

// Where details are kept between visits. Records change, so each carries the
// "modified" value the batch query reported when it was stored.
export interface VulnCache {
  get(id: string): Promise<VulnRecord | undefined>;
  put(record: VulnRecord): Promise<void>;
}

export interface OsvClient {
  // For each query, the records it matches.
  queryBatch(queries: OsvQuery[], signal?: AbortSignal): Promise<OsvHit[][]>;
  getVuln(id: string, signal?: AbortSignal): Promise<VulnRecord>;
}

export interface ClientOptions {
  fetch?: typeof fetch;
  base?: string;
  // Waits between retries. Replaced in the tests.
  sleep?: (ms: number) => Promise<void>;
}

export class OsvError extends Error {}

export function createOsvClient({ fetch: fetchFn = (...args) => fetch(...args), base = OSV_API, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: ClientOptions = {}): OsvClient {
  // Busy servers and flaky connections get three tries.
  async function json(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    let failure = 'Could not reach api.osv.dev';
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(500 * 2 ** (attempt - 1));
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let res: Response;
      try {
        res = await fetchFn(url, { ...init, signal });
      } catch (err) {
        if (signal?.aborted) throw err;
        continue;
      }
      if (res.ok) return res.json();
      failure = `OSV answered ${res.status}`;
      if (res.status !== 429 && res.status < 500) break;
    }
    throw new OsvError(failure);
  }

  return {
    async queryBatch(queries, signal) {
      const hits: OsvHit[][] = queries.map(() => []);
      // Queries with more answers than fit in one reply come back with a token
      // for the next page. They are asked again until none is left.
      let pending = queries.map((query, index) => ({ index, query, token: '' }));
      while (pending.length) {
        const next: typeof pending = [];
        for (let start = 0; start < pending.length; start += BATCH) {
          const chunk = pending.slice(start, start + BATCH);
          const body = { queries: chunk.map(({ query, token }) => ({
            package: { name: query.name, ecosystem: query.ecosystem },
            version: query.version,
            ...(token ? { page_token: token } : {}),
          })) };
          const reply = await json(`${base}/v1/querybatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, signal);
          const results = isObject(reply) ? list(reply.results) : [];
          if (results.length !== chunk.length) throw new OsvError('OSV sent an unexpected answer');
          results.forEach((result, i) => {
            if (!isObject(result)) return;
            const target = hits[chunk[i].index];
            for (const vuln of list(result.vulns)) {
              if (isObject(vuln) && str(vuln.id) && !target.some((h) => h.id === vuln.id)) target.push({ id: str(vuln.id), modified: str(vuln.modified) });
            }
            const token = str(result.next_page_token);
            if (token) next.push({ ...chunk[i], token });
          });
        }
        pending = next;
      }
      return hits;
    },

    async getVuln(id, signal) {
      const record = parseVuln(await json(`${base}/v1/vulns/${encodeURIComponent(id)}`, {}, signal));
      if (!record) throw new OsvError(`OSV sent an unexpected record for ${id}`);
      return record;
    },
  };
}

// Reads the records for some hits, from the cache when it holds the same
// version of a record and from OSV otherwise, a few at a time.
export async function loadRecords(
  hits: OsvHit[],
  client: OsvClient,
  cache: VulnCache | null,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ records: Map<string, VulnRecord>; failed: string[] }> {
  const records = new Map<string, VulnRecord>();
  const failed: string[] = [];
  // The same id can be reported with different dates. The latest one counts.
  const wanted = new Map<string, string>();
  for (const { id, modified } of hits) if (!wanted.has(id) || modified > wanted.get(id)!) wanted.set(id, modified);

  const queue = [...wanted];
  let done = 0;
  onProgress(0, queue.length);
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const [id, modified] = item;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        let record = await cache?.get(id).catch(() => undefined);
        if (!record || (modified && record.modified !== modified)) {
          record = await client.getVuln(id, signal);
          await cache?.put(record).catch(() => {});
        }
        records.set(id, record);
      } catch (err) {
        if (signal?.aborted) throw err;
        failed.push(id);
      }
      onProgress(++done, wanted.size);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  // Without a single record the answer says nothing. Tell the user instead.
  if (wanted.size && !records.size) throw new OsvError('OSV did not return the vulnerability records');
  return { records, failed };
}
