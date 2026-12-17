# Private registries

The public deployment of cargopeek refuses to talk to anything that is not a
public HTTPS host, so nobody can use it to reach into a network. A self-hosted
instance can be told which internal hosts are safe to reach. This page explains
how.

!!! info "Anonymous access only"
    cargopeek never sends credentials. A registry on your network must allow
    **anonymous pulls** for the repositories you want to explore. Most
    registries can do that per project or per repository (a "public" project in
    Harbor or GitLab, an anonymous access setting in Nexus or Artifactory). Check
    the documentation of yours. See [Security](security.md) for what this means for
    who can see what.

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
| `This image does not allow anonymous access` | The registry answered `401` even to an anonymous token request. Make the project or repository public. |
| `Registry timed out` | No answer within 20 seconds. |
| Works for the manifest, fails on layers | The storage host that the layer redirect points to is not in the list. |

!!! note "What has been verified"
    The trusted-host behaviour is covered by automated tests that run the
    gateway against a fake registry on the loopback interface: the token flow,
    a redirect to a second server, plain HTTP, wildcards, and the refusal of a
    redirect to an untrusted host. It has not been run against a real Harbor,
    Nexus, Artifactory or GitLab registry yet. If you try it, please report the
    result.
