# Getting started

This page takes you from an empty search box to reading an image, and then shows
where everything is. If a word is new to you (layer, tag, digest...), the
[key words](glossary.md) page explains each one in a sentence.

## A first walk

1. Open cargopeek and type `nginx` in the search box. Press **Explore**.
2. The image opens on its **Overview**. The row of cards says how big it is, how
   many layers it has, how many packages are installed and whether anything
   looks wrong (secrets, vulnerabilities, running as root). Below them, **Worth
   a look** lists what stands out, and each note has a button to open the tab
   with the detail.
3. Open **Layers** to see how the image was built, one step per row. Click a row
   to see what that step wrote.
4. Open **Files** to browse the final filesystem. Click a file to read it.
5. Copy the address of the page and send it to a colleague: they will see
   exactly what you see.

Nothing was installed and nothing was run: cargopeek only read the image from
the registry.

![The Overview of an image](../assets/screenshots/overview-light.png#only-light)
![The Overview of an image](../assets/screenshots/overview-dark.png#only-dark)

## Open an image

Type an image reference in the search box and press **Explore**. The reference
follows the same rules as `docker pull`:

| You type | cargopeek opens |
| --- | --- |
| `nginx` | `docker.io/library/nginx:latest` |
| `nginx:1.27-alpine` | the `1.27-alpine` tag |
| `grafana/grafana` | `docker.io/grafana/grafana:latest` |
| `ghcr.io/astral-sh/uv:latest` | an image on GitHub Container Registry |
| `gcr.io/distroless/static-debian12:nonroot` | an image on Google Container Registry |
| `registry.example.com:5000/team/app:2.1` | a registry with a port |
| `nginx@sha256:...` | an exact digest instead of a tag |
| `docker pull nginx:latest` | the whole command pasted in works too |
| `FROM node:22-alpine AS build` | the image of a Dockerfile line |
| `image: redis:7` | the image of a compose or Kubernetes line |
| `https://hub.docker.com/_/nginx` | the image of a Docker Hub page |

The first part counts as a registry host when it contains a dot or a colon, or
is `localhost`. Without a tag, `latest` is used.

Paste a whole Dockerfile or compose file and the box takes the first image it
names. A text that is not a reference, such as `nginx latest` with a space,
gets a message under the box that says what is wrong, and nothing is opened.

Press **/** anywhere on a page to jump to the search box. On the home page the
box is ready to type in (on a touch screen it is not, so the keyboard does not
pop up over the page).

!!! note "Suggestions"
    While you type a plain name such as `postg`, the box suggests repositories
    from Docker Hub. Suggestions are not offered for references that contain a
    dot, a colon or an `@`. A self-hosted instance can turn them off, see
    [`CARGOPEEK_DISABLE_SEARCH`](../self-hosting/configuration.md#cargopeek_disable_search).

### Recent images

The home page lists the images this browser opened last, up to eight, under the
search box. They are kept in this browser only (in its local storage), never
sent anywhere, and **Clear** forgets them. An image that failed to load is not
listed, and neither is one you opened after signing in to a registry.

## The image header

Once the image loads, the header shows:

- **Platform.** An image can be built for several kinds of machine
  (`linux/amd64`, `linux/arm64/v8`...). The picker switches between them.
  Entries that some builders add only to carry attestations
  (`unknown/unknown`) are hidden.
- **Compressed size** and **number of layers** of the selected platform.
- **Creation date**, when the image has one.
- **Digest.** The first 12 characters of the digest of the selected platform.
  Hover it for the full value.
- **The pull command**, with a copy button. The pin button next to it copies the
  same command with the digest added (`docker pull nginx:1.27@sha256:...`),
  which names exactly the bytes you are looking at, whatever the tag points to
  tomorrow. It is not shown when the address already holds a digest.
- **Compare with another tag**, which opens the [tag comparison](compare-tags.md).
- A **link button**, which copies the address of the page.

At the top of every page there is a link to this documentation, a link to the
source code and the [theme](#theme) button. When you are signed in to a registry,
the title row also says who you are (see [Private images](private-images.md)).

## When an image does not load

The box under the search says what the server answered and what it may mean: a
name or tag that does not exist, a private repository, the request limit of
Docker Hub, a registry that is down. **Try again** asks once more. When an
account would help, the box also has a form to [sign in](private-images.md).
[Troubleshooting](../troubleshooting.md) lists the messages.

## Share a link

The address of the page contains the image, the platform and what you are
looking at. For example, this one opens a file of the `nginx` image:

```text
#/image?ref=nginx:latest&platform=linux/arm64&tab=files&layer=3&file=etc/nginx/nginx.conf
```

Send it to a colleague and they open the same view: the tab, the layer, the
folder and the file open in the viewer, the two steps of the Layer diff tab and
the file whose diff is open, the path of the History tab, the file a Secrets
finding opened and its line. A reload keeps the view too. The part after `#`
never leaves the browser, so a server never learns which images you look at. The
link button in the image header copies the address.

A layer is written as the number of its step, the one its badge shows in the
[Layers tab](layers.md). A link to a layer or a path that the image does not have
opens the tab without it.

## The back button

Every place you go to is an entry in the browser's history, so the back button
walks back through what you did: the tab you came from, the folder above, the
layer you looked at before. The forward button goes the other way. A window that
opens over the page, such as the file viewer or a diff, is a place too: back
closes it, and so do **Escape**, the close button and a click outside. Each entry
has its own title (the image and the tab), which is what the browser lists under
the back button.

An image you have just read is kept in memory for a few minutes, so going back to
it from the comparison shows it at once and does not ask the registry again.
Reloading the page reads it again.

## The tabs

| Tab | Use it to |
| --- | --- |
| [Overview](overview.md) | See the whole image at a glance, and what is worth a look. It is the tab an image opens on. |
| [Layers](layers.md) | See each build step, which base image each layer comes from, and what it adds. |
| [Files](files.md) | Browse the filesystem and see who owns each file. |
| [Layer diff](compare.md) | See which files change between two steps of the build, and read the changes. |
| [History](history.md) | Follow one file through every layer that changes it. |
| [Environment](environment.md) | See the environment variables and how each one changed across the build. |
| [Packages](packages.md) | List what was installed, with versions, sizes and licenses, and download a software bill of materials. |
| [Vulnerabilities](vulnerabilities.md) | List the known security problems of the installed software. It starts by itself. |
| [Secrets](secrets.md) | Find tokens, passwords and private keys left in the environment, the build commands and the files. |
| [Config](config.md) | Read the entrypoint, user, ports and the rest of the runtime configuration. |
| [Tags](tags.md) | Find a tag among thousands. |

[Compare tags](compare-tags.md) is a page of its own, not a tab. Open it with
**Compare with another tag** in the header, or with **Compare** on any row of
the Tags tab.

The row of tabs never scrolls and never wraps. When the window is too narrow for
every name, the tab in view keeps its name and the others show their icon and a
counter (the name is the tooltip); on a phone the row becomes one menu. With the
keyboard, the left and right arrows, **Home** and **End** move along the row, and
**Enter** or **Space** opens the tab you are on. Rest the pointer on a counter to
read what it counts.

## Theme

The button at the top right switches between **Device** (the default, follows
your operating system), **Light** and **Dark**. The choice is saved in the
browser.

## What gets downloaded

Opening an image fetches only its description, a few kilobytes. The layers, which
hold the files, are downloaded when something needs them:

- When you open a small step in the Layers tab, or press **Read this layer** or
  **Read all layers**.
- When you open a tab that needs the files: Files, Layer diff, History, Packages
  and Secrets. The Overview needs them too, to count files and packages.
- When the [vulnerability scan](vulnerabilities.md) starts, which it does by
  itself.

The progress card above the tabs shows how it goes. An image whose layers add up
to more than 500 MB asks before downloading. Each layer is read once and cached
in the browser, so coming back to the same image, or opening another that shares
a layer, is fast. See [Architecture](../concepts/architecture.md) for how it
works.

## What to read next

- [Examples](examples.md): common questions and where to look.
- [Private images](private-images.md): when the image needs a login.
- [Compare tags](compare-tags.md): before you upgrade to a new tag.
