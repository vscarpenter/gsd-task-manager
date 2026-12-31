/// <reference path="../pb_data/types.d.ts" />
// Plaintext-to-E2EE migration endpoints.

routerAdd(
  "GET",
  "/api/gsd/e2ee/migration-source",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-migration-contract.js`);
    return contract.migrationSource(e, common, (ev, records) => $apis.enrichRecords(ev, records));
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/migrate-batch",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-migration-contract.js`);
    return contract.migrateBatch(e, common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/finalize-migration",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-migration-contract.js`);
    return contract.finalizeMigration(e, common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/abort-migration",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-migration-contract.js`);
    return contract.abortMigration(e, common);
  },
  $apis.requireAuth("users"),
);
