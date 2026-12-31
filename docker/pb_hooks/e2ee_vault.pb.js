/// <reference path="../pb_data/types.d.ts" />
// Authenticated E2EE vault lifecycle endpoints.

routerAdd(
  "GET",
  "/api/gsd/e2ee/vault",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-vault-contract.js`);
    return contract.getVault(e, common, (name) => $os.getenv(name));
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/defer",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-vault-contract.js`);
    return contract.deferE2ee(e, common, (name) => $os.getenv(name));
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/vault",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-vault-contract.js`);
    return contract.createVault(e, common, (name) => $os.getenv(name));
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "PATCH",
  "/api/gsd/e2ee/vault",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-vault-contract.js`);
    return contract.updateVault(e, common, $security);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/vault/reset",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-vault-contract.js`);
    return contract.resetVault(e, common);
  },
  $apis.requireAuth("users"),
);
