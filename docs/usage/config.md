# Config

The Config tab shows the runtime configuration stored in the image. It needs
only the image config, which is a few kilobytes, so it opens immediately and
downloads no layers.

![The Config tab](../assets/screenshots/config-light.png#only-light)
![The Config tab](../assets/screenshots/config-dark.png#only-dark)

!!! example "In practice"
    You want to run the image with your own command. Look at **Entrypoint** and
    **Command**: if the entrypoint is `["nginx"]` and the command is
    `["-g", "daemon off;"]`, then `docker run image -g "daemon off;"` is what
    runs by default, and anything you put after the image name replaces the
    command but not the entrypoint.

| Field | What it is |
| --- | --- |
| Entrypoint | The executable that runs when the container starts, as a JSON array. |
| Command | The default arguments, or the command when there is no entrypoint. |
| Working directory | Where the process starts. `/` when the image does not set one. |
| User | The user the container runs as. "root (not set)" means the image does not change it, and `0` is root too. |
| Stop signal | The signal sent to stop the container (`STOPSIGNAL`). Shown only when the image sets one. |
| Healthcheck | The command the container runs to say it is healthy, with its interval, timeout, start period and retries. `Disabled` for `HEALTHCHECK NONE`. Shown only when the image has one. |
| Shell | The shell that `RUN`, `CMD` and `ENTRYPOINT` use in shell form (`SHELL`). Shown only when the image sets one. |
| ONBUILD | Instructions that run when another image is built `FROM` this one. Shown only when the image has any. |
| Exposed ports | Ports the image declares with `EXPOSE`. Declared, not published. |
| Volumes | Paths declared with `VOLUME`. |
| Environment | How many variables the image sets, with a button to the [Environment tab](environment.md), which lists them with the step that set each one. |
| Labels | Image labels, in `key=value` form. OCI labels such as `org.opencontainers.image.source` usually tell you where an image is built from. |


The User field shows the `User` value as written, which can be a name, an id or
`user:group`. To see what a name maps to, open `/etc/passwd` in the
[Files tab](files.md#previewing-a-file).
