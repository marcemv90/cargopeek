# Layers

The Layers tab lists the build history of the image as a timeline, oldest step
first. Each row is one instruction of the Dockerfile (or of whatever tool built
the image), with the size of the layer it produced and a bar that compares it to
the largest layer of the image.

![The layers timeline](../assets/screenshots/layers-light.png#only-light)
![The layers timeline](../assets/screenshots/layers-dark.png#only-dark)

## Reading a row

| Part | Meaning |
| --- | --- |
| Number | Position of the step in the image history. |
| Badge (`RUN`, `COPY`, `ENV`, ...) | The instruction. Colours group related kinds, for example file-writing instructions apart from metadata ones. |
| Text | The arguments of the instruction as recorded in the image. |
| Size | The compressed size of the layer, as stored in the registry. |

Instructions such as `ENV`, `CMD`, `LABEL` or `WORKDIR` only change the image
metadata. They have no layer, so they show no size, and opening them says so.

!!! info "Where the instruction text comes from"
    The history is read from the image config. Images built by tools that do not
    record a history (some builders strip it) show one `LAYER` row per layer
    with the text "no history available". Everything else still works.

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

A layer must be downloaded to be analysed. cargopeek keeps this under control:

- Layers up to **2 MB** are analysed as soon as you open their row.
- Bigger layers wait for you to press **Analyze layer (size)**.
- **Analyze all layers** at the top reads every layer that is still pending and
  shows the total size on the button.

Results are cached in the browser by layer digest. A layer you have read once
does not need to be downloaded again, even in another image that shares it.

## Browse files

**Browse files** in an open row jumps to the [Files tab](files.md) showing only
what that layer changed.
