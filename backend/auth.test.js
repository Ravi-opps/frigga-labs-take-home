const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { createApp, localUri } = require('./server');

test('authentication against local MongoDB', async t => {
  const client = new MongoClient(localUri, { serverSelectionTimeoutMS: 4000 });
  const db = client.db('tkhm_test_' + randomUUID());
  await client.connect();
  t.after(async () => {
    try { await db.dropDatabase(); } finally { await client.close(); }
  });
  const app = await createApp(db);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/auth/';
  async function call(route, status, body, cookie = '') {
    const res = await fetch(url + route, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(body)
    });
    assert.equal(res.status, status);
    if (status !== 204) {
      const result = await res.json();
      if (res.ok) assert.deepEqual(Object.keys(result).sort(), ['email', 'id']);
    }
    return res.headers.get('set-cookie');
  }
  const account = { email: 'Test@example.com', password: randomUUID() };
  await call('register', 400, { ...account, password: 'short' });
  await call('register', 201, account);
  await call('register', 409, { ...account, email: 'test@example.com' });
  await call('register', 201, { ...account, email: 'two@example.com' });
  const rows = await db.collection('users').find().toArray();
  assert.equal(rows.length, 2);
  assert.ok(!JSON.stringify(rows).includes(account.password));
  assert.match(rows[0].passwordHash, /^[a-f0-9]{128}$/);
  assert.notEqual(rows[0].salt, rows[1].salt);
  assert.notEqual(rows[0].passwordHash, rows[1].passwordHash);
  await call('login', 401, { ...account, password: randomUUID() });
  await call('me', 401);
  const header = await call('login', 200, account);
  assert.match(header, /HttpOnly.*SameSite=Strict/);
  const cookie = header.split(';')[0];
  const sessions = db.collection('sessions');
  assert.ok(!JSON.stringify(await sessions.findOne()).includes(cookie.split('=')[1]));
  await call('me', 200, undefined, cookie);
  await call('logout', 204, {}, cookie);
  await call('me', 401, undefined, cookie);
  const second = (await call('login', 200, account)).split(';')[0];
  await sessions.updateOne({}, { $set: { expiresAt: new Date(0) } });
  await call('me', 401, undefined, second);
});
