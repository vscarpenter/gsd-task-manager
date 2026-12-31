# End-to-End Encryption Guide

GSD supports optional **client-side end-to-end encryption (`GSD-E2EE-v1`)** for
Cloud Sync. When enabled on your account, every task's title, description,
quadrant, due date, tags, subtasks, dependencies, reminders, and time logs are
encrypted on your device with AES-256-GCM before leaving your browser or app.

The sync server stores only opaque ciphertext and minimal sync metadata (your
account ID, task ID, timestamp, device ID, and key version). Nobody running the
server — including GSD's developer — can read your encrypted tasks.

> **Rollout note:** End-to-end encryption enrollment is enabled server-side once
> all GSD apps support it. Self-hosters can enable it immediately by setting
> `GSD_E2EE_ENROLL_ENABLED=true` (or running `docker/docker-compose.e2ee-only.yml`
> for new E2EE-only instances).

---

## Turning On End-to-End Encryption

1. Sign in to Cloud Sync in **Settings → Cloud Sync**.
2. In the **End-to-End Encryption** section, choose **Enable End-to-End Encryption**.
3. Create a strong **encryption passphrase** (at least 12 characters). This
   passphrase never leaves your device.
4. **Save your 56-character Recovery Key** (`GSD1-XXXX-...`) in a password
   manager or offline safe place, then confirm you saved it.
5. GSD encrypts any existing synced tasks in batches and removes the old
   plaintext copies from the server automatically.

Existing accounts keep plaintext sync unless you opt in.

---

## Unlocking Another Device

When you sign in on another browser, phone, tablet, or desktop:

- Sync pauses with a **lock icon** until you unlock your vault on that device.
- Open **Settings → Cloud Sync** and enter either your **encryption passphrase**
  or your **56-character Recovery Key**.
- Your device remembers the unlocked key locally so you do not need to re-enter
  your passphrase on every visit.
- Signing out clears the stored encryption key from that device while keeping
  your local tasks intact.

---

## Changing Your Passphrase & Rotating Your Encryption Key

From **Settings → Cloud Sync → End-to-End Encryption** on any unlocked device:

- **Change passphrase:** Re-wraps your existing encryption key under a new
  passphrase. Other already-unlocked devices continue syncing without
  re-entering anything.
- **Regenerate Recovery Key:** Replaces your Recovery Key and invalidates the
  previous one. Save the new key immediately.
- **Rotate Encryption Key:** Generates a brand-new 256-bit Data Encryption Key
  (`key_version` N → N+1), re-encrypts every synced task in the background, and
  atomically switches your vault to the new key. You can also revoke other
  device sessions afterward. Other devices will prompt you to unlock once with
  your passphrase or Recovery Key to pick up the new key.

---

## Forgot Your Passphrase?

- **If you have your Recovery Key:** Use it on any device to unlock your vault
  and set a new passphrase.
- **If you have an unlocked iPhone, iPad, Mac, Android, or system-installed
  Linux app:** Open **Settings → Cloud Sync** on that unlocked device and use
  **Forgot passphrase?** — after verifying device ownership (Face ID / Touch ID
  / device PIN / Polkit), you can set a new passphrase without losing data.
  *(Web browsers store keys as non-extractable WebCrypto handles, so passphrase
  reset on the web requires either your current passphrase or your Recovery
  Key.)*
- **If you lost both your passphrase and Recovery Key on every device:** Because
  encryption is strictly zero-knowledge, GSD cannot recover your cloud vault.
  Choose **Reset encrypted vault** in Settings to replace the cloud vault with a
  fresh passphrase and Recovery Key, then re-upload tasks from any device that
  still has a local copy (or restore from a local JSON backup).

---

## Using the MCP Server (`gsd-mcp-server`) with Encrypted Accounts

Because the MCP server runs locally on your machine, it decrypts tasks on your
computer before sharing them with Claude Desktop or Claude Code:

1. Run `gsd-mcp-server --setup` (recommended). The wizard detects your encrypted
   vault, asks for your passphrase, Recovery Key, or an exported key file from
   **Settings → Cloud Sync → Export key for MCP**, and writes an owner-only
   (`chmod 600`) key file at `~/.config/gsd-mcp-server/e2ee-key.json`.
2. Merge the generated `GSD_ENCRYPTION_KEY_FILE` variable into your MCP client
   configuration.
3. If you later rotate your encryption key in GSD, replace that key file (or
   re-run `gsd-mcp-server --setup`). The MCP server detects the updated key file
   on the next tool call without needing a restart.

---

## What Is Encrypted vs. Unencrypted

| Encrypted on your device (`ciphertext`) | Stored as sync metadata |
| --- | --- |
| Task title & description | Account ID (`owner`) |
| Quadrant, urgency, importance, completion & `completed_at` | Random task UUID (`task_id`) |
| Due date, recurrence, snooze, reminders | Last edit timestamp (`client_updated_at`) & server `updated` |
| Tags, subtasks, dependencies | Device ID (`device_id`) |
| Saved placement, Top Three focus date/rank, time estimates & entries | Envelope & key version (`enc_version`, `key_version`) and bucketed ciphertext size |
