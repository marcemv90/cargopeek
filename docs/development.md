# Development

cargopeek is a Vite, React and TypeScript single-page app, plus one stateless
gateway in `api/registry.ts` and a small self-hosted server in `server/`. Node.js
22 or newer.

```bash
git clone https://github.com/marcemv90/cargopeek.git
cd cargopeek
npm ci
npm run dev
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server at `http://localhost:5173`, with the gateway at `/api/registry`. No Content Security Policy in dev, because Vite's hot reload needs inline code. |
| `npm run build` | Type-checks, then builds the web application into `dist/`. |
| `npm run preview` | Serves `dist/` at `http://localhost:4173` **with the production headers**. Run this after any UI change to catch CSP violations. |
| `npm run build:server` | Builds the self-hosted server into `dist-server/`. |
| `npm start` | Runs the server from `dist-server/` on port 8080 (after both builds). |
| `npm test` | Unit and integration tests (Vitest). |
| `npm run typecheck` | `tsc` without emitting. |
| `npm run theme` | Regenerates `src/theme.css` from the Primer tokens. Run it after using a new `var(--token)` in `src/styles.css`. |
| `npm run scene` | Regenerates `src/scene.css`, the animation of the loading card, from `src/lib/scene-css.ts`. A test fails when the file is out of date. |

## Layout

| Path | Contents |
| --- | --- |
| `api/registry.ts` | The gateway: token flow, redirects, SSRF checks, the trusted-host policy. Exports `GET` for Vercel and `handleRequest` for the server. |
| `server/` | The self-hosted server: static files, security headers, `/healthz`, logging, graceful shutdown, and the optional image cache on disk (`cache.ts`). No dependencies. |
| `src/pages`, `src/components`, `src/hooks` | The React application. |
| `src/lib` | Logic without React: reference parsing, manifests, tar, filesystem merge, accounts, the layer worker and its cache, tags, package and vulnerability parsing, secret rules, the comparison of two tags. |
| `src/styles.css`, `src/theme.css` | All styling. `theme.css` is generated. |
| `Dockerfile`, `docker-compose.yml` | The container image. |
| `.github/workflows` | CI, image publishing and documentation publishing. |
| `docs/`, `mkdocs.yml` | This documentation. |
| `scripts/` | `extract-theme.mjs`, `docs-screenshots.mjs`, `demo-registry.mjs` (a registry with one made-up image, for the Secrets screenshot), `make-icons.mjs` (draws the icon into `public/` and `docs/assets/`) and `make-scene.mjs` (writes `src/scene.css`). |
| `test/` | Vitest tests. |

## Rules that matter

- **Registry content is untrusted.** Render it only as React text. Never
  `dangerouslySetInnerHTML`, and never build an `href` or `src` from registry
  data except through `src/links.ts`.
- **The CSP is strict.** No inline `<script>` or `<style>`, no `style`
  attribute written as markup, no `eval`. Style with `src/styles.css`. React's
  `style` prop is allowed for numbers computed by the app (a bar width, the first
  line of a marked band), because it sets the property through the CSSOM.
- **Every upstream URL goes through `checkUrl`** and the public-address lookup,
  and tokens are never forwarded across hosts.
- **Colours come from GitHub Primer tokens only,** icons from
  `@primer/octicons-react`. Custom properties start with `--cp-`.
- **Code, comments, UI text and docs are in English.** No emojis.

## Tests

`npm test` runs these groups of tests:

- Reference parsing, manifests, tar, filesystem merge and the gateway's URL
  checks.
- Logic behind the UI: tags, summaries, throughput, accounts, the Overview, the
  address of a view, the row of tabs, recent images.
- The line diff, the comparison of two layers and the history of a path.
- Packages and vulnerabilities: the parsers of each package database, the
  version comparisons, the records of OSV, severity, the SBOM.
- Secrets: every rule with a positive and a negative case, and a check that no
  secret value is ever kept.
- The comparison of two tags: the diff of the configuration, the packages, the
  files, the vulnerabilities and the secrets, and the Markdown it writes.
- The loading animation, and the theme: `src/scene.css` and `src/theme.css` must
  be up to date with their sources.
- The server and the private-host policy, and the credentials of the gateway and
  the account typed in the page, against a fake registry and a fake object store
  on the loopback interface.

The server and `auth` tests are the place to look for how trusted hosts,
redirects, tokens and credentials are expected to behave. Build every token in a
test from pieces (`'gh' + 'p_' + ...`), so that no line of the repository looks
like a credential to a secret scanner.

## Build the documentation

The documentation is MkDocs with the Material theme, and it lives in `docs/`.

```bash
python3 -m venv .venv-docs
.venv-docs/bin/pip install -r docs/requirements.txt
.venv-docs/bin/mkdocs serve          # http://127.0.0.1:8000, reloads on save
.venv-docs/bin/mkdocs build --strict # warnings fail the build, as in CI
```

The screenshots in `docs/assets/screenshots/` come from a script that drives a
real browser against a running instance, in light and dark:

```bash
npm run build && npm run build:server
PORT=8081 node dist-server/index.js &
BASE=http://localhost:8081 node scripts/docs-screenshots.mjs
```

The script needs Playwright with Chromium and reaches public images on
`gcr.io`, `mcr.microsoft.com` and `ghcr.io`, so it needs internet access. The
Vulnerabilities, Overview and tag comparison shots also need `api.osv.dev`, which
the page asks from the browser. Run it again after a visual change.

Useful settings, all optional:

| Variable | Meaning |
| --- | --- |
| `BASE` | The instance to shoot. Default `http://localhost:8080`. |
| `ONLY` | Sections to take, such as `ONLY=overview,packages`. Default: all. |
| `SCHEMES` | `light`, `dark` or both. Default: both. |
| `VULN_REF` | The image for the Vulnerabilities shot. Pick an old one, so that it has findings. |
| `DEBUG_DIR` | A folder where a section that fails leaves a screenshot of the page. |

Keep the pictures small: quantize them afterwards (for example with Pillow's
`Image.quantize`) so that the folder stays small. Look at each one before you
commit it, because a registry may have moved on since the last run.

Public images rarely hold secrets, so the Secrets tab screenshot comes from a
made-up image with fake ones. Serve it with `scripts/demo-registry.mjs` (a tiny
registry, nothing in it is a real credential), allow it as a private host and
pass its address:

```bash
node scripts/demo-registry.mjs &
CARGOPEEK_PRIVATE_HOSTS=http://127.0.0.1:5555 PORT=8081 node dist-server/index.js &
SECRETS_REF=127.0.0.1:5555/demo/leaky:latest BASE=http://localhost:8081 node scripts/docs-screenshots.mjs
```

Without `SECRETS_REF` that screenshot is skipped.

## Continuous integration

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | Pull requests and `main` | Type-check, tests, both builds, then builds the Docker image and smoke-tests it: health check, security headers, a gateway refusal, and that it runs as a non-root user. |
| `docker.yml` | `main` and `v*.*.*` tags | Builds for `linux/amd64` and `linux/arm64` and pushes to `ghcr.io`. |
| `docs.yml` | Changes to `docs/` or `mkdocs.yml` | Builds the site with `--strict`. On `main`, publishes it to GitHub Pages. |
| Dependabot | Weekly | Updates for GitHub Actions, npm, the Docker base image and the documentation requirements. |

### Releasing

Push a tag like `v1.2.3` to publish the image as `1.2.3`, `1.2` and `1`, next
to `latest` and `sha-<commit>`.

```bash
git tag v1.2.3
git push origin v1.2.3
```

### One-time repository setup

- **GitHub Pages:** in the repository settings, under Pages, set the source to
  **GitHub Actions**. The docs workflow then deploys on every change to `main`.
- **Container image visibility:** the first push creates the package as private.
  In the package settings, make it public so people can pull it without logging
  in, and connect it to the repository.
- **Docker Hub login (recommended):** the image build pulls BuildKit, QEMU and the
  `node` base image from Docker Hub, which limits anonymous pulls per address, and
  GitHub's runners share addresses, so `ci.yml` and `docker.yml` can fail with
  `429 Too Many Requests`. Create a read-only access token in Docker Hub and save
  it with your user name as the repository secrets `DOCKERHUB_USERNAME` and
  `DOCKERHUB_TOKEN`. Both workflows log in when the secrets exist and run as
  before when they do not. Pull requests from Dependabot do not receive the
  repository secrets: add the same two under **Dependabot** secrets to cover them.
