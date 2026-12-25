# =============================================================================
# GSD Task Manager — Self-Hosted Docker Image
# Multi-stage: Node builds the static site → Caddy + PocketBase runtime
# =============================================================================

# ---------------------------------------------------------------------------
# Stage 1: Build the Next.js static export
# ---------------------------------------------------------------------------
# The static export is the same on every CPU, so this stage runs once,
# natively, on the build machine ($BUILDPLATFORM) for every image platform,
# instead of a second time under QEMU emulation for arm64.
#
# Bun gets its own stage because COPY --from=<image> pulls that image for the
# target platform, which would put an arm64 Bun in the amd64 builder.
FROM --platform=$BUILDPLATFORM oven/bun:1@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS bun

# Real Node runs `next build` here. The oven/bun image links `node` to Bun,
# and Bun 1.3.14 crashed while exiting after a successful build (exit 132).
# Copy only the Bun binary so `bun install` stays on Bun and `node` stays Node.
FROM --platform=$BUILDPLATFORM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS builder

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

# Copy dependency manifests first for layer caching
COPY package.json bun.lock .bun-version ./
COPY packages/mcp-server/package.json packages/mcp-server/
# preinstall rejects a Bun that misses the pin and restores bun.lock.
COPY scripts/check-bun-version.cjs scripts/check-bun-version.cjs

RUN --mount=type=secret,id=npmrc,target=/app/.npmrc,required=false \
    bun install --frozen-lockfile

# Copy source code
COPY . .

# `bun run build` puts node_modules/.bin on PATH, but a RUN step does not.
# The static-export wrapper calls a bare `next`, so add the bin dir here.
ENV PATH="/app/node_modules/.bin:$PATH"

# Build static export (produces out/ directory)
RUN node scripts/generate-build-info.cjs \
    && bash scripts/build-static-export.sh

# Download PocketBase in the Debian-based builder (avoids Alpine TLS issues).
# TARGETARCH names the image's CPU even though this stage runs on the build
# machine's, so each image gets its own PocketBase binary.
ARG POCKETBASE_VERSION=0.40.4
ARG POCKETBASE_SHA256_AMD64=9042ec818570e79c3628dadcd0a756c1496d9e1173918ec409d133c02f82e5fa
ARG POCKETBASE_SHA256_ARM64=86095bf8ed9345954f0d2bf0a5fb9b57584ae60b77ebf3b6cd23a8003a3fd418
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends unzip curl ca-certificates \
    && case "$TARGETARCH" in \
         amd64) PB_SHA256="$POCKETBASE_SHA256_AMD64" ;; \
         arm64) PB_SHA256="$POCKETBASE_SHA256_ARM64" ;; \
         *) echo "Unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
       esac \
    && curl -fsSL -o /tmp/pb.zip \
       "https://github.com/pocketbase/pocketbase/releases/download/v${POCKETBASE_VERSION}/pocketbase_${POCKETBASE_VERSION}_linux_${TARGETARCH}.zip" \
    && echo "$PB_SHA256  /tmp/pb.zip" | sha256sum -c - \
    && unzip /tmp/pb.zip -d /tmp/pb/ \
    && chmod +x /tmp/pb/pocketbase \
    && rm /tmp/pb.zip

# ---------------------------------------------------------------------------
# Stage 2: Runtime — Caddy (HTTPS reverse proxy) + PocketBase
# ---------------------------------------------------------------------------
FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

# Run as non-root user for security
RUN addgroup -S gsd && adduser -S gsd -G gsd

# Copy PocketBase binary from builder
COPY --from=builder /tmp/pb/pocketbase /usr/local/bin/pocketbase

# Copy static site from builder
COPY --from=builder /app/out /srv

# Copy runtime configuration
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/docker-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Encryption hook + backfill migration, baked into the image OUTSIDE the
# /pb_data volume so an existing named volume cannot shadow them.
COPY docker/pb_hooks/      /pb_hooks/
COPY docker/pb_migrations/ /pb_migrations/
COPY docker/pb_fresh_migrations/ /pb_fresh_migrations/
COPY docker/lib/migrations.sh /usr/local/lib/gsd/migrations.sh

# Allow non-root to bind privileged ports (80, 443)
RUN apk add --no-cache libcap sqlite \
    && setcap cap_net_bind_service=+ep /usr/bin/caddy \
    && setcap cap_net_bind_service=+ep /usr/local/bin/pocketbase

# Create persistent data directories and grant ownership to non-root user
RUN mkdir -p /pb_data /certs /data/caddy /config/caddy \
    && chown -R gsd:gsd /pb_data /certs /srv /data/caddy /config/caddy

# 80  — HTTP (redirects to HTTPS)
# 443 — HTTPS (static site + PocketBase API via reverse proxy)
EXPOSE 80 443

VOLUME ["/pb_data"]

USER gsd

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD ["wget", "-q", "-T", "3", "-O", "/dev/null", "http://127.0.0.1:8090/api/health"]

ENTRYPOINT ["/entrypoint.sh"]
