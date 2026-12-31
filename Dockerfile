# Every `RUN` that installs or compiles is on the build machine's own platform
# ($BUILDPLATFORM): the output is plain JavaScript with no native module, so a
# multi-arch build (#1497) does the slow work once. A runtime dependency with a
# native module would break the arm64 image: install it on the target platform.
# The default is for builds without buildx, where BUILDPLATFORM is empty. It is not
# the host's platform: an arm64 host without buildx needs amd64 emulation.
FROM --platform=${BUILDPLATFORM:-linux/amd64} node:22.24.0-alpine3.24 AS manifests

# Install pnpm — pinned to match the repo's packageManager field (package.json)
# so the Docker build resolves the exact same pnpm release as local dev/CI.
RUN npm install -g pnpm@10.33.4

# Set working directory
WORKDIR /app

# Copy package files and configuration
COPY package.json pnpm-workspace.yaml ./
COPY .npmrc ./
COPY pnpm-lock.yaml* ./
# NOTE: this list is hand-enumerated to match every `@openlinker/*` entry in
# apps/api/package.json + apps/worker/package.json ("workspace:*" deps). A new
# plugin package MUST be added here (and to the matching --from=base COPY dist
# list below) or `pnpm install` fails to resolve its "workspace:*" reference
# and the image build breaks (the #1365 review class of bug, cf. #916/#917).
# `docker build --target base .` in CI (see .github/workflows/ci.yml) catches
# a missed addition immediately.
COPY apps/api/package.json ./apps/api/
COPY libs/core/package.json ./libs/core/
COPY libs/shared/package.json ./libs/shared/
COPY libs/plugin-sdk/package.json ./libs/plugin-sdk/
COPY libs/test-kit/package.json ./libs/test-kit/
COPY libs/oms/package.json ./libs/oms/
COPY libs/integrations/ai/package.json ./libs/integrations/ai/
COPY libs/integrations/allegro/package.json ./libs/integrations/allegro/
COPY libs/integrations/dhl-parcel/package.json ./libs/integrations/dhl-parcel/
COPY libs/integrations/dpd-polska/package.json ./libs/integrations/dpd-polska/
COPY libs/integrations/eparagony/package.json ./libs/integrations/eparagony/
COPY libs/integrations/erli/package.json ./libs/integrations/erli/
COPY libs/integrations/furgonetka/package.json ./libs/integrations/furgonetka/
COPY libs/integrations/fx/package.json ./libs/integrations/fx/
COPY libs/integrations/infakt/package.json ./libs/integrations/infakt/
COPY libs/integrations/fakturownia/package.json ./libs/integrations/fakturownia/
COPY libs/integrations/inpost/package.json ./libs/integrations/inpost/
COPY libs/integrations/inpost-vonhalsky/package.json ./libs/integrations/inpost-vonhalsky/
COPY libs/integrations/ksef/package.json ./libs/integrations/ksef/
COPY libs/integrations/prestashop/package.json ./libs/integrations/prestashop/
COPY libs/integrations/shoper/package.json ./libs/integrations/shoper/
COPY libs/integrations/amazon/package.json ./libs/integrations/amazon/
COPY libs/integrations/shopify/package.json ./libs/integrations/shopify/
COPY libs/integrations/subiekt/package.json ./libs/integrations/subiekt/
# Subiekt nexo is a SEPARATE package for a separate InsERT product. This list is
# enumerated by hand for layer caching, so a new workspace package is invisible
# to `pnpm install` until it is named here - the failure is
# ERR_PNPM_WORKSPACE_PKG_NOT_FOUND at build time, not at run time.
COPY libs/integrations/subiekt-nexo/package.json ./libs/integrations/subiekt-nexo/
COPY libs/integrations/woocommerce/package.json ./libs/integrations/woocommerce/
COPY apps/worker/package.json ./apps/worker/

FROM manifests AS base

# Install dependencies
# pnpm-lock.yaml ensures consistent dependency resolution
RUN pnpm install

# Copy source code (this will include pnpm-lock.yaml if it exists)
COPY . .

# Build the api and the worker. The panel has its own image (apps/web/Dockerfile).
RUN pnpm --filter '@openlinker/api...' --filter '@openlinker/worker...' build

# Nothing runs from this stage: it only builds what the stages below copy out
# of it (with `--chown=node:node`), so it needs no non-root user and no
# `chown -R`, which would copy the whole tree into a second layer.

# Libraries the api and worker need at runtime, and nothing else: no build tools,
# no test tools, no frontend.
FROM manifests AS deps

RUN pnpm install --prod --ignore-scripts --frozen-lockfile \
    --filter '@openlinker/api...' --filter '@openlinker/worker...'

# Production stage
FROM node:22.24.0-alpine3.24 AS production

# The base image's system libraries lag behind Alpine's security fixes.
RUN apk upgrade --no-cache

WORKDIR /app

# Manifests + node_modules. Ownership is set by the COPY itself, so no layer
# stores the files twice (#1411).
COPY --from=deps --chown=node:node /app ./

# Copy the built application
# NOTE: same enumerated package set as the `manifests` stage's COPY list
# above — add a plugin's dist here whenever it's added there.
COPY --from=base --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=base --chown=node:node /app/libs/core/dist ./libs/core/dist
COPY --from=base --chown=node:node /app/libs/shared/dist ./libs/shared/dist
COPY --from=base --chown=node:node /app/libs/plugin-sdk/dist ./libs/plugin-sdk/dist
COPY --from=base --chown=node:node /app/libs/oms/dist ./libs/oms/dist
COPY --from=base --chown=node:node /app/libs/integrations/ai/dist ./libs/integrations/ai/dist
COPY --from=base --chown=node:node /app/libs/integrations/allegro/dist ./libs/integrations/allegro/dist
COPY --from=base --chown=node:node /app/libs/integrations/dhl-parcel/dist ./libs/integrations/dhl-parcel/dist
COPY --from=base --chown=node:node /app/libs/integrations/dpd-polska/dist ./libs/integrations/dpd-polska/dist
COPY --from=base --chown=node:node /app/libs/integrations/eparagony/dist ./libs/integrations/eparagony/dist
COPY --from=base --chown=node:node /app/libs/integrations/erli/dist ./libs/integrations/erli/dist
COPY --from=base --chown=node:node /app/libs/integrations/fx/dist ./libs/integrations/fx/dist
COPY --from=base --chown=node:node /app/libs/integrations/furgonetka/dist ./libs/integrations/furgonetka/dist
COPY --from=base --chown=node:node /app/libs/integrations/infakt/dist ./libs/integrations/infakt/dist
COPY --from=base --chown=node:node /app/libs/integrations/fakturownia/dist ./libs/integrations/fakturownia/dist
COPY --from=base --chown=node:node /app/libs/integrations/inpost/dist ./libs/integrations/inpost/dist
COPY --from=base --chown=node:node /app/libs/integrations/inpost-vonhalsky/dist ./libs/integrations/inpost-vonhalsky/dist
COPY --from=base --chown=node:node /app/libs/integrations/ksef/dist ./libs/integrations/ksef/dist
COPY --from=base --chown=node:node /app/libs/integrations/prestashop/dist ./libs/integrations/prestashop/dist
COPY --from=base --chown=node:node /app/libs/integrations/shoper/dist ./libs/integrations/shoper/dist
COPY --from=base --chown=node:node /app/libs/integrations/amazon/dist ./libs/integrations/amazon/dist
COPY --from=base --chown=node:node /app/libs/integrations/shopify/dist ./libs/integrations/shopify/dist
COPY --from=base --chown=node:node /app/libs/integrations/subiekt/dist ./libs/integrations/subiekt/dist
COPY --from=base --chown=node:node /app/libs/integrations/subiekt-nexo/dist ./libs/integrations/subiekt-nexo/dist
COPY --from=base --chown=node:node /app/libs/integrations/woocommerce/dist ./libs/integrations/woocommerce/dist

# Drop root (#1411): the `node` user/group (uid/gid 1000) ships with the
# official node image, and every COPY above sets it as the owner.
USER node

# Expose port
EXPOSE 3000

# Start application
CMD ["node", "apps/api/dist/apps/api/src/main.js"]

# Migrate stage - the one-shot database migration runner. It adds only a
# rewritten package.json to `production`, so it shares every other layer with
# the api image and costs almost no extra disk. It runs the compiled
# migrations, including the plugin-owned ones (apps/api/src/plugin-migrations.ts),
# so no source tree or dev dependency is needed. Kept as a named target so deployments can keep an
# `openlinker-migrate` image name.
FROM production AS migrate

# Deployments written for the old base-stage image run `pnpm --filter
# @openlinker/api migration:run`, as a compose `command:` or `entrypoint:`.
# That script needs ts-node, bash and the source tree, none of which this image
# has, so it is pointed at the compiled migrations instead: the old command and
# the CMD below then run the same thing. Every other command is left alone.
# The CMD paths are absolute so a compose `working_dir:` cannot break them.
# npm resolves `apps/api` as its own package (the root has no `workspaces`), so
# only that file changes.
# shortcut: drop this, and pnpm below, once no compose file in use runs the pnpm script (#4602).
USER root
RUN npm install -g pnpm@10.33.4
USER node
RUN cd apps/api && npm pkg set "scripts.migration:run=node node_modules/typeorm/cli.js migration:run -d dist/apps/api/src/database/data-source.js"

CMD ["node", "/app/apps/api/node_modules/typeorm/cli.js", "migration:run", "-d", "/app/apps/api/dist/apps/api/src/database/data-source.js"]

# Worker stage - the api image plus the worker's own compiled output and
# entrypoint. The worker exposes no HTTP surface
# (NestFactory.createApplicationContext).
FROM production AS worker

COPY --from=base --chown=node:node /app/apps/worker/dist ./apps/worker/dist

CMD ["node", "apps/worker/dist/apps/worker/src/main.js"]

# App stage (#1497): the one published image. The worker stage already holds
# everything, so the command alone decides what it runs: the api (default),
# the worker, or the migrations. docker-compose.prod.yml shows all three.
FROM worker AS app

# No package manager is needed at runtime, and npm carries its own copies of
# libraries that would need security updates too.
USER root
RUN npm uninstall -g corepack npm
USER node

# Reported by /v1/health and the Swagger page.
ARG OL_PRODUCT_VERSION=
ENV OL_PRODUCT_VERSION=$OL_PRODUCT_VERSION

CMD ["node", "apps/api/dist/apps/api/src/main.js"]
