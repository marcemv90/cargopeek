# Self-hosting

cargopeek ships as one container image. It contains the web application and the
gateway in a single Node.js process with no runtime dependencies and no database.
It keeps nothing on disk unless you turn on the optional
[image cache](cache.md).

Self-hosting is the right choice when:

- **Your registry is on a private network.** A hosted instance cannot reach it.
  An instance that runs inside the network can. This is the main reason the
  option exists.
- **You do not want image names to leave your network.** The gateway runs on
  your side, and nothing is sent to a third party.
- **You want your own transfer and rate limits.** A public instance shares one
  address, and the anonymous limits of registries such as Docker Hub, with every
  user it has.

```text
   Your users' browsers
            |
            v
    +--------------+      HTTPS / HTTP        +-------------------+
    |  cargopeek   | -----------------------> | registry.corp...  |
    |  (container) |                          | (private network) |
    +--------------+ ---- optional -------->  | Docker Hub, GHCR  |
                                              +-------------------+
```

## Quick start

```bash
docker run --rm -p 8080:8080 ghcr.io/marcemv90/cargopeek:latest
```

Open `http://localhost:8080`. Public registries work straight away. To reach a
registry on your network, tell the gateway that it is trusted (and, if it asks
for a login, [give it an account](private-registries.md#credentials), or let people
[sign in from the page](private-registries.md#signing-in-from-the-page)):

```bash
docker run --rm -p 8080:8080 \
  -e CARGOPEEK_PRIVATE_HOSTS=registry.corp.example \
  ghcr.io/marcemv90/cargopeek:latest
```

## What to read next

<div class="grid cards" markdown>

- **[Run with Docker](docker.md)**

    Image tags, health checks, logs, upgrades, building from source.

- **[Docker Compose](docker-compose.md)**

    A file to start from, with a volume, secrets, a private certificate
    authority, a reverse proxy with TLS, limits and upgrades.

- **[Image cache](cache.md)**

    Keep what was read by digest in a volume, so an image opened once is not
    downloaded again. Optional.

- **[Configuration](configuration.md)**

    Every setting, in one table.

- **[Private registries](private-registries.md)**

    The allowlist, plain HTTP, storage and token hosts, private certificate
    authorities and outgoing proxies.

- **[Reverse proxy and TLS](reverse-proxy.md)**

    Put it behind nginx, Caddy or Traefik, and why you should.

- **[Security](security.md)**

    What the gateway refuses, what it trusts, and what you still have to do.

- **[Kubernetes](kubernetes.md)**

    A Deployment and Service to start from.

</div>

## Requirements

- A container runtime. The image is published for `linux/amd64` and
  `linux/arm64`.
- Network access from the container to the registries you want to explore.
- A modern browser for the users: one with Web Workers, IndexedDB and
  `DecompressionStream`, which every current browser has.
- Very little capacity. The server streams data and keeps a handful of small
  static files in memory. The heavy work, reading layers, happens in the
  browsers of your users.

## Without Docker

The image is only a packaging of two build outputs. To run the server directly
you need Node.js 22 or newer:

```bash
npm ci
npm run build          # the web application, into dist/
npm run build:server   # the server, into dist-server/
npm start              # http://0.0.0.0:8080
```

`dist/` and `dist-server/` are all that is needed at runtime, together with
`package.json` (it declares that the files are ES modules).
