ARG CHROMIUM_VERSION=158.0.8127.107-r0

###################
# BUILD FOR LOCAL DEVELOPMENT
###################

FROM node:22.22.3-alpine As development

ARG CHROMIUM_VERSION
RUN apk add --no-cache poppler-utils "chromium=${CHROMIUM_VERSION}" "chromium-swiftshader=${CHROMIUM_VERSION}"

# Create app directory
WORKDIR /usr/src/app

# Copy application dependency manifests to the container image.
# A wildcard is used to ensure copying both package.json AND package-lock.json (when available).
# Copying this first prevents re-running npm install on every code change.
COPY --chown=node:node package*.json ./

# Match the npm version used to create both lockfiles.
RUN npm install --global npm@11.6.2 --no-audit --no-fund \
    && npm ci --cache=/tmp/keepintax-npm-cache

# Bundle app source
COPY --chown=node:node . .

# Use the node user from the image (instead of the root user)
USER node

###################
# BUILD FOR PRODUCTION
###################

FROM node:22.22.3-alpine As build

WORKDIR /usr/src/app

COPY --chown=node:node package*.json ./

# In order to run `npm run build` we need access to the Nest CLI which is a dev dependency. In the previous development stage we ran `npm ci` which installed all dependencies, so we can copy over the node_modules directory from the development image
COPY --chown=node:node --from=development /usr/src/app/node_modules ./node_modules

COPY --chown=node:node . .

# Keep the compiler heap below the 8 GB Cloud Build worker memory.
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build

# Set NODE_ENV environment variable
ENV NODE_ENV production

# Reuse packages fetched during the development install. Keep the clean
# lockfile-based production install and fetch cache misses from the registry.
COPY --from=development /tmp/keepintax-npm-cache/_cacache /tmp/keepintax-npm-cache/_cacache
RUN npm install --global npm@11.6.2 --no-audit --no-fund --cache=/tmp/keepintax-npm-cache \
    && log_dir="$(mktemp -d)" \
    && (npm ci --omit=dev --prefer-offline --cache=/tmp/keepintax-npm-cache --logs-dir="$log_dir" || { \
        status=$?; node scripts/report-npm-ci-failure.cjs "$log_dir" || true; exit "$status"; \
    }) \
    && rm -r "$log_dir" \
    && npm cache clean --force --cache=/tmp/keepintax-npm-cache

USER node

###################
# SEPARATE ESM AGENT PACKAGE
###################

# Match the agent lockfile toolchain; npm 10 re-resolves incompatible peers.
FROM node:22.22.3-alpine AS agent-base
RUN npm install --global npm@11.6.2 --no-audit --no-fund

FROM agent-base AS agent-build
WORKDIR /usr/src/app/agent
COPY agent/package.json agent/package-lock.json ./
COPY agent/scripts ./scripts
COPY agent/project.inlang ./project.inlang
COPY agent/messages ./messages
# Skip only the development lint/compiler patch, unsupported on Alpine/musl.
# Dependency and postinstall scripts still run; COPY restores the manifest.
RUN npm pkg delete scripts.prepare && npm ci
COPY agent/ ./
COPY src/agent-harness/agent-model.config.ts /usr/src/app/src/agent-harness/agent-model.config.ts
COPY src/ai-quota/ /usr/src/app/src/ai-quota/
COPY src/shared/performance-probe.ts /usr/src/app/src/shared/performance-probe.ts
COPY src/ai-costs/ai-costs.contract.ts /usr/src/app/src/ai-costs/ai-costs.contract.ts
COPY src/ai-costs/ai-costs.units.ts /usr/src/app/src/ai-costs/ai-costs.units.ts
COPY src/documents/gmail-document-policy.ts /usr/src/app/src/documents/gmail-document-policy.ts
RUN npm run build

FROM agent-base AS agent-runtime-deps
WORKDIR /usr/src/app/agent
COPY agent/package.json agent/package-lock.json ./
# Root prepare/postinstall need build tools; runtime packages have no native builds.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

###################
# PRODUCTION
###################

FROM node:22.22.3-alpine As production

ARG CHROMIUM_VERSION
RUN apk add --no-cache poppler-utils "chromium=${CHROMIUM_VERSION}" "chromium-swiftshader=${CHROMIUM_VERSION}" su-exec \
    && test -r /usr/lib/chromium/libvk_swiftshader.so \
    && test -r /usr/lib/chromium/vk_swiftshader_icd.json
COPY scripts/link-browser.sh /usr/local/bin/keepintax-link-browser
RUN chmod 0755 /usr/local/bin/keepintax-link-browser

WORKDIR /usr/src/app

# Copy the bundled code from the build stage to the production image
COPY --chown=node:node --from=build /usr/src/app/node_modules ./node_modules
COPY --chown=node:node --from=build /usr/src/app/dist ./dist
COPY --chown=node:node --from=build /usr/src/app/assets ./assets

COPY --chown=node:node --from=agent-build /usr/src/app/agent/dist ./agent/dist
COPY --chown=node:node --from=agent-runtime-deps /usr/src/app/agent/package.json ./agent/package.json
COPY --chown=node:node --from=agent-runtime-deps /usr/src/app/agent/node_modules ./agent/node_modules
COPY --chown=node:node scripts/check-agent-image.cjs ./scripts/check-agent-image.cjs

# Preserve the original production runtime user, as explicitly requested.
USER root

# Fail the build if the final filesystem cannot load the actual agent contract.
# Keep this legacy-Docker compatible: Cloud Run source deploy does not enable
# BuildKit Dockerfile RUN flags such as --network=none.
RUN node scripts/check-agent-image.cjs

# Start the server using the production build
CMD [ "node", "dist/main.js" ]
