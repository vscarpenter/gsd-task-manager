import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  checkBunVersion,
  main,
  pinnedBunVersion,
  runningBunVersion,
} from "../../scripts/check-bun-version.cjs";

const repoRoot = join(__dirname, "../..");

describe("pinnedBunVersion", () => {
  it("reads the exact Bun pin from packageManager", () => {
    expect(pinnedBunVersion('{"packageManager":"bun@1.4.4"}')).toBe("1.4.4");
  });

  it("rejects a missing or ranged packageManager pin", () => {
    expect(() => pinnedBunVersion("{}")).toThrow(/packageManager/);
    expect(() => pinnedBunVersion('{"packageManager":"bun@1.4"}')).toThrow(/packageManager/);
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
  it("keeps .bun-version equal to package.json packageManager", () => {
    const pinned = pinnedBunVersion(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const bunVersionFile = readFileSync(join(repoRoot, ".bun-version"), "utf8").trim();

    expect(bunVersionFile).toBe(pinned);
  });

  it("runs the pin check before bun install writes the lockfile", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts?: { preinstall?: string };
    };

    expect(pkg.scripts?.preinstall).toBe("bun scripts/check-bun-version.cjs");
  });

  it("copies the pin check into the Docker builder before bun install", () => {
    const dockerfile = readFileSync(join(repoRoot, "docker/Dockerfile"), "utf8");
    const copyIndex = dockerfile.indexOf("COPY scripts/check-bun-version.cjs scripts/check-bun-version.cjs");
    const installIndex = dockerfile.indexOf("bun install --frozen-lockfile");

    expect(copyIndex).toBeGreaterThan(-1);
    expect(installIndex).toBeGreaterThan(-1);
    expect(copyIndex).toBeLessThan(installIndex);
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

  it("main exits 1 when PATH bun is 1.5.0", () => {
    const fakeBin = mkdtempSync(join(tmpdir(), "gsd-bun-main-"));
    const fakeBun = join(fakeBin, "bun");
    writeFileSync(fakeBun, "#!/bin/sh\necho 1.5.0\n");
    chmodSync(fakeBun, 0o755);

    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${originalPath ?? ""}`;
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => main()).toThrow("exit:1");
      expect(error.mock.calls.flat().join("\n")).toContain("1.5.0");
    } finally {
      process.env.PATH = originalPath;
      exit.mockRestore();
      error.mockRestore();
    }
  });

  it("exits 1 and names the pinned install command when PATH bun is 1.5.0", () => {
    const fakeBin = mkdtempSync(join(tmpdir(), "gsd-bun-"));
    const fakeBun = join(fakeBin, "bun");
    writeFileSync(fakeBun, "#!/bin/sh\necho 1.5.0\n");
    chmodSync(fakeBun, 0o755);

    const result = spawnSync("node", ["scripts/check-bun-version.cjs"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("1.5.0");
    expect(result.stderr).toContain("1.4.4");
    expect(result.stderr).toContain("bun-v1.4.4");
  });

  it("exits 0 on the Bun this checkout is using when it matches the pin", () => {
    const result = spawnSync("bun", ["scripts/check-bun-version.cjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
  });
});
