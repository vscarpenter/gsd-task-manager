import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../..");
let root: string;

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function useScript(path: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  copyFileSync(join(REPO, path), join(root, path));
}

function checkModels(...args: string[]): { status: number | null; output: string } {
  const run = spawnSync("bash", [join(root, "scripts/check-models.sh"), ...args], { encoding: "utf8" });
  return { status: run.status, output: run.stdout + run.stderr };
}

function writeModel(name: string, check: string): void {
  write(`docs/formal/${name}/${name}.tla`, "");
  write(`docs/formal/${name}/check.sh`, check);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gsd-models-"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("check-models.sh", () => {
  beforeEach(() => useScript("scripts/check-models.sh"));

  it("passes when every model's check passes and runs each config", () => {
    write("docs/formal/a/A.tla", "");
    write("docs/formal/a/A.cfg", "");
    write("docs/formal/a/check.sh", "echo 'ok A.cfg holds'\n");

    expect(checkModels().status).toBe(0);
  });

  it("fails when any model's check fails, after a passing one", () => {
    write("docs/formal/a/A.tla", "");
    write("docs/formal/a/check.sh", "echo ok\n");
    write("docs/formal/b/B.tla", "");
    write("docs/formal/b/check.sh", "echo broken; exit 1\n");

    const result = checkModels();

    expect(result.status).toBe(1);
    expect(result.output).toContain("docs/formal/b: check.sh failed");
  });

  it("fails a model that has no runner, and names the fix", () => {
    write("docs/diagrams/new-model/New.tla", "");

    const result = checkModels();

    expect(result.status).toBe(1);
    expect(result.output).toContain("docs/diagrams/new-model: add a check.sh");
  });

  it("fails a config its runner never ran, even when its name is a prefix of one that ran", () => {
    write("docs/formal/a/A.tla", "");
    write("docs/formal/a/Retry.cfg", "");
    write("docs/formal/a/RetryTwice.cfg", "");
    write("docs/formal/a/check.sh", "echo 'ok RetryTwice holds'\n");

    const result = checkModels();

    expect(result.status).toBe(1);
    expect(result.output).toContain("Retry.cfg never ran: add it to docs/formal/a/check.sh");
  });

  it("fails when it finds no model at all", () => {
    write("docs/README.md", "");

    expect(checkModels().status).toBe(1);
  });

  // CI gives the slowest model its own runner with --only, and a second
  // runner the rest with --except. Together the two runs cover every model.
  it("checks only the models named after --only", () => {
    writeModel("a", "echo ok\n");
    writeModel("b", "echo broken; exit 1\n");

    const result = checkModels("--only", "docs/formal/a");

    expect(result.status).toBe(0);
    expect(result.output).toContain("== docs/formal/a");
    expect(result.output).not.toContain("docs/formal/b");
  });

  it("checks every model but the ones named after --except", () => {
    writeModel("a", "echo ok\n");
    writeModel("b", "echo broken; exit 1\n");
    writeModel("c", "echo ok\n");

    const result = checkModels("--except", "docs/formal/b/");

    expect(result.status).toBe(0);
    expect(result.output).toContain("== docs/formal/a");
    expect(result.output).toContain("== docs/formal/c");
    expect(result.output).not.toContain("docs/formal/b");
  });

  it("still fails a broken model that --only names", () => {
    writeModel("a", "echo ok\n");
    writeModel("b", "echo broken; exit 1\n");

    const result = checkModels("--only", "docs/formal/b");

    expect(result.status).toBe(1);
    expect(result.output).toContain("docs/formal/b: check.sh failed");
  });

  // A mistyped directory must not turn into a run that checks nothing.
  it.each([["--only"], ["--except"]])("refuses %s with a directory that holds no model", (pick) => {
    writeModel("a", "echo ok\n");

    const result = checkModels(pick, "docs/formal/typo");

    expect(result.status).toBe(2);
    expect(result.output).toContain("docs/formal/typo holds no model");
  });

  it.each([
    [["--only"]],
    [["--except"]],
    [["docs/formal/a"]],
    [["--skip", "docs/formal/a"]],
  ])("refuses the arguments %j and prints the usage", (args) => {
    writeModel("a", "echo ok\n");

    const result = checkModels(...args);

    expect(result.status).toBe(2);
    expect(result.output).toContain("usage: bash scripts/check-models.sh [--only DIR... | --except DIR...]");
  });

  it("fails when --except leaves no model to check", () => {
    writeModel("a", "echo ok\n");

    const result = checkModels("--except", "docs/formal/a");

    expect(result.status).toBe(1);
    expect(result.output).toContain("no model left to check");
  });
});

describe("tlc.sh", () => {
  it("isolates downloads and Java temporary files for concurrent checkers", async () => {
    const script = readFileSync(join(REPO, "scripts/tlc.sh"), "utf8");
    const jarHash = createHash("sha256").update("jar\n").digest("hex");
    write("scripts/tlc.sh", script.replace(/readonly TLA_SHA256="[a-f0-9]{64}"/, `readonly TLA_SHA256="${jarHash}"`));
    write("M.tla", "");
    write("M.cfg", "");
    write("bin/curl", `#!/usr/bin/env bash
while [ "$#" -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done
echo "$out" >> "${join(root, "downloads")}"
echo jar > "$out"
for attempt in {1..100}; do
  [ "$(wc -l < "${join(root, "downloads")}")" -eq 2 ] && exit 0
  sleep 0.02
done
exit 1
`);
    write("bin/java", `#!/usr/bin/env bash
for argument in "$@"; do
  if [[ "$argument" == -Djava.io.tmpdir=* ]]; then
    directory="\${argument#*=}"
    [ -d "$directory" ] || exit 1
    echo "$directory" >> "$GSD_TEST_JAVA_DIRS"
    exit 0
  fi
done
exit 1
`);
    chmodSync(join(root, "bin/curl"), 0o755);
    chmodSync(join(root, "bin/java"), 0o755);
    const env = {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      GSD_TLC_CACHE: join(root, "cache"),
      GSD_TEST_JAVA_DIRS: join(root, "java-dirs"),
      JAVA: join(root, "bin/java"),
    };
    const run = () => new Promise<number | null>((done) => {
      const child = spawn("bash", [join(root, "scripts/tlc.sh"), join(root, "M.tla"), join(root, "M.cfg")], { env, stdio: "ignore" });
      child.on("close", done);
    });

    expect(await Promise.all([run(), run()])).toEqual([0, 0]);
    const targets = readFileSync(join(root, "downloads"), "utf8").trim().split("\n");
    expect(new Set(targets).size).toBe(2);
    const javaDirs = readFileSync(env.GSD_TEST_JAVA_DIRS, "utf8").trim().split("\n");
    expect(new Set(javaDirs).size).toBe(2);
  });
});

// The three models with long-running configs check two configs at a time.
// A fake tlc.sh stands in for TLC: it records when each config starts and
// ends, and says every config holds.
describe.each([
  ["docs/formal/sync-convergence", /^([A-Z][A-Za-z]+) [A-Za-z]+$/gm],
  ["docs/formal/sync-session", /^ {2}"([A-Za-z-]+)\.cfg\|/gm],
  ["docs/formal/task-tombstones", /^ {2}"([A-Za-z-]+):/gm],
])("%s/check.sh", (model, listedConfig) => {
  const runner = readFileSync(join(REPO, `${model}/check.sh`), "utf8");
  const listed = [...runner.matchAll(listedConfig)].map((match) => match[1]);

  beforeEach(() => {
    useScript(`${model}/check.sh`);
    useScript("docs/formal/run-configs.sh");
  });

  function runWithFakeTlc(): { status: number | null; lines: string[]; events: string[] } {
    write("scripts/tlc.sh", `#!/usr/bin/env bash
name="$(basename "$2" .cfg)"
echo "start $name" >> "$GSD_TEST_EVENTS"
sleep 0.1
echo "end $name" >> "$GSD_TEST_EVENTS"
echo "Model checking completed. No error has been found."
echo "5 states generated, 3 distinct states found, 0 states left on queue."
`);
    const run = spawnSync("bash", [join(root, `${model}/check.sh`)], {
      encoding: "utf8",
      env: { ...process.env, TMPDIR: root, GSD_TEST_EVENTS: join(root, "events") },
    });
    return {
      status: run.status,
      lines: run.stdout.split("\n").filter((line) => / expected /.test(line)),
      events: readFileSync(join(root, "events"), "utf8").trim().split("\n"),
    };
  }

  it("should_check_two_configs_at_a_time", () => {
    const { events } = runWithFakeTlc();
    let running = 0;
    let most = 0;
    for (const event of events) {
      running += event.startsWith("start ") ? 1 : -1;
      most = Math.max(most, running);
    }

    expect(events.filter((event) => event.startsWith("end "))).toHaveLength(listed.length);
    expect(most).toBe(2);
  });

  it("should_report_every_config_in_the_listed_order_and_fail_on_a_mismatch", () => {
    const { status, lines } = runWithFakeTlc();
    const reported = lines.map((line) => line.trim().split(/\s+/)[1].replace(/\.cfg$/, ""));

    expect(listed.length).toBeGreaterThan(1);
    expect(reported).toEqual(listed);
    // The fake says every config holds, so each config that should break a rule mismatches.
    expect(status).toBe(1);
    expect(lines.some((line) => /^(FAIL|MISMATCH)\b/.test(line))).toBe(true);
    expect(lines.some((line) => /^ok\b/.test(line))).toBe(true);
  });
});

// A checker that dies writes no result. The runner has to count that as a
// failure, or a crashed config would pass unnoticed.
describe.each([
  ["docs/formal/sync-convergence", "FastClockHoldOff", "FAIL FastClockHoldOff did not report a result"],
  ["docs/formal/sync-session", "BrokenPullFence", "MISMATCH BrokenPullFence did not report a result"],
  ["docs/formal/task-tombstones", "Broken-undoKeepsArchive", "FAIL Broken-undoKeepsArchive did not report a result"],
])("%s/check.sh crash fallback", (model, crashed, line) => {
  it("should_fail_a_config_whose_checker_died_before_reporting", () => {
    useScript(`${model}/check.sh`);
    useScript("docs/formal/run-configs.sh");
    write("scripts/tlc.sh", `#!/usr/bin/env bash
if [ "$(basename "$2" .cfg)" = "${crashed}" ]; then kill -9 "$PPID"; fi
echo "Model checking completed. No error has been found."
`);

    const run = spawnSync("bash", [join(root, `${model}/check.sh`)], {
      encoding: "utf8",
      env: { ...process.env, TMPDIR: root },
    });

    expect(run.status).toBe(1);
    expect(run.stdout).toContain(line);
  });
});

describe("docs/formal parallel runner", () => {
  it("keeps the xargs loop and crash fallback in one shared script", () => {
    const shared = readFileSync(join(REPO, "docs/formal/run-configs.sh"), "utf8");
    const models = [
      "docs/formal/sync-convergence/check.sh",
      "docs/formal/sync-session/check.sh",
      "docs/formal/task-tombstones/check.sh",
    ];

    expect(shared).toContain("xargs -0 -n 1 -P 2");
    expect(shared).toContain("did not report a result");
    for (const path of models) {
      const runner = readFileSync(join(REPO, path), "utf8");
      expect(runner, path).toContain("run-configs.sh");
      expect(runner, path).not.toContain("xargs -0 -n 1 -P 2");
      expect(runner, path).not.toContain("did not report a result");
    }
  });
});

describe("CI", () => {
  // The models run in their own job, beside the unit tests. "test" is the
  // required check, so it has to wait for them and fail when they fail.
  it("runs the models inside a required check", () => {
    const ci = readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8");
    const modelsJob = ci.slice(ci.indexOf("\n  models:\n"), ci.indexOf("\n  test:\n"));
    const requiredTestJob = ci.slice(ci.indexOf("\n  test:\n"), ci.indexOf("\n  mcp-coverage:\n"));

    expect(modelsJob).toContain("run: bash scripts/check-models.sh ");
    expect(requiredTestJob).toMatch(/^ {4}needs: \[unit-shard, models\]$/m);
    expect(requiredTestJob).toContain("MODELS_RESULT: ${{ needs.models.result }}");
    expect(requiredTestJob).toContain('[ "$MODELS_RESULT" != "success" ]');
  });
});
