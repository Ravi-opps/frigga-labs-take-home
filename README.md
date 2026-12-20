# tkhm

A browser IDE for small Node.js projects. Create a workspace, edit JavaScript,
run it in a Linux terminal and reopen the saved project from Azure Blob Storage.
The API owns authentication, storage and container orchestration. The browser
never needs an Azure key or direct access to Docker.

**Development project.** Publishing this source does not provide a hosted IDE.
The local configuration is intended for a trusted machine. Read the
[isolation requirements](backend/WORKSPACES.md#isolation-and-production-prerequisites)
before considering a deployment that accepts untrusted users.

## What is included

| Path | Purpose |
| --- | --- |
| [frontend](frontend/README.md) | React, Vite, TypeScript, Zustand, Tailwind, Radix and shadcn-style UI, Monaco and xterm.js |
| [backend](backend/README.md) | Express API, MongoDB users and sessions, project creation and listing |
| [backend/workspace.js](backend/workspace.js) | Socket.IO authorization, event handling, terminal and workspace lifecycle |
| [backend/sandbox.js](backend/sandbox.js) | Restricted Docker runtime, file operations and resource constraints |
| [backend/registry.js](backend/registry.js) | Loopback npm broker and sandbox watchdog |
| [backend/persistence.js](backend/persistence.js) | Azure hydration, editor writes and terminal snapshot synchronization |
| [backend/base/nodejs](backend/base/nodejs) | Minimal npm start template |
| [backend/uploader](backend/uploader) | One-time starter upload and byte verification |

## Building the frontend with codeZero

The entire frontend in [`frontend/`](frontend/) was built iteratively with
codeZero, an AI coding agent, in five prompts given
one after the other against the already-working backend. At no point was the
backend modified for the frontend: every prompt instructed codeZero to read
the existing Express, Socket.IO, sandbox and Azure code first and connect to
its real endpoints and events, with no mock data, hard-coded files or
placeholder buttons. Each prompt produced a working layer that the next one
built on:

1. **Project setup and design.** CodeZero was asked to go through the whole
   `backend/` directory (authentication, project creation, Azure storage,
   WebSockets and terminal management), then initialise a React, TypeScript
   and Vite app inside `frontend/` with Tailwind CSS, shadcn/ui, Lucide icons
   and Zustand. The design system it established — near-black backgrounds
   (`#0c0c10`), subtle grey borders, white text, a violet primary
   (`#7447e0`) used only for actions and focus, Inter for the UI and
   JetBrains Mono for code, compact spacing and restrained decoration — is
   defined once in
   [`frontend/src/style.css`](frontend/src/style.css) and the
   shadcn-style components in `frontend/src/components/ui/` (configured in
   `frontend/components.json`), and is reused by every later screen.

2. **Authentication.** The next prompt built the minimal centred login and
   signup pages (logo, clean inputs, one prominent submit button; username,
   email and password on signup, email and password on login) on top of the
   real cookie-based backend endpoints. In
   [`frontend/src/api.ts`](frontend/src/api.ts) every request uses
   `credentials: "same-origin"`, so the HttpOnly session cookie is sent by
   the browser and never handled in JavaScript; session restore via
   `GET /api/auth/me`, logout, protected routing, client-side validation
   (including the backend's 15-character password rule), loading spinners
   and `role="alert"` error messages are all wired to
   `POST /api/auth/register`, `POST /api/auth/login` and
   `POST /api/auth/logout`, redirecting signed-in users to `/projects`.

3. **Project dashboard.** CodeZero then built the Replit-style dashboard in
   `frontend/src/main.tsx`: a fixed left sidebar with the logo, a prominent
   **New project** button, project navigation with a count, and the signed-in
   profile at the bottom. Projects are fetched from `GET /api/projects` and
   shown with search plus grid/list view (preference persisted in
   `localStorage`), empty and no-results states, and loading/error handling
   that surfaces backend rejections such as duplicate names. The create
   modal asks for a project name and the (only supported) Node.js stack,
   posts to `POST /api/projects`, then automatically navigates into the new
   project's workspace using the `roomId` returned by the backend; clicking
   an existing project opens its workspace the same way.

4. **Code editor and file explorer.** The fourth prompt built the
   full-viewport VS Code/Replit-style workspace (`frontend/src/Workspace.tsx`)
   with a compact toolbar (back button, project name, connection status,
   save indicator, Run/Stop), a collapsible and drag-resizable recursive
   file explorer driven by the backend's `fetchDir` event, and Monaco Editor
   (`frontend/src/Editor.tsx`) with multiple tabs, syntax highlighting,
   local JS/TS and JSON workers for autocomplete, line numbers and a custom
   `tkhm` theme. Opening a file fetches it with `fetchContent`; editing
   autosaves after 900 ms of inactivity and immediately on Ctrl+S/Cmd+S via
   `updateContent`, which writes straight through to Azure, with unsaved
   (`•`) and conflict indicators, a pre-save remote check, and graceful
   handling of disconnects and reconnects. Nothing is hard-coded — the tree
   and tabs come entirely from the workspace contents.

5. **Interactive terminal and execution.** Finally, codeZero integrated
   xterm.js (with the fit addon) into a resizable bottom panel, connected to
   the backend pseudo-terminal using its exact Socket.IO contract:
   `requestTerminal`, `terminalData`, `resizeTerminal`, and the `terminal`,
   `terminalExit`, `loaded` and `synced` events
   ([`frontend/src/session.ts`](frontend/src/session.ts)). It behaves like a
   real Linux shell in `/workspace` — `npm install`, `npm start`, `node`,
   `ls`, `cd`, `mkdir` all work — with resizing, scrolling, clear,
   copy/paste buttons, Ctrl+C copying a selection or interrupting the
   foreground process when there is none, and long pastes chunked to stay
   within the PTY limits. **Run** first saves all pending edits, then sends
   `cd /workspace && npm start` to the shared shell (with an OSC completion
   marker driving the running indicator); **Stop** sends Ctrl+C. Files
   created or changed in the terminal are picked up through the backend's
   `synced` events, which refresh the explorer and reconcile open tabs, and
   disconnects fall back to a retry plus a manual **Reconnect** button. The
   prompt closed by testing the whole flow end to end — signup, restore,
   project creation, editing, executing code, reopening the project and
   logout — which lives on as the Playwright suite in
   [`frontend/tests/browser.test.mjs`](frontend/tests/browser.test.mjs).

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React dashboard]
    Editor[Monaco]
    Term[xterm.js]
  end
  subgraph Service
    API[Express REST]
    WS[Socket.IO]
    Sync[Persistence]
    Proxy[Registry broker]
  end
  subgraph Sandbox
    Files[Project tmpfs]
    Shell[PTY and Node.js]
    Npm[Loopback npm endpoint]
  end
  UI -->|Session cookie| API
  Editor <-->|File events| WS
  Term <-->|Terminal events| WS
  API <--> DB[(MongoDB)]
  WS <--> DB
  API -->|Copy starter| Azure[(Azure Blob Storage)]
  WS <--> Sync
  Sync <--> Azure
  Sync <--> Files
  WS <-->|Docker exec| Shell
  Shell <--> Files
  Shell --> Npm
  Npm <-->|Docker attachment| Proxy
  Proxy -->|HTTPS GET| Registry[Public npm registry]
```

MongoDB contains account, session, project and lease records. Azure contains
the durable project files. The sandbox has a temporary filesystem, an
interactive PTY and no external network interface. The Node service accesses
the Docker engine directly, which makes the service a privileged component.

## Local setup

Install Node.js 24 with npm, Git and a Linux Docker engine with Docker Compose.
On Windows use Docker Desktop in Linux container mode. Create a dedicated
Azure Storage account and an existing private blob container for development.
The setup writes blobs and can incur Azure charges. Do not use a production
container for tests.

### 1. Install dependencies and prepare the runtime

From the repository root run the following commands. PowerShell users can
substitute `npm.cmd` for `npm` if script execution is restricted.

```sh
npm --prefix backend ci
npm --prefix backend/uploader ci
npm --prefix frontend ci
docker compose -f backend/compose.yaml up -d --wait
docker pull node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
```

The Compose service exposes MongoDB only on 127.0.0.1 port 27018 and stores
its data in the tkhm_data volume. It has no database authentication locally.
Keep it on a trusted machine. The Node runtime image is pinned by digest.

### 2. Configure private storage

Create an ignored file named `backend/.env` locally. Replace each placeholder
with your own value. Use the account-key connection string for the same
account as the separate name and key. The final variable is spelled CON_N1
with the digit one. Do not commit the file or paste its contents into issues.

```dotenv
STR=<azure-storage-connection-string>
ACC_NAME=<storage-account-name>
KEY=<storage-account-key>
CON_N1=<private-container-name>
```

The storage client validates that the account and key match. Keep this
configuration server-side. Account keys can grant broad access. Use an
isolated account and rotate credentials if they have ever been disclosed.

### 3. Seed Azure

```sh
node backend/uploader/upload.js
node backend/storage.js
```

The uploader sends just package.json, package-lock.json and src/index.js to
`base/nodejs/`. It compares downloaded bytes and refuses to overwrite an
existing different starter. The storage check creates or verifies
`code/.keep`. User projects live under `code/<owner>_<projectName>/`.
The owner comes from the authenticated username or the MongoDB user ID for
accounts without a username.

### 4. Launch both services

In separate terminals at the root run `npm --prefix backend start` and
`npm --prefix frontend run dev`. Open [the IDE](http://127.0.0.1:5173).
The frontend proxies /api and /socket.io to the API on port 4000. Use
`127.0.0.1` consistently so browser cookies remain on the same host.

Create an account, choose **New project**, enter a name and click **Create
project**. Open src/index.js and choose **Run**. The terminal should print
Hello, world! Edit the message, press Ctrl+S or Cmd+S and run it again.
Return to Projects and reopen the project to check persistence.

To stop, close the workspace, interrupt the two servers, then run
`docker compose -f backend/compose.yaml down`. This retains MongoDB data.
Stopping the local service does not delete Azure projects.

### Configuration

Set the following overrides in the appropriate process environment. The
backend storage file is read separately from the server's runtime settings.

| Variable | Default and scope |
| --- | --- |
| PORT | API port 4000 on loopback |
| MONGODB_URI | Local MongoDB at 127.0.0.1 port 27018, database tkhm |
| WORKSPACE_ORIGINS | Exact allowed browser origins, comma-separated. Defaults to localhost and 127.0.0.1 on the API port |
| WORKSPACE_IDLE_SECONDS | 900 seconds, configurable from 5 to 86400 |
| WORKSPACE_RUNTIME | runc for local use. Production requires an explicitly allowed isolated runtime |
| NODE_ENV | Set production only with HTTPS, a trusted origin and isolated workers |
| TKHM_API_URL | Optional Vite-only loopback HTTP target, defaults to http://127.0.0.1:4000 |

## Account and project lifecycle

```mermaid
sequenceDiagram
  actor Developer
  participant UI as Browser
  participant API as Express
  participant DB as MongoDB
  participant Store as Azure
  Developer->>UI: Sign up
  UI->>API: POST /api/auth/register
  API->>DB: Store unique identity and salted scrypt hash
  UI->>API: POST /api/auth/login
  API->>DB: Store digest of random session token
  API-->>UI: HttpOnly cookie
  UI->>API: POST /api/projects
  API->>DB: Reserve project and account quota slot
  API->>Store: Copy starter with create-only writes
  alt Copy succeeded
    API->>DB: Mark project ready
    UI->>API: GET /api/projects
    API-->>UI: Owned projects with roomId
  else Copy failed
    API->>Store: Conditional rollback
    API->>DB: Release reservation or flag cleanup
  end
```

The browser restores the session through GET /api/auth/me. POST
/api/auth/logout invalidates the session. All POSTs require JSON. Registration
accepts email, password and optional username. The UI requires a username.
Use a 15–256 character password. Usernames start with a letter and have at
most 23 ASCII letters, digits or hyphens. Usernames are normalized to lowercase.

Create a project with `{"projectName":"demo_app","techStack":"Node.js"}`.
Project names use 1–64 ASCII letters, digits, underscores or hyphens and start
with a letter or digit. Only Node.js is supported. Clients must use roomId
from the listing. A room ID by itself grants no access. See the
[REST guide](backend/README.md) for status codes and duplicate handling.

## Workspace lifecycle

```mermaid
stateDiagram-v2
  [*] --> Authorizing
  Authorizing --> Rejected: Invalid origin, session or ownership
  Authorizing --> Reserved: Acquire quota slot
  Reserved --> Hydrating: Start restricted sandbox
  Hydrating --> Active: Load blobs and emit loaded
  Active --> Active: Save, run, sync or renew
  Active --> Closing: Disconnect, logout, conflict or idle timeout
  Closing --> Released: Flush, remove container and release lease
  Released --> Authorizing: Reconnect
  Rejected --> [*]
  Released --> [*]
```

A single socket owns the editor and PTY. The browser uses fetchDir,
fetchContent and updateContent for files. The terminal uses requestTerminal,
terminalData, terminal and resizeTerminal. The browser saves dirty buffers
before sending npm start. Stop sends Ctrl+C. The service scans for terminal
changes about every two seconds and flushes on clean disconnect. Azure ETags
protect conditional writes and deletes. The client reconciles open tabs after
synced events. See [the complete event contract](backend/WORKSPACES.md)
and [client behavior](frontend/README.md).

## Tests

Use a dedicated development container. The default backend tests require
local MongoDB. Browser tests use a built frontend and a headless browser.

```sh
npm --prefix backend test
cd frontend
npm run lint
npm run build
npx playwright install chromium
npm test
```

For live coverage, first complete the entire setup and return to the root.
The following PowerShell commands run both suites against temporary databases,
random Azure project prefixes and disposable workspaces. For a POSIX shell
export the two flags instead. With Edge installed set BROWSER_CHANNEL to
msedge as an alternative to Playwright's Chromium.

```powershell
$env:TEST_AZURE = '1'
$env:TEST_WORKSPACE = '1'
npm.cmd --prefix backend test
npm.cmd --prefix frontend test
```

The backend suite covers password storage, sessions, duplicates, ownership,
invalid origins, rollback, PTY I/O and resizing, npm installation, egress
restrictions, sandbox policy, idle cleanup and conflict recovery. The live
browser suite checks signup through logout, editing, running, restoring
saved code and narrow-screen layout. These tests write real blobs. Check for
leftover fixtures if a test process is killed before teardown.

## Current limits and deployment risks

- Each account has 20 project slots and one active workspace. Four workspaces
  can run per shared database. Sessions last 24 hours. A disconnected session
  may need time to release its lease before another connection can start.
- Projects allow 128 files, 64 KiB per file and 4 MiB total. Terminal snapshots
  exclude node_modules, .git, secrets by common filename, caches and symlinks.
  Do not enter secrets in a workspace. File contents are not scanned for them.
  Reinstall packages after reconnecting. There is no public port forwarding,
  browser preview of project servers, real-time collaboration or Git sync.
- An editor acknowledgment confirms an Azure write. Terminal changes between
  snapshots can be lost on crashes. File batches and project creation are not
  atomic across MongoDB and Azure. Use backups, blob versioning and soft delete.
- The npm broker accepts public package metadata and tarballs only. Git
  dependencies, private packages and external build downloads can fail.
  Each container gets half a CPU, 256 MiB RAM, 64 processes and 32 MiB project
  tmpfs. Large packages, lockfiles and builds can exceed these limits.
- Docker Desktop with runc is a local development environment. Production
  requires provisioned and verified gVisor or Kata workers, cgroup limits,
  seccomp, network policy, HTTPS, authenticated MongoDB, shared rate limits,
  credential management, monitoring and abuse controls. The production
  runtime checks do not establish the trustworthiness of a configured host.
  No public hosting or production security certification is included.
