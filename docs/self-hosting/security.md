# Security

This page describes what cargopeek protects against, how, and what stays your
responsibility when you run it.

## The model

cargopeek is a **proxy that makes requests on behalf of whoever can reach it**.
That is the whole risk: a user of the gateway chooses the host it connects to.
Everything below is about keeping that choice safe.

| Threat | What the gateway does |
| --- | --- |
| A user aims the gateway at an internal service (SSRF). | By default only public HTTPS hosts are allowed. The address that a name resolves to is checked when the connection is made, which also covers DNS rebinding. Loopback, private, link-local, carrier-grade NAT, multicast and other special ranges are refused, as is every IPv6 address that is not global unicast. |
| A registry sends the gateway to another host (token realm, redirect). | Every token realm and every redirect target goes through the same checks. Redirects are followed up to five times. |
| A token leaks to another host. | Tokens stay inside the gateway and are never forwarded to a different host. |
| The credentials of a registry leak. | They are set by the operator and exist only on the server. They are sent to the registry they are for, and to a token service only when it is on that registry's host or listed for it (`realms`): a registry cannot send them elsewhere by naming another host. A redirect is followed without them. They are never sent to the browser, never logged and never in a message. |
| A private image is kept by a shared cache. | An answer read with credentials says `Cache-Control: private`, so no CDN or reverse proxy cache keeps it. |
| The [image cache](cache.md) serves someone what they may not read, or what the registry did not send. | It is off unless the operator sets a folder. It keeps only what hashes to the digest that was asked for, never anything read with an account typed in the page, and keeps what a private host or the operator's account read apart per registry. See [below](#the-image-cache). |
| A web page rebinds its name to your instance. | Where the gateway holds credentials, `CARGOPEEK_ALLOWED_HOSTS` lists the names the page may be served under, and any other `Host` is refused. |
| A crafted reference smuggles a path, user or port. | Registry, repository, tag and digest are checked against strict patterns before a URL is built. A host may only contain host characters; userinfo in a URL is refused. |
| Another website uses your instance as its proxy. | The gateway refuses browser requests whose `Sec-Fetch-Site` header says they come from another site, and accepts `GET` only. This stops web pages, not command-line clients, which is why authentication belongs in front of an exposed instance. |
| A malicious image attacks the viewer. | Registry content is untrusted. It is rendered only as React text, never as HTML. No `href` or `src` is built from registry data except through one function that encodes it as a query value. Responses carry a fixed content type, `nosniff` and `Content-Disposition: attachment`. File previews are plain text. |
| Script injection. | A strict Content Security Policy: scripts, styles and workers only from the page's own origin, no inline code, no `eval`, no framing. |
| Advisory data attacks the viewer. | What OSV.dev sends is untrusted too. Records are copied field by field into a fixed shape and rendered as text. A link is built from a CVE id that passed a strict pattern, or from a URL that is plain `http(s)` without a login, and opens with `noopener noreferrer`. |
| Oversized responses and hangs. | JSON responses are capped at 1 MB, upstream requests time out after 20 seconds. |

## What private hosts change

`CARGOPEEK_PRIVATE_HOSTS` is the only setting that opens the gateway to the
inside of your network, and it does so for exactly the names you list:

- Listed hosts skip the address check, and may use plain HTTP only if written
  with `http://`.
- They are usable only **when the registry in the image reference is itself
  listed**. A public registry cannot make the gateway reach a listed host.
- Wildcards must name a domain with at least two labels, so `*.com` or `*.local`
  cannot be configured by mistake. Bad entries stop the server at start.
- The port is part of the entry.

Still, a user of your instance can ask the gateway to request
`https://<listed host>/v2/<repository>/...` for any repository name. Keep the
list to registries, and think about what else answers on those hosts: a name
that serves a registry on `/v2/` and an admin console on `/` exposes only `/v2/`
paths through cargopeek, but a wildcard that covers many internal services is a
wider opening than a single name.

## The image cache

The optional [image cache](cache.md) is the one place where the server writes to
disk. It adds a place where content can be left behind, so the rules are strict
and short:

- **Off by default**, and only the operator turns it on, with
  `CARGOPEEK_CACHE_DIR`. No request can ask for it, and the public deployment has
  none.
- **Keyed by digest, and checked.** A file is stored under the SHA-256 of what
  was asked for, and only after the server has hashed the whole download and
  found the same digest. A registry (or something on the way to it) that sends other
  bytes gets them passed to the page and not kept, so one bad answer cannot become
  the answer everyone gets. A tag is never answered from the cache: the registry says
  what it means every time. (The manifest it returns is also kept under its own
  digest, if the registry names it and the bytes agree, and at most 4 MB.)
- **Nothing private is shared.** What was read with an account typed in the page is
  never stored and never answered from the cache, and the registry is asked for
  every such request, as without a cache. What was read from a private host, or with
  the operator's account, is kept in a part of its own for that registry and handed
  back only for that registry. It still carries the `private` marks.
- **Names that cannot be paths.** A part of the cache is named by the gateway
  (`public`, or `registry-` and 16 hexadecimal digits) and a file by 64 hexadecimal
  digits. Anything else is refused by the cache itself, so a request cannot reach
  another file.
- **Storing does not hold the server hostage.** A disk that fails, fills or goes
  away stops the storing and not the download. The size is limited
  (`CARGOPEEK_CACHE_MAX_SIZE`), with the least recently used removed first.

Whoever can write to the folder can change what the instance serves, so keep it for
the server's user (the `node` user of the image, which owns a named volume).

## The vulnerability scan

The [Vulnerabilities tab](../usage/vulnerabilities.md) is the one place where
the browser calls a third party: `https://api.osv.dev`. The scan starts by itself
for images from public registries, and sends package names and versions, nothing
else. For an image with Apache Tomcat it also reads one public file, the Tomcat
project's list of vulnerabilities, from `https://raw.githubusercontent.com`; that
request names the branch (`security-10.xml`) and nothing about the image. The
gateway is not involved in either call, so the gateway's address checks do not
apply to them.

For an instance in front of private registries this decides what leaves your
network: the package list of an internal image. Two things protect it:

- An image from one of the hosts of `CARGOPEEK_PRIVATE_HOSTS`, or one the
  gateway had to sign in to read, is marked by the gateway (an
  `x-cargopeek-private` response header), and the scan of such an image waits
  for a person to press the button.
- [`CARGOPEEK_DISABLE_VULNS=true`](configuration.md#cargopeek_disable_vulns)
  turns the check off for every image: the page asks the gateway
  (`kind=config`), shows that the check is off and sends nothing.

If neither is enough, block `api.osv.dev` for the browsers that use the instance
(the scan then fails with a message and nothing else changes). Blocking
`raw.githubusercontent.com` only loses the Tomcat list: the scan answers from OSV
and says so. There is no
setting yet to use another OSV server.

## Authentication

cargopeek does not authenticate its users. It authenticates to registries only
when you tell it to.

- **Registries.** Without `CARGOPEEK_REGISTRY_AUTH` only anonymous access exists:
  anything an anonymous user could pull from the registry, cargopeek can show to
  **everybody who can reach it**. With it, the gateway signs in with the account
  you gave it, and then everybody who can reach the instance can read **whatever
  that account can read**, because the gateway has no users to tell apart. Use a
  read-only account limited to what you want to show, and see
  [Credentials](private-registries.md#credentials).
- **Accounts typed in the page.** People can sign in to a registry from the page
  ([Private images](../usage/private-images.md)). The account is kept in the
  memory of the page, never saved in the browser, and goes to the gateway in a
  header of each request for that registry. See
  [below](#accounts-typed-in-the-page).
- **Users.** Anyone who can reach the port can use the instance. To restrict it,
  put the instance on a network only your staff can reach, or require
  authentication in a [reverse proxy](reverse-proxy.md).

Do not expose an instance with `CARGOPEEK_PRIVATE_HOSTS` or
`CARGOPEEK_REGISTRY_AUTH` set to the open internet without authentication in
front of it. The public deployment never has credentials of its own.

## Accounts typed in the page

What a person types to sign in passes through the instance, so the instance is a
party to it, as any site with a login form. What cargopeek does with it:

- It is held in the memory of the page only: never in `localStorage`,
  `sessionStorage`, IndexedDB, cookies, the address or the history. It is forgotten
  on reload, on **Forget**, after 15 minutes of no use, and when the registry stops
  accepting it. Images read with it are not added to the recent list and their
  layers are not cached in the browser.
- It is sent in `X-Registry-Authorization` on the requests for the registry it was
  typed for, and on no other request. The gateway uses it for that request, never
  stores it, never logs it and never puts it in an error message, and answers with
  `Cache-Control: private, no-store`.
- It goes only to the exact registry origin, only after the registry asks for it
  (`401`), and to a token service only on that registry's own host or one the gateway
  knows. A redirect to storage is followed without it.

What it cannot do for you: use HTTPS from the browser to the instance (the header
carries the password), and keep a proxy or load balancer in front of the instance
from logging request headers. Without those, treat a typed password as exposed. A
browser or password manager may offer to save it; cargopeek asks it not to, and a
token with read access only is a better thing to type than a password.

Turn it off with [`CARGOPEEK_DISABLE_LOGIN`](configuration.md#cargopeek_disable_login)
where passwords should not pass through the instance, for example a public one.

## Rate limiting

Each layer view makes many requests and can move hundreds of megabytes. An
open instance can be used to waste your bandwidth or to exhaust the anonymous
limit of Docker Hub for your whole address. Rate limit by client address in the
reverse proxy if the instance is reachable by many people.

## The container

- Runs as the unprivileged `node` user, and works with a read-only filesystem,
  no Linux capabilities and `no-new-privileges`. The one thing it may write is the
  folder of the optional [image cache](cache.md), when you give it one.
- Has no runtime dependencies from npm: the server bundle only imports Node.js
  built-in modules, so the image holds the Alpine base, Node.js and two folders
  of static and compiled files.
- Publishes provenance and an SBOM with each image, so you can verify where it
  came from and what is in it.
- Listens on a port above 1024, so it never needs privileges.

## Reporting a problem

If you find a security problem, please do not open a public issue. Use
GitHub's private vulnerability reporting on the repository (the Security tab),
where it is enabled, or contact the maintainer directly.
