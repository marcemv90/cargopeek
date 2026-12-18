# Secrets

The Secrets tab lists credentials that an image carries and that anybody who can
pull it can read: a token in an environment variable, a password typed in a
`RUN` command, a private key left in a home directory, a `password=` line in a
configuration file. It answers "what would leak if this image were public?".

![The Secrets tab](../assets/screenshots/secrets-light.png#only-light)
![The Secrets tab](../assets/screenshots/secrets-dark.png#only-dark)

!!! example "In practice"
    A `RUN` step in the Dockerfile reads `curl -u admin:S3cret ...` to download
    something from an internal server. The Secrets tab lists it under **Build
    step** as a high-severity finding, with the password replaced by `****`. The
    fix is to pass the password as a build secret, not on the command line, and
    to change the password, because the old one is in the image history.

!!! note "It is a heuristic"
    cargopeek recognises known token formats, private keys and settings whose
    name says password or secret. It misses what it does not know, and it can
    flag something harmless. A finding says "look here", not "this credential
    works". An empty list is not proof that the image is clean.

## Where it looks

| Source | What is read | Layers needed |
| --- | --- | --- |
| **Environment** | Every `ENV` step in the history, and the variables of the image config. | No |
| **Build history** | The command of every step: build arguments, `ARG` defaults, and passwords or tokens typed in a `RUN`. | No |
| **Files** | The text files of every layer, and the names of files that are secret by what they are. | Yes, all of them |

The environment and the build history come from the image config, so they show at
once. The files need every layer, like the [Files tab](files.md): the tab loads
them the first time you open it (asking first when they are very large), shares
them with the other tabs, and adds its findings to the list as soon as they are
read. Nothing is downloaded twice, and layers are cached in the browser.

## Reading a finding

Each row has a severity, what was found, where, and a masked sample of the line:

- **Severity.** *Critical* is a credential with a known format that works as it
  is, such as a private key or a vendor token. *High* is a password or secret in
  a setting, a URL or a command, or a file that holds credentials. *Medium* is
  something that is often, but not always, sensitive: a JSON Web Token, an AWS
  access key id (useless without its secret), a Google API key, a shell history,
  a key store. *Low* is the same kind of finding under a path that looks like a
  test, an example or documentation (`test/`, `examples/`, `*.sample`, the
  `snakeoil` key of Debian's `ssl-cert`), and is marked *Test or example*.
- **Where.** Two columns, the same on every row. At the left, what it is: the
  name of a variable, *Build step* for a command, or the path and line of a file.
  At the right, the step: *set in* for a variable (just the number and the kind
  of instruction, since the sample already says what it holds), *run in* for a
  command and *written in* for the step that wrote a file. A step with an
  instruction is a button that opens the files of its layer.
- **The sample.** The line around the secret, with the secret replaced by `****`.
  Tokens with a fixed prefix keep it (`ghp_****`), so you can tell what kind they
  are. The value itself is never shown, and never stored in the browser cache.
- **Still there?** A secret that a later step deletes or replaces is still in the
  layer that wrote it, and anyone who pulls the image gets every layer. Those
  findings say *Replaced by a later step*, *Rewritten by a later layer* or
  *Deleted by a later layer*. Tick **Only what is in the final image** to hide
  them.

On a file finding, **View file** opens the file as it was in that layer, in full
(it is the only place that shows the value, because you asked for the file), with
the line that holds the secret marked and scrolled into view, so there is nothing
to search for. The marks are the ones of any [file preview](files.md#previewing-a-file):
click another line number to mark it instead, or **Clear** to remove them.
**History** follows the path through the layers, with a diff of every version.
The open file is in the address of the page (layer, path and line), so the back
button closes it and a link to it opens the same file with the same line marked.

Use the severity chips, the **Source** menu and the filter box to narrow the list.
The counter on the tab shows the total once every layer is read.

## What it recognises

**Tokens and keys** with a distinctive format: private keys (PEM and OpenSSH, with a
body: a header quoted in a manual does not count), AWS access keys and secret
keys, GitHub and GitLab tokens, Slack tokens and webhooks, Stripe live keys, npm
and PyPI tokens, SendGrid, OpenAI, Anthropic, Hugging Face, Docker Hub and
DigitalOcean tokens, Azure storage keys, Google API keys, and JSON Web Tokens.

**Credentials in text:** a password in a URL
(`postgres://app:****@db`), an `Authorization: Bearer` header with a real token,
the token of an `.npmrc` and the `auth` of a Docker `config.json`. Password hashes
(`/etc/shadow`, `.htpasswd`) are not reported: a hash is not a credential anybody
can use as it is.

**Settings** whose name says password, secret, token, key or credentials, in
configuration files: `.properties`, `.env`, `.ini`, `.conf`, YAML, JSON, XML,
TOML, shell and PowerShell scripts, Terraform, Gradle and everything under
`/etc`. Names are read the way people write them (`spring.datasource.password`,
`clientSecret`, `DB_PASS`). It ignores empty values, templates and references
(`${DB_PASSWORD}`, `{{ .Values.pass }}`, `$1`), placeholders (`changeme`, `xxxx`),
paths and file names, comments, and names that describe a password instead of
being one (`password_file`, `token_ttl`, `password_policy`). In shell scripts, the
error message of `${DB_PASSWORD:?Need to set DB_PASSWORD}` is not taken for a password.

**Commands:** `--password`, `--token` and similar flags, `curl -u user:pass`,
`echo user:pass | chpasswd`, `sshpass -p`, `htpasswd -b`, build arguments and
`ARG` defaults with a secret-looking name, and any of the tokens above.

**Files that are secret by name,** reported when nothing inside them matched:
`id_rsa` and the other SSH keys, `ssh_host_*_key`, `.netrc`, `.pgpass`,
`.git-credentials`, `.aws/credentials`, `.kube/config`, `.env` and `.env.*`
(not `.env.example`), Terraform state, key stores (`.pfx`, `.p12`, `.jks`,
`.keystore`, `.kdbx`, `.ppk`) and shell histories.

## What it skips

- What the distribution installs and what package managers keep:
  `/usr/share`, `/usr/lib`, `/usr/bin`, `/var/lib/dpkg`, `/var/cache`,
  `node_modules`, `site-packages`, `.m2/repository` and similar. A secret there is
  a vendor file, not a mistake in the image, and these directories hold most of
  the bytes of a layer.
- `nsswitch.conf` and `openssl.cnf`, which every distribution ships with sample
  settings that look like passwords.
- Binary files, files larger than 256 KB and files shorter than 8 bytes.
- Settings in source code. In a `.py` or `.js` file `password = x` is a variable,
  so only the token formats are looked for there.
- More than 20 findings in one file and 2,000 in one layer.

!!! warning "What it cannot see"
    Secrets inside archives (`.jar`, `.zip`, `.tar.gz`), databases and compiled
    binaries, values that are encrypted or encoded in a way it does not know,
    credentials split over several lines, and anything under a skipped path. A
    password kept under a name that does not say so (`x=Sup3rS3cret`) is not found. For a thorough audit use a dedicated scanner as well.

## Privacy

The scan runs in your browser. Unlike the [Vulnerabilities tab](vulnerabilities.md),
it sends nothing anywhere: not the findings, not the files. The layers are read
the way the Files tab reads them, through the gateway when the registry does not
allow direct downloads.

The browser cache keeps, for each layer, the findings with their masked sample and
never the value. Layers cached by an older version of cargopeek are read again
the first time, so they are scanned too.

If you find a real secret in an image you do not own, tell its owner: it is
exposed to everybody who can pull it, and deleting the image tag does not
revoke the credential.
