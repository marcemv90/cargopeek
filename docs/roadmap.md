# Roadmap

What is planned, in rough order. None of this exists yet.

## Vulnerabilities

The next big feature. Read the packages installed in each layer, ask a
vulnerability database which of them are affected, and show it per layer.

- **Package inventory** per layer: `dpkg`, `apk`, `rpm` (including the SQLite
  database), Python, Node and Java archives, including JARs nested in WAR and
  EAR files.
- **Lookup** against [OSV.dev](https://osv.dev) in batches. Whether the browser
  can call it directly or the gateway has to is still to be checked.
- **Filters** by severity, by whether a fix exists, by layer and by package
  type.
- **Where it came from.** A vulnerability is introduced by the first layer that
  carries the affected version, and is marked resolved if a later layer upgrades
  or removes the package.

For a self-hosted instance in a closed network, the lookup needs a way to reach a
vulnerability database, which will be part of the design.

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
