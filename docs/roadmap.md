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
- **Severity,** and **filters** by severity and by package type.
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

## Local images

Open a `docker save` tar file from disk, in the browser, with no gateway. Useful
for images that are not in any registry yet.

## Later

- **Grouping layers by base image.** It needs an index of official images.
