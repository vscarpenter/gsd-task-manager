import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  bunVersionFilePin,
  checkBunVersion,
  main,
  pinnedBunVersion,
  repoBunPin,
  restoreLockfile,
  runningBunVersion,
} from "../../scripts/check-bun-version.cjs";

const repoRoot = join(__dirname, "../..");
// A version the repo will never pin, so the mismatch cases survive a pin bump.
const UNPINNED_BUN = "0.0.1";

describe("pinnedBunVersion", () => {
  it("reads the exact Bun pin from packageManager", () => {
    expect(pinnedBunVersion('{"packageManager":"bun@1.4.4"}')).toBe("1.4.4");
  });

  it("rejects a missing or ranged packageManager pin", () => {
    expect(() => pinnedBunVersion("{}")).toThrow(/packageManager/);
    expect(() => pinnedBunVersion('{"packageManager":"bun@1.4"}')).toThrow(/packageManager/);
  });
});

describe("bunVersionFilePin", () => {
  it("reads the exact Bun pin from .bun-version", () => {
    expect(bunVersionFilePin("1.4.4\n")).toBe("1.4.4");
  });

  it("rejects a missing or ranged .bun-version pin", () => {
    expect(() => bunVersionFilePin("")).toThrow(/\.bun-version/);
    expect(() => bunVersionFilePin("1.4")).toThrow(/\.bun-version/);
  });
});

describe("repoBunPin", () => {
  it("returns the shared pin from this checkout", () => {
    expect(repoBunPin(repoRoot)).toBe(readFileSync(join(repoRoot, ".bun-version"), "utf8").trim());
  });

  it("fails when .bun-version and packageManager disagree and names both pins", () => {
    const dir = mkdtempSync(join(tmpdir(), "gsd-bun-drift-"));
    writeFileSync(join(dir, ".bun-version"), "1.4.4\n");
    writeFileSync(join(dir, "package.json"), '{"packageManager":"bun@1.5.0"}\n');

    expect(() => repoBunPin(dir)).toThrow(/1\.4\.4/);
    expect(() => repoBunPin(dir)).toThrow(/1\.5\.0/);
  });
});

describe("checkBunVersion", () => {
  it("fails the 1.5.0-vs-1.4.4 drift from the v15.4.1 lockfile write and names the fix", () => {
    const problems = checkBunVersion({ pinned: "1.4.4", running: "1.5.0" });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("1.4.4");
    expect(problems[0]).toContain("1.5.0");
    expect(problems[0]).toContain("bun.lock");
    expect(problems[0]).toContain('bun-v1.4.4');
  });

  it("passes when the running Bun matches the pin", () => {
    expect(checkBunVersion({ pinned: "1.4.4", running: "1.4.4" })).toEqual([]);
  });
});

describe("repository Bun pin", () => {
  const bunVersionFile = readFileSync(join(repoRoot, ".bun-version"), "utf8").trim();

  it("keeps .bun-version equal to package.json packageManager", () => {
    const pinned = pinnedBunVersion(readFileSync(join(repoRoot, "package.json"), "utf8"));

    expect(bunVersionFile).toBe(pinned);
  });

  it("runs the pin check from bun install's preinstall hook", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts?: { preinstall?: string };
    };

    expect(pkg.scripts?.preinstall).toBe("bun scripts/check-bun-version.cjs");
  });

  it("copies the pin check and .bun-version into the Docker builder before bun install", () => {
    const dockerfile = readFileSync(join(repoRoot, "docker/Dockerfile"), "utf8");
    const copyCheck = dockerfile.indexOf("COPY scripts/check-bun-version.cjs scripts/check-bun-version.cjs");
    const copyPin = dockerfile.search(/^COPY .*\.bun-version/m);
    const installIndex = dockerfile.indexOf("bun install --frozen-lockfile");

    expect(copyCheck).toBeGreaterThan(-1);
    expect(copyPin).toBeGreaterThan(-1);
    expect(installIndex).toBeGreaterThan(-1);
    expect(copyCheck).toBeLessThan(installIndex);
    expect(copyPin).toBeLessThan(installIndex);
    expect(readFileSync(join(repoRoot, ".dockerignore"), "utf8")).toMatch(/^!\.bun-version$/m);
  });

  it("makes every setup-bun step read .bun-version instead of a hardcoded pin", () => {
    const setupFiles = [
      ".github/actions/build-static-export/action.yml",
      ".github/workflows/ci.yml",
      ".github/workflows/publish-mcp-server.yml",
      ".github/workflows/security-audit.yml",
      ".github/workflows/sonarcloud.yml",
    ];

    for (const path of setupFiles) {
      const file = readFileSync(join(repoRoot, path), "utf8");
      const setups = [...file.matchAll(/uses: oven-sh\/setup-bun@[^\n]+/g)];
      expect(setups.length, path).toBeGreaterThan(0);
      expect(file, path).not.toMatch(/bun-version:\s*\d/);
      expect([...file.matchAll(/bun-version-file:\s*(\S+)/g)].map(([, value]) => value), path).toEqual(
        Array.from({ length: setups.length }, () => ".bun-version"),
      );
    }
  });

  it("names the .bun-version pin in the README Bun requirement", () => {
    const readme = readFileSync(join(repoRoot, "README.md"), "utf8");

    expect(readme).toContain(`[Bun](https://bun.sh/) ${bunVersionFile}`);
  });
});

describe("runningBunVersion", () => {
  it("reads the Bun on PATH when the checker itself is running on Node", () => {
    expect(runningBunVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("prefers process.versions.bun when the checker is running under Bun", () => {
    const versions = process.versions as NodeJS.ProcessVersions & { bun?: string };
    const original = versions.bun;
    versions.bun = "1.4.4";
    try {
      expect(runningBunVersion()).toBe("1.4.4");
    } finally {
      if (original === undefined) delete versions.bun;
      else versions.bun = original;
    }
  });

  it("fails with a PATH hint when Bun is missing", () => {
    const originalPath = process.env.PATH;
    process.env.PATH = "/tmp/gsd-no-bun";
    try {
      expect(() => runningBunVersion()).toThrow(/Bun is not on PATH/);
    } finally {
      process.env.PATH = originalPath;
    }
  });
});

describe("check-bun-version CLI", () => {
  it("main succeeds on the pinned Bun", () => {
    expect(() => main()).not.toThrow();
  });

  it("main exits 1 when PATH bun misses the pin", () => {
    const fakeBin = mkdtempSync(join(tmpdir(), "gsd-bun-main-"));
    const fakeBun = join(fakeBin, "bun");
    writeFileSync(fakeBun, `#!/bin/sh\necho ${UNPINNED_BUN}\n`);
    chmodSync(fakeBun, 0o755);

    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${originalPath ?? ""}`;
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => main()).toThrow("exit:1");
      expect(error.mock.calls.flat().join("\n")).toContain(UNPINNED_BUN);
    } finally {
      process.env.PATH = originalPath;
      exit.mockRestore();
      error.mockRestore();
    }
  });

  it("exits 1 and names the pinned install command when PATH bun misses the pin", () => {
    const pinned = pinnedBunVersion(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const fakeBin = mkdtempSync(join(tmpdir(), "gsd-bun-"));
    const fakeBun = join(fakeBin, "bun");
    writeFileSync(fakeBun, `#!/bin/sh\necho ${UNPINNED_BUN}\n`);
    chmodSync(fakeBun, 0o755);

    const result = spawnSync("node", ["scripts/check-bun-version.cjs"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`You are running Bun ${UNPINNED_BUN}`);
    expect(result.stderr).toContain(`This repo pins Bun ${pinned}`);
    expect(result.stderr).toContain(`bun-v${pinned}`);
  });

  it("exits 0 on the Bun this checkout is using when it matches the pin", () => {
    const result = spawnSync("bun", ["scripts/check-bun-version.cjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
  });
});

function writeMismatchedFixture(options: { withLockfile: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), "gsd-bun-lock-"));
  mkdirSync(join(dir, "scripts"));
  copyFileSync(join(repoRoot, "scripts/check-bun-version.cjs"), join(dir, "scripts/check-bun-version.cjs"));
  writeFileSync(join(dir, ".bun-version"), "9.9.9\n");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "bun-pin-fixture",
        private: true,
        packageManager: "bun@9.9.9",
        dependencies: { clsx: "2.1.1" },
      },
      null,
      2
    )
  );

  if (options.withLockfile) {
    const seed = spawnSync("bun", ["install"], { cwd: dir, encoding: "utf8" });
    if (seed.status !== 0) {
      throw new Error(`fixture seed install failed: ${seed.stderr}`);
    }
  }

  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "bun-pin-fixture",
        private: true,
        packageManager: "bun@9.9.9",
        scripts: { preinstall: "bun scripts/check-bun-version.cjs" },
        dependencies: { clsx: options.withLockfile ? "2.1.0" : "2.1.1" },
      },
      null,
      2
    )
  );

  spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" });
  const tracked = ["package.json", ".bun-version", "scripts/check-bun-version.cjs"];
  if (options.withLockfile) tracked.push("bun.lock");
  spawnSync("git", ["add", ...tracked], {
    cwd: dir,
    encoding: "utf8",
  });
  spawnSync("git", ["-c", "user.email=gardener@example.com", "-c", "user.name=Gardener", "commit", "-m", "seed"], {
    cwd: dir,
    encoding: "utf8",
  });

  return dir;
}

describe("rejected bun install lockfile", () => {
  it("leaves an existing bun.lock unchanged when the running Bun misses the pin", () => {
    const dir = writeMismatchedFixture({ withLockfile: true });
    const before = readFileSync(join(dir, "bun.lock"));

    const result = spawnSync("bun", ["install"], { cwd: dir, encoding: "utf8" });

    expect(result.status).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("9.9.9");
    expect(readFileSync(join(dir, "bun.lock")).equals(before)).toBe(true);
  });

  it("does not leave a new bun.lock behind when the running Bun misses the pin", () => {
    const dir = writeMismatchedFixture({ withLockfile: false });

    const result = spawnSync("bun", ["install"], { cwd: dir, encoding: "utf8" });

    expect(result.status).not.toBe(0);
    expect(existsSync(join(dir, "bun.lock"))).toBe(false);
  });

  it("does not leave a new bun.lock behind when .bun-version and packageManager disagree", () => {
    const dir = writeMismatchedFixture({ withLockfile: false });
    writeFileSync(join(dir, ".bun-version"), "1.4.4\n");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify(
        {
          name: "bun-pin-fixture",
          private: true,
          packageManager: "bun@1.5.0",
          scripts: { preinstall: "bun scripts/check-bun-version.cjs" },
          dependencies: { clsx: "2.1.1" },
        },
        null,
        2
      )
    );

    const result = spawnSync("bun", ["install"], { cwd: dir, encoding: "utf8" });

    expect(result.status).not.toBe(0);
    expect(result.stderr + result.stdout).toContain("1.4.4");
    expect(result.stderr + result.stdout).toContain("1.5.0");
    expect(existsSync(join(dir, "bun.lock"))).toBe(false);
  });
});

describe("restoreLockfile", () => {
  it("leaves bun.lock alone when git is unavailable", () => {
    const dir = mkdtempSync(join(tmpdir(), "gsd-bun-nogit-"));
    writeFileSync(join(dir, "bun.lock"), "kept\n");

    restoreLockfile(dir);

    expect(readFileSync(join(dir, "bun.lock"), "utf8")).toBe("kept\n");
  });

  it("puts a tracked bun.lock back to the committed bytes", () => {
    const dir = mkdtempSync(join(tmpdir(), "gsd-bun-restore-"));
    writeFileSync(join(dir, "bun.lock"), "committed\n");
    spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" });
    spawnSync("git", ["add", "bun.lock"], { cwd: dir, encoding: "utf8" });
    spawnSync(
      "git",
      ["-c", "user.email=gardener@example.com", "-c", "user.name=Gardener", "commit", "-m", "seed"],
      { cwd: dir, encoding: "utf8" }
    );
    writeFileSync(join(dir, "bun.lock"), "rewritten\n");

    restoreLockfile(dir);

    expect(readFileSync(join(dir, "bun.lock"), "utf8")).toBe("committed\n");
  });

  it("deletes an untracked bun.lock written by a rejected install", () => {
    const dir = mkdtempSync(join(tmpdir(), "gsd-bun-untracked-"));
    spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" });
    writeFileSync(join(dir, "bun.lock"), "new\n");

    restoreLockfile(dir);

    expect(existsSync(join(dir, "bun.lock"))).toBe(false);
  });
});
