# Architecture

cargopeek is a static single-page application plus one small stateless
function, the **gateway**. There is no database and, unless a self-hosted
operator turns on the optional [image cache](../self-hosting/cache.md), nothing
is stored on the server.

```text
 Browser                              Gateway                       Registry
 -------                              -------                       --------
 React app  -- /api/registry?... -->  checks the request,   ----->  /v2/<repo>/manifests/<ref>
                                      gets an anonymous token       /v2/<repo>/blobs/<digest>
 Web Worker <-- layer bytes --------  streams the answer    <-----  /v2/<repo>/tags/list
 (gunzip, zstd, tar)
 IndexedDB: index of every layer read
```

## Why a gateway

Browsers enforce CORS, and most registries do not send the headers that would
let a web page call them. Docker Hub and Google Container Registry, for
example, answer without `Access-Control-Allow-Origin`, so a page cannot read
their responses. The gateway makes the request on the server side and returns
the answer to the page, which is on the same origin and so is allowed.

The gateway does only that. It does not parse images or keep state. The one
exception is optional and belongs to a self-hosted server: with
`CARGOPEEK_CACHE_DIR` set it keeps what it reads by digest on disk
([Image cache](../self-hosting/cache.md)). It lives in `api/registry.ts` and is the
same code whether it runs as a Vercel function or inside the self-hosted
container; the cache is handed to it by the self-hosted server (`server/cache.ts`),
so the Vercel function has none.

## What the browser does

Everything else happens in the page:

1. **Manifest and config.** The page asks for the image manifest. For a
   multi-architecture image it picks the platform (the first one, or the one in
   the link) and fetches that manifest, then the image config, which holds the
   history, the entrypoint, the environment and so on.
2. **Layers.** When a layer is needed, a Web Worker downloads it as a stream,
   decompresses it (gzip with the browser's `DecompressionStream`, zstd with
   [fzstd](https://github.com/101arrowz/fzstd)) and reads the tar headers as the
   bytes arrive. Only the headers and a few well known files are kept in memory,
   and the small text files that may hold a secret are read once to look for
   one. The file contents are not stored.
3. **Index.** The result for a layer, its list of entries and the account files,
   is an *index*. It also holds what the package databases of the layer list
   (dpkg, apk, rpm, Python and npm packages), the `os-release` text and the secrets
   the scan of the files found (a rule, a line number and a masked sample, never
   the value; see [Secrets](../usage/secrets.md)), and a short digest of the
   small scripts and configuration files that
   [Compare tags](../usage/compare-tags.md) puts side by side. The rpm database
   (SQLite or Berkeley DB, one binary header per package) is read by a small
   reader written in TypeScript: the page's content security policy does not
   allow WebAssembly, so SQLite itself cannot run there. Layers are
   immutable and named by digest, so the index is cached forever in the browser
   (IndexedDB, database `cargopeek`).
4. **Merge.** For the Files tab the page applies the indexes in order, honouring
   whiteouts, to get the final filesystem and the per-layer changes. The Layer diff
   and History tabs replay the same merge to get the filesystem after any layer,
   which is how they tell what changed between two of them. Compare tags merges
   the layers of two images, read as one list where a shared layer appears once,
   and compares the two filesystems.
5. **Preview and diff.** Opening a file downloads its layer again and extracts
   that one file, up to 1 MB. The Layer diff and History tabs do the same for each
   version of a file they show, and diff the texts in the page. What was read
   stays in memory while the tab is open. The viewer colours the code with
   [highlight.js](https://highlightjs.org/), one small file per language,
   fetched the first time a file in that language is opened. What it returns is
   read back as plain text and never inserted as HTML.
6. **Vulnerabilities.** Once every layer is read (it starts by itself, unless the
   image is large, comes from a private host or the server turned it off), the
   page joins the package lists of every layer, system packages and application
   libraries alike (honouring whiteouts), asks `api.osv.dev` which are affected,
   and reads the records it names. This is the one request the page makes to a
   third party, and it goes straight from the browser: the gateway is not
   involved. See [Vulnerabilities](../usage/vulnerabilities.md).

All of this runs in the browser, so the amount of work scales with the number of
visitors and not with the server.

## Gateway requests

The page only ever calls one URL, `/api/registry`, with a `kind` parameter:

| `kind` | What it fetches |
| --- | --- |
| `manifests` | A manifest, index or config reference. |
| `blobs` | A layer or the image config. |
| `tags` | One page of the tag list. |
| `has` | Whether a repository holds a blob: one `HEAD` request, answered as `{"exists": true}` or `false`, with no redirect followed and no body read. Used to name the [base images](../usage/layers.md#base-images). Can be turned off. |
| `search` | Repository suggestions from Docker Hub. Can be turned off. |
| `config` | What this server allows: whether the vulnerability check is on and whether people may sign in from the page. It calls no registry and takes no image. The page asks it once. |

For each request the gateway:

1. Validates the registry host, repository name, tag and digest against strict
   patterns, and refuses anything that could point somewhere unintended.
2. Calls the registry. On `401` it reads the `WWW-Authenticate` challenge. If
   the operator gave the gateway an account for that registry
   ([credentials](../self-hosting/private-registries.md#credentials)) it answers
   the challenge with it (Basic, or a token from the token service), but only
   to the registry itself and to token services listed for it; otherwise it
   asks the token service for an **anonymous** token. An account typed in the
   page (the `X-Registry-Authorization` header of that request) takes the place of
   the operator's and follows the same rules; the gateway keeps nothing of it.
   Then it retries. If
   neither works the answer is "This image does not allow anonymous access".
   What was read with an account is marked private and never cached by a
   shared cache (`no-store` for an account typed in the page).
3. Follows redirects up to five hops, applying the same checks to each target.
   Registries usually redirect layer downloads to object storage.
4. Streams the response back with a fixed content type and
   `Content-Disposition: attachment`. It never passes through the content type
   that the registry sent, because registry content is untrusted. With the image
   cache on, a layer, config or manifest asked for by its digest is answered from
   disk when it is there, and otherwise copied to disk while it streams (and kept
   only if it hashes to the digest). A tag is never kept.

Tokens stay inside the gateway: they are never sent to the browser and never
forwarded to a different host than the one that issued them.

### Direct downloads

For layers the page first asks the gateway for the **redirect location** instead
of the bytes. If the object storage allows cross-origin reads the browser
downloads the layer straight from it, which keeps the traffic off the gateway
and off your hosting quota. If it does not, or if the request fails, the page
falls back to the gateway. When this was tested, the storage behind Docker Hub
and Google Container Registry did not allow it, so those layers go through the
gateway.

On a [self-hosted instance with private registries](../self-hosting/private-registries.md)
the gateway follows the redirect itself, so the browser never needs to reach
the storage. So it does when the [image cache](../self-hosting/cache.md) is on:
it has to read the layer itself to keep it.

## What is stored, and where

| Where | What |
| --- | --- |
| Server | Nothing by default. The self-hosted server writes one log line per API call to standard output (kind, registry, repository, reference, status, time). With `CARGOPEEK_CACHE_DIR` set, it also keeps the manifests, configs and layers it read by digest in that folder ([Image cache](../self-hosting/cache.md)). The public deployment has no disk and no cache. |
| Browser, IndexedDB `cargopeek` | The layer indexes, by digest, and the OSV vulnerability records already read, by id. Clear it with the browser's "clear site data". |
| Browser, localStorage `cargopeek-theme` | `auto`, `light` or `dark`. |
| Browser, localStorage `cargopeek-recent` | The last eight image references you opened, for the list on the home page. Clear it with **Clear** there. |
| Browser, memory of the page only | An account typed to sign in to a registry. It is never written anywhere. See [Private images](../usage/private-images.md). |
| The link | The image and platform, after the `#`. A static host never sees that part. |

There are no cookies and no analytics. The page makes no third-party request
unless you run a [vulnerability scan](../usage/vulnerabilities.md#privacy), which
sends package names and versions to `api.osv.dev` (and, for an Apache Tomcat, reads
the Tomcat project's public list of vulnerabilities from `raw.githubusercontent.com`). The security headers, including a strict Content Security Policy, are described
in [Security](../self-hosting/security.md).

## Data transfer

Because most layers pass through the gateway, exploring an image costs transfer
equal to the layers you read. Reading every layer of `nginx` moves about 67 MB,
measured while building the tool. On a hosting plan with a monthly quota that is
the number to plan around, which is one reason to [self-host](../self-hosting/index.md).
