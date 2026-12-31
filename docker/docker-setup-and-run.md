# Docker Setup & Run Guide

Step-by-step instructions for building and running GSD Task Manager locally with Docker.

## Prerequisites

### 1. Install Docker Desktop

```bash
brew install --cask docker
```

Launch Docker Desktop from Applications and wait for the whale icon in the menu bar to show "running".

### 2. Verify Docker is available

```bash
docker --version
docker compose version
```

Both commands should print version information without errors.

## Build & Run

Create the task encryption key first (see [Task encryption key](#task-encryption-key-required)
below); compose refuses to start without it. Then:

```bash
cd docker
docker compose up --build
```

The first build takes a few minutes (bun install + Next.js build + PocketBase download). Subsequent builds use Docker layer caching and are much faster.

Once ready you'll see:

```
===========================================
  GSD Task Manager is running!
  App:   https://localhost
  Admin: not exposed on the public app origin
===========================================
```

## Task encryption key (required)

Task content is encrypted at rest on the server. Generate a 32-character key once:

    openssl rand -hex 16        # 32 hex chars

The `docker compose` command must be able to find this key. Three equivalent options:

- **Recommended:** create `docker/.env` with `GSD_TASKS_ENC_KEY=<key>` and pass it explicitly:
  ```bash
  docker compose -f docker/docker-compose.yml --env-file docker/.env up --build
  ```
- **Alternative:** run compose from inside the `docker/` directory (where `.env` is found automatically):
  ```bash
  cd docker && docker compose up --build
  ```
- **Shell export:** `export GSD_TASKS_ENC_KEY=<key>` before running compose.

> **Note:** Running `docker compose -f docker/docker-compose.yml up` from the repo root without `--env-file` will load `.env` from the repo root (CWD), not from `docker/`. If the key is missing there, the container refuses to start.

**Back up the key separately from the database** — a database backup is useless without this key, and a lost key makes encrypted data unrecoverable.

> **E2EE-only instances:** If all users have migrated to client-side end-to-end encryption (or on a fresh install with zero rows in `tasks`), you can omit `GSD_TASKS_ENC_KEY` by running with the E2EE-only override:
> ```bash
> docker compose -f docker/docker-compose.yml -f docker/docker-compose.e2ee-only.yml up --build
> ```
> The entrypoint fails closed if any row still exists in `tasks`.

At startup the container applies forward-only migrations before opening the
API. Fresh databases use a no-op compatibility record for the immutable legacy
backfill because no tasks table exists yet. Existing databases run the original
backfill only if it is genuinely pending, then a later remediation normalizes
legacy JSON ciphertext and schedules a one-time SQLite vacuum. Do not edit or
rename an applied file under `docker/pb_migrations`; add a later migration.

### Staging verification gate (JSON fields)

Before relying on at-rest encryption in production, validate it against a running PocketBase
using the verification harness:

```bash
PB_BIN=/path/to/pocketbase ./scripts/verify-pb-encryption.sh
```

This harness creates a task with non-empty `tags`, `subtasks`, and `time_entries` values,
asserts that all fields (including the `json`-typed columns) are stored as `enc:v1:` ciphertext
in SQLite, and asserts that all fields round-trip back to their original arrays over the REST API.
If any `json`-column assertion fails, the remedy is to change those three columns from `json` to
`text` type in `scripts/setup-pocketbase-collections.sh` and re-confirm that the decrypt hook
still returns arrays over the API.

## First-Time PocketBase Setup

PocketBase starts with no `tasks` collection and no admin account. Complete these steps once:

1. Create or update a PocketBase superuser inside the container:
   ```bash
   docker compose exec gsd pocketbase superuser upsert admin@example.com 'change-this-password' --dir=/pb_data
   ```
2. Temporarily publish PocketBase on localhost only, then restart
   (`docker compose up -d`). The setup script signs in as the superuser, and
   Caddy blocks superuser routes on the public origin, so the script can't run
   through `https://localhost`.
   ```yaml
   ports:
     - "443:443"
     - "80:80"
     - "127.0.0.1:8090:8090"
   ```
3. Set up the **tasks** collection via the setup script from the repo root:
   ```bash
   PB_URL=http://127.0.0.1:8090 \
   PB_ADMIN_EMAIL=admin@example.com \
   PB_ADMIN_PASSWORD='change-this-password' \
   ./scripts/setup-pocketbase-collections.sh
   ```
4. Optionally configure OAuth providers (Google, Apple, GitHub) at
   **http://127.0.0.1:8090/_/**: open the **users** collection's settings, then
   **Options › OAuth2**. Apple returns with a POST, which `/api/gsd/oauth-callback`
   accepts.
5. Remove the port mapping and restart when setup is complete.

## Test the App

Open **https://localhost** in your browser. You'll see a self-signed certificate warning — click **Advanced → Proceed to localhost** (or equivalent). The full app should load with sync pointed at the local PocketBase instance.

### Verify the Reverse Proxy

Confirm the single-origin setup works by running these from a terminal:

```bash
# Static site responds
curl -ks https://localhost/ | head -5

# PocketBase API responds on same origin
curl -ks https://localhost/api/health

# PocketBase admin is not exposed on the app origin
curl -ks -o /dev/null -w "%{http_code}" https://localhost/_/
```

The static site and API should return `200` from the same `https://localhost` origin. The admin check should return `404` unless you temporarily publish `127.0.0.1:8090:8090`.

## Useful Commands

| Command | Purpose |
|---|---|
| `docker compose up --build` | Build and start (foreground, shows logs) |
| `docker compose up --build -d` | Build and start in background |
| `docker compose logs -f` | Follow logs when running detached |
| `docker compose down` | Stop and remove container (data preserved) |
| `docker compose down -v` | Stop and **delete all PocketBase data** |
| `docker compose build --no-cache` | Force full rebuild (skip layer cache) |

> **Note:** Run all `docker compose` commands from the `docker/` directory.

## Trusted Local Certificates (Optional)

By default Caddy generates a self-signed certificate, which causes browser warnings. To eliminate them, use [mkcert](https://github.com/FiloSottile/mkcert):

### 1. Install mkcert and create a local CA

```bash
brew install mkcert
mkcert -install
```

### 2. Generate certificates for localhost

```bash
mkdir -p docker/certs
mkcert -cert-file docker/certs/cert.pem -key-file docker/certs/key.pem localhost
```

The container runs as the non-root `gsd` user, which must be able to read both files.

### 3. Configure docker-compose.yml

Uncomment the certificate lines in `docker-compose.yml`:

```yaml
volumes:
  - pb_data:/pb_data
  - ./certs:/certs:ro           # ← uncomment this line

environment:
  - SITE_ADDRESS=localhost
  - TLS_MODE=custom            # ← uncomment this line
  - TLS_CERT=/certs/cert.pem   # ← uncomment this line
  - TLS_KEY=/certs/key.pem     # ← uncomment this line
```

`TLS_MODE` selects the certificate source: `internal` (the default, Caddy's
private CA), `public` (automatic Let's Encrypt), or `custom` (the files above).
A cert and key pair with no `TLS_MODE` is still read as `custom`, so existing
deployments keep working, but set it explicitly in new configuration.

### 4. Restart

```bash
docker compose up --build
```

No more certificate warnings — the browser trusts the mkcert-issued certificate.

## Custom PocketBase Version

Override the default PocketBase version at build time:

```bash
docker compose build --build-arg POCKETBASE_VERSION=0.40.4
```

## Data Persistence & Backups

PocketBase data (database, uploaded files) is stored in a Docker volume named `pb_data`. Data survives container rebuilds.

### Back up data

Stop the stack first for a consistent SQLite copy:

```bash
docker compose stop
docker cp $(docker compose ps -aq gsd):/pb_data ./pb_backup
docker compose start
```

Back up `GSD_TASKS_ENC_KEY` separately; the database is unreadable without it.

### Reset all data

```bash
docker compose down -v
```

> **Warning:** This permanently deletes all PocketBase data including tasks, users, and settings.

## Troubleshooting

### Browser shows certificate warning

Expected with self-signed certificates. Click **Advanced → Proceed** (or equivalent). For trusted certs, follow the mkcert instructions above.

### Port 443 already in use

Change the host port mapping in `docker-compose.yml`:

```yaml
ports:
  - "8443:443"
```

Then access the app at `https://localhost:8443`. Register
`https://localhost:8443/api/gsd/oauth-callback` with each OAuth provider, since
the redirect URL includes the port.

### PocketBase admin not loading

The admin dashboard is not exposed through `https://localhost/_/` by default. Temporarily add `127.0.0.1:8090:8090` to `ports`, restart, and open `http://127.0.0.1:8090/_/`. If the local port still does not respond, wait a few seconds after container start and check logs:

```bash
docker compose logs -f
```

### OAuth not working

OAuth providers must be configured in PocketBase admin (the **users** collection's settings, **Options › OAuth2**). Register `https://localhost/api/gsd/oauth-callback` (or the same path on your custom `SITE_ADDRESS`) as the redirect URL with each provider. This image disables PocketBase's built-in `/api/oauth2-redirect`, because it can deliver a sign-in code to a browser other than the one that started sign-in.

### Build fails during `bun install`

Make sure Docker Desktop has sufficient resources allocated (at least 4 GB RAM). Check **Docker Desktop → Settings → Resources**.
