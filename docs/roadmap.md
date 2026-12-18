# Roadmap

What is planned, in rough order.

## Vulnerabilities

The [scan](usage/vulnerabilities.md) starts by itself and lists the CVEs of the
Debian, Ubuntu, Alpine, AlmaLinux, Rocky Linux and Azure Linux packages of an
image and of the libraries of its Java, Go, Python, Node.js, Ruby, PHP and .NET
applications, with the version that fixes each one. What comes next:

- **More package sources:** the rpm of Red Hat, Fedora, Amazon Linux and SUSE
  (the [Packages tab](usage/packages.md) already lists them, and SUSE's NDB
  database is not read yet), the group of Java libraries that only a file name
  identifies (Gradle and Ant builds) when it is not a well-known one, Rust
  binaries.
- **Severity.** Each OSV record can carry a CVSS vector, and GitHub advisories a
  plain level. Showing it, sorting by it and filtering by it is the most asked-for
  missing piece of the tab (the filter by package type is done).
- **Resolved vulnerabilities.** The tab already shows the layer that introduces
  each vulnerability. Marking one as resolved when a later layer upgrades or
  removes the package is still to do.
- **Another OSV server,** for a self-hosted instance in a closed network
  (turning the check off is done: `CARGOPEEK_DISABLE_VULNS`).

## Secrets

The [first version](usage/secrets.md) looks in the environment, the build history
and the text files of every layer. What comes next:

- **Secrets inside archives** (`.jar`, `.zip`, `.tar.gz`) and databases.
- **High-entropy strings** next to a name that hints at a secret, to catch the
  credentials that no pattern knows.
- **Your own rules** and an allow list, for what a team knows is harmless.
- **More formats,** for the tokens of other providers and for `.pgpass`, `.netrc`
  and `.git-credentials` contents.

## More views

- A **dependencies** tab.
- **Packages, further:** a software bill of materials in SPDX next to the
  CycloneDX one, and the packages of Java archives.
- **Compare tags, further:** the build steps of the two tags, the variables
  that changed scripts read gathered in one place, and a comparison of three or
  more tags.
- **Wasted space:** files that a later layer rewrites or deletes but that still
  weigh in the image.

## An overview of the image

The image page opens on the Layers tab. The [tag comparison](usage/compare-tags.md)
opens on an overview instead: what to check, and a card per tab. An image deserves
the same: how big it is, how many packages and how many of them are vulnerable
(by severity once that exists), the secrets found, and the things that are worth a
look in the config (it runs as root, it has no healthcheck, the tag is `latest`,
a package cache was left in a layer), each card opening its tab.

## More ways to take the result away

- **A report of one image** (Markdown, and JSON for tools) with the same sections the
  comparison already writes for two tags: the image, its packages, its vulnerabilities
  and its secrets. The [SBOM](usage/packages.md) is the first piece of it.
- **Search the contents of the files** of the image for a text (a host name, a
  password, a version), as `grep -r` would. The files are read already when the
  layers are; the work is the index and keeping it fast on large layers.

## Tags

The Tags tab lists names only, because that is all the registry API gives. Docker
Hub has its own API with the date each tag was pushed, its digest and the size per
platform; using it there (and only there) would let the tab sort by date, which is
what people look for when they choose a tag.

## Private registries

cargopeek reads what a registry serves to anyone. A company that runs it on its own
network usually has a registry that asks for a login. An operator could give the
gateway credentials for the registries it trusts (in its environment, never in the
page), so that the people of that company open images that are private to them
without a login of their own. It changes the trust model of the gateway, so it
needs its own design and tests before it is built.

## Local images

Open a `docker save` tar file from disk, in the browser, with no gateway. Useful
for images that are not in any registry yet.

## Later

- **Grouping layers by base image.** It needs an index of official images.
