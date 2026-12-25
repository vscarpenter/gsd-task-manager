"use strict";

const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, unlinkSync } = require("node:fs");
const { resolve } = require("node:path");

const EXACT_BUN_PIN = /^bun@(\d+\.\d+\.\d+)$/;

const EXACT_BUN_VERSION = /^(\d+\.\d+\.\d+)$/;

/**
 * Read the exact Bun version this repo pins in package.json.
 *
 * @param {string} packageJsonText
 * @returns {string}
 */
function pinnedBunVersion(packageJsonText) {
  const pkg = JSON.parse(packageJsonText);
  const match = EXACT_BUN_PIN.exec(pkg.packageManager ?? "");
  if (!match) {
    throw new Error(
      'package.json packageManager must be an exact pin like "bun@1.4.4". ' +
        "Set that field to the Bun version CI installs, then retry."
    );
  }
  return match[1];
}

/**
 * Read the exact Bun version in .bun-version, the pin CI and local installs share.
 *
 * @param {string} bunVersionText
 * @returns {string}
 */
function bunVersionFilePin(bunVersionText) {
  const match = EXACT_BUN_VERSION.exec(bunVersionText.trim());
  if (!match) {
    throw new Error(
      '.bun-version must be an exact pin like "1.4.4". ' +
        "Set that file to the Bun version CI installs, then retry."
    );
  }
  return match[1];
}

/**
 * The repo pin: .bun-version, which must match package.json packageManager.
 *
 * @param {string} root
 * @returns {string}
 */
function repoBunPin(root) {
  const filePin = bunVersionFilePin(readFileSync(resolve(root, ".bun-version"), "utf8"));
  const packagePin = pinnedBunVersion(readFileSync(resolve(root, "package.json"), "utf8"));
  if (filePin !== packagePin) {
    throw new Error(
      `.bun-version pins Bun ${filePin}, and package.json packageManager pins bun@${packagePin}. ` +
        "Set both to the same exact version, then retry."
    );
  }
  return filePin;
}

/**
 * Compare the running Bun with the repo pin.
 *
 * @param {{ pinned: string, running: string }} versions
 * @returns {string[]} one message when they differ; empty when they match
 */
function checkBunVersion({ pinned, running }) {
  if (running === pinned) return [];
  return [
    `This repo pins Bun ${pinned} (package.json packageManager), and CI installs that version. ` +
      `You are running Bun ${running}. A different Bun can rewrite bun.lock. ` +
      `Install the pinned version, then retry: curl -fsSL https://bun.sh/install | bash -s "bun-v${pinned}"`,
  ];
}

/**
 * Bun writes bun.lock before preinstall runs. Put the lockfile back when the
 * pin check fails so a rejected install cannot leave a rewritten lockfile.
 *
 * @param {string} root
 */
function restoreLockfile(root) {
  const lockfile = resolve(root, "bun.lock");
  let tracked = "";
  try {
    tracked = execFileSync("git", ["-C", root, "ls-files", "--", "bun.lock"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return;
  }
  if (tracked === "bun.lock") {
    execFileSync("git", ["-C", root, "restore", "--", "bun.lock"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    return;
  }
  if (existsSync(lockfile)) unlinkSync(lockfile);
}

function runningBunVersion() {
  if (process.versions.bun) return process.versions.bun;
  try {
    return execFileSync("bun", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error(
      "Bun is not on PATH. Install the version in package.json packageManager, then retry."
    );
  }
}

function main() {
  const root = resolve(__dirname, "..");
  try {
    const pinned = repoBunPin(root);
    const running = runningBunVersion();
    const problems = checkBunVersion({ pinned, running });
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) {
      restoreLockfile(root);
      process.exit(1);
    }
  } catch (error) {
    restoreLockfile(root);
    throw error;
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

module.exports = {
  bunVersionFilePin,
  checkBunVersion,
  main,
  pinnedBunVersion,
  repoBunPin,
  restoreLockfile,
  runningBunVersion,
};
