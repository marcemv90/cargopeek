# cargopeek

cargopeek is a web explorer for container images. Type an image name
and see what is inside it: every build step and what each layer adds, the final
filesystem with file owners and permissions, the image configuration and the
tags of the repository. Nothing to install, no account, no Docker daemon.

![The cargopeek home page](assets/screenshots/home-light.png#only-light)
![The cargopeek home page](assets/screenshots/home-dark.png#only-dark)

## What it shows

<div class="grid cards" markdown>

- **[Layers](usage/layers.md)**

    Every Dockerfile instruction as a timeline, grouped by the base image each
    layer comes from, with the size of its layer and what it writes: files,
    directories, links, deletions, the biggest paths and the owners of what it
    creates.

- **[Files](usage/files.md)**

    The merged filesystem of the image, or the changes of a single layer. Owner
    and group names, permissions, the layer that owns each file and a text
    preview.

- **[Layer diff](usage/compare.md)**

    Pick two build steps and see which files were added, rewritten or deleted
    between them, with a line-by-line diff of each text file.

- **[History](usage/history.md)**

    Search for a file and follow it through every layer that adds, changes or
    removes it, with a diff of each version. Finds files that are gone from the
    final image too.

- **[Environment](usage/environment.md)**

    The environment variables of the image, the step that set each one, and how
    a variable changed across the build. Flags names that look like secrets.

- **[Packages](usage/packages.md)**

    Everything the package managers installed (deb, apk, rpm, Python, npm) and the
    libraries of Java, Go, Ruby, PHP and .NET applications, with
    version, size, license and the layer that brought it in, searchable, and a
    software bill of materials (CycloneDX) to download.

- **[Vulnerabilities](usage/vulnerabilities.md)**

    The known CVEs of the system packages and of the libraries of the applications
    (Java, Go, Python, Node.js, Ruby, PHP, .NET) in the image, found by themselves
    when you open it, with a link to the official record, the page that explains
    the fix and the version that fixes it.

- **[Secrets](usage/secrets.md)**

    Credentials the image carries: tokens and passwords in environment
    variables and build commands, private keys, and passwords in configuration
    files, with a masked sample and whether a later layer removed them.

- **[Config](usage/config.md)**

    Entrypoint, command, user, working directory, ports, volumes, environment
    and labels.

- **[Tags](usage/tags.md)**

    Thousands of tags sorted by version, filtered by variant, with machine-made
    tags (commit ids, signatures) out of the way.

- **[Compare tags](usage/compare-tags.md)**

    What a new tag changes that can break a deployment: the entrypoint and
    command, the environment (what each variable changed from and to), the
    packages that were upgraded, downgraded or removed, the scripts and the
    configuration files. Copy it as Markdown for a pull request.

</div>

## Why it exists

`docker history` tells you the instructions and `docker save` gives you a pile
of tar files. Neither tells you which step added that 300 MB directory, who owns
`/app` after the build, or whether a later layer deleted a secret that an
earlier layer still carries. cargopeek answers those questions from the
registry, without pulling the image.

## How it works, in one paragraph

The page runs in your browser. It asks the registry for the manifest and the
config, downloads the layers you ask about, and reads them in a Web Worker
that decompresses and parses the tar. A small stateless gateway sits between
the browser and the registry because most registries do not allow cross-origin
requests. Nothing is stored on the server. See [Architecture](concepts/architecture.md).

## Two ways to use it

- **Hosted by someone else.** Open the address of a running instance. A public
  instance opens any registry that serves images to anyone, such as Docker Hub,
  GHCR or Google Container Registry, and private images once you
  [sign in](usage/private-images.md).
- **Self-hosted.** One container, no database, no runtime dependencies. This is
  the way to explore images in a registry on a private network, because the
  gateway then runs inside that network, and to open private images, because you
  can give the gateway an account for each registry (or let people sign in from
  the page). Start with the
  [self-hosting overview](self-hosting/index.md) and
  [Private registries](self-hosting/private-registries.md).

```bash
docker run --rm -p 8080:8080 ghcr.io/marcemv90/cargopeek:latest
```

Then open `http://localhost:8080`.

## What it does not do

- It does not keep a password. A private image asks you to
  [sign in](usage/private-images.md): the account lives in the memory of the page
  for the time needed to read the image and is forgotten after that, and nothing is
  saved in the browser. A self-hosted instance can also have an account of its own
  for a registry; see [Private registries](self-hosting/private-registries.md) and
  [Security](self-hosting/security.md) for what that means for who can see what.
- It does not run the image. The [vulnerability list](usage/vulnerabilities.md)
  is built from the packages installed in the layers, so it only covers what
  can be read there.
- It does not store anything about the images you look at.
