# Files

The Files tab shows the filesystem of the image: the result of applying every
layer in order, with deletions applied. Opening the tab downloads and reads all
the layers of the selected platform, showing progress while it does.

![The Files tab](../assets/screenshots/files-light.png#only-light)
![The Files tab](../assets/screenshots/files-dark.png#only-dark)

## Loading

![Reading layers](../assets/screenshots/progress-light.png#only-light)
![Reading layers](../assets/screenshots/progress-dark.png#only-dark)

The card shows the share of bytes read, how many layers are done, the current
download speed and the time left. Each layer has its own row and bar. The layers
are shared with the [Layers tab](layers.md): anything read in one tab is not
downloaded again for the other.

Next to the numbers, a small crane takes the three layers of a grey container
one by one and rebuilds it on a conveyor belt in the colours of the cargopeek
logo, then sends it away and starts another. It is only decoration: it does not
show real progress, it stops if your system asks for reduced motion, and it is
hidden on narrow screens.

If the layers add up to more than **500 MB**, cargopeek first asks for
confirmation, because every byte is downloaded by your browser and, on most
registries, passes through the gateway.

If a layer fails, the tab shows the reason and a **Retry** button.

## Browsing the merged filesystem

The default view is **All layers**: the final filesystem. Click a directory to
enter it, use the breadcrumb (`root / usr / lib`) to go back up.

| Column | Meaning |
| --- | --- |
| Name | File or directory. Symbolic and hard links show their target. |
| Layer | The number of the layer that last wrote this path. Hover for its instruction. |
| Instruction | The instruction of that layer, so you see which `RUN` or `COPY` produced the file. |
| Mode | Permissions in `ls -l` form, for example `drwx------`. |
| Owner | `user:group` names when the image has them, otherwise `uid:gid`. Hover for the numbers. |
| Size | Size of the file. Directories show zero. |

!!! tip "Owners are the ones the build set"
    The owner is what the layer recorded at build time. It can differ from the
    user that runs the container, which is exactly what makes it useful: a
    directory owned by `root:root` under an image that runs as `nonroot` is
    often the reason a write fails at runtime.

## Searching

Type in **Find file** to search the whole filesystem by path. The match is
case-insensitive and finds the text anywhere in the path. Results replace the
directory listing and show the full path of every match, up to 500. Clear the
box to return to the directory view.

## One layer at a time

The **Layer** menu at the top switches from **All layers** to a single layer.
The list then shows only what that layer changed:

| Change | Meaning |
| --- | --- |
| `added` | The path did not exist in the layers below. |
| `modified` | The path existed and this layer replaced it. |
| `deleted` | The layer removed the path with a whiteout. |

Large lists show the first 1,000 changes and say so. The search box filters the
list.

![The layer picker](../assets/screenshots/layer-picker-light.png#only-light)
![The layer picker](../assets/screenshots/layer-picker-dark.png#only-dark)

## Previewing a file

Click a file name to open it in a viewer. The viewer reads the file from the
layer that wrote it, on demand.

- The content is shown as plain text only. It is never interpreted as HTML.
- Files larger than **1 MB** are not previewed.
- Files that contain null bytes are reported as **Binary file**.
- **History** in the header opens the [History tab](history.md) on that path,
  to see every layer that changes it.

## Whiteouts and the merge

Layers delete files by adding a marker named `.wh.<name>`, and hide a whole
directory's lower content with `.wh..wh..opq`. cargopeek applies both when it
builds the merged view, so a file deleted by a later layer does not appear in
**All layers**. It still appears as `deleted` in the layer that removed it, and
its data still exists in the layer that wrote it, which is how you find out
that a secret was "deleted" but not removed from the image.
