# cargopeek

Web explorer for public container images, inspired by the features of the
discontinued contains.dev. Own name, design and assets: do not copy theirs.
Owner: Marcelo. Talk to him in Spanish. Code, comments, UI and docs in English.
No emojis.

## Constraints
- Must run on the Vercel free (Hobby) plan. No server or database to maintain.
- Do as much as possible in the browser.
- Any publicly accessible registry, anonymous access only.
- Vite + React + TypeScript single-page app. Client-side only, no SSR. The
  only server code is the stateless gateway in `api/`.
- Why not Next.js: nothing here benefits from server rendering, and its inline
  scripts would force a nonce-based CSP (middleware, every page rendered on
  demand). Vite emits static files with external scripts, so the strict CSP
  below holds unchanged. Revisit only if per-image SEO or link previews matter.

## Commands
- `npm run dev`: dev server at :5173, serves the gateway at `/api/registry`.
  No CSP in dev (Vite HMR needs inline code).
- `npm run build && npm run preview`: production build at :4173 with the
  production headers from `vercel.json`. Run this after any UI change to catch
  CSP violations.
- `npm test` (Vitest), `npm run typecheck`. `npm run build` type-checks first.
- `npm run theme`: regenerates `src/theme.css`. Run it after using a new
  `var(--token)` in `src/styles.css` (see Design).

## Layout
- `api/registry.ts`: stateless gateway (token flow, redirects, SSRF checks).
  Exports a web-standard `GET(request)`. Vercel compiles it with the project
  `tsconfig.json`; it references `@types/node` from the file itself so that
  works from Vercel's temporary tsconfig.
- `vite.config.ts`: React plugin, gateway mounted in dev and preview, security
  headers in preview. It imports the gateway, so editing it restarts the dev
  server.
- `src/main.tsx`, `src/App.tsx`: entry and routes (`HashRouter`: `#/` and
  `#/image?ref=...&platform=...`).
- `src/pages/`: `Home`, `ImagePage` (loads the image, owns the tab and Files
  view state, creates the layer store shared by the tabs).
- `src/components/`: `SearchForm`, `LayersTab` (timeline, what each layer
  adds), `FilesTab` (+ `FilePreview`, `LoadProgress`), `ConfigTab`, `TagsTab`,
  `op.ts` (colour group of a Dockerfile instruction). `ui/`: `SelectMenu`
  (accessible dropdown, replaces native selects), `ProgressBar`, `CopyButton`,
  `ThemeMenu`.
- `src/hooks/`: `useLayerStore` (one `LayerStore` per image, via
  `useSyncExternalStore`), `useThroughput` (download speed).
- `src/lib/`: framework-free logic: `ref` (parse references), `image`
  (manifest and history to steps), `load` (resolve platform and config),
  `api` (gateway client, direct blob download), `tar`, `fs` (layer merge,
  whiteouts, owners), `accounts` (uid and gid to names from the image's
  `/etc/passwd` and `/etc/group`), `layers` (worker client, IndexedDB cache),
  `worker` (download, decompress, tar, with `fzstd` from npm), `protocol`
  (worker messages), `layer-store` (shared, prioritised layer queue),
  `summary` (what one layer writes), `tags` (classify, sort, filter),
  `throughput` (speed and time left), `theme` (light, dark, device).
- `src/styles.css`: all styling, Primer tokens only. `src/theme.css`:
  generated, do not edit. `public/theme.js`: applies the saved theme before
  first paint. `scripts/extract-theme.mjs`: builds `theme.css`.
- `src/links.ts`: the only place that builds app URLs.

## Security rules
- Registry content is untrusted. Render it only as React text children. Never
  `dangerouslySetInnerHTML`, and never build an `href` or `src` from registry
  data except through `src/links.ts`, which encodes it as a query value.
- Keep the CSP strict (`vercel.json`): no inline `<script>` or `<style>`, no
  `style` attribute written as markup or with `setAttribute`, no `eval`. Style
  with `src/styles.css`. The one exception is React's `style` prop for a
  number we compute (a bar width in `ProgressBar`, `LayersTab`): it sets the
  property through the CSSOM, which `style-src 'self'` does not block (checked
  in `vite preview` with the production headers: no violations, widths apply).
  Never put registry text into a style value.
- Every upstream URL (registry, token realm, redirect) goes through `checkUrl`
  and the public-address lookup. Never forward tokens across hosts.

## Design
- GitHub look. Colors come only from GitHub Primer tokens
  (`@primer/primitives`, MIT) and icons from `@primer/octicons-react` (MIT).
  `@primer/react` is not used: it is heavy and builds styles in ways that
  fight the CSP. Own custom properties start with `--cp-`.
- Theme: `data-color-mode` on `<html>` is `auto` (default, follows the OS),
  `light` or `dark`. The choice is kept in localStorage (`cargopeek-theme`).
  `public/theme.js` is a separate blocking script in `<head>` because the CSP
  forbids inline scripts.
- `src/theme.css` holds only the tokens `styles.css` uses, plus the tokens
  those refer to (many Primer tokens are `var(--other)`, so a token without
  its dependencies silently turns invalid). `npm run theme` fails on an
  unknown token, and `test/theme.test.ts` fails if `theme.css` is out of date.
- The layers timeline is our own design for the idea "what does each layer
  add". Do not copy contains.dev.

## Gotchas
- React StrictMode runs effects twice in dev, so each image view makes twice
  the registry requests (4 manifests instead of 2). It matters for Docker
  Hub's anonymous limit.
- Effects that download must be abortable and keyed on state, not on a `ref`
  guard: StrictMode keeps refs across its simulated remount, so a ref guard
  next to an aborted effect leaves the load hanging. See `useLayerStore` and
  the tags loop in `TagsTab` (its cursor is data kept in a ref, not a guard).
- `LayerStore` is created in an effect and kept in state, so StrictMode's
  simulated remount gets a live store (the first one is disposed). Layers are
  indexed once and shared by the Layers and Files tabs. The Files tab needs
  every layer, because "added" and "modified" depend on the layers below.
- The IndexedDB layer cache stores `{ version, index }`. Bump `CACHE_VERSION`
  in `src/lib/layers.ts` whenever the index changes shape (it did when owners
  were added); older records are then read again.
- Layers carry numeric uid and gid, and usually no names. Names come from the
  last `/etc/passwd` and `/etc/group` any layer wrote, read by the worker while
  indexing. In the Layers tab that is best effort: names appear once a layer
  with the account files has loaded.
- Tags: a registry can hold thousands of machine-made tags (commit ids such as
  `amd64-3f9c...`, cosign `sha256-....sig`). `distroless/static-debian12` has
  18,471 tags, 24 of them real. They are hidden behind a toggle (`classifyTag`
  kind `hash`). Pages load one after another up to 40, then "Load more".
- Use plain `<a href="#/...">` for very long lists (tags). A router `Link` per
  item used 103 MB of heap with 22k tags, against 29 MB with plain anchors.

## Status
v0.1, migrated from vanilla JS to Vite + React + TypeScript before the first
deploy, then given a GitHub-style interface (light, dark and device theme,
layers timeline, progress card, tags filters, file owners). Unit tests pass.
The redesign was checked in `vite preview` with the production CSP (no
console errors) and in dev (StrictMode): 33 scripted interaction checks on
`gcr.io/distroless/static-debian12`, screenshots in light, dark and a 390 px
wide viewport, and walkthroughs on `gcr.io/kaniko-project/executor` and Docker
Hub `nginx` (1,465 tags). Before the redesign, tested in a real browser
against real registries (from a sandbox that reaches the internet through an
HTTP proxy):
- Docker Hub `nginx`: 8 platforms, layers, files, preview, config, tags with
  pagination.
- `gcr.io/distroless/static-debian12` (5 platforms with variants) and
  `gcr.io/kaniko-project/executor` (36 MB): same walkthrough.
- `ghcr.io/astral-sh/uv`: anonymous token, multi-arch index with
  `unknown/unknown` attestation entries (filtered), tags pagination header.

Not verified yet, do these on the first deploy:
- `code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10`: the test
  sandbox proxy only passes HTTPS on port 443 (connection reset on 4567).
- ghcr.io config and layer download: blobs redirect to
  `pkg-containers.githubusercontent.com`, which the sandbox blocked. Also
  whether that storage allows CORS.
- The SSRF guards against real DNS: tests went through a proxy, so only the
  unit tests cover them.
- The Vercel build itself, and layers larger than a few dozen MB.

Findings from the real-registry runs:
- Direct blob download does not work on Docker Hub (`production.cloudfront.docker.com`)
  or gcr.io: no `access-control-allow-origin`, so every layer goes through the
  gateway and counts against Vercel transfer (10 GB/month). One `nginx` Files
  view moves about 67 MB. Plan for it (firewall rate limit, a size warning
  lower than 500 MB, or a client-side-only mode).
- gcr.io ignores `n` on `tags/list` and returns every tag in one response
  (7.7 MB and 22k tags for kaniko). Cap or trim it in the gateway.
- Docker Hub allows 100 anonymous manifest requests per hour per IP, and the
  limit was already exhausted from a shared IP. One image view is 2 manifest
  requests. Vercel egress IPs are probably shared too, so 429s are possible
  (the user sees "rate limit reached").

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
