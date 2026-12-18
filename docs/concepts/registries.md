# Registries and limits

## What is supported

cargopeek talks to any registry that implements the
[OCI Distribution](https://github.com/opencontainers/distribution-spec) or the
Docker Registry HTTP API v2. By default it reads what the registry serves
**without credentials**. A person can sign in from the page for a private image
([Private images](../usage/private-images.md)), and a self-hosted instance can
also have an account the operator sets per registry (see
[Private registries](../self-hosting/private-registries.md#credentials)).

| Area | Supported |
| --- | --- |
| Manifests | OCI image manifests and indexes, Docker v2 manifests and manifest lists. |
| Layer formats | tar, tar+gzip and tar+zstd. |
| Authentication | Anonymous by default: a bearer token is requested from the registry's own token service when the registry asks for one. With an account, typed in the page or set on the server: user and password (Basic, or a token fetched with them), a token used as it is, and, on the server only, a refresh token. |
| Addresses | A host name, with an optional port. Plain names such as `nginx` mean Docker Hub. |

Entries of an image index whose platform is `unknown/unknown` are build
attestations, not images, and are hidden from the platform picker.

## What has been tried

| Registry | State |
| --- | --- |
| Docker Hub (`docker.io`) | Tested: platforms, layers, files, tags, suggestions. |
| Google Container Registry (`gcr.io`) | Tested: platforms with variants, layers, files, tags. |
| GitHub Container Registry (`ghcr.io`) | Anonymous token, manifests, index with attestation entries and tag pagination tested. Layer download was not reachable from the test environment. |
| A registry on a private network | Tested against a fake registry in the automated tests, not against a real one. See [Private registries](../self-hosting/private-registries.md). |

Other registries should work if they follow the specification. If one does not,
open an issue with the image reference and the message shown.

## Rate limits

Registries limit anonymous clients, and the limit is applied to the address the
request comes from, which is the **gateway's** address, not yours.

- **Docker Hub** limits anonymous pulls per IP address. Opening an image costs
  two manifest requests (four in development mode, where React runs effects
  twice). A gateway that many people share, such as a hosted instance or a
  company proxy, exhausts the budget sooner than one person would. The page then
  shows "The registry rate limit was reached, try again later". Check Docker's
  current policy for the exact numbers.
- **Other registries** have their own limits. They show up as the same message
  when they answer `429`.

!!! tip "In a company network"
    If your users reach Docker Hub through one outgoing address, they share one
    anonymous budget. Point cargopeek at an internal pull-through cache (a
    registry that mirrors Docker Hub) and add it to
    [`CARGOPEEK_PRIVATE_HOSTS`](../self-hosting/private-registries.md).

## Size limits

| What | Limit |
| --- | --- |
| Manifest, config and token responses read by the gateway | 1 MB, otherwise "Upstream response too large". |
| Wait for a registry to answer | 20 seconds, otherwise "Registry timed out". |
| Redirects followed | 5. |
| Tags requested in a row | 40 pages, then **Load more**. |
| File preview | 1 MB. |
| Syntax highlighting of a preview | 300,000 characters and 3,000 per line, otherwise plain. |
| Matches counted by the search in a preview | 10,000. |
| Files tab without confirmation | 500 MB of layers. |
| Compare tags without confirmation | 500 MB of layers not read yet, the two tags counted together. |
| File compared between two tags | 256 kB. |
| Differing files in Compare tags | All of them, 200 at a time. |
| Changes listed for one layer | 1,000. |
| Search results in the file list | 500. |

Registries that ignore the page size of the tag list, such as `gcr.io`, return
every tag in one response. That can be several megabytes for a repository with
tens of thousands of tags.

## Things that look like bugs but are not

- **"This image does not allow anonymous access".** The registry answered `401`
  even after asking for an anonymous token. The image is private, or the
  registry does not allow anonymous pulls, and this server has no account for
  that registry. You can [sign in](../usage/private-images.md) from the form
  under the message; the person who runs a self-hosted instance can also add an
  account to the server
  ([Private registries](../self-hosting/private-registries.md#credentials)).
- **Sizes differ from `docker images`.** cargopeek shows the **compressed**
  size, which is what the registry stores and what a pull downloads. Docker
  shows the uncompressed size on disk.
