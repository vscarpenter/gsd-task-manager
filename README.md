# GSD Task Manager

A local-first Eisenhower matrix. Tasks stay in this browser's IndexedDB, and
the core product needs no account.

Optional extras: self-hosted Docker/PocketBase sync, and a 20-tool MCP server
(`gsd-mcp-server`) whose writes can preview with dry-run before they commit.

**Live app:** [gsd.vinny.dev](https://gsd.vinny.dev)
**Site:** [gsdtaskmanager.com](https://gsdtaskmanager.com)
**Current version:** 15.4.1

[![npm version](https://img.shields.io/npm/v/gsd-mcp-server.svg)](https://www.npmjs.com/package/gsd-mcp-server)
[![npm downloads](https://img.shields.io/npm/dm/gsd-mcp-server.svg)](https://www.npmjs.com/package/gsd-mcp-server)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![GSD Task Manager Eisenhower matrix](public/gsd-matrix.png)

## Try it

Open the [live app](https://gsd.vinny.dev). A fresh visit starts on the about
page; use **Open App** to enter the matrix. No sign-in is required.

Self-host the web app and PocketBase together from [`docker/`](docker/):

```bash
cd docker
echo "GSD_TASKS_ENC_KEY=$(openssl rand -hex 16)" > .env
docker compose up --build
```

Compose refuses to start without that 32-character key. Open
`https://localhost` and follow [`docker/README.md`](docker/README.md) for the
one-time PocketBase setup.

The MCP server talks to the synced copy of your tasks, so turn on sync first.
Install an exact release, then run its setup wizard from that install.
[`packages/mcp-server/README.md`](packages/mcp-server/README.md) explains why
the wizard should run from the installed copy.

```bash
npm install --global gsd-mcp-server@2.0.0
gsd-mcp-server --setup
```

Details live in [`packages/mcp-server/README.md`](packages/mcp-server/README.md).

## What ships

- A responsive four-quadrant matrix with drag-and-drop movement.
- The Add a task bar, full task editing, search, keyboard navigation, and
  optional built-in Smart Views.
- A bookmarklet from Settings that captures any web page for review in GSD.
  Installed on Android, GSD also appears in the share sheet.
- Due dates, tags, dependency selection, and circular-dependency prevention.
- Archive, dashboard/review analytics, sync history, settings, and onboarding.
- Trash with 30-day retention, the Today strip for your top three tasks, the
  weekly sweep of tasks that need a decision, snooze, and What's New notes.
- Local IndexedDB persistence, JSON import/export, offline PWA support, and
  an update notice. A new version installs and takes control on its own; the
  notice offers a refresh.
- Optional multi-device PocketBase sync with Google, Apple, or GitHub OAuth and
  realtime server-sent events.
- A separately installed MCP server with 20 task, analytics, and diagnostic
  tools, including validated and dry-run-aware writes.
- Light and dark Inkwell "GSD Editorial" themes with WCAG AA as the
  accessibility floor.

## Privacy and data custody

Local-only mode is the default. Tasks are stored in the browser's IndexedDB and
the core product does not require a backend. Clearing browser data can erase
local tasks, so export backups regularly.

Cloud sync is explicitly optional. When enabled, task data is sent to the
configured PocketBase server; the hosted configuration uses
`https://api.vinny.io`. Self-hosting instructions and the encryption-at-rest
hooks live under [`docker/`](docker/). See [`SECURITY.md`](SECURITY.md) for the
precise trust and token-storage posture.

## Using the matrix

The Eisenhower matrix classifies work by urgency and importance:

- **Do First**: urgent and important.
- **Schedule**: important, not urgent.
- **Delegate**: urgent, not important.
- **Eliminate**: neither urgent nor important.

Use the Add a task bar or press `n` to start a task. Use `Shift+N` for the
full composer, `/` for search, `?` for help, and `Option+1` through `Option+4`
(`Alt` on non-Mac keyboards) to focus a quadrant. The in-app help drawer is the
canonical shortcut ledger.

## Saved items

Choose **Move to Saved** on an incomplete task to keep reading material or an idea
outside the matrix. Saved preserves the title, links, tags, and task context.
Use **Notes and links** for short annotations (600 characters including links),
find saved items with the Saved page's search field or the command palette, and
choose **Return to matrix** when ready.
Review the quadrant and due date before returning. Saved items do not contribute
to active task counts, review analytics, reminders, or due badges.

Saved works offline and travels in JSON backups. Saved also works in the native
iPhone, iPad, and Mac app (a separate repository). With cloud sync on, saved
items sync between the web app and the native app. Very old iOS builds show saved items as
ordinary tasks. See [`tasks/saved-tasks/spec.md`](tasks/saved-tasks/spec.md) for
the compatibility scope.

## Local development

Requirements: [Bun](https://bun.sh/) 1.5.0, [Node.js](https://nodejs.org/) 22.22.2+ (or 24.15+ or 26+), and a current browser. `bun run` executes package scripts on Node, so tests, lint, and builds run on your installed Node.

```bash
bun install
bun dev
```

Open `http://localhost:3000`. A fresh browser profile starts at `/about`; use
the **Open App** call to action to enter the matrix. PocketBase is not required
for local task CRUD.

Contributor checks, the production deploy path, and the repository blueprint
live in [`docs/repository.md`](docs/repository.md). Day-to-day workflow is in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Architecture

- Next.js 16 App Router static export; the application is client-side.
- React 19, TypeScript, Tailwind CSS, and the Inkwell "GSD Editorial" tokens.
- Dexie/IndexedDB for local data and PocketBase for optional cloud sync.
- Vitest for unit/integration coverage and Playwright for browser coverage.
- Bun workspaces, including [`packages/mcp-server/`](packages/mcp-server/).

Start with [`ARCHITECTURE.md`](ARCHITECTURE.md),
[`docs/security-trust-boundaries.md`](docs/security-trust-boundaries.md), and
the architecture decisions in [`docs/adr/`](docs/adr/).

## Contributing and security

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before making changes. Report
vulnerabilities through the private process in [`SECURITY.md`](SECURITY.md),
not a public issue.

## License

[MIT](LICENSE)
