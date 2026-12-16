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
| Python | `*.dist-info` and `*.egg-info` folders in `site-packages` and `dist-packages` | `PyPI` |
| Node.js | `package.json` of every folder in `node_modules` | `npm` |

The release of a system comes from `/etc/os-release` (or `/usr/lib/os-release`).
For system packages, cargopeek asks about the **source package** and its
version, which is how the distributions publish their advisories: `libssl3` and
`openssl` are one component, `openssl`. The packages it comes from are shown next
to it.

A package that a later layer removes or replaces is not counted, so the list is
about the final filesystem of the image. Each component shows the number of the
first layer that carries that exact version.

### What is not covered yet

The tab says so when it finds something it cannot read:

- **rpm** based systems (Red Hat, Fedora, Rocky, Amazon Linux, SUSE).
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
  project advisories for the same CVE are merged into one row. The title is the
  summary of the advisory, or the first sentence of its description.
- **The component** and its installed version, the packages it comes from, and
  the layer badge.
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
