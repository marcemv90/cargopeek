# Vulnerabilities

The Vulnerabilities tab lists the known vulnerabilities of the packages installed
in the image. For each one it shows the CVE, a title, where the package comes
from, whether upgrading the package fixes it and to which version, and links to
the official record and to the page that explains how to fix it.

## Running a scan

A scan never starts by itself, because it has two costs the other tabs do not:

- It reads **every layer** of the selected platform, like the
  [Files tab](files.md). The layers are shared with the other tabs, so anything
  already read is not downloaded again. The button tells you how much is left to
  download.
- It sends data to a third party: the names and versions of the packages, to
  [OSV.dev](https://osv.dev) (`api.osv.dev`). Nothing else leaves your browser:
  not the image name, not any file, not the registry. See
  [Privacy](#privacy).

Open the tab and press **Scan for vulnerabilities**. cargopeek reads the layers
(progress is shown as in the Files tab), lists the packages, asks OSV which of
them are affected and then reads the record of every vulnerability it found.
Records are cached in your browser, so scanning a second image, or the same one
again, is much faster.

## What is read

| Source | Files read in the layers | Checked against |
| --- | --- | --- |
| Debian and Debian-based distroless | `var/lib/dpkg/status`, `var/lib/dpkg/status.d/*` | `Debian:<release>` |
| Ubuntu | `var/lib/dpkg/status` | `Ubuntu:<release>` (`:LTS` for long-term releases) |
| Alpine | `lib/apk/db/installed` | `Alpine:v<major>.<minor>` |
| AlmaLinux, Rocky Linux | the rpm database (see [Packages](packages.md#rpm)) | `AlmaLinux:<major>`, `Rocky Linux:<major>` |
| Azure Linux (and CBL-Mariner) | the rpm database | `Azure Linux:<major>` |
| Python | `*.dist-info` and `*.egg-info` folders in `site-packages` and `dist-packages` | `PyPI` |
| Node.js | `package.json` of every folder in `node_modules` | `npm` |

The release of a system comes from `/etc/os-release` (or `/usr/lib/os-release`).
For system packages, cargopeek asks about the **source package** and its
version, which is how the distributions publish their advisories: `libssl3` and
`openssl` are one component, `openssl`. The packages it comes from are shown next
to it. rpm systems follow the convention each distribution uses in OSV: AlmaLinux
and Rocky Linux are asked about the binary package and its `epoch:version-release`,
Azure Linux about the source package and a version without the epoch and the
dist tag (`.azl3`, `.cm2`).

A package that a later layer removes or replaces is not counted, so the list is
about the final filesystem of the image. Each component shows the number of the
first layer that carries that exact version.

### What is not covered yet

The tab says so when it finds something it cannot read:

- **rpm** based systems other than AlmaLinux, Rocky Linux and Azure Linux: Red Hat
  and UBI, Fedora, Amazon Linux, Oracle Linux, SUSE and openSUSE. Their packages
  are listed in the [Packages tab](packages.md), but OSV has no advisories
  cargopeek can match for them, and the tab says which were not checked. SUSE
  images also use the NDB database, which is not read yet.
- Other distributions and releases OSV has no advisories for.
- Java archives, Go and Rust binaries, and other language ecosystems.
- Software that was copied into the image without a package manager.

An image that has none of the supported sources shows no vulnerabilities, which
means "none found among what was read", not "safe". The line above the list says
how many components were checked.

## The list

Newest CVE first. Each row has:

- **The id and title.** The CVE when the advisory has one, otherwise the id of
  the advisory (for example a GitHub advisory `GHSA-...`). Distribution and
  project advisories for the same CVE are merged into one row, and an advisory
  that bundles several CVEs (a Debian DSA, an Ubuntu USN) counts for each of them.
  The title is the summary of the advisory, or the first sentence of its
  description.
- **The component** and its installed version, and the packages it comes from.
- **The layer that introduces it.** *Introduced in* shows the layer number and
  the Dockerfile instruction of the layer that first brought in that exact
  version of the component. Click it to open the files that layer changes in the
  [Files tab](files.md).
- **The fix.** *Upgrade to X* when an advisory names a version that fixes it,
  chosen as the nearest one above the installed version (projects that fix older
  branches list several). *No fix available* when no such version is known.
  For system packages the version is the one of the distribution, so the fix is
  usually to rebuild the image on a newer base or run the package manager's
  upgrade.
- **Links.** *CVE record* opens the official record at
  [cve.org](https://www.cve.org), the CVE Program's own database. *How to fix*
  opens the page of the vendor that explains the fix: the Debian security
  tracker, the Ubuntu security page or the Alpine security database for system
  packages, and the GitHub advisory or the advisory the record points to for
  Python and npm. When an advisory has no CVE, *Advisory* opens its page.

Use the filter to search by CVE, package or title, and **Only with a fix** to hide
what cannot be fixed by upgrading.

### Three views

**Group by** changes how the same findings are arranged:

| View | One entry per | What it answers |
| --- | --- | --- |
| **Vulnerability** | CVE and component | The whole image at a glance, newest CVE first. |
| **Component** | Component with vulnerabilities | How exposed is this package, and what single upgrade settles it. |
| **Layer** | Layer that introduces a vulnerable component | Which build step to change. |

In the **Component** view, the most affected components come first. Each shows
how many vulnerabilities it has and, when fixes exist, **Upgrade to X fixes all**
or **fixes N of M**: the highest of the fixed versions, which also includes the
lower ones. Click a component to list its CVEs. Tick **Components without
vulnerabilities** to include the ones that came out clean, so a package you look
for is there either way.

In the **Layer** view, layers are in build order, with their instruction and a
**Browse files** button. Click a layer to list the vulnerabilities it brings in
and the component each belongs to.

Typing in the filter opens every group, so a match is never hidden in a closed
one.

### What "introduces" means

A vulnerability is attributed to the first layer where the installed version of
the component appears. That is the layer to change to get rid of it: a base image
layer if the package comes with the base, a later `RUN apt-get install` if you
added it. It says nothing about when the CVE was published or found. It also
reflects the final image only: a vulnerable version that a later layer replaced
or removed is not listed.

## Privacy

- Package **names and versions** are sent to `https://api.osv.dev`, from your
  browser, in a request to its public API. Their privacy policy applies to
  that request.
- The image name, the registry and the files are **not** sent. An internal image
  reveals its package list, which for a system image is its distribution and its
  software, so think before scanning images of a private registry on a network
  that must not talk to the Internet.
- The scan needs the browser to reach `api.osv.dev`. On a closed network it
  fails with a clear message and the other tabs keep working.
