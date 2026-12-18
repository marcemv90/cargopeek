# Run with Docker

## The image

The image is published to the GitHub Container Registry:

```text
ghcr.io/marcemv90/cargopeek
```

| Tag | Follows |
| --- | --- |
| `latest` | The `main` branch. |
| `1.2.3`, `1.2`, `1` | Releases tagged `v1.2.3` in the repository. |
| `sha-<commit>` | One exact commit. |

Each tag is a multi-architecture image for `linux/amd64` and `linux/arm64`, and
carries provenance and an SBOM. For production, pin a version or a digest
instead of using `latest`, so an upgrade is something you decide:

```bash
docker pull ghcr.io/marcemv90/cargopeek:1.2.3
docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/marcemv90/cargopeek:1.2.3
```

## Run it

```bash
docker run -d --name cargopeek \
  --restart unless-stopped \
  -p 8080:8080 \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  ghcr.io/marcemv90/cargopeek:latest
```

The flags after `-p` are optional hardening. The server writes nothing to disk,
so it runs with a read-only root filesystem and no Linux capabilities. It
runs as the unprivileged `node` user and listens on port 8080, which needs no
privileges.

## Docker Compose

The repository has a `docker-compose.yml` with the same settings:

```yaml
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    ports:
      - "8080:8080"
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    environment:
      PORT: "8080"
      CARGOPEEK_PRIVATE_HOSTS: "registry.corp.example"
```

```bash
docker compose up -d
docker compose logs -f cargopeek
```

## Health check

The image declares a `HEALTHCHECK` that requests `/healthz` every 30 seconds.
The endpoint answers `200 ok` and does not touch any registry, so it is also
the right target for a load balancer or an orchestrator probe.

```bash
docker inspect --format '{{.State.Health.Status}}' cargopeek
```

## Logs

The server writes to standard output, one line per event, so `docker logs`,
your log driver or your platform collects them:

```text
2026-12-16T10:15:01.234Z cargopeek listening on http://0.0.0.0:8080
2026-12-16T10:15:01.234Z private hosts: registry.corp.example:443; sign-in from the page: on; search: on; bases: on; vulnerabilities: on
2026-12-16T10:15:07.810Z api manifests registry.corp.example/team/app 1.0 -> 200 41ms
2026-12-16T10:15:08.022Z api blobs registry.corp.example/team/app sha256:3214... -> 200 190ms
2026-12-16T10:15:09.100Z api manifests registry.corp.example/team/secret latest -> 401 25ms (This image does not allow anonymous access)
```

The second line is a summary of what this instance allows: the private hosts
(`none` when there are none), and whether signing in from the page, the
suggestions, the base image lookup and the vulnerability check are on. When the
server has accounts of its own for registries, a line before it lists them and
the kind of each, never a value. API lines show the kind of request, the registry and repository, the tag or
digest, the status and the time. Failures include the reason, which is usually
what you need to find out why an image does not open. The log has no client
addresses and no cookies; put a reverse proxy in front if you need an access log.

## Stopping

`docker stop` sends `SIGTERM`. The server stops accepting connections and lets
open downloads finish for up to 10 seconds before it exits.

## Upgrading

There is no state to migrate. Pull the new image and recreate the container:

```bash
docker compose pull && docker compose up -d
```

Browsers that have the old version open keep working until they reload. The
layer cache kept in each browser is versioned and is re-read automatically if a
release changes its format.

## Build it yourself

```bash
git clone https://github.com/marcemv90/cargopeek.git
cd cargopeek
docker build -t cargopeek .
docker run --rm -p 8080:8080 cargopeek
```

The `Dockerfile` has two stages. The first builds the web application and the
server with `npm ci`; the second is a plain `node:22-alpine` that receives only
the build output. The build stage always runs on the machine's own architecture,
so a multi-architecture build with `docker buildx build --platform
linux/amd64,linux/arm64` needs no emulation for the compile step.

## Mirror the image into your own registry

If the hosts that run the container cannot reach `ghcr.io`, copy the image to a
registry they can reach, from any machine that can reach both:

```bash
docker pull ghcr.io/marcemv90/cargopeek:1.2.3
docker tag  ghcr.io/marcemv90/cargopeek:1.2.3 registry.corp.example/tools/cargopeek:1.2.3
docker push registry.corp.example/tools/cargopeek:1.2.3
```

Without any registry in between, move it as a file with `docker save` and
`docker load`.
