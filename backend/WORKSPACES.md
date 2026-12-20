# Node workspaces

Use the setup in README.md with Linux containers in Docker Desktop or a local
Linux Docker engine. Pull the pinned runtime with
`docker pull node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f` before
starting the API. Only the backend needs Docker access. Run it under a trusted
account. The API does not build images or execute a host shell.

By default the socket accepts browser origins http://127.0.0.1:4000 and
http://localhost:4000. Set WORKSPACE_ORIGINS to a comma-separated list of exact
trusted origins before startup for a different port or HTTPS. Proxy /api and
/socket.io (including WebSocket upgrades) from the same origin as the editor.
Use HTTPS and NODE_ENV=production outside local development.

Log in as described in README.md. GET /api/projects returns an array of the
current user's ready projects with projectName, techStack, createdAt, prefix
and roomId. Use the returned roomId verbatim.

```js
import { io } from 'socket.io-client';
const projects = await (await fetch('/api/projects')).json();
const socket = io({ transports: ['websocket'], query: { roomId: projects[0].roomId } });
socket.on('terminal', ({ data }) => terminal.write(new Uint8Array(data)));
socket.on('loaded', async ({ rootContent }) => {
  console.log(rootContent);
  const reply = await socket.timeout(10000).emitWithAck('requestTerminal', {});
  if (reply.ok) terminal.onData(data => socket.emit('terminalData', { data }));
});
```

Wait for loaded before sending events. Use acknowledgments for operations.
Check for an error property and handle timeouts, connect_error, workspaceError
and disconnect. Reconnect after a failed save and compare the Azure version
with any unsaved edits.

| Client event | Payload | Acknowledgment |
| --- | --- | --- |
| fetchDir | relative directory string or empty string for root | array of {name,type,path}, type file or dir |
| fetchContent | {path} | UTF-8 text |
| updateContent | {path,content} | {ok:true} after Azure confirms |
| requestTerminal | {} | {ok:true} for one interactive /bin/sh |
| terminalData | {data} | {ok:true}, up to 8192 bytes |
| resizeTerminal | {cols,rows} | {ok:true}, integers 2–500 |
| keepAlive | {} | {ok:true}, renew activity while the editor is actively used |
| syncWorkspace | {} | {changes}, force an immediate snapshot |

The server emits loaded with rootContent, terminal with binary data, and
terminalExit when the shell closes. Request a new terminal after exit.
## Renewal and recovery

Successful operations renew activity. WORKSPACE_IDLE_SECONDS defaults to 900
and accepts integers from 5 to 86400. Send keepAlive while the user is active,
including during long jobs. Terminal output alone cannot keep a session alive.
There is no fixed workspace lifetime. Login sessions still expire after 24 hours.
The API checks ownership and login on each operation and every two seconds.
Disconnect, logout, expiry and idle cleanup release the sandbox. Reconnect
with the same roomId after cleanup to restore Azure files in a new shell.

MongoDB leases limit each account to one active workspace and each shared
database to four. Leases renew about every 20 seconds. A separate supervisor
UID exits after 90 seconds without renewals and Docker auto-removes the box.
After an API crash, stale slots can be reclaimed after 120 seconds. Allow for
cleanup before reconnecting. Projects are limited to 20 per account with up
to 20 creation requests per minute per account per API process.

## Azure persistence

Each connection hydrates the authorized prefix into a fresh 32 MiB tmpfs.
Editor saves are immediate. Every two seconds the API schedules a recursive
scan. It writes changes and deletes removed blobs under the authorized prefix.
The synced event reports {changes} after changes persist. The API serializes
editor writes and snapshots, uses Azure ETags or create-only conditions, and
attempts a final flush after freezing remaining jobs on disconnect. A conflict
does not overwrite the external version. On workspaceError check file limits
and reconnect for the last Azure state. Use syncWorkspace before leaving if
you need acknowledgment. Unexpected termination, storage outages, quota
violations or conflicting edits can lose unflushed work. Multi-file snapshots
are not atomic. Enable Azure versioning and soft delete for recovery.

Use relative paths up to 240 characters with ASCII letters,
digits, spaces, dots, underscores, @ and hyphens. No symlinks or traversal.
Limit projects to 128 files, 64 KiB each and 4 MiB total, with at most 512
scanned entries. The editor handles UTF-8. Terminal snapshots preserve bytes,
but not modes, empty directories, links or special files. Keep secrets out
of workspaces. Excluded names include node_modules, .npm, .cache, .git,
.npmrc, .env, .env.* and .save-* at any depth.

## npm

Run npm install in the shell. Package manifests and locks persist. Run npm ci
again after reconnecting to recreate dependencies. The shell has loopback
only. A local registry on port 4873 passes requests over a Docker attachment.
The backend fetches only package metadata and tarballs from the fixed HTTPS
registry.npmjs.org origin. No redirects, credential forwarding, arbitrary URLs,
private registries or general internet access. Git dependencies and install
scripts requiring external downloads will fail. Limits per workspace are 256
registry requests, eight in flight, 4 MiB per response, 32 MiB total and a
15-second upstream timeout. npm runs within the same memory and disk quotas.
Treat packages as untrusted. Package names requested are visible to npm.

## Isolation and production prerequisites

The shell runs as UID 1000 with no external network, host mounts, Docker socket,
Azure credentials or Linux capabilities. Its root is read-only with writable
workspace and temporary memory filesystems. Limits are half a CPU, 256 MiB
RAM and 64 processes. High output or input can trigger disconnection.
Treat terminal output as untrusted in the browser.

Local development uses runc. NODE_ENV=production requires explicit HTTPS
WORKSPACE_ORIGINS and WORKSPACE_RUNTIME set to runsc, kata-runtime or
io.containerd.kata.v2. Provision and verify that runtime on dedicated Linux
workers. The API refuses unavailable runtime names and missing required Docker
capabilities at workspace creation. It never retries with runc. Runtime names
alone do not attest to a trusted installation. Verify isolation, seccomp,
cgroup enforcement, image provenance and the complete suite on the actual
worker fleet before admitting public traffic.

Docker access gives the backend privileged control of its worker. Use isolated
workers with no unrelated workloads, an authenticated control plane, TLS,
restricted service credentials and authenticated MongoDB. Enforce egress policy
at the infrastructure layer, including DNS and private address restrictions.
Provide shared edge rate limits, registration abuse controls, tenant billing
and storage budgets, monitoring, backups and orphan reconciliation. Local
Compose MongoDB and ordinary Docker Desktop are for development only.

For live tests in PowerShell set both flags before running the suite:

```powershell
$env:TEST_AZURE='1'
$env:TEST_WORKSPACE='1'
npm.cmd test
```

The tests use temporary MongoDB databases and random project prefixes in
the configured Azure container, then remove the fixtures.
