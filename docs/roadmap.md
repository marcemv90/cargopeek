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
- **Severity, further.** The tab shows, sorts and filters by the [severity](usage/vulnerabilities.md#severity)
  the advisories give (CVSS 2.0, 3.0 and 3.1 vectors and plain words). Not done: CVSS 4.0
  vectors, and signals that say how likely an attack is (CISA's list of vulnerabilities
  known to be exploited, EPSS), which would need a second third party.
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
  CycloneDX one.
- **Compare tags, further:** the build steps, the vulnerabilities and the secrets
  in the Markdown copy, the variables that changed scripts read gathered in one
  place, and a comparison of three or more tags.
- **Wasted space:** files that a later layer rewrites or deletes but that still
  weigh in the image.

## The overview, further

The image page opens on an [Overview](usage/overview.md): its size, how it starts, a card
per tab and a list of things worth a look. What comes next is more observations, as
long as each one can be read from what the tabs already have: a base image that is
not the latest of its tag, a file that is world-writable, a `setuid` binary, a large
file that a later layer deleted, a package manager that was left in a distroless
image.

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

A self-hosted instance can hold [credentials](self-hosting/private-registries.md#credentials)
for the registries it trusts (Basic, token, refresh token and static bearer, in its
environment and never in the page), so the people of a company open its private images
without a login of their own. A person can also
[sign in from the page](usage/private-images.md), with the account held in the memory
of the page only. What comes next:

- **A sign-in for the instance itself.** The credentials are only as private as the
  page that uses them, so today the operator puts the page behind their own proxy or
  single sign-on. A login built into the server would remove that step, and it needs its
  own design.
- **Credentials per user from a sign-in of the instance,** for a registry whose access
  depends on who asks, instead of one account for the whole instance (typing an account
  in the page already covers this for people who have one).
- **Sign in without passing through the server,** for registries that allow the
  browser to call them directly (CORS), so the account never reaches the gateway. Few
  of them do today.
- **Short-lived credentials.** AWS ECR hands out a password that lasts twelve hours, and
  other cloud registries do something similar, so today the operator has to renew the
  setting. Fetching it from the cloud's own API would remove that step.

## The image cache, further

A self-hosted instance can [keep what it reads by digest](self-hosting/cache.md), in a
folder it is given. What comes next:

- **A list of what is kept,** so the old digest of a tag that was republished can be
  picked from the page to compare it with the new one, instead of pasting it.
- **Sharing one folder between replicas,** which needs the servers to know of each
  other's files and of the total size.
- **Checking a file when it is read,** for a disk that may corrupt what it holds.

## Local images

Open a `docker save` tar file from disk, in the browser, with no gateway. Useful
for images that are not in any registry yet.

## Later

- **Base images by tag.** The [Layers tab](usage/layers.md#base-images) names the
  repository a layer comes from (`python`), not the tag (`python:3.12`), because
  the layers alone cannot tell two tags apart. Looking at the layers of each
  candidate tag would name it.
- **More candidate repositories** for the base image lookup.
