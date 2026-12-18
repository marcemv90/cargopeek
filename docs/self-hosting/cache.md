# Image cache

By default the server downloads what it needs from the registry every time, and
keeps nothing. With the image cache on, it keeps the manifests, configs and
layers it has read in a folder, and the next time anyone opens the same image it
answers from that folder instead of downloading it again.

It is **optional and off by default**. Without `CARGOPEEK_CACHE_DIR` the server
writes nothing to disk, as before, and the public deployment on Vercel has no
such setting at all. It is meant for [self-hosted](index.md) instances, where a
disk and a volume are easy to give.

## Turn it on

Give the server a folder that it can write to, and keep that folder across
restarts (a volume, or a folder of the host):

```yaml title="docker-compose.yml"
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    environment:
      CARGOPEEK_CACHE_DIR: /cache
    volumes:
      - cargopeek-cache:/cache

volumes:
  cargopeek-cache:
```

```bash
docker run -d --name cargopeek -p 8080:8080 \
  -e CARGOPEEK_CACHE_DIR=/cache \
  -v cargopeek-cache:/cache \
  ghcr.io/marcemv90/cargopeek:latest
```

The startup log says whether it is on:

```text
image cache: /cache, 0 entries (0 B), limit 10.0 GB
```

or `image cache: off (set CARGOPEEK_CACHE_DIR to keep what is read by digest)`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CARGOPEEK_CACHE_DIR` | empty (off) | The folder to keep it in. The server creates it if it is missing, and stops at start if it cannot write there. |
| `CARGOPEEK_CACHE_MAX_SIZE` | `10GB` | How much to keep. A number with a unit (`500MB`, `20GB`, `1.5TB`, units of 1024) or `unlimited`. Setting it without a folder is an error, so a typo does not look like a cache that is on. |

## By digest, never by tag

Everything is kept under the **digest** of what was read, the SHA-256 that names
those exact bytes. A tag is only a pointer to a digest, and the owner of a
repository can move it to another image at any time: `app:1.0` may mean one thing
today and another tomorrow. A digest cannot change, so what is stored under it
never goes stale.

| What | Kept? |
| --- | --- |
| A layer or an image config, asked for by its digest | **Yes.** |
| A manifest asked for by its digest (the one of each platform of a multi-architecture image) | **Yes.** |
| A manifest asked for by a **tag** (`nginx:latest`) | **Never answered from the cache:** the registry is asked every time. What it returns is also kept under its own digest, as long as the registry names that digest and the bytes agree, so that build can still be opened by digest after the tag has moved on. |
| The list of tags, the suggestions, the base image lookup, what the server allows | No. |

So when you open `app:1.0` the server first asks the registry which digest the tag
points at now, which is one small request. If the tag was republished with other
content, you see the new content, and the layers it shares with the old image come
from the cache while only the new ones are downloaded. If it did not change,
nothing else leaves the server.

Opening an image by its digest (`app@sha256:...`) that was read before is answered
from the cache with no request to the registry for the image itself, even if the
registry has since removed it.

### Two builds of the same tag

Because each build is kept under its digest, you can keep the old one and compare
it with the new one even though both carry the same tag. Every time someone opens
`app:latest`, the build the tag points at then is kept (its manifest and, as the
layers are read, its layers and config), so the old build is still there when the
tag moves on, and opens even if the registry no longer has it. Open it by its digest
in [Compare tags](../usage/compare-tags.md#two-builds-of-the-same-tag).

## Where it is kept

```text
/cache
  public/3f/3f9a...c1        the layers and manifests of public registries
  registry-9c2e.../a1/a1b2...  the same for one private registry
  tmp/                        downloads in progress
```

A file is named by the SHA-256 of its content (`sha256sum` of a file gives its
name), in a folder of the first two characters of it. Nothing else is stored: no
list of images, no names, no addresses of who asked, no accounts. Because it is
content-addressed you can copy the folder to another disk or machine, restore it
from a backup, or delete files from it, and the server stays correct. A file that
is taken away is noticed the next time it is asked for.

What the cache does **not** know is which repository a digest came from: a digest
names content, and the same layer in two repositories is stored once. Public
content (`public/`) is shared by everyone who uses the instance.

## Size

When the folder holds more than `CARGOPEEK_CACHE_MAX_SIZE`, the entries used
least recently go first, as many as it takes. Using an entry, reading it again,
makes it recent. The order survives a restart (it is kept in the modification
time of the files). A single blob bigger than the whole limit is never kept.

How much an image takes is the compressed size of its layers, which the Overview
and the Layers tab show. Pick a limit that leaves room on the disk, and set
`unlimited` only on a disk you watch.

## What is checked

- **Only what matches.** While a layer streams to the page, the server hashes it.
  At the end it is moved into the cache only if the hash is the digest that was
  asked for and, when the registry said how long it is, the length matches. What
  does not match is still sent to the page, and not kept.
- **Only what was complete.** If the page goes away half way, or the registry
  does, the partial file is deleted.
- **A failing disk is not a failing download.** If the folder fills up or
  disappears while the server runs, the download goes on and nothing is kept; the
  problem is in the log (`cache: not kept ...`).
- **Several people at once.** One download of a digest is stored at a time. The
  others are simply passed through.

The files are trusted as much as the program is: whoever can write to the
folder can change what the instance serves. Give it to the server user only.

## Private images and accounts

A cache is a shared place, so it follows the rule of a shared cache: **what only
one account could read does not go in.**

- An account typed in the page ([Private images](../usage/private-images.md)) never
  touches the cache. What it reads is neither kept nor answered from disk.
- A registry from `CARGOPEEK_PRIVATE_HOSTS`, or one the server signs in to with
  `CARGOPEEK_REGISTRY_AUTH`, is kept in a part of its own for that registry
  (`registry-<hash>/`). Another registry never reads it. Anyone who can reach the
  instance can already read what the instance's account reads, so this adds
  nothing, but the page still treats those images as private: the vulnerability
  scan still waits for its button, and the answer is marked `private` for the
  browser's and any proxy's cache.
- The `has` lookup (does this repository hold this layer, used to name the base
  images) is never answered from the cache. It asks about a repository, not about
  bytes.

Free of accounts and private hosts, what is kept is public content that anyone
could download from the registry.

## What the browser still does

The cache saves the trip to the registry. A browser that opens an image still
downloads each layer from your server the first time (it is on your network, so
it is fast), reads it, and keeps its own small index of it, as always. So the
cache pays off most when several people open the same images, or when one person
comes back after clearing the browser, and in front of registries with rate
limits such as Docker Hub's anonymous one.

## Seeing it work

The log has a mark on the lines it served from the cache, and on the ones it
read from the registry and kept:

```text
2026-12-18T10:15:07.810Z api blobs registry-1.docker.io/library/nginx sha256:3214... -> 200 2412ms cache miss
2026-12-18T10:16:40.022Z api blobs registry-1.docker.io/library/nginx sha256:3214... -> 200 9ms cache hit
```

A request with no mark was not a candidate (a tag, a list), or was one that the
rules above keep out. The response also carries `x-cargopeek-cache: hit` or
`miss`.

## A folder of the host

A named volume is created owned by the `node` user of the image (user ID 1000),
so it is writable. A folder of the host keeps the owner it has, so make it
yours to give:

```bash
mkdir -p /srv/cargopeek-cache
chown 1000:1000 /srv/cargopeek-cache
```

```yaml
    volumes:
      - /srv/cargopeek-cache:/cache
```

On a system with SELinux add `:Z` to the mount. Or run the container as another
user with `user: "1234:1234"` and give that user the folder.

## Details that matter

- **One server per folder.** Each server keeps its own index of what is in the
  folder, so two servers writing to one folder do not know about each other's
  files, nor about the total size. Give each replica its own volume (a
  `StatefulSet` with a volume claim template, in Kubernetes), or run one.
- **A restart is cheap.** The server reads the folder at start (one `stat` per
  file), removes downloads that died an hour or more ago, and carries on.
- **Not on the public deployment.** The [Vercel](../deploy-vercel.md) deployment
  has no disk to keep this on, and the setting does not exist there. The
  [development server](../development.md) does not use it either.
- **No cleaning task to run.** The limit is enforced as entries are added. To
  empty it, stop the server and delete the folder, or `docker compose down -v`.
