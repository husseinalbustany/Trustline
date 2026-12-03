# syntax=docker/dockerfile:1.7
# Trustline web app: production image. Build from the repository root:
#   docker build -f apps/web/Dockerfile --build-arg API_URL=http://api:3001 -t trustline-web .
#
# API_URL is where this app reaches the API from inside the deployment's
# private network. Next.js reads it from next.config.ts at build time and
# writes it into the server, so it is a build argument, not a runtime
# variable: change it, rebuild. It is an internal address, not a secret.
#
# Behind a TLS-inspecting egress proxy (common in regulated networks), pass
# its CA as a build secret and the proxy as a build argument; neither stays
# in the image:
#   --secret id=build_ca,src=/path/to/proxy-ca.pem --build-arg https_proxy=http://proxy:port
ARG BASE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${BASE} AS build
ARG API_URL=http://api:3001
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT_STANDALONE=1 API_URL=${API_URL}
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
COPY apps/web apps/web
RUN pnpm install --offline --frozen-lockfile --filter web... \
 && pnpm --filter web build \
 && mkdir -p apps/web/.next/standalone/apps/web/.next \
 && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static \
 && if [ -d apps/web/public ]; then cp -r apps/web/public apps/web/.next/standalone/apps/web/public; fi

FROM ${BASE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=root:root /src/apps/web/.next/standalone ./
RUN groupadd --system --gid 10002 trustline \
 && mkdir -p apps/web/.next/cache && chown -R 10002:10002 apps/web/.next/cache \
 && useradd --system --uid 10002 --gid trustline --home-dir /nonexistent --shell /usr/sbin/nologin trustline
USER trustline
EXPOSE 3000
# Through this app to the API: healthy only when both answer.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
