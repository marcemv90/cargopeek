# Reverse proxy and TLS

The server speaks plain HTTP. In front of real users you will want TLS, and
usually a reverse proxy that already handles certificates, access logs and
single sign-on for your other tools.

## Why TLS matters here

- **Copy buttons.** Browsers only expose the clipboard to secure contexts, which
  are HTTPS pages and `localhost`. Over plain HTTP from another host the copy
  buttons do nothing. Everything else keeps working.
- **Privacy.** Image names and layer data cross your network in the clear
  otherwise.

## Rules for the proxy

1. **Serve it from the root of a host name** (`https://cargopeek.corp.example/`),
   not from a sub-path. The page asks for `/assets/...` and `/api/registry` with
   absolute paths, so a prefix such as `/tools/cargopeek/` breaks it.
2. **Do not buffer responses.** Layers are streamed. Buffering a multi-hundred
   megabyte layer in the proxy wastes memory and delays the progress display.
3. **Allow long responses.** A big layer can take minutes on a slow link. Raise
   the read timeout of the proxy accordingly.
4. **Keep the `Sec-Fetch-*` headers.** Browsers add them and proxies pass them
   by default. The gateway uses `Sec-Fetch-Site` to refuse requests that
   another website triggers.
5. **Do not add a `Content-Security-Policy` of your own** unless you know it
   allows what the application needs. The server already sends one.
6. **Compression:** the server compresses its own static files. Leave
   compression of `/api/registry` off, since layers are already compressed.

## Caddy

```text
cargopeek.corp.example {
    reverse_proxy 127.0.0.1:8080 {
        flush_interval -1
    }
}
```

Caddy obtains and renews the certificate by itself when the name is public. For
an internal name, use `tls internal` or your own certificate files.

## nginx

```nginx
server {
    listen 443 ssl;
    server_name cargopeek.corp.example;

    ssl_certificate     /etc/ssl/cargopeek.crt;
    ssl_certificate_key /etc/ssl/cargopeek.key;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_buffering off;
        proxy_read_timeout 600s;
    }
}
```

## Traefik (Docker labels)

```yaml
services:
  cargopeek:
    image: ghcr.io/marcemv90/cargopeek:latest
    labels:
      - traefik.enable=true
      - traefik.http.routers.cargopeek.rule=Host(`cargopeek.corp.example`)
      - traefik.http.routers.cargopeek.entrypoints=websecure
      - traefik.http.routers.cargopeek.tls=true
      - traefik.http.services.cargopeek.loadbalancer.server.port=8080
```

!!! note "Not tested here"
    The three snippets follow each product's documented options but were not run
    against a live proxy while writing this page. Test them in your environment.

## Authentication in front of it

cargopeek has no login. If only some people should use it, let the proxy do the
authentication (basic authentication, OAuth2 Proxy, your identity provider's
forward-auth) before requests reach the container. Apply it to all paths,
including `/api/registry`. See [Security](security.md).

## Listening only locally

When the proxy runs on the same machine, bind the server to the loopback
interface so nothing else can reach it:

```bash
docker run -d -p 127.0.0.1:8080:8080 ghcr.io/marcemv90/cargopeek:latest
```
