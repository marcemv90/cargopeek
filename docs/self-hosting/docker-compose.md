# Docker Compose

Compose is the easiest way to keep an instance running: one file holds the
image, the port, the settings and the volume for the [image cache](cache.md), and
`docker compose up -d` starts it again after a reboot. This page goes from the
smallest file to one with a reverse proxy.

!!! note "How these files were checked"
    The server and the settings were run and tested. The Compose files were
    checked as YAML, and follow the Compose specification, but they were not
    started here with Docker. If a line does not behave as written, the
    [Compose file reference](https://docs.docker.com/reference/compose-file/) is
    the authority.

## The smallest file

Save this as `compose.yaml` (or `docker-compose.yml`) in an empty folder:

```yaml
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    ports:
      - "8080:8080"
    restart: unless-stopped
```

```bash
docker compose up -d
```

Open `http://localhost:8080`. Public registries work straight away. The next
sections add what you need on top.

To stop it, `docker compose down`. To see what it does, `docker compose logs -f
cargopeek` (see [Logs](docker.md#logs) for what the lines mean).

## The file in the repository

The repository has a [`docker-compose.yml`](https://github.com/marcemv90/cargopeek/blob/main/docker-compose.yml)
that adds hardening and the image cache. It is the one to start from:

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
      CARGOPEEK_CACHE_DIR: /cache
    volumes:
      - cargopeek-cache:/cache

volumes:
  cargopeek-cache:
```

| Line | What it does |
| --- | --- |
| `image` | Pin a version (`:1.2.3`) or a digest in production, so an upgrade is something you decide. See [the image](docker.md#the-image). |
| `ports: "8080:8080"` | Host port on the left, container port on the right. To use another port on the host, change the left number (`"9090:8080"`). Leave the right one. |
| `restart: unless-stopped` | Starts it again after a reboot or a crash, but not after you stopped it. |
| `read_only`, `cap_drop`, `no-new-privileges` | Optional hardening. The server runs as the unprivileged `node` user, needs no Linux capabilities, and writes nothing to disk unless you turn the cache on, and then only in the volume. |
| `CARGOPEEK_CACHE_DIR` and the volume | Keep what is read by digest, so an image opened once is not downloaded again. Optional: remove both lines and the `volumes:` block at the bottom to run with nothing written anywhere. See [Image cache](cache.md). |

!!! tip "The cache is a named volume"
    `docker compose down` keeps it. `docker compose down -v` deletes it, and
    with it everything that was kept. The first time Docker creates it, it takes
    the owner of `/cache` in the image (the `node` user), which is why no
    `chown` is needed. With a folder of the host instead of a named volume, see
    [a folder of the host](cache.md#a-folder-of-the-host).

## Settings in a `.env` file

Compose reads a file called `.env` next to the compose file and replaces
`${NAME}` in the compose file with what it holds. It keeps the settings out of
the YAML, and out of version control if you keep the file out:

```text title=".env"
CARGOPEEK_PRIVATE_HOSTS=registry.corp.example
CARGOPEEK_ALLOWED_HOSTS=cargopeek.corp.example
CARGOPEEK_CACHE_MAX_SIZE=20GB
```

```yaml title="compose.yaml"
    environment:
      CARGOPEEK_CACHE_DIR: /cache
      CARGOPEEK_CACHE_MAX_SIZE: ${CARGOPEEK_CACHE_MAX_SIZE:-10GB}
      CARGOPEEK_PRIVATE_HOSTS: ${CARGOPEEK_PRIVATE_HOSTS:-}
      CARGOPEEK_ALLOWED_HOSTS: ${CARGOPEEK_ALLOWED_HOSTS:-}
```

`${NAME:-default}` uses the default when the variable is unset or empty, and an
empty value is the same as not setting these variables. The whole list of
settings is in [Configuration](configuration.md).

## Registries on your network

Tell the gateway which registries it may reach, and which names the page is
served under:

```yaml
    environment:
      CARGOPEEK_PRIVATE_HOSTS: "registry.corp.example, *.storage.corp.example"
      CARGOPEEK_ALLOWED_HOSTS: "cargopeek.corp.example"
```

The first is what lets the gateway talk to a registry on a private address.
The second checks the `Host` header, and matters most when the gateway also
holds an account. Both are explained in [Private registries](private-registries.md).

A registry that runs in the same Compose file is reached by its service name.
It has no TLS inside the Compose network, so name it with `http://`:

```yaml
services:
  registry:
    image: registry:2
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    environment:
      CARGOPEEK_PRIVATE_HOSTS: "http://registry:5000"
```

You then open images as `registry:5000/team/app:1.0`.

## Accounts for private registries

An account in an environment variable shows in `docker inspect`. A Compose
secret is a file instead, and `CARGOPEEK_REGISTRY_AUTH_FILE` reads it:

```yaml
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    environment:
      CARGOPEEK_PRIVATE_HOSTS: "registry.corp.example"
      CARGOPEEK_ALLOWED_HOSTS: "cargopeek.corp.example"
      CARGOPEEK_REGISTRY_AUTH_FILE: /run/secrets/registry_auth
    secrets:
      - registry_auth

secrets:
  registry_auth:
    file: ./registry-auth.json
```

`registry-auth.json` has the shape of the `auths` of a Docker `config.json`; see
[Credentials](private-registries.md#credentials) for the format, the token
services and what the gateway does with it. Keep the file out of version control
and readable by you only (`chmod 600`).

!!! warning "Anyone who can open the page can read what the account can read"
    Put the instance behind your own sign-in, and set
    `CARGOPEEK_ALLOWED_HOSTS`. [Security](security.md#authentication) says why.

## A private certificate authority

If the registry uses a certificate from your own authority, mount the
certificate and point Node.js at it:

```yaml
    environment:
      NODE_EXTRA_CA_CERTS: /certs/ca.pem
    volumes:
      - ./ca.pem:/certs/ca.pem:ro
```

## Behind an outgoing proxy

```yaml
    environment:
      NODE_USE_ENV_PROXY: "1"
      HTTPS_PROXY: http://proxy.corp.example:3128
      NO_PROXY: registry.corp.example
```

A proxy resolves names itself, which changes what the address checks can do. See
[Private registries](private-registries.md#outgoing-proxy).

## With a reverse proxy and TLS

For real users put a proxy in front, so the page is served over HTTPS (the copy
buttons need it, and a typed password should never cross the network in the
clear). Here Caddy gets the certificate and cargopeek is not published on the
host at all:

```yaml title="compose.yaml"
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    expose:
      - "8080"
    environment:
      CARGOPEEK_ALLOWED_HOSTS: "cargopeek.corp.example"
      CARGOPEEK_CACHE_DIR: /cache
    volumes:
      - cargopeek-cache:/cache

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
    depends_on:
      cargopeek:
        condition: service_healthy

volumes:
  cargopeek-cache:
  caddy-data:
```

```text title="Caddyfile"
cargopeek.corp.example {
    reverse_proxy cargopeek:8080 {
        flush_interval -1
    }
}
```

`expose` makes the port reachable by the other services of the file and by
nothing else. The rules a proxy must follow (root path, no buffering, long
timeouts) and the nginx and Traefik versions are in
[Reverse proxy and TLS](reverse-proxy.md).

## Health check, logs and limits

The image already declares a health check on `/healthz` (see
[Health check](docker.md#health-check)), so `docker compose ps` shows
`healthy`, and another service can wait for it with
`depends_on: ... condition: service_healthy`, as above.

The server logs one line per request to standard output. Docker keeps that log
without a limit unless you ask, so rotate it:

```yaml
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

The server streams, so it needs little memory. A limit is a safety net, not a
requirement:

```yaml
    mem_limit: 256m
    cpus: 1
```

## Build it from the repository

To run the code you have checked out instead of the published image, replace
`image` with `build`:

```yaml
services:
  cargopeek:
    build: .
```

```bash
docker compose up -d --build
```

## Upgrading

```bash
docker compose pull
docker compose up -d
```

There is nothing to migrate. The volume of the [image cache](cache.md) is kept,
and what is in it stays valid: it is named by digest, which does not change
between versions.

## When it does not start

| What you see | What to do |
| --- | --- |
| `Cannot write to CARGOPEEK_CACHE_DIR /cache (EROFS)` | `read_only: true` and no volume at `/cache`. Add the `volumes:` lines, or remove `CARGOPEEK_CACHE_DIR`. |
| `Cannot write to CARGOPEEK_CACHE_DIR ... (EACCES)` | The folder is not writable by the `node` user (user ID 1000). A named volume is; for a folder of the host see [a folder of the host](cache.md#a-folder-of-the-host). |
| `port is already allocated` | Another program uses 8080 on the host. Change the left number of `ports`. |
| The page opens but an internal registry does not | The name is missing from `CARGOPEEK_PRIVATE_HOSTS`, or it needs `http://` or a port. See [Troubleshooting](../troubleshooting.md). |
| `Host not allowed` | The name in the address bar is not in `CARGOPEEK_ALLOWED_HOSTS`. |
