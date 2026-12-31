import { writeFileSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GsdConfig } from '../tools.js';
import { getSyncStatus, listTasks } from '../tools.js';
import { redactPocketBaseHost } from '../api/client.js';
import { isSafePocketBaseUrl, UNSAFE_POCKETBASE_URL_MESSAGE } from '../server/config.js';
import { requireUsersPrincipal } from '../pocketbase-client.js';
import {
  buildKeyFilePayloadFromDek,
  defaultMcpKeyFilePath,
  fetchMcpVaultStatus,
  readValidatedMcpKeyFile,
  resolveAccountEncryption,
  unwrapDekFromCredential,
  writeMcpKeyFile,
} from '../e2ee/vault.js';
import { prompt, promptPassword, getClaudeConfigPath } from './index.js';
import { getSetupArtifactPath, removeSetupArtifact } from './setup-artifact.js';

/** Production PocketBase URL offered when no safe inherited value exists. */
const PRODUCTION_POCKETBASE_URL = 'https://api.vinny.io';

/**
 * The prompt renders its default verbatim, so an inherited GSD_POCKETBASE_URL
 * is gated through the URL policy before it is offered. A malformed value
 * carrying userinfo or a query string is dropped here rather than printed and
 * then rejected after the operator answers.
 */
function resolveDefaultPocketBaseUrl(): string {
  const inherited = process.env.GSD_POCKETBASE_URL;
  return inherited && isSafePocketBaseUrl(inherited) ? inherited : PRODUCTION_POCKETBASE_URL;
}
/** Exact reviewed package entrypoint; normal startup never selects code from npm. */
const MCP_ENTRYPOINT = fileURLToPath(new URL('../index.js', import.meta.url));

async function validateConnectivity(pbUrl: string): Promise<boolean> {
  process.stdout.write('Testing connectivity... ');
  try {
    const response = await fetch(`${pbUrl}/api/health`);
    if (response.ok) {
      console.log('✓ Success!');
      return true;
    } else {
      console.log(`⚠ Warning: Got status ${response.status}`);
      return false;
    }
  } catch {
    console.log('✗ Failed to connect');
    console.log('Continuing anyway - you may need to check your URL later.\n');
    return false;
  }
}

async function configureAuthentication(
  pbUrl: string
): Promise<{ authToken: string; encrypted: boolean }> {
  console.log('Step 2/4: Authentication Token');
  console.log('Visit the GSD app and sign in to Cloud Sync');
  console.log('Copy your token from: Settings → Cloud Sync → Copy auth token');
  const authToken = await promptPassword('Paste token');

  if (!authToken) {
    console.log('✗ Token is required. Exiting setup.');
    process.exit(1);
  }

  process.stdout.write('Validating token... ');
  try {
    const config: GsdConfig = { pocketBaseUrl: pbUrl, authToken };
    const status = await getSyncStatus(config);
    if (!status.healthy) {
      throw new Error('PocketBase authentication or health validation failed');
    }
    console.log('✓ Success!');
    console.log(`  Tasks in PocketBase: ${status.taskCount}${status.encrypted ? ' (end-to-end encrypted)' : ''}`);
    console.log();
    return { authToken, encrypted: Boolean(status.encrypted) };
  } catch {
    console.log('✗ Token validation failed');
    console.log('\nPlease check your token and try again.');
    process.exit(1);
  }
}

async function importExportedKeyFile(
  baseConfig: GsdConfig,
  keyFilePath: string
): Promise<string> {
  const exportedPath = (await prompt('Path to exported MCP key JSON')).trim();
  const payload = readValidatedMcpKeyFile(exportedPath);
  // Validate the key file against the live vault commitment before saving.
  await resolveAccountEncryption({ ...baseConfig, encryptionKeyFile: exportedPath });
  if (exportedPath !== keyFilePath) {
    writeMcpKeyFile(keyFilePath, payload);
  }
  console.log(`✓ Encryption key validated and saved to ${keyFilePath} (mode 0600)\n`);
  return keyFilePath;
}

async function configureEncryptionKey(pbUrl: string, authToken: string): Promise<string> {
  console.log('End-to-End Encryption Setup');
  console.log('This account uses client-side end-to-end encryption.');
  console.log('  p - Passphrase  |  r - 56-char Recovery Key  |  f - Exported key JSON');

  const method = (await prompt('Unlock method [p/r/f]', 'p')).trim().toLowerCase();
  const baseConfig: GsdConfig = { pocketBaseUrl: pbUrl, authToken };
  const vaultStatus = await fetchMcpVaultStatus(baseConfig);
  if (!vaultStatus.hasVault || !vaultStatus.vault) {
    throw new Error('Expected an active encryption vault for this account.');
  }
  const keyFilePath = defaultMcpKeyFilePath();
  if (method.startsWith('f')) return importExportedKeyFile(baseConfig, keyFilePath);

  const { ownerId } = await requireUsersPrincipal(baseConfig);
  const secret = method.startsWith('r')
    ? await promptPassword('Paste 56-character Recovery Key')
    : await promptPassword('Enter encryption passphrase');
  if (!secret) {
    console.log('✗ Encryption credential is required for an encrypted account.');
    process.exit(1);
  }

  const dekBytes = unwrapDekFromCredential(
    ownerId,
    vaultStatus.vault,
    method.startsWith('r') ? { recoveryKey: secret } : { passphrase: secret }
  );
  try {
    writeMcpKeyFile(keyFilePath, buildKeyFilePayloadFromDek(ownerId, vaultStatus.vault, dekBytes));
  } finally {
    dekBytes.fill(0);
  }
  console.log(`✓ Encryption key saved to ${keyFilePath} (mode 0600)\n`);
  return keyFilePath;
}

async function testTaskAccess(
  pbUrl: string,
  authToken: string,
  encryptionKeyFile?: string
): Promise<void> {
  process.stdout.write('Testing task access... ');
  try {
    const config: GsdConfig = {
      pocketBaseUrl: pbUrl,
      authToken,
      ...(encryptionKeyFile ? { encryptionKeyFile } : {}),
    };
    const tasks = await listTasks(config);
    console.log(`✓ Success! (Found ${tasks.length} tasks)`);
  } catch {
    console.log('⚠ Could not list tasks');
    console.log('This may resolve after tasks are synced.\n');
  }
}

/**
 * Write the generated config snippet to a chmod-600 file. The token is never
 * printed to stdout (no terminal scrollback, no screenshot leak, no shell
 * history if the output is piped). The user reads the file to copy the
 * config into Claude Desktop; the file is removed automatically the first
 * time the MCP server starts with valid env config.
 */
function writeConfigurationFile(
  pbUrl: string,
  authToken: string,
  encryptionKeyFile?: string
): string {
  const artifactPath = getSetupArtifactPath();
  const env: Record<string, string> = {
    GSD_POCKETBASE_URL: pbUrl,
    GSD_AUTH_TOKEN: authToken,
    ...(encryptionKeyFile ? { GSD_ENCRYPTION_KEY_FILE: encryptionKeyFile } : {}),
  };
  const configJson = {
    mcpServers: {
      'gsd-tasks': {
        command: process.execPath,
        args: [MCP_ENTRYPOINT],
        env,
      },
    },
  };

  // Write first, then chmod — avoids a brief window where the file is
  // world-readable on POSIX. Use writeFileSync with mode option for the
  // initial write, and chmodSync as belt-and-braces (mode is honored on
  // Linux/macOS; on Windows the chmod is a no-op but the file lives in
  // the user's home directory under the user's ACLs).
  writeFileSync(artifactPath, JSON.stringify(configJson, null, 2), {
    mode: 0o600,
  });
  chmodSync(artifactPath, 0o600);
  return artifactPath;
}

/**
 * Display configuration step. Writes the JSON to a chmod-600 file and prints
 * only a redacted preview to the terminal so the token never lives in
 * scrollback, screenshots, or shell history.
 */
function displayConfiguration(
  pbUrl: string,
  authToken: string,
  encryptionKeyFile?: string
): void {
  const configPath = writeConfigurationFile(pbUrl, authToken, encryptionKeyFile);
  const tokenPreview = `[REDACTED: ${authToken.length} characters]`;

  console.log('Step 3/4: Generated Configuration');
  console.log(`Written to: ${configPath}  (mode 0600, owner-only)`);
  console.log();
  console.log('Preview (token redacted — full token is in the file above):\n');
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          'gsd-tasks': {
            command: process.execPath,
            args: [MCP_ENTRYPOINT],
            env: {
              GSD_POCKETBASE_URL: redactPocketBaseHost(pbUrl),
              GSD_AUTH_TOKEN: `<see ${configPath}>  // ${tokenPreview}`,
              ...(encryptionKeyFile ? { GSD_ENCRYPTION_KEY_FILE: encryptionKeyFile } : {}),
            },
          },
        },
      },
      null,
      2
    )
  );
  console.log();
}

function displayNextSteps(encryptionKeyFile?: string): void {
  const artifactPath = getSetupArtifactPath();
  console.log('Step 4/4: Next Steps');
  console.log(`1. Open the generated file in a trusted editor: ${artifactPath}`);
  console.log('   Do not print it to the terminal or paste it into logs or chat.');
  console.log(`2. Open Claude Desktop config in a trusted editor: ${getClaudeConfigPath()}`);
  console.log('3. Merge the "mcpServers" section into the Claude config');
  console.log('4. Restart Claude Desktop');
  console.log("5. Ask Claude: \"What's my GSD sync status?\"");
  console.log();
  console.log(
    'The generated file is deleted automatically the first time the MCP server starts.'
  );
  if (encryptionKeyFile) {
    console.log(
      `Keep your encryption key file (${encryptionKeyFile}) — the MCP server reads it at runtime.`
    );
  }
  console.log(`To remove the setup snippet sooner:  rm ${artifactPath}`);
  console.log();
  console.log(`✓ Setup complete! Need help? Run: ${process.execPath} ${MCP_ENTRYPOINT} --help`);
}

export async function runSetupWizard(): Promise<void> {
  console.log(`
🎯 GSD MCP Server Setup Wizard

Welcome! This wizard will help you configure the MCP server for Claude Desktop.
`);

  // A previous run (including one aborted mid-wizard via process.exit) may
  // have left a token-bearing artifact behind — clear it before prompting.
  removeSetupArtifact();

  try {
    console.log('Step 1/4: PocketBase URL');
    const pbUrl = await prompt('Enter your PocketBase URL', resolveDefaultPocketBaseUrl());
    // Gate the destination through the shared policy BEFORE any request — the
    // connectivity probe and (later) the token-bearing sync check must never
    // reach an unvalidated host.
    if (!isSafePocketBaseUrl(pbUrl)) {
      console.log(`✗ ${UNSAFE_POCKETBASE_URL_MESSAGE}`);
      process.exit(1);
    }
    await validateConnectivity(pbUrl);
    console.log();

    const { authToken, encrypted } = await configureAuthentication(pbUrl);
    const encryptionKeyFile = encrypted
      ? await configureEncryptionKey(pbUrl, authToken)
      : undefined;

    await testTaskAccess(pbUrl, authToken, encryptionKeyFile);
    console.log();

    displayConfiguration(pbUrl, authToken, encryptionKeyFile);

    displayNextSteps(encryptionKeyFile);
  } catch {
    // Best-effort cleanup so a partial setup does not leave a token at rest.
    removeSetupArtifact();
    console.error('\n✗ Setup failed.');
    process.exit(1);
  }
}
