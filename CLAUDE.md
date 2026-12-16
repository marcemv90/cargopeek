# cargopeek

Web explorer for public container images, inspired by the features of the
discontinued contains.dev. Own name, design and assets: do not copy theirs.
Owner: Marcelo. Talk to him in Spanish. Code, comments, UI and docs in English.
No emojis.

## Constraints
- Must run on the Vercel free (Hobby) plan. No server or database to maintain.
- Do as much as possible in the browser.
- Any publicly accessible registry, anonymous access only.
- Zero build step, vanilla ES modules. Only vendored dependency: fzstd (zstd).

## Layout
- `api/registry.js`: stateless gateway (token flow, redirects, SSRF checks).
- `public/js/`: `app.js` (routes, pages), `files.js` (Files tab), `worker.js`
  (download, decompress, tar), `tar.js`, `fs.js` (layer merge, whiteouts),
  `layers.js` (worker client, IndexedDB cache), `api.js`, `ref.js`, `image.js`.

## Security rules
- Registry content is untrusted: render with textContent only (`dom.js`).
- Every upstream URL (registry, token realm, redirect) goes through `checkUrl`
  and the public-address lookup. Never forward tokens across hosts.

## Status
v0.1 written. Unit tests pass, and the UI was tested with a fake image and a
mocked gateway. **Never tested against a real registry** (no network access
where it was written). First task: run `node dev.mjs` and try
`code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10`, `nginx`,
a `ghcr.io` image and a multi-arch one; then deploy and repeat.

Check in particular: token flow per registry, whether blob storage allows CORS
(direct download saves Vercel origin transfer, 10 GB/month), memory and time
with large layers.

## Roadmap
1. v0.2: vulnerabilities (priority for Marcelo). Package inventory per layer
   (dpkg, apk, rpm sqlite, Python, Node, JARs nested in WAR/EAR), query
   OSV.dev `/v1/querybatch` then `/v1/vulns/{id}` (check browser CORS),
   filters by severity, fix available, layer, package type. A vulnerability is
   introduced by the first layer with the affected version; mark it resolved if
   a later layer upgrades or removes it.
2. Dependencies tab, tag comparison, wasted space.
3. Local `docker save` tar upload (no gateway needed).
4. Later: group layers by base image (needs an index of official images).
