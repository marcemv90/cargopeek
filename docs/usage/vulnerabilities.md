# Vulnerabilities

The Vulnerabilities tab lists the known vulnerabilities of what is installed in
the image: the packages of the operating system and the libraries of the
applications (Java, Go, Python, Node.js, Ruby, PHP and .NET). For each one it shows the CVE, a title, where the package comes
from, whether upgrading the package fixes it and to which version, and links to
the official record and to the page that explains how to fix it.

![The Vulnerabilities tab](../assets/screenshots/vulnerabilities-light.png#only-light)
![The Vulnerabilities tab](../assets/screenshots/vulnerabilities-dark.png#only-dark)

!!! example "In practice"
    You open `mcr.microsoft.com/dotnet/aspnet:6.0-alpine3.17`, an old image. The
    tab lists 34 vulnerabilities, 4 of them critical and 12 high. A line above the
    list says where they come from: 32 from a base image and 2 from the image's
    own steps, and every base image one has a fix. Change **Group by** to
    **Image**: `alpine` alone brings 27, so the fix is to rebuild on a newer
    one, not to change your Dockerfile. Change it to **Component**: `openssl` has
    22 of them, and the row says "Upgrade to 3.0.19-r0 fixes all". Then compare
    the old and the new image with
    [Compare tags](compare-tags.md#vulnerabilities) to see what was fixed.

A list of vulnerabilities is a starting point, not a verdict. It says what is
known about the software that was installed, not whether your program can be
attacked through it. Read [Severity](#severity) and
[What is not covered yet](#what-is-not-covered-yet) before you rely on it.

## Running a scan

The scan **starts by itself** when you open an image. cargopeek reads every layer
of the selected platform (the progress card shows above the tabs, and the layers
are shared with the [Files tab](files.md), so nothing is downloaded twice), lists
what is installed, asks OSV which of it is affected and then reads the record of
every vulnerability it found. The counter on the tab shows the result when it is
done. Records are cached in your browser, so scanning a second image, or the
same one again, is much faster.

It sends data to a third party: the names and versions of the packages, to
[OSV.dev](https://osv.dev) (`api.osv.dev`). Nothing else leaves your browser: not
the image name, not any file, not the registry. See [Privacy](#privacy).

In three cases it waits for you, and the tab shows a **Scan for vulnerabilities**
button with the reason:

- **The image comes from a private host** of a self-hosted instance (see
  [Private registries](../self-hosting/private-registries.md)), or it was read with
  an account, typed in the page or set on the server ([Private images](private-images.md)).
  Nothing about a private image is sent to a third party unless you ask.
- **The layers are a long download**: more than 500 MB are still to read. The
  button says how much.
- **The server could not say whether the check is allowed**, for example because
  `/api/registry?kind=config` did not answer.

A self-hosted instance can turn the check off altogether with
[`CARGOPEEK_DISABLE_VULNS`](../self-hosting/configuration.md#cargopeek_disable_vulns):
the tab then says so and nothing is sent.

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
| Java | `META-INF/maven/*/*/pom.properties` inside JAR, WAR, EAR and similar archives, also nested inside each other | `Maven` (`group:artifact`) |
| Apache Tomcat | the manifest of Tomcat's own jars (`lib/catalina.jar` and the others) | `Bitnami` (`tomcat`) |
| Go | the module list that the Go toolchain embeds in every compiled program (Go 1.18 and later), and the Go version itself as `stdlib` | `Go` |
| Ruby | `specifications/*.gemspec` | `RubyGems` |
| PHP | `vendor/composer/installed.json` | `Packagist` |
| .NET | `*.deps.json` next to an application | `NuGet` |

The release of a system comes from `/etc/os-release` (or `/usr/lib/os-release`).
For system packages, cargopeek asks about the **source package** and its
version, which is how the distributions publish their advisories: `libssl3` and
`openssl` are one component, `openssl`. The packages it comes from are shown next
to it. rpm systems follow the convention each distribution uses in OSV: AlmaLinux
and Rocky Linux are asked about the binary package and its `epoch:version-release`,
Azure Linux about the source package and a version without the epoch and the
dist tag (`.azl3`, `.cm2`).

**Apache Tomcat** needs its own rule. Its jars carry no Maven descriptor and no
version in their name (`catalina.jar`), but each one has a manifest that says
`Apache Tomcat` and the release. cargopeek reads it and lists one package for the
whole installation, `org.apache.tomcat:tomcat`, however many jars it has. OSV
publishes the advisories of recent Tomcat releases under the name `tomcat` of
the `Bitnami` ecosystem, written for the upstream version numbers, so that is
what it is checked against.

OSV can be days behind the Tomcat project: the project publishes a CVE the day it
is made public, and OSV had the ones of November 2026 eight days later. So the
release is also checked against the **project's own list of vulnerabilities**, the
one behind the "Apache Tomcat 10.x vulnerabilities" page of its site, which
cargopeek reads from the project's public repository on GitHub. Each entry says
which releases it affects and which release fixes it. A CVE that both OSV and
the list know is one row, with the worse of the two ratings. The rating of a
row that comes only from the list is the Tomcat team's own word: Critical, High
(the team writes "Important"), Medium (the team writes "Moderate") or Low.

A Tomcat that is embedded in an application (`tomcat-embed-core`, also inside a
fat JAR) has the same manifest and is checked the same way. A Tomcat installed
with the system's package manager is not read this way: the distribution lists it
and fixes it under its own version numbers.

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
- **A vulnerability that OSV does not have.** cargopeek asks OSV, and for Apache
  Tomcat also the project's own list. For any other software a CVE that a tracker
  such as OpenCVE already lists can be missing from OSV for days or for good, and
  then it is not shown whatever the version is. The page of the vulnerability at
  [osv.dev](https://osv.dev) tells whether OSV knows it.
- **Java archives without a Maven descriptor.** Maven writes `pom.properties`
  into every archive it builds; Gradle and Ant builds do not, so the group of
  such a library is not in the file, and OSV needs it. cargopeek reads the
  artifact and the version out of the file name (`guava-31.1-jre.jar`) and, for
  the well-known libraries (Spring, Jackson, Log4j, Guava, Netty, Tomcat and a
  few hundred more), takes the group that is usually published for that artifact.
  Those are checked and marked **Matched by file name**, because it is a guess:
  another project could publish the same name and version under another group,
  so check that it is the library you expect. A library whose group is not known
  is listed in the [Packages tab](packages.md) as **Group unknown** and is not
  checked; the line above the list counts them. A name with no version
  (`app.jar`) gives nothing to list. An application (a fat JAR, a WAR) is not
  named by its own file, only the libraries inside it are, and the jars in
  `/usr/share/java` are left to the system's package manager.
- **Go programs built before Go 1.18** or stripped of their build information,
  and Rust binaries.
- Software that was copied into the image without a package manager and carries
  no descriptor of the kinds above.

An image that has none of the supported sources shows no vulnerabilities, which
means "none found among what was read", not "safe". The line above the list says
how many components were checked.

## The list

Most severe first, then the newest CVE. Each row has:

- **The severity**, when an advisory gives one (see [Severity](#severity)).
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

Use the filter to search by CVE, package or title, **Only with a fix** to hide
what cannot be fixed by upgrading, the severity chips (see below) and the chips
(**Debian**, **Java**, **npm** and so on, shown when the image has more than one
kind) to narrow the list to one kind of package.

### Severity

Each vulnerability is **Critical**, **High**, **Medium**, **Low** or **Unrated**.
cargopeek does not rate anything itself: it reads what the advisories say.

- A **CVSS vector** (`CVSS:3.1/AV:N/...`, the form GitHub and Ubuntu advisories use)
  is turned into its base score by the formulas the standard publishes (CVSS 3.0,
  3.1 and 2.0), and the score into a level: 9.0 and above is critical, 7.0 high,
  4.0 medium, and anything above zero is low. CVSS 2.0 has no critical band. Rest
  the pointer on the label to see the score and where it comes from.
- A **plain word** in the record, such as GitHub's `MODERATE`, Ubuntu's priority or
  Debian's urgency, sets the level directly (`important` counts as high,
  `moderate` as medium, `negligible` and `unimportant` as low).
- A record can say it in more than one way, and several records can describe the
  same CVE (a distribution advisory and a GitHub one). The **worst** of them counts:
  a vulnerability that one source rates critical is shown as critical.
- CVSS 4.0 vectors are not computed. A record that has only a 4.0 vector is rated
  through its other fields, or left **Unrated**.

Many records, above all those of the Debian and Alpine security trackers, carry no
rating. They are shown as **Unrated** and never given a level: *unrated* means the
advisories do not say, not that it is harmless. When no vulnerability of the image
is rated, the severity chips are not shown and a line says why.

The chips filter by level, with a count on each, and combine with the other
filters. The Component view puts the component with the worst vulnerability first,
and the [Overview](overview.md) and the
[comparison of two tags](compare-tags.md#vulnerabilities) use the same levels (the
comparison names the worst new vulnerability).

A severity is the one of the advisory in general, not an assessment of your image:
whether it can be reached depends on how the software is used.

### Views

**Group by** changes how the same findings are arranged:

| View | One entry per | What it answers |
| --- | --- | --- |
| **Vulnerability** | CVE and component | The whole image at a glance, newest CVE first. |
| **Component** | Component with vulnerabilities | How exposed is this package, and what single upgrade settles it. |
| **Step** | Step whose layer introduces a vulnerable component | Which build step to change. |
| **Image** | Image of the chain: each base image, then this one | Does a rebuild settle it, or do I have to change my Dockerfile. |

In the **Component** view, the most affected components come first. Each shows
how many vulnerabilities it has and, when fixes exist, **Upgrade to X fixes all**
or **fixes N of M**: the highest of the fixed versions, which also includes the
lower ones. Click a component to list its CVEs. Tick **Components without
vulnerabilities** to include the ones that came out clean, so a package you look
for is there either way.

In the **Step** view, steps are in build order, with their instruction and a
**Browse files** button. Click a layer to list the vulnerabilities it brings in
and the component each belongs to.

In the **Image** view, the entries are in build order: the base images first, and
**this image** last. Each shows how many components were checked, the worst
severity, how many vulnerabilities there are and whether they have a fix. A base
image with no vulnerabilities is listed as clean, so you can see that all of them
are yours. Click one to list its vulnerabilities, with a note on what to do about
them.

![The Vulnerabilities tab grouped by image](../assets/screenshots/vulnerabilities-image-light.png#only-light)
![The Vulnerabilities tab grouped by image](../assets/screenshots/vulnerabilities-image-dark.png#only-dark)

Typing in the filter opens every group, so a match is never hidden in a closed
one.

### Base image or this image

A vulnerability in a **base image** came with the image your Dockerfile starts
from (`FROM`), not from anything you wrote. Rebuilding on a newer version of that
base image, for example with `docker build --pull`, brings the packages its
maintainers have already fixed. What has no fix yet has to wait for them. A
vulnerability of **this image** comes from your own steps: you fix it in your
Dockerfile, by installing the version that has the fix.

Once the base images are known, a line above the list counts both and says how
many of the base image ones have a fix, which is the most a rebuild can settle.
Every vulnerability, component and step also carries a **base image** or
**this image** label, in every view. The label comes from the same lookup as the
[Layers tab](layers.md#base-images), so it has the same limit: cargopeek knows the
common base images (Debian, Ubuntu, Alpine, the language and database images,
Microsoft's and a few others) and the one an image names in its
`org.opencontainers.image.base.name` label. A layer it cannot place counts as
**this image**, even if it came from an internal base image it does not know, and
the label says so when you hover over it. While the lookup runs the tab says
"Looking for base images..."; when nothing is found, or the instance turned the
lookup off (`CARGOPEEK_DISABLE_BASES`), there are no labels and no Image view.

### What "introduces" means

A vulnerability is attributed to the first layer where the installed version of
the component appears. That is the layer to change to get rid of it: a base image
layer if the package comes with the base, a later `RUN apt-get install` if you
added it. A package that you upgrade in a later step counts as yours from then on,
because the version that is installed is the one that step wrote. It says nothing about when the CVE was published or found. It also
reflects the final image only: a vulnerable version that a later layer replaced
or removed is not listed.

## Privacy

- Package **names and versions** are sent to `https://api.osv.dev`, from your
  browser, in a request to its public API. Their privacy policy applies to
  that request.
- When the image has an Apache Tomcat, the page also reads one file from
  `https://raw.githubusercontent.com` (the Tomcat project's list for its branch,
  for example `security-10.xml`). The address names the branch and nothing else: no
  version, no package, no image. The request carries no cookie and no referrer.
- The image name, the registry and the files are **not** sent. An internal image
  reveals its package list, which for a system image is its distribution and its
  software, so think before scanning images of a private registry on a network
  that must not talk to the Internet.
- The scan needs the browser to reach `api.osv.dev`. On a closed network it
  fails with a clear message and the other tabs keep working. If only
  `raw.githubusercontent.com` is out of reach, the scan still answers from OSV and a
  note says that the newest Tomcat vulnerabilities may be missing. An instance on a
  closed network can turn it off with `CARGOPEEK_DISABLE_VULNS`.
- For an image from a private host of a self-hosted instance, or one read with an
  account, the scan only starts when you press the button, so a private package list
  never leaves unasked.

On the tag comparison page, the same scan runs on both tags and the
[Vulnerabilities tab of the comparison](compare-tags.md#vulnerabilities) shows
which vulnerabilities are new, fixed or unchanged.
