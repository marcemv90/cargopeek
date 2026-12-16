# cargopeek

Explore public container images from any OCI registry in the browser: layers,
instructions, merged filesystem, per-layer changes, configuration and tags.

Vite, React and TypeScript single-page app, plus one stateless function
(`api/registry.ts`) that proxies registry requests.

The interface follows GitHub's look, using the colors of GitHub Primer
(`@primer/primitives`) and its icons (`@primer/octicons-react`), both MIT. The
theme is light, dark or the device's, which is the default.

## Run locally

    npm install
    npm run dev         # http://localhost:5173, serves the gateway at /api/registry too
    npm test            # unit tests (Vitest)
    npm run typecheck
    npm run theme       # regenerate src/theme.css after using a new Primer color token

To check the production build, including the production security headers
(CSP), serve it with:

    npm run build && npm run preview   # http://localhost:4173

Node 22 or newer.

## Deploy to Vercel

Import the repository in Vercel. The framework preset is detected as Vite and
is also set in `vercel.json`. No environment variables are needed. The build
runs `npm run build`, which type-checks first, so a type error fails the
deployment. Static files come from `dist/`, the gateway from `api/registry.ts`.

Note: the Vercel Hobby plan is for non-commercial use only, with limited
monthly transfer. Consider adding a rate limit rule for `/api/registry` in the
Vercel firewall.
