# Private images

Some images are not served to anyone: a private repository on Docker Hub or GHCR,
a registry inside a company. When cargopeek meets one it asks you to sign in
instead of showing only an error.

!!! example "In practice"
    You type `ghcr.io/my-company/billing:2.3`, a private image. The page says that
    the registry asks for a login and shows a form. You create a read-only access
    token in GitHub, type your GitHub username and paste the token as the
    password, and press **Sign in**. The image opens. When you close the tab, the
    token is forgotten.

## Signing in

Open the image. When the registry answers that it needs a login, the box under
the search shows what it said and a **Sign in** form for that registry:

- **Username and password.** Many registries want an access token in place of the
  account password (Docker Hub, GHCR, GitLab, Harbor robot accounts): create one
  with read access and use it as the password.
- **Token.** A bearer token you already have, with no username.

![The sign-in form under an error](../assets/screenshots/sign-in-light.png#only-light)
![The sign-in form under an error](../assets/screenshots/sign-in-dark.png#only-dark)

Press **Sign in** and the image loads. The title of the page then says
**Signed in as** your username (or **Signed in with a token**) with a **Forget**
button. The same form appears on the tag comparison.

If the registry does not accept what you typed, the page says so and shows the
form again, with nobody signed in. Common causes: a password where the registry
wants a token, a token without the read permission, an account that cannot read
that repository.

## What happens to the account

It is used for the time needed to read the image, and kept nowhere:

- **It lives in the memory of the page.** Not in `localStorage`, `sessionStorage`,
  IndexedDB or a cookie; not in the address, the history of the browser or the
  list of recent images. cargopeek itself never writes it down.
- **It is forgotten** when you reload or close the page, when you press
  **Forget**, after 15 minutes in which nothing used it, and when the registry
  stops accepting it. Reading the layers, opening a file and listing tags count as
  use, because they ask the registry again.
- **It is sent with each request to the registry it is for**, through the server
  that runs cargopeek, in a header of that request. The server passes it to the
  registry, uses it for that one request and forgets it. It is never sent to any
  other registry, and a layer that the registry hands to another host (object
  storage) is read without it.
- **What you read is not kept either.** While you are signed in, the image is not
  added to **Recent**, the layers are not cached in the browser, and the server
  tells the browser and any cache in between not to store the answers. The
  [vulnerability scan](vulnerabilities.md) does not start by itself for an image
  opened this way: it waits for you, because it sends package names to a third
  party.

**Forget** removes the account, and what the page had kept in memory for it. It
does not take back what is already on the screen: reload the page for that.

!!! warning "The password goes through the server"
    The server that runs cargopeek receives the account in each request, as every
    page that asks for a password does. On your own instance that is your
    network. On an instance run by someone else, they can see it: use a token
    limited to what you want to read, and revoke it afterwards. A browser may
    still offer to save a password typed in any form; say no, or use a token.

## When the form is not there

- **Sign-in turned off.** Whoever runs the instance can turn signing in from the
  page off (`CARGOPEEK_DISABLE_LOGIN`). The page then says so. The instance can
  still have its own account for a registry: see
  [Private registries](../self-hosting/private-registries.md).
- **The registry is on a private network.** The instance has to be allowed to
  reach it (`CARGOPEEK_PRIVATE_HOSTS`); signing in does not change that.
- **The registry signs in at another site.** A password is sent only to the
  registry itself and to the token services cargopeek knows (Docker Hub and
  GitLab). For any other registry that uses a separate service, use a token.

See [Troubleshooting](../troubleshooting.md) for the messages.
