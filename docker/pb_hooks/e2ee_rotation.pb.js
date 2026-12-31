/// <reference path="../pb_data/types.d.ts" />
// Full DEK rotation (key_version N -> N+1) endpoints backed by rotation_staging.

routerAdd(
  "POST",
  "/api/gsd/e2ee/rotation/start",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-rotation-contract.js`);
    return contract.startRotation(e, common, $security);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "GET",
  "/api/gsd/e2ee/rotation/source",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-rotation-contract.js`);
    return contract.rotationSource(e, common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/rotation/batch",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-rotation-contract.js`);
    return contract.rotationBatch(e, common);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/rotation/finalize",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-rotation-contract.js`);
    return contract.finalizeRotation(e, common, $security);
  },
  $apis.requireAuth("users"),
);

routerAdd(
  "POST",
  "/api/gsd/e2ee/rotation/abort",
  (e) => {
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const common = require(`${__hooks}/e2ee-common.js`);
    // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
    const contract = require(`${__hooks}/e2ee-rotation-contract.js`);
    return contract.abortRotation(e, common, $security);
  },
  $apis.requireAuth("users"),
);
