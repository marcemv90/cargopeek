# Getting started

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

### Recent images

The home page lists the images this browser opened last, up to eight, under the
search box. They are kept in this browser only (its local storage), never sent
anywhere, and **Clear** forgets them. An image that failed to load is not listed.

![The image header and the Layers tab](../assets/screenshots/layers-light.png#only-light)
![The image header and the Layers tab](../assets/screenshots/layers-dark.png#only-dark)

The image opens on the [Overview](overview.md): its size, how it starts, a card for what
each tab found and a short list of things worth a look.

!!! note "Suggestions"
    While you type a plain name such as `postg`, the box suggests repositories
    from Docker Hub. Suggestions are not offered for references that contain a
    dot, a colon or an `@`. A self-hosted instance can turn them off, see
    [`CARGOPEEK_DISABLE_SEARCH`](../self-hosting/configuration.md#cargopeek_disable_search).

## The image header

Once the image loads, the header shows:

- **Platform.** Multi-architecture images list every platform (`linux/amd64`,
  `linux/arm64/v8`, ...). The picker switches between them. Attestation entries
  that some builders add (`unknown/unknown`) are hidden.
- **Compressed size** and **number of layers** of the selected platform.
- **Creation date**, when the image config has one.
- **Digest.** The first 12 characters of the manifest digest of the selected
  platform. Hover it for the full value.
- **The pull command**, with a copy button. The pin button next to it copies the same
  command with the manifest digest added (`docker pull nginx:1.27@sha256:...`), which
  names exactly the bytes you are looking at whatever the tag becomes. On a
  multi-architecture image the digest is the one of the selected platform. The button is
  not shown when the address already holds a digest.

The header of the page has links to this documentation and to the source code.

## When an image does not load

The box under the search says what the server answered and what it may mean:
a name or tag that does not exist, a private repository, the anonymous request limit
of Docker Hub, a registry that is down. **Try again** asks once more. When an account
would help, the box also has a form to [sign in](private-images.md).

## Share a link

The address of the page contains the image, the platform and what you are
looking at, for example
`#/image?ref=nginx:latest&platform=linux/arm64&tab=files&layer=3&file=etc/nginx/nginx.conf`.
Send it to a colleague and they open the same view: the tab, the layer, the
folder and the file open in the viewer, the two steps of the Layer diff tab and the
file whose diff is open, the path of the History tab, the file a Secrets finding
opened and its line. A reload keeps the view too. The part after `#` never leaves the browser, so a
static host does not see which images you look at. The link button in the image
header, next to **Compare with another tag**, copies the address.

A layer is written as the number of its step, the one its badge shows in the
[Layers tab](layers.md). A link to a layer or a path that the image does not have
opens the tab without it.

## The back button

Every place you go to is an entry in the browser's history, so the back button
walks back through what you did: the tab you came from, the folder above, the layer
you looked at before. The forward button goes the other way. A window that opens
over the page, the file viewer or the diff of the Layer diff tab, is a place too:
back closes it, and closing it with **Escape**, the close button or a click
outside takes you to the same entry, so it does not leave a copy of the view
behind. Each entry has its own title, the image and the tab, which is what the
browser lists under the back button.

An image you have just read is kept in memory for a few minutes, so going back to
it from the comparison shows it at once and does not ask the registry again.
Reloading the page reads it again.

## Tabs

The row of tabs never scrolls and never wraps. When the window is too narrow for
every name, the tab in view keeps its name and the others show their icon and
their counter (the name is the tooltip); on a phone the row becomes one menu.

| Tab | Use it to |
| --- | --- |
| [Layers](layers.md) | See each build step, which base image each layer comes from, and what it adds. |
| [Files](files.md) | Browse the filesystem and see who owns each file. |
| [Compare](compare.md) | See which files change between two layers, and diff them. |
| [History](history.md) | Follow one file through every layer that changes it. |
| [Environment](environment.md) | See the environment variables and how each one changed across the build. |
| [Packages](packages.md) | List what the package managers installed, with versions, sizes and licenses, and download a software bill of materials. |
| [Vulnerabilities](vulnerabilities.md) | List the known CVEs of the installed packages and of the libraries of the applications. It starts by itself. |
| [Secrets](secrets.md) | Find tokens, passwords and private keys left in the environment, the build commands and the files. |
| [Config](config.md) | Read entrypoint, user, ports and the rest of the runtime configuration. |
| [Tags](tags.md) | Find a tag among thousands. |
| [Compare tags](compare-tags.md) | See what a new tag changes, with the same sections as an image (layers, files, environment, packages, vulnerabilities, secrets, config) and an overview of what to check. |

## Theme

The button at the top right switches between **Device** (the default, follows
your operating system), **Light** and **Dark**. The choice is saved in the
browser.

## What gets downloaded

Opening an image only fetches its manifest and config, a few kilobytes. Layers
are downloaded when you ask for them: when you open a small step in the Layers
tab, press **Read this layer** or **Read all layers**, or open a tab that needs the files (Files, Layer diff,
History, Packages, Secrets). The [vulnerability scan](vulnerabilities.md) starts
by itself and reads every layer, unless the image is large or comes from a
private host of a self-hosted instance, in which case it waits for a button. Layers are read once and cached in
the browser, so coming back to the same image is fast. See
[Architecture](../concepts/architecture.md) for details.
