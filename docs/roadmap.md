# Roadmap

What is planned, in rough order.

## Vulnerabilities

The [first version](usage/vulnerabilities.md) lists the CVEs of the Debian,
Ubuntu, Alpine, Python and npm packages of an image, with the version that fixes
each one. What comes next:

- **More package sources:** `rpm` (including the SQLite database), Java archives
  (including JARs nested in WAR and EAR files), Go and Rust binaries.
- **Severity,** and **filters** by severity, by layer and by package type.
- **Where it came from.** A vulnerability is introduced by the first layer that
  carries the affected version, and is marked resolved if a later layer upgrades
  or removes the package.
- **A way to turn it off,** or to point it at another OSV server, for a
  self-hosted instance in a closed network.

## More views

- A **dependencies** tab.
- **Comparing tags** of the same repository.
- **Wasted space:** files that a later layer rewrites or deletes but that still
  weigh in the image.

## Local images

Open a `docker save` tar file from disk, in the browser, with no gateway. Useful
for images that are not in any registry yet.

## Later

- **Grouping layers by base image.** It needs an index of official images.
