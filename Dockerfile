# syntax=docker/dockerfile:1

# cargopeek, self-hosted: the web app and the registry gateway in one small
# Node process, with no dependencies at runtime. See docs/self-hosting/.
#
#   docker build -t cargopeek .
#   docker run --rm -p 8080:8080 cargopeek

# The build produces plain JavaScript and CSS, so it runs once on the build
# machine's own architecture even when the image is built for several.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && npm run build:server

FROM node:22-alpine
LABEL org.opencontainers.image.title="cargopeek" \
      org.opencontainers.image.description="Explore the layers, files and configuration of public container images" \
      org.opencontainers.image.source="https://github.com/marcemv90/cargopeek"
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
# package.json only says that .js files are ES modules.
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
# The node user comes with the base image. By default the server writes nothing to
# disk, so the container also runs with a read-only filesystem. /cache is where the
# optional image cache goes (CARGOPEEK_CACHE_DIR=/cache and a volume mounted there):
# it is made here, owned by node, so that a new named volume starts writable.
RUN mkdir /cache && chown node:node /cache
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "dist-server/index.js"]
