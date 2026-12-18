# cargopeek

Web explorer for public container images, inspired by the features of the
discontinued contains.dev. Own name, design and assets: do not copy theirs.
Owner: Marcelo. Talk to him in Spanish. Code, comments, UI and docs in English.
No emojis.

## Constraints
- Must run on the Vercel free (Hobby) plan. No server or database to maintain.
- Do as much as possible in the browser.
- Any registry the gateway may reach. Anonymous by default; for a private image the
  person types an account in the page (kept in memory only, see Security rules) or the
  operator gives the gateway one (`CARGOPEEK_REGISTRY_AUTH`).
- Vite + React + TypeScript single-page app. Client-side only, no SSR. The
  only server code is the stateless gateway in `api/` and, for self-hosting,
  the small static server in `server/` that serves the build and that same
  gateway.
- Self-hosting matters: private companies with registries on an internal
  network run the Docker image next to them. Keep the image free of runtime
  dependencies and of state. The one thing it may keep is the optional image cache
  (`CARGOPEEK_CACHE_DIR`, off by default, never on Vercel): what was read by digest, in a
  folder the operator mounts. Without the variable the server writes nothing.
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
- `npm run scene`: regenerates `src/scene.css` (the loading animation) from
  `src/lib/scene-css.ts`. `test/scene.test.ts` fails if the file is out of date.
- `npm run build:server && npm start`: the self-hosted server from
  `dist-server/` at :8080 (needs `npm run build` first for `dist/`). Behind an
  outgoing proxy run it with `NODE_USE_ENV_PROXY=1`.
- `docker build -t cargopeek .`: the image. `mkdocs build --strict` (after
  `pip install -r docs/requirements.txt`): the documentation, into `site/`.

## Layout
- `api/registry.ts`: stateless gateway (token flow, redirects, SSRF checks,
  trusted-host policy, the operator's registry credentials (`parseAuth`, `Credential`,
  `authorize`: Basic, a token service with a password or a refresh token, a static
  bearer), the `CARGOPEEK_ALLOWED_HOSTS` check of the `Host` header, `kind=has` blob
  existence by HEAD, `kind=config` the features of this server: `{ vulnerabilities, login }`,
  the account typed in the page (`LOGIN_HEADER`, `parseLogin`, `Credential.fromRequest`, the
  `code: 'login'` of an error, `Policy.login` from `CARGOPEEK_DISABLE_LOGIN`),
  and the `x-cargopeek-private: 1` header on an answer from a trusted private host or
  one read with credentials, `BlobCache` and `Policy.cache`: the optional place the
  self-hosted server keeps what was read by digest, `cacheSpace`, the `x-cargopeek-cache:
  hit|miss` header). Exports a web-standard `GET(request)` for Vercel (the
  policy comes from the environment, and never has a cache) and `handleRequest(request, policy)` for
  the self-hosted server. Vercel compiles it with the project `tsconfig.json`;
  it references `@types/node` from the file itself so that works from Vercel's
  temporary tsconfig.
- `server/`: the self-hosted server, no dependencies. `app.ts` (static files
  with the security headers, `/healthz`, API logging, compression, ETag),
  `index.ts` (env, startup, shutdown; adds the cache to the policy), `cache.ts` (the image
  cache on disk: `DiskCache`, `cacheFromEnv`, `parseSize`; only Node built-ins), `headers.ts` (reads the headers from
  `vercel.json`, the single source), `adapter.ts` (Node request/response to
  web `Request`/`Response`, also used by `vite.config.ts`). Built with
  `vite build --ssr` into `dist-server/` (git-ignored).
- `Dockerfile`, `.dockerignore`, `docker-compose.yml`: the image. Build stage
  on `$BUILDPLATFORM`, runtime `node:22-alpine`, non-root, read-only capable. It makes
  `/cache` owned by `node`, so a new named volume mounted there starts writable (the
  image sets no `CARGOPEEK_CACHE_DIR` and declares no `VOLUME`); `docker-compose.yml` turns
  the cache on with a named volume and says how to remove it.
- `.github/workflows/`: `ci.yml` (typecheck, tests, builds, Docker smoke
  tests: read-only with no cache, then with the cache on a named volume, and a read-only
  container with the cache dir and no volume must refuse to start; it also has `workflow_call`, so
  `release.yml` runs it, and its concurrency group includes `github.workflow`, which is the
  caller's name there), `docker.yml` (multi-arch push to GHCR from `main` and `v*.*.*` tags: `latest`
  and the version tags of a tag pushed by hand), `release.yml` (run by hand, on `main` only: checks the
  version with `scripts/release.mjs`, calls `ci.yml`, builds and pushes the image as the version, then
  creates the tag and the GitHub release with notes from the API; `dry_run` does everything but push,
  tag and release; see the Release workflow slice),
  `docs.yml` (mkdocs strict build, GitHub Pages deploy from `main`). `ci.yml`,
  `docker.yml` and `release.yml` log in to Docker Hub when the secrets `DOCKERHUB_USERNAME` and
  `DOCKERHUB_TOKEN` exist (Docker Hub answers 429 to anonymous pulls from the
  shared runner IPs: BuildKit, QEMU and the `node` image); without them they run
  anonymous. Dependabot PRs need the same two as Dependabot secrets.
  `.github/dependabot.yml` bumps actions, npm, Docker and the docs pins.
- `scripts/release.mjs` (+ `release.d.mts`): `releaseOf(version)` and `outputsOf(release)`, the rules of
  what a release publishes (semver with an optional pre-release; image tags `X.Y.Z`, `X.Y` and, from 1.0.0,
  `X`; a pre-release only its full version), and the command form that prints `key=value` lines for
  `$GITHUB_OUTPUT` (errors go to stderr and exit 1, so nothing bad reaches the outputs). Tested in
  `test/release.test.ts`.
- `docs/`, `mkdocs.yml`: product documentation (MkDocs Material, pinned in
  `docs/requirements.txt`). One page per tab under `docs/usage/` plus Getting
  started, Examples (common questions, each with where to look), Key words (a
  glossary: needs the `def_list` extension) and Private images; the self-hosting section has
  Run with Docker, Docker Compose (`self-hosting/docker-compose.md`: the minimal file, the
  repository's file, `.env`, internal registries, secrets, a CA, a proxy, Caddy, limits) and
  Image cache (`self-hosting/cache.md`); each tab page opens
  with a short "In practice" example (`!!! example`) that must match what its
  screenshot shows. Keep the wording plain: short sentences, no jargon without a
  word of explanation. `scripts/docs-screenshots.mjs` regenerates
  `docs/assets/screenshots/` with Playwright against a running instance
  (`BASE=http://localhost:8081`, started with `NODE_USE_ENV_PROXY=1` behind a proxy;
  `ONLY`, `SCHEMES`, `VULN_REF` and `DEBUG_DIR` pick sections, themes, the old image
  of the Overview and Vulnerabilities shots and where a failed section leaves a
  picture), then quantize them with Pillow to keep the repo small. `scripts/demo-registry.mjs` serves a made-up image full of fake
  secrets (`demo/leaky`) for the Secrets screenshot (`SECRETS_REF`); it builds
  every token from pieces so no line of the repo looks like a credential to a
  scanner. Do the same in tests.
- `vite.config.ts`: React plugin, gateway mounted in dev and preview, security
  headers in preview. It imports the gateway, so editing it restarts the dev
  server.
- `src/main.tsx`, `src/App.tsx`: entry and routes (`HashRouter`: `#/` and
  `#/image?ref=...&platform=...` and `#/compare?from=...&to=...&platform=...`).
- `src/pages/`: `Home` (the search, the `Recent` list of images this browser opened,
  and the card per feature), `ImagePage` (loads the image, shows a `LoadError` with
  Try again when it fails, owns the tab, Files,
  Compare and History view state and keeps it in the address (`lib/viewurl`),
  creates the layer store shared by the tabs, lists the packages once every
  layer is read, and draws the `LoadProgress` card above the tabs while any
  layer is queued or loading, and runs the automatic vulnerability scan through
  `useVulnScan`; it opens on the Overview, which is the default tab and not
  written in the address), `ComparePage` (two tags: loads both images, one store for both,
  computes every comparison once, and shows them in eight tabs: Overview, Layers,
  Files, Environment, Packages, Vulnerabilities, Secrets, Config; the tab and the
  open file are in the address, and so are the Markdown and link buttons).
- `src/components/`: `SearchForm` (the box: pasted commands and Dockerfile lines become
  the reference, a message for a text that is not one, "/" focuses it from anywhere
  and the home page starts in it on a device with a pointer), `LoadError` (what the
  server said, what it may mean, `Try again`, and the `SignInForm` when an account would help),
  `SignInForm` (username and password or a token for one registry: it holds what is typed
  only until it is sent), `AccountChip` (who is signed in, **Forget**; in the title row of both
  pages), `LayersTab` (timeline, what each layer
  adds, **Copy as Dockerfile**), `FilesTab` (+ `LoadProgress`, `CargoScene`, `ui/PercentRing`), `FilePreview` (the file viewer window: header, search bar, marks; `CodeView` draws the text, the numbers and the marks), `CompareTab` (the "Layer diff" tab, id `compare` in the
  address: two steps, list of changes, diff dialog), `HistoryTab` (path search, timeline of one
  path), `FileDiff` (headers and line diff of one path, shared by both) with `DiffTable` (the table of a diff, also used by the hints of the tag comparison),
  `LayersGate` (size warning and retry until every layer is read; Files,
  Compare and History render inside it; the progress card is the page's, not
  the gate's), `layerOptions` (menu rows for
  picking a layer), `EnvTab` (variables and how each changed, no layers
  needed; it takes the Secrets findings of the environment and flags what they report), `PackagesTab` (every installed package: filter, type, layer, sort,
  the SBOM download; inside a `LayersGate`), `VulnerabilitiesTab` (takes `bases` and `image` from the page: with
  the base images known it adds the Image view, an `Origin` label on every row and group and a line that counts
  where the findings come from), `SecretsTab` (environment and history findings
  at once, file findings once `LayersGate` has every layer, through its
  `partial` prop), `LayerLink` (the button that opens a layer in Files),
  `ConfigTab` (the environment is a count and a button to the Environment tab), `TagsTab`, `TagPicker` (modal to pick the tag to compare with; `typedRef` also takes a bare digest, `sha256:...`, as another build of the same repository: two builds of one tag),
  `TagSections` (what to check, the two images, how they start, the environment:
  no layers needed), `TagPackages` (the packages that differ, with status chips
  and the inline marks of the version; it takes the diff, so it needs no gate),
  `TagFiles` (every file that differs, the entrypoint, scripts and
  configuration first, with chips for kind and change and "Show N more"; the diff
  window is `FileDiff` with the second version in the other image; it takes
  `files` null until the layers are read and shows `Waiting`), `TagLayers` (the
  two build histories lined up, from `lib/layerdiff`), `TagVulns` and `TagSecrets`
  (new, fixed or gone, unchanged; from `lib/vulndiff` and `lib/secretdiff`),
  `ScanStatus` (what the scan says while it has no results: waiting for a button,
  off, reading, looking up, failed; shared by `VulnerabilitiesTab` and `TagVulns`),
  `TagSections` also has `Summary` (a card per tab on the Overview),
  `op.ts` (colour group of a Dockerfile instruction). `ui/`: `TabBar` (the row of
  tabs of both pages: it never scrolls or wraps; two hidden rulers, one with every
  tab in full and one compact, are measured with a `ResizeObserver` and it picks
  `full`, `compact` (the active tab keeps its name, the others show an icon and a
  counter) or `menu` (a `SelectMenu`); `tabMode` is the pure rule; panels name
  themselves with `aria-label`), `SeverityLabel` (the
  Critical, High, Medium, Low or Unrated label of a finding, its tooltip says the
  score and where it comes from), `SelectMenu` (accessible
  dropdown, replaces native selects), `Modal` (the `<dialog>` of the file viewer and
  of the Compare diff: focus trap, Escape, click outside to close), `ProgressBar`, `CopyButton` (an optional icon: the link buttons), `CopyTextButton`
  (copies a text built when pressed, or saves it as a file where there is no
  clipboard), `saveFile` (a blob and an anchor: SBOM and Markdown), `ThemeMenu`.
- `src/components/Overview.tsx`: the first tab of the image page: a `Summary` of eight
  cards (it is the generic one of `TagSections`, with its own label), the "Worth a look"
  list from `lib/overview` (each note has an "Open <Tab>" button) and an "At a glance"
  table. It reads nothing of its own: the config, the steps, the merged filesystem
  (`mergeLayers` inside a `LayersGate`, so it asks the layers like every other tab), the
  package list, the scan and the Secrets findings are handed in by `ImagePage`. An image
  with no layers renders it without the gate. Not to be confused with the `Overview` of
  `TagSections`, which is the tag comparison's.
- `src/hooks/`: `useLayerStore` (one `LayerStore` per image, via
  `useSyncExternalStore`; `useUnitStore` is the same for a list of
  `{ image, layer }`, which is what the tag comparison feeds it), `useTagList`
  (the tag pages of a repository, shared by `TagsTab` and `TagPicker`),
  `useViewAddress` (the state of a page and its address as one thing, with a history
  entry per place: both pages use it), `useDocumentTitle` and `ui/PageTitle` (the
  title of the tab, which is what the history list under Back shows),
  `useDelayed` (true once something has been on for a while: keeps the progress
  card from flashing for a cached layer), `useBaseImages` (names the base image of each run of
  layers, in the background), `useThroughput` (download speed), `useFeatures`
  (`getFeatures()` once: `undefined` while loading, `null` if it failed), `useSignedIn`
  (who is signed in to a registry, from `lib/login`),
  `useVulnScan` (the scan of one image) and `usePairScan` (the scan of two tags
  over one store, the second image asked after the first), both built on one
  `useScanGate` (reads the layers when the scan may start by itself, or when the
  user asks; says why it waits) and `useOsvCheck` (an inventory to findings).
- `src/lib/`: framework-free logic: `ref` (parse references; `shortRef` shows a digest as `sha256:` and 12 hex characters, for titles and labels, never for a link; `referenceIn` reads the
  image out of a `docker pull` line, a `FROM`, an `image:` line or a Docker Hub
  address; `refProblem` says why a text is not one), `recent` (the images this
  browser opened, in localStorage, checked on the way in), `loaderror` (what an error
  of the gateway may mean), `dockerfile` (the build history as a Dockerfile, masked
  with `maskInstruction`), `image`
  (manifest and history to steps; `describeHealthcheck`, `formatNanoseconds`,
  `sizeChange`), `load` (resolve platform and config; an image read
  in the last five minutes is kept in memory, `forgetImages` clears it for tests),
  `api` (gateway client, direct blob download), `tar`, `fs` (layer merge,
  whiteouts, owners), `accounts` (uid and gid to names from the image's
  `/etc/passwd` and `/etc/group`), `layers` (worker client, IndexedDB cache),
  `worker` (download, decompress, tar, with `fzstd` from npm), `indexer` (one
  layer's tar stream to an `IndexResult`: entries, account files, os-release and
  package lists; the worker calls it), `sha256` (SHA-256 in plain JavaScript, for
  the file hashes when `crypto.subtle` is missing), `protocol` (worker messages),
  `layer-store` (shared, prioritised layer queue),
  `env` (ENV steps replayed into variables with their history), `bases`
  (candidate repositories, prefix search by blob existence, groups of layers,
  where each step goes),
  Tag comparison: `tagdiff` (config diff, environment diff by name,
  plain-words hints), `relevance` (which files matter: entrypoint,
  script, configuration; the paths an image starts; the variables a script
  reads), `imagediff` (what differs among those files between two merged
  filesystems, and the file hints), `pair` (the layers of two images as one list,
  a shared layer once).
  `summary` (what one layer writes), `compare` (filesystem after any layer,
  changes between two layers, history of one path, path index and search),
  `diff` (Myers line diff into unified hunks), `contents` (text of a file in a
  layer, in-memory cache), `tags` (classify, sort, filter),
  `throughput` (speed and time left), `theme` (light, dark, device).
  File viewer: `language` (which language a file is: name, extension, `#!` line,
  first line, modeline; never from the body), `highlight` (highlight.js loaded one
  language at a time, its output read back as a token tree), `lines` (count lines,
  the marks of Click, Shift and Ctrl, search offsets).
  Packages: `packages` (parse dpkg, apk, rpm, Python dist-info, npm
  package.json, os-release; arch, size and license too; pick the OSV ecosystem),
  `sqlite` (a SQLite table reader in plain TypeScript: no WebAssembly under the
  CSP), `bdb` (Berkeley DB Hash reader), `rpm` (the header blobs, both
  databases, NDB reported as unsupported), `inventory` (`replay`: the package
  lists of the layers with whiteouts; `listPackages` for the tab and the tag
  comparison; `buildInventory` for the scan, grouped by source package),
  `sbom` (CycloneDX 1.5 from the list), `tomcatsec` (the Apache Tomcat project's own list of
  vulnerabilities, parsed into OSV-shaped records for the installed release: a `Supplement` of
  `scan`), `pkgdiff` (two package lists to
  changes and hints), `zip` (a ZIP central directory and entries, `DecompressionStream`
  for deflate with a limit), `java` (JAR, WAR, EAR and similar: `pom.properties`, the
  manifest of Apache Tomcat's own jars, nested archives up to depth 3 with budgets), `jarname` (a jar with no descriptor
  named by its file name: `parseJarName`, the table of well-known artifacts and their
  groups, `resolveGuess`), `golang` (the module list a Go
  program embeds, read from the ELF `.go.buildinfo`). Link: `viewurl` (the view of
  the image page as query parameters, validated on the way in; the tab and open
  file of the comparison page: `readCompareView`, `writeCompareView`; and what
  the browser history does with a change of view: `chooseMove`, `overlayKeys`). Tag
  comparison, beyond the above: `layerdiff` (the two histories lined up by
  instruction: same, rebuilt, changed, added, removed), `vulndiff`, `secretdiff`
  (new, fixed or gone, unchanged, by the same id, package or place). Markdown: `markdown` (the tag
  comparison as text).
  Vulnerabilities: `versions` (deb, apk, rpm, semver, PEP 440 comparison), `osv` (API client, record
  parsing, record loader), `findings` (records to findings, fixed version, CVE
  merge), `scan` (inventory to findings), `groups` (findings by component, by
  layer or by image, the upgrade that settles a component; `originOf`, `groupByImage`, `countByOrigin`), `cache` (IndexedDB: `layers` and
  `vulns` stores), `severity` (the rating of an OSV record: CVSS 2.0, 3.0 and 3.1
  scores computed from the vector, the words of GitHub, Ubuntu and Debian, the worst
  of several; levels, labels, counts). Overview of one image: `overview` (the facts and
  the observations of "Worth a look": `observe`, `runsAsRoot`, `isMovingTag`,
  `ageInDays`, `pipedDownloads`, `packageCaches`, `buildTools`; pure functions over
  what the tabs already read). Secrets: `secrets` (content rules, path rules, scanners for
  text, files, environment and history, findings, presence; the indexer calls
  `scanFile`).
- Loading animation (the card shown while layers are read): `CargoScene` is an
  SVG (a tower crane, a dock, a belt, three layers in several copies) with no
  state and no JS per frame; it takes `percent` and draws it as the rail of the
  two belts (`RAIL`, `railFill` in `lib/scene.ts`); the ring and the number are
  HTML beside it (`ui/PercentRing`). The motion is CSS keyframes in `src/scene.css`,
  generated by `scripts/make-scene.mjs` from a typed timeline: `src/lib/scene.ts`
  (geometry: sizes, clearances, the crane drawing) and `src/lib/scene-css.ts`
  (beats, tracks, `sceneCss()`). Do not edit `scene.css` by hand.
- `src/styles.css`: all styling, Primer tokens only. `src/theme.css`:
  generated, do not edit. `public/theme.js`: applies the saved theme before
  first paint. `scripts/extract-theme.mjs`: builds `theme.css`.
- Icon: a cargo container cut into three layers (blue, green, purple, the hues of
  the instruction chips). `scripts/make-icons.mjs` draws it (a simplified mark
  for the favicon, the brand and the docs logo; the detailed one for `icon.svg`
  and the PNGs; full-bleed squares for `apple-touch-icon.png` and the maskable
  icon) and writes `public/` (favicon.svg, favicon.ico, icon.svg, PNGs,
  `site.webmanifest`) and `docs/assets/logo.svg`, `favicon.svg`. The results are
  committed, so the build needs no Playwright. Own design, not a copy of
  contains.dev. The header brand is an `<img>` of `/favicon.svg` (`img-src 'self'`).
- `src/links.ts`: the only place that builds app URLs and links to other sites
  (cve.org, vendor trackers, OSV, and the project's docs and source for the header).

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
- Syntax highlighting: highlight.js returns HTML. It is never inserted as HTML:
  `parseHighlighted` reads the only two tags it writes (`<span class="...">`,
  `</span>`, class limited to `[\w -]`) into a tree of strings that React renders
  as text, anything else is text, and `highlightText` returns null unless the tree
  gives back the file character for character. The language comes from
  `language.ts` only (file name, extension, `#!` line), never from the registry
  telling us what to load.
- OSV.dev data is untrusted too. `parseVuln` copies a record field by field into
  a fixed shape. A link to another site comes from a CVE id that matched
  `^CVE-\d{4}-\d{4,}$` or a GHSA pattern, or from `externalUrl` (http(s) only, no
  login), all in `src/links.ts`, and opens with `rel="noopener noreferrer"`. The
  page calls `api.osv.dev` straight from the browser (`connect-src https:` in the
  CSP already allows it), and sends package names and versions only. It starts by
  itself, so the cases where a package list must not leave unasked are gated in
  `useScanGate`: an image from a trusted private host (the gateway marks it with
  `x-cargopeek-private`, the page keeps it in `LoadedImage.private`) waits for the
  button, so does a download over `LARGE_IMAGE` (500 MB of layers still to read) and
  a server that could not say what is allowed, and `CARGOPEEK_DISABLE_VULNS`
  (`Policy.vulns`, answered by `kind=config`) turns it off: the page then shows
  that and sends nothing. Do not make it start by itself in any other case.
- The Apache Tomcat project's list (`lib/tomcatsec.ts`) is the second third party of the scan,
  agreed with the owner (it was asked for after OSV missed a CVE the project had published
  three days earlier). The page reads `https://raw.githubusercontent.com/apache/tomcat-site/master/xdocs/security-<major>.xml`
  from the browser (`connect-src https:` allows it; the host sends `access-control-allow-origin: *`),
  only for a component that is a Tomcat (`isTomcatComponent`), once per branch for ten minutes. The
  request is a plain GET with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`, and the
  address names the branch and nothing else, so it reveals no version, package or image. It runs
  inside the same scan as OSV, so it waits for the same button (private host, large download, a
  server that could not say) and `CARGOPEEK_DISABLE_VULNS` turns both off. The file is
  untrusted text: `parseTomcatList` accepts only a CVE id of the strict pattern, versions of the
  strict Tomcat pattern, a rating word `levelOfWord` knows and an "Affects" line that reads
  completely, cuts titles at 160 characters, strips markup and keeps entities as characters of a
  string (rendered as text). Nothing from it makes a link except digits and a validated version
  (`https://tomcat.apache.org/security-<major>.html#Fixed_in_Apache_Tomcat_<version>`). A failure
  to read it is not the scan's: the findings from OSV are shown and `ScanResult.unavailable`
  names the list, so the tab says what may be missing. Do not add another list without the
  owner's agreement and the same shape of tests (`test/tomcatlist.test.ts`).
- Severity (`lib/severity.ts`) reads the same untrusted record, so it returns a level from
  a fixed set, a finite number and a source name that is one of ours, never a string from
  the record. A vector is parsed by a strict pattern and a score is only kept when it is
  within 0 to 10. A word nobody knows is no rating. Nothing is made up: a record with no
  rating is `null`, shown as Unrated, and never counted as low. The rating is stored in the
  cached `VulnRecord`, hence `RECORD_SCHEMA` in `cache.ts` (see Gotchas).
- Credentials for registries (`CARGOPEEK_REGISTRY_AUTH` or `_FILE`, the format of the
  `auths` of a Docker `config.json`; Vercel reads the same variables) are the operator's
  and live only in the gateway's memory: the browser sends none and never receives one,
  the startup log lists the registries and the kind of entry, never a value, and a bad
  entry stops the server at start with a message that names the key and the field and
  quotes no value (`parseAuth`). Rules that must hold: (1) a credential goes only to the
  exact registry origin it was written for, so a key with a path is refused (a path would
  quietly widen to the whole registry); (2) it is sent only after the registry answers
  401 (the challenge decides: Basic, Bearer, or a token service), so a registry that does
  not ask gets none; (3) a token service that is not on the registry's own origin gets
  the credential only when it is listed in that entry's `realms` (the built-in ones are
  `auth.docker.io` and `gitlab.com`), otherwise the request stops with a 403 that says
  so and the other server hears nothing; (4) a redirect (a blob in object storage) is
  followed without the credential, and, when a credential was used, streamed by the
  gateway and never handed to the browser; (5) an `http://` registry only with an
  `http://` entry in `CARGOPEEK_PRIVATE_HOSTS`; (6) every answer read with a credential
  is `Cache-Control: private` and carries `x-cargopeek-private: 1`, so no shared cache
  keeps what only the account could read and the scan waits for the button; (7) the
  messages never include the username or the password. `CARGOPEEK_ALLOWED_HOSTS` checks
  the `Host` header (a name rebinding to the instance from another site would otherwise
  borrow the credentials; it also covers `kind=config`); without it the server logs a
  warning, because anyone who can open the page can read what the account can read. The
  server has no login of its own: the operator puts it behind theirs. Do not widen any
  of this without tests in `test/auth.test.ts`.
- An account typed in the page (`src/lib/login.ts`, the `SignInForm`): a username and
  password, or a token, for one registry. It lives in the **memory of the page** and
  nowhere else: not `localStorage`, `sessionStorage`, IndexedDB, a cookie, the address,
  `history.state`, the Recent list, a log or a message. It is sent per request in the
  `x-registry-authorization` header (`Basic <base64 of the UTF-8 user:password>` or
  `Bearer <token>`; not `Authorization`, which a proxy in front of the page may use for
  its own sign-in), added by `apiFetch`, the one gateway caller, only to a `/api/registry?`
  URL whose `registry` is the signed-in one (never `search`, `config`, another registry or
  another origin; the direct `fetch(location)` of a blob has no header). The layer worker
  has a memory of its own, so `runWorker` hands it the header in the message (`auth`) for
  that one job. It is forgotten on reload or close, on **Forget**, after `IDLE_MS` (15
  minutes) without a request that used it (each `authHeader` call counts as use, and a
  clock that jumped counts too: a laptop that slept), and when the gateway answers an
  `manifests` or `blobs` error with `code: 'login'` (not a `has` lookup in another
  repository, which says nothing about the account). While signed in to a registry: the
  image is not added to Recent, the layer index is not written to IndexedDB (decided
  before the job, because the account may be forgotten while it runs), and `loadImage`'s
  in-memory cache is dropped on sign-out (`onSignOut`). Forget does not clear what the
  page already shows. The gateway treats it like the operator's account: only to the
  exact registry origin, only after a 401, a token service only on the registry's own
  origin or one of the built-in ones (`KNOWN_REALMS`: a typed account cannot use
  `realms`), a redirect without it, and it **replaces** the operator's account for that
  request. `parseLogin` is strict (length, scheme, base64, the first colon splits, no
  control characters) and a bad header is a 400 that quotes nothing; the answers are
  `Cache-Control: private, no-store` with `x-cargopeek-private: 1` (the scan waits for the
  button); the errors carry `code: 'login'` (rejected, no access, wrong kind of sign-in)
  and never the value; `CARGOPEEK_DISABLE_LOGIN` (`Policy.login`, in `kind=config`) makes
  the gateway refuse the header with a 403 and the page hide the form. The form is a
  `type="password"` field with `autocomplete="new-password"`, `data-1p-ignore`,
  `data-lpignore` and `data-bwignore` (a browser may still offer to save: it cannot be
  forbidden from a page), cleared as soon as it is sent. Do not add any persistence of it
  without the owner's agreement; tests in `test/login.test.ts` and `test/auth.test.ts`
  ("signing in from the page") hold all of this, and build the accounts from pieces.
- Every upstream URL (registry, token realm, redirect) goes through `checkUrl`
  and the public-address lookup. Never forward tokens across hosts.
- Private networks are opt-in, for self-hosting only: `CARGOPEEK_PRIVATE_HOSTS`
  (`[http://|https://]host[:port]`, `*.domain` needs a dotted domain). A
  trusted host skips the address check and may use plain HTTP when written with
  `http://`, but only when the registry the user asked for is itself trusted
  (`Scope.internal`): otherwise a public registry's token realm or redirect
  could reach an internal service. Redirects to trusted hosts are followed by
  the gateway, never handed to the browser. A bad value stops the server at
  start (`getPolicy()`). Do not widen this without tests in
  `test/server.test.ts`.
- `kind=has` (is a blob in a repository) sends one HEAD through the same
  `buildTarget`, token flow and `checkUrl` as every other kind, reads no body,
  and never follows the redirect (only the status of the first answer counts),
  so it adds no way to reach a new host. It sends layer digests to the
  registries of the candidate base images (Docker Hub, mcr, gcr.io), so a
  self-hosted instance can turn it off with `CARGOPEEK_DISABLE_BASES`
  (`Policy.bases`, the gateway answers 404 and the page stops asking).
- `kind=config` returns `{ vulnerabilities }` and nothing else, calls no upstream
  and takes no image, so it reaches no host. The page asks it once (`getFeatures`)
  to know whether the vulnerability check may run.
- Secrets: the scan runs in the browser and sends nothing anywhere. What is kept
  in the IndexedDB index is a `SecretHit` (rule, path, line, masked snippet):
  never the value of a secret. `snippetOf` masks the match and any other
  candidate in the same window, and `maskInstruction` masks the instruction text
  that the tab shows next to a finding (a `RUN` with `curl -u user:pass`, an
  `ENV` with a token), so the tab itself does not display what it reports. The
  one place that shows a value is `FilePreview`, opened on purpose by the user.
  Test fixtures build every token from pieces (`j('gh', 'p_', ...)`), or the
  push is flagged by secret scanning.
- Markdown of the tag comparison (`lib/markdown.ts`): it is made for pasting
  somewhere else, so values from the image are inline code (a fence one backtick
  longer than any run inside) or `plain()`-escaped, a table cell is one line with
  every pipe escaped, a block of code gets a fence longer than any run of
  backticks inside it, a mention is broken with a zero-width space, and the
  values of variables that `looksSecret` flags are written `(hidden)` in the
  table and in the `NAME=value` lines of the hint diffs. The entrypoint, the
  command and the other values are copied as they are. `test/markdown.test.ts`
  holds the hostile cases. Checked with markdown-it (GFM) on a hostile input: no
  tag, no link written by the image (a bare URL in plain text is auto-linked by
  the renderer, as its own text).
- The address of the image page holds the view (`tab`, `layer`, `dir`, `file`,
  `line`, `from`, `to`, `diff`, `path`). What comes from it is checked in `readView`
  before use: a tab must be one of `TAB_IDS`, a layer a step number the image
  has, a line a plain whole number, a path is only looked up in the filesystem of
  the image. Each tab reads only its own parameters (the `layer` of the Secrets
  viewer is not the `layer` the Files tab lists). It is written
  with `imageQuery` and `compareQuery` in `links.ts`, the only place that builds
  app URLs.
- Values the Secrets scan flags start hidden (`********`) in the Environment tab (list
  and history of a variable) and in the environment table of the tag comparison, with an
  eye button (`ui/RevealButton`, the one place the mask text lives) to show them; the
  copy button copies the real value. The Layers tab and the instruction chips are the
  history as recorded and show it as it is, as before. The copy of the build history as
  a Dockerfile (`lib/dockerfile.ts`) goes through `maskInstruction`, since it is made to
  be pasted elsewhere.
- Recent images (`lib/recent.ts`): the references this browser opened, kept in
  localStorage only (nothing is sent), at most eight. What comes back from storage is
  not trusted: an entry must be a string of at most 300 characters that `parseRef`
  reads back as itself, and it is drawn as text and linked through `imageLink`. A
  browser that blocks storage runs the page without the list.
- The file viewer saves a file as `text/plain` under `downloadName(path)`: the last
  part of the path with only `[\w.-]`, never a name or type the image chose.
- SBOM: built in the browser and saved as a blob download (`saveFile`, no
  request). It has no author and no serial number; licenses go in as names
  (`licenses[].license.name`), never as an SPDX id the package did not give, and
  the composition is `incomplete`.
- Tag comparison: the index keeps a 96 bit SHA-256 of the small files that may be
  compared (`wantsHash`: configuration, scripts, small executables outside the
  distribution directories, up to 256 kB), never their content. A digest of a
  whole file cannot give back a secret inside it. The contents shown in the diff
  window are read again from the layer on demand, as in the Compare tab, and
  rendered as text. Everything is computed in the browser and no request is new:
  two images of the same registry go through the same gateway.
- The self-hosted server serves GET and HEAD only, no dotfiles, no traversal,
  and sends the same headers as `vercel.json` on every response. Keep it free
  of runtime dependencies (`dist-server/index.js` imports only Node built-ins).
- The image cache (`server/cache.ts`, wired through `Policy.cache`): **optional and off**
  unless the operator sets `CARGOPEEK_CACHE_DIR` (`CARGOPEEK_CACHE_MAX_SIZE`, default 10GB,
  `unlimited` allowed, a size without a dir is an error). `policyFromEnv` never sets it, so the
  Vercel entry has none, and the dev server has none. It is a **shared cache**, so it follows
  rule (6) of the credentials: (1) only `kind=blobs` and `kind=manifests` are
  candidates, and a hit is answered only for a request **by digest** (`kind=has`, `tags`,
  `search`, `config` and a manifest asked by tag never are: the registry says what a tag means
  every time, and `has` asks about a repository, not about bytes); (2) a manifest read by tag
  is also stored under the digest the registry names in `docker-content-digest` (checked
  against the bytes, at most 4 MB and only when `Content-Length` is known), so a build can be
  opened by digest after its tag moved; (3) **nothing is stored that does not hash to the
  digest it is stored under** (`Tee` hashes while streaming, compares at the end and with the
  `Content-Length`, moves a temporary file into place with a rename; a mismatch is passed to the
  page and not kept; a failing disk never fails the download); (4) `cacheSpace` decides the
  part of the cache a request may use: **an account typed in the page (`fromRequest`) never
  reads or writes it** (null), a trusted private host or an operator account gets
  `registry-<16 hex of sha256(origin)>` (answered only for that origin, with the private
  headers: `x-cargopeek-private`, `private, max-age`), everything else is `public`; (5) the
  cache validates a space (`^[a-z0-9][a-z0-9-]{0,63}$`) and a digest (`sha256:` and 64 hex)
  itself, so a name cannot become a path; (6) with a cache the gateway reads a blob itself
  (`direct=1` is ignored for what it keeps), because it must see the bytes. The digest does
  not record which repository it came from: a digest names content, and the same layer of two
  repositories is one file. Whoever can write the folder changes what the instance serves.
  Do not widen any of this without tests in `test/cache.test.ts`.

## Design
- GitHub look. Colors come only from GitHub Primer tokens
  (`@primer/primitives`, MIT) and icons from `@primer/octicons-react` (MIT).
  `@primer/react` is not used: it is heavy and builds styles in ways that
  fight the CSP. Own custom properties start with `--cp-`. The one exception
  is the hue of the three icon layers (`--cp-layer-{blue,green,purple}-*`, fixed
  hexes in `:root`, the same in light and dark): they are the logo's colours, and
  the loading animation rebuilds the logo. Everything else in the scene is a
  `color-mix` of Primer tokens.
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
  were added) or a rule that fills it changes what it finds (the secret rules:
  the findings of a file are kept in the index, so a fixed false positive stays
  on every image already opened until the version moves); older records are
  then read again.
- The OSV record cache (`vulns` store) keeps `{ ...record, schema }`, and `vulnCache.get`
  returns nothing for a record whose `schema` is not `RECORD_SCHEMA` (2, when `rating` was
  added), so the record is fetched again. Bump it whenever `VulnRecord` or what `parseVuln`
  fills in changes. A stored record is not trusted either: it goes through the same shape.
- The Overview is the default tab and `viewurl` does not write `tab=overview` (`readView`
  falls back to it, `writeView` leaves it out), while `tab=layers` is now written like any
  other tab. Opening an image therefore asks for every layer at once through the Overview's
  `LayersGate` (as the automatic scan already did, so the transfer is the same for a public
  image), and an image over `LARGE_IMAGE` shows the size warning inside the Overview with
  the cards that need no layer still filled in. The tests of `viewurl` and the scripts that
  assumed the Layers tab as the first one had to change.
- The gateway holds no state, so a credentialed request that needs a token asks the token
  service again each time (an image of five layers made 7 token requests for its manifest,
  its config and its layers in the end to end check). A registry that rate limits its token endpoint is the case to watch.
  The same holds for an account typed in the page.
- The account typed in the page and the 15 minutes: the file viewer and the diffs read layers
  on demand, so "forget when the downloads end" would break them; the wait is reset by
  every use. An error `login` signs out for `manifests` and `blobs` only: the base image
  lookup (`kind=has`) asks other repositories of the same registry, and one the account
  cannot read must not sign it out. The page's `fetch` runs in the worker too, which has
  its own `login` module (empty) that the message fills with `adoptHeader`: an `apiFetch`
  in the worker finds the header through the same path as the page.
- The IndexedDB database is at version 2 (`src/lib/cache.ts`, stores `layers` and
  `vulns`); an old tab holding version 1 blocks the upgrade, which then runs
  without cache instead of hanging. The layer cache is at `CACHE_VERSION` 10 (the
  index gained `osRelease` and `packages`, then `secrets`; 5 is a rule fix; 6 added
  the `hash` of the files that tag comparison needs, on the entry; 7 added the rpm
  databases to `packages`, and `arch`, `size` and `license` on every package; 8 the
  libraries of applications: Maven, Go, RubyGems, Packagist, NuGet, and
  `unidentified` on a source for Java archives with no descriptor; 9 the Java
  libraries named by file; 10 the release of Apache Tomcat read from the manifest of
  its jars).
- rpm: the database is one header blob per package (`parseRpmHeader`: big
  endian, `il`, `dl`, entries of tag, type, offset and count, the data store).
  `rpmdb.sqlite` is read with `lib/sqlite.ts` (table `Packages`, the blob is
  column 1: `hnum` is stored as NULL, the integer primary key; a table that is
  missing throws, so a damaged file is reported and not read as empty). The WAL
  file of a database in WAL mode is ignored. `Packages` is Berkeley DB Hash
  (`lib/bdb.ts`: magic `0x061561` at offset 12 in either byte order, page size at
  20, `H_KEYDATA` and `H_OFFPAGE` with overflow chains, with guards against a loop
  and a size). `Packages.db` is SUSE's NDB: reported as unsupported ("was not
  read: ..."), never as an empty database. `gpg-pubkey` is skipped. The version is
  `[epoch:]version-release`, a zero epoch left out; `compareRpm` is rpmvercmp
  with the epoch and compares the release only when both sides have one. Checked
  against the real tools: the full SQLite database of Azure Linux 3.0 (79
  packages) and Mariner 2.0 (69) gave the same name, version, arch, size, license
  and source as `rpm -qa --qf`; Berkeley DB files written by `db5.3_load` (page
  sizes 512 to 65536, both byte orders, inline and overflow rows) the same as
  `rpm`; `compareRpm` agreed with `rpm.vercmp` on 4,010 random pairs. The
  Berkeley DB reader was never run on a real image database (the sandbox reached
  no RHEL 8 or CentOS 7 image), only on those files. Fixtures are in
  `test/fixtures/rpm/` with a README on where each came from.
- rpm and OSV: the convention is per distribution, learned from the public OSV
  bucket. AlmaLinux and Rocky Linux records use the binary package name and
  `epoch:version-release`; Azure Linux (`Azure Linux:2` is Mariner, `:3`) uses the
  source package name and `version-release` with no epoch and no dist tag (no
  Azure record has an epoch). `osvPackage` in `inventory.ts` does that;
  `ecosystemOf` leaves every other rpm system unchecked, and the tab says so
  ("`rpm` packages of X are not checked: OSV has no advisories cargopeek can
  match for this release"). Red Hat, Fedora, Amazon, Oracle and SUSE are listed in
  the Packages tab and not scanned. Not run against the real `api.osv.dev` (see
  Status).
- Package diff (`pkgdiff`): a package is kind, name and architecture; one version
  on each side gives added, removed, upgraded, downgraded or, when the two
  compare equal but are written differently, changed; several versions on a side
  (an npm package in two folders) give changed with both lists. The comparison
  runs per kind (deb, apk, rpm, PEP 440, semver). The hints cap their diff at 15
  lines and say "Showing 15 of N".
- The view in the address (`viewurl`, `useViewAddress`, `ImagePage`, `ComparePage`):
  the state is initialised from the address, the address follows the state, and the
  state follows the address when it changes from outside (back, forward, an edited
  hash). It is one hook, `useViewAddress`, and the page memoises its `view` on the
  fields the address holds only (a filter's text is not one), or typing would be a
  move. `synced` is the query of the entry the user is on as far as the page knows:
  the last one it applied or wrote. It is not the router's location, which can be a
  render behind: the History button of the file viewer does `close(); onHistory()`,
  and the dialog's `close` event comes after the click, so a rule that read the
  router's address pushed the same view twice (found in a browser, not by a test).
  `chooseMove` decides what a change does to the history: **push** for a place the
  user goes to (a tab, a folder, a layer, a path, a window opening), so Back walks
  back through them and does not leave the app (it used to `replace` everything, and
  Back left); **replace** when the address already means the view and only spells it
  differently (an unknown tab, a layer the image does not have), so tidying adds no
  entry; **back** (`navigate(-1)`) when a window closes and the entry before it is
  the one it opened from (`state.from`, written by the push, so it survives a
  reload), so closing is Back and no copy of the view is stacked; a window that was
  not opened here (a pasted link) closes in place. `overlayKeys` says which
  parameters make a window, per tab (`file`; `diff`; `layer`, `file` and `line`).
  Every window over a panel must be in the address: the file viewer opened from a
  Secrets finding used to be local state, and Back changed the tab under it, leaving
  an open `<dialog>` in a hidden panel that made the whole page inert. Windows that
  are not in a panel (`TagPicker`) are still local state. Only the parameters of the
  open tab are written. A layer is the step number its badge shows (`step.number`),
  not an index among the layers (`owners[i].layer.index`).
- Application libraries: found while the layer is indexed, with the same
  per-file lists as the system packages. Java: `META-INF/maven/*/*/pom.properties`
  inside the archive (`readJavaArchive`), nested archives up to depth 3, each up to
  128 MB (`MAX_NESTED`), 512 MB of archives in total, `pom.properties` up to 16 KB.
  Maven writes it into every archive it builds; **Gradle and Ant write none**, so the
  group of such a library is nowhere in the file. Those are named by their file name
  (`jarname.ts`), as a guess that every screen says: `readJavaArchive(bytes, name)`
  adds `{ kind: 'maven', name: artifactId, version, inferred: 'file-name' }` for an
  archive that has no descriptor of its own and holds no other archive (a fat JAR or a
  WAR is an application, its libraries are what counts; a nested jar is named by its
  entry name; `-sources`, `-javadoc` and `-tests` jars name nothing; a jar under
  `usr/share/java/` is left to dpkg, apk or rpm, which list it). The index keeps only
  that. The group is decided when the layers are replayed (`resolveGuess` in `replay`,
  so a better table needs no `CACHE_VERSION` bump): a table of well-known artifacts,
  by exact artifact id (a few by version, where the group moved: `hibernate-core` 6,
  `okhttp` 3, `jsch` 0.2, `asm` 4...) and by a few prefixes that no other project uses
  (`jackson-datatype-`, `netty-codec`...). **No broad prefix** (`spring-*` would match
  `spring-petclinic`), and nothing goes in unless the coordinate is certain; an
  artifact in two groups of the table is left out (a test fails on it). With a group,
  the name becomes `group:artifact` and the component gets `approximate: true`; without
  one it stays a bare artifact id (`hasNoGroup`): listed in the Packages tab as "Group
  unknown", never sent to OSV, counted in a notice. An exact descriptor wins over a
  guess for the same name and version, whichever layer comes first (`packagesOf` yields
  the exact ones first). Only names and versions go to OSV, as before. The SBOM gives
  such a library no purl and no `group`: `cargopeek:identified-by` and, when the table
  had one, `cargopeek:maven-group-guess`. A jar whose name gives no version (`app.jar`)
  is still "unidentified" (empty list), counted per layer (cap 200) and reported by
  `unreadNotices`. Checked against the jars of a Maven and a Gradle installation of the
  sandbox: of 365 jars, 108 had a descriptor, the first run of the table matched 84 of
  those, got 1 wrong (`jsch` 0.2 moved to another group) and did not know 22; after
  adding what that sample showed, 100 right, 0 wrong, 7 unknown (not independent: the
  table was fixed with the same jars). The other 257 jars, Gradle's own distribution,
  gave 37 with a known group and 218 by name only (its `gradle-*` internal jars).
  **Apache Tomcat** is the case no table can reach: its distribution jars (`lib/*.jar`,
  `bin/*.jar`) are built with Ant, have no `pom.properties` and no version in the file
  name (`catalina.jar`), so every Tomcat image used to show them as unidentified and no
  vulnerability. The manifest names the release: `Implementation-Vendor: Apache Software
  Foundation` with `Implementation-Title: Apache Tomcat` (or `Apache Tomcat Bootstrap`) and
  `Implementation-Version`; the API jars (`servlet-api`, `el-api`, `jsp-api`...) and
  `tomcat-jdbc` have only the OSGi headers, so `Bundle-SymbolicName: org.apache.tomcat[.-]*`
  with a `Bundle-Version` of release 7 to 12 also counts (the range keeps Tomcat Native
  1.3.x out). `readJavaArchive` reads `META-INF/MANIFEST.MF` (main section only, up to
  256 kB, `parseManifest`) for an archive with no descriptor and no nested archive, and
  `tomcatFromManifest` gives one package for the install, `org.apache.tomcat:tomcat`
  (`TOMCAT_SERVER`, `isTomcatServer`), however many jars carry it: the replay merges them by
  name and version. It is checked against **`Bitnami`/`tomcat`** (`ecosystemOf`, `osvPackage`),
  not against Maven: for the recent Tomcat CVEs OSV has records only there (`BIT-tomcat-2026-N`
  with the CVE as alias, SEMVER ranges on the upstream version, `database_specific.severity`),
  and a query for `org.apache.tomcat:tomcat-catalina` and the like finds nothing for them. For
  older releases Bitnami was a superset of the Maven GHSA records in the two versions tried
  (10.1.20: 46 of 46; 9.0.50: 80 of 81, the missing one CVE-2023-24998), so Maven is not asked
  as well: two ecosystems for one install would list a CVE twice. `compareVersions` takes
  `Bitnami` as semver. A jar under `usr/share/java/` (name `null`) is never read as Tomcat: a
  distribution backports fixes under the same version, so the upstream advisories would
  mislead there. The `tomcat-embed-*` jars of Maven Central have the same manifest, so an
  embedded Tomcat (also nested in a fat JAR or a WAR) is checked as the server: a CVE that
  concerns only the distribution (an installer, the Windows service) can show for an
  embedded copy, the small price of finding the ones that do apply. OSV lags the project: the
  Bitnami records of November 2026 were published 8 days after the CVEs (CVE list 19 November,
  OSV 27 November), and CVE-2026-136767 (published 15 December) was not in OSV at all three days
  later, so the Tomcat component is also checked against the project's own list (the Security
  rules, `lib/tomcatsec.ts`). That list is the `<section name="Fixed in Apache Tomcat X">` blocks of
  `xdocs/security-<major>.xml` of the `apache/tomcat-site` repository (branch `master`, not
  `main`): each entry is `<p><strong>Rating: title</strong> <cve>ID</cve></p>` followed by an
  `Affects:` line (`A to B`, one release, `A-B` in the old pages, comma lists, a `?` for unverified,
  and lines about OpenSSL or Debian that are not Tomcat releases and are skipped). Releases compare
  with `compareTomcat` (M and RC before the release, numbers as numbers: semver would put M10 before
  M2) and the record carries `semverOf(fixed)` for `fixedVersion`. The record's id is the CVE, so
  `buildFindings` merges it with OSV's Bitnami record of the same CVE (the worse rating wins, the
  nearest fix wins). Checked on the real pages of branches 7 to 11: 10.1.60 gives 32 CVEs, the 16
  that OSV gives and 16 more, none of OSV's missing; the pages hold 95 to 205 `<cve>` tags each,
  mostly CVEs named inside a paragraph or listed twice, and the only entry of a "Fixed in"
  section the parser leaves out in branches 7 to 11 is CVE-2018-8014 (a 9.0.9 that was never
  released, with no `Affects:` line). A section named for two releases
  ("8.5.5 and 8.0.37") gets the one of the installed release's series and no anchor. The rating
  is the team's own word (Important is high, Moderate medium), a different scale from Bitnami's
  (which called CVE-2026-118028 critical): the label says where it comes from. Go: `.go.buildinfo` of an
  ELF (`mayBeGoProgram`: execute bit, 512 kB to 256 MB), Go 1.18 and later (the
  inline-strings form), the `stdlib` package comes from the Go version, versions lose
  the leading `v` for OSV (`osvPackage`). RubyGems from `specifications/*.gemspec`
  (path only), Packagist from `vendor/composer/installed.json` (`dev-` versions
  skipped), NuGet from `*.deps.json` (type `package`). Versions compare with
  `compareMaven` (a port of Maven's `ComparableVersion`), `compareGem` and semver.
  Not run against real Go binaries in the sandbox, and the real OSV was
  not reachable: the ecosystem strings `Maven`, `Go`, `RubyGems`, `Packagist` and
  `NuGet` and the Maven name form `group:artifact` are the documented ones.
- Vulnerabilities: the scan starts by itself (see the OSV security rule for when it
  waits), because it needs every layer. Package lists are per file (`path`): a
  later layer that writes the same path replaces it, a whiteout or an opaque
  directory removes it (`applyWhiteouts` in `inventory.ts`), so the inventory is
  the final filesystem. dpkg and apk advisories are written against the source
  package (`Source:`, apk `o:`), so components are grouped by it. Python names
  come from the `*.dist-info` directory name, not from reading METADATA. OSV
  `querybatch` only returns ids, so every id is fetched (`/v1/vulns/{id}`) and
  cached by id and `modified`. A fix is the nearest `fixed` event above the
  installed version (`fixedVersion`), which needs the per-ecosystem comparison in
  `versions.ts`. Findings are merged by CVE across records (GHSA, DSA, USN...); a
  record that bundles several CVEs (DSA-1819-1 lists 8) counts for each, and the
  title comes from the record about that CVE alone (`DEBIAN-CVE-*`), not from the
  bundle. The layer that "introduces" a finding is `Component.layer`, the first
  layer with the exact name and version, not the layer of the package database
  file (dpkg `status` is rewritten by every layer). The tab has four views over
  the same findings (vulnerability, component, layer, and image when the base images are
  known); the filters apply before
  grouping, and the "clean components" of the component view come from the whole
  scan so a filter never makes a component look clean (the image view does the same: with
  no filter a clean base image is listed as clean, with one it is left out, never shown as
  clean). The image of a finding is the group of `BaseGroup` (`lib/bases`, the same as the Layers and
  History tabs) that holds `Component.layer`, so a package a later step upgrades is that
  step's, and a layer that no known base image holds is "this image", also when it really
  came from an internal base cargopeek does not know (the label's tooltip says so). The
  labels and the view need no request of their own: they read the lookup of `useBaseImages`,
  so nothing new leaves the browser, and they are absent while it runs, when it found nothing
  and when `CARGOPEEK_DISABLE_BASES` is set. What a rebuild may settle is only counted from the
  findings that have a `fixedIn` in a base image: the page cannot look at a newer tag of the
  base, so the text says "may".
- Secrets: three sources of findings, one list. The environment (`scanEnv`, every
  `ENV` event so a secret replaced later is still reported, `presence`
  final or replaced) and the build history (`scanHistory`, reads the raw
  `created_by` because BuildKit's `RUN |2 A=1 B=2 /bin/sh -c` build arguments
  are cleaned out of `Step.args`; skips `ENV`, the env scan has it) need no layer.
  The files are scanned by `indexLayerStream` while it reads the layer: a file is
  read once and shared with the account and package parsers (`readContent` is
  single use). The index keeps `secrets: SecretHit[]` (cap 2,000 per layer, 20
  per file). Rules: token formats with a fixed prefix and a keyword prefilter
  (lowercased text, `includes`, optional `requires`), private keys (a header
  needs a body of 64+ base64 characters, or it is a manual), URL credentials,
  Authorization headers, and `name = value` settings only in configuration-like files (`isConfigLike`:
  extensions, dotfile names, anything under `etc/`), where the name is
  normalised (`spring.datasource.password`, `clientSecret` to `UPPER_SNAKE`) and
  tested with `looksSecret` from `env.ts` (shared with the Environment tab; its
  pointer suffixes `_FILE`, `_TTL`, `_POLICY`... say it is not the credential).
  Password hashes (`etc/shadow`, `.htpasswd`) are deliberately not reported: a
  hash is not a credential anyone can use as it is, and a shadow file in a base
  image is normal.
  Settings run only on lines with a secret-like word, skip comments (`#` after a
  space, `;`, `//`), bare values assigned to `$variables`, placeholders, templates
  and references (`isPlaceholder`, `isReference`). A shell parameter expansion
  is not an assignment (`expansionValue`): the message of `${NAME:?msg}`, the
  alternative of `:+` and the offset of `${NAME:0:4}` are skipped (the entrypoint
  of every database image has `: "${MYSQL_PASSWORD:?Need to set ...}"`), and the
  default of `:-` and `:=` is judged without the operator and the brace. That
  default is only seen when the expansion is not the value of another
  assignment (`: "${X_PASSWORD:=pw}"` yes, `PASSWORD="${X:-pw}"` no: the outer
  value contains `${`, is a placeholder, and the pattern consumed it). Path rules (`id_rsa`, `.netrc`,
  `.env`...) apply only when the content scan found nothing in that file. Noise
  is skipped by path (`isNoise`: `usr/share`, `usr/lib`, `node_modules`...) and
  by name (`nsswitch.conf`, `openssl.cnf`: they ship samples that looked like
  passwords on every real image tried). A finding under a test, example, doc or
  `snakeoil` path is `low` (`isSamplePath`). Overlapping candidates keep the
  most severe. The presence of a file finding (`withPresence`) is `final`,
  `replaced` or `deleted` from `findNode` and `FsNode.layer`, and is only
  computed when some file has a finding. The tab builds both branches of
  `LayersGate` (`partial` and `children`) with the same component so its filters
  survive the layers arriving. Scan speed: about 80 to 100 MB/s of scannable text
  (35 MB/s on property files that all mention a secret word), 1.8 s for a
  83 MB layer of 9,000 text files in Node.
- Compare and History: layers carry no content hash, only tar headers, so a path
  is "modified" when a layer wrote it again (`layer` of the node differs), and
  `aspects` (size, mode, owner, target, time) say how. A rewrite with identical
  headers is kept and flagged, never dropped, because the content may differ.
  Directories only count when their own mode or owner changes (`applyLayer`
  bumps a directory's `layer` whenever anything inside it is written). The
  snapshots are the merged tree after layer N (`applyLayer` replayed, files
  referenced and directories copied, because only directories are mutated in
  place). A file deleted by a whiteout on a parent directory is not in
  `Change[]` (only the direct child is), so `fileHistory` replays the layers and
  looks the path up each time instead of reading `changes`. `indexPaths` leaves
  directories out: every layer repeats its parents. The diff compares text
  only (no NUL byte, 1 MB, the limit of `extractFile`), caps Myers at 2000
  edits and falls back to one block (`coarse`). `FileDiff` loads both versions
  with `loadText` from the layer that wrote each (`state.layer`), which is the
  index into `owners`, so a deleted file is read from the layer before the one
  that deleted it.
- `LayersGate` mounts its content the first time its tab is shown and keeps it,
  so the merge or the path index is not computed for a tab nobody opened. Each
  tab has its own "load files" confirmation state. The progress card is drawn
  by the page, above the tabs, whenever any layer is queued or loading, whichever
  tab asked (the Layers timeline, the scan, a gate): the gates only show the retry
  and the size warning. It waits 300 ms (`useDelayed`) so a layer from the cache
  does not push the page down and back up.
- Layers carry numeric uid and gid, and usually no names. Names come from the
  last `/etc/passwd` and `/etc/group` any layer wrote, read by the worker while
  indexing. In the Layers tab that is best effort: names appear once a layer
  with the account files has loaded.
- Base images (Layers tab): an image does not record its parents, but a registry
  keeps every layer of every image under the repository it was pushed to, so
  `findBases` asks `kind=has` whether each candidate repository holds our layers
  and the length of the shared prefix gives the chain. Foundations (debian,
  ubuntu, alpine first, the rest only if none of those holds layer 0) are asked
  at the first layer; derived repositories (buildpack-deps, python, node, the
  dotnet images...) at the first layer no foundation covers; then the prefix is
  found by climbing in growing steps and bisecting. A layer goes to the
  repository with the shortest prefix that covers it, ties to the more basic
  (earlier in the list). A repository holding every layer is a descendant (or the
  same image) and is dropped, which is what keeps `dotnet/sdk` from being
  reported as a base of `dotnet/aspnet`. Layers under 100 bytes (empty tars) are
  never asked about. Only the label `org.opencontainers.image.base.name` can add
  a repository outside the lists, and carries a tag. Metadata steps go to the
  group whose layer is closer in time (`assignSteps`). Any failure, or no match,
  leaves the flat timeline. The result is cached in memory per layer list; the
  gateway also sets `max-age` and `s-maxage` on the answer. The History tab groups
  the events of a path with the same groups (`groupOfLayer`), leaving out the
  images that do not touch it.
- Environment: no layer is read, only `config.config.Env` and the `ENV` steps of
  the history. `buildEnvHistory` replays the steps in order and expands each
  instruction against the environment from before it (BuildKit records
  `ENV PATH=$PATH:/x` as written, legacy builders record it expanded and
  unquoted). The config value always wins, so a replay that falls short
  (a build `ARG`, odd quoting) still shows the real final value, and a variable
  the replay made up that the config lacks is dropped. A variable with no `ENV`
  step is shown as `default` (event with `step: null`). `looksSecret` is a guess
  from the name only, and ignores names that point at a credential
  (`*_FILE`, `*_PATH`, `*_CONFIG`...) and empty values. The "possible secret"
  label of a variable is not `looksSecret` on its own: it is the Secrets scan
  (`scanEnv`) reporting that variable at the step that set the value shown, so the
  two tabs never disagree (`JAVA_OPTS=-Dapp.password=...` and a token with a known
  format are flagged in both). A setting found inside a variable has its own rule,
  `env-setting` ("Password or secret in an environment variable"), because it is
  not in a configuration file.
- Tag comparison tabs (`ComparePage`): the page computes each comparison once and
  hands it to its tab and to the counters and the Overview cards. The layers are
  read from the page, not from a tab: a `LayersGate` with `active` and a child that
  renders nothing sits above the tabs and shows only the size warning and the retry
  button, so the Overview, the counters and the Hints work whichever tab is open,
  and the tabs that need the layers show `Waiting` while `files` or `packages` is
  null. A panel is drawn the first time its tab is shown and kept. The tab and the
  open file are one state (`CompareView`) written into the address with the same
  `synced` and `searchNow` refs as the image page; a file belongs to the Files tab,
  a link with `file` and no `tab` opens Files (links written before the tabs), and
  opening a file from a hint switches to Files. `diffImages` lists every file that
  differs (`other.items` has no cap any more, `other.total` is its length), the
  tab pages them 200 at a time. `layerdiff` lines the two histories up by
  `op` and `args` (longest common subsequence), pairs what is left in each gap by
  the kind of instruction, and calls a step with the same text and another layer
  digest `rebuilt`; it needs no layer. `vulndiff` and `secretdiff` key a finding by
  id, ecosystem and package name (not the version: an upgrade that did not fix it
  is unchanged), and by source, rule, name, path and masked sample (not the line)
  respectively. The secrets of the files need the merged trees, which
  `compareImages` returns in `trees`, for `withPresence`. The scan of two tags is
  `usePairScan`: both inventories from the same unit states, the second image
  looked up after the first so the records are in the cache. The Markdown does not
  include the build steps, the vulnerabilities or the secrets.
- Tag comparison (`ComparePage`): the page loads image A, then image B on A's
  platform, and reads both through one `LayerStore` over `pairLayers` (layers
  deduplicated by digest, so the shared base is read once; the unit keeps an
  image whose repository holds the blob). Every per-image array (`owners`, the
  layers handed to `mergeLayers`, the digests for `digestOf`) follows the
  image's own owner order, which is what `FsNode.layer` indexes, so `FileDiff`
  gets `owners` for the first image and `afterOwners` for the second. Same layer
  digest in both images means the same entry, skipped; otherwise a file differs
  when its hash differs, or its size when one side has no hash. A file with the
  same size and no hash on a side is counted as `unverified`, not reported.
  `classifyFile` is by path, mode and size only (it also runs in the indexer, which
  does not know the config): the entrypoint category adds the paths of the
  Entrypoint and Cmd of both images (`startPaths`, a bare name is looked up in
  the usual `bin` directories) and the targets of the links among them
  (`followLinks`, because `/entrypoint.sh` is often a link). A script that lost
  its executable bit no longer looks like one, so `diffImages` classifies by
  either side. The environment is compared by name and nothing else: a variable
  that went away and one that appeared are two rows (deleted, added), never a
  rename. An earlier version paired them (`_FILE` suffix, same value, shared words)
  and said "now read from a file"; a name says nothing about what the image does
  with the value, and a guess that is wrong misleads more than two plain rows.
  A modified variable marks what differs inside each value (`inlineDiff` in
  `lib/diff.ts`: tokens of words, spaces and single characters, a slash with the
  word after it, Myers on what is left after the common start and end, `null` when
  the two share no word or are too different), drawn by `shown` in `TagSections`
  with `word is-del` and `word is-add` spans (Primer `diffBlob-*Word-bgColor`).
  `listDelta` (`env.ts`, used by the Environment tab) only reads a value as a list
  when every entry is an absolute path: `CATALINA_OPTS=... -XX:-Use...` has a
  colon and is not one. `envReferences`
  reads names from text (`$NAME`, quoted `'NAME'`, `process.env`, `os.environ`,
  `getenv`...) and leaves out shell variables. A tag that does not exist gives
  the registry's 404 as an error box and a console line: not a bug.
- The layer worker must not need an API that only exists in a secure context. A
  self-hosted instance on an internal host over plain HTTP is not one, and there
  `crypto.subtle` is `undefined`: `contentHash` falls back to `sha256.ts` (same
  digest, tested against Node's). The first version of the tag comparison used
  `crypto.subtle` directly and every layer with a script or a configuration file
  failed with "Cannot read properties of undefined (reading 'digest')" there; try
  any new browser API from `http://<non-loopback ip>:4173`, not only from
  localhost. The copy buttons use `navigator.clipboard?.`, which only degrades.
- Image cache, what bit while building it: (a) a page that reads a response with a
  `Content-Length` has every byte before the server has ended the response, and the `Tee`
  moves the file into place in `_flush`, so a second request a few milliseconds after the
  first can still be a miss (harmless: it is passed through and the entry is already
  being kept; the HTTP test waits for the entry). (b) `fs.mkdirSync(path, { recursive: true })` on
  a **read-only** file system reports `ENOENT`, not `EROFS`: the startup check creates the
  directory recursively and then the `tmp` folder with a plain `mkdirSync`, so the message names the real
  cause (checked in an `unshare -rm` namespace with a read-only bind mount). (c) A named volume
  takes the owner of the path it is mounted over in the image, which is why the `Dockerfile` makes
  `/cache` owned by `node`; a bind mount keeps the host owner and needs a `chown 1000:1000`. (d) The
  server's index is its own: two servers on one folder do not know of each other's files or of the
  total, so the docs say one server per folder. (e) `Readable.toWeb` cancels the `Tee` when the
  page goes away: `_destroy` removes the temporary file once its stream is closed (it may
  still be opening), and the upstream download stops through `pipeline`.
- Release workflow (`release.yml`): a tag or a release created with `GITHUB_TOKEN` does **not** start
  other workflows (GitHub does not chain them through that token), so `docker.yml`'s `v*.*.*` trigger
  never fires for a release made by the workflow and the workflow builds its own image; `docker.yml`
  is for a tag pushed by hand. The image is pushed before the tag so a failed build leaves nothing to
  take back, and a run repeated with the same version pushes the same tags again (no guard against
  overwriting an existing image tag: a version already published from another commit would be
  replaced, so do not reuse a version). The release is created through the REST API (`target_commitish`
  is the commit, which creates the tag as a lightweight tag) and the workflow checks the tag points at
  that commit. `ci.yml` is called with `secrets: inherit`; the called file's `github.workflow` is the
  caller's name, which keeps its concurrency group apart from the CI of a push (otherwise a release
  would cancel the CI of `main`). The version typed is passed through `env` and never interpolated in a
  script, and `scripts/release.mjs` never prints what was typed except with every character outside
  `[A-Za-z0-9._+-]` replaced and cut at 40. The notes are GitHub's own (`releases/generate-notes`: the
  merged pull requests since the previous release, so the first release lists all of them); there is no
  `.github/release.yml`, since the pull requests carry no labels to group by. The sandbox proxy refuses
  tag creation (`git push` of a tag and `POST /git/refs` give 403), so the owner makes releases from the
  Actions tab, not from a session.
- `worker.onerror` (`runWorker` in `layers.ts`) is not a layer error: the worker
  sends its own errors as messages, so this is the script not loading or throwing
  while it starts, for every layer at once and before any byte arrives. A tab left
  open across a deploy asks for the old `worker-<hash>.js`, which no longer exists
  (the static server answers `text/html`, a module worker refuses that type): the
  card shows 0 B and every layer in error. The message says to reload and gives the
  ErrorEvent message when the browser has one. Reproduce it by renaming
  `dist/assets/worker-*.js` while a page is open in `vite preview`.
- Tags: a registry can hold thousands of machine-made tags (commit ids such as
  `amd64-3f9c...`, cosign `sha256-....sig`). `distroless/static-debian12` has
  18,471 tags, 24 of them real. They are hidden behind a toggle (`classifyTag`
  kind `hash`). Pages load one after another up to 40, then "Load more".
- `vite.config.ts` builds the frontend, and the server with `vite build --ssr`
  (`copyPublicDir` is off for it, or `theme.js` lands in `dist-server/`). The
  server imports `vercel.json` with `with { type: 'json' }` and
  `resolveJsonModule`.
- Behind an outgoing proxy, name resolution happens on the proxy, so the
  gateway's public-address check cannot protect. The docs say so.
- The Docker image copies `package.json` only to keep `"type": "module"`. If
  the runtime stage ever needs a dependency, the zero-dependency design is
  broken: fix that first.
- The docs pin `mkdocs-material` (maintenance mode, end of life announced for
  May 2027 with Zensical as the successor reading the same `mkdocs.yml`). CI
  builds with `--strict`, so a broken link fails the pull request.
- Loading animation (`CargoScene`): one cycle is 8.995 s, every animated element
  shares the same duration and iteration count, so all stay in step with no JS.
  A cycle: a grey container waits at the dock, the hook takes its top layer,
  crosses, lowers and releases it on the belt (bottom layer first, colour fades
  from grey to the layer's own hue while it travels), then the belt carries the
  finished container away while the crane returns and the next grey one slides
  in. Each layer has up to four copies (dock, hook in grey, hook in colour, belt)
  that swap with hard opacity jumps, so the handoffs are seamless. The last
  keyframe of every track equals the first (the loop has no seam). Only
  `transform`, `opacity` and `stroke-dashoffset` are animated (no layout, no
  `var()` or `url()` inside keyframes, which `test/scene.test.ts` checks). The
  belt marks move by a multiple of their period, so they stay locked to the
  container. Under `prefers-reduced-motion` the animation is off and the base
  styles are a coherent still frame (finished container on the belt, empty hook
  up). Changing a duration, a distance or a colour step means editing
  `scene-css.ts` and running `npm run scene`; changing a size means `scene.ts`.
  The geometry assumes a 330 by 168 view box: the tests check clearances, that
  the container is off-screen when it arrives and leaves, and that exit and
  arrive distances are multiples of the dash period.
  The scene is also the progress bar. The card shows it at 330 px (the view box
  at 1, `.cargo-scene`) and `CargoScene` takes `percent`: a rail along the lower lip
  of both belts (`RAIL`; `railFill` fills the feeder first and then the exit belt as
  one bar, the gap counting for nothing). The fill of the rail is a full length rect
  scaled from its left end, through React's `style` prop (a number we compute,
  through the CSSOM, so the CSP is untouched) so a CSS transition can slide it; the
  test only allows that `transform: scaleX()` in the markup. To the left of the scene
  (`.loadcard-readout`) are `PercentRing` (a `pathLength` 100 circle with a
  `stroke-dashoffset` and the number, "100%" set smaller, `is-full`, to stay inside
  the ring) and the figures, one `<li>` per line (bytes, layers, speed, time left;
  `.loadcard-stats` keeps a minimum height so a line that appears later, the speed,
  does not move the card). A first version drew the ring in the crane's cab and the
  figures under the belt, with the scene at 1.4 times: too big, and the cab was too
  small to read. The percentage is not animated by keyframes and does not drive the
  crane, which keeps its own cycle. The static parts (`Backdrop`, `Load`) are `memo`,
  so an update redraws only the rail. The scene is `aria-hidden`; the real
  `role="progressbar"` (`ProgressBar` in `.loadcard-bar`) is visually hidden while the
  scene shows and comes back, with the ring and the figures, below 640 px, where the
  scene is `display: none`. Between 640 px and the width where the readout and the
  scene no longer fit in one row (`flex-wrap` on `.loadcard-head`), the readout goes
  above the scene. The belt is 12 units thick and the dashes run at 3.6, above the
  rail (6.6 to 11). To look at the card at a chosen percentage, serve a registry whose
  big layer is released by a control request (the buffers of the streams hold the last
  25 percent or so back, so the high end is set by hand in the DOM to check the
  layout) and restart `vite preview` after every build, which caches the file list.
- File viewer (`FilePreview`, `CodeView`): the text is one `<pre>` with the tokens as
  spans and real line breaks, so what is copied is the file. The line numbers are a
  separate sticky column (`user-select: none`), one `<pre>` of numbers, not an element
  per line. A line is `--cp-line` (20px, CSS only) high and never wraps, so a line
  sits at a known offset: the marked lines are absolute bands behind the text (and
  again in the gutter, which is opaque), set with `--cp-from` and `--cp-lines` through
  the `style` prop (custom properties go through the CSSOM, the CSP allows it). The
  clicks on the numbers read the line height back from the computed style, so
  `line-height` must be set on the containers (`.code-body`): it once came from the
  `body` (21px) and every click landed one line off. Marks (`lib/lines.ts`):
  `done` plus the range Shift moves from `anchor` to `focus`; Shift replaces only that
  range, Ctrl settles it and toggles a line, a plain click on the only marked line
  clears it. Search: Ctrl or Cmd+F is caught on the document (the focus may be on the
  body) while the viewer shows text; offsets come from `findAll` (a regular expression
  with the term escaped, so letter case does not move offsets) and become `Range`s by
  walking the text nodes (a match can span tokens), painted with the CSS Custom
  Highlight API (`::highlight(cp-find)`, `cp-find-current`). Without the API the line
  of the current match gets a band: selecting the match instead takes the focus out of
  the search box. The text and the colours are two steps (plain first, tokens when
  `highlightText` resolves), `content` is memoised so marks and search do not render
  the tokens again. Limits: 300,000 characters and 3,000 per line to highlight, 10,000
  matches. `Modal` closes on a click only when the press also began outside the box:
  the end of a text selection dragged out of the window is a click on the `<dialog>`
  too. Escape closes the search first (`onCancel` and the input's `keydown`).
  Opening from Secrets passes `line` (marked, scrolled into view); line numbers there
  count `\n`, like `countLines`.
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

Self-hosting, Docker, CI/CD and docs were added after that (branch of PR #3):
- Verified in the sandbox: typecheck, 42 unit and integration tests (the server
  tests use a fake registry and object store on loopback), both builds, the
  built server run from a copy of `package.json` + `dist/` + `dist-server/`
  (headers, healthz, brotli, 304, traversal, a bad `CARGOPEEK_PRIVATE_HOSTS`
  exits 1), the 36 scripted UI checks against it on real public registries,
  `actionlint` on the workflows, and `mkdocs build --strict`.
- Also verified: a real `docker build` (about 170 MB, build 14 s), the image run
  read-only with `--cap-drop ALL` as uid 1000, healthy, and answering a real
  manifest from gcr.io (the build used a test copy of the Dockerfile with the
  sandbox proxy and CA added; the committed one is unchanged).
- Not verified: the workflows on GitHub (action versions pinned by major tag
  from memory), the multi-arch build and GHCR push, the Pages deploy, the
  Kubernetes and reverse proxy examples in the docs, and the trusted-host
  policy against a real private registry (Harbor, Nexus, Artifactory, GitLab).
- One-time setup by the owner: Pages source "GitHub Actions", and make the GHCR
  package public. There is no LICENSE file yet.

Vulnerabilities tab (v0.2, first slice, branch after PR #3):
- What it does: explicit "Scan" button, reads every layer, builds the package
  inventory (dpkg, apk, Python, npm, os-release), asks `api.osv.dev` from the
  browser, lists CVEs with title, link to cve.org, a "How to fix" link (distro
  tracker, GHSA or the record's advisory) and the version that fixes it.
  Group by vulnerability, component or layer, and a link on each finding to the
  layer that introduces it (opens it in the Files tab).
  Not yet: severity, filter by package type, rpm, Java, Go, "resolved in a later
  layer", an off switch for self-hosted instances.
- Verified in the sandbox: typecheck, 85 unit tests (parsers, whiteouts, version
  comparison, OSV client with a fake `fetch`, findings, grouping, links), a real `tar`
  through the layer indexer, the tab in `vite preview` with the production CSP
  and no violations (real layers of `gcr.io/distroless/static-debian12`,
  `mcr.microsoft.com/dotnet/runtime-deps:8.0-alpine` and
  `mcr.microsoft.com/azurelinux/base/core:3.0` for the rpm notice; OSV answers
  faked in the browser; the three views, the layer link into the Files tab and
  the filters were driven the same way on distroless), and `parseVuln` plus
  `fixedVersion` over 32 real OSV
  records taken from osv-scanner's test data (Debian DSA/DLA, Alpine, PyPI, npm).
- NOT verified: any call to the real `api.osv.dev`, because the sandbox network
  does not allow it. Check these first: (1) browser CORS on `POST /v1/querybatch`
  and `GET /v1/vulns/{id}` (if blocked, the scan says "Could not reach
  api.osv.dev" and a gateway route would be needed); (2) that the ecosystem
  strings are accepted: `Debian:12` and `Alpine:v3.x` match real records,
  `Ubuntu:22.04:LTS` is a guess (osv-scanner also uses `Ubuntu:22.04`; matching of
  records ignores `:LTS`, but the query form is untested); (3) the source package
  name and version that dpkg and apk advisories expect; (4) real titles
  (`DEBIAN-CVE-*` records have no `summary`, the title is the first sentence of
  `details`); (5) Docker Hub and ECR Public gave 429 in the sandbox, so npm and
  pip detection ran only against a synthetic tar, not a real Node or Python image.

Compare and History tabs (v0.2, second slice):
- What it does: Compare picks two layers (default: the last one against the
  one before), lists added, modified and deleted paths with filters and a
  search, and opens a unified diff of each file in a dialog. History searches
  every path that any layer writes or deletes (not only the final filesystem),
  and shows a timeline of the layers that add, rewrite or remove one path with a
  diff of each version against the last. Both have a History button that jumps
  to a path, also from the Files preview.
- Verified in the sandbox: typecheck, 106 unit tests (the diff against a minimal
  LCS on 200 random edits, a 60k-line file in well under a second, comparison in
  both directions, whiteouts on a parent directory, re-added paths, path
  index), and in `vite preview` with the production CSP and no console errors,
  light and dark and a 390 px viewport, on a synthetic 5-layer image served by a
  fake registry (private host policy) and on real
  `mcr.microsoft.com/dotnet/aspnet:8.0-alpine` and
  `gcr.io/kaniko-project/executor` (compare 160 ms, timeline 60 ms).
- Not done: word-level highlighting inside a changed line, a diff of two images
  or tags, content hashes in the index (they would make "modified" exact and
  allow "wasted space", but change the index shape: bump `CACHE_VERSION` and
  every layer is read again).

Environment tab (v0.2, third slice):
- What it does: lists the variables of the image with the step that last set
  each one, a "changes" count, a possible-secret flag, an expandable evolution
  per variable (added or modified at each `ENV` step, entries added or removed
  for `:` lists such as `PATH`), an "As of" step menu and a name or value filter.
  No layer download.
- Verified in the sandbox: typecheck, 118 unit tests (parsing, expansion,
  replay, final-value override, listing as of a step), and in `vite preview`
  with the production CSP and no console errors, light, dark and 390 px, on the
  fake registry with `ENV` steps (`$PATH` expansion, add then modify, an empty
  value, a secret-looking name), and on real
  `mcr.microsoft.com/dotnet/aspnet:8.0-alpine` and
  `gcr.io/kaniko-project/executor`.

Base images (v0.2, fourth slice):
- What it does: the Layers timeline is grouped by the base image each layer comes
  from (`alpine`, `dotnet/runtime-deps`, `dotnet/runtime`, then this image),
  header rows that fold, metadata steps placed by time, "Looking for base
  images" while it runs, flat list when nothing is found, it fails or it is off.
- Verified in the sandbox: typecheck, unit tests for the prefix search against a
  registry model (chains, ties, descendants left out, the image's own repository
  left out, label base with tag, empty layers, the less common foundations only
  when needed, errors) and for step placement; gateway tests for `has` (HEAD
  only, no redirect followed, not for untrusted registries, the off switch);
  and in `vite preview` with the production CSP against real registries:
  `mcr.microsoft.com/dotnet/aspnet:8.0-alpine` (alpine from Docker Hub, then
  runtime-deps, runtime, this image: 35 lookups, 3.7 s), `dotnet/sdk:8.0`
  (debian, runtime-deps, runtime, aspnet, this image), `dotnet/runtime:8.0-alpine`,
  and a flat result for `gcr.io/kaniko-project/executor` and distroless. Light,
  dark, 390 px, fold and unfold, off switch.
- Not verified: Docker Hub images as the viewed image (`python`, `node`, `nginx`
  gave 429 in the sandbox), any image that sets the base.name label, the lookup
  on Vercel (function invocations: about 35 per image view, cached a day by the
  CDN), and images with several thousand tags per repository (not relevant here).

History by image (v0.2, with the fifth slice): the History timeline of a path is
grouped by the base image that made each change, like the Layers tab, with the
number of images in the summary. Checked on `dotnet/aspnet:8.0-alpine`
(`/lib/apk/db/installed`: `alpine` and `dotnet/runtime-deps`), light, dark, 390 px.

Secrets tab (v0.2, fifth slice):
- What it does: lists credentials in the environment (every `ENV` step), in the
  build history (build arguments, `ARG` defaults, commands) and in the files of
  every layer, with severity, source, the step or layer, a masked sample, whether
  a later step or layer deleted or replaced it, and View file and History on file
  findings. Filters by severity, source, text and "only what is in the final
  image". Docs: `docs/usage/secrets.md`.
- Verified in the sandbox: typecheck, 199 unit and integration tests (each rule
  with a positive and a negative case, no secret value in any snippet or in the
  JSON of the findings, placeholders, comments, script variables, path and noise
  rules, environment and history scans including build arguments and replaced
  `ENV`, presence through whiteouts and rewrites, a real `tar` through the
  indexer), a throughput measurement (see the Secrets gotcha), and in
  `vite preview` with the production CSP, no console errors, light, dark and 390
  px, on `scripts/demo-registry.mjs` (15 findings, 3 critical; filters, View
  file, History, layer link, no value anywhere in the panel's HTML or tooltips).
  Real images, no finding left after fixing three false positives it found
  (`nsswitch.conf`, the `openssl.cnf` sample, a PowerShell `$token`):
  `dotnet/aspnet:8.0-alpine`, `dotnet/runtime-deps:8.0`, `dotnet/sdk:8.0-alpine`,
  `powershell`, `azurelinux/base/core:3.0`, `kaniko-project/executor`,
  `distroless/static-debian12`.
- Not verified: an image with real, known leaks (the sandbox reaches no public
  intentionally leaky image: Docker Hub gives 429), Node and Python images
  (same), the false positive rate on large application images, and how slow it
  is on a layer of several hundred MB of text in a real browser.
- Not done: entropy based detection, secrets inside archives and databases,
  custom rules and an allow list, more provider formats.

Loading animation (v0.2, sixth slice):
- What it does: the "Reading layers" card shows a small scene next to the
  progress: a grey cargo container waits, a tower crane takes its three layers
  one by one to the belt on the right and rebuilds the container there in the
  colours of the logo (blue, green, purple), then the belt carries it away and
  the next one arrives. Pure CSS, loops forever, stops under reduced motion,
  hidden on narrow screens. Chosen from three prototypes (container crane, tower
  crane, overhead rail) in a design canvas.
- Verified in the sandbox: typecheck, 220 unit tests (17 new for the scene:
  generated CSS up to date, loops close, only compositor properties, markup,
  geometry and timeline invariants), `npm run build`, and in `vite preview` with
  the production CSP on `scripts/demo-registry.mjs`: no CSP violations and no
  console errors, 28 animations running, light and dark at 1280 px, the scene
  still shown at 700 px, hidden at 390 px, and a still frame with reduced motion.
  The prototype's loop seam was compared pixel by pixel (identical).
- Not verified: a long real download (only the demo registry, so the card was
  only seen near 0 percent, not at 59 percent as in a big image),
  Firefox and Safari (only Chromium; `color-mix` needs a recent browser, older
  ones show the scene without the grey and the belt tones), CPU cost on a slow
  phone while a big layer decompresses (the scene is hidden below 640 px, but a
  tablet still shows it).
- Not done: the screenshots `docs/assets/screenshots/progress-*.png` still show
  the old card (`scripts/docs-screenshots.mjs` needs a running instance with
  internet; regenerate them on a machine that has it), and no pause of the
  animation when the tab is hidden (the browser already throttles it). The card
  was reworked in the ninth slice.

File viewer (v0.2, seventh slice):
- What it does: the file window highlights code (34 languages by extension, name,
  `#!` line, first line or modeline), shows line numbers that are not selectable,
  marks lines (click, Shift for a range, Ctrl for single lines, all combinable),
  searches inside the file with Ctrl+F (matches painted, next and previous, match
  case), closes on a click outside, and when opened from a Secrets finding marks
  and scrolls to its line. The Compare diff window shares `Modal` (click outside).
  Docs: `docs/usage/files.md`.
- Verified in the sandbox: typecheck, 275 unit tests (language detection, the marks
  model, search offsets, the highlight.js reader and the round trip of 15 sample
  files and all 34 loaders, HTML kept as text), `npm run build` (one chunk per
  language), `mkdocs build --strict`, and in Chromium with the production CSP (no
  console errors) and in dev (StrictMode): on a made-up image with a Python script
  with a `#!` line, JSON, YAML, nginx, HTML with script and style, a 4,000 line file,
  a 907 kB and 20,000 line file (search 150 ms), a 349 kB one-line file (left plain),
  CRLF, tabs, empty and binary. Marks with Click, Shift and Ctrl together, drag
  selection of text (never the numbers), `getSelection()` equals the file text, click
  outside, a drag ending outside does not close, Ctrl+F and Cmd+F, Escape in two steps,
  match across tokens, scrolling to the match, a Secrets finding marks line 97 and
  scrolls to it, the Compare diff closes outside, light, dark and 390 px.
- Not verified: Firefox and Safari (only Chromium; `::highlight()` with `color-mix`
  and `var()` inside needs a recent browser, an older one gets the line band
  fallback, tried here only by deleting `CSS.highlights`), a touch screen,
  highlighting speed on a slow phone for a 300,000 character file, and a screen
  reader (the numbers are `aria-hidden`, marks are announced in the header line).
- Not done: marking lines with the keyboard, a link that opens the file with its
  lines marked, word wrap, a regular expression search, the diff with colours.

Tag comparison, progress card and theme menu (v0.2, eighth slice):
- What it does: `#/compare` puts two tags of one repository side by side: a box
  of plain-words things to check (entrypoint, command, user, variable removed or
  added, volume, port, removed script...), the two images, how they
  start, the environment (each changed variable with its two values and the part
  that differs marked) and the entrypoint, scripts and configuration
  that differ, each with a diff window that also lists the variables the script
  now mentions. Entry points: a button on the image page and **Compare** on each
  tag row. Swap, change either tag, type a tag or a reference. Docs:
  `docs/usage/compare-tags.md`.
- Also in this slice: the progress card and animation now show above every tab
  while layers download (it was only inside the tabs that need layers), and the
  theme menu text is readable in the light theme (the panel inherited the light
  text of the dark header).
- Verified in the sandbox: typecheck, 332 unit tests (config diff, rename
  detection, hints, relevance by path, start paths, variables read, pairing of
  layers, and the indexer and the file diff over real `tar` layers), docs strict
  build, and in Chromium with the production CSP (no violations) and in dev
  (StrictMode) on a made-up registry with two tags of `demo/db` (a password that
  became a file, a changed entrypoint script, a config added, a script removed):
  the shared base layer is requested once, swap, change, an unknown tag, the same
  image under two tags, the Compare link of the Tags tab, the diff window, the
  progress card while layers download slowly, light, dark and 390 px.
  Regression of the image page tabs (Files, Compare, Secrets, History, scan
  button) on the same image after the index change.
- Not verified: real images (the sandbox reaches no Docker Hub: 429), a very large
  pair of tags (several hundred MB), how the rename guess behaves on a big
  environment, Firefox and Safari.
- Not done: the build steps of the two tags, the variables the changed scripts read
  gathered in one list (they are in each diff window), a link that opens one file
  of the comparison, more than two tags, screenshots of the page in the docs
  (`scripts/docs-screenshots.mjs` needs a machine with internet).
- After the merge: opened over plain HTTP from another host (no secure context),
  every layer with a script failed because of `crypto.subtle` (see Gotchas); fixed
  with `sha256.ts` and checked from `http://192.0.2.2:4173` in Chromium (Files and
  the tag comparison). The "Layer worker failed" error of a page left open across
  a deploy was reproduced and now says what to do.

Progress card as a diorama (v0.2, ninth slice, reworked in the tenth):
- What it does: the loading scene is the progress bar. The rail on the two belts
  fills from left to right. A ring with the percentage and the figures (bytes, layers,
  speed, time left, one per line) sit to the left of the crane; the scene is at its
  original size (330 px). Below 640 px the scene goes and the ring, the figures and a
  plain bar stay. The crane keeps its own cycle. The first version put the ring in the
  crane's cab and the figures under the belt, at 1.4 times: too big and hard to read.
- Verified in the sandbox: typecheck, 20 scene tests (rail fill model, rail geometry,
  no text in the scene, out of range values, the only styles in the markup), and in
  `vite preview` with the production CSP (no violations, no console output) on a
  registry that releases a 3 MB layer on request: 0 to 62 percent for real, 84 and 100
  set by hand, light and dark at 1280 px, 700 px (one row, no horizontal scroll), 660 px
  (readout above the scene), 390 px (ring, figures and plain bar, no scene). "100%"
  fits the ring.
- Not verified: a long real download (the last 25 percent of the test layer were held
  in the stream buffers of the test setup, so 84 and 100 were not reached by a real
  read), Firefox and Safari (`transform-box: fill-box` on the rail needs a recent
  browser), a screen reader on the hidden progress bar.
- Not done: the screenshots `docs/assets/screenshots/progress-*.png` show the card
  from before these slices (the script needs internet).

Diffs in the tag comparison hints (v0.2, tenth slice):
- What it does: the hints of "What to check before you move to the new tag" show the
  change as a line diff under the message, where there are two texts: the entrypoint
  and the command (`instructionText`: the instruction on a line and each argument on
  its own, indented, so the diff points at the argument), the user, working
  directory, stop signal, a port or volume added or removed, the healthcheck, an
  environment variable removed or added (`NAME=value` lines), and the platform. A hint about one file (`Hint.path`:
  entrypoint script changed, removed or new, lost its executable bit, a script
  removed) has a **View changes** button that opens the diff window of that file:
  the page (`Compared`) owns which path is open (`open` and `onOpen` of `TagFiles`),
  so a hint can open it. The messages stay, without repeating the values the diff
  shows. `DiffTable` (extracted from `FileDiff`) draws any diff; `ValueDiff` is the
  short one (`compact`: no line numbers, no hunk headers).
- Verified in the sandbox: typecheck, 351 unit tests (the text of each instruction, the
  lines each hint's diff adds and removes, the paths on the file hints, the markup of
  `Hints` with the diff rows, registry text kept as text), and in `vite preview` with
  the production CSP (no console output) on the `demo/db` tags: command, user,
  `MYSQL_PASSWORD` to `MYSQL_PASSWORD_FILE` and port as diffs, View changes opening the
  diff of the entrypoint script and closing with Escape, light and dark, 1280 and 390 px
  (a long line scrolls inside the diff).
- Not verified: real images, Firefox and Safari.
- Not done: the diff of a changed script inline in its hint (it is one click away:
  loading the files of every hint on open would read layers nobody asked about), the
  variables a changed script reads gathered in one list, modified
  variables as hints (the Environment table lists them).

Environment table of the tag comparison (v0.2, eleventh slice):
- What changed: no more renames. `DB_PASS` going away while `DB_PASS_FILE` appears
  is a deleted row and an added row, and the "now read from a file" note and the
  "became" hint are gone (the same claim in two places). A modified variable marks
  its changed part inside each value instead of listing `+`/`-` entries under it: it
  had shown `CATALINA_OPTS` twice (the value, then its pieces split on every colon
  as if it were a `PATH`) with no hint of which was which. The same split was in the
  Environment tab (`listDelta`), fixed there too. An empty value shows `(empty)`.
  `.env-list` was also defined twice in `styles.css` (the Environment tab list and
  the removed `+`/`-` note), so that tab had the note's 12 px font and gap; the
  second rule is gone.
- Verified in the sandbox: typecheck, 352 unit tests (`test/inline.test.ts`, the rows
  of `envRows`, `listDelta` with `-XX:`, a URL and `host:port`), `mkdocs build
  --strict`, and in `vite preview` with the production CSP (no console output) on a
  throwaway registry with two `demo/db` tags (`CATALINA_OPTS` with a new option,
  versions, a `PATH` with a new first entry, a URL with a new port, a password and a
  `_FILE` variable that are a deleted row and an added row, an empty value): light,
  dark and 390 px. The Environment tab was compared with the previous build: only
  its grey note text changed size (12 to 14 px).
- Not verified: real images, Firefox and Safari. The Environment tab's list of
  events of one variable with a colon in its value was only covered by unit tests
  (the demo image has no `ENV` steps).
- Not done: marks are colour only (the `title` of each says removed or added), no
  word marks in the Environment tab's evolution of one variable.

Packages, rpm, links and Markdown (v0.2, twelfth slice):
- What it does: a Packages tab lists everything the package managers installed
  (deb, apk, rpm, Python, npm) with version, architecture, installed size, license
  and the layer that introduces it, with filter, type chips, layer menu and sort,
  and downloads a CycloneDX 1.5 SBOM. rpm is read in the browser from
  `rpmdb.sqlite` (own SQLite reader, no WebAssembly) and the Berkeley DB `Packages`;
  NDB (SUSE) is reported as unsupported. The vulnerability scan covers AlmaLinux,
  Rocky Linux and Azure Linux. The tag comparison gained a Packages section
  (added, removed, upgraded, downgraded, changed, with the part of the version that
  moved marked) and hints (a downgrade is a warning, removed packages and a
  changed base distribution are noted). The image page keeps its view in the
  address (tab, layer, folder, open file, Compare layers and open diff, History
  path) and so does the tag comparison (open file), with a button that copies the
  link. The tag comparison can be copied as Markdown (or saved as a `.md` where
  there is no clipboard). Docs: `docs/usage/packages.md`, and the pages of Compare
  tags, Vulnerabilities and Getting started.
- Verified in the sandbox: typecheck, 421 unit and integration tests (the readers
  against real headers and files, see the rpm gotcha; the SBOM; the package diff;
  the URL parser; the Markdown with hostile values; the indexer over a real `tar`
  with rpm fixtures), `mkdocs build --strict`, the SBOM against the official
  CycloneDX 1.5 JSON schema (ajv, outside the repo) for an Azure Linux image, a
  Debian, npm and Python mix and an empty image, the Markdown through markdown-it
  (GFM) with a hostile input, and in Chromium with the production CSP (no console
  output) on throwaway registries that are not in the repo: the Packages tab on a made-up
  image and on a real Azure Linux 3.0 rpm image (filters, sort, SBOM download,
  light, dark and 390 px), the tag comparison (downgrade and removal hints, inline
  version marks, filters), every kind of link (reload, a pasted link in a clean
  browser context, an edited hash, a layer by step number, History from the
  viewer, the diff of the tag comparison), and Copy as Markdown with a clipboard
  and without one.
- Not verified: the real `api.osv.dev` (see the rpm and OSV gotcha; the sandbox
  proxy blocks it): CORS, the ecosystem strings `AlmaLinux:9`, `Rocky Linux:9` and
  `Azure Linux:3` and the `Ubuntu:22.04:LTS` guess; a real Berkeley DB rpm image,
  a real AlmaLinux, Rocky, Red Hat or Amazon image (their blobs were not reachable:
  only Azure Linux and Mariner databases were read for real); Firefox and Safari; a
  screen reader on the new tab.
- Not done: Java archives, SUSE's NDB, rpm of Red Hat, Fedora, Amazon, Oracle and
  SUSE in the scan, SPDX, a link that opens a file with its lines marked, the
  screenshots of the Packages tab in the docs (`scripts/docs-screenshots.mjs` needs
  internet).

Tabs, application libraries, automatic scan and tag comparison tabs (v0.2, thirteenth slice):
- What it does: (1) the row of tabs never scrolls and never wraps: full, then
  compact (the active tab named, the others an icon and a counter), then a menu, on
  the image page and the comparison page. (2) The scan reads libraries of
  applications: Java (JAR, WAR, EAR nested, through `pom.properties`), Go
  binaries, RubyGems, Composer and .NET, next to the system packages, with a chip per
  kind in the tab and the same kinds in the Packages tab, the SBOM and the tag
  comparison. (3) The scan starts by itself once the layers are read, except for a
  private host, a large download or a server that does not say; `CARGOPEEK_DISABLE_VULNS`
  and `kind=config` turn it off. (4) The tag comparison has the tabs of an image
  (Overview, Layers, Files, Environment, Packages, Vulnerabilities, Secrets, Config),
  each showing how the two images differ, and the Overview keeps what it had (what to
  check, the two images) plus a card per tab. The Compare, History and Tags tabs of
  the image page have no counterpart there on purpose (the comparison is of two
  images, not of layers of one, and the tags are the picker).
- Verified in the sandbox: typecheck, 455 tests (the ZIP reader against a test-only
  writer, prefixed and damaged archives, nested JAR, WAR and EAR, the depth limit, ELF
  builders for four Go layouts, gem specs, Composer, .NET, the five version
  comparisons, an indexer and inventory over a real `tar`, the tab rule, the three
  comparisons, the address of the comparison, the gateway's `kind=config`, the
  disable switch and the private header), `npm run build`, `mkdocs build --strict`,
  and in Chromium with the production CSP (no console output): the tabs at 1280, 1024,
  900, 768, 640 and 390 px, one row each time, light and dark, the menu; the scan on
  `gcr.io/cloud-builders/mvn:latest` (589 MB, so it waited for the button, then
  found 40 Maven artifacts and 2 PyPI packages, with OSV answers faked in the
  browser because the sandbox blocks `api.osv.dev`); the comparison page on a
  throwaway registry with two tags (a changed `ENV`, a rebuilt `COPY`, an added `RUN`,
  a new and a gone secret, a package and a composer library upgraded, one added) at
  1280 and 390 px in light and dark, a link written before the tabs, a hint that opens
  a diff and switches to Files, an edited hash, a card that opens its tab; and on the
  real `mcr.microsoft.com/dotnet/runtime-deps:8.0-alpine` against `:9.0-alpine`, where
  the scan started by itself with no click.
- Not verified: the real `api.osv.dev` (CORS, and above all the ecosystem strings
  and the Maven `group:artifact` form for `Maven`, `Go`, `RubyGems`, `Packagist` and
  `NuGet`), a real Go binary through the browser (only synthetic ELF files, and the
  Go version of a real `stdlib` was not checked against OSV), a Maven image under 500 MB that starts the scan with no click (the one tried was
  589 MB), Firefox and Safari (only Chromium), a screen reader on the tab menu and on
  the new tabs, and a comparison of two large images.
- Not done: the build steps, vulnerabilities and secrets in the tag comparison's
  Markdown, "View file" for a secret in the comparison, a Dependencies tab, Rust
  binaries.

Java libraries by file name (v0.2, fourteenth slice):
- What it does: a JAR with no Maven descriptor (Gradle and Ant write none) is no
  longer left out. Its artifact and version come from the file name
  (`guava-31.1-jre.jar`) and its group from a table of well-known libraries; those are
  listed and checked against OSV with a "Matched by file name" mark that says it is a
  guess (another project can publish the same name and version), and the ones whose
  group is unknown are listed as "Group unknown" and not checked, with a note that
  counts them. The Packages tab, the Vulnerabilities tab, the SBOM (no purl for a
  guess) and the notices say it. `CACHE_VERSION` is 9. Docs: `docs/usage/vulnerabilities.md`,
  `packages.md`, `troubleshooting.md`.
- Verified in the sandbox: typecheck, 465 unit tests (`test/jarname.test.ts`: the name
  rules, the table, versions where the group moved, a jar with and without a
  descriptor, a fat JAR with nested jars, an indexer and inventory over a real `tar`, an
  exact descriptor winning over a name in either layer order, the SBOM), the table
  against the real jars of the sandbox (see the Application libraries gotcha), and in
  Chromium with the production CSP (no console output) on a throwaway registry with
  jars built with no descriptor, a fat JAR and a descriptor: OSV was asked about
  `com.google.guava:guava`, `commons-lang3` and `spring-core` and not about the
  unknown ones, the label shows in both tabs, the notices count the rest. OSV answers
  were faked in the browser.
- Not verified: the table against Maven Central (it answered 429 to the sandbox after
  two requests, so the coordinates rest on what the real jars above showed and on
  knowledge, not on a check of each entry), the real `api.osv.dev`, and how many false
  matches the guess gives on a large application image.
- Not done: the group of a library that is not in the table (a lookup of the SHA-1 of
  the file in Maven Central or deps.dev would give the exact coordinates, at the price
  of a third party that receives file hashes: it needs the owner's agreement first),
  taking a group from the image itself (a descriptor of the same artifact elsewhere),
  Rust binaries.

Navigation and history (v0.2, fifteenth slice):
- What it does: the Back button walks back through the tabs, folders, layers, paths and
  windows of the image page and the tag comparison, instead of leaving the app. Closing the
  file viewer or a diff is one step back. The file a Secrets finding opens is in the
  address (`layer`, `file`, `line`), so a link opens it with the line marked. Each place has
  its own tab title. An image read in the last five minutes is not asked of the registry
  again (Back from the comparison shows it at once, and StrictMode no longer doubles the
  requests). Docs: the back button section of `docs/usage/getting-started.md`.
- Verified in the sandbox: typecheck, 477 tests (`chooseMove` and `overlayKeys`, the
  Secrets viewer in the address, the cache of `loadImage`), `npm run build`,
  `mkdocs build --strict`, and in Chromium on the production build with the CSP (no
  violations, no console output) on a throwaway registry with two tags: Back and Forward
  through four tabs and out to the home page, a folder trail with the viewer open and
  closed (Escape, the close button, Back), the History button of the viewer, the diff of
  the Compare tab, a pasted link with a window open (closes in place, Back leaves), an
  unknown tab tidied with no new entry, the tag comparison (tabs, a diff opened from the
  list and from a hint, swap), the Secrets viewer (Back closes it and the page answers,
  Forward reopens it, a link marks the line, a hostile link opens nothing), and the titles.
- Not verified: Firefox and Safari (the behaviour of `navigate(-1)` and `history.state`
  is the same in the router, but only Chromium ran), a very long session (the stack of
  entries is the browser's), and the tag picker windows, which are not in the history.
- Not done: scroll position on Back (the router has no scroll restoration), a link to the
  tag comparison with the picker open.

Consistency and wording (v0.2, sixteenth slice):
- What it does: (1) one pattern for "a place and the step that put it there": `.where`
  is a grid of two fixed columns (the place: a component, a variable, a path; then
  `.where-verb` and the step chip), used by the Vulnerabilities rows, the Secrets rows
  and the two tag comparison lists, so the step starts at the same x on every row. The
  badge has a minimum width for two digits, the `.op` chip a minimum for four letters,
  and in the fixed-column lists (Layers, History, the progress card) the badge and chip
  have their own columns (`30px 84px`, wide enough for `HEALTHCHECK`), so the instruction text starts at one x.
  `.step-ref` has the same box as `.layer-link` (a transparent border), or the two
  would be a pixel apart. The component view of Vulnerabilities has columns for the
  step, the count and the fix at 1000 px and wider. The Secrets row is a grid with the
  buttons at the right and the sample under both, so every sample box is as wide as
  the next. The Files table shows the instruction as a chip, like everywhere else.
  The cards of the tag Overview are four equal columns. (2) Words: a number from a
  badge is a **step** (Files column "Step", "after step 7", "last written by step 8",
  "introduced in", "set in", "run in", "written in"), a **layer** is what a step writes
  (the header says "5 layers, 8 steps" when they differ, and the Layers tab counter
  says so in its tooltip). Every tab counter has a tooltip that says what it counts
  (`TabItem.countTitle`). The image tab `compare` is called "Layer diff" so that
  "Compare" means two tags only. (3) Less repetition: the Secrets rows of a variable
  no longer repeat the `ENV` instruction, the Config tab no longer lists the
  environment, the Environment flag is the Secrets verdict. (4) The Overview card of an
  image pair with no package database says "No packages listed", not "0 packages are
  the same"; "Analyze" became "Read this layer" and "Read all layers", the size
  confirmation button "Download and read (size)", the `Plain` tag chip "No variant",
  and the home page has a card for every tab.
- Verified in the sandbox: typecheck, 477 tests, `npm run build`, `mkdocs build --strict`,
  and in Chromium on the production build with the CSP (no violations, no console
  output), on the throwaway registry and on `gcr.io/distroless/base-debian12` with the
  `api.osv.dev` answers faked in the browser: the x of the instruction, the step badge
  and the chip measured to be one value on every row of the Layers, Secrets and
  Vulnerabilities tabs (by vulnerability and by component), the width of the sample
  boxes and of the Overview cards, the flags of the Environment tab against the Secrets
  tab, the wording above, the Back button scripts of the previous slice with the new tab
  name; light, dark and 390 px by eye.
- Not verified: Firefox and Safari, and a screen reader on the counter tooltips (a `title`
  is not read everywhere). The long instruction chips (`HEALTHCHECK`, `ENTRYPOINT`) were
  checked by changing the text of the chips of a page, not on an image that has them.
- Not done: the screenshots of `docs/assets/screenshots/` (they show the old tab name
  and the old rows; `scripts/docs-screenshots.mjs` needs internet).

Usability and small features (v0.2, seventeenth slice):
- What it does: (1) the search box takes what people paste: `docker pull ...`,
  a Dockerfile `FROM` (flags and `AS` dropped, the first one of a pasted file), an
  `image:` line, a Docker Hub address, quotes; a pasted multi-line text becomes the
  reference at once (a text input would squash its lines); a text that is not a reference
  gets a message instead of nothing; "/" focuses the box; the home page starts in it
  where there is a pointer; a shorter placeholder on a phone. (2) The home page lists
  the last eight images this browser opened (`lib/recent.ts`), with Clear. (3) An image
  that does not load says what it may mean (not found, private, rate limit, a registry
  that is down, no connection) and has Try again, on the image page and the comparison.
  (4) The Config tab shows the stop signal, healthcheck, shell and ONBUILD when set.
  (5) Secret-flagged values are hidden until asked in the Environment tab and in the
  comparison's environment table. (6) Packages, Files and Vulnerabilities say Step
  where the number is a step. (7) Arrow keys, Home and End move along the tabs, with
  roving tabindex (the focus moves, Enter opens, so no tab is added to the history on the
  way). (8) The comparison's Overview has a Size card (difference, the two sizes, the
  percentage), which makes eight cards in two full rows. (9) A pin button next to the pull
  command copies it with the digest. (10) The header links to the docs and the source.
  (11) The file viewer copies and saves the file. (12) Layers: Copy as Dockerfile.
  (13) Removed: `nvdLink` (nothing used it) and two CSS rules with no user.
- Verified in the sandbox: typecheck, 498 unit tests (the reference forms, recent images
  with hostile storage, the load error hints, healthcheck and duration text, the size
  change, the download name, the Dockerfile and its masking, the concealed value in the
  comparison table), and in Chromium against `vite dev` and `vite preview` with the
  production CSP (see the final run) on the throwaway registry: pasted Dockerfile and
  `docker pull`, the message for a bad text, "/" on both pages, the list of recent
  images (order, reopening, Clear, a reload, hostile storage, 390 px), a 503 then Try
  again, a 404 on both pages, the Config rows, hidden values and their history, reveal,
  copy of the real value, the tab keys, the pinned command, the Size card, the viewer's
  copy and save, Copy as Dockerfile.
- Not verified: Firefox and Safari (the Custom Highlight API aside, `matchMedia`
  `change` listeners and the `hover` query are old but only Chromium ran), a screen reader
  on the new buttons, the real Docker Hub pages for the address form, and the docs
  screenshots (they do not show the new header links or the Size card).
- Not done: see the roadmap (severity, an overview of the image, a report of one image,
  search in the contents, dates of the tags, private registries).

Registry credentials, severity and the image Overview (v0.2, eighteenth slice):
- What it does: (1) The operator of an instance gives the gateway accounts for the
  registries it trusts (`CARGOPEEK_REGISTRY_AUTH` or `_FILE`, the `auths` of a Docker
  `config.json`: `auth`, `username` and `password`, `identitytoken` (refresh token) or
  `registrytoken` (static bearer), with optional `realms` for a token service on another
  host), so people open private images with no login of their own. Answers read that way
  are private to the cache and make the scan wait for its button. `CARGOPEEK_ALLOWED_HOSTS`
  checks the `Host` header. The sentence on the home page no longer says "public", nor do
  the README and the docs. (2) Each vulnerability has a severity (Critical to Low, or
  Unrated) from the CVSS vector or the word the advisories give, the worst of the merged
  records; the list is ordered by it, a row has a label, there are filter chips with counts,
  the component view puts the worst component first and the tag comparison names the worst
  new vulnerability. (3) The image page opens on an Overview: eight cards, "Worth a look"
  (secrets, vulnerabilities by severity, port 22, age, root, a downloaded script piped into a
  shell, caches left in the image, build tools, no healthcheck, `latest`) and an "At a glance"
  table; every card and note opens its tab. Docs: `docs/usage/overview.md`, the Severity section
  of `docs/usage/vulnerabilities.md`, the Credentials section of
  `docs/self-hosting/private-registries.md`.
- Verified in the sandbox: typecheck, 567 tests (`test/auth.test.ts`: the parser's shapes and
  its error messages, which never carry a value, and the flows against a fake registry:
  Basic, a token with a password, a refresh token, a static bearer, no credential sent to a
  registry that does not ask, a token service that is not named gets nothing and the other
  server hears nothing, a redirect streamed with no credential, private cache headers,
  another registry gets nothing, the host check; `test/severity.test.ts`: published CVSS
  scores, bands, words, hostile records, merge and order; `test/overview.test.ts`: each
  observation, the piped-download rule, the markup with hostile config values; the new
  address defaults), `npm run build`, `mkdocs build --strict`, and in Chromium on the
  production build with the CSP (no console output): the Overview on the demo image in
  light, dark and 390 px, a card and a note opening their tabs, Back, a link with
  `tab=layers`, a reload, the titles, the earlier navigation scripts; the severity chips,
  order, filter, component view and Overview on the real `gcr.io/distroless/base-debian12`
  with the `api.osv.dev` answers faked in the browser (one advisory of each rating), light,
  dark and 390 px; the credentials end to end through the real page: the built self-hosted
  server with `CARGOPEEK_REGISTRY_AUTH` in front of a fake registry that asks for a bearer
  token from a token endpoint that wants Basic (the registry saw `none`, then `Basic` at
  the token endpoint, then `Bearer`; the browser sent no `Authorization` header and no
  answer held the password; the answer was `private, max-age=60` with
  `x-cargopeek-private: 1`; the scan waited for its button; a wrong `Host` got 403).
- Not verified: a real registry that asks for a login (Docker Hub private repositories,
  GHCR, ECR, ACR, Harbor, Nexus, Artifactory, GitLab): only fakes, so check the token
  service of each against `realms`, and the refresh token flow against a real server; the
  real `api.osv.dev` (the shapes of Debian `urgency` and Ubuntu priority are from the OSV
  schema, not seen in real records: a real scan may show more Unrated than expected);
  Firefox and Safari; a screen reader on the severity labels and the Overview; the docs
  screenshots (they show no Overview and the old tab order).
- Not done: CVSS 4.0 vectors, CISA's known-exploited list and EPSS, a sign-in for the
  instance itself, credentials per user, short-lived credentials fetched from a cloud API,
  more observations (setuid files, a world-writable path, a large file a later layer
  deleted), a report of one image.

Sign in from the page (v0.2, nineteenth slice):
- What it does: an image that needs a login shows, under the error, a form for that
  registry (username and password, or a token). The account is held in the memory of the
  page only and sent in `x-registry-authorization` with the requests of that registry; it is
  forgotten on reload, **Forget**, after 15 idle minutes and when the registry refuses it.
  Nothing is saved in the browser (no storage, no cookie, no address, no Recent entry, no
  layer cache) and the gateway stores and logs none of it. The title row says who is signed
  in (`AccountChip`), on the image page and the tag comparison. The operator can turn it off
  (`CARGOPEEK_DISABLE_LOGIN`). Docs: `docs/usage/private-images.md`, and the pages of
  private registries, configuration, security, Vercel, troubleshooting and registries.
- Verified in the sandbox: typecheck, 607 tests (`test/auth.test.ts` "signing in from the
  page": the parser, a Basic challenge, a token service, a typed token, a registry that asks
  nothing, a token service on another host, the typed account over the operator's, `no-store`
  and the private mark on manifests, blobs and `has`, the redirect without the account, the
  `login` code, a bad header, the off switch; `test/login.test.ts`: the memory store, idle
  expiry with a jumped clock, no storage touched, `apiFetch` only for the registry and only
  the gateway, the worker message, no layer cached while signed in, the form markup and the
  hints), `npm run build`, `mkdocs build --strict`, and in Chromium on the built self-hosted
  server (production CSP, no console errors) in front of a fake registry that asks for a
  bearer token from a token endpoint that wants Basic: the form, a wrong password and the
  form again, the right one and the image with its layers read, the header only on gateway
  requests for that registry, no `Authorization` header, `private, no-store` and the private
  mark on the answers, localStorage, sessionStorage, cookies, address, history state, the DOM
  and the IndexedDB `layers` store holding nothing of it, not in Recent, the scan waiting for
  its button, Forget (the Tags tab is then refused and sends no account), a reload asking
  again, the comparison page with its form and chip, a token and a refused token, the
  off switch (no form, a hint that does not point to one), an operator account still opening
  the image with no form; the registry saw the password never, only the token endpoint did;
  the server log held none of it. Light, dark and 390 px by eye.
- Not verified: a real registry with a login (Docker Hub private repositories, GHCR, GitLab,
  Harbor, ECR...: only the fake), what a password manager does (Chrome, Firefox, Safari,
  1Password and Bitwarden were not run; the attributes are the documented ones), Firefox and
  Safari, a screen reader on the form and the chip, the 15 minute expiry in a real browser (the
  unit tests move the clock), and the docs screenshots (they show no form).
- Not done: signing in before opening an image (only after an error), an expiry shown to the
  person, a browser-to-registry sign-in that never passes through the gateway (few registries
  allow CORS), a sign-in for the instance itself.

Documentation refresh (v0.2, twentieth slice):
- What changed: the docs had fallen behind the interface. All the screenshots were
  retaken (the home page still said "any public image", and none showed the Overview, the
  header links, the severity labels or the new tab names) and new ones were added: Overview,
  Packages, Vulnerabilities, the sign-in form, the file viewer with marked lines and the
  comparison of two tags. The tab table of Getting started now lists the Overview and calls
  the tab "Layer diff", and says that Compare tags is a page and not a tab. New pages:
  Examples and Key words. Every tab page got an "In practice" example, and the examples that
  quote numbers (the Vulnerabilities, Overview and Compare tags pages) quote what their
  screenshot shows, taken on `mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17` (34
  vulnerabilities, `openssl` alone 22 with "Upgrade to 3.0.19-r0 fixes all") and on that image
  against `8.0-alpine` for the comparison. Also fixed: the observation titles of the Overview
  table (they are the ones the page shows), the Files menu (it reads "All layers" and is
  called "Step"), the roadmap (base image grouping and Java libraries are done), the limit
  table of Compare tags (files are listed 200 at a time, not capped at 1,000), the private
  registries intro (the public deployment has no account of its own, but people can sign in
  from the page), the startup log lines, the gateway request kinds (`config`), the storage
  table (`cargopeek-recent`, the account in memory), the troubleshooting table (the token
  service messages, `Invalid request`) and the README intro.
- Verified in the sandbox: `mkdocs build --strict` with no warning, the glossary and the
  examples rendered in Chromium, typecheck, 607 tests, the screenshot script end to end in
  light and dark against the built server on real `gcr.io`, `mcr.microsoft.com`, `ghcr.io`
  and Docker Hub (the base image lookup) images and `api.osv.dev`, every UI label quoted in
  the usage pages checked against the source.
- Not verified: the pages on GitHub Pages (the workflow only runs from `main`), Firefox and
  Safari, and the plain-English quality beyond one reader: the owner should read the new
  pages. The screenshots of `mcr.microsoft.com` images will drift as those tags are
  rebuilt (the numbers in the examples with them too): retake and re-read the examples.

Apache Tomcat in the vulnerability scan (v0.2, twenty-first slice):
- What it does: an image with Tomcat installed from the Apache tarball
  (`code.europa.eu:4567/edelivery/docker/domibus-tomcat10:5.2.2.3-JEE10-SNAPSHOT`, reported
  by the owner) showed none of the Tomcat CVEs. Two failures chained: the jars were not
  identified (no descriptor, no version in the name), and OSV keeps the recent Tomcat
  records under `Bitnami`/`tomcat`, not under any Maven name. Now the release is read from
  the manifest of the jars, shown in the Packages tab as `org.apache.tomcat:tomcat`, and
  asked about as `Bitnami`/`tomcat` (see the Application libraries gotcha). `CACHE_VERSION`
  is 10. Docs: `docs/usage/vulnerabilities.md`, `docs/usage/packages.md`.
- Verified in the sandbox: typecheck, 621 tests (`test/tomcat.test.ts`: the manifest
  parser with folded lines, CRLF and a blank line that ends the section; what is and is
  not Tomcat (Tomcat Native, a repackaged release, another vendor); an archive with a
  descriptor keeping its descriptor; a managed jar left alone; embedded Tomcat nested in a
  fat JAR; a hostile manifest; a layer through the indexer and inventory giving one
  component; the SBOM purl; the three real records' ranges for 10.1, 9.0 and 11.0 through
  `fixedVersion`; the query the scan sends), `npm run build`, and the real Apache Tomcat
  10.1.60 binary distribution (downloaded from archive.apache.org) put in one layer with
  an AlmaLinux `os-release`, through the real `indexLayerStream`, `buildInventory` and
  `scanComponents` against the **real `api.osv.dev`**: one Bitnami component, 16 findings
  (5 critical, 8 high, 3 medium) fixed in 10.1.61 or 10.1.62, among them CVE-2026-118028,
  CVE-2026-116561 and CVE-2026-95517. The 9 jars that were unidentified before are all
  identified (only a sample `.war` with no version stays in the notice). The same layer
  served by a throwaway registry and opened in Chromium on the production build with the CSP
  (no console output): the Vulnerabilities tab lists the 16 findings under one component
  `tomcat 10.1.60 (org.apache.tomcat:tomcat)` with Critical labels and "Upgrade to 10.1.62",
  the Packages tab lists the row, and the three CVEs are on the page. The answers of the real
  `api.osv.dev` were handed to the page by the test script (so the CORS of OSV was not
  exercised), and the scan waited for its button because the registry was a trusted private host.
- Not verified: the image itself (the sandbox proxy resets connections to port 4567, so the
  real layers were not read; the Dockerfile of that image, on code.europa.eu, unpacks
  `apache-tomcat-<version>.tar.gz` as the sandbox test did), a Tomcat installed from a
  distribution package (left out on purpose), Tomcat 7 and 8 against OSV, the CORS of
  `api.osv.dev` from a browser in this sandbox, and Firefox and Safari.
- Not done: CVE-2026-136767, which the owner expected: OSV has no record of it (404, no
  alias in any record), so no scan that asks only OSV can show it (see the next slice). Other
  Ant-built Apache products with a manifest and no descriptor (the same method would read
  them) and a lookup of an unidentified jar by hash.

Apache Tomcat's own list of vulnerabilities (v0.2, twenty-second slice):
- What it does: for a Tomcat component the scan also reads the Tomcat project's list of
  vulnerabilities (the source of its security page, from GitHub), which is updated the day a CVE
  is made public, while OSV was days behind (CVE-2026-136767, published 15 December 2026, was not
  in OSV). The entries that affect the installed release become OSV-shaped records and join the
  findings by CVE; the tab says that Tomcat is also checked against the list, and says so when the
  list could not be read. For the owner's image, 10.1.60: 32 vulnerabilities (5 critical, 17 high,
  4 medium, 6 low), CVE-2026-136767 among them, fix 10.1.63. Docs: the Tomcat paragraph and the
  Privacy section of `docs/usage/vulnerabilities.md`, `docs/self-hosting/security.md` and
  `configuration.md`, `docs/concepts/architecture.md`, `docs/troubleshooting.md`.
- Verified in the sandbox: typecheck, 640 tests (`test/tomcatlist.test.ts`, 19: the Tomcat version
  order, every shape of the `Affects:` line, a cut-down page with the shapes of the real one, the
  ends of a range included, milestones, the record's shape, the merge with an OSV record of the
  same CVE, hostile text (markup, long titles, a bad id, bad versions, a bad section name), the
  request (URL, no credentials, no referrer, no body), the ten-minute keep and a failure not kept,
  a 404, a network failure, an oversized answer, a hang that times out, an abort, the scan with
  and without the supplement, with the list down, and a component it does not cover not asking),
  the parser over the real pages of branches 7 to 11 (the entries that parse equal a separate
  Python prototype for 10.1.60, 32 of 32, and cover the 16 OSV gives), adversarial inputs of 2 MB
  in under 40 ms, `npm run build`, `mkdocs build --strict`, and in Chromium on the production
  build with the CSP (no console output) on the real Tomcat 10.1.60 layer: 32 findings with the
  list readable (the request had no referrer, cookie or body and named only `security-10.xml`),
  16 plus the note "Could not read the Apache Tomcat project's list..." with the request blocked.
  The answers of `api.osv.dev` and of the list were fetched by the test script and handed to the
  page, so the CORS of both was not exercised by the browser; `raw.githubusercontent.com` does
  send `access-control-allow-origin: *` (read with curl).
- Not verified: the real image (port 4567 is closed in the sandbox), the anchor
  `#Fixed_in_Apache_Tomcat_<version>` of the project's page (tomcat.apache.org is not reachable
  from the sandbox; a wrong anchor still opens the page), the long run of `raw.githubusercontent.com`
  (its own rate limit for many visitors behind one address; the list is kept ten minutes per
  page), Tomcat 7 and 8 against a real image, Firefox and Safari.
- Not done: the same for other projects that publish their own list before OSV has it, the NVD,
  and the severity of the list's CVEs by CVSS (the team gives a word, not a vector).

Vulnerabilities by image (v0.2, twenty-third slice):
- What it does: the Vulnerabilities tab says whether a finding came with a base image or with this
  image's own steps, to tell a rebuild on a newer base from a change in the Dockerfile. **Group by**
  has a fourth view, **Image** (the base images in build order, then this image; each with the
  components checked, the worst severity, the count and whether they have a fix, and a note on what
  to do), a `base image` or `this image` label on every row, component and step, and a line above
  the list: "Where they come from: 32 from a base image, 2 from this image's own steps. All the base
  image ones have a fix, so a rebuild on a newer base image may settle them." It reuses the base
  image lookup of the Layers tab (no new request). `ImagePage` passes `bases` and `image`. Docs:
  `docs/usage/vulnerabilities.md` (the Image view and "Base image or this image"), `examples.md`,
  `layers.md`, `glossary.md`, `troubleshooting.md`, `self-hosting/configuration.md`; the screenshots
  `vulnerabilities-*` were retaken and `vulnerabilities-image-*` added (the script has a new section).
- Verified in the sandbox: typecheck, 653 tests (`test/groups.test.ts`: the image of a layer, the groups in
  build order with clean and empty images, the counts; `test/vulnorigin.test.ts`: the labels, nothing while
  the lookup runs or when it found nothing, the sentence in every case, the head of an image, a hostile
  name drawn as text), `npm run build`, `mkdocs build --strict`, and in Chromium on the production build with
  the CSP (no console output) on the real `mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17` with the real
  `api.osv.dev` and base image lookup: 34 findings, alpine 27, runtime-deps 3, runtime 2, this image 2, the
  four views and their labels, 1280, 1180, 1050 and 390 px (no horizontal scroll; in the component view the
  label shares the "introduced in" cell, and the head of an image may wrap on a narrow screen), light and dark.
- Not verified: an image whose base is not known (only the label says so), one with a base that has no
  vulnerability beside one that has (the clean head is covered by a test, not seen in a browser), Firefox and
  Safari, a screen reader on the labels (a `title` is not read everywhere).
- Not done: filtering by image (the chips of severity and kind have no third row for it), the Overview and the
  tag comparison saying it (they have no base lookup), a link from a base image's head to Explore it.

Image cache and Docker Compose docs (v0.2, twenty-fourth slice):
- What it does: (1) a self-hosted instance can keep what the gateway reads **by digest** in a
  folder (`CARGOPEEK_CACHE_DIR`, optional and off by default, never on Vercel;
  `CARGOPEEK_CACHE_MAX_SIZE`, 10GB by default, least recently used out first), so an image opened
  once is not downloaded again from the registry. Layers, configs and manifests asked for by
  digest are answered from disk (`x-cargopeek-cache: hit`, `cache hit` in the log, no request to
  the registry); a **tag is never answered from the cache**, so a republished tag is seen at once,
  but the manifest it returns is also kept under its own digest, so the old build still opens by
  digest after the tag moves (and keeps opening if the registry drops it). What is stored is
  verified (hashes to its digest, right length), what an account typed in the page reads is never
  stored or served from it, and a private host or the operator's account gets a part of its own per
  registry. (2) Comparing two builds of the same tag: the picker takes a bare digest
  (`sha256:...`), the sides, titles and the header of the overview table show a digest as 12
  characters (`shortRef`, with the whole one in a `title`), the saved Markdown name includes the
  start of the digest. (3) Docs: a new Docker Compose page (the minimal file, the repository file
  line by line, `.env`, internal registries, accounts as secrets, a CA, a proxy, Caddy and TLS,
  health, logs, limits, build, upgrade, what to do when it does not start), a new Image cache page,
  and the Docker, Configuration, Security, Kubernetes, Architecture, Troubleshooting, Compare tags,
  README and roadmap pages. `docker-compose.yml` now has the cache on a named volume, the
  `Dockerfile` makes `/cache` owned by `node`, and `ci.yml` has a smoke test of the cache (with a
  volume, and read-only with none, which must stop).
- Verified in the sandbox: typecheck, 691 tests (`test/cache.test.ts`, 35: the size setting, off
  unless a directory, the environment never gives the gateway a cache, a directory that cannot be
  written stops the start; the disk cache: keeps what hashes to the digest, a forged or cut
  download is passed on and not kept, one copy and one download at a time per digest, the spaces
  apart, names that cannot be paths, a blob over the limit, least recently used out, a restart
  finds entries in order and clears dead downloads, a removed file forgotten, a stream that stops
  half way leaves nothing, a failing disk does not fail the download, many downloads at once;
  `cacheSpace`; the gateway with a cache: a blob read once and then from disk with no request to
  the registry or its storage, a tag always asked and a moved tag seen, a tag's manifest kept under
  its digest and opening by digest after the tag moved, a manifest by digest kept once, a wrong,
  missing or non-digest `docker-content-digest` and a manifest with no length not kept, `has` never
  answered from it, a registry that is down not hidden, an account typed in the page neither fills
  nor reads it, the operator's account kept apart per registry and private, no cache means no
  header and no change, a cache that fails to read is not an error, the log marks;
  `test/ref.test.ts`: `typedRef` with digests, `shortRef`), `npm run build`, `mkdocs build
  --strict`, `actionlint` on `ci.yml`, the compose file as YAML, and the built self-hosted server in
  Chromium on a throwaway registry that republishes `demo/app:latest` (a 2 MB layer, a shared
  layer and a top layer): the first look made 5 requests to the registry, a second person in a clean
  browser made 1 (the tag manifest) and the log said `cache hit` for every blob, after republishing
  the registry saw the tag manifest and only the 2 new blobs, and the comparison of the new build
  against the old one by digest, typed in the picker, made **no request at all** to the registry;
  every file of the cache is named by its own `sha256sum`; a restart reads its entries (8 entries,
  2.00 MB, limit 3.00 MB); with no `CARGOPEEK_CACHE_DIR` the log says `image cache: off`, no header
  is added and nothing is written; a read-only mount gives `Cannot write to CARGOPEEK_CACHE_DIR
  (EROFS)` (an `unshare -rm` namespace) and a bad size or a size with no folder stops with a
  message; and the real `gcr.io/distroless/static-debian12` (multi-arch index, platform manifest
  by digest, 13 blobs) through the real gateway with the proxy: the second look from a clean
  browser was all `cache hit`, 15 files all matching their names, no console output.
- Not verified: Docker itself (no daemon in the sandbox: the `Dockerfile` change, a named volume
  taking the owner of `/cache`, the Compose files as run, the new CI steps, the Kubernetes claim
  with `fsGroup`), Docker Hub (429 in the sandbox) and registries that redirect blobs to storage on
  another host with the cache on (only the local fake and `gcr.io`), an account of the operator
  against a real registry with the cache on (only the fake: the unit test), several GB of cache
  and the time to read a large folder at start, Firefox and Safari (the page does not change).
- Not done: a list of what is kept, so the old build of a tag can be picked from the page
  instead of pasted; sharing one folder between replicas; checking a file when it is read; the
  screenshots of the docs (the picker's new placeholder and the short digests are not in them).

Release workflow (v0.2, twenty-fifth slice):
- What it does: **Actions, Release, Run workflow** publishes a version with one form (version, and a dry run
  box). It checks the version and that the tag is free and that it runs on `main`, runs the whole `ci.yml`,
  builds the image for amd64 and arm64 (provenance, SBOM, `org.opencontainers.image.version`) and pushes
  `X.Y.Z`, `X.Y` and from 1.0.0 `X` (a pre-release only `X.Y.Z-pre`; `latest` stays with `main`), then
  creates the tag and the GitHub release with GitHub's generated notes plus the pull command, the other
  tags and the digest, and checks the tag points at the built commit. A pre-release is marked as one and is
  not the latest release. A dry run does all of it but the push, the tag and the release, and shows the
  notes in the run summary. `docker.yml` no longer makes a bare `0` tag for a `v0.x` tag. Docs:
  `docs/development.md` (Releasing, repository setup), `self-hosting/docker.md` (tags), README.
- Verified in the sandbox: typecheck, 33 new tests (`test/release.test.ts`: stable and pre-release
  versions, the `0` rule, 22 refused texts including injection attempts and a leading zero, the message
  never carrying what was typed, the output lines, the command with stdout and stderr kept apart),
  `actionlint` on the three workflows, and every `run` block of `release.yml` run in bash against a fake
  `gh` and a local bare repository as `origin`: a run on another branch or a tag refused, a bad version stops
  with nothing written to the outputs file, a tag that exists is refused (and a pre-release that only shares
  its prefix is not a clash), an unreachable origin is its own error, the notes for a stable release (short
  tags and a digest) and a pre-release (no short tags, no digest), the release call with `prerelease` and
  `make_latest` right for each, the tag check failing when it points elsewhere, and the dry run touching
  nothing. The main push CI on GitHub, which includes the new cache smoke tests, passed after the merge of
  the previous slice.
- Not verified: the workflow on GitHub (nothing here can run a workflow or create a tag: the proxy refuses
  both), so the first release is the first real run: use **Dry run** first. In particular the call of
  `ci.yml` as a reusable workflow with `secrets: inherit` and its concurrency group, `docker/metadata-action`
  with `type=raw` lines whose `enable` comes from an output, the `generate-notes` answer for a repository with
  no release yet (all merged pull requests), `make_latest` as a string field, the repository settings that
  could refuse the write (a restricted token, a tag ruleset), and whether a failure in the middle behaves as
  described.
- Not done: bumping the version in `package.json` (a release commit to `main` could be refused by branch
  protection, and the app shows no version), a changelog file, notes grouped by label
  (`.github/release.yml`), attaching the `dist/` build to the release, a guard against overwriting an image
  tag that exists, signing the image.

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
1. v0.2: vulnerabilities (priority for Marcelo). Done: first slice, rpm of Alma,
   Rocky and Azure Linux, severity and the filter by it. Next: verify against the real
   OSV API (see Status); CVSS 4.0 and the signals of exploitation (CISA KEV, EPSS: a
   second third party); rpm of Red Hat, Fedora, Amazon and SUSE (NDB); the group
   of Java libraries the file name identifies and the table does not know (by hash:
   needs a third party) and Rust; "introduced by layer N" is done
   (`Component.layer`, views by layer and component), "resolved by a later layer"
   is not; another OSV URL for self-hosted instances on closed networks (the off
   switch, `CARGOPEEK_DISABLE_VULNS`, is done).
2. Secrets: entropy next to a name that hints at one, archives (`.jar`, `.zip`),
   custom rules and an allow list. Dependencies tab, wasted space, SPDX next to
   the CycloneDX SBOM. Tag comparison and Packages are done (see Status); next for
   the comparison: the variables of every changed script in one place, and the
   build steps, vulnerabilities and secrets in the Markdown.
3. Local `docker save` tar upload (no gateway needed).
   Also proposed (see `docs/roadmap.md`): more observations for the Overview, a
   report of one image (Markdown and JSON), search in the contents of the
   files, dates and sizes of tags from the Docker Hub API (Docker Hub only), and,
   for private registries (the gateway's credentials and the sign-in from the page are
   done), a sign-in for the instance, credentials per user from it, and short-lived
   credentials from a cloud API (each changes the trust model: design and tests first).
4. Later: base images by tag (the layers cannot tell `python:3.11` from
   `python:3.12`; the manifest list of each candidate tag could), more
   candidate repositories, a cache in IndexedDB.
