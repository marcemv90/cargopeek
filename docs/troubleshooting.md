# Troubleshooting

Messages come from the gateway or from the registry. In a self-hosted instance,
the server log has one line per request with the same message, which is the
quickest place to look. See [Logs](self-hosting/docker.md#logs).

## Messages

| Message | Meaning and what to do |
| --- | --- |
| **Invalid image reference** | The name could not be understood or is not allowed. Check the spelling. Registry names must be dotted host names; for a single-word or IP registry on a private network, see [Private registries](self-hosting/private-registries.md). |
| **This image does not allow anonymous access** | The registry asked for credentials and this server has none for it. [Sign in](usage/private-images.md) in the form under the message, make the repository public, or, on a self-hosted instance, give the gateway an account: [Credentials](self-hosting/private-registries.md#credentials). |
| **The registry did not accept that username and password** | The account you typed in the form was refused. Check them, and use an access token in place of the password where the registry has them (Docker Hub, GHCR, GitLab). You are signed out, so type it again. |
| **The registry did not give that account access to this image** | The account is valid and cannot read this repository. Check the name and the permissions of the account. |
| **The registry asks for a kind of sign-in that these credentials do not fit** | Try a token if you typed a username and password, or the other way round. |
| **The registry signs in at a service on another host, and this server does not send a password there** | A typed password goes only to the registry itself and to the token services of Docker Hub and GitLab. Type a token instead, or ask whoever runs the instance to give the server an account with that host in `realms`. |
| **Signing in from the page is turned off on this server** | `CARGOPEEK_DISABLE_LOGIN` is set on this instance. |
| **The sign-in sent with the request is not valid** | The username, password or token has a line break, a colon in the username or a character a token does not have, or is too long. |
| **The credentials configured on this server do not give access to this image** | The gateway signed in, and the registry still refused: the account cannot read that repository (or it does not exist for that account). Check the permissions of the account. |
| **The registry rejected the credentials configured on this server** | The token service answered `401` or `403` to the account. The password or token is wrong or expired (a token from `aws ecr get-login-password` lasts twelve hours). The log of the server says which registry. |
| **The registry uses a token service that this server is not set up to send credentials to** | The registry sent the gateway to another host to get a token, and that host is not in `realms` for the account. The log names the host. See [Token services](self-hosting/private-registries.md#token-services-on-another-host). |
| **The credentials configured on this server do not fit what the registry asks for** | The registry asked for a kind of login that the account cannot answer, for example Basic with only a refresh token configured. |
| **Access denied by the registry** | The registry answered `403`. |
| **Image, tag or blob not found** | The registry has no such repository or tag. Check the tag with the Tags tab of a similar image, and the case: repository names are lower case. |
| **The registry rate limit was reached, try again later** | The registry answered `429`. Docker Hub limits anonymous pulls per address, and the address is the gateway's. Wait, or self-host to have your own. See [Registries and limits](concepts/registries.md#rate-limits). |
| **Registry answered NNN** | Any other status from the registry, shown as is. |
| **Registry resolves to a non-public address** | The registry name points at a private address. On a self-hosted instance, add it to `CARGOPEEK_PRIVATE_HOSTS`. The public deployment never allows this. |
| **Host not allowed** | Either the registry's host name looks private (`.local`, `.internal`, `.localhost`) or is malformed, or the instance has `CARGOPEEK_ALLOWED_HOSTS` and the page was opened under a name that is not in that list: open it by one of the listed names. |
| **Port not allowed** | A public registry on a port below 1024 other than 443. |
| **Only plain HTTPS URLs are allowed** | A registry, token service or redirect used `http://` or embedded credentials in the URL. For an internal registry without TLS, list it as `http://host:port`. |
| **The token service answered NNN**, **The token service sent something that is not JSON** or **The token service sent no token** | The registry sent the gateway to a service to get a token, and that service failed or answered something unexpected. Try again in a moment; if it persists, look at the log of the server, which names the registry. |
| **Invalid request** | The gateway was called with a request it does not understand. The page never does this, so it comes from another client or from a proxy that rewrote the address. |
| **Too many redirects** | The registry sent the gateway around in circles, or more than five hops. |
| **Upstream response too large** | A manifest, config or token response over 1 MB. |
| **Registry timed out** | No answer within 20 seconds. |
| **Could not reach the registry** | Connection refused, DNS failure or a TLS error. A self-hosted instance logs the cause. For a private certificate authority see [Private registries](self-hosting/private-registries.md#certificates-from-a-private-ca). |
| **Cross-site requests are not allowed** | Something other than the cargopeek page, such as another website, called the gateway from a browser. |
| **Search is turned off on this server** | The instance has `CARGOPEEK_DISABLE_SEARCH` set. |
| **The check for vulnerabilities is turned off on this server** | The instance has `CARGOPEEK_DISABLE_VULNS` set, so no package name is sent to OSV.dev. |
| **Base image detection is turned off on this server** | The instance has `CARGOPEEK_DISABLE_BASES` set. The Layers tab shows the flat list of steps and the Vulnerabilities tab has no Image view. Never shown to a visitor: the page just skips the lookup. |
| **Could not reach api.osv.dev** | The vulnerability scan could not connect to OSV.dev from the browser, after three tries. Check the connection, a firewall or proxy that blocks `api.osv.dev`, or a Content Security Policy added by a reverse proxy that does not allow `connect-src https:`. The other tabs are not affected. |
| **OSV answered NNN** | OSV.dev refused or failed. `429` and `5xx` are tried three times first. Try again later. |
| **OSV sent an unexpected answer** | The reply of OSV.dev did not have the expected shape, usually a captive portal or a proxy that rewrote it. |
| **Could not read the Apache Tomcat project's list of vulnerabilities** | The image has an Apache Tomcat and the page could not read the project's list from `raw.githubusercontent.com` (a firewall, a proxy, or GitHub down). The scan still answers from OSV, which can be days behind the project, so the newest Tomcat vulnerabilities may be missing. Reload to try again. |
| **OSV did not return the vulnerability records** | OSV listed vulnerabilities but none of their records could be read. Retry. |
| **The layer worker could not start** (or **Layer worker failed: ...**) | The browser could not load or start the script that reads layers. Every layer fails at once, before any byte arrives. The usual cause is a page left open while a new version was deployed: the script it asks for no longer exists, and a reload fixes it. If it persists, look in the browser's developer tools (Network tab) for the request to `assets/worker-...js`: a proxy, a content filter or an extension may be blocking it. |

## Problems without a message

**The Files tab stays on "Reading layers" for a long time.** Big layers take
time on a slow link, and Docker Hub and gcr.io layers go through the gateway.
The card shows speed and time left, and stays above every tab while the layers
download. If one layer fails, the tab shows its error and a **Retry** button; the
layers already read are kept.

**The Vulnerabilities tab finds nothing, or fewer than expected.** It only
checks what it can read from the layers: Debian, Ubuntu, Alpine, AlmaLinux,
Rocky Linux and Azure Linux system packages, and the libraries of Python, Node.js,
Java (through the Maven descriptor inside JAR, WAR and EAR files), Go, Ruby, PHP
and .NET applications. A Java archive built by Gradle or Ant has no descriptor,
so it is identified by its file name: checked with a **Matched by file name**
mark when the group is a well-known one, listed and not checked when it is not
(**Group unknown**). Apache Tomcat is read from the manifest of its jars and
checked as one package, `org.apache.tomcat:tomcat`. For Tomcat the scan also reads the
project's own list, which is updated the day a CVE is made public. For other
software a CVE that a tracker lists but [OSV](https://osv.dev) does not have yet
is not shown, because the scan asks OSV. The line
above the list says how many components were checked and what was skipped, for
example an image of Red Hat, Fedora or SUSE (the [Packages tab](usage/packages.md)
still lists what it has installed).
An image built `FROM scratch` with a single static binary has no package
database, so there is nothing to look up. See
[What is read](usage/vulnerabilities.md#what-is-read).

**The Overview says "Could not check" or "Not checked yet" for vulnerabilities.**
"Could not check" means the scan failed: open the Vulnerabilities tab to read
why (most often "Could not reach api.osv.dev") and press **Retry**. "Not checked
yet" means the scan is waiting for you, because the image is private, or it is a
long download, or the server did not say whether the check is allowed: press
**Scan for vulnerabilities**. "Turned off" means the person who runs the
instance disabled the check.

**The Secrets tab finds nothing, or something harmless.** It matches known
token formats, private keys and settings whose name says password or secret, so
it misses what it cannot recognise (secrets inside archives, an odd name) and it
can flag a sample value. Test and example paths are shown as *Low*, and the
documentation lists what is skipped. See [What it skips](usage/secrets.md#what-it-skips).

**Owner names show as numbers.** Names come from `/etc/passwd` and `/etc/group`
in the image. Images without those files, such as `scratch`-based ones, have
only numeric ids. In the Layers tab names also appear only after a layer that
contains those files has been read; the Files tab always has them.

**A file preview says "Binary file" or "File is larger than 1 MB".** Previews
are plain text up to 1 MB.

**The page is blank, with errors about the Content Security Policy.** Something
changed the security headers, usually a reverse proxy that adds its own policy.
Remove it, or make it allow the same sources as the one the server sends. See
[Reverse proxy and TLS](self-hosting/reverse-proxy.md).

**The home page does not list the images I opened.** The list lives in the local
storage of the browser, so a private window, a browser that blocks storage or
**Clear** leaves it empty. An image opened while you were signed in to a registry
is not listed on purpose, and neither is one that failed to load.

**The image cache is on, but the same image downloads again.** Look at the end of
the `api blobs` lines in the log: `cache hit` means it came from disk. A tag is
always asked of the registry (one small request), and so is anything read with an
account typed in the page, which is never kept. Without `cache hit` for the layers,
check the startup line `image cache: ...` (it says `off` when
`CARGOPEEK_CACHE_DIR` is not set) and that the folder is a volume that survives
a restart. See [Image cache](self-hosting/cache.md).

**The server stops at start with `Cannot write to CARGOPEEK_CACHE_DIR`.** The folder
cannot be written by the user that runs the server: with `read_only: true` there is
no volume at that path (`EROFS`), or a folder of the host belongs to another user
(`EACCES`). See [a folder of the host](self-hosting/cache.md#a-folder-of-the-host).

**Copy buttons do nothing.** The page is served over plain HTTP from a host
other than `localhost`, and browsers hide the clipboard from such pages. Serve
it over HTTPS.

**The page loads, but every request fails behind a reverse proxy.** Check that
it serves from the root of the host name, passes the `Sec-Fetch-Site` header and
does not rewrite paths. See [Reverse proxy and TLS](self-hosting/reverse-proxy.md).

**Reset the browser cache.** The layer cache lives in the browser's IndexedDB
database `cargopeek`, and the list of recent images and the theme in its local
storage. Clear the site's data in the browser to remove them. It is safe to do
so: the next view just reads the layers again.

## Reporting a bug

Open an issue in the repository with the image reference (or a similar public
one), the platform, the message shown and, for a self-hosted instance, the
related lines of the log. Do not include anything private.
