const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { createApp, localUri } = require('./server');

for (const named of [true, false]) test('Azure project integration, username=' + named,
  { skip: process.env.TEST_AZURE !== '1' }, async t => {
  const mongo = await MongoClient.connect(localUri);
  const db = mongo.db('tkhm_test_' + randomUUID());
  t.after(async () => { try { await db.dropDatabase(); } finally { await mongo.close(); } });
  const container = require('./storage')();
  let fail = false;
  const app = await createApp(db, () => fail ? {
    listBlobsFlat: container.listBlobsFlat.bind(container),
    getBlockBlobClient: container.getBlockBlobClient.bind(container),
    getBlobClient(name) {
      if (name.endsWith('src/index.js')) throw Error('Injected fault');
      return container.getBlobClient(name);
    }
  } : container);
  const server = app.listen(0, '127.0.0.1');
  const origin = 'http://localhost:5173';
  process.env.WORKSPACE_IDLE_SECONDS = '8';
  const io = app.locals.attach(server, [origin]);
  t.after(async () => { await io.close(); await io.drain(); });
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  let cookie = '';
  const post = (path, body) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path,
    { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const body = { projectName: 'test-' + randomUUID(), techStack: 'Node.js', username: 'ignored' };
  const project = changes => post('projects', { ...body, ...changes });
  assert.equal((await project()).status, 401);
  const account = { email: 'fixture@example.com', password: randomUUID() };
  for (const username of ['a_b', '../bad', 'a'.repeat(24), null]) {
    assert.equal((await post('auth/register', { ...account, username })).status, 400);
  }
  if (named) account.username = 'User-' + randomUUID().slice(0, 8);
  const { id, username } = await (await post('auth/register', account)).json();
  assert.equal(username, account.username?.toLowerCase());
  if (named) assert.equal((await post('auth/register', {
    ...account, username, email: 'another@example.com'
  })).status, 409);
  assert.match(id, /^[0-9a-f]{24}$/);
  cookie = (await post('auth/login', account)).headers.get('set-cookie').split(';')[0];
  for (const projectName of ['../x', 'a/b', 'a\\b', '%2f', '', 'a'.repeat(65), {}]) {
    assert.equal((await project({ projectName })).status, 400);
  }
  assert.equal((await project({ techStack: 'python' })).status, 400);
  const prefix = 'code/' + (username ?? id) + '_' + body.projectName + '/';
  const list = () => Array.fromAsync(container.listBlobsFlat({ prefix }));
  assert.equal((await list()).length, 0);
  t.after(async () => {
    for (const item of await list()) await container.getBlobClient(item.name)
      .deleteIfExists({ conditions: { ifMatch: item.properties.etag } });
    assert.equal((await list()).length, 0);
  });
  fail = true;
  assert.equal((await project()).status, 502);
  assert.equal((await list()).length, 0);
  fail = false;
  const results = await Promise.all([project(), project({ techStack: 'nodejs' })]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.equal((await results.find(r => r.ok).json()).prefix, prefix);
  assert.equal((await project()).status, 409);
  const source = 'base/nodejs/';
  const items = await Array.fromAsync(container.listBlobsFlat({ prefix: source }));
  assert.equal((await list()).length, items.length);
  for (const item of items) {
    const read = name => container.getBlobClient(name).downloadToBuffer();
    assert.ok((await read(item.name)).equals(await read(prefix + item.name.slice(source.length))));
  }
  if (named && process.env.TEST_WORKSPACE === '1') {
    await require('./workspace-check')({ server, origin, cookie, container, prefix, post, db, ioServer: io });
  }
});
