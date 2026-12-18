# Configuration

The server is configured with environment variables only. There are no
configuration files. A wrong value stops the server at start with a message that
names the setting, so a typo is never silently ignored.

## Reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | TCP port to listen on. |
| `HOST` | `0.0.0.0` | Address to listen on. Use `127.0.0.1` when a reverse proxy runs on the same machine. |
| `CARGOPEEK_PRIVATE_HOSTS` | empty | Registries on a private network that the gateway may reach. See [below](#cargopeek_private_hosts) and [Private registries](private-registries.md). |
| `CARGOPEEK_REGISTRY_AUTH` | empty | Accounts the gateway signs in with, as JSON like the `auths` of a Docker `config.json`. See [below](#cargopeek_registry_auth) and [Credentials](private-registries.md#credentials). |
| `CARGOPEEK_REGISTRY_AUTH_FILE` | empty | The same, read from a file (a Docker or Kubernetes secret). Not together with `CARGOPEEK_REGISTRY_AUTH`. |
| `CARGOPEEK_DISABLE_LOGIN` | `false` | `true` turns off signing in from the page. See [below](#cargopeek_disable_login). |
| `CARGOPEEK_ALLOWED_HOSTS` | empty (any) | Names the page may be served under. See [below](#cargopeek_allowed_hosts). |
| `CARGOPEEK_CACHE_DIR` | empty (off) | A folder where the server keeps what it reads by digest, so it is not downloaded again. See [below](#cargopeek_cache_dir) and [Image cache](cache.md). |
| `CARGOPEEK_CACHE_MAX_SIZE` | `10GB` | How much the cache keeps, least recently used first out. Only with `CARGOPEEK_CACHE_DIR`. |
| `CARGOPEEK_DISABLE_SEARCH` | `false` | `true` turns off the Docker Hub suggestions. See [below](#cargopeek_disable_search). |
| `CARGOPEEK_DISABLE_BASES` | `false` | `true` turns off the lookup of base images. See [below](#cargopeek_disable_bases). |
| `CARGOPEEK_DISABLE_VULNS` | `false` | `true` turns off the vulnerability check. See [below](#cargopeek_disable_vulns). |
| `CARGOPEEK_DIST` | `dist/` next to the server | Directory with the built web application. Only needed when you run the server from another layout. |
| `NODE_EXTRA_CA_CERTS` | unset | Path to a PEM file with extra certificate authorities, for registries that use a private CA. Read by Node.js. |
| `NODE_USE_ENV_PROXY` | unset | Set to `1` to make outgoing requests use `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. Read by Node.js. |
| `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | unset | Outgoing proxy, when `NODE_USE_ENV_PROXY=1`. |

### `CARGOPEEK_PRIVATE_HOSTS`

A list of hosts, separated by commas or spaces. Each entry has the form

```text
[http://|https://]host[:port]
```

| Entry | Matches |
| --- | --- |
| `registry.corp.example` | `https://registry.corp.example` on port 443. |
| `registry.corp.example:5000` | The same host on port 5000. The port must match exactly. |
| `http://registry.corp.example:5000` | Plain HTTP on port 5000, for a registry without TLS. |
| `*.storage.corp.example` | Any subdomain of `storage.corp.example` on port 443. It does not match `storage.corp.example` itself. |
| `10.20.0.5` | An IPv4 address, on port 443. |
| `http://10.20.0.5:5000` | An IPv4 address with plain HTTP. |
| `[fd00::5]:5000` | An IPv6 address, in brackets. |

A host in this list is **trusted**: it may resolve to a private or loopback
address, and, if written with `http://`, it may be reached without TLS. Trusted
hosts are reachable only when the registry named in the image reference is
itself trusted, so a public registry can never send the gateway to an internal
service. The full rules and examples are in [Private registries](private-registries.md);
the reasoning is in [Security](security.md).

Entries that are not understood stop the server at start, as does a wildcard
that is too wide to be safe:

```text
$ docker run --rm -e CARGOPEEK_PRIVATE_HOSTS='*.com' ghcr.io/marcemv90/cargopeek
cargopeek: A wildcard needs a domain name in CARGOPEEK_PRIVATE_HOSTS: "*.com"
```

!!! note "A wildcard needs at least two labels"
    `*.corp.example` is accepted. `*.com` and `*.local` are not: the part after
    `*.` must contain a dot, and it cannot be an IP address.

### `CARGOPEEK_REGISTRY_AUTH`

JSON with an `auths` object, keyed by registry:

```json
{ "auths": { "registry.corp.example": { "username": "reader", "password": "..." } } }
```

Each entry has `username` and `password`, or `auth` (base64 of `user:password`),
or `identitytoken` (a refresh token), or `registrytoken`; and optionally `realms`,
the hosts of token services that may receive the credentials besides the
registry. The credentials go only to the registry they are for. Everything,
with the rules and the examples, is in [Credentials](private-registries.md#credentials).

The server checks the value at start and stops with a message that names the
registry and the field, never a value:

```text
$ docker run --rm -e CARGOPEEK_REGISTRY_AUTH='{"auths":{"ghcr.io":{}}}' ghcr.io/marcemv90/cargopeek
cargopeek: The entry for "ghcr.io" in CARGOPEEK_REGISTRY_AUTH has no credentials: give "auth", "username" and "password", "identitytoken" or "registrytoken"
```

`CARGOPEEK_REGISTRY_AUTH_FILE` takes the path of a file with the same JSON. If
the file cannot be read the server stops with `Cannot read
CARGOPEEK_REGISTRY_AUTH_FILE` and the error code.

### `CARGOPEEK_ALLOWED_HOSTS`

A list of names, separated by commas or spaces, that the page may be served
under: the `Host` header of the request. Empty means any. An entry with no port
matches any port (`cargopeek.corp.example`), one with a port only that port
(`localhost:8080`). A request under another name gets `403 Host not allowed`.

Set it whenever the gateway holds credentials. A web page on another site can
make a browser inside your network reach the instance under the page's own name
(DNS rebinding); the browser then treats the instance as the same origin, and the
usual cross-site check does not apply. Checking the name closes that.

### `CARGOPEEK_CACHE_DIR`

Off unless set. The folder where the server keeps the layers, image configs and
manifests it reads **by digest**, so the next time anyone opens the same image it
answers from disk and does not download it again. A tag is never kept, only what a
digest names, so a tag that is republished is seen as soon as it is. Mount a volume
there:

```bash
docker run -d -p 8080:8080 \
  -e CARGOPEEK_CACHE_DIR=/cache -e CARGOPEEK_CACHE_MAX_SIZE=20GB \
  -v cargopeek-cache:/cache \
  ghcr.io/marcemv90/cargopeek:latest
```

`CARGOPEEK_CACHE_MAX_SIZE` is a number with a unit (`500MB`, `20GB`, `1.5TB`, units
of 1024) or `unlimited`; the entries used least recently are removed when the folder
is over it. A folder that cannot be written, a size that is not one, or a size
without a folder stops the server at start with a message that names the setting:

```text
$ docker run --rm --read-only -e CARGOPEEK_CACHE_DIR=/cache ghcr.io/marcemv90/cargopeek
cargopeek: Cannot write to CARGOPEEK_CACHE_DIR /cache (EROFS): the user that runs the server needs write access to it
```

What is kept, what is not, and how it treats private images, is in
[Image cache](cache.md). The public deployment on Vercel has no such setting.

### `CARGOPEEK_DISABLE_SEARCH`

By default, typing a plain name in the search box asks Docker Hub for matching
repositories. That is the only place where the gateway contacts a host that is
not the registry of the image you asked for. On a network without internet
access, or where you do not want any lookups to Docker Hub, set it to `true`
(`1`, `yes` and `on` also work). The box then shows no suggestions, and the
gateway answers `404 Search is turned off on this server` to search requests.

### `CARGOPEEK_DISABLE_BASES`

The Layers tab names the base images of an image by asking a few public
repositories (Docker Hub, `mcr.microsoft.com`, `gcr.io`) whether they hold its
layers. Each question carries one layer digest and nothing else, but it does
leave the instance: on a network without internet access it only fails, and where
digests of internal images should not be sent to a third party you may not want
it. Set it to `true` (`1`, `yes` and `on` also work) to skip the lookup. The
timeline is then the flat list of steps, the Vulnerabilities tab has no Image view
and no base image labels, and the gateway answers
`404 Base image detection is turned off on this server`.

### `CARGOPEEK_DISABLE_VULNS`

The [Vulnerabilities tab](../usage/vulnerabilities.md) asks `api.osv.dev`, from
the browser, about the packages of the image, and it starts by itself for images
from public registries. The gateway is not on that path, so it cannot stop the
request, but it can tell the page not to make it. Set it to `true` (`1`, `yes`
and `on` also work) and the page, which asks the gateway for its features
(`/api/registry?kind=config`), shows that the check is off and sends no package
name anywhere. On a network that cannot reach `api.osv.dev` it also saves a
failing request on every image. The same switch covers the one other request of the
scan: for an image with Apache Tomcat the page reads the Tomcat project's list of
vulnerabilities from `raw.githubusercontent.com` (the address names the branch,
for example `security-10.xml`, and nothing about the image).

Images from the hosts of `CARGOPEEK_PRIVATE_HOSTS` never start the scan by
themselves, with or without this setting.

### `CARGOPEEK_DISABLE_LOGIN`

A person can type a username and password, or a token, in the page to open a
private image ([Private images](../usage/private-images.md)). The page sends it
to the gateway in a header of each request for that registry (`X-Registry-Authorization`), and the
gateway uses it for that request and forgets it. It is on by default. Set the
variable to `true` (`1`, `yes` and `on` also work) and the gateway refuses any
request that carries one (`403 Signing in from the page is turned off on this
server`) and tells the page not to show the form (`kind=config`). Do it where you
do not want passwords to pass through the server, for example a public
deployment; accounts you set yourself with `CARGOPEEK_REGISTRY_AUTH` still work.

The rules are those of [Credentials](private-registries.md#credentials): the
account goes only to the registry origin it was typed for, only after the
registry answers `401`, and to a token service only when it is on the registry's
own host or is one the gateway knows (Docker Hub and GitLab); an account typed in
the page cannot add to that list. It is never logged. See
[Security](security.md#accounts-typed-in-the-page).

## Examples

A registry behind a corporate CA, with an object store on another host:

```bash
docker run -d --name cargopeek -p 8080:8080 \
  -e CARGOPEEK_PRIVATE_HOSTS="registry.corp.example, *.s3.corp.example" \
  -e CARGOPEEK_DISABLE_SEARCH=true \
  -e CARGOPEEK_DISABLE_BASES=true \
  -e CARGOPEEK_DISABLE_VULNS=true \
  -e NODE_EXTRA_CA_CERTS=/certs/corp-ca.pem \
  -v /etc/ssl/corp-ca.pem:/certs/corp-ca.pem:ro \
  ghcr.io/marcemv90/cargopeek:latest
```

Behind an outgoing proxy:

```bash
docker run -d --name cargopeek -p 8080:8080 \
  -e NODE_USE_ENV_PROXY=1 \
  -e HTTPS_PROXY=http://proxy.corp.example:3128 \
  -e NO_PROXY=registry.corp.example \
  ghcr.io/marcemv90/cargopeek:latest
```

See [Private registries](private-registries.md#outgoing-proxy) for what a proxy
changes for the address checks.

## Security headers

Every response, including errors, carries the headers that the public
deployment uses (they are defined once, in `vercel.json`, and the server reads
them from there):

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; img-src 'self' data:; connect-src 'self' https:; style-src 'self'; script-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |

They are not configurable. If your reverse proxy adds a conflicting policy,
the application may stop working; see [Reverse proxy and TLS](reverse-proxy.md).

## HTTP behaviour

- Only `GET` and `HEAD` are accepted; anything else gets `405`. The gateway
  endpoint accepts `GET` only.
- Files under `/assets/` carry a content hash and are served with
  `Cache-Control: public, max-age=31536000, immutable`. Everything else is
  `no-cache` with a weak `ETag`, so a new release is picked up on the next load.
- Text files over 1 KB are compressed with Brotli or gzip when the browser
  accepts them. Compressed copies are made once and kept in memory.
- Dotfiles, path traversal and directory listings are refused with `404`.
