# Overview

The Overview is the tab an image opens on. It answers the first questions in one
screen: how big the image is, how it starts, what the other tabs found, and what
is worth a look. Every card and every note opens the tab that has the detail.

![The Overview of an image](../assets/screenshots/overview-light.png#only-light)
![The Overview of an image](../assets/screenshots/overview-dark.png#only-dark)

!!! example "In practice"
    You open `mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17`. The
    **Vulnerabilities** card is red: 34 known, 4 of them critical. **Worth a
    look** starts with the same warning, then says "Built 3 years ago" and
    "Starts as root". You press **Open Vulnerabilities** on the first one and the
    tab lists them. In a few seconds you know that the image is old, that it
    runs as root and that it needs a rebuild, before reading a single file.

## The cards

| Card | What it says | Opens |
| --- | --- | --- |
| **Size** | The compressed size of the layers, and the size of the files once unpacked. | [Layers](layers.md) |
| **Layers** | The number of layers and steps, and the largest layer. | [Layers](layers.md) |
| **Files** | How many files and directories the final filesystem has. | [Files](files.md) |
| **Packages** | How many packages are installed, and the operating system. | [Packages](packages.md) |
| **Vulnerabilities** | The known vulnerabilities found, by [severity](vulnerabilities.md#severity), or **None known**, or why there is no result: **Not checked yet** (the scan waits for you), **Turned off**, **Could not check**. | [Vulnerabilities](vulnerabilities.md) |
| **Secrets** | The possible secrets in the environment, the build commands and the files. | [Secrets](secrets.md) |
| **Environment** | How many variables the image sets, and how many look like secrets. | [Environment](environment.md) |
| **Config** | The user it starts as and its entrypoint or command. | [Config](config.md) |

The cards that need the layers (files, packages, secrets in files) say **Reading the
layers** until they are read, and fill in by themselves. The layers are the same ones
the other tabs and the vulnerability scan use, so nothing is downloaded twice. An
image of more than 500 MB asks first, as the Files tab does, and the cards that do
not need the layers (size, layers, environment, config) are already there.

## Worth a look

A short list of things that tend to matter, each with the tab where it can be seen.
They are observations, not verdicts: cargopeek says what it saw and leaves the
decision to you. A warning is something that usually deserves a change, a note is
something to know about. The list is ordered with warnings first, and an image with
none of them says **Nothing stands out**.

| Observation | When it appears | Kind |
| --- | --- | --- |
| **N possible secrets in the image** | The Secrets tab reports anything. A warning unless every finding is low severity. | warning or note |
| **Vulnerabilities** (for example "2 critical and 5 high vulnerabilities") | The scan found some. A warning when any is critical or high. | warning or note |
| **Exposes port 22 (SSH)** | The image declares port 22. | warning |
| **Built N months ago** | The image config says it was built six months ago or more. A year or more is a warning. | note or warning |
| **Starts as root** | No user is set, or it is `root` or uid 0. | warning |
| **A build step runs a script it downloads** | A `RUN` step pipes `curl` or `wget` into a shell (`curl ... \| sh`). | note |
| **N of caches left in the image** | The final filesystem holds 512 kB or more of the package caches (`/var/lib/apt/lists`, `/var/cache/apk`, `/root/.cache`...). | note |
| **Build tools are installed** | A compiler or `make` is among the system packages. | note |
| **No healthcheck** | The image defines none, or disables it. | note |
| **Opened by a tag that moves** | The image was opened with no tag or with `latest`, and no digest. | note |

Each rule reads only what the other tabs already have: the config, the build steps,
the final filesystem, the package list, the scan and the secrets. None of them is a
guess about what the program does, and the text of a step, a path or a user is
shown as text.

A few of these depend on how the image was built, not on the image itself. Running
as root is a choice a platform can undo when it starts the container (a Kubernetes
`securityContext`, `docker run --user`), and a healthcheck can live outside the
image (a Kubernetes probe), so the note says what it saw in the image and how it can
be handled elsewhere.

## At a glance

A table of the facts that decide how the image behaves when it starts: the
operating system, the user, the entrypoint and command, the declared ports and the
healthcheck.

## Links to it

`#/image?ref=nginx:latest` opens the Overview, and so does a link with `tab=overview`.
Links written before the tab existed, such as `tab=layers`, still open the tab they
name.
