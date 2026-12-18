# Tags

The Tags tab lists the tags of the repository and lets you find the one you
want. Each tag is a link that opens that version of the image, and **Compare**
next to it [compares it](compare-tags.md) with the one you have open: how it
starts, its environment, its scripts and its configuration.

![The Tags tab](../assets/screenshots/tags-light.png#only-light)
![The Tags tab](../assets/screenshots/tags-dark.png#only-dark)

!!! example "In practice"
    You run `nginx:1.25-alpine` and want a newer tag of the same kind. Open the
    Tags tab, press the `alpine` chip, leave the order on **Newest version** and
    read the first rows. **Compare** on a row shows what that tag changes with
    respect to the one you have open.

## Loading

Registries return tags in pages. cargopeek requests them one after another and
shows how many it has so far. After **40 pages** it stops and offers **Load
more**, so a repository with a huge number of tags does not run away with your
browser.

## Sorting

| Order | Result |
| --- | --- |
| Newest version | `latest` first, then named tags (`stable`, `lts`), then versions from the highest to the lowest. `1.27` comes before `1.27.3`, because the rolling tag points at the releases below it. Plain versions come before variants such as `1.27-alpine`. |
| A to Z | Alphabetical, with numbers compared as numbers (`9` before `10`). |
| Z to A | The reverse. |

## Filtering

- **Filter tags** matches any part of the tag name.
- **Variant chips** appear when the tags share suffixes. `All` shows everything,
  `No variant` only tags without a suffix (`1.27.3` and not `1.27.3-alpine`), and each chip such as `alpine` or
  `bookworm` selects the tags that carry that word, with its count.
  Architecture words keep their digits (`arm64` stays `arm64`), and other words
  lose a trailing version (`alpine3.20` counts as `alpine`).

## Hash and signature tags

Some registries hold thousands of tags made by machines: commit ids such as
`amd64-3f9c...`, or cosign signatures, attestations and SBOMs stored as tags
(`sha256-....sig`). `gcr.io/distroless/static-debian12`, for example, has more
than 18,000 tags of which only a couple of dozen are real.

cargopeek hides them by default. When there are any, a checkbox **Show hash and
signature tags (N)** brings them back.

## Limits of what a registry tells us

The registry API lists tag names only: no dates and no sizes. For that reason
the sort is by version name, not by publication date. Registries that ignore
pagination (Google Container Registry returns every tag in one response) can
make this tab slow to open on very large repositories.
