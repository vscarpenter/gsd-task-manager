/// <reference path="../pb_data/types.d.ts" />
// Protects plaintext `tasks` once an account has a `user_vaults` record or when
// GSD_E2EE_ONLY=true is configured. Also maintains `_gsd_e2ee_cohort` and
// suppresses `tasks` SSE frames for E2EE accounts without causing legacy
// reconnect storms.

onBootstrap((e) => {
  e.next();
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  common.runSecureDeletePragma(e.app);
  common.ensureCohortTable(e.app);
});

onRecordsListRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  if (e.auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, e.auth.id))) {
    return common.sendE2eeRequired(e);
  }
  return e.next();
}, "tasks");

onRecordViewRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  if (e.auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, e.auth.id))) {
    return common.sendE2eeRequired(e);
  }
  return e.next();
}, "tasks");

onRecordCreateRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  if (e.auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, e.auth.id))) {
    return common.sendE2eeRequired(e);
  }
  return e.next();
}, "tasks");

onRecordUpdateRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  if (e.auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, e.auth.id))) {
    return common.sendE2eeRequired(e);
  }
  return e.next();
}, "tasks");

onRecordDeleteRequest((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  if (e.auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, e.auth.id))) {
    return common.sendE2eeRequired(e);
  }
  return e.next();
}, "tasks");

onRecordCreateExecute((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  const owner = e.record.getString("owner");
  const originalApp = e.app;
  try {
    originalApp.runInTransaction((txApp) => {
      e.app = txApp;
      if (common.isE2eeOnlyEnv(getEnv) || (owner && common.hasUserVault(txApp, owner))) {
        common.throwE2eeRequired();
      }
      e.next();
      if (owner) {
        common.ensureCohortTable(txApp);
        txApp.db().newQuery(
          "INSERT OR IGNORE INTO _gsd_e2ee_cohort (user_id, first_plaintext_at) VALUES ({:uid}, {:now})",
        ).bind({ uid: owner, now: common.isoNow() }).execute();
      }
    });
  } finally {
    e.app = originalApp;
  }
}, "tasks");

onRecordUpdateExecute((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const getEnv = (name) => $os.getenv(name);
  const owner = e.record.getString("owner");
  const originalApp = e.app;
  try {
    originalApp.runInTransaction((txApp) => {
      e.app = txApp;
      if (common.isE2eeOnlyEnv(getEnv) || (owner && common.hasUserVault(txApp, owner))) {
        common.throwE2eeRequired();
      }
      e.next();
    });
  } finally {
    e.app = originalApp;
  }
}, "tasks");

// Quietly accept legacy `tasks` SSE subscriptions (204) so un-upgraded clients
// stay idle at 0 req/min instead of reconnect-storming, while onRealtimeMessageSend
// drops every `tasks` event for E2EE accounts.
onRealtimeSubscribeRequest((e) => {
  e.next();
});

onRealtimeMessageSend((e) => {
  // react-doctor-disable-next-line react-doctor/no-dynamic-import-path -- PocketBase hook idiom
  const common = require(`${__hooks}/e2ee-common.js`);
  const msgName = e.message && typeof e.message.name === "string" ? e.message.name : "";
  const topic = msgName.split("?")[0].split("/")[0];
  let tasksColId = "";
  try {
    tasksColId = e.app.findCollectionByNameOrId("tasks").id;
  } catch {
    tasksColId = "";
  }
  if (topic === "tasks" || (tasksColId && topic === tasksColId)) {
    const auth = e.client ? e.client.get("auth") : null;
    const getEnv = (name) => $os.getenv(name);
    if (auth && (common.isE2eeOnlyEnv(getEnv) || common.hasUserVault(e.app, auth.id))) {
      return;
    }
  }
  e.next();
});
