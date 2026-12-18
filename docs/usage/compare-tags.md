# Compare tags

A new tag of an image can stop working with your compose file or your Kubernetes
manifests, and the release notes do not always say so: an environment variable
that held a password now holds the path of a file with it, the entrypoint script
reads other variables, the default command or the user changed. **Compare tags**
puts two tags of one repository side by side and lists exactly those things, and
then every other difference in its own tab, with the same sections as the page of
one image: each one shows how the two images differ instead of what one holds.

Between two tags almost every library and binary differs, and that says nothing
by itself. So the **Overview** starts with what decides how the container starts
and what it is told, and the **Files** tab lists the entrypoint, the scripts and
the configuration before everything else.

![The comparison of two tags](../assets/screenshots/compare-tags-light.png#only-light)
![The comparison of two tags](../assets/screenshots/compare-tags-dark.png#only-dark)

!!! example "In practice"
    You run `mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17` and want to move to
    `8.0-alpine`. **What to check** says that `ASPNETCORE_URLS=http://+:80` is no
    longer set, that `ASPNETCORE_HTTP_PORTS=8080` is new, and that a script was
    removed. Without running anything you know that the program now listens on
    port 8080 instead of 80, so a `-p 80:80` or a Kubernetes `containerPort: 80`
    has to change. The Vulnerabilities tab then shows which of the old image's
    problems the new tag fixes.

## Opening it

- Press **Compare with another tag** at the top of an image, and pick the tag.
- In the [Tags tab](tags.md), press **Compare** on any row.
- Or write the address: `#/compare?from=<image>&to=<image>`. Use **Change** to
  pick another tag on either side, and the arrows button to swap the two.

In the picker, you can type a tag that is not in the list, a digest
(`sha256:...`), or a whole reference (`other/repo:tag`, or `repo:tag@sha256:...`)
to compare two repositories that hold the same software.

Both sides use the same platform. On a multi-architecture image it is the one
you had open, or `linux/amd64`.

### Two builds of the same tag

A tag is a pointer, and its owner can move it to a new build: `app:latest` today
is not `app:latest` of last month. The digest is what tells builds apart. To see
what a republished tag changed:

1. When you open the image, press the pin button next to the pull command. It
   copies `docker pull app:latest@sha256:...`, the build you are looking at,
   whatever the tag becomes. Keep it.
2. Later, open `app:latest` again, press **Compare with another tag** and paste the
   digest you saved (just `sha256:...`, or the whole `app:latest@sha256:...`).
   The two sides read `app:latest` and `app:latest@sha256:...`, and the
   comparison runs as for any two tags.

An image opened by its digest always opens that build, even if the tag has moved
on. A [self-hosted instance with the image cache on](../self-hosting/cache.md) keeps
the layers of both builds under their digests, so the old one still opens quickly
(and, once read, without the registry) and the layers they share are stored once.

## The tabs

The row of tabs works as in the [image page](getting-started.md#the-tabs): it never
scrolls, and on a narrow window it shrinks to icons and a counter, then to a menu.
Each counter is the number of differences in that section. The tab is in the
address (`&tab=vulnerabilities`), so a link opens the same one.

| Tab | What it shows |
| --- | --- |
| **Overview** | What to check, a card per section with how much of it differs (a click opens the tab), a **Size** card with how much bigger or smaller the second image is (the difference, the two compressed sizes and the percentage; it is highlighted when the image grew by a tenth or more), and the two images side by side. |
| [Layers](#layers) | The build steps of both images, lined up. |
| [Files](#files) | Every file that differs, the ones that matter first. |
| [Environment](#environment-variables) | Each variable that was added, removed or changed. |
| [Packages](#packages) | The packages that differ. |
| [Vulnerabilities](#vulnerabilities) | What the new tag brings, what it fixes and what stays. |
| [Secrets](#secrets) | Credentials that are new in the new tag, or no longer there. |
| [Config](#how-the-image-starts) | Entrypoint, command, user, ports, volumes, healthcheck and labels. |

The tabs that need the layers (Files, Packages, Vulnerabilities, and the files
part of Secrets) say so while the layers download, and fill in when they are read.
Layers, Environment and Config are there at once.

## Overview

### What to check

The first box says in plain words what is most likely to need an edit on your
side, warnings first. Wherever there are two texts to compare, the change is
drawn under the message as a **diff**, in the same style as a file's: the
entrypoint and the command one argument per line (so you see which argument
changed), the user, a port, a volume, the healthcheck, and the environment
variables that were removed or added (`NAME=value` lines). A hint about
one file, such as a changed entrypoint script, has a **View changes** button that
opens that file's diff.

| Change | What it says |
| --- | --- |
| Entrypoint or command | That a compose `entrypoint` and `command`, or a Kubernetes `command` and `args`, may need an update. |
| User | The files and volumes the old user owned may not be readable by the new one. |
| A variable that was removed | The line that is gone. Set it yourself if something reads it. |
| A volume or port added or removed | What depended on the declaration. |
| The entrypoint script changed or was removed | Open its diff to see what it reads now. |
| A script lost its executable bit | Starting it directly fails with "permission denied". |
| A script was removed | Whatever calls it will fail. |
| A package went to an older version | A downgrade is rarely on purpose, and it is how a fix gets lost. |
| Packages were removed | Whatever calls them (a script, a healthcheck) will fail. |
| The base distribution changed | Another distribution, or another major release of it, brings other libraries. |

### How the image starts

The **Config** tab lists the settings that differ: entrypoint, command, user,
working directory, exposed ports, volumes, healthcheck, stop signal, `ONBUILD`
and labels, each with its value on both sides. Build labels (the ones that every
build rewrites, such as the commit and the date) are hidden behind **Show build
labels**.

## Layers

The history of the two images, one step to a row, lined up on what each step does
(the instruction and its arguments). The chips filter the rows:

| Status | Meaning |
| --- | --- |
| **Unchanged** | The same instruction, and the same layer (or no layer, for a metadata step). Hidden until you ask. |
| **Rebuilt** | The same instruction that wrote another layer: its result changed. A base image that moved, a `COPY` of files that changed, a `RUN` that gave other output. |
| **Changed** | An instruction that replaces another of the same kind (an `ENV` with a new value, a `RUN` with one more package). The words that differ are marked on each side. |
| **Added**, **Removed** | A step that only one image has. |

The line above the rows counts the steps that differ, the layers both images
share and the compressed size of each. No layer is read for this tab.

## Environment variables

Each variable that was added, removed or changed is a row, with its value on
each side. In a variable that changed, the part that differs is marked in both
values: what the old one had and the new one does not, in red on the left, and
what the new one added, in green on the right. A version number shows only the
digit that moved, and an option added to `JAVA_OPTS` or an entry added to `PATH`
shows only that option or entry.

A variable is never matched with another one. If `MYSQL_PASSWORD` goes away and
`MYSQL_PASSWORD_FILE` appears, they are two rows, one deleted and one added: a
name does not say what the image does with the value, so the comparison does not
guess that one replaced the other. Names that look like credentials carry a
**possible secret** label, as in the [Environment tab](environment.md), and their
values start hidden (`********`): the eye button on the row shows them. What changed
inside a hidden value is therefore not shown until you ask.

## Packages

Once the layers are read, the tab lists the packages that differ between the
two images: the ones the package managers installed and the libraries of the
applications (deb, apk, rpm, Python, npm, Java, Go, Ruby, PHP and .NET, see
[Packages](packages.md)). Each row is a package with its version on each
side and a status: **added**, **removed**, **upgraded**, **downgraded** or
**changed** (an npm package that sits at different versions in several folders).
A summary on top counts each, and the chips filter by status. In a row, the part
of the version that moved is marked, as in the environment table.

Versions are ordered the way each package manager orders them, not as text:
`1.10` is above `1.9`, a Debian `~rc1` is below the release, an rpm release
`10.el9` is above `4.el9`. A package is its name and its architecture, so `libc6`
for `amd64` and for `i386` are two packages. An image that cannot be read for its
packages (SUSE's NDB database, say) is named above the table, and its packages
are not part of the comparison.

## Files

Once the layers are read, the tab lists every file that differs. The chips pick
a kind (**All**, **Entrypoint**, **Script**, **Configuration**, **Other**) and a
change (added, modified, deleted), and the box filters by path. The ones that
matter come first, and the list shows 200 at a time. Each one has a kind:

| Kind | What it is |
| --- | --- |
| Entrypoint | What the entrypoint and the command start (the paths they name, and the target of a link such as `/entrypoint.sh`), files called `entrypoint` or `docker-entrypoint*`, and what is in `docker-entrypoint.d/`. |
| Script | Shell scripts (`.sh`, `.bash`...), and executables that the image adds in `usr/local/bin`, `opt/*/bin`, the root and similar. |
| Configuration | Everything under `/etc` that is not a distribution file, and files like `.conf`, `.cnf`, `.ini`, `.toml`, `.properties`, `.env`, `.yaml`. JSON and XML only under `etc/`, a `config` or `conf` directory, or with a name such as `appsettings.json`. |

Everything else (libraries, binaries, package data, samples and tests, `node_modules`,
`site-packages`) is **Other**: it is listed, after the files that matter, and
the **Other** chip shows only them. Files over 256 kB are not compared.

Click a path to see how it differs: the headers (permissions, owner, size, link
target) and a line diff of the contents. For a script, the window also says
which **variables it now mentions and which it no longer mentions**, so a script
that started to read `MYSQL_PASSWORD_FILE` is seen at a glance.

### How a file counts as changed

Layers carry no content hashes, only tar headers. While cargopeek reads a layer
it keeps a short digest (96 bits of SHA-256) of the small files that may be
compared, which is enough to tell a rewritten file from an identical one without
reading the layer again. The digest is kept in the browser's index, next to the
file name; the content is not.

- A layer that **both tags have** holds the same file in both and is skipped.
- A file whose digest differs, or whose size differs, is **modified**.
- A rebuilt file with the same digest is not reported, whatever its date.
- A file that matters but was not hashed (an entrypoint with an ordinary name
  and no execute permission, say) and has the same size on both sides cannot be
  told apart. The page says how many.

## Vulnerabilities

The [scan of one image](vulnerabilities.md) runs on both tags (it starts by itself
under the same rules: not for a large download, not for an image from a private
host, not when the server turned it off) and the tab compares the two results.
A vulnerability is the same in both images when it is the same CVE in the same
package, whatever version of the package each has, so an upgrade that did not fix
it leaves it **unchanged**, with both versions shown.

| Status | Meaning |
| --- | --- |
| **New** | The new tag has it and the old one did not. |
| **Fixed** | The old tag had it and the new one does not. |
| **Unchanged** | Both have it. |

The first chip, **Differences**, shows what is new and what is fixed. Each row
keeps the links, the fix and the [severity](vulnerabilities.md#severity) of the single
image tab, and the Overview card names the worst vulnerability that is new. The
second tag is looked up after the first, so most of its records come from the cache.

## Secrets

The credentials of each image (see [Secrets](secrets.md)) side by side: the ones
in the environment and in the build commands are there at once, and those in the
files join the list when the layers are read. A finding is the same in both tags
when it is the same kind of secret in the same place (the same variable, the same
file, the same command) with the same masked sample, so a file that grew above it
does not make it new. **New** and **Gone** are what changed. A secret that is gone
from the new tag may still be readable in a layer the two images share, because
anyone who pulls the image gets every layer. Values are masked, and nothing leaves
your browser.

## Sharing the comparison

- The address of the page holds both images, the platform, the tab and the diff
  that is open, so a link opens the same comparison, and the same file's diff.
  Each tab you open and each diff is an entry in the browser's history, so the back
  button returns to the tab before, and closes a diff that is open.
- **Copy as Markdown** copies the comparison as text for a pull request or
  a ticket: the two images, what to check (with each diff as a block of code), how
  the image starts, the environment, the packages and the files. The build steps,
  the vulnerabilities and the secrets are not in it. Long tables stop
  at 100 rows and say how many are left. If the layers are not all read yet, the
  packages and the files say so instead of being left out silently. In a browser
  with no clipboard (a page opened over plain HTTP on another host) the text is
  saved as a `.md` file.
- The **link** button next to it copies the address.

The values of variables whose name looks like a credential are written as
`(hidden)`, in the table and in the diffs, because a comparison is meant to be
pasted somewhere else. The entrypoint, the command and the other values are
copied as they are. What comes from the image is written as inline code or
escaped, so a value cannot turn into a link, a heading or a mention.

## Download and cost

The files, the packages, the vulnerabilities and the files part of the secrets
need every layer of both images, because the filesystem of an
image is the result of applying all of its layers. cargopeek reads the layers of
the two tags **as one list in which a layer that both have appears once**, and
the layers are cached in your browser, so the base image is read once however
many tags you compare. The same 500 MB confirmation as in the
[Files tab](files.md) applies to what is left to read, and the progress card
shows above the page while it works.

The Layers, Environment and Config tabs, and the environment and the build
commands in Secrets, need no layers and are there at once. The layers are read
whichever tab is open, because the Overview and the counters use them.

## Limits

- The build steps are lined up by what they say, so a step that was reworded shows
  as removed and added when the two have nothing in common, and a changed one is
  paired with the next step of the same kind.
- Environment variables a script reads are found by name in the text (`$NAME`,
  `${NAME}`, a quoted `'NAME'` as in `file_env 'MYSQL_USER'`, `process.env.NAME`,
  `os.environ["NAME"]`, `getenv("NAME")`...). A shell variable that is not
  exported looks the same.
- What a script does is not run or analysed: the diff is the evidence.
