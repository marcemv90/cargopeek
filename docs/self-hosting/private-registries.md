# Private registries

The public deployment of cargopeek refuses to talk to anything that is not a
public HTTPS host, and it holds no account of its own, so nobody can use it to
reach into a network or to read the private images of someone else. (People can
still sign in from the page with an account of their own: see
[below](#signing-in-from-the-page).) A self-hosted instance can be told which
internal hosts are safe to reach, and can be given an account for each registry
that asks for a login. This page explains all of it.

!!! info "Two separate things"
    **Reaching** a registry is [`CARGOPEEK_PRIVATE_HOSTS`](#which-hosts-to-list):
    which hosts on your network the gateway may talk to.
    **Signing in** is [`CARGOPEEK_REGISTRY_AUTH`](#credentials): which account it
    uses there. A registry that allows anonymous pulls for the repositories you
    want needs only the first. A registry that asks for a login needs both
    (unless it is public on the Internet, where only the second applies, for
    example `ghcr.io` with a token).

!!! warning "The vulnerability scan talks to the Internet"
    Reading an image from a private registry stays inside your network. The
    [Vulnerabilities tab](../usage/vulnerabilities.md) does not: when someone
    presses **Scan** (it never starts by itself for an image from a trusted
    private host), their browser sends the package names and versions of the
    image to `api.osv.dev`. Set `CARGOPEEK_DISABLE_VULNS=true` to turn it off.
    See [Security](security.md#the-vulnerability-scan).

## The shortest path

1. Run cargopeek on a host or cluster that can reach the registry.
2. Add the registry's name to `CARGOPEEK_PRIVATE_HOSTS`.
3. Open cargopeek and type the image as you would for `docker pull`.

```bash
docker run -d --name cargopeek -p 8080:8080 \
  -e CARGOPEEK_PRIVATE_HOSTS=registry.corp.example \
  ghcr.io/marcemv90/cargopeek:latest
```

Then explore `registry.corp.example/team/app:1.4.2`.

## Which hosts to list

A registry often involves more than one host. List every one the gateway has to
talk to:

| Host | Why it is needed | How to tell |
| --- | --- | --- |
| The registry | It serves manifests and tags. | The first part of your image reference. |
| The token service | Some registries send the client to a separate host to get an anonymous token. | The `realm` in the `WWW-Authenticate` header of a `401` answer from the registry. |
| The blob storage | Many registries answer layer downloads with a redirect to object storage such as MinIO or S3. | The `Location` of the redirect, for example in `curl -I` on a blob. |

```bash
# The realm of the token service
curl -sI https://registry.corp.example/v2/ | grep -i www-authenticate

# Where a layer download is redirected to
curl -sI https://registry.corp.example/v2/team/app/blobs/sha256:<digest> | grep -i location
```

Those commands work when the registry answers without credentials; otherwise
ask whoever runs the registry. If a host is missing, the gateway refuses it, and the log line for the failing
request names the reason. When storage lives under many names, use a wildcard:
`*.s3.corp.example`.

## Credentials

Give the gateway an account for each registry that asks for a login, in the
same format as the `auths` of a Docker `config.json`, which is what `docker
login` writes and what a Kubernetes `dockerconfigjson` secret holds:

```json
{
  "auths": {
    "registry.corp.example": { "username": "cargopeek-reader", "password": "..." },
    "ghcr.io": { "auth": "Y2FyZ29wZWVrOmdocF8uLi4=" },
    "https://index.docker.io/v1/": { "username": "someone", "password": "..." },
    "myregistry.azurecr.io": { "identitytoken": "..." },
    "registry.example.com": { "registrytoken": "..." }
  }
}
```

Put the JSON in `CARGOPEEK_REGISTRY_AUTH`, or in a file whose path is in
`CARGOPEEK_REGISTRY_AUTH_FILE` (a Docker or Kubernetes secret mounted as a file
keeps it out of `docker inspect` and the process environment). Set one of them,
not both. A wrong value stops the server at start, and the message names the
registry and the field, never a value.

### What each entry may hold

| Entry | Use it for | What the gateway does |
| --- | --- | --- |
| `username` and `password`, or `auth` (the base64 of `user:password`) | Harbor, Nexus, Artifactory, GitLab, Quay, GHCR (a personal access token as the password), Docker Hub, Google Artifact Registry (`oauth2accesstoken` and an access token, or `_json_key` and the JSON key), AWS ECR (`AWS` and the output of `aws ecr get-login-password`, which lasts twelve hours), Azure Container Registry (a service principal or a repository token) | If the registry asks for **Basic**, sends it. If it asks for a **Bearer** token, asks the token service for one with the user and password and sends the token to the registry. |
| `identitytoken` | A registry that gives out OAuth2 refresh tokens, such as Azure Container Registry (`az acr login --expose-token`) | Exchanges the refresh token for an access token at the token service. |
| `registrytoken` | A token you already have | Sends it to the registry as a Bearer token, as it is. |

The key is the registry as people type it in an image reference: `registry.corp.example`,
`registry.corp.example:5000`, or `http://10.0.0.5:5000` for a registry without
TLS (the same registry must be in [`CARGOPEEK_PRIVATE_HOSTS`](#which-hosts-to-list)
written with `http://`). A key without a scheme is HTTPS. Docker Hub can be
written `docker.io`, `index.docker.io`, `registry-1.docker.io` or the
`https://index.docker.io/v1/` that `docker login` writes. A key cannot have a
path: an account is for a whole registry, and the gateway cannot narrow it to
one repository. Use an account that can read only what you want to show.

Not supported: Docker credential helpers (`credsStore`, `credHelpers`, which run
programs), cloud identities that need an SDK (use the token commands above), and
client certificates.

### Where the credentials go

The rules are narrow on purpose:

- Credentials are **sent only to the registry they are for**, and to the token
  service of that registry when it is the same host. They are never sent to the
  browser, never logged, and never part of an error message.
- A redirect to another host (a layer in object storage, for example) is
  followed **without** them, and the gateway reads it itself: the signed address
  of your storage is not handed to the browser when the request was signed in.
- A registry cannot send them elsewhere by naming another host as its token
  service: see [token services](#token-services-on-another-host).
- A registry with no entry is read anonymously, as before. An entry is used
  only after the registry answers `401`, so a registry that needs nothing never
  sees the account.
- What was read signed in is marked private: the gateway answers with
  `Cache-Control: private` (no shared cache or CDN keeps it), and the page treats
  the image like one from a private host, so the
  [vulnerability scan](../usage/vulnerabilities.md) waits for a person to press
  the button.

### Signing in from the page

An account does not have to be set on the server. When an image needs a login the
page offers a form ([Private images](../usage/private-images.md)), and the account
typed there is used for the requests of that image and forgotten: the browser keeps
it in memory only, and the gateway never stores or logs it.

- It travels in the `X-Registry-Authorization` header of each request, not in
  `Authorization`, which a proxy in front of the instance may use for its own
  sign-in. Use HTTPS between the browser and the instance, and do not log request
  headers in a proxy that sees them.
- The rules are the same as for the account of the server: only to the registry it
  was typed for, only after a `401`, a token service only on the registry's own host
  or one of the two the gateway knows, a redirect without it (the gateway reads the
  layer itself). Typed accounts cannot use `realms`: for a registry that signs in at
  another host, the operator puts the account on the server, or the person types a
  token.
- An account typed in the page replaces the server's own for that request.
- Answers read this way are `Cache-Control: private, no-store` and marked private,
  so no cache keeps them and the vulnerability scan waits for the button.
- `CARGOPEEK_DISABLE_LOGIN=true` turns it off.

The gateway still has no users: anyone who can open the instance can type an
account, and read what that account can read. Do not enable it where the
connection is not encrypted.

### Token services on another host

Some registries send the client to a different host for the token: Docker Hub
(`registry-1.docker.io` sends to `auth.docker.io`) and GitLab (`registry.gitlab.com`
sends to `gitlab.com`) do, and the gateway knows those two. For any other
registry whose token service is on another host, list that host in `realms`:

```json
{ "auths": { "registry.corp.example": { "username": "...", "password": "...", "realms": ["sso.corp.example"] } } }
```

Without it the gateway refuses (`The registry uses a token service that this
server is not set up to send credentials to`) and the log names the host to add.
The host must also be allowed by the usual rules: public, or in
`CARGOPEEK_PRIVATE_HOSTS`. The realm is read from the `WWW-Authenticate` header of
the registry: `curl -sI https://registry.corp.example/v2/ | grep -i www-authenticate`.

### Protect the instance

An instance with credentials lets **everyone who can open it** read what those
accounts can read. The gateway has no users of its own.

1. Use an account that can read only what you want to show: a read-only
   robot account of a project, not a person's login.
2. Put the instance behind your own sign-in: a [reverse proxy](reverse-proxy.md)
   with your single sign-on, or a network only your staff can reach.
3. Set `CARGOPEEK_ALLOWED_HOSTS` to the names the page is served under
   (`cargopeek.corp.example`, no scheme). A request that arrives under another
   name gets `403 Host not allowed`. This stops DNS rebinding, where a web page
   from another site makes a browser on your network talk to the instance as if
   it were its own origin. The server warns at start when credentials are set
   and this is not.
4. Never put credentials in a public deployment, a Vercel project that anyone
   can open included: everybody would read your private images.

With the [image cache](cache.md) on, what a trusted host or the account reads is
also kept on the disk of the instance, in a part of its own for that registry. The
folder then holds your private images: keep it for the server's user, and delete it
if you retire the instance. What a person typed in the page to sign in is never
kept.

### Examples

=== "Docker"

    ```bash
    docker run -d --name cargopeek -p 8080:8080 \
      -e CARGOPEEK_PRIVATE_HOSTS=registry.corp.example \
      -e CARGOPEEK_ALLOWED_HOSTS=cargopeek.corp.example \
      -e CARGOPEEK_REGISTRY_AUTH_FILE=/run/secrets/registry-auth \
      -v ./registry-auth.json:/run/secrets/registry-auth:ro \
      ghcr.io/marcemv90/cargopeek:latest
    ```

=== "Docker Compose"

    ```yaml
    services:
      cargopeek:
        image: ghcr.io/marcemv90/cargopeek:latest
        ports: ["8080:8080"]
        environment:
          CARGOPEEK_PRIVATE_HOSTS: registry.corp.example
          CARGOPEEK_ALLOWED_HOSTS: cargopeek.corp.example
          CARGOPEEK_REGISTRY_AUTH_FILE: /run/secrets/registry-auth
        secrets: [registry-auth]
    secrets:
      registry-auth:
        file: ./registry-auth.json
    ```

=== "Kubernetes"

    ```yaml
    # kubectl create secret generic cargopeek-registry-auth --from-file=config.json=./registry-auth.json
    containers:
      - name: cargopeek
        image: ghcr.io/marcemv90/cargopeek:latest
        env:
          - { name: CARGOPEEK_PRIVATE_HOSTS, value: registry.corp.example }
          - { name: CARGOPEEK_ALLOWED_HOSTS, value: cargopeek.corp.example }
          - { name: CARGOPEEK_REGISTRY_AUTH_FILE, value: /etc/cargopeek/config.json }
        volumeMounts:
          - { name: registry-auth, mountPath: /etc/cargopeek, readOnly: true }
    volumes:
      - name: registry-auth
        secret: { secretName: cargopeek-registry-auth }
    ```

The start-up log lists the registries that have credentials and what kind (never
the values):

```text
registry credentials: registry.corp.example (user and password), ghcr.io (token)
```

## Entry syntax

The syntax is in the [configuration reference](configuration.md#cargopeek_private_hosts).
The rules to remember:

- **The port must match.** `registry.corp.example` means port 443. A registry on
  5000 needs `registry.corp.example:5000`, both in the list and in the image
  reference you type.
- **TLS is the default.** For a registry without TLS write `http://` explicitly,
  for example `http://registry.corp.example:5000`. That entry only allows plain
  HTTP; an `https://` request to the same host and port is a different entry.
- **Wildcards cover subdomains only**, never the bare domain, and need a dotted
  domain.
- **Addresses work too.** `10.20.0.5:5000` or `[fd00::5]:5000`, with or without
  `http://`. Prefer names when you have them.

## How trust is scoped

Trust is deliberately narrow. For every request the gateway decides whether the
**registry in the image reference** is trusted.

- If it is, the trusted hosts are available for the whole request: the registry
  itself, its token service and its redirects. Redirects to a trusted host are
  followed by the gateway, so the browser never has to reach your storage.
- If it is not, a request is judged by the public rules, even when a token
  service or redirect points at a host in your list. A public registry cannot
  use your allowlist to reach an internal service.

In practice: a private registry may depend on private services, and a public one
may not.

## Certificates from a private CA

If your registry uses a certificate signed by an internal authority, give the
container the CA bundle:

```yaml
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    environment:
      CARGOPEEK_PRIVATE_HOSTS: "registry.corp.example"
      NODE_EXTRA_CA_CERTS: /certs/corp-ca.pem
    volumes:
      - ./corp-ca.pem:/certs/corp-ca.pem:ro
```

`NODE_EXTRA_CA_CERTS` adds to the built-in authorities. Without it, the gateway
answers `502 Could not reach the registry`, and the log says
`unable to verify the first certificate` or similar.

The certificate must also be valid for the name you use. Your users' browsers
only talk to cargopeek, not to the registry, so they do not need the CA for this
to work; they need it only to trust cargopeek's own address, if you serve that
over HTTPS with the same authority.

## Outgoing proxy

If the container reaches registries only through a proxy, set
`NODE_USE_ENV_PROXY=1` together with `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`
(Node.js 22.21 or newer; the image ships a current 22.x). List the internal
registries in `NO_PROXY` so they are reached directly. Node prints an
"experimental" warning about the proxy support when it starts; it is harmless.

!!! warning "A proxy weakens the address check"
    The gateway checks that a **public** host resolves to a public address, to
    block requests aimed at internal services. When the request goes through a
    proxy, the name is resolved by the proxy, so the gateway cannot check it. If
    you rely on that protection, do not put cargopeek behind a proxy that can
    reach your internal network, or restrict what the proxy may reach. Hosts
    you list in `CARGOPEEK_PRIVATE_HOSTS` are trusted by name and skip the
    check anyway; they still go through the proxy unless `NO_PROXY` lists them.

## Docker Hub from inside the network

Most companies cannot let hundreds of people pull from Docker Hub through one
address, and many block it outright. Use a **pull-through cache** inside your
network (Harbor proxy projects, Nexus or Artifactory remote repositories, or the
open source Distribution registry in proxy mode), list it in
`CARGOPEEK_PRIVATE_HOSTS` and use that name in image references.

## No internet at all

An air-gapped instance works as long as:

- The image is available on the host (see [mirror the image](docker.md#mirror-the-image-into-your-own-registry)).
- `CARGOPEEK_DISABLE_SEARCH=true`, because the suggestions need Docker Hub.
- `CARGOPEEK_DISABLE_BASES=true`, because the base image lookup asks Docker Hub,
  `mcr.microsoft.com` and `gcr.io`. It stays out of the way when they cannot be
  reached, but each image view would still try.
- `CARGOPEEK_DISABLE_VULNS=true`, because the vulnerability check asks
  `api.osv.dev` from the browser. Without it the tab fails with "Could not reach
  api.osv.dev" on a closed network.
- Image references use your internal registries.

The web page itself loads nothing from outside: its policy allows only its own
files.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| `Invalid image reference` | The registry name has no dot (a single word such as `registry`) or is an IP address, and it is not in `CARGOPEEK_PRIVATE_HOSTS`. |
| `Registry resolves to a non-public address` | The name resolves to a private address and is not in the list. Add it, and check that the port in the entry is the one in the image reference. |
| `Host not allowed` | A public-style name ending in `.local`, `.internal` or `.localhost`, which are never public. Add it to the list. |
| `Port not allowed` | A public registry on a port below 1024 other than 443. Public registries must use 443 or a port from 1024 up. |
| `Could not reach the registry` | Connection refused, DNS failure or a TLS error. Check the container's log for the cause, then `NODE_EXTRA_CA_CERTS` and the network path. |
| `This image does not allow anonymous access` | The registry answered `401` and the gateway has no account for it. Sign in from the page, add one to [`CARGOPEEK_REGISTRY_AUTH`](#credentials), or make the project public. |
| `The registry did not accept that username and password` | The account typed in the page was refused by the token service. A password where the registry wants an access token is the usual cause. |
| `The registry did not give that account access to this image` | The account typed in the page signed in, and the registry still said no. |
| `Signing in from the page is turned off on this server` | `CARGOPEEK_DISABLE_LOGIN` is set. |
| `The registry rejected the credentials configured on this server` | The token service refused the user and password, or the refresh token. Check them, and that they have not expired. |
| `The credentials configured on this server do not give access to this image` | The account signed in and the registry still said no: it may not read that repository. |
| `The registry uses a token service that this server is not set up to send credentials to` | Add the host the log names to `realms`, see [token services](#token-services-on-another-host). |
| `Registry timed out` | No answer within 20 seconds. |
| Works for the manifest, fails on layers | The storage host that the layer redirect points to is not in the list. |

!!! note "What has been verified"
    The trusted-host behaviour and the credentials are covered by automated tests
    that run the gateway against fake registries on the loopback interface: the
    token flow, a redirect to a second server, plain HTTP, wildcards, the refusal
    of a redirect to an untrusted host, Basic, a token fetched with a password, a
    refresh token, a registry token, a token service on another host (refused
    unless listed), no credentials across a redirect, private cache headers and
    the host names the page may use. They have not been run against a real Harbor,
    Nexus, Artifactory, GitLab, Docker Hub, GHCR, ECR, Artifact Registry or Azure
    registry yet. If you try it, please report the result.
