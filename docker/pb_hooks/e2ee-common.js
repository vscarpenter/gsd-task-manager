// docker/pb_hooks/e2ee-common.js
// Shared pure helpers for GSD-E2EE-v1 PocketBase hooks.
"use strict";

const SALT_B64_RE = /^[A-Za-z0-9_-]{43}$/;
const WRAPPED_DEK_B64_RE = /^[A-Za-z0-9_-]{80}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

const PBKDF2_MIN_ITERATIONS = 600000;
const PBKDF2_MAX_ITERATIONS = 5000000;
const MIN_CIPHERTEXT_LEN = 402;
const MAX_CIPHERTEXT_LEN = 2097152;
const MAX_BATCH_ITEMS = 100;
const MAX_BATCH_BODY_BYTES = 4 * 1024 * 1024;
const LEASE_MS = 5 * 60 * 1000;

// Intentionally omits "403", "forbidden", and "auth" so legacy Web does not
// misclassify this into an infinite OAuth re-login loop (error-categorizer.ts).
const E2EE_REQUIRED_MESSAGE =
  "End-to-end encryption is active for this account. Update GSD to continue syncing.";

function throwE2eeRequired() {
  throw new ForbiddenError(E2EE_REQUIRED_MESSAGE);
}

function sendJsonError(e, status, message, data) {
  return e.json(status, { status, message, data: data || {} });
}

function sendE2eeRequired(e) {
  return sendJsonError(e, 403, E2EE_REQUIRED_MESSAGE, { code: "e2ee_required" });
}

function runTxWithJsonErrors(e, fn) {
  let pendingErr = null;
  const fail = (status, message, data) => {
    pendingErr = { status, message, data: data || {} };
    throw new ApiError(status, message);
  };
  try {
    e.app.runInTransaction((txApp) => fn(txApp, fail));
  } catch (err) {
    if (pendingErr) {
      const response = sendJsonError(e, pendingErr.status, pendingErr.message, pendingErr.data);
      return { handled: true, response };
    }
    throw err;
  }
  return { handled: false, response: null };
}

function pbSpaceNow(nowMs) {
  return new Date(nowMs === undefined ? Date.now() : nowMs).toISOString().replace("T", " ");
}

function isoNow(nowMs) {
  return new Date(nowMs === undefined ? Date.now() : nowMs).toISOString();
}

function isE2eeOnlyEnv(getEnv) {
  return String(getEnv("GSD_E2EE_ONLY") || "").toLowerCase() === "true";
}

function isEnrollEnabledForUser(userId, getEnv) {
  if (isE2eeOnlyEnv(getEnv)) return true;
  if (String(getEnv("GSD_E2EE_ENROLL_ENABLED") || "").toLowerCase() === "true") return true;
  const rawList = String(getEnv("GSD_E2EE_ALLOWLIST_IDS") || "");
  if (!rawList) return false;
  const ids = rawList.split(",").map((s) => s.trim()).filter(Boolean);
  return ids.indexOf(userId) !== -1;
}

function findUserVault(app, userId) {
  try {
    return app.findFirstRecordByFilter("user_vaults", "user = {:user}", { user: userId });
  } catch {
    return null;
  }
}

function hasUserVault(app, userId) {
  return findUserVault(app, userId) !== null;
}

function validateKdfAndParams(kdf, params) {
  if (kdf !== "pbkdf2-sha256") {
    throw new BadRequestError("Unsupported KDF algorithm.");
  }
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new BadRequestError("Invalid KDF parameters.");
  }
  const keys = Object.keys(params);
  if (keys.length !== 1 || keys[0] !== "iterations") {
    throw new BadRequestError("Unexpected KDF parameter fields.");
  }
  const iters = params.iterations;
  if (
    typeof iters !== "number"
    || !Number.isInteger(iters)
    || iters < PBKDF2_MIN_ITERATIONS
    || iters > PBKDF2_MAX_ITERATIONS
  ) {
    throw new BadRequestError("PBKDF2 iterations out of bounds.");
  }
  return { iterations: iters };
}

function assertSalt(value, label) {
  if (typeof value !== "string" || !SALT_B64_RE.test(value)) {
    throw new BadRequestError(`Invalid ${label}.`);
  }
}

function assertWrappedDek(value, label) {
  if (typeof value !== "string" || !WRAPPED_DEK_B64_RE.test(value)) {
    throw new BadRequestError(`Invalid ${label}.`);
  }
}

function assertHex64(value, label) {
  if (typeof value !== "string" || !HEX64_RE.test(value)) {
    throw new BadRequestError(`Invalid ${label}.`);
  }
}

function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new BadRequestError(`Invalid ${label}.`);
  }
}

function assertCiphertext(value) {
  if (
    typeof value !== "string"
    || value.length < MIN_CIPHERTEXT_LEN
    || value.length > MAX_CIPHERTEXT_LEN
    || !B64URL_RE.test(value)
  ) {
    throw new BadRequestError("Invalid ciphertext payload.");
  }
}

function assertValidTimestamp(value, label) {
  if (typeof value !== "string" || value.length < 10 || value.length > 64 || Number.isNaN(Date.parse(value))) {
    throw new BadRequestError(`Invalid ${label}.`);
  }
}

function verifyProof(proof, expectedHash, security, fail) {
  const abort = fail || ((status, message) => { throw new ForbiddenError(message); });
  if (typeof proof !== "string" || !SALT_B64_RE.test(proof)) {
    abort(403, "Vault proof of possession failed.", { code: "invalid_vault_proof" });
  }
  const actualHash = security.sha256(proof);
  if (!security.equal(actualHash, expectedHash)) {
    abort(403, "Vault proof of possession failed.", { code: "invalid_vault_proof" });
  }
}

function checkLease(vault, leaseField, deviceField, callerDeviceId, forceTakeover, nowMs, fail) {
  const abort = fail || ((status, message) => { throw new ApiError(status, message); });
  const now = nowMs === undefined ? Date.now() : nowMs;
  const leasedUntil = vault.getString(leaseField);
  const leaseHolder = vault.getString(deviceField);
  if (!leasedUntil || forceTakeover === true) return;
  const expiry = Date.parse(leasedUntil);
  if (!Number.isNaN(expiry) && expiry > now && leaseHolder && callerDeviceId && leaseHolder !== callerDeviceId) {
    abort(423, "Operation is currently leased by another device.", {
      code: "lease_held",
      lease_holder: leaseHolder,
      leased_until: leasedUntil,
    });
  }
}

function runSecureDeletePragma(txApp) {
  txApp.db().newQuery("PRAGMA secure_delete = ON").execute();
}

function bestEffortWalCheckpoint(app) {
  try {
    app.db().newQuery("PRAGMA wal_checkpoint(TRUNCATE)").execute();
  } catch {
    // Best-effort WAL reclamation; never fail an already-committed operation.
  }
}

function ensureCohortTable(app) {
  app.db().newQuery(
    "CREATE TABLE IF NOT EXISTS _gsd_e2ee_cohort ("
      + "user_id TEXT PRIMARY KEY NOT NULL, "
      + "first_plaintext_at TEXT, "
      + "deferred_at TEXT)",
  ).execute();
}

function hasCohortEntry(app, userId) {
  try {
    const row = new DynamicModel({ count: 0 });
    app.db()
      .newQuery("SELECT COUNT(*) AS count FROM _gsd_e2ee_cohort WHERE user_id = {:uid}")
      .bind({ uid: userId })
      .one(row);
    return row.count > 0;
  } catch {
    return false;
  }
}

function serializeVault(record) {
  if (!record) return null;
  let kdfParams = record.get("kdf_params");
  if (typeof kdfParams === "string") {
    try { kdfParams = JSON.parse(kdfParams); } catch { /* keep as-is */ }
  }
  let pendingKdfParams = record.get("pending_kdf_params");
  if (typeof pendingKdfParams === "string" && pendingKdfParams !== "") {
    try { pendingKdfParams = JSON.parse(pendingKdfParams); } catch { /* keep as-is */ }
  }
  const base = {
    id: record.id,
    user: record.getString("user"),
    vault_uuid: record.getString("vault_uuid"),
    state: record.getString("state"),
    vault_version: record.getInt("vault_version"),
    key_version: record.getInt("key_version"),
    passphrase_version: record.getInt("passphrase_version"),
    recovery_version: record.getInt("recovery_version"),
    kdf: record.getString("kdf"),
    kdf_params: kdfParams,
    kdf_salt: record.getString("kdf_salt"),
    recovery_salt: record.getString("recovery_salt"),
    vault_auth_salt: record.getString("vault_auth_salt"),
    wrapped_dek_passphrase: record.getString("wrapped_dek_passphrase"),
    wrapped_dek_recovery: record.getString("wrapped_dek_recovery"),
    vault_auth_hash: record.getString("vault_auth_hash"),
    migration_device_id: record.getString("migration_device_id"),
    migration_leased_until: record.getString("migration_leased_until"),
    migrated_at: record.getString("migrated_at"),
  };
  if (base.state === "rotating") {
    base.pending_key_version = record.getInt("pending_key_version");
    base.pending_passphrase_version = record.getInt("pending_passphrase_version");
    base.pending_recovery_version = record.getInt("pending_recovery_version");
    base.pending_kdf = record.getString("pending_kdf");
    base.pending_kdf_params = pendingKdfParams;
    base.pending_kdf_salt = record.getString("pending_kdf_salt");
    base.pending_recovery_salt = record.getString("pending_recovery_salt");
    base.pending_vault_auth_salt = record.getString("pending_vault_auth_salt");
    base.pending_wrapped_dek_passphrase = record.getString("pending_wrapped_dek_passphrase");
    base.pending_wrapped_dek_recovery = record.getString("pending_wrapped_dek_recovery");
    base.pending_vault_auth_hash = record.getString("pending_vault_auth_hash");
    base.rotation_device_id = record.getString("rotation_device_id");
    base.rotation_leased_until = record.getString("rotation_leased_until");
  }
  return base;
}

function assertBatchBudget(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BATCH_ITEMS) {
    throw new BadRequestError(`Batch must contain between 1 and ${MAX_BATCH_ITEMS} items.`);
  }
  if (JSON.stringify(items).length > MAX_BATCH_BODY_BYTES) {
    throw new ApiError(413, "Batch payload exceeds maximum allowed size.");
  }
}

module.exports = {
  E2EE_REQUIRED_MESSAGE,
  MIN_CIPHERTEXT_LEN,
  MAX_CIPHERTEXT_LEN,
  MAX_BATCH_ITEMS,
  MAX_BATCH_BODY_BYTES,
  LEASE_MS,
  throwE2eeRequired,
  sendJsonError,
  sendE2eeRequired,
  runTxWithJsonErrors,
  pbSpaceNow,
  isoNow,
  isE2eeOnlyEnv,
  isEnrollEnabledForUser,
  findUserVault,
  hasUserVault,
  validateKdfAndParams,
  assertSalt,
  assertWrappedDek,
  assertHex64,
  assertUuid,
  assertCiphertext,
  assertValidTimestamp,
  verifyProof,
  checkLease,
  runSecureDeletePragma,
  bestEffortWalCheckpoint,
  ensureCohortTable,
  hasCohortEntry,
  serializeVault,
  assertBatchBudget,
};
