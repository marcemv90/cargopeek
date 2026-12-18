# Layer diff

!!! note "Not the tag comparison"
    This tab compares two steps of one image. To compare two tags, use
    [Compare tags](compare-tags.md).

The Layer diff tab answers "what changed between these two steps?". Pick two
build steps and it lists the files that were added, rewritten or deleted between the
filesystem as it is after the first and as it is after the second. Open any file
to see a line-by-line diff of its contents.

![The Layer diff tab](../assets/screenshots/compare-light.png#only-light)
![The Layer diff tab](../assets/screenshots/compare-dark.png#only-dark)

!!! example "In practice"
    Step 6 of your image is `RUN apt-get upgrade -y`. Choose **From** step 5 and
    **To** step 6: the list shows every file that upgrade added, rewrote or
    removed, and a click on `/var/lib/dpkg/status` shows which package versions
    changed.

Like the [Files tab](files.md), it needs every layer of the selected platform.
The layers are shared with the other tabs, so nothing is downloaded twice, and
the same 500 MB confirmation applies.

## Choosing the steps

**From** and **To** are menus of the steps that write a layer, numbered as in the
[Layers tab](layers.md). The default is the last one against the one before it.

- The comparison is between the **filesystem as it is after each step**:
  everything the layers up to the one you pick have written, with deletions
  applied. That is why a range such as step 1 to step 6 works as well as two
  neighbours: it shows the net effect of everything in between.
- The **swap** button reverses the direction. Reversed, what was added shows as
  deleted, and the other way round.
- Choosing the same step on both sides shows nothing, because nothing differs.

## The list of changes

| Change | Meaning |
| --- | --- |
| `added` | The path does not exist after the first layer and does exist after the second. |
| `modified` | It exists in both, and some layer in between wrote it again. |
| `deleted` | It exists after the first layer and not after the second. |

Next to each path, **What changed** says how a modified file differs: `size`
with the difference in bytes, `permissions`, `owner`, `link target` or `time`.
The last column is the change in the size of the file (uncompressed), and the
tiles above the list add it all up.

Click a kind of change (**Added**, **Modified**, **Deleted**) to filter, or type
in **Find in changes** to filter by path. Directories appear when they are added
or deleted, or when their permissions or owner change. A directory is not
listed just because something inside it changed.

!!! note "What counts as modified"
    Layers do not carry a hash of each file, only the header the tar archive
    stores for it. A file counts as modified when a layer wrote it again between
    the two layers. If its size, time, permissions and owner are all the same,
    it is still listed, with the note "rewritten with the same size and time",
    and opening it tells you whether the contents really differ. A file whose
    contents change without changing any of those, which can happen in builds
    that fix every timestamp to one date, is therefore still found.

## The diff of a file

Click a path to open the file.

![A diff](../assets/screenshots/compare-diff-light.png#only-light)
![A diff](../assets/screenshots/compare-diff-dark.png#only-dark)

- At the top, the header fields that differ, before and after: size,
  permissions, owner, link target, modification time.
- For text files, a unified diff with three lines of context, line numbers for
  both versions and the number of lines added and removed. Long diffs show the
  first 1,500 lines and a **Show more** button.
- A file that was added is shown as all added lines, and a deleted one as all
  removed lines, which is how you read what a layer removed.
- Binary files and files larger than **1 MB** are not compared. Their header
  fields are still shown.
- Links and directories have no contents to compare. Their header fields are
  shown.
- If the texts are identical (a layer wrote the same file again), it says so.

Each version is read from the layer that wrote it, on demand, and kept in memory
while the page is open. The content is shown as plain text only. It is never
interpreted as HTML.

**History** in the file header opens the [History tab](history.md) on the same
path, to see every layer that touched it.
