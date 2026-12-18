# Examples

Short answers to the questions people ask most. Each one says what to open and
what to look for. The images named here are public, so you can try them as you
read.

## Why is my image so big?

1. Open the image, for example `python:3.12`, and look at the **Size** card of
   the [Overview](overview.md): the compressed size is what a pull downloads.
2. Open [Layers](layers.md). Each row has a bar that compares its layer with the
   biggest one, so the step that adds the most stands out.
3. Open that step to see the **largest files** it writes and **where** it writes
   them. A step that adds `/var/lib/apt/lists` or `/root/.cache` is leaving
   caches behind: the Overview says so under **Worth a look**.
4. In [Packages](packages.md), choose **Largest first** in the sort menu to see
   which installed packages weigh the most.

!!! tip "A file deleted later is still paid for"
    A step that deletes a file does not make the image smaller: the file is
    still inside the layer that wrote it. Clean up in the same `RUN` step that
    creates the mess.

## Where does this file come from?

You want to know who put `/etc/nginx/nginx.conf` in the image and whether
something changed it afterwards.

1. Open [Files](files.md), type `nginx.conf` in **Find file** and click the file.
   The **Step** column says which build step wrote it last.
2. In the viewer, press **History**. The [History tab](history.md) lists every
   step that created, rewrote or deleted the file, with a diff of each version.

## Did a password end up in my image?

1. Open [Secrets](secrets.md). It looks in the environment, in the build
   commands and in the files of every layer.
2. Each finding says where it is and shows a masked sample. A finding marked
   **Deleted by a later layer** is not in the final image, but anyone who pulls
   the image still gets it, because the layer that wrote it is part of the
   image. Treat it as leaked and change the password.
3. For a file, **View file** opens it with the line marked.

## Is it safe to move to the new tag?

You run `myapp:1.4` and `1.5` is out.

1. Open `myapp:1.4`, press **Compare with another tag** and pick `1.5`.
2. Read **What to check** first. It lists, in plain words, what is most likely
   to need a change on your side: a new entrypoint, another user, a variable
   that is gone, a package that went down in version.
3. Open **Vulnerabilities** to see which problems are new, which were fixed and
   which stay.
4. **Copy as Markdown** puts the result in a pull request or a ticket.

See [Compare tags](compare-tags.md).

## Which problems can I fix by upgrading?

1. Open [Vulnerabilities](vulnerabilities.md) and tick **Only with a fix**.
2. Change **Group by** to **Component**. Each package says what single upgrade
   fixes all of its problems, for example "Upgrade to 3.0.19-r0 fixes all".
3. Change **Group by** to **Step** to see which build step brought a vulnerable
   package in. That is the step to change, or the base image to update.

## Will rebuilding the image fix its vulnerabilities?

1. Open [Vulnerabilities](vulnerabilities.md). The line above the list says how many
   come from a base image and how many from the image's own steps, and how many of
   the base image ones have a fix.
2. Change **Group by** to **Image**. Each base image is listed with its count. Those
   are fixed by rebuilding on a newer version of the base image, for example with
   `docker build --pull`, as long as the fix exists.
3. The last entry, **this image**, is what your own steps installed. Those you fix
   in your Dockerfile.

## What does this image run as?

Open [Config](config.md), or look at the **Config** card of the Overview. **User**
says who the process runs as: "root (not set)" means the image does not change
the user, so the process runs as root. **Entrypoint** and **Command** say what
starts.

## Which licenses and versions does it carry?

Open [Packages](packages.md). The list has a version and a license for every
package. **Download SBOM** saves the same list as a CycloneDX file that
security tools and some customers ask for.

## What did the build do, step by step?

Open [Layers](layers.md). Each row is a step of the Dockerfile. **Copy as
Dockerfile** puts the history on the clipboard as a Dockerfile you can read or
adapt (it is an approximation: the registry keeps the commands, not the file
they came from).

## How do I open a private image?

Type its name. When the registry asks for a login, the box under the search
shows a **Sign in** form. Use a username and password, or better an access token
with read access. See [Private images](private-images.md).

## How do I send someone exactly what I am looking at?

Copy the address of the page. It holds the image, the tab, the layer, the file
and even the line you marked, and the other person opens the same view. See
[Share a link](getting-started.md#share-a-link).

## Something does not load

Read the message under the search box and press **Try again**. The most common
causes are a misspelled name, a private repository and the request limit of
Docker Hub. [Troubleshooting](../troubleshooting.md) explains each message.
