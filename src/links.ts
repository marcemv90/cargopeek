import { CVE } from './lib/findings';
import type { Finding } from './lib/findings';

// Router paths. Registry data only ever reaches a URL through here, as an
// encoded query value, so it can never change the path or scheme of a link.
//
// URLSearchParams also encodes ":", "/" and "@", which mean nothing inside a
// query value and are what an image name is made of, so the address bar would
// show "nginx%3Alatest". Those three are put back; every other reserved
// character ("&", "=", "#", "?", "%", "+", space) stays encoded, so a value
// still cannot end itself, start a fragment or fake another parameter. A "%"
// in the value was encoded as "%25" first, so "%253A" is never read as ":".
// The router decodes both forms, so older links with "%3A" keep working.
const READABLE = /%(?:3A|2F|40)/g;

// The query of a link, as the address bar should show it.
export const readableQuery = (params: URLSearchParams | Record<string, string>): string =>
  new URLSearchParams(params).toString().replace(READABLE, decodeURIComponent);

export const imageLink = (ref: string, params: Record<string, string> = {}): string => `/image?${readableQuery({ ref, ...params })}`;

// The project's own pages, for the header. Fixed addresses, no registry data in them.
export const DOCS_URL = 'https://marcemv90.github.io/cargopeek/';
export const SOURCE_URL = 'https://github.com/marcemv90/cargopeek';

// The same page with other parameters: the view of the image, or of a comparison.
export const imageQuery = (params: URLSearchParams): string => `/image?${readableQuery(params)}`;
export const compareQuery = (params: URLSearchParams): string => `/compare?${readableQuery(params)}`;

// Two images side by side. `to` is left out to ask for it on the page.
export const compareLink = (from: string, to: string | null, params: Record<string, string> = {}): string =>
  `/compare?${readableQuery({ from, ...(to ? { to } : {}), ...params })}`;

// Links to other sites, for the vulnerabilities tab. What an advisory database
// sends is untrusted too: a link is built from an id that passed a strict
// pattern, or comes from a URL that is plain http(s) and carries no login.
const GHSA = /^GHSA(-[2-9cfghjmpqrvwx]{4}){3}$/;

export function externalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password ? parsed.href : null;
  } catch { return null; }
}

export const osvLink = (id: string): string => `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;

// The CVE Program's record, the official description of a CVE.
export const cveLink = (cve: string): string | null => (CVE.test(cve) ? `https://www.cve.org/CVERecord?id=${cve}` : null);

type LinkFinding = Pick<Finding, 'id' | 'cve' | 'ids' | 'advisory' | 'fix'> & { component: Pick<Finding['component'], 'ecosystem'> };

const ghsaOf = (finding: LinkFinding): string | undefined => finding.ids.find((id) => GHSA.test(id));

// The official page of the vulnerability: the CVE record, else the GitHub
// advisory, else OSV's page.
export function recordLink(finding: LinkFinding): string {
  return (finding.cve && cveLink(finding.cve)) || (ghsaOf(finding) && `https://github.com/advisories/${ghsaOf(finding)}`) || osvLink(finding.id);
}

// Where to read how to fix it: the page of the distribution that ships the
// package, since it says which update to install. For language packages, the
// advisory the record points to, then its fix.
export function remediationLink(finding: LinkFinding): string {
  if (finding.cve) {
    const family = finding.component.ecosystem.split(':')[0];
    if (family === 'Debian') return `https://security-tracker.debian.org/tracker/${finding.cve}`;
    if (family === 'Ubuntu') return `https://ubuntu.com/security/${finding.cve}`;
    if (family === 'Alpine') return `https://security.alpinelinux.org/vuln/${finding.cve}`;
  }
  const ghsa = ghsaOf(finding);
  return (ghsa && `https://github.com/advisories/${ghsa}`)
    || (finding.advisory && externalUrl(finding.advisory))
    || (finding.fix && externalUrl(finding.fix))
    || osvLink(finding.id);
}
