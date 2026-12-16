# cargopeek

Explore public container images from any OCI registry in the browser: layers,
instructions, merged filesystem, per-layer changes, configuration and tags.

## Run locally

    node dev.mjs        # http://localhost:3000 (Node 20+, no dependencies)
    npm test

## Deploy to Vercel

Import the repository in Vercel. Framework preset: "Other". No build command,
no environment variables. Static files come from `public/`, the gateway from
`api/registry.js`.

Note: the Vercel Hobby plan is for non-commercial use only, with limited
monthly transfer. Consider adding a rate limit rule for `/api/registry` in the
Vercel firewall.
