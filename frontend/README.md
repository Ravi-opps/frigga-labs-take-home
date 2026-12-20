# tkhm web client

A React and TypeScript client for the [Node workspace API](../backend/README.md).
Use the [root setup](../README.md) to configure Azure Blob Storage, Docker,
MongoDB and the starter before opening a project.

## Run locally

Use Node.js 24. From this directory run `npm ci` and `npm run dev`. Open
[127.0.0.1:5173](http://127.0.0.1:5173). Use the same hostname throughout
a session because the browser scopes the cookie to its host.

The default API target is http://127.0.0.1:4000. To change it, set
`TKHM_API_URL` in the Vite process or an ignored frontend/.env.local file to
a loopback HTTP origin. Add the corresponding origin to the API's
WORKSPACE_ORIGINS if changing the backend port. No client keys are required.
Never put credentials into VITE_* variables or this directory.

In development Vite forwards /api and /socket.io. Its WebSocket bridge checks
the browser origin against the local host and standard Vite port before adapting
it for the loopback backend. Do not expose the dev server publicly. Production
requires a same-origin HTTPS reverse proxy with WebSocket upgrades and an SPA
fallback to index.html for browser routes. Preserve the public Origin header
and configure it explicitly on the API. Serve hashed assets directly.

## Application flow

```mermaid
flowchart LR
  Root[Browser entry] --> Me{Session valid?}
  Me -->|No| Login[Sign in or register]
  Login -->|Login succeeds| Home[Project dashboard]
  Me -->|Yes| Home
  Home -->|Choose or create| IDE[Workspace]
  IDE -->|Sync and leave| Home
  Home -->|Sign out| Login
```

- **src/api.ts** owns the Zustand account, project list, URL and request helpers.
  Credentials stay in an HttpOnly cookie. The grid/list preference is local.
- **src/main.tsx** renders login, signup, profile and dashboard views. Signing
  up calls register followed by login. The form asks for a username, although
  the backend also accepts email-only accounts. REST routes are documented in
  the [API guide](../backend/README.md).
- **src/Workspace.tsx** renders the collapsible tree, tabs, resize handles,
  command bar and terminal. The explorer moves into a drawer on small screens.
- **src/session.ts** owns a per-workspace Zustand store, Socket.IO client,
  xterm.js instance, PTY acknowledgments, editor buffers and save queue.
- **src/Editor.tsx** loads Monaco and local JS/TS and JSON workers on demand.
  Inter and JetBrains Mono also ship with the client. The UI uses Tailwind,
  Lucide and local shadcn-style components with Radix primitives.

```mermaid
sequenceDiagram
  participant UI as Workspace
  participant Socket as Socket.IO API
  participant Box as Docker PTY
  participant Blob as Azure
  UI->>Socket: Connect with roomId and cookie
  Socket->>Blob: Read authorized project
  Socket->>Box: Hydrate tmpfs
  Socket-->>UI: loaded
  UI->>Socket: fetchDir and fetchContent
  UI->>Socket: requestTerminal and resizeTerminal
  UI->>Socket: updateContent
  Socket->>Blob: Conditional write
  Socket-->>UI: Save acknowledgment
  UI->>Socket: terminalData with npm start
  Socket->>Box: PTY input
  Box-->>Socket: ANSI output
  Socket-->>UI: terminal
  Socket-->>UI: synced after filesystem changes
```

## Working in a project

Use the file tree to open tabs. Changes autosave after 900 ms without typing.
Ctrl+S or Cmd+S saves dirty tabs. Run saves first and sends npm start from
/workspace to the shared interactive shell. Stop sends Ctrl+C to the foreground
process. Stop is also available for commands typed manually. The Run indicator
uses a shell completion marker and is advisory. Avoid running a second command
while an interactive process owns the shell.

Select text and use Copy, or use Ctrl+C with a selection. Without a selection,
Ctrl+C interrupts the process. Clipboard buttons need browser permission and
a secure context or localhost. Use the shell for file creation, renaming,
deletion and npm install. The file refresh button rereads expanded directories
and open tabs. See the [event and sandbox contract](../backend/WORKSPACES.md).

After synced, clean buffers reload. Diverging dirty files are marked for review.
Reload discards local edits. Keep mine explicitly overwrites the workspace
copy. Close a deleted file to discard its buffer. Changes between the pre-save
read and write can still race with shell commands. There is no collaborative
editing or offline local storage of source code. Keep local edits open when
reconnecting. Copy any unsaved work before refreshing or signing in again.
A transport drop triggers one retry. After lease cleanup use Reconnect.

## Checks

```sh
npm run lint
npm run build
npx playwright install chromium
npm test
```

The default test checks signed-out screens against the preview build on port
4173. Sign out before testing in a regular browser. Playwright uses an isolated
browser context. Set BROWSER_CHANNEL=msedge to use installed Microsoft Edge.
For the full workflow set TEST_WORKSPACE=1 and run npm test after building.
The full test needs the sibling backend dependencies, local MongoDB, Docker
image, and configured Azure container. It starts a separate test API and
checks signup, cookie restoration, creation, Monaco editing, terminal output,
tab changes, dashboard search, reopen, Azure bytes and logout. It removes
its randomly named database and temporary Azure prefix during teardown.
TEST_SHOTS=1 writes screenshots to the ignored .local directory.

