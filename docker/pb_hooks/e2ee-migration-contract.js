// docker/pb_hooks/e2ee-migration-contract.js
// Pure contract logic for GET /api/gsd/e2ee/migration-source,
// POST /api/gsd/e2ee/migrate-batch, POST /api/gsd/e2ee/finalize-migration,
// and POST /api/gsd/e2ee/abort-migration.
"use strict";

function requireMigratingVault(app, userId, common, fail) {
  const vault = common.findUserVault(app, userId);
  if (!vault || vault.getString("state") !== "migrating") {
    if (fail) {
      fail(409, "Account is not currently migrating to end-to-end encryption.", { code: "not_migrating" });
    }
    return null;
  }
  return vault;
}

function migrationSource(e, common, enrichRecordsFn) {
  const userId = e.auth.id;
  if (!requireMigratingVault(e.app, userId, common)) {
    return common.sendJsonError(e, 409, "Account is not currently migrating to end-to-end encryption.", {
      code: "not_migrating",
    });
  }
  const query = e.requestInfo().query || {};
  const page = Math.max(1, parseInt(String(query.page || "1"), 10) || 1);
  const rawPerPage = parseInt(String(query.perPage || "200"), 10) || 200;
  const perPage = Math.min(200, Math.max(1, rawPerPage));
  const offset = (page - 1) * perPage;

  const totalItems = e.app.countRecords("tasks", $dbx.exp("owner = {:owner}", { owner: userId }));
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const records = e.app.findRecordsByFilter(
    "tasks",
    "owner = {:owner}",
    "task_id,id",
    perPage,
    offset,
    { owner: userId },
  );
  // Invoke onRecordEnrich so self-hosted Docker enc:v1: rows are decrypted transparently.
  if (records.length > 0 && typeof enrichRecordsFn === "function") {
    enrichRecordsFn(e, records);
  }
  return e.json(200, {
    page,
    perPage,
    totalItems,
    totalPages,
    items: records,
  });
}

function validateMigrationItem(item, vaultKeyVersion, common) {
  if (!item || typeof item !== "object") throw new BadRequestError("Invalid migration item.");
  if (typeof item.task_id !== "string" || item.task_id.length < 1 || item.task_id.length > 255) {
    throw new BadRequestError("Invalid task_id in migration batch.");
  }
  common.assertValidTimestamp(item.client_updated_at, "client_updated_at");
  if (item.enc_version !== 1) throw new BadRequestError("enc_version must be 1.");
  if (item.key_version !== vaultKeyVersion) throw new BadRequestError("key_version does not match vault.");
  common.assertCiphertext(item.ciphertext);
  return {
    task_id: item.task_id,
    client_updated_at: item.client_updated_at,
    device_id: typeof item.device_id === "string" ? item.device_id.slice(0, 100) : "",
    enc_version: 1,
    key_version: vaultKeyVersion,
    ciphertext: item.ciphertext,
  };
}

function migrateBatch(e, common, nowMs) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Migration batch body is required.");
  common.assertBatchBudget(body.items);

  const callerDevice = typeof body.device_id === "string" ? body.device_id.slice(0, 100) : "";
  const forceTakeover = body.forceTakeover === true;
  const now = nowMs === undefined ? Date.now() : nowMs;
  let upserted = 0;

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireMigratingVault(txApp, userId, common, fail);
    common.checkLease(vault, "migration_leased_until", "migration_device_id", callerDevice, forceTakeover, now, fail);
    const kv = vault.getInt("key_version");
    const encCol = txApp.findCollectionByNameOrId("encrypted_tasks");

    for (const rawItem of body.items) {
      const item = validateMigrationItem(rawItem, kv, common);
      let existing = null;
      try {
        existing = txApp.findFirstRecordByFilter(
          "encrypted_tasks",
          "owner = {:owner} && task_id = {:tid}",
          { owner: userId, tid: item.task_id },
        );
      } catch {
        existing = null;
      }
      if (existing) {
        const existingMs = Date.parse(existing.getString("client_updated_at"));
        const incomingMs = Date.parse(item.client_updated_at);
        if (!Number.isNaN(existingMs) && incomingMs < existingMs) continue;
        existing.set("client_updated_at", item.client_updated_at);
        existing.set("device_id", item.device_id);
        existing.set("enc_version", item.enc_version);
        existing.set("key_version", item.key_version);
        existing.set("ciphertext", item.ciphertext);
        txApp.save(existing);
      } else {
        const rec = new Record(encCol);
        rec.set("owner", userId);
        rec.set("task_id", item.task_id);
        rec.set("client_updated_at", item.client_updated_at);
        rec.set("device_id", item.device_id);
        rec.set("enc_version", item.enc_version);
        rec.set("key_version", item.key_version);
        rec.set("ciphertext", item.ciphertext);
        txApp.save(rec);
      }
      upserted += 1;
    }

    if (callerDevice) vault.set("migration_device_id", callerDevice);
    vault.set("migration_leased_until", common.isoNow(now + common.LEASE_MS));
    txApp.save(vault);
  });
  if (tx.handled) return tx.response;

  return e.json(200, { upserted });
}

function finalizeMigration(e, common, nowMs) {
  const userId = e.auth.id;
  const now = nowMs === undefined ? Date.now() : nowMs;
  let migratedCount = 0;
  let migratedAt = "";

  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireMigratingVault(txApp, userId, common, fail);
    const kv = vault.getInt("key_version");

    // Single O(N) SQL anti-join: fail closed if ANY plaintext task_id lacks a valid encrypted row.
    const missingRow = new DynamicModel({ missing: 0 });
    txApp.db().newQuery(
      "SELECT COUNT(*) AS missing FROM tasks t "
        + "LEFT JOIN encrypted_tasks e "
        + "  ON e.owner = t.owner AND e.task_id = t.task_id "
        + "  AND e.enc_version = 1 AND e.key_version = {:kv} AND length(e.ciphertext) >= {:minLen} "
        + "WHERE t.owner = {:owner} AND e.id IS NULL",
    ).bind({ owner: userId, kv, minLen: common.MIN_CIPHERTEXT_LEN }).one(missingRow);

    if (missingRow.missing > 0) {
      fail(409, "Migration incomplete; upload remaining encrypted tasks first.", {
        code: "migration_incomplete",
        missing: missingRow.missing,
      });
    }

    const totalRow = new DynamicModel({ count: 0 });
    txApp.db().newQuery("SELECT COUNT(*) AS count FROM encrypted_tasks WHERE owner = {:owner}")
      .bind({ owner: userId })
      .one(totalRow);
    migratedCount = totalRow.count;

    // Raw SQL DELETE bypasses PocketBase record delete hooks so ZERO SSE delete
    // events are broadcast to already-open legacy clients!
    common.runSecureDeletePragma(txApp);
    txApp.db().newQuery("DELETE FROM tasks WHERE owner = {:owner}").bind({ owner: userId }).execute();

    migratedAt = common.isoNow(now);
    vault.set("state", "active");
    vault.set("migrated_at", migratedAt);
    vault.set("migration_leased_until", "");
    txApp.save(vault);
  });
  if (tx.handled) return tx.response;

  common.bestEffortWalCheckpoint(e.app);
  return e.json(200, { migratedCount, migratedAt });
}

function abortMigration(e, common) {
  const userId = e.auth.id;
  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = requireMigratingVault(txApp, userId, common, fail);
    common.runSecureDeletePragma(txApp);
    txApp.db().newQuery("DELETE FROM encrypted_tasks WHERE owner = {:owner}").bind({ owner: userId }).execute();
    txApp.delete(vault);
  });
  if (tx.handled) return tx.response;
  common.bestEffortWalCheckpoint(e.app);
  return e.noContent(204);
}

module.exports = {
  migrationSource,
  migrateBatch,
  finalizeMigration,
  abortMigration,
};
