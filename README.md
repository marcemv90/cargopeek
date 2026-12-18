<img src="public/icon.svg" alt="cargopeek logo" width="96" align="right">

# cargopeek

Look inside a container image without pulling it. Type the name of an image
(`nginx:latest`, `ghcr.io/org/app:1.0`) and cargopeek shows, from any OCI
registry and straight in the browser:

- **An overview** of the image: its size, how it starts, and what is worth a
  look (running as root, a very old build, secrets, serious vulnerabilities).
- **The build**: the layers grouped by the base image each comes from, every
  instruction, the merged filesystem with its owners and permissions, a diff
  between any two steps, and the history of a single file across layers.
- **The environment**: the variables of the image and how each one changed along
  the build.
- **The software**: the installed packages and the libraries of applications
  (Java, Go, Python, Node.js, Ruby, PHP, .NET), with a software bill of materials
  to download, and their known vulnerabilities, which are found by themselves
  when an image is opened.
- **Secrets** left in the environment, in the build commands and in the files.
- **The configuration** and the tags of the repository.
- **A comparison of two tags**, with the same sections as an image, for what
  breaks a deployment. It can be copied as Markdown for a pull request.

A private image asks you to sign in (a username and password, or a token). The
account is kept in the memory of the page for the time needed to read the image,
and is never saved in the browser.

Vite, React and TypeScript single-page app, plus one stateless function
(`api/registry.ts`) that proxies registry requests. It runs on Vercel, or as a
single container on your own network.

Documentation: <https://marcemv90.github.io/cargopeek/>

The interface follows GitHub's look, using the colors of GitHub Primer
(`@primer/primitives`) and its icons (`@primer/octicons-react`), both MIT. The
theme is light, dark or the device's, which is the default. Files are coloured
with highlight.js (BSD-3-Clause).

## Self-host with Docker

```bash
docker run --rm -p 8080:8080 ghcr.io/marcemv90/cargopeek:latest
```

Open <http://localhost:8080>. The image holds the app and the gateway in one
Node process, with no database and no runtime dependencies. It works with a
read-only filesystem and runs as a non-root user. `docker-compose.yml` has the
same setup.

To explore registries on a private network, list them in
`CARGOPEEK_PRIVATE_HOSTS`:

```bash
docker run --rm -p 8080:8080 \
  -e CARGOPEEK_PRIVATE_HOSTS=registry.corp.example \
  ghcr.io/marcemv90/cargopeek:latest
```

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST` | Where to listen. Default `8080` on `0.0.0.0`. |
| `CARGOPEEK_PRIVATE_HOSTS` | Private registries the gateway may reach, e.g. `registry.corp.example, http://10.0.0.5:5000, *.s3.corp.example`. |
| `CARGOPEEK_REGISTRY_AUTH`, `CARGOPEEK_REGISTRY_AUTH_FILE` | Accounts the gateway signs in with to read private images, in the format of the `auths` of a Docker `config.json`. One of the two, not both. |
| `CARGOPEEK_ALLOWED_HOSTS` | Names the page may be served under. Set it where the gateway holds credentials. |
| `CARGOPEEK_DISABLE_LOGIN` | `true` turns off signing in from the page (a username and password or a token typed for a private image, kept in the memory of the page and never stored). |
| `CARGOPEEK_DISABLE_SEARCH` | `true` turns off the Docker Hub suggestions (no internet). |
| `CARGOPEEK_DISABLE_BASES` | `true` turns off the lookup of base images (no internet). |
| `CARGOPEEK_DISABLE_VULNS` | `true` turns off the vulnerability check, which asks `api.osv.dev` from the browser (no internet, or private images). |
| `NODE_EXTRA_CA_CERTS` | A PEM file with your own certificate authority. |
| `NODE_USE_ENV_PROXY` | `1` to use `HTTPS_PROXY` and `NO_PROXY` for outgoing requests. |

Out of the box cargopeek opens what a registry serves to anyone. To read private
images, give the server an account for each registry (user and password, a token
or a refresh token): it signs in on the server, never in the browser, and the
password never reaches the page. Anyone who can open the instance can then read
what those accounts can read, so read the
[self-hosting guide](https://marcemv90.github.io/cargopeek/self-hosting/) and
its security page before exposing an instance beyond your own network.

The image is published to `ghcr.io/marcemv90/cargopeek` by the `docker.yml`
workflow: `latest` follows `main`, and a `v1.2.3` tag publishes `1.2.3`, `1.2`
and `1`, for `linux/amd64` and `linux/arm64`.

## Run locally

    npm install
    npm run dev         # http://localhost:5173, serves the gateway at /api/registry too
    npm test            # unit tests (Vitest)
    npm run typecheck
    npm run theme       # regenerate src/theme.css after using a new Primer color token

To check the production build, including the production security headers
(CSP), serve it with:

    npm run build && npm run preview   # http://localhost:4173

To run the self-hosted server from source:

    npm run build && npm run build:server
    npm start           # http://localhost:8080

Node 22 or newer.

## Deploy to Vercel

Import the repository in Vercel. The framework preset is detected as Vite and
is also set in `vercel.json`. No environment variables are needed. The build
runs `npm run build`, which type-checks first, so a type error fails the
deployment. Static files come from `dist/`, the gateway from `api/registry.ts`.

Note: the Vercel Hobby plan is for non-commercial use only, with limited
monthly transfer. Consider adding a rate limit rule for `/api/registry` in the
Vercel firewall. A company that wants to run it should self-host instead.

## License

cargopeek is source-available under the
[Functional Source License, Version 1.1, ALv2 Future License](LICENSE)
(`FSL-1.1-ALv2`). In plain words:

- You may read, run, copy and change it, and use it for any purpose except a
  competing one. That includes running it on your company network for your own
  people, using it at work, teaching and research.
- A competing use is offering cargopeek, or something that does substantially
  the same, to other people as a commercial product or service.
- Each version also becomes available under the Apache License 2.0 two years
  after it was published.

This is a summary. The text of the [license](LICENSE) is what counts. More in the
[documentation](https://marcemv90.github.io/cargopeek/license/).

## Documentation

The documentation is built with MkDocs Material from `docs/` and published to
GitHub Pages by `.github/workflows/docs.yml`.

    python3 -m venv .venv-docs
    .venv-docs/bin/pip install -r docs/requirements.txt
    .venv-docs/bin/mkdocs serve

## CI/CD

- `ci.yml`: type-check, tests, both builds and a smoke test of the Docker image.
- `docker.yml`: publishes the image to the GitHub Container Registry.
- `docs.yml`: builds the documentation, and publishes it from `main`.
