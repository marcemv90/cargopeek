# Layers

The Layers tab lists the build history of the image as a timeline, oldest step
first. Each row is one instruction of the Dockerfile (or of whatever tool built
the image), with the size of the layer it produced and a bar that compares it to
the largest layer of the image.

![The layers timeline](../assets/screenshots/layers-light.png#only-light)
![The layers timeline](../assets/screenshots/layers-dark.png#only-dark)

!!! example "In practice"
    A row reads `RUN apt-get install -y build-essential` with a bar that is nearly
    as long as the whole timeline. That single step is most of the image. Open it
    to see which folders it fills, and decide whether the tools belong in the final
    image or in an earlier build stage.

## Reading a row

| Part | Meaning |
| --- | --- |
| Number | Position of the step in the image history. |
| Badge (`RUN`, `COPY`, `ENV`, ...) | The instruction. Colours group related kinds, for example file-writing instructions apart from metadata ones. |
| Text | The arguments of the instruction as recorded in the image. |
| Size | The compressed size of the layer, as stored in the registry. |

Instructions such as `ENV`, `CMD`, `LABEL` or `WORKDIR` only change the image
metadata. They have no layer, so they show no size, and opening them says so.

!!! info "Steps and layers"
    A **step** is one line of the build history and has the number you see in the
    badge. A **layer** is what a step writes to the filesystem, so an image has
    fewer layers than steps whenever it has metadata steps. The header says both
    ("5 layers, 8 steps") and the tab counter counts layers: rest the pointer on
    it for the same words. Everywhere else the number you see is the step number:
    a column named *Step*, "introduced in step 4", "last written by step 7".

!!! info "Where the instruction text comes from"
    The history is read from the image config. Images built by tools that do not
    record a history (some builders strip it) show one `LAYER` row per layer
    with the text "no history available". Everything else still works.

## Base images

When the layers of an image come from known base images, the timeline groups
them under the image they belong to. `mcr.microsoft.com/dotnet/aspnet:8.0-alpine`
shows `alpine`, then `dotnet/runtime-deps`, then `dotnet/runtime`, then **this
image** with what its own Dockerfile adds:

![Layers grouped by base image](../assets/screenshots/bases-light.png#only-light)
![Layers grouped by base image](../assets/screenshots/bases-dark.png#only-dark)

Each group shows how many layers it holds and their size. The
[Vulnerabilities](vulnerabilities.md#base-image-or-this-image) and
[History](history.md) tabs use the same groups. Click the name to fold
the group away. Metadata steps (`ENV`, `CMD`, `LABEL`) go with the image that
recorded them.

### How it works

An image does not record its parents, but a registry keeps every layer of an
image in the repository it was pushed to. So when a layer of yours is found in
the `python` repository, an image of that repository put it there. cargopeek
asks a few popular repositories (`debian`, `ubuntu`, `alpine`, `buildpack-deps`,
`python`, `node`, `golang`, the .NET images and more) whether they hold your
layers, and the number of layers each one shares with you gives the chain.

- It runs in the background when the image opens, a few seconds at most, and
  stays out of the way: if nothing is found, or the lookup fails, the timeline
  is the flat list it always was.
- It only sends **layer digests**, never file names or contents, and asks the
  gateway to do it. The registries consulted are the ones of the candidate base
  images (Docker Hub, `mcr.microsoft.com`, `gcr.io`), not the one of your image.
- It only knows the repositories it lists, plus the one named in the
  `org.opencontainers.image.base.name` label when the image has it. A base
  image from anywhere else shows as part of **this image**.
- The name is a repository, not a tag: the layers cannot tell `python:3.11` from
  `python:3.12`. When the image names its base in the label, the tag is shown and
  linked.
- Where two repositories hold exactly the same layers, the more basic one is
  named. A repository that holds every layer of yours is an image built on top of
  yours, and is never reported as a base.

A self-hosted instance can turn it off with
[`CARGOPEEK_DISABLE_BASES`](../self-hosting/configuration.md#cargopeek_disable_bases).

## Copy as Dockerfile

**Copy as Dockerfile** puts the build history on the clipboard as a Dockerfile, one
instruction per step, in order. A registry keeps what ran at each step and not the
file it came from, so this is an approximation, and the first lines of the copy say
so: a `COPY` shows what was copied by its digest and not by its path, and a build in
several stages shows the last one only. Credentials that the
[Secrets tab](secrets.md) reports in a line are masked, so the copy can be pasted
into a chat or a pull request. Where the browser gives no clipboard (a page over
plain HTTP), the button saves the text as a file named `Dockerfile` instead.

## What a layer adds

Open a row to see what its layer writes to the filesystem:

![A step opened, showing what its layer adds](../assets/screenshots/layer-light.png#only-light)
![A step opened, showing what its layer adds](../assets/screenshots/layer-dark.png#only-dark)

- **Files, directories and links** written by the layer, and the **data
  written** in bytes (uncompressed).
- **Paths removed**, when the layer deletes anything. A layer deletes a path
  with a whiteout file, and clears a directory with an opaque marker; both hide
  content that lower layers still carry. The card counts both.
- **Where it writes.** The directories that receive the most data, grouped by
  their first two path segments (`usr/lib`, `var/cache`).
- **Largest files** of the layer.
- **Owners.** Which `uid:gid` pairs own what the layer creates, with the user
  and group names when they can be found. The eight most used are listed. This is how you spot a build that
  creates files as root in a directory the container later uses as a normal
  user.

The numbers are computed in your browser from the layer itself, so a single
layer can be inspected without reading the layers below it.

### Names for owners

Layers store numeric ids and usually not names. cargopeek reads the last
`/etc/passwd` and `/etc/group` that any loaded layer wrote and maps the ids
through them. In this tab that is best effort: names appear once a layer that
carries those files has been read. The Files tab always has all layers, so its
names are complete. Hover an owner to see the raw `uid:gid`.

## When layers are downloaded

A layer must be downloaded to be read. cargopeek keeps this under control:

- Layers up to **2 MB** are read as soon as you open their row.
- Bigger layers wait for you to press **Read this layer (size)**.
- **Read all layers** at the top downloads every layer that is still pending and
  reads it in your browser. It shows the total size on the button.

Results are cached in the browser by layer digest. A layer you have read once
does not need to be downloaded again, even in another image that shares it.

## Browse files

**Browse files** in an open row jumps to the [Files tab](files.md) showing only
what that layer changed.
