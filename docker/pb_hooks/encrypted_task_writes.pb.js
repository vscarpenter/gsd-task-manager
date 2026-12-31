/// <reference path="../pb_data/types.d.ts" />
// Atomic CAS writes and create guards for `encrypted_tasks`.

routerAdd(
  "PATCH",
  "/api/gsd/encrypted-tasks/{id}",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/encrypted-task-write-contract.js`);
    return contract.conditionalEncryptedWrite(e, "update", common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "DELETE",
  "/api/gsd/encrypted-tasks/{id}",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/encrypted-task-write-contract.js`);
    return contract.conditionalEncryptedWrite(e, "delete", common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "DELETE",
  "/api/gsd/e2ee/tasks",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/encrypted-task-write-contract.js`);
    return contract.eraseAllEncryptedTasks(e, common);
  },
  $apis.requireAuth("users"),
);

onRecordCreateRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const contract = require(`${__hooks}/encrypted-task-write-contract.js`);
  if (e.auth && !contract.validateEncryptedCreateRequest(e.app, e.auth.id, common)) {
    return common.sendJsonError(e, 409, "Vault is not active for encrypted task creation.", {
      code: "vault_not_active",
    });
  }
  return e.next();
}, "encrypted_tasks");

onRecordCreateExecute((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const contract = require(`${__hooks}/encrypted-task-write-contract.js`);
  const originalApp = e.app;
  try {
    originalApp.runInTransaction((txApp) => {
      e.app = txApp;
      contract.validateEncryptedCreate(txApp, e.record, common);
      e.next();
    });
  } finally {
    e.app = originalApp;
  }
}, "encrypted_tasks");
