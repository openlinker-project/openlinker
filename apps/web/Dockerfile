# OpenLinker Admin — static production build served by nginx.
#
# Build from the REPO ROOT so the pnpm workspace manifests and the shared
# tsconfig.base.json (extended by apps/web/tsconfig.json) are in the context:
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg VITE_API_BASE_URL=http://localhost:3000 .
#
# Every VITE_* below is a BUILD-TIME input (Vite bakes it into the bundle —
# see docs/frontend-architecture.md § Runtime Configuration), so each one
# needs an explicit ARG here: root .dockerignore excludes `.env.*`, meaning
# no env FILE ever reaches this build and `--build-arg` is the only channel.
#
# VITE_API_BASE_URL must point at the API origin reachable from the
# operator's BROWSER, not from inside the Docker network.
#
# The VITE_OG_* trio drives the Open Graph / Twitter share card (#2174) and
# is what makes a demo deployment's links visually distinguishable from
# production's. All three default to empty, which yields the plain
# production card — see apps/web/.env.example.
#
# VITE_OL_OMS_ROUTING_UI_ENABLED=true exposes the OMS routing configuration
# screens (inventory locations, sourcing rules); unset keeps them hidden (#3634).
#
# VITE_OL_AI_UI_ENABLED=true exposes the AI assistant UI (AI sidebar group,
# Suggest with AI, AI description toggles); unset keeps it hidden (#4549).
#
# VITE_OL_SEO_INDEXABLE=true (together with VITE_OG_SITE_URL) makes the build
# indexable by search engines, with a canonical and demo title. Unset — the
# default for every self-hosted instance — emits `noindex` (#3709).
# On the build machine's own platform: the output is static files, so a
# multi-arch build (#1497) compiles once.
# The default is for builds without buildx, where BUILDPLATFORM is empty. It is not
# the host's platform: an arm64 host without buildx needs amd64 emulation.
FROM --platform=${BUILDPLATFORM:-linux/amd64} node:22.24.0-alpine3.24 AS build

# Pinned to match the repo's packageManager field (package.json).
RUN npm install -g pnpm@10.33.4

WORKDIR /app

# Workspace manifests + the shared tsconfig the web tsconfig extends.
# @openlinker/web depends on one workspace package, @openlinker/ui (the design
# system, consumed from source), so both manifests are needed for install.
COPY package.json pnpm-workspace.yaml .npmrc pnpm-lock.yaml tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/
COPY libs/ui/package.json ./libs/ui/

# Only apps/web and libs/ui are present as workspace members, so the
# workspace here is a strict subset of the lockfile's importer
# set. --no-frozen-lockfile lets pnpm resolve that subset instead of erroring;
# without it a CI=true build (pnpm auto-enables --frozen-lockfile) would fail.
# --ignore-scripts: skips the root husky `prepare` hook (not needed in Docker).
RUN pnpm install --no-frozen-lockfile --ignore-scripts

COPY libs/ui ./libs/ui
COPY apps/web ./apps/web
# The release center is built from release-please's changelog (#4144); the
# build fails loudly when this file is missing.
COPY CHANGELOG.md ./CHANGELOG.md

ARG VITE_API_BASE_URL=http://localhost:3000
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

# Labels the top-bar environment badge (#4432). Defaults to development so a
# plain local build and staging keep the Dev badge; the demo deploy passes demo.
ARG VITE_APP_ENV=development
ENV VITE_APP_ENV=$VITE_APP_ENV

ARG VITE_OG_TITLE_PREFIX=
ENV VITE_OG_TITLE_PREFIX=$VITE_OG_TITLE_PREFIX
ARG VITE_OG_BADGE_TEXT=
ENV VITE_OG_BADGE_TEXT=$VITE_OG_BADGE_TEXT
ARG VITE_OG_SITE_URL=
ENV VITE_OG_SITE_URL=$VITE_OG_SITE_URL
ARG VITE_OL_OMS_ROUTING_UI_ENABLED=
ENV VITE_OL_OMS_ROUTING_UI_ENABLED=$VITE_OL_OMS_ROUTING_UI_ENABLED
ARG VITE_OL_AI_UI_ENABLED=
ENV VITE_OL_AI_UI_ENABLED=$VITE_OL_AI_UI_ENABLED
ARG VITE_OL_SEO_INDEXABLE=
ENV VITE_OL_SEO_INDEXABLE=$VITE_OL_SEO_INDEXABLE
# Used only when the browser asks for no language the app ships (#3890).
ARG VITE_DEFAULT_UI_LOCALE=en
ENV VITE_DEFAULT_UI_LOCALE=$VITE_DEFAULT_UI_LOCALE
# The commit this image is built from (#4466): open tabs compare it to notice a
# release, and Settings shows it. There is no .git in the build context, so an
# empty value falls back to the build time.
ARG VITE_BUILD_ID=
ENV VITE_BUILD_ID=$VITE_BUILD_ID

RUN pnpm --filter @openlinker/web build

# X-Robots-Tag for the nginx stage (#3709). The meta tag only covers HTML, so a
# non-indexable build also sends the header, which reaches every response
# (assets, robots.txt, the og:image). The decision is read back from the BUILT
# index.html rather than re-deriving it from the build args here: og-meta.ts
# stays the one place the rule lives. It fails closed - only an explicit
# `index, follow` meta leaves the header out, so a changed or missing tag
# still yields `noindex`.
RUN if grep -q '<meta name="robots" content="index, follow"' apps/web/dist/index.html; then \
      : > apps/web/x-robots-tag.conf; \
    else \
      echo 'add_header X-Robots-Tag "noindex, nofollow" always;' > apps/web/x-robots-tag.conf; \
    fi

# Runtime stage — nginx serving the static bundle, as a non-root user (#1411).
# nginxinc/nginx-unprivileged is the official image built for exactly this:
# it already runs as uid 101 (nginx) and listens on 8080 instead of the
# privileged port 80 — see apps/web/nginx.conf, which listens on 8080 to match.
FROM nginxinc/nginx-unprivileged:1.31-alpine AS runtime

# The base image's system libraries lag behind Alpine's security fixes.
USER root
RUN apk upgrade --no-cache
USER 101

# Read at container start, not at build (#1497): the address of the API as the
# browser reaches it, and the panel language when the browser asks for none we
# ship. Empty keeps the VITE_* value built in above. They must exist even when
# empty, or envsubst would leave `${...}` in the nginx config.
ENV OPENLINKER_API_BASE_URL= OPENLINKER_DEFAULT_UI_LOCALE=
# Filled in from those two by the base image's entrypoint. The filter keeps it
# from touching nginx's own `$uri`.
ENV NGINX_ENVSUBST_FILTER=^OPENLINKER_
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
# Refuses a value that would break that file. 15 = before the envsubst step (20).
COPY apps/web/check-openlinker-config.sh /docker-entrypoint.d/15-check-openlinker-config.sh
# Outside conf.d/ on purpose: nginx auto-includes conf.d/*.conf at http level,
# where a bare add_header would apply on its own; nginx.conf includes it by
# path inside each block instead.
COPY --from=build /app/apps/web/x-robots-tag.conf /etc/nginx/snippets/x-robots-tag.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
