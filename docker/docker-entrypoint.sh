#!/bin/sh
set -e

# Refuse to start without a valid encryption key unless GSD_E2EE_ONLY=true is
# explicitly enabled (in which case we still verify 0 rows exist in `tasks`
# before allowing GSD_TASKS_ENC_KEY to be omitted, and still reject malformed keys).
if [ "${GSD_E2EE_ONLY:-false}" = "true" ]; then
    if [ -n "${GSD_TASKS_ENC_KEY:-}" ] && [ "${#GSD_TASKS_ENC_KEY}" -ne 32 ]; then
        echo "[gsd] FATAL: GSD_TASKS_ENC_KEY must be a 32-character key when set" >&2
        exit 1
    fi
else
    if [ -z "$GSD_TASKS_ENC_KEY" ] || [ "${#GSD_TASKS_ENC_KEY}" -ne 32 ]; then
        echo "[gsd] FATAL: GSD_TASKS_ENC_KEY must be set to a 32-character key" >&2
        exit 1
    fi
fi

# Deployments predating TLS_MODE configure a certificate as a bare TLS_CERT and
# TLS_KEY pair, which is still what docker-compose.yml and docker-setup-and-run.md
# describe. Defaulting those to `internal` would quietly swap a trusted
# certificate for Caddy's private CA and break every OAuth callback, so an unset
# mode alongside both paths means custom.
if [ -z "${TLS_MODE:-}" ] && [ -n "${TLS_CERT:-}" ] && [ -n "${TLS_KEY:-}" ]; then
    TLS_MODE=custom
fi

TLS_MODE="${TLS_MODE:-internal}"
case "$TLS_MODE" in
    internal|public)
        ;;
    custom)
        if [ -z "${TLS_CERT:-}" ] || [ -z "${TLS_KEY:-}" ]; then
            echo "[gsd] FATAL: TLS_CERT and TLS_KEY are required when TLS_MODE=custom" >&2
            exit 1
        fi
        if [ ! -r "$TLS_CERT" ] || [ ! -r "$TLS_KEY" ]; then
            echo "[gsd] FATAL: custom TLS certificate or key is not readable" >&2
            exit 1
        fi
        ;;
    *)
        echo "[gsd] FATAL: TLS_MODE must be internal, public, or custom" >&2
        exit 1
        ;;
esac
export TLS_MODE
echo "[gsd] TLS mode: $TLS_MODE"

# ---------------------------------------------------------------------------
# GSD Task Manager — Container Entrypoint
# Starts PocketBase (background) and Caddy (foreground-ish), with clean
# shutdown on SIGTERM/SIGINT so Docker stop works gracefully.
# ---------------------------------------------------------------------------

cleanup() {
    echo "[gsd] Shutting down..."
    [ -z "${PB_PID:-}" ] || kill "$PB_PID" 2>/dev/null || true
    [ -z "${CADDY_PID:-}" ] || kill "$CADDY_PID" 2>/dev/null || true
    wait 2>/dev/null || true
    exit "$1"
}
trap 'cleanup 0' TERM INT QUIT

# -- Start PocketBase ------------------------------------------------------
. /usr/local/lib/gsd/migrations.sh

MIGRATIONS_DIR=/pb_migrations
INSTALL_STATE="$(gsd_install_state /pb_data)"

USE_FRESH_MIGRATIONS=0
if [ "$INSTALL_STATE" = "fresh" ]; then
    USE_FRESH_MIGRATIONS=1
fi

if [ "${GSD_E2EE_ONLY:-false}" = "true" ] && [ -z "${GSD_TASKS_ENC_KEY:-}" ]; then
    TASKS_ROW_COUNT="$(gsd_tasks_row_count /pb_data)"
    if [ "$TASKS_ROW_COUNT" != "0" ]; then
        echo "[gsd] FATAL: GSD_E2EE_ONLY=true without GSD_TASKS_ENC_KEY requires 0 rows in tasks (found $TASKS_ROW_COUNT)" >&2
        exit 1
    fi
    USE_FRESH_MIGRATIONS=1
fi

if [ "$USE_FRESH_MIGRATIONS" = "1" ]; then
    # The shipped backfill predates fresh-install / E2EE-only handling and must
    # remain immutable for databases that already recorded it. A fresh or
    # zero-row E2EE-only database has no legacy tasks, so overlay the same-name
    # no-ops on the full shipped set.
    MIGRATIONS_DIR="${TMPDIR:-/tmp}/gsd-fresh-migrations-$$"
    gsd_build_fresh_migrations /pb_migrations /pb_fresh_migrations "$MIGRATIONS_DIR"
fi

echo "[gsd] Applying PocketBase migrations..."
/usr/local/bin/pocketbase migrate up \
    --dir=/pb_data \
    --hooksDir=/pb_hooks \
    --migrationsDir="$MIGRATIONS_DIR" \
    --automigrate=false

echo "[gsd] Starting PocketBase..."
/usr/local/bin/pocketbase serve \
    --http=0.0.0.0:8090 \
    --dir=/pb_data \
    --hooksDir=/pb_hooks \
    --migrationsDir="$MIGRATIONS_DIR" \
    --automigrate=false \
    --publicDir=/pb_data/pb_public &
PB_PID=$!

echo "[gsd] Waiting for PocketBase..."
for i in $(seq 1 30); do
    if ! kill -0 "$PB_PID" 2>/dev/null; then
        echo "[gsd] PocketBase exited before becoming ready" >&2
        cleanup 1
    fi
    if wget -q --spider http://localhost:8090/api/health 2>/dev/null; then
        echo "[gsd] PocketBase is ready"
        break
    fi
    if [ "$i" -eq 30 ]; then
        echo "[gsd] Warning: PocketBase did not become ready in 30 s"
    fi
    sleep 1
done

# -- Start Caddy -----------------------------------------------------------
echo "[gsd] Starting Caddy..."
caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
CADDY_PID=$!

echo ""
echo "==========================================="
echo "  GSD Task Manager is running!"
echo "  App:   https://${SITE_ADDRESS:-localhost}"
echo "  Admin: not exposed on the public app origin"
echo "==========================================="
echo ""

# POSIX wait with both PIDs waits for both children. Poll for the first exit.
while kill -0 "$PB_PID" 2>/dev/null && kill -0 "$CADDY_PID" 2>/dev/null; do
    sleep 1
done
if kill -0 "$PB_PID" 2>/dev/null; then
    echo "[gsd] Caddy exited unexpectedly" >&2
else
    echo "[gsd] PocketBase exited unexpectedly" >&2
fi
cleanup 1
