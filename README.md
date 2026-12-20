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
