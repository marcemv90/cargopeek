# Key words

The words you will meet in cargopeek and in this documentation, in plain terms.
They are in alphabetical order.

**Base image**
:   The image another image is built on. A Dockerfile that starts with
    `FROM alpine` has `alpine` as its base image. The [Layers tab](layers.md)
    shows which layers come from which base image, and the
    [Vulnerabilities tab](vulnerabilities.md#base-image-or-this-image) says which
    vulnerabilities came with it.

**Build step**
:   One instruction of the Dockerfile that built the image (`RUN`, `COPY`, `ENV`
    and so on). cargopeek numbers them in the order they ran and calls the number
    a **step**. See [step and layer](#step-and-layer).

**Command and entrypoint**
:   What the container runs when it starts. The entrypoint is the program, the
    command is its default arguments. With `ENTRYPOINT ["nginx"]` and
    `CMD ["-g", "daemon off;"]`, the container runs `nginx -g "daemon off;"`.
    See [Config](config.md).

**CVE**
:   A public number for a known security problem, such as `CVE-2024-12345`. The
    [Vulnerabilities tab](vulnerabilities.md) lists the CVEs of what is
    installed in the image.

**Digest**
:   The fingerprint of an exact piece of content, written `sha256:` followed by
    letters and numbers. A tag can move to another image tomorrow, but a digest
    always names the same bytes. A layer and a whole image each have one.

**Environment variable**
:   A name and a value the container starts with, such as `PATH` or `JAVA_HOME`.
    An image sets them with `ENV` steps. See [Environment](environment.md).

**Gateway**
:   The small program between your browser and the registry. A web page cannot
    talk to most registries directly, so the gateway does it for the page. It
    keeps nothing. See [Architecture](../concepts/architecture.md).

**Image**
:   A package that holds everything a container needs to start: files, software
    and settings. You can pull it from a registry, and cargopeek reads it from
    there without pulling it.

**Layer**
:   A set of file changes. An image is a stack of layers, and its filesystem is
    the result of applying them one after the other. Layers are shared between
    images, which is why a second image that uses the same base downloads fast.

**Manifest**
:   The small file at the start of an image that lists its layers and its
    configuration. It is what cargopeek reads first.

**OSV**
:   [OSV.dev](https://osv.dev), an open database of vulnerabilities. The
    [Vulnerabilities tab](vulnerabilities.md) asks it about the names and
    versions of the installed packages.

**Package**
:   A piece of software installed with a package manager (`apt`, `apk`, `dnf`,
    `pip`, `npm`...). See [Packages](packages.md).

**Platform**
:   The kind of machine an image is built for, such as `linux/amd64` (ordinary
    servers and PCs) or `linux/arm64` (Apple silicon, Raspberry Pi and many
    cloud machines). One tag can hold several platforms.

**Registry**
:   A server that stores images: Docker Hub, GitHub Container Registry
    (`ghcr.io`), Google (`gcr.io`), Amazon ECR, Harbor and so on.

**Repository**
:   All the versions of one image in a registry. In `nginx:1.27`, `nginx` is the
    repository and `1.27` is the tag.

**SBOM**
:   Software bill of materials: a list of everything that is inside an image,
    in a format other tools read. The [Packages tab](packages.md) downloads one.

**Secret**
:   A password, token or private key. An image that carries one lets anyone who
    can pull it read it. See [Secrets](secrets.md).

**Severity**
:   How serious a vulnerability is: Critical, High, Medium or Low, or Unrated
    when the advisories do not say. See
    [Severity](vulnerabilities.md#severity).

**Step and layer** {#step-and-layer}
:   A **step** is one line of the build history, with the number you see in its
    badge. A **layer** is what a step writes to the filesystem. Steps such as
    `ENV` or `CMD` only change settings, so they have no layer: an image with 8
    steps can have 5 layers. Wherever a number is shown next to an instruction it
    is the step number.

**Tag**
:   A name for a version of an image, such as `latest`, `1.27` or `1.27-alpine`.
    A tag can be moved to another image, so `latest` today may not be `latest`
    tomorrow.

**Whiteout**
:   How a layer deletes a file that a lower layer wrote: it adds a marker file
    instead. The file is hidden in the final image, but its content still
    travels inside the lower layer, which is why a "deleted" password can still
    be found. See [Files](files.md#whiteouts-and-the-merge).
