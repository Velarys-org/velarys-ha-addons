# syntax=docker/dockerfile:1
# Agent Velarys : Node 24, sans dépendance au système hôte. Construit par les actions
# home-assistant/builder (une image par architecture, puis un manifeste multi-arch).
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
COPY vendor vendor
RUN yarn install --immutable
COPY tsconfig.base.json tsconfig.build.json ./
COPY src src
RUN yarn build && yarn workspaces focus --production

# Connecteur du tunnel de maintenance (intervention à distance) : binaire officiel de Cloudflare, à
# version et empreinte SHA-256 épinglées (notes de publication et API GitHub concordantes). Une
# empreinte différente fait échouer la construction.
FROM node:24-alpine AS cloudflared
ARG BUILD_ARCH=amd64
ARG CLOUDFLARED_VERSION=2026.11.2
RUN set -eu; \
    case "$BUILD_ARCH" in \
      amd64) asset=amd64; sum=56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf ;; \
      aarch64) asset=arm64; sum=04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281 ;; \
      *) echo "architecture non prise en charge : $BUILD_ARCH" >&2; exit 1 ;; \
    esac; \
    wget -q -O /cloudflared "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-${asset}"; \
    echo "${sum}  /cloudflared" | sha256sum -c -; \
    chmod 0755 /cloudflared

FROM node:24-alpine
ARG BUILD_ARCH=amd64
ARG BUILD_VERSION=0.1.0
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/vendor vendor
COPY --from=build /app/dist dist
COPY --from=cloudflared /cloudflared /usr/local/bin/cloudflared
# Panneau des demandes (ingress) : HTML, CSS et JS servis tels quels par l'agent.
COPY panel panel
COPY package.json ./
# Node lancé directement, sans le docker-entrypoint.sh de l'image de base : aucun shell à
# l'exécution, ce que le profil AppArmor (apparmor.txt) interdit.
ENTRYPOINT ["node", "dist/main.js"]

LABEL \
  io.hass.version="${BUILD_VERSION}" \
  io.hass.type="app" \
  io.hass.arch="${BUILD_ARCH}" \
  org.opencontainers.image.title="Velarys" \
  org.opencontainers.image.description="Agent Velarys pour Home Assistant OS" \
  org.opencontainers.image.source="https://github.com/Velarys-org/velarys-ha-addons" \
  org.opencontainers.image.licenses="MIT"
