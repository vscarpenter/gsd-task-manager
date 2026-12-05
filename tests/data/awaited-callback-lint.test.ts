/** The union is the type that let two awaited writes return nothing. */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const RULE = "gsd-async/awaited-callback";
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ ruleFilter: ({ ruleId }) => ruleId === RULE });
});

async function findings(code: string, filePath = "components/task-card/task-card-header.tsx"): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((message) => message.ruleId === RULE).map((message) => message.message);
}

describe("the awaited callback lint", () => {
  it.each([
    ["the completion control", "onToggleComplete: (task: Task, completed: boolean) => Promise<void> | void"],
    ["the drawer save", "onSubmit: (draft: Draft, taskId?: string) => void | Promise<void>"],
  ])("rejects %s, and names the fix", async (_name, member) => {
    const messages = await findings(`export function take(props: { ${member} }) { return props; }`);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("Type the callback as Promise<void> and return the promise.");
  });

  it("allows a palette action, which is not awaited", async () => {
    const code = "export interface CommandAction { onExecute: () => void | Promise<void> }";

    expect(await findings(code, "lib/command-actions.ts")).toEqual([]);
  });

  it("allows a callback that has to return a promise", async () => {
    const code = "export function take(onSave: (task: Task) => Promise<void>) { return onSave; }";

    expect(await findings(code)).toEqual([]);
  });

  it("leaves the browser's provideContext return type alone", async () => {
    const results = await eslint.lintFiles(["components/webmcp-register.tsx"]);
    const messages = results.flatMap((result) => result.messages.filter((message) => message.ruleId === RULE));

    expect(messages).toEqual([]);
  });

  it("finds no awaited-callback union left in the app", async () => {
    const results = await eslint.lintFiles(["app", "components", "lib"]);
    const messages = results.flatMap((result) =>
      result.messages
        .filter((message) => message.ruleId === RULE)
        .map((message) => `${result.filePath}:${message.line}`)
    );

    expect(messages).toEqual([]);
    // A cold ESLint pass over app/, components/, and lib/ is a few seconds
    // locally and slower on CI, past Vitest's 5s default.
  }, 30_000);
});
