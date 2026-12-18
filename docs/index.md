# cargopeek

cargopeek lets you look inside a container image without downloading it to your
computer and without running it. Type the name of an image, for example
`nginx:latest`, and see what is in it: every step of its build, the files, the
installed software, the known security problems, the passwords it may be
carrying and how it starts. Nothing to install, no account, no Docker needed.

![The cargopeek home page](assets/screenshots/home-light.png#only-light)
![The cargopeek home page](assets/screenshots/home-dark.png#only-dark)

New here? Read [Getting started](usage/getting-started.md) (five minutes), then
look at the [examples](usage/examples.md): short answers to the questions people
ask most, such as "why is my image so big?" or "is it safe to move to the new
tag?".

## What you can find out

An image opens on its **Overview**, and the other tabs have the detail. Each of
the following is one tab, except the last one.

<div class="grid cards" markdown>

- **[Overview](usage/overview.md)**

    The first screen of an image: its size, how it starts, a card for what each
    tab found and a short list of things worth a look, such as running as root,
    a very old build or a serious vulnerability.

- **[Layers](usage/layers.md)**

    Every step of the build as a timeline, with the size of each step, the base
    image each part comes from and what every layer adds to the filesystem.

- **[Files](usage/files.md)**

    The final filesystem of the image: folders, owners, permissions and the step
    that wrote each file, with a viewer for text files.

- **[Layer diff](usage/compare.md)**

    Pick two build steps and see which files were added, changed or deleted
    between them, with a line-by-line diff of each text file.

- **[History](usage/history.md)**

    Follow one file through the build: who created it, who changed it, who
    deleted it. Also finds files that are no longer in the final image.

- **[Environment](usage/environment.md)**

    The environment variables of the image, the step that set each one and how
    each one changed along the build.

- **[Packages](usage/packages.md)**

    Everything that was installed (system packages and the libraries of Java, Go,
    Python, Node.js, Ruby, PHP and .NET applications), with version, size and
    license, and a software bill of materials (SBOM) to download.

- **[Vulnerabilities](usage/vulnerabilities.md)**

    The known security problems (CVEs) of that software, from the most to the
    least severe, with the version that fixes each one. It starts by itself.

- **[Secrets](usage/secrets.md)**

    Passwords, tokens and private keys the image carries: in its environment, in
    its build commands and in its files, always masked.

- **[Config](usage/config.md)**

    The entrypoint, the default command, the user, the ports, the volumes and the
    labels.

- **[Tags](usage/tags.md)**

    All the tags of the repository, sorted by version and filtered by variant,
    with the machine-made ones out of the way.

- **[Compare tags](usage/compare-tags.md)**

    Two tags of one image side by side: what the new one changes that can break
    a deployment. Not a tab of one image but a page of its own, with the same
    sections. Can be copied as Markdown for a pull request.

</div>

## Why it exists

`docker history` lists the instructions, and `docker save` gives you a pile of
archive files. Neither tells you which step added that 300 MB folder, who owns
`/app` after the build, or whether a later step deleted a password that an
earlier step still carries. cargopeek answers those questions straight from the
registry, without pulling the image.

## How it works, in one paragraph

The page runs in your browser. It asks the registry for the image's description,
downloads the layers it needs and reads them in the browser itself. A small
program called the **gateway** sits between the browser and the registry,
because most registries do not let a web page talk to them directly. It keeps
nothing. See [Architecture](concepts/architecture.md) for the details.

## Two ways to use it

- **Hosted by someone else.** Open the address of a running instance. It opens
  any registry that serves images to everybody, such as Docker Hub, GitHub
  (`ghcr.io`) or Google (`gcr.io`), and private images once you
  [sign in](usage/private-images.md).
- **On your own.** One container, no database. This is the way to explore
  images in a registry that only your company network can reach, because the
  gateway then runs inside that network, and to open private images without
  typing a password each time, because you can give the gateway an account for
  each registry. Start with the [self-hosting overview](self-hosting/index.md)
  and [Private registries](self-hosting/private-registries.md).

```bash
docker run --rm -p 8080:8080 ghcr.io/marcemv90/cargopeek:latest
```

Then open `http://localhost:8080` and type `nginx`.

## What it does not do

- **It does not keep your password.** A private image asks you to
  [sign in](usage/private-images.md). The account lives in the memory of the
  page, is forgotten when you close it, and is never saved in the browser. A
  self-hosted instance can also hold an account of its own for a registry: read
  [Private registries](self-hosting/private-registries.md) and
  [Security](self-hosting/security.md) to see what that means for who can read
  what.
- **It does not run the image.** Everything is read from the files of the
  layers. The [vulnerability list](usage/vulnerabilities.md), for example, is
  built from the packages that are installed there, so it only covers what can
  be found there.
- **It does not store anything about the images you look at.** The server keeps
  nothing. Your browser keeps a cache of the layers you read, and a short list
  of the images you opened, and you can clear both.
