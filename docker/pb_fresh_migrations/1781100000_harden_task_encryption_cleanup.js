/// <reference path="../pb_data/types.d.ts" />
// Fresh or zero-row E2EE-only databases have no legacy tasks to backfill or
// repair. Record the shipped migration filename as applied without changing
// its immutable source in ../pb_migrations (or requiring GSD_TASKS_ENC_KEY).
migrate((_app) => {}, (_app) => {});
