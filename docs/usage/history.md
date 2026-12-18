# History

The History tab follows one file through the layers. Search for a path, pick it,
and the tab lists every layer that added, rewrote or removed it, with a diff of
each version against the previous one. It answers "where did this file come
from, and how did it change?".

![The History tab](../assets/screenshots/history-light.png#only-light)
![The History tab](../assets/screenshots/history-dark.png#only-dark)

!!! example "In practice"
    You find a password in `/app/.env` and a later step "deleted" it. Search for
    `.env` in the History tab: the timeline shows the step that created the file
    with the password in it, and the later step that removed it. The file is gone
    from the final filesystem, but the first layer still has it, and so does
    anyone who pulls the image.

Like the [Files tab](files.md), it needs every layer of the selected platform,
and the layers are shared with the other tabs.

## Finding a file

![Searching for a file](../assets/screenshots/history-search-light.png#only-light)
![Searching for a file](../assets/screenshots/history-search-dark.png#only-dark)

Type part of a path in **Find a file**. The match is case-insensitive and looks
anywhere in the path, so `passwd`, `etc/pass` and `/etc/passwd` all work. Files
that more layers write come first, with how many layers do.

The search covers every path that **any layer writes or deletes**, not only the
final filesystem. A file that a later layer removed is found too, which is the
point: that is how you see a secret that was "deleted" but is still in the layer
that wrote it. Directories are not listed, only files, links and whatever a layer
deletes.

With the box empty, the list shows the files that **more than one layer**
changes, which are usually the ones worth following: package databases,
`/etc/passwd`, configuration files that a later step overrides.

## Which image made the change

When the layers come from known [base images](layers.md#base-images), the
timeline is grouped the same way as the Layers tab: each group is an image (a
base image, or **this image**) with the changes it makes to the path. It answers
"was this file changed by the base image or by us?". Images that do not touch the
path are left out, and the summary says how many images changed it. When no base
image is found, the timeline is the flat list of layers.

## The timeline

Picking a path shows one row per layer that changes it, oldest first:

| Part | Meaning |
| --- | --- |
| Number and instruction | The layer, as in the [Layers tab](layers.md). |
| `added` | The layer creates the path. |
| `modified` | The layer writes it again. |
| `deleted` | The layer removes it, by a whiteout on the path or on a directory above it. |
| Size | How much the file grew or shrank. |

A line above the timeline says how many layers change the path and whether it is
in the final filesystem. A path can be removed and added again several times,
and each step is a row.

Open a row (or **Expand all**) to see what changed in that step: the header
fields that differ, and a diff of the contents against the previous version, the
same view as in the [Layer diff tab](compare.md#the-diff-of-a-file). For the layer
that **adds** the file it shows the whole content, and for the one that
**deletes** it, the content that was removed.

A layer that writes a file again without changing any header field is listed
too, and the diff then says whether the contents are the same.

!!! tip "Jump here from the other tabs"
    The preview of a file in the [Files tab](files.md) and the diff in the
    [Layer diff tab](compare.md) both have a **History** button that opens this tab
    on that path.
