#!/usr/bin/env bash
#
# Create the PocketBase 'tasks' collection with the correct schema
# for GSD Task Manager sync.
#
# Both LWW and pull cursors use the app-owned `client_updated_at` field.
# PocketBase `created` / `updated` values may exist for diagnostics, but clients
# must never reference them in sort, filter, or index expressions.
#
# Prerequisites:
#   - PocketBase server running at $PB_URL (default: https://api.vinny.io)
#   - Superuser credentials: set PB_ADMIN_EMAIL and PB_ADMIN_PASSWORD env vars
#     (PocketBase v0.23+ uses _superusers collection for admin auth)
#
# Usage:
#   PB_ADMIN_EMAIL=admin@example.com PB_ADMIN_PASSWORD=secret ./scripts/setup-pocketbase-collections.sh
#
set -euo pipefail

PB_URL="${PB_URL:-https://api.vinny.io}"

if [[ -z "${PB_ADMIN_EMAIL:-}" || -z "${PB_ADMIN_PASSWORD:-}" ]]; then
  echo "Error: Set PB_ADMIN_EMAIL and PB_ADMIN_PASSWORD environment variables"
  echo ""
  echo "Usage:"
  echo "  PB_ADMIN_EMAIL=admin@example.com PB_ADMIN_PASSWORD=secret $0"
  exit 1
fi

for cmd in curl mktemp python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: Required command not found: $cmd"
    exit 1
  fi
done

AUTH_PAYLOAD_FILE=$(mktemp)
COLLECTION_PAYLOAD_FILE=$(mktemp)
COLLECTION_CURL_CONFIG=$(mktemp)
chmod 600 "$AUTH_PAYLOAD_FILE" "$COLLECTION_PAYLOAD_FILE" "$COLLECTION_CURL_CONFIG"
trap 'rm -f "$AUTH_PAYLOAD_FILE" "$COLLECTION_PAYLOAD_FILE" "$COLLECTION_CURL_CONFIG"' EXIT

echo "==> Authenticating with PocketBase at $PB_URL..."

python3 - "$AUTH_PAYLOAD_FILE" <<'PY'
import json
import os
import sys

with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump(
        {
            "identity": os.environ["PB_ADMIN_EMAIL"],
            "password": os.environ["PB_ADMIN_PASSWORD"],
        },
        handle,
    )
PY

# PocketBase v0.23+ uses _superusers collection for admin auth
AUTH_RESPONSE=$(curl -s -X POST "$PB_URL/api/collections/_superusers/auth-with-password" \
  -H "Content-Type: application/json" \
  --data-binary @"$AUTH_PAYLOAD_FILE")

TOKEN=$(echo "$AUTH_RESPONSE" | python3 -c "import sys,json; print(json.load(sys.stdin).get('token',''))" 2>/dev/null)

if [[ -z "$TOKEN" ]]; then
  echo "Error: Authentication failed. Check your admin credentials."
  echo "Response: $AUTH_RESPONSE"
  exit 1
fi

echo "==> Authenticated. Creating 'tasks' collection..."

cat > "$COLLECTION_CURL_CONFIG" <<EOF
header = "Content-Type: application/json"
header = "Authorization: $TOKEN"
EOF

# Create the tasks collection with all fields matching PBTaskRecord
cat > "$COLLECTION_PAYLOAD_FILE" <<'ENDJSON'
{
  "name": "tasks",
  "type": "base",
  "system": false,
  "listRule": "@request.auth.id != \"\" && owner = @request.auth.id",
  "viewRule": "@request.auth.id != \"\" && owner = @request.auth.id",
  "createRule": "@request.auth.id != \"\" && owner = @request.auth.id",
  "updateRule": "@request.auth.id != \"\" && owner = @request.auth.id && (@request.body.owner:isset = false || @request.body.owner = owner)",
  "deleteRule": "@request.auth.id != \"\" && owner = @request.auth.id",
  "fields": [
    {
      "name": "task_id",
      "type": "text",
      "required": true,
      "system": false,
      "options": {
        "min": 1,
        "max": 255
      }
    },
    {
      "name": "owner",
      "type": "text",
      "required": true,
      "system": false,
      "options": {
        "min": 1,
        "max": 255
      }
    },
    {
      "name": "title",
      "type": "text",
      "required": true,
      "system": false,
      "options": {
        "min": 1,
        "max": 500
      }
    },
    {
      "name": "description",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 5000
      }
    },
    {
      "name": "urgent",
      "type": "bool",
      "required": false,
      "system": false,
      "options": {}
    },
    {
      "name": "important",
      "type": "bool",
      "required": false,
      "system": false,
      "options": {}
    },
    {
      "name": "quadrant",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50,
        "pattern": "^(urgent-important|not-urgent-important|urgent-not-important|not-urgent-not-important)$"
      }
    },
    {
      "name": "due_date",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "completed",
      "type": "bool",
      "required": false,
      "system": false,
      "options": {}
    },
    {
      "name": "completed_at",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "recurrence",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50,
        "pattern": "^(none|daily|weekly|monthly)$"
      }
    },
    {
      "name": "tags",
      "type": "json",
      "required": false,
      "system": false,
      "options": {
        "maxSize": 10000
      }
    },
    {
      "name": "subtasks",
      "type": "json",
      "required": false,
      "system": false,
      "options": {
        "maxSize": 50000
      }
    },
    {
      "name": "dependencies",
      "type": "json",
      "required": false,
      "system": false,
      "options": {
        "maxSize": 10000
      }
    },
    {
      "name": "notification_enabled",
      "type": "bool",
      "required": false,
      "system": false,
      "options": {}
    },
    {
      "name": "notification_sent",
      "type": "bool",
      "required": false,
      "system": false,
      "options": {}
    },
    {
      "name": "notify_before",
      "type": "number",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": null,
        "noDecimal": true
      }
    },
    {
      "name": "last_notification_at",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "estimated_minutes",
      "type": "number",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": null,
        "noDecimal": true
      }
    },
    {
      "name": "time_spent",
      "type": "number",
      "required": false,
      "system": false,
      "options": {
        "min": 0,
        "max": null,
        "noDecimal": true
      }
    },
    {
      "name": "time_entries",
      "type": "json",
      "required": false,
      "system": false,
      "options": {
        "maxSize": 100000
      }
    },
    {
      "name": "saved_at",
      "type": "text",
      "required": false,
      "system": false,
      "options": { "min": null, "max": 50 }
    },
    {
      "name": "focus_date",
      "type": "text",
      "required": false,
      "system": false,
      "max": 10,
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
    },
    {
      "name": "focus_rank",
      "type": "number",
      "required": false,
      "system": false,
      "min": 0,
      "max": 3,
      "onlyInt": true
    },
    {
      "name": "snoozed_until",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "client_updated_at",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "client_created_at",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 50
      }
    },
    {
      "name": "device_id",
      "type": "text",
      "required": false,
      "system": false,
      "options": {
        "min": null,
        "max": 100
      }
    },
    {
      "name": "created",
      "type": "autodate",
      "onCreate": true,
      "onUpdate": false
    },
    {
      "name": "updated",
      "type": "autodate",
      "onCreate": true,
      "onUpdate": true
    }
  ],
  "indexes": [
    "CREATE INDEX idx_tasks_owner ON tasks (owner)",
    "CREATE UNIQUE INDEX idx_tasks_task_id_owner ON tasks (task_id, owner)",
    "CREATE INDEX idx_tasks_client_updated ON tasks (client_updated_at)"
  ]
}
ENDJSON

RESPONSE=$(curl -s -X POST "$PB_URL/api/collections" \
  --config "$COLLECTION_CURL_CONFIG" \
  --data-binary @"$COLLECTION_PAYLOAD_FILE")

# Check for success
if echo "$RESPONSE" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id')" 2>/dev/null; then
  COLLECTION_ID=$(echo "$RESPONSE" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
  echo "==> Success! 'tasks' collection created (ID: $COLLECTION_ID)"
  echo ""
  echo "Collection has:"
  echo "  - 28 fields matching PBTaskRecord schema"
  echo "  - API rules: authenticated users can only access their own tasks"
  echo "  - Indexes: owner, task_id+owner (unique), updated"
  echo ""
else
  echo "Error creating collection:"
  echo "$RESPONSE" | python3 -m json.tool 2>/dev/null || echo "$RESPONSE"
  exit 1
fi

# Idempotently ensure GSD-E2EE-v1 collections exist when the `users` collection is present
# (Docker installs already create these via 1795000000_e2ee_collections.js; this fallback
# covers manual non-Docker PocketBase setups).
USERS_RESPONSE=$(curl -s "$PB_URL/api/collections/users" --config "$COLLECTION_CURL_CONFIG" || true)
USERS_ID=$(echo "$USERS_RESPONSE" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('id',''))" 2>/dev/null || true)

if [[ -n "$USERS_ID" ]]; then
  ensure_e2ee_collection() {
    local col_name="$1"
    local payload="$2"
    local existing
    existing=$(curl -s -o /dev/null -w "%{http_code}" "$PB_URL/api/collections/$col_name" --config "$COLLECTION_CURL_CONFIG")
    if [[ "$existing" == "200" ]]; then
      echo "==> '$col_name' collection already exists (skipping)"
      return 0
    fi
    printf '%s' "$payload" > "$COLLECTION_PAYLOAD_FILE"
    local create_res
    create_res=$(curl -s -X POST "$PB_URL/api/collections" --config "$COLLECTION_CURL_CONFIG" --data-binary @"$COLLECTION_PAYLOAD_FILE")
    if echo "$create_res" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id')" 2>/dev/null; then
      echo "==> Created '$col_name' collection"
    else
      echo "Error creating '$col_name' collection:"
      echo "$create_res" | python3 -m json.tool 2>/dev/null || echo "$create_res"
      exit 1
    fi
  }

  ensure_e2ee_collection "user_vaults" "$(python3 - "$USERS_ID" <<'PY'
import json, sys
users_id = sys.argv[1]
print(json.dumps({
  "name": "user_vaults",
  "type": "base",
  "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
  "fields": [
    {"name": "user", "type": "relation", "collectionId": users_id, "maxSelect": 1, "required": True, "cascadeDelete": True},
    {"name": "vault_uuid", "type": "text", "required": True, "min": 36, "max": 36},
    {"name": "state", "type": "select", "required": True, "maxSelect": 1, "values": ["migrating", "active", "rotating"]},
    {"name": "vault_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "key_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "passphrase_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "recovery_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "kdf", "type": "select", "required": True, "maxSelect": 1, "values": ["pbkdf2-sha256", "argon2id"]},
    {"name": "kdf_params", "type": "json", "required": True, "maxSize": 1024},
    {"name": "kdf_salt", "type": "text", "required": True, "min": 43, "max": 43},
    {"name": "recovery_salt", "type": "text", "required": True, "min": 43, "max": 43},
    {"name": "vault_auth_salt", "type": "text", "required": True, "min": 43, "max": 43},
    {"name": "wrapped_dek_passphrase", "type": "text", "required": True, "min": 80, "max": 80},
    {"name": "wrapped_dek_recovery", "type": "text", "required": True, "min": 80, "max": 80},
    {"name": "vault_auth_hash", "type": "text", "required": True, "min": 64, "max": 64},
    {"name": "migration_device_id", "type": "text", "max": 100},
    {"name": "migration_leased_until", "type": "text", "max": 64},
    {"name": "migrated_at", "type": "text", "max": 64},
    {"name": "pending_key_version", "type": "number", "min": 0, "onlyInt": True},
    {"name": "pending_passphrase_version", "type": "number", "min": 0, "onlyInt": True},
    {"name": "pending_recovery_version", "type": "number", "min": 0, "onlyInt": True},
    {"name": "pending_kdf", "type": "text", "max": 32},
    {"name": "pending_kdf_params", "type": "json", "maxSize": 1024},
    {"name": "pending_kdf_salt", "type": "text", "max": 43},
    {"name": "pending_recovery_salt", "type": "text", "max": 43},
    {"name": "pending_vault_auth_salt", "type": "text", "max": 43},
    {"name": "pending_wrapped_dek_passphrase", "type": "text", "max": 80},
    {"name": "pending_wrapped_dek_recovery", "type": "text", "max": 80},
    {"name": "pending_vault_auth_hash", "type": "text", "max": 64},
    {"name": "rotation_device_id", "type": "text", "max": 100},
    {"name": "rotation_leased_until", "type": "text", "max": 64},
    {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
    {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
  ],
  "indexes": ["CREATE UNIQUE INDEX idx_user_vaults_user ON user_vaults (user)"],
}))
PY
)"

  ensure_e2ee_collection "encrypted_tasks" "$(python3 - "$USERS_ID" <<'PY'
import json, sys
users_id = sys.argv[1]
print(json.dumps({
  "name": "encrypted_tasks",
  "type": "base",
  "listRule": '@request.auth.id != "" && owner = @request.auth.id',
  "viewRule": '@request.auth.id != "" && owner = @request.auth.id',
  "createRule": '@request.auth.id != "" && owner = @request.auth.id',
  "updateRule": None,
  "deleteRule": None,
  "fields": [
    {"name": "owner", "type": "relation", "collectionId": users_id, "maxSelect": 1, "required": True, "cascadeDelete": True},
    {"name": "task_id", "type": "text", "required": True, "min": 1, "max": 255},
    {"name": "client_updated_at", "type": "text", "required": True, "min": 10, "max": 64},
    {"name": "device_id", "type": "text", "max": 100},
    {"name": "enc_version", "type": "number", "required": True, "min": 1, "max": 255, "onlyInt": True},
    {"name": "key_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "ciphertext", "type": "text", "required": True, "min": 402, "max": 2097152},
    {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
    {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
  ],
  "indexes": [
    "CREATE UNIQUE INDEX idx_enc_tasks_task_id_owner ON encrypted_tasks (task_id, owner)",
    "CREATE INDEX idx_enc_tasks_owner_client_updated ON encrypted_tasks (owner, client_updated_at)",
    "CREATE INDEX idx_enc_tasks_owner_updated ON encrypted_tasks (owner, updated)",
  ],
}))
PY
)"

  ensure_e2ee_collection "rotation_staging" "$(python3 - "$USERS_ID" <<'PY'
import json, sys
users_id = sys.argv[1]
print(json.dumps({
  "name": "rotation_staging",
  "type": "base",
  "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
  "fields": [
    {"name": "owner", "type": "relation", "collectionId": users_id, "maxSelect": 1, "required": True, "cascadeDelete": True},
    {"name": "task_id", "type": "text", "required": True, "min": 1, "max": 255},
    {"name": "key_version", "type": "number", "required": True, "min": 1, "onlyInt": True},
    {"name": "client_updated_at", "type": "text", "required": True, "min": 10, "max": 64},
    {"name": "ciphertext", "type": "text", "required": True, "min": 402, "max": 2097152},
  ],
  "indexes": ["CREATE UNIQUE INDEX idx_rotation_staging_owner_task ON rotation_staging (owner, task_id)"],
}))
PY
)"
fi

echo "You can now sync tasks from the app."
