# Deploy on Vercel

The repository is ready to deploy on Vercel with no configuration: the web
application is a static build and the gateway is one serverless function
(`api/registry.ts`).

1. Import the repository in Vercel.
2. Leave the settings as detected. `vercel.json` sets the framework to Vite, the
   build command to `npm run build` and the function's maximum duration. No
   environment variables are needed.
3. Deploy.

`npm run build` type-checks first, so a type error fails the deployment.

## What the deployment gives you

- Static files from `dist/`, with the security headers of `vercel.json`
  (Content Security Policy, `nosniff`, `no-referrer`).
- The gateway at `/api/registry`, with the strict, public-only rules. A Vercel
  deployment has no private-network access, so `CARGOPEEK_PRIVATE_HOSTS` has no
  use there; for a private registry, [self-host](self-hosting/index.md).
  Do not set `CARGOPEEK_REGISTRY_AUTH` on a project that anyone can open:
  everybody would then read what that account can read.
- Signing in from the page works there too: what a visitor types passes through
  the Vercel function (in a header, over HTTPS) and is not stored or logged by
  cargopeek, but it does pass through your project. If you do not want that, set
  `CARGOPEEK_DISABLE_LOGIN=true`, and do not turn on request logging for the
  function. See [Security](self-hosting/security.md#accounts-typed-in-the-page).
- `CARGOPEEK_DISABLE_SEARCH`, `CARGOPEEK_DISABLE_BASES` and
  `CARGOPEEK_DISABLE_VULNS` also work as environment variables of the project,
  if you want to turn the Docker Hub suggestions, the base image lookup or the
  vulnerability check off. The lookup makes a few dozen small
  function calls per image opened, which Vercel's CDN caches for a day.

## Plan for the quotas

Most layers pass through the function, so exploring images consumes data
transfer, and the Hobby plan has a monthly allowance (check Vercel's current
limits). Reading every layer of one `nginx` image moves around 67 MB. Two things
help:

- A rate limit rule for `/api/registry` in the Vercel firewall.
- Keeping the size warnings: the Files tab asks before reading more than 500 MB.

The Hobby plan is also for non-commercial use only. For a company, the
[self-hosted](self-hosting/index.md) container is the better fit anyway.

## Rate limits of registries

Vercel's outgoing addresses are probably shared with other projects, so Docker
Hub's anonymous limit may already be used up when you start. The page then says "The
registry rate limit was reached, try again later". See
[Registries and limits](concepts/registries.md#rate-limits).
