import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E2E_WARM_ROUTES, warmE2ERoutes } from "../../tests/e2e/global-setup";

const BROWSERS = ["chromium", "firefox", "webkit"];

/** One job's text from a workflow file: its `  job:` line up to the next job. */
function workflowJob(workflow: string, job: string): string {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  if (start === -1) return "";
  const body = workflow.slice(start + 1);
  const next = body.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? body : body.slice(0, next + 1);
}

/** The script of a job's first `run: |` block, without its indentation. */
function firstRunScript(job: string): string {
  const lines = job.split("\n");
  const first = lines.findIndex((line) => /^\s+run: \|$/.test(line)) + 1;
  if (first === 0) return "";
  const indent = lines[first].search(/\S/);
  const end = lines.findIndex((line, index) => index > first && line.trim() !== "" && line.search(/\S/) < indent);
  return lines.slice(first, end === -1 ? undefined : end).map((line) => line.slice(indent)).join("\n");
}

/** The script of the named step's `run: |` block in a job. */
function stepRunScript(job: string, step: string): string {
  const start = job.indexOf(`- name: ${step}\n`);
  return start === -1 ? "" : firstRunScript(job.slice(start));
}

function TypeScriptFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return TypeScriptFiles(path);
    return /\.(?:ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("Playwright quality gates", () => {
  it("automatically fails tests on page errors and unexpected error console messages", () => {
    const fixture = readFileSync("tests/e2e/fixtures/test-fixtures.ts", "utf8");

    expect(fixture).toContain('page.on("pageerror"');
    expect(fixture).toContain('page.on("console"');
    expect(fixture).toContain('message.type() !== "error"');
    // The per-test console allowlist must default to off, so a test that does
    // not opt in still fails on every error the browser reports.
    expect(fixture).toContain("expectedConsoleErrors: [null, { option: true }]");
    expect(fixture).toContain("status=2152398850");
    // Firefox now reports the stretch descriptor as width; keep both spellings.
    expect(fixture).toContain("(?:stretch|width):100");
    // Exactly the two local servers, the dev server and the static export
    // server. A broader origin would let real font failures through.
    expect(fixture).toContain("http:\\/\\/(?:localhost:3000|127\\.0\\.0\\.1:3100)\\/");
    expect(fixture).toContain("_next\\/static\\/media");
    expect(fixture).toContain("__nextjs_font");
    expect(fixture).toMatch(/runtimeErrors\.length/);
  });

  // Only production builds prefetch routes, so only the export server sees
  // WebKit report a prefetch that a test's own page.goto cancelled.
  it("should_tolerate_only_webkits_cancelled_rsc_prefetch_on_the_export_server", () => {
    const fixture = readFileSync("tests/e2e/fixtures/test-fixtures.ts", "utf8");

    expect(fixture).toContain(
      "^Fetch API cannot load http:\\/\\/127\\.0\\.0\\.1:3100\\/(?:[a-z0-9-]+\\/)*__next\\.[^/?\\s]+\\.txt\\?_rsc=[A-Za-z0-9_-]+ due to access control checks\\.$"
    );
    // Playwright splits WebKit's text at the first colon, which sits inside the
    // URL, so only the stack's first line still holds the whole message.
    expect(fixture).toContain('(error.stack ?? error.message).split("\\n")[0]');
    expect(fixture).toMatch(/onPageError[^}]*isExpectedBrowserDiagnostic\(firstLine\)/);
  });

  it("runs E2E against webpack rather than the observed Turbopack chunk race", () => {
    const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
    const playwrightConfig = readFileSync("playwright.config.ts", "utf8");

    expect(packageJson.scripts["dev:e2e"]).toBe("rimraf .next && next dev --webpack");
    expect(playwrightConfig).toContain('command: "bun run dev:e2e"');
  });

  it("warms every application route before parallel browser workers start", async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));

    await warmE2ERoutes(request);

    expect(request.mock.calls.map(([url]) => url)).toEqual(
      E2E_WARM_ROUTES.map((route) => `http://localhost:3000${route}`),
    );
    expect(readFileSync("playwright.config.ts", "utf8")).toContain(
      'globalSetup: "./tests/e2e/global-setup.ts"',
    );
  });

  it("fails setup when a route cannot be compiled", async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));

    await expect(warmE2ERoutes(request)).rejects.toThrow(/failed to warm/i);
  });

  it("waits for a new data-task-id after every recurring completion", () => {
    const spec = readFileSync("tests/e2e/recurring-tasks.spec.ts", "utf8");
    const page = readFileSync("tests/e2e/pages/matrix-page.ts", "utf8");

    for (const title of ["Daily Standup", "Weekly Review", "Monthly Report", "Q2 Recurring"]) {
      expect(spec, title).toContain(`completeTask("${title}")`);
    }
    expect(spec).toContain("not.toHaveAttribute(\"data-task-id\"");
    expect(spec).not.toContain("Missing task id");
    expect(page).toContain("Missing task id");
  });

  it("keeps the completeTask gotcha in the verify-gsd skill, not the feature map", () => {
    const skill = readFileSync(".claude/skills/verify-gsd/SKILL.md", "utf8");
    const feature = readFileSync(".claude/skills/verify-gsd/features/task-lifecycle.md", "utf8");
    const note = "MatrixPage.completeTask` waits for the original card to disappear by id";

    expect(skill).toContain(note);
    expect(feature).not.toContain(note);
  });

  it("contains no fixed Playwright sleeps", () => {
    const offenders = TypeScriptFiles("tests/e2e").filter((path) =>
      readFileSync(path, "utf8").includes("waitForTimeout")
    );

    expect(offenders).toEqual([]);
  });

  // The walk dropped box shadows and seeds in one transaction, so the old
  // "20 to 31 seconds, default 30 is too tight" comment no longer describes
  // the 60-second budget.
  it("keeps the focus-walk timeout comment from quoting the pre-shadow timings", () => {
    const spec = readFileSync("tests/e2e/focus-not-obscured.spec.ts", "utf8");

    expect(spec).not.toContain("20 to 31 seconds");
    expect(spec).toContain("ONE_ROUTE_TIMEOUT_MS = 60_000");
    expect(spec).toContain("MULTI_ROUTE_TIMEOUT_MS = 180_000");
  });

  it("runs every supported browser as a blocking CI matrix", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    const installer = readFileSync(".github/actions/install-playwright/action.yml", "utf8");

    expect(workflow).toMatch(/browser:\s*\[chromium, firefox, webkit\]/);
    expect(workflow).toContain("uses: ./.github/actions/install-playwright");
    expect(workflow).toContain("browser: ${{ matrix.browser }}");
    expect(installer).toContain("PLAYWRIGHT_BROWSER: ${{ inputs.browser }}");
    expect(installer).toContain('playwright install --with-deps "$PLAYWRIGHT_BROWSER"');
    expect(workflow).toContain("--project=${{ matrix.browser }}");
    expect(workflow).not.toContain("e2e-chromium:");
  });

  // A browser's suite is split across runners. A gap in a browser's shards
  // would drop that shard's tests from CI without failing anything.
  it("should_split_each_browser_into_a_complete_set_of_shards", () => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");
    const entries = [...shardJob.matchAll(/- \{ browser: (\w+), shard: (\d+), of: (\d+) \}/g)];

    for (const browser of BROWSERS) {
      const shards = entries.filter((entry) => entry[1] === browser);
      const total = Number(shards[0]?.[3]);

      expect(total, browser).toBeGreaterThan(1);
      expect(shards.map((entry) => `${entry[2]}/${entry[3]}`), browser).toEqual(
        Array.from({ length: total }, (_, index) => `${index + 1}/${total}`),
      );
    }
    expect(entries.every((entry) => BROWSERS.includes(entry[1]))).toBe(true);
    expect(shardJob).toContain("--shard=${{ matrix.shard }}/${{ matrix.of }}");
  });

  // Playwright deals each shard the same count of tests, in spec order. The
  // focus specs near the front run far longer than the rest, so an equal count
  // left the first WebKit shard about a minute behind its siblings.
  it("should_weight_webkits_shards_with_one_number_per_shard", () => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");
    const [, browser = "", weights = ""] =
      shardJob.match(/PWTEST_SHARD_WEIGHTS: \$\{\{ matrix\.browser == '(\w+)' && '([^']*)' \|\| '' \}\}/) ?? [];
    const total = Number(shardJob.match(/browser: webkit, shard: 1, of: (\d+)/)?.[1]);

    expect(browser).toBe("webkit");
    // Playwright stops a shard whose weights don't number its total, and a
    // zero would leave a shard with no tests to run.
    expect(weights).toMatch(/^[1-9]\d*(?::[1-9]\d*)*$/);
    expect(weights.split(":")).toHaveLength(total);
  });

  // Playwright's docs don't list this variable. If an upgrade drops it, every
  // shard goes back to an equal count, and this test says so before CI slows.
  it("should_have_playwright_size_a_shard_by_its_weight", () => {
    const listed = (weights: string): number => {
      const run = spawnSync("bun", ["run", "test:e2e:export", "--", "--project=chromium", "--shard=1/2", "--list"], {
        encoding: "utf8",
        env: { ...process.env, PWTEST_SHARD_WEIGHTS: weights },
        timeout: 60_000,
      });

      return Number(run.stdout.match(/^Total: (\d+) tests? in /m)?.[1]);
    };
    const equalShare = listed("");

    expect(equalShare).toBeGreaterThan(1);
    // 1:3 gives the first of two shards a quarter of the tests, half its equal share.
    expect(listed("1:3")).toBeLessThanOrEqual(Math.ceil(equalShare / 2));
  });

  // The PWA and CSP checks cover the whole export, so one shard per browser runs them.
  it("should_run_the_whole_export_checks_once_per_browser", () => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");

    expect(shardJob).toMatch(
      /if: matrix\.shard == matrix\.of\n\s+run: bun run test:pwa -- \$\{\{ matrix\.browser \}\}/,
    );
    expect(shardJob).toMatch(
      /if: matrix\.browser == 'chromium' && matrix\.shard == matrix\.of\n\s+run: bun run test:csp/,
    );
  });

  // The build wants the CPU while the browser install waits on downloads.
  it("should_build_the_export_while_the_browser_installs", () => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");
    const order = [
      "- name: Start the production export build\n",
      "uses: ./.github/actions/install-playwright\n",
      "- name: Wait for the production export build\n",
      "run: bun run test:pwa -- ${{ matrix.browser }}",
      "run: bun run test:e2e:export -- --project=${{ matrix.browser }}",
    ].map((text) => shardJob.indexOf(text));

    expect(order.every((index) => index !== -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(stepRunScript(shardJob, "Start the production export build")).toContain("bun run build:e2e");
    // A build that never reports would otherwise hold the job for its whole timeout.
    expect(shardJob).toMatch(/- name: Wait for the production export build\n\s+timeout-minutes: 10\n/);
  });

  // A stand-in `bun` holds the build open until the test releases it, then
  // exits with the status under test.
  it.each([
    [0, "the_build_passed"],
    [3, "the_build_failed"],
  ])("should_end_the_wait_step_with_exit_%i_when_%s", (buildStatus) => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");
    const work = mkdtempSync(join(tmpdir(), "gsd-e2e-build-"));
    const release = join(work, "release");
    writeFileSync(join(work, "bun"), `#!/usr/bin/env bash
until [ -f "${release}" ]; do sleep 0.02; done
echo "output of $*"
exit ${buildStatus}
`);
    chmodSync(join(work, "bun"), 0o755);
    const run = (step: string) => spawnSync("bash", ["-eo", "pipefail", "-c", stepRunScript(shardJob, step)], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${work}:${process.env.PATH}`, RUNNER_TEMP: work },
      timeout: 10_000,
    });

    try {
      const start = run("Start the production export build");
      const stillBuilding = !existsSync(join(work, "build-e2e.status"));
      writeFileSync(release, "");
      const wait = run("Wait for the production export build");

      // A start step that kept the build's output open would hang here.
      expect(start.error).toBeUndefined();
      expect(start.status).toBe(0);
      expect(stillBuilding).toBe(true);
      expect(wait.status).toBe(buildStatus);
      expect(wait.stdout).toContain("output of run build:e2e");
    } finally {
      writeFileSync(release, "");
      rmSync(work, { recursive: true, force: true });
    }
  });

  // Two shards uploading under one artifact name would fail the second upload.
  it("should_name_each_shards_report_artifact_after_its_browser_and_shard", () => {
    const shardJob = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e-shard");

    expect(shardJob).toContain("name: playwright-report-${{ matrix.browser }}-${{ matrix.shard }}");
  });

  // The ruleset requires "e2e (chromium)", "e2e (firefox)" and "e2e (webkit)".
  // The e2e job keeps those names and stands for every shard.
  it("should_report_the_required_e2e_checks_from_the_shards", () => {
    const gate = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e");

    expect(gate).toMatch(/^ {4}needs: e2e-shard$/m);
    // A job skipped because a shard failed would count as a passed required check.
    expect(gate).toMatch(/^ {4}if: \$\{\{ always\(\) \}\}$/m);
    expect(gate).toMatch(/browser:\s*\[chromium, firefox, webkit\]/);
    expect(gate).toContain("SHARDS_RESULT: ${{ needs.e2e-shard.result }}");
  });

  it.each([
    ["success", 0],
    ["failure", 1],
    ["cancelled", 1],
    ["skipped", 1],
    ["", 1],
  ])("should_exit_the_e2e_gate_for_shard_result_%j_with_%i", (result, status) => {
    const gate = workflowJob(readFileSync(".github/workflows/ci.yml", "utf8"), "e2e");
    const script = firstRunScript(gate);

    expect(script).not.toBe("");
    const run = spawnSync("bash", ["-e", "-c", script], {
      env: { ...process.env, SHARDS_RESULT: result },
    });

    expect(run.status).toBe(status);
  });

  // Every spec runs against the production export instead; the dev config stays
  // for local iteration.
  it("should_not_run_the_dev_server_suite_in_ci", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");

    expect(workflow).not.toMatch(/bun run test:e2e(?!:)/);
  });

  // The main-protection ruleset requires these checks by job name.
  it("should_keep_the_required_check_job_names", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");

    for (const job of ["typecheck", "lint", "test", "build"]) {
      expect(workflow, job).toMatch(new RegExp(`^  ${job}:$`, "m"));
    }
  });
});
