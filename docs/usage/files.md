# Files

The Files tab shows the filesystem of the image: the result of applying every
layer in order, with deletions applied. Opening the tab downloads and reads all
the layers of the selected platform, showing progress while it does.

![The Files tab](../assets/screenshots/files-light.png#only-light)
![The Files tab](../assets/screenshots/files-dark.png#only-dark)

!!! example "In practice"
    Your container fails with "permission denied" when it writes to `/app/data`.
    Open the Files tab, go into `app`, and read the **Owner** column: the folder
    belongs to `root:root`, but the image starts as `nonroot`. A `COPY --chown` or
    a `chown` in the Dockerfile fixes it, and you found out without running
    anything.

## Loading

![Reading layers](../assets/screenshots/progress-light.png#only-light)
![Reading layers](../assets/screenshots/progress-dark.png#only-dark)

The card is a small scene: a crane takes the three layers of a grey container
one by one and rebuilds it on a conveyor belt in the colours of the cargopeek
logo, then sends it away and starts another. The scene is also the progress bar:
the rail along the lower edge of the two belts fills from left to right as bytes
arrive. To the left of the crane are a ring with the percentage and, one per
line, the bytes read, how many layers are done, the current download speed and
the time left. Each layer has its own row and bar below. The crane keeps its own
rhythm and does not follow the percentage: only the rail, the ring and the
numbers do.

The card appears above the tab content whenever layers are being downloaded,
whichever tab you are in, so you can leave the Files tab and still see how it goes
(a read that takes less than a third of a second, such as a layer already in the
cache, does not show it). The layers are shared with the [Layers tab](layers.md):
anything read in one tab is not downloaded again for the other.

The scene stops moving if your system asks for reduced motion (the rail, the ring
and the numbers still update). On a narrow screen the scene is left out and the
card shows the ring, the numbers and a plain progress bar.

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
| Step | The number of the build step that last wrote this path, as in the [Layers tab](layers.md). Hover for its instruction. |
| Instruction | The instruction of that step, so you see which `RUN` or `COPY` produced the file. |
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

The menu at the top left, which reads **All layers**, switches the view to a
single layer. The list then shows only what that layer changed:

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

![The file viewer, with some lines marked](../assets/screenshots/viewer-light.png#only-light)
![The file viewer, with some lines marked](../assets/screenshots/viewer-dark.png#only-dark)

- The content is shown as text only. It is never interpreted as HTML.
- Files larger than **1 MB** are not previewed.
- Files that contain null bytes are reported as **Binary file**.
- The copy and save buttons in the header copy the whole text of the file or save
  it as a file named after the last part of its path (with only letters, digits,
  dots, dashes and underscores). The text is saved as plain text, never with a type
  the image chose.
- **History** in the header opens the [History tab](history.md) on that path,
  to see every layer that changes it.
- Click outside the window, press **Esc** or use the cross to close it.

### Syntax highlighting

When the language of a text file can be told, the code is coloured with the
GitHub palette, and the header line says which language it is. The language
comes from what the file says about itself, never from guessing at its content:

| From | Examples |
| --- | --- |
| The file name | `Dockerfile`, `Makefile`, `nginx.conf`, `.bashrc`, `.env`, `Gemfile` |
| The extension | `.py`, `.js`, `.ts`, `.json`, `.yaml`, `.conf`, `.service`, `.xml`, `.html`, `.md`, `.sql`, `.go`, `.rs`, `.java` |
| A copy of such a file | `nginx.conf.default`, `config.json.example`, `run.sh.sample` |
| A `#!` line | `#!/bin/sh`, `#!/usr/bin/env python3`, `#!/usr/bin/env -S node` |
| The first line | `<?xml ...?>`, `<!DOCTYPE html>`, `<?php`, an Emacs or Vim modeline |

A file in another language, or with no sign of one, is shown plain. So is a file
of more than 300,000 characters or one with a line longer than 3,000, such as a
minified bundle: colouring it would freeze the page. The text appears at once
and the colours follow.

### Line numbers

Every line has its number in a column that stays in place when the text scrolls
sideways. The numbers are not part of the text: selecting and copying gives
exactly the file.

Click a number to mark the line. The marks can be combined:

| Action | Effect |
| --- | --- |
| Click | Marks that line and clears the others. Click the only marked line again to clear it. |
| **Shift** + click | Marks every line from the last one clicked to this one. Shift again moves the end of that range. |
| **Ctrl** (**Cmd** on a Mac) + click | Adds the line to the marked ones, or removes it if it was marked. It is also where the next Shift range starts. |

So `click 10`, `Shift+click 20`, `Ctrl+click 40`, `Ctrl+click 50`, `Shift+click 55`
marks lines 10 to 20, 40 and 50 to 55. The header shows what is marked, and
**Clear** removes the marks.

### Finding text in the file

**Ctrl+F** (**Cmd+F** on a Mac), or the magnifier in the header, opens a search
box in the viewer instead of the browser's own search, so it looks only inside
the file. If some text is selected when you press it, that text is the search
term.

- The matches are highlighted and the current one is scrolled into view.
  **Enter** and **Shift+Enter**, or the arrows, go to the next and the previous
  one; **F3** and **Ctrl+G** do the same.
- The search ignores case unless **Aa** is on. The term is plain text, not a
  pattern.
- The counter shows the match you are on. It stops counting at 10,000.
- **Esc** closes the search and keeps the file open; **Esc** again closes the
  file.

The search box opens only on a file that is shown as text. In a binary or empty
file, and in the diff of the [Layer diff tab](compare.md), **Ctrl+F** is left to the
browser.

## Whiteouts and the merge

Layers delete files by adding a marker named `.wh.<name>`, and hide a whole
directory's lower content with `.wh..wh..opq`. cargopeek applies both when it
builds the merged view, so a file deleted by a later layer does not appear in
**All layers**. It still appears as `deleted` in the layer that removed it, and
its data still exists in the layer that wrote it, which is how you find out
that a secret was "deleted" but not removed from the image.
