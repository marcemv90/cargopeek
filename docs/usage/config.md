# Config

The Config tab shows the runtime configuration stored in the image. It needs
only the image config, which is a few kilobytes, so it opens immediately and
downloads no layers.

![The Config tab](../assets/screenshots/config-light.png#only-light)
![The Config tab](../assets/screenshots/config-dark.png#only-dark)

| Field | What it is |
| --- | --- |
| Entrypoint | The executable that runs when the container starts, as a JSON array. |
| Command | The default arguments, or the command when there is no entrypoint. |
| Working directory | Where the process starts. `/` when the image does not set one. |
| User | The user the container runs as. "root (not set)" means the image does not change it. |
| Exposed ports | Ports the image declares with `EXPOSE`. Declared, not published. |
| Volumes | Paths declared with `VOLUME`. |
| Environment | Variables set with `ENV`, in `NAME=value` form. The [Environment tab](environment.md) shows the same list with the step that set each one. |
| Labels | Image labels, in `key=value` form. OCI labels such as `org.opencontainers.image.source` usually tell you where an image is built from. |

!!! warning "Environment values are shown in full"
    Anything set with `ENV` is part of the image and visible to everybody who can
    pull it. cargopeek only makes that visible: if you find a token here, the
    image leaks it.

The User field shows the `User` value as written, which can be a name, an id or
`user:group`. To see what a name maps to, open `/etc/passwd` in the
[Files tab](files.md#previewing-a-file).
