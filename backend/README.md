# Local Node.js workspace API

See [Node workspaces](WORKSPACES.md) for Docker setup, project listing,
Socket.IO events, terminal usage and live integration tests.

From backend with Node 24 and Docker Compose installed, run:

```powershell
npm.cmd ci
docker compose up -d --wait
docker pull node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
npm.cmd test
npm.cmd start
```

The API listens at http://127.0.0.1:4000. Use a same-origin development proxy for React.
Send application/json for every POST. Keep the login cookie for later requests.

| Route | Body | Success |
| --- | --- | --- |
| POST /api/auth/register | email, password and optional username | 201 with id and email |
| POST /api/auth/login | email and password | 200 with id, email and session cookie |
| GET /api/auth/me | none | 200 with id and email |
| POST /api/auth/logout | {} | 204 and cookie cleared |

Emails are trimmed and lowercased. Use 15–256 character passwords. Expect 400 for
invalid input, 409 for duplicate registration and 401 for invalid credentials or
missing/expired sessions. Registration and login share 30 attempts per IP per
15 minutes per process. Sessions expire after 24 hours.

Set PORT or MONGODB_URI (include the database name) in the shell to override defaults.
The default database is mongodb://127.0.0.1:27018/tkhm. Tests always use a temporary
database on that local server.

Local MongoDB has no authentication. Use only on a trusted development machine.
Run docker compose down to stop MongoDB while retaining the tkhm_data volume.
Production requires a restricted authenticated database, HTTPS, secure cookies,
and an isolated worker runtime. Review the [production prerequisites](WORKSPACES.md#isolation-and-production-prerequisites)
before enabling NODE_ENV=production. Local Docker Compose is for development.

## Create a project

Configure STR, ACC_NAME, KEY and CON_N1 in backend/.env or the environment.
Run node storage.js once to ensure code/.keep exists.

Optional registration usernames are unique and stored lowercase. Use 1–23 ASCII
letters, digits or hyphens starting with a letter. These rules exclude the
underscore separator and 24-character MongoDB IDs. Register, login and /me
return username when present. Login still uses email and password.

Send POST /api/projects with the login cookie and Content-Type application/json.

```json
{"projectName":"demo_app","techStack":"Node.js"}
```

For username Ravi, 201 returns projectName, techStack (nodejs), prefix
(code/ravi_demo_app/) and files (count). Email-only accounts use
code/<MongoDB user ID>_demo_app/. The server selects the owner.
Names are case-sensitive, 1–64 ASCII letters, digits, underscores or hyphens
starting with a letter or digit. Both nodejs and Node.js work.

Expect 400 for invalid input, 401 without login and 409 for an occupied prefix.
The API copies files recursively from base/nodejs/ and returns 502 on storage
failure. Only use projects marked ready in MongoDB. After a crash or failed
rollback inspect creating or cleanup_required records and their Azure prefixes
before retrying. Azure and MongoDB have no shared transaction.

Run `$env:TEST_AZURE='1'; npm.cmd test` in PowerShell for live tests with
temporary Azure projects that are removed afterward.
