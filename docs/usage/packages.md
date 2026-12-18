# Packages

The Packages tab lists everything the package managers installed in the image:
name, version, type, installed size, license and the layer that brought each
package in. It answers "what is in this image?", and it is the list the
[vulnerability scan](vulnerabilities.md) and the
[tag comparison](compare-tags.md#packages) work from.

It needs every layer of the selected platform, like the [Files tab](files.md),
and asks before downloading a large image. Layers already read by another tab are
not downloaded again.

![The Packages tab](../assets/screenshots/packages-light.png#only-light)
![The Packages tab](../assets/screenshots/packages-dark.png#only-dark)

!!! example "In practice"
    You are asked for the licenses of everything in an image. Open the Packages
    tab, filter by the type you care about, and read the **License** column, or
    press **Download SBOM** and hand over the file. To find what makes an image
    heavy, choose **Largest first** in the sort menu: the largest installed
    packages come first.

## What is read

| Type | Files read in the layers | What each row has |
| --- | --- | --- |
| deb | `var/lib/dpkg/status`, `var/lib/dpkg/status.d/*` | version, architecture, installed size, source package |
| apk | `lib/apk/db/installed` | version, architecture, installed size, license, source package |
| rpm | `var/lib/rpm/rpmdb.sqlite`, `usr/lib/sysimage/rpm/rpmdb.sqlite`, and the Berkeley DB `Packages` file of older systems | `[epoch:]version-release`, architecture, installed size, license, source package |
| Python | `*.dist-info` and `*.egg-info` folders | version |
| Node.js | `package.json` of every folder in `node_modules` | version, license |
| Java | `META-INF/maven/*/*/pom.properties` inside JAR, WAR, EAR, HPI and similar archives, including archives nested in archives (a WAR holding `WEB-INF/lib/*.jar`) | group and artifact, version |
| Apache Tomcat | the manifest of Tomcat's own jars (`lib/*.jar`, `bin/*.jar`, or a `tomcat-embed-*` jar) | one package, `org.apache.tomcat:tomcat`, and its release |
| Go | the module list embedded in a compiled Go program (Go 1.18 and later) | module path, version |
| Ruby | `specifications/*.gemspec` | version |
| PHP | `vendor/composer/installed.json` | version |
| .NET | `*.deps.json` next to an application | version |

The package lists follow the layers: a later layer that writes the same file
replaces the list of the layer below, and a deleted file or directory removes
it. So the tab shows the **final** filesystem of the image, not every package any
layer ever carried.

### rpm

The rpm database holds one binary header per package. cargopeek reads them in the
browser, with no rpm tools:

- **SQLite** (`rpmdb.sqlite`, the default of Fedora 33 and later, RHEL 9, Rocky,
  Alma, Azure Linux). A small SQLite reader written for this, because the page's
  content security policy does not allow WebAssembly. Only the table of package
  headers is read; a database in WAL mode keeps recent changes in a separate file
  that is ignored.
- **Berkeley DB** (`Packages`, RHEL 8 and earlier, Amazon Linux 2, CentOS 7).
- **NDB** (`Packages.db`, SUSE and openSUSE) is **not supported yet**. The tab
  says so and the packages of that database are missing from the list.

The `gpg-pubkey` entries that rpm keeps next to the packages are not packages and
are left out.

## The list

Each row is a package, sorted by name. **Version** is the version as the package
manager writes it, so an rpm shows its epoch and release. **Step** is the first
step whose layer carries that exact version, numbered as in the
[Layers tab](layers.md); click it to open the files that layer changes. A package
is one row per name, version and architecture: `libc6` for two architectures is
two rows, and an npm package of the same version in two folders is one.

- **Filter** searches by name, license or the file that lists the package.
- The **type** chips narrow the list to one package manager.
- **Step** shows only the packages that one step's layer brings in, which is what
  that Dockerfile step installed.
- **Sort** by name, by installed size (largest first) or by step.

Sizes are what each package says it occupies once installed. They are added up
at the top, and they are not the compressed size of the layers.

## Software bill of materials

**Download SBOM** saves every package as a [CycloneDX](https://cyclonedx.org/)
1.5 JSON file, built in the browser (nothing is sent anywhere):

- One **component** per package, as a `library`, with its package URL
  (`pkg:deb/debian/libc6@2.36-9?arch=amd64&distro=debian-12`, `pkg:apk/alpine/...`,
  `pkg:rpm/rocky/...`, `pkg:pypi/...`, `pkg:npm/%40scope/name@1.0.0`,
  `pkg:maven/group/artifact@1.0`, `pkg:golang/...`, `pkg:gem/...`,
  `pkg:composer/...`, `pkg:nuget/...`), its
  version, license (as the name the package gives, which is not always an SPDX id)
  and the file that lists it as evidence.
- Properties with the **layer** that brought the package in, its installed size
  and its source package and version.
- The operating system as a component of type `operating-system`, and the image
  (name, digest, platform and layer digests) as the subject of the document.
- The composition is marked **incomplete**: it lists what the package managers
  installed, not software that was copied into the image.

The file has no serial number and no author, only the time it was made. It
validates against the official CycloneDX 1.5 schema.

## Limits

- Software that was copied into the image without a package manager (a binary
  from `curl`) is not in the list, unless it is one of the kinds above.
- A Java archive is listed through the Maven descriptor it carries. Gradle and
  Ant builds write none, so such a library is named by its file name instead:
  with the group usually published for that artifact, marked **Matched by file
  name** (a guess), or with no group, marked **Group unknown**. The SBOM gives
  neither a Package URL, and says how they were found. A file name with no
  version (`app.jar`) cannot be listed: the tab says how many there are.
  Archives are read up to 128 MB each, nested up to three levels.
- Apache Tomcat has no Maven descriptor and no version in its jar names, so it is
  read from the manifest of its jars: all of them give one row, the installation,
  and the layer that first carries that release. A Tomcat installed by the
  system's package manager is listed by that manager instead.
- A Go program built before Go 1.18, or with its build information stripped, is
  not identified.
- The license is a name the package gives, not an SPDX expression checked
  against anything.
