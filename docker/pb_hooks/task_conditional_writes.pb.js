/// <reference path="../pb_data/types.d.ts" />
routerAdd("PATCH", "/api/gsd/tasks/{id}", (e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const contract = require(`${__hooks}/task-write-contract.js`);
  const getEnv = (name) => $os.getenv(name);
  return contract.conditionalWrite(e, "update", (txApp, userId, fail) => {
    if (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(txApp, userId)) {
      fail(403, common.E2EE_REQUIRED_MESSAGE, { code: "e2ee_required" });
    }
  });
}, $apis.requireAuth("users"));

routerAdd("DELETE", "/api/gsd/tasks/{id}", (e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const contract = require(`${__hooks}/task-write-contract.js`);
  const getEnv = (name) => $os.getenv(name);
  return contract.conditionalWrite(e, "delete", (txApp, userId, fail) => {
    if (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(txApp, userId)) {
      fail(403, common.E2EE_REQUIRED_MESSAGE, { code: "e2ee_required" });
    }
  });
}, $apis.requireAuth("users"));
