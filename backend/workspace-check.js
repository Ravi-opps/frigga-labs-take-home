const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { once } = require('node:events');

module.exports = async function check({ server, origin, cookie, container, prefix, post, db, ioServer }) {
  const url = 'http://127.0.0.1:' + server.address().port;
  const roomId = prefix.slice(5, -1);
  const list = token => fetch(url + '/api/projects', { headers: { cookie: token } });
  assert.equal((await list('')).status, 401);
  assert.deepEqual((await (await list(cookie)).json()).map(p => p.roomId), [roomId]);
  const other = { email: 'other@example.com', password: require('node:crypto').randomUUID() };
  await post('auth/register', other);
  const login = await fetch(url + '/api/auth/login', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(other) });
  const foreign = login.headers.get('set-cookie').split(';')[0];
  assert.deepEqual(await (await list(foreign)).json(), []);
  const connect = (token, Origin = origin) => io(url, { transports: ['websocket'],
    forceNew: true, reconnection: false, query: { roomId }, extraHeaders: { Cookie: token, Origin } });
  const wait = (socket, name) => once(socket, name, { signal: AbortSignal.timeout(20000) })
    .catch(() => { throw Error('Timeout awaiting ' + name); });
  for (const args of [[''], [foreign], [cookie, 'https://invalid.example']]) {
    const s = connect(...args);
    try { await wait(s, 'connect_error'); } finally { s.disconnect(); }
  }
  const slots = db.collection('workspaceSlots');
  const { userId } = await db.collection('projects').findOne({ _id: prefix });
  await slots.insertOne({ _id: 0, owner: userId, expires: new Date(0), token: 'expired' });
  let s = connect(cookie);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const released = async () => {
    for (let i = 0; i < 100 && await db.collection('workspaceSlots').countDocuments(); i++) await pause(150);
    assert.equal(await db.collection('workspaceSlots').countDocuments(), 0);
  };
  const heartbeat = setInterval(() => { if (s.connected) s.emit('keepAlive'); }, 2500);
  s.on('connect_error', err => console.warn('Connection rejected', err.message));
  s.on('workspaceError', message => console.warn(message));
  const call = (event, body) => s.timeout(10000).emitWithAck(event, body);
  try {
    const [loaded] = await wait(s, 'loaded');
    assert.equal(await slots.findOne({ token: 'expired' }), null);
    const competing = connect(cookie);
    try { await wait(competing, 'disconnect'); } finally { competing.disconnect(); }
    assert.ok(loaded.rootContent.some(e => e.path === 'src'));
    assert.ok((await call('fetchDir', 'src')).some(e => e.path === 'src/index.js'));
    assert.match(await call('fetchContent', { path: 'src/index.js' }), /Hello/);
    assert.ok((await call('fetchContent', { path: '../etc/passwd' })).error);
    const path = 'nested/check.js';
    const content = 'console.log(12345 * 2)';
    assert.ok((await call('updateContent', { path, content })).ok);
    assert.equal((await container.getBlobClient(prefix + path).downloadToBuffer()).toString(), content);
    let output = '';
    s.on('terminal', ({ data }) => { output += data.toString(); });
    assert.ok((await call('requestTerminal')).ok);
    assert.ok((await call('resizeTerminal', { cols: 91, rows: 31 })).ok);
    const cmd = 'test -t 0 && stty size && test ! -e /var/run/docker.sock && test -z "$STR" && ln -s /etc escape && node nested/check.js\n';
    assert.ok((await call('terminalData', { data: cmd })).ok);
    for (let i = 0; i < 100 && !output.includes('24690'); i++) await new Promise(r => setTimeout(r, 50));
    assert.ok(output.includes('31 91') && output.includes('24690'));
    assert.ok((await call('fetchContent', { path: 'escape/passwd' })).error);
    assert.ok((await call('updateContent', { path: 'escape/foo', content })).error);
    async function shell(command, expected) {
      output = '';
      assert.ok((await call('terminalData', { data: command + '\n' })).ok);
      const matches = () => require('node:util').stripVTControlCharacters(output).includes(expected);
      for (let i = 0; i < 250 && !matches(); i++) await pause(100);
      assert.ok(matches(), output.slice(-450));
    }
    await shell('npm install is-number@7.0.0 && node -e "console.log(require(\'is-number\')(42), 7*111)"', 'true 777');
    await shell('node -e "Promise.all([\'http://192.0.2.1\',\'http://127.0.0.1:4000\',\'https://example.com\'].map(u=>fetch(u).then(()=>0,()=>1))).then(a=>console.log(a.join(\'/\'),Object.keys(require(\'os\').networkInterfaces())))"', '1/1/1');
    await shell('node -e "fetch(\'http://127.0.0.1:4873/-/whoami\').then(r=>console.log(r.status))"', '403');
    await shell('mkdir -p a/b && echo created > a/b/test && echo changed > src/index.js && rm nested/check.js && echo $((77*13))', '1001');
    const blob = name => container.getBlobClient(prefix + name);
    for (let i = 0; i < 40 && !(await blob('a/b/test').exists()); i++) await pause(300);
    assert.equal((await blob('a/b/test').downloadToBuffer()).toString(), 'created\n');
    assert.ok(!(await call('syncWorkspace')).error);
    assert.equal(await blob(path).exists(), false);
    assert.equal((await blob('src/index.js').downloadToBuffer()).toString(), 'changed\n');
    assert.equal((await Array.fromAsync(container.listBlobsFlat({ prefix: prefix + 'node_modules/' }))).length, 0);
    await shell('echo flushed > a/b/test && echo $((51*17))', '867');
    s.disconnect();
    await released();
    s = connect(cookie);
    await wait(s, 'loaded');
    assert.equal(await call('fetchContent', { path: 'a/b/test' }), 'flushed\n');
    assert.ok((await call('fetchContent', { path })).error);
    assert.match(await call('fetchContent', { path: 'package.json' }), /is-number/);
    assert.ok((await call('requestTerminal')).ok);
    const exit = wait(s, 'terminalExit');
    await call('terminalData', { data: 'exit\n' });
    await exit;
    clearInterval(heartbeat);
    await wait(s, 'disconnect');
    await released();
    s = connect(cookie);
    await wait(s, 'loaded');
    const external = container.getBlockBlobClient(prefix + 'a/b/test');
    const { etag } = await external.getProperties();
    await external.uploadData(Buffer.from('external'), { conditions: { ifMatch: etag } });
    assert.ok((await call('requestTerminal')).ok);
    const conflict = wait(s, 'workspaceError');
    const stopped = wait(s, 'disconnect');
    await call('terminalData', { data: 'echo stale > a/b/test\n' });
    await conflict;
    await stopped;
    await released();
    assert.equal((await external.downloadToBuffer()).toString(), 'external');
    s = connect(cookie);
    await wait(s, 'loaded');
    assert.equal(await call('fetchContent', { path: 'a/b/test' }), 'external');
    const disconnected = wait(s, 'disconnect');
    await post('auth/logout', {});
    await disconnected;
  } finally {
    clearInterval(heartbeat);
    s.disconnect();
    await released();
    await ioServer.drain();
  }
};
