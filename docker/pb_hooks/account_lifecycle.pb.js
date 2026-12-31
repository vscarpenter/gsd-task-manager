/// <reference path="../pb_data/types.d.ts" />
// Account erasure and task creation share server-side transaction boundaries.
// PocketBase hook callbacks execute in isolated VMs, so every callback keeps
// its dependencies inside its own body.

routerAdd(
  "DELETE",
  "/api/gsd/account",
  (e) => {
    const userId = e.auth.id;

    e.app.runInTransaction((txApp) => {
      const user = txApp.findRecordById("users", userId);

      // Enable secure_delete so deleted task/ciphertext pages are zeroed on commit.
      try {
        txApp.db().newQuery("PRAGMA secure_delete = ON").execute();
      } catch {
        // Test harnesses without raw SQL db() still execute record deletes cleanly.
      }

      // Delete in bounded chunks. Offset remains zero because each pass removes
      // the rows it just found; new writes cannot commit outside this transaction.
      for (const collection of ["tasks", "rotation_staging", "encrypted_tasks", "user_vaults"]) {
        const filterField = collection === "user_vaults" ? "user" : "owner";
        while (true) {
          let rows = [];
          try {
            rows = txApp.findRecordsByFilter(
              collection,
              `${filterField} = {:owner}`,
              "",
              100,
              0,
              { owner: userId },
            );
          } catch {
            break;
          }
          if (!Array.isArray(rows) || rows.length === 0) break;
          for (const row of rows) txApp.delete(row);
        }
      }

      try {
        txApp.db().newQuery("DELETE FROM _gsd_e2ee_cohort WHERE user_id = {:owner}").bind({ owner: userId }).execute();
      } catch {
        // Table absent on pre-E2EE test harnesses.
      }

      txApp.delete(user);
    });

    try {
      e.app.db().newQuery("PRAGMA wal_checkpoint(TRUNCATE)").execute();
    } catch {
      // Best-effort WAL reclamation.
    }

    return e.noContent(204);
  },
  $apis.requireAuth("users"),
);

onRecordCreateExecute((e) => {
  const originalApp = e.app;
  try {
    originalApp.runInTransaction((txApp) => {
      e.app = txApp;
      txApp.findRecordById("users", e.record.getString("owner"));
      e.next();
    });
  } finally {
    e.app = originalApp;
  }
}, "tasks");
