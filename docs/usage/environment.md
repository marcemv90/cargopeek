# Environment

The Environment tab lists the environment variables an image sets, which build
step set each one, and how a variable changed along the way. It answers "what
does this image run with, and where does that value come from?".

![The Environment tab](../assets/screenshots/environment-light.png#only-light)
![The Environment tab](../assets/screenshots/environment-dark.png#only-dark)

!!! example "In practice"
    The image sets `JAVA_OPTS`, and the app does not use the memory you expected.
    Open the Environment tab, find `JAVA_OPTS` and open the row: it shows the step
    that set `-Xmx512m`, and the later step that replaced it with another value.
    Now you know which line of the Dockerfile to change.

It needs only the image config, a few kilobytes, so it opens immediately and
downloads no layers.

## The list

Each row is one variable, sorted by name:

| Part | Meaning |
| --- | --- |
| Name and value | The value the image ends up with, in full. |
| `step N` | The step that last set it, numbered as in the [Layers tab](layers.md). |
| `default` | No `ENV` step sets it. It comes from the base image or from the builder, for example the `PATH` of a base image whose history is not recorded. |
| `N changes` | More than one `ENV` step sets this variable. |
| `possible secret` | The [Secrets tab](secrets.md) reports this value: the name looks like a credential (`PASSWORD`, `TOKEN`, `API_KEY`, `SECRET` and similar), the value has the format of a known token, or it holds a setting such as `-Dapp.password=...`. It is a guess, and it is the same verdict as in the Secrets tab. |

Type in **Find a variable** to filter by name or value. The copy button on a row
copies `NAME=value`.

A variable marked `possible secret` shows `********` instead of its value, in the
list and in its history, until you press the eye button on its row. Copying it
copies the real value. This is the same masking the [Secrets tab](secrets.md) uses,
so a screen that is shared by chance does not carry a token.

!!! warning "Values are shown in full"
    Anything set with `ENV` is part of the image and visible to everybody who can
    pull it, in every layer, even if a later step overrides it. cargopeek only
    makes that visible: a password in this list means the image leaks it.

## How a variable evolved

Open a row to see every step that set the variable, oldest first, each with the
value it gave:

![Choosing a step](../assets/screenshots/environment-step-light.png#only-light)
![Choosing a step](../assets/screenshots/environment-step-dark.png#only-dark)

- `added` is the first step that sets it, `modified` is a later step that changes
  the value.
- For a list such as `PATH`, the row also shows which entries the step added or
  removed, so `ENV PATH=/opt/app/bin:$PATH` reads as `+ /opt/app/bin`.

## As of a step

**As of** shows the environment as it was after any `ENV` step, so you can see
what a given layer of the build ran with. The variables that the chosen step sets
are highlighted. The first entry, **End of the build**, is the image default.

## How values are worked out

The image config holds the final environment, and the history holds each `ENV`
instruction as text. cargopeek replays the instructions in order and expands
`$NAME`, `${NAME}`, `${NAME:-default}` and `${NAME:+alternative}` with the
variables set before that instruction, the way the builder does. BuildKit records
`ENV PATH=$PATH:/x` as written, older builders record it already expanded, and
both end up with the same list here.

The final value is always the one in the image config. If reading the history
falls short, for example because a value came from a build argument, the last
step still shows the real final value.

!!! note "Limits"
    Only `ENV` steps are tracked. `ARG` values, variables that a `RUN` step
    exports for itself and anything a base image sets without recording it do not
    appear as steps. Images built without history, or with the history stripped,
    list the final variables as `default`.

The list is the same as the **Environment** row of the [Config tab](config.md),
with the history added.
