import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * User-facing install lines. A release has shipped these behind the package
 * more than once: 1.4.1 (#662, 250d52f) left the README, index.md, and the
 * server card on 1.3.2, and 1.4.0, 1.2.7, and 1.2.6 did the same.
 */
const PINNED_FILES = [
  "README.md",
  "components/about/mcp-section.tsx",
  "public/index.md",
  "packages/mcp-server/README.md",
];

export function installVersions(text: string): string[] {
  return [...text.matchAll(/gsd-mcp-server@(\d+\.\d+\.\d+)/g)].map((match) => match[1]);
}

export function staleInstallPins(text: string, release: string): string[] {
  return installVersions(text).filter((version) => version !== release);
}

describe("MCP install pins", () => {
  const release = JSON.parse(readFileSync("packages/mcp-server/package.json", "utf8")).version as string;

  it("rejects the 1.3.2 pin that release 1.4.1 shipped", () => {
    const shipped = "npm install --global gsd-mcp-server@1.3.2";

    expect(staleInstallPins(shipped, "1.4.1")).toEqual(["1.3.2"]);
  });

  it.each(PINNED_FILES)("%s names the package version on every install pin", (file) => {
    const text = readFileSync(file, "utf8");

    expect(installVersions(text).length).toBeGreaterThan(0);
    expect(staleInstallPins(text, release)).toEqual([]);
  });
});
