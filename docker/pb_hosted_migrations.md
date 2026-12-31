# docker/pb_hosted_migrations

## Overview

This directory holds the isolated PocketBase migrations intended for the hosted EC2 instance (`api.vinny.io`). Hosted deployments must never point at [pb_migrations](./pb_migrations.md), which contains server-side `GSD_TASKS_ENC_KEY` encryption backfills (`1781000000`–`1781200000`).

## Interface

| File | Up | Down |
|---|---|---|
| `1795000000_e2ee_collections.js` | Creates `_gsd_e2ee_cohort` plus `user_vaults`, `encrypted_tasks`, and `rotation_staging` dynamically bound to `users.id` | Deletes `rotation_staging`, `encrypted_tasks`, and `user_vaults` |

## Invariants

- Apply on hosted EC2 via `pocketbase migrate up --dir=/opt/pocketbase/pb_data --migrationsDir=/opt/pocketbase/pb_hosted_migrations --automigrate=false`.
- Idempotent and safe to run against existing databases with live `users` and `tasks` tables.

## Verification

- Run: `bun run test tests/pb/e2ee-migration.test.ts`
