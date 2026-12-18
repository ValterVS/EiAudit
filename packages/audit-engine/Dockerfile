# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS executor
RUN --mount=type=secret,id=proxy_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    apt-get update && \
    apt-get install -y --no-install-recommends chromium chromium-sandbox fonts-liberation libnss3-tools openssl && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /opt/eiaudit
COPY --chmod=0644 package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chmod=0644 apps/web/package.json apps/web/package.json
COPY --chmod=0644 apps/worker/package.json apps/worker/package.json
COPY --chmod=0644 packages/shared/package.json packages/shared/package.json
COPY --chmod=0644 packages/ai/package.json packages/ai/package.json
COPY --chmod=0644 packages/security/package.json packages/security/package.json
COPY --chmod=0644 packages/database/package.json packages/database/package.json
COPY --chmod=0644 packages/audit-engine/package.json packages/audit-engine/package.json
RUN --mount=type=secret,id=proxy_ca,target=/etc/ssl/certs/ca-certificates.crt,mode=0444 \
    export NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt && \
    npm install --global pnpm@11.25.0 && \
    pnpm --filter @eiaudit/audit-engine... install --prod --frozen-lockfile

COPY --chmod=0644 packages/shared/*.ts packages/shared/
COPY --chmod=0644 packages/security/*.ts packages/security/
COPY --chmod=0644 packages/audit-engine/*.ts packages/audit-engine/
RUN chmod 0755 /opt/eiaudit/packages /opt/eiaudit/packages/shared /opt/eiaudit/packages/security /opt/eiaudit/packages/audit-engine && install -d -m 0700 -o 10001 -g 10001 /run/eiaudit
ENV HOME=/tmp XDG_CACHE_HOME=/tmp/cache CHROMIUM_PATH=/usr/bin/chromium
USER 10001:10001
ENTRYPOINT ["node", "packages/audit-engine/main.ts"]

FROM executor AS fixture-lab
COPY --chmod=0644 tests/engine/image-entry.ts tests/engine/image-entry.ts
USER root
RUN chmod 0755 tests tests/engine
USER 10001:10001
ENTRYPOINT ["node", "tests/engine/image-entry.ts"]

FROM executor AS runtime
