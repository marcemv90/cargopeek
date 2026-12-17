# Compare tags

A new tag of an image can stop working with your compose file or your Kubernetes
manifests, and the release notes do not always say so: an environment variable
that held a password now holds the path of a file with it, the entrypoint script
reads other variables, the default command or the user changed. **Compare tags**
puts two tags of one repository side by side and lists exactly those things.

It does not compare the whole filesystem. Between two tags almost every library
and binary differs, and that says nothing. It looks at what decides how the
container starts and what it is told:

- how the image starts: entrypoint, command, user, working directory, ports,
  volumes, healthcheck, stop signal, `ONBUILD` and labels;
- the environment variables;
- the entrypoint and the scripts it runs, and the configuration files.

## Opening it

- Press **Compare with another tag** at the top of an image, and pick the tag.
- In the [Tags tab](tags.md), press **Compare** on any row.
- Or write the address: `#/compare?from=<image>&to=<image>`. Use **Change** to
  pick another tag on either side, and the arrows button to swap the two.

In the picker, you can type a tag that is not in the list, or a whole reference
(`other/repo:tag`) to compare two repositories that hold the same software.

Both sides use the same platform. On a multi-architecture image it is the one
you had open, or `linux/amd64`.

## What to check

The first box says in plain words what is most likely to need an edit on your
side, warnings first. Wherever there are two texts to compare, the change is
drawn under the message as a **diff**, in the same style as a file's: the
entrypoint and the command one argument per line (so you see which argument
changed), the user, a port, a volume, the healthcheck, and the environment
variables (`MYSQL_PASSWORD=...` against `MYSQL_PASSWORD_FILE=...`). A hint about
one file, such as a changed entrypoint script, has a **View changes** button that
opens that file's diff.

| Change | What it says |
| --- | --- |
| Entrypoint or command | That a compose `entrypoint` and `command`, or a Kubernetes `command` and `args`, may need an update. |
| User | The files and volumes the old user owned may not be readable by the new one. |
| A variable that was removed | The line that is gone. Set it yourself if something reads it. |
| A variable that became a file | `MYSQL_PASSWORD` to `MYSQL_PASSWORD_FILE`: the new one holds the path of a file with the value, so mount a secret or a file and set it. |
| A volume or port added or removed | What depended on the declaration. |
| The entrypoint script changed or was removed | Open its diff to see what it reads now. |
| A script lost its executable bit | Starting it directly fails with "permission denied". |
| A script was removed | Whatever calls it will fail. |

## Environment variables

Each variable that was added, removed or changed is a row, with its value on
each side. A `PATH` style list shows which entries came and went.

A variable that went away while another appeared is shown as **one renamed
row**, when they look like the same setting:

- one is the other with a `_FILE` suffix (`_FILE`, `__FILE` or `_FILE_PATH`):
  "now read from a file", or "now the value itself" the other way round;
- they have the same value, and a word of the name in common (or the value is
  long and the only one like it);
- their names share most of their words.

It is a guess, and says so ("probably renamed"). Names that look like
credentials carry a **possible secret** label, as in the
[Environment tab](environment.md).

## Scripts and configuration files

Once the layers are read, the last section lists the files that differ and
matter. Each one has a kind:

| Kind | What it is |
| --- | --- |
| Entrypoint | What the entrypoint and the command start (the paths they name, and the target of a link such as `/entrypoint.sh`), files called `entrypoint` or `docker-entrypoint*`, and what is in `docker-entrypoint.d/`. |
| Script | Shell scripts (`.sh`, `.bash`...), and executables that the image adds in `usr/local/bin`, `opt/*/bin`, the root and similar. |
| Configuration | Everything under `/etc` that is not a distribution file, and files like `.conf`, `.cnf`, `.ini`, `.toml`, `.properties`, `.env`, `.yaml`. JSON and XML only under `etc/`, a `config` or `conf` directory, or with a name such as `appsettings.json`. |

Everything else (libraries, binaries, package data, samples and tests, `node_modules`,
`site-packages`) is counted at the bottom: **N other files differ** and **List
them** shows them. Files over 256 kB are not compared.

Click a path to see how it differs: the headers (permissions, owner, size, link
target) and a line diff of the contents. For a script, the window also says
which **variables it now mentions and which it no longer mentions**, so a script
that started to read `MYSQL_PASSWORD_FILE` is seen at a glance.

### How a file counts as changed

Layers carry no content hashes, only tar headers. While cargopeek reads a layer
it keeps a short digest (96 bits of SHA-256) of the small files that may be
compared, which is enough to tell a rewritten file from an identical one without
reading the layer again. The digest is kept in the browser's index, next to the
file name; the content is not.

- A layer that **both tags have** holds the same file in both and is skipped.
- A file whose digest differs, or whose size differs, is **modified**.
- A rebuilt file with the same digest is not reported, whatever its date.
- A file that matters but was not hashed (an entrypoint with an ordinary name
  and no execute permission, say) and has the same size on both sides cannot be
  told apart. The page says how many.

## Download and cost

The comparison needs every layer of both images, because the filesystem of an
image is the result of applying all of its layers. cargopeek reads the layers of
the two tags **as one list in which a layer that both have appears once**, and
the layers are cached in your browser, so the base image is read once however
many tags you compare. The same 500 MB confirmation as in the
[Files tab](files.md) applies to what is left to read, and the progress card
shows above the page while it works.

The sections about how the image starts and the environment need no layers, and
are there at once.

## Limits

- Two tags are compared by their config and files, not by their build steps.
- Environment variables a script reads are found by name in the text (`$NAME`,
  `${NAME}`, a quoted `'NAME'` as in `file_env 'MYSQL_USER'`, `process.env.NAME`,
  `os.environ["NAME"]`, `getenv("NAME")`...). A shell variable that is not
  exported looks the same.
- What a script does is not run or analysed: the diff is the evidence.
