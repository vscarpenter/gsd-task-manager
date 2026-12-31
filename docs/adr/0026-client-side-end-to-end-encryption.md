# 0026: Client-side zero-knowledge end-to-end encryption (`GSD-E2EE-v1`)

| Field | Value |
|---|---|
| Date | 2026-12-31 |
| Status | Accepted (Phased Rollout — amends ADR 0016 once live on `api.vinny.io`) |
| Deciders | Vinny Carpenter |
| Related | ADR 0002 (PocketBase cloud sync), ADR 0016 (Hosted sync defers field encryption), ADR 0021 (Atomic task mutations), `tests/fixtures/cross-platform/e2ee-crypto-corpus.json` |

## Context

ADR 0016 documented that the hosted sync server (`https://api.vinny.io`) stores
task content in plaintext, while the self-hosted Docker image applies
server-side field encryption (`GSD_TASKS_ENC_KEY`) whose key resides on the same
host as SQLite. True zero-knowledge privacy — where the sync server operator
and database backups can never read task titles, descriptions, tags, subtasks,
dependencies, or time logs — requires encrypting task payloads on the client
before upload.

GSD ships across six platforms with staggered release and store-approval
cadences (Web PWA, iOS/iPadOS/Mac Catalyst + Share Extension, Android, Linux
Omarchy Qt6/CLI, MCP Server, and PocketBase backend). Upgrading in place
without breaking un-updated clients or risking silent data loss during
migration requires a dual-mode server and client protocol gated by a server-side
enrollment switch.

## Decision

Adopt the **`GSD-E2EE-v1`** client-side encryption protocol across all six
platforms, rolled out in three safety-gated phases:

1. **Cryptographic design (`GSD-E2EE-v1`):**
   - Per-account random 256-bit Data Encryption Key (`DEK`).
   - Dual wrapping stored in a new PocketBase `user_vaults` collection:
     - **Passphrase KEK:** `PBKDF2-HMAC-SHA256` (600,000 iterations, NFC-normalized UTF-8, 32-byte salt) wrapping the DEK with AES-256-GCM and length-prefixed (`encodeLP`) AAD binding user, vault UUID, key/passphrase versions, and KDF parameters.
     - **Recovery Key KEK:** 256-bit random key encoded as 56 Crockford Base32 characters (`GSD1-XXXX-...` including a 24-bit SHA-256 domain-separated checksum) stretched via `HKDF-SHA256` with 32-byte salt and `encodeLP` info/AAD.
   - **Per-record task encryption (`encrypted_tasks` collection):**
     - `HKDF-SHA256(DEK, 16-byte record_salt, encodeLP(["gsd:task-cek:v1", owner, key_version, enc_version]))` derives a unique Content Encryption Key per write.
     - Plaintext JSON payload (`v: 1`) is padded to 256-byte buckets up to 4,096 bytes and 1,024-byte buckets above that (`4-byte BE length || utf8 || zero-pad`) to reduce length side channels.
     - Encrypted with AES-256-GCM using a 12-byte random IV and `encodeLP` AAD binding `owner`, `task_id`, raw `client_updated_at`, `enc_version`, and `key_version`.
     - Unencrypted routing metadata is strictly minimized to `owner`, `task_id`, `client_updated_at`, `device_id`, `enc_version`, `key_version`, `created`, and `updated`.
   - **Cross-platform parity:** All five client implementations (WebCrypto, Node `crypto`, Apple `CryptoKit`/`CommonCrypto`, Android JCA, Linux OpenSSL) must pass the byte-identical vector corpus pinned at `tests/fixtures/cross-platform/e2ee-crypto-corpus.json`.

2. **Server contracts & backward compatibility:**
   - New collections `user_vaults`, `encrypted_tasks`, `rotation_staging`, and `user_e2ee_cohort` ship in Phase 0 alongside existing plaintext `tasks`.
   - Enrollment is server-gated via `GSD_E2EE_ENROLL_ENABLED` (default `false` in Phase 0/1) and `GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER` (default far future).
   - Existing legacy accounts remain plaintext opt-in indefinitely (`legacy_opt_in`); post-cutoff new accounts default to E2EE (`new_e2ee_default`).
   - Once a user has a vault, plaintext `tasks` routes fail closed with HTTP `403` and an actionable upgrade message without triggering legacy logout loops.
   - Migration finalization removes legacy `tasks` rows via direct SQL (`PRAGMA secure_delete = ON` + `DELETE FROM tasks WHERE owner = ...` + `WAL` checkpoint) so legacy SSE subscribers never observe spurious `delete` events that could wipe local tasks.
   - All vault mutations and DEK rotations (`key_version` N → N+1) require a single-use HKDF proof-of-possession (`vault_auth_hash`) and atomic CAS on `vault_version`. DEK rotation uses `rotation_staging` for zero-offset drain, lossless abort, and atomic swap.
   - Self-hosted Docker deployments may omit `GSD_TASKS_ENC_KEY` only when `GSD_E2EE_ONLY=true` **and** `tasks` contains zero rows (via `docker/docker-compose.e2ee-only.yml`).

3. **Device key storage & passphrase recovery:**
   - Web stores a non-extractable AES-GCM `CryptoKey` (and HMAC/HKDF-derived wrap or unwrapped handle per browser capability) in IndexedDB (`encryptionKeys` store, Dexie v18), with a RAM-only fallback for Safari Private Browsing.
   - Native mobile/desktop apps store the DEK in OS keychains (iOS/macOS App Group Keychain `AfterFirstUnlockThisDeviceOnly`, Android Keystore-backed DataStore excluded from cloud backup, Linux Secret Service / `0600` file) and support unlocked-device passphrase recovery gated by OS owner verification (Apple `LAContext`, Android `BiometricPrompt`, packaged Linux Polkit `auth_self`).
   - MCP server reads an owner-only `0600` key file (`GSD_ENCRYPTION_KEY_FILE`, created by `gsd-mcp-server --setup`) and hot-reloads on DEK rotation without restarting.

## Truthfulness Gate (Relationship to ADR 0016)

Public claims on `SECURITY.md`, `/about`, and `gsdtaskmanager.com` remain
governed by ADR 0016 until Phase 2 flips `GSD_E2EE_ENROLL_ENABLED=true` on live
`https://api.vinny.io` after all platform clients ship E2EE support. Once live
in production, ADR 0016 will be marked superseded by this ADR and the public
security posture statements updated together with
`tests/data/documentation-currentness.test.ts`.

## Consequences

- **Stronger privacy:** Neither the sync server, database backups, nor transport proxies can read encrypted task content.
- **Zero-knowledge recovery tradeoff:** If a user loses both their encryption passphrase and their 56-character Recovery Key across all unlocked devices, encrypted cloud data cannot be recovered by the operator; users must reset their vault and re-upload from a local device or backup.
- **Operational discipline:** Every platform must validate `e2ee-crypto-corpus.json` in CI before shipping, and server-side enrollment stays off until mobile/desktop store approvals clear.
