# syntax=docker/dockerfile:1.7
# Trustline API: production image. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t trustline-api .
#
# Base image pinned by digest (Node 22.23.5, Debian bookworm, slim). To move
# to a newer Node, change both the tag and the digest together. BASE can be
# pointed at a mirror of the same image (same digest), e.g. when Docker Hub
# is rate-limited: --build-arg BASE=mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:...
#
# Behind a TLS-inspecting egress proxy (common in regulated networks), pass
# its CA as a build secret and the proxy as a build argument; neither stays
# in the image:
#   --secret id=build_ca,src=/path/to/proxy-ca.pem --build-arg https_proxy=http://proxy:port
ARG BASE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

# ---- build: all dependencies, compile, then a production-only copy ----------
FROM ${BASE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm_config_cafile=/run/secrets/build_ca NODE_USE_ENV_PROXY=1; fi; \
    corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm_config_cafile=/run/secrets/build_ca NODE_USE_ENV_PROXY=1; fi; \
    pnpm fetch --frozen-lockfile
COPY apps/api apps/api
RUN pnpm install --offline --frozen-lockfile --filter api... \
 && pnpm --filter api build \
 && pnpm --filter api deploy --legacy --prod /deployed \
 && mkdir /out \
 && mv /deployed/node_modules /deployed/package.json /out/ \
 && cp -r apps/api/dist apps/api/drizzle /out/ \
 && rm -f /out/dist/tsconfig.build.tsbuildinfo \
 && cp apps/api/scripts/verify-audit-chain.mjs /out/

# ---- pdf-renderer: the separate PDF renderer (security review 34, M4) --------
# Build with --target pdf-renderer. Chromium prints the pages the API sends
# over a socket (compose) or 127.0.0.1 (App Service sidecar); this container
# is given no secret, no identity and no network. Container runtimes do not
# allow the user namespaces Chromium's own sandbox needs, so it runs without
# it (PDF_BROWSER_NO_SANDBOX=1) and this container is its boundary.
# Rebuild monthly (with a fresh base digest) for Chromium's security fixes.
FROM ${BASE} AS pdf-renderer
RUN --mount=type=secret,id=build_ca,required=false \
    set -e; opts=""; \
    if [ -s /run/secrets/build_ca ]; then \
      sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources; \
      install -m 0644 /run/secrets/build_ca /tmp/build-ca.pem; \
      opts="-o Acquire::https::CAInfo=/tmp/build-ca.pem"; \
    fi; \
    apt-get $opts update; \
    apt-get $opts install -y --no-install-recommends chromium fonts-dejavu-core tini; \
    sed -i 's#https://deb.debian.org#http://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources; \
    rm -f /tmp/build-ca.pem; \
    rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PDF_BROWSER=/usr/bin/chromium \
    PDF_BROWSER_NO_SANDBOX=1 \
    PDF_RENDER_SOCKET=/run/pdf/render.sock
WORKDIR /app
COPY --from=build --chown=root:root /out ./
RUN groupadd --system --gid 10003 pdf \
 && useradd --system --uid 10003 --gid pdf --home-dir /nonexistent --shell /usr/sbin/nologin pdf \
 && mkdir -p /run/pdf && chown pdf:pdf /run/pdf
USER pdf
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "require('node:http').get({socketPath:process.env.PDF_RENDER_SOCKET,path:'/health'},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/policies/pdf/render-server.js"]

# ---- api (the default target) -------------------------------------------------
FROM ${BASE} AS api
# No browser here: PDFs are printed by the pdf-renderer container
# (PDF_RENDERER_URL). DejaVu is the face the API embeds in the pages; tini
# is PID 1.
RUN --mount=type=secret,id=build_ca,required=false \
    set -e; opts=""; \
    if [ -s /run/secrets/build_ca ]; then \
      sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources; \
      install -m 0644 /run/secrets/build_ca /tmp/build-ca.pem; \
      opts="-o Acquire::https::CAInfo=/tmp/build-ca.pem"; \
    fi; \
    apt-get $opts update; \
    apt-get $opts install -y --no-install-recommends fonts-dejavu-core tini ca-certificates; \
    sed -i 's#https://deb.debian.org#http://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources; \
    rm -f /tmp/build-ca.pem; \
    rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3001 \
    PDF_FONT_DIR=/usr/share/fonts/truetype/dejavu \
    EXPORT_STORAGE_DIR=/var/lib/trustline/exports
WORKDIR /app
COPY --from=build --chown=root:root /out ./
# The API runs as an unprivileged user that owns nothing but the export
# storage; the code and dependencies stay read-only to it.
RUN groupadd --system --gid 10001 trustline \
 && useradd --system --uid 10001 --gid trustline --home-dir /nonexistent --shell /usr/sbin/nologin trustline \
 && mkdir -p /var/lib/trustline/exports /var/lib/trustline/attachments \
 && chown trustline:trustline /var/lib/trustline/exports /var/lib/trustline/attachments \
 && chmod 0700 /var/lib/trustline/exports /var/lib/trustline/attachments
USER trustline
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||3001)+'/api/v1/health').then(r=>r.json()).then(b=>process.exit(b.status==='ok'?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
# The API. One-off tasks use the same image:
#   node dist/database/migrate.js       (as the owner role: DATABASE_URL)
#   node dist/platform/create-admin.js  (PLATFORM_ADMIN_EMAIL/NAME/PASSWORD)
CMD ["node", "dist/main.js"]
