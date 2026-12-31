// docker/pb_hooks/e2ee-vault-contract.js
// Pure contract logic for GET/POST/PATCH /api/gsd/e2ee/vault, POST /api/gsd/e2ee/defer,
// and atomic POST /api/gsd/e2ee/vault/reset.
"use strict";

const FRESH_AUTH_WINDOW_SECONDS = 300;
const DEFAULT_AUTH_DURATION_SECONDS = 30 * 24 * 60 * 60;

function decodeJwtPayload(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bits = "";
    for (let i = 0; i < padded.length; i++) {
      if (padded[i] === "=") break;
      const idx = chars.indexOf(padded[i]);
      if (idx === -1) return null;
      bits += idx.toString(2).padStart(6, "0");
    }
    let text = "";
    for (let i = 0; i + 8 <= bits.length; i += 8) {
      text += String.fromCharCode(parseInt(bits.slice(i, i + 8), 2));
    }
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function checkFreshAuthForReset(e, nowMs) {
  const reqInfo = typeof e.requestInfo === "function" ? e.requestInfo() : null;
  const rawHeader = (reqInfo && reqInfo.headers && reqInfo.headers.authorization)
    || (e.request && e.request.header && typeof e.request.header.get === "function" && e.request.header.get("Authorization"))
    || "";
  const header = String(rawHeader).replace(/^Bearer\s+/i, "").trim();
  const claims = decodeJwtPayload(header);
  if (!claims || typeof claims.exp !== "number") {
    return "Fresh sign-in is required to reset your encrypted vault.";
  }
  let duration = DEFAULT_AUTH_DURATION_SECONDS;
  try {
    const usersCol = e.app.findCollectionByNameOrId("users");
    if (usersCol && usersCol.authToken && typeof usersCol.authToken.duration === "number" && usersCol.authToken.duration > 0) {
      duration = usersCol.authToken.duration;
    }
  } catch {
    // Fall back to default duration.
  }
  const issuedAtSec = claims.exp - duration;
  const nowSec = Math.floor((nowMs === undefined ? Date.now() : nowMs) / 1000);
  if (nowSec - issuedAtSec > FRESH_AUTH_WINDOW_SECONDS) {
    return "Please sign in again before resetting your encrypted vault.";
  }
  return null;
}

function countLegacyTasks(app, userId) {
  try {
    return app.countRecords("tasks", $dbx.exp("owner = {:owner}", { owner: userId }));
  } catch {
    return 0;
  }
}

function validateNewVaultPayload(payload, common) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new BadRequestError("Vault payload is required.");
  }
  common.assertUuid(payload.vault_uuid, "vault_uuid");
  const kdfParams = common.validateKdfAndParams(payload.kdf, payload.kdf_params);
  common.assertSalt(payload.kdf_salt, "kdf_salt");
  common.assertSalt(payload.recovery_salt, "recovery_salt");
  common.assertSalt(payload.vault_auth_salt, "vault_auth_salt");
  common.assertWrappedDek(payload.wrapped_dek_passphrase, "wrapped_dek_passphrase");
  common.assertWrappedDek(payload.wrapped_dek_recovery, "wrapped_dek_recovery");
  common.assertHex64(payload.vault_auth_hash, "vault_auth_hash");
  const deviceId = typeof payload.device_id === "string" ? payload.device_id.slice(0, 100) : "";
  return {
    vault_uuid: payload.vault_uuid,
    kdf: payload.kdf,
    kdf_params: kdfParams,
    kdf_salt: payload.kdf_salt,
    recovery_salt: payload.recovery_salt,
    vault_auth_salt: payload.vault_auth_salt,
    wrapped_dek_passphrase: payload.wrapped_dek_passphrase,
    wrapped_dek_recovery: payload.wrapped_dek_recovery,
    vault_auth_hash: payload.vault_auth_hash,
    device_id: deviceId,
  };
}

function resolveAccountMode(e, vault, common, getEnv) {
  if (vault) return "e2ee";
  if (common.isE2eeOnlyEnv(getEnv)) return "e2ee_required";
  const cutoffRaw = String(getEnv("GSD_E2EE_DEFAULT_NEW_ACCOUNTS_AFTER") || "").trim();
  if (!cutoffRaw) return "legacy_opt_in";
  const cutoffMs = Date.parse(cutoffRaw);
  if (Number.isNaN(cutoffMs)) return "legacy_opt_in";
  const createdRaw = String(e.auth.getDateTime ? e.auth.getDateTime("created") : e.auth.getString("created")).replace(" ", "T");
  const createdMs = Date.parse(createdRaw);
  if (Number.isNaN(createdMs) || createdMs < cutoffMs) return "legacy_opt_in";
  if (countLegacyTasks(e.app, e.auth.id) > 0) return "legacy_opt_in";
  if (common.hasCohortEntry(e.app, e.auth.id)) return "legacy_opt_in";
  return "new_e2ee_default";
}

function getVault(e, common, getEnv) {
  const userId = e.auth.id;
  const vault = common.findUserVault(e.app, userId);
  return e.json(200, {
    hasVault: vault !== null,
    enrollEnabled: common.isEnrollEnabledForUser(userId, getEnv),
    accountMode: resolveAccountMode(e, vault, common, getEnv),
    vault: common.serializeVault(vault),
  });
}

function deferE2ee(e, common, getEnv, nowMs) {
  if (common.isE2eeOnlyEnv(getEnv)) {
    return common.sendE2eeRequired(e);
  }
  common.ensureCohortTable(e.app);
  const now = common.isoNow(nowMs);
  e.app.db().newQuery(
    "INSERT INTO _gsd_e2ee_cohort (user_id, deferred_at) VALUES ({:uid}, {:now}) "
      + "ON CONFLICT(user_id) DO UPDATE SET deferred_at = excluded.deferred_at",
  ).bind({ uid: e.auth.id, now }).execute();
  return e.noContent(204);
}

function insertVaultRecord(txApp, userId, validated, state, nowMs, common) {
  const col = txApp.findCollectionByNameOrId("user_vaults");
  const rec = new Record(col);
  const now = nowMs === undefined ? Date.now() : nowMs;
  rec.set("user", userId);
  rec.set("vault_uuid", validated.vault_uuid);
  rec.set("state", state);
  rec.set("vault_version", 1);
  rec.set("key_version", 1);
  rec.set("passphrase_version", 1);
  rec.set("recovery_version", 1);
  rec.set("kdf", validated.kdf);
  rec.set("kdf_params", validated.kdf_params);
  rec.set("kdf_salt", validated.kdf_salt);
  rec.set("recovery_salt", validated.recovery_salt);
  rec.set("vault_auth_salt", validated.vault_auth_salt);
  rec.set("wrapped_dek_passphrase", validated.wrapped_dek_passphrase);
  rec.set("wrapped_dek_recovery", validated.wrapped_dek_recovery);
  rec.set("vault_auth_hash", validated.vault_auth_hash);
  rec.set("migration_device_id", state === "migrating" ? validated.device_id : "");
  rec.set("migration_leased_until", state === "migrating" ? common.isoNow(now + common.LEASE_MS) : "");
  rec.set("migrated_at", state === "active" ? common.isoNow(now) : "");
  txApp.save(rec);
  return rec;
}

function createVault(e, common, getEnv, nowMs) {
  const userId = e.auth.id;
  if (!common.isEnrollEnabledForUser(userId, getEnv)) {
    return common.sendJsonError(e, 403, "End-to-end encryption enrollment is not enabled yet.", {
      code: "enroll_disabled",
    });
  }
  const validated = validateNewVaultPayload(e.requestInfo().body, common);
  let created = null;
  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    if (common.hasUserVault(txApp, userId)) {
      fail(409, "Encryption vault already exists for this account.", { code: "vault_exists" });
    }
    const taskCount = countLegacyTasks(txApp, userId);
    const state = taskCount > 0 ? "migrating" : "active";
    created = insertVaultRecord(txApp, userId, validated, state, nowMs, common);
  });
  if (tx.handled) return tx.response;
  return e.json(201, { vault: common.serializeVault(created) });
}

function updateVault(e, common, security) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || typeof body !== "object") throw new BadRequestError("Vault update body is required.");
  if (!Number.isInteger(body.expected_vault_version) || body.expected_vault_version < 1) {
    throw new BadRequestError("expected_vault_version is required.");
  }
  common.assertHex64(body.next_auth_hash, "next_auth_hash");

  const hasPass = body.wrapped_dek_passphrase !== undefined;
  const hasRec = body.wrapped_dek_recovery !== undefined;
  if (!hasPass && !hasRec) {
    throw new BadRequestError("At least one wrapped DEK slot must be updated.");
  }

  let updated = null;
  const tx = common.runTxWithJsonErrors(e, (txApp, fail) => {
    const vault = common.findUserVault(txApp, userId);
    if (!vault) throw new NotFoundError();
    if (vault.getString("state") !== "active") {
      fail(409, "Vault cannot be updated while migration or key rotation is in progress.", {
        code: "vault_busy",
      });
    }
    if (vault.getInt("vault_version") !== body.expected_vault_version) {
      fail(412, "Vault version changed; refresh and retry.", { code: "vault_version_conflict" });
    }
    common.verifyProof(body.auth_proof, vault.getString("vault_auth_hash"), security, fail);

    if (hasPass) {
      const kdfParams = common.validateKdfAndParams(body.kdf, body.kdf_params);
      common.assertSalt(body.kdf_salt, "kdf_salt");
      common.assertWrappedDek(body.wrapped_dek_passphrase, "wrapped_dek_passphrase");
      vault.set("kdf", body.kdf);
      vault.set("kdf_params", kdfParams);
      vault.set("kdf_salt", body.kdf_salt);
      vault.set("wrapped_dek_passphrase", body.wrapped_dek_passphrase);
      vault.set("passphrase_version", vault.getInt("passphrase_version") + 1);
    }
    if (hasRec) {
      common.assertSalt(body.recovery_salt, "recovery_salt");
      common.assertWrappedDek(body.wrapped_dek_recovery, "wrapped_dek_recovery");
      vault.set("recovery_salt", body.recovery_salt);
      vault.set("wrapped_dek_recovery", body.wrapped_dek_recovery);
      vault.set("recovery_version", vault.getInt("recovery_version") + 1);
    }
    vault.set("vault_version", vault.getInt("vault_version") + 1);
    vault.set("vault_auth_hash", body.next_auth_hash);
    txApp.save(vault);
    updated = vault;
  });
  if (tx.handled) return tx.response;
  return e.json(200, { vault: common.serializeVault(updated) });
}

function resetVault(e, common, nowMs) {
  const userId = e.auth.id;
  const body = e.requestInfo().body;
  if (!body || body.confirm !== "RESET_VAULT") {
    throw new BadRequestError('Explicit confirmation "RESET_VAULT" is required.');
  }
  const freshErr = checkFreshAuthForReset(e, nowMs);
  if (freshErr) {
    return common.sendJsonError(e, 403, freshErr, { code: "fresh_auth_required" });
  }
  const validated = validateNewVaultPayload(body.vault, common);

  let created = null;
  const tx = common.runTxWithJsonErrors(e, (txApp) => {
    common.runSecureDeletePragma(txApp);
    txApp.db().newQuery("DELETE FROM rotation_staging WHERE owner = {:owner}").bind({ owner: userId }).execute();
    txApp.db().newQuery("DELETE FROM encrypted_tasks WHERE owner = {:owner}").bind({ owner: userId }).execute();
    const existing = common.findUserVault(txApp, userId);
    if (existing) {
      if (existing.getString("vault_uuid") === validated.vault_uuid) {
        throw new BadRequestError("Reset vault must use a new vault_uuid.");
      }
      txApp.delete(existing);
    }
    const legacyCount = countLegacyTasks(txApp, userId);
    const state = legacyCount > 0 ? "migrating" : "active";
    created = insertVaultRecord(txApp, userId, validated, state, nowMs, common);
  });
  if (tx.handled) return tx.response;
  common.bestEffortWalCheckpoint(e.app);
  return e.json(200, { vault: common.serializeVault(created) });
}

module.exports = {
  FRESH_AUTH_WINDOW_SECONDS,
  decodeJwtPayload,
  getVault,
  deferE2ee,
  createVault,
  updateVault,
  resetVault,
};
