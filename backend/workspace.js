const { Server } = require('socket.io');
const { createBox, file, validate, runtime } = require('./sandbox');
const { broker } = require('./registry');
const acquire = require('./lease');
const persistence = require('./persistence');

module.exports = function attach(server, origins, db, storage, lookup, cookieName) {
  runtime();
  if (process.env.NODE_ENV === 'production' && origins.some(o => !o.startsWith('https://') || new URL(o).origin !== o)) {
    throw Error('Production requires HTTPS origins');
  }
  const idle = Number(process.env.WORKSPACE_IDLE_SECONDS || 900) * 1000;
  if (!Number.isSafeInteger(idle) || idle < 5000 || idle > 86400000) throw Error('Invalid idle timeout');
  const closing = new Set();
  const io = new Server(server, {
    transports: ['websocket'], maxHttpBufferSize: 150000,
    allowRequest: (req, done) => done(null, !!req.headers.origin && origins.includes(req.headers.origin))
  });
  io.engine.use(require('cookie-parser')());
  io.use(async (socket, next) => {
    try {
      const token = socket.request.cookies[cookieName];
      const room = socket.handshake.query.roomId;
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
          typeof room !== 'string' || !/^[a-z0-9-]{1,24}_[a-zA-Z0-9_-]{1,64}$/.test(room)) throw Error();
      const prefix = 'code/' + room + '/';
      const allowed = async () => {
        const user = await lookup(token);
        return user && db.collection('projects').findOne({ _id: prefix, userId: user._id, state: 'ready' });
      };
      const project = await allowed();
      if (!project) throw Error();
      socket.data = { prefix, allowed, project };
      next();
    } catch { next(Error('Workspace unavailable')); }
  });

  io.on('connection', socket => {
    const { prefix, allowed, project } = socket.data;
    let box, terminal, stream, queue = Promise.resolve(), pending = 0;
    let lease, bridge, store, ready = false, syncing = false, checking = false;
    let output = 0, events = 0, activity = Date.now(), lastRenewal = 0;
    const stop = () => socket.disconnect(true);
    const interval = setInterval(async () => {
      output = events = 0;
      if (checking || !lease) return;
      checking = true;
      try {
        if ((ready && Date.now() - activity > idle) || !await allowed()) return stop();
        if (Date.now() - lastRenewal > 20000) {
          await lease.renew();
          bridge?.renew();
          lastRenewal = Date.now();
        }
        if (ready && !syncing && socket.connected) {
          syncing = true;
          queue = queue.then(async () => {
            const changes = await store.sync();
            if (changes) socket.emit('synced', { changes });
          }).catch(err => {
            socket.emit('workspaceError', 'Sync failed. Check limits or reconnect.');
            if ([409, 412].includes(err.statusCode)) stop();
          }).finally(() => { syncing = false; });
        }
      } catch { stop(); } finally { checking = false; }
    }, 2000);

    async function cleanup() {
      clearInterval(interval);
      stream?.destroy();
      try {
        await queue;
        stream?.destroy();
        if (ready) {
          await lease.renew();
          // Freeze remaining shell jobs before the final filesystem snapshot.
          const freeze = await box.exec({ User: '1000:1000', Cmd: ['/bin/sh', '-c', 'kill -STOP -1 || true'] });
          const done = await freeze.start({ hijack: true });
          for await (const chunk of done) { /* drain */ }
          await store.sync();
        }
      } catch { console.warn('Workspace final sync incomplete'); }
      finally {
        bridge?.close();
        if (box) await box.remove({ force: true }).catch(err => {
          if (![404,409].includes(err.statusCode)) console.warn('Workspace cleanup pending');
        });
        await lease?.release().catch(() => console.warn('Lease cleanup pending'));
      }
    }
    socket.once('disconnect', () => {
      const task = cleanup();
      closing.add(task);
      task.finally(() => closing.delete(task));
    });

    function handle(event, action) {
      socket.on(event, (...args) => {
        const ack = typeof args.at(-1) === 'function' ? args.pop() : () => {};
        if (++events > 400 || ++pending > 64) return stop();
        queue = queue.then(async () => {
          if (!socket.connected || !await allowed()) return stop();
          const result = await action(args[0]);
          activity = Date.now();
          ack(result);
        }).catch(() => ack({ error: 'Workspace operation failed' })).finally(() => pending--);
      });
    }

    async function load() {
      lease = await acquire(db, project);
      if (!socket.connected) return;
      box = await createBox();
      bridge = await broker(box);
      await box.start();
      if (!socket.connected) return;
      box.wait().then(stop, stop);
      store = persistence(box, storage(), prefix);
      await store.hydrate();
      if (!socket.connected) return;
      ready = true;
      activity = Date.now();
      handle('keepAlive', () => ({ ok: true }));
      handle('syncWorkspace', async () => ({ changes: await store.sync() }));
      handle('fetchDir', path => file(box, 'list', path));
      handle('fetchContent', async ({ path }) =>
        Buffer.from(await file(box, 'read', path), 'base64').toString('utf8'));
      handle('updateContent', async ({ path, content }) => {
        validate(path);
        if (typeof content !== 'string') throw Error();
        try {
          await store.save(path, Buffer.from(content), true);
          return { ok: true };
        } catch (err) {
          if (!err.statusCode && !err.code) throw err;
          socket.emit('workspaceError', 'Save failed. Reconnect to reload Azure.');
          stop();
          throw Error();
        }
      });
      handle('requestTerminal', async () => {
        if (stream) throw Error();
        terminal = await box.exec({ User: '1000:1000', WorkingDir: '/workspace', Cmd: ['/bin/sh', '-i'],
          Env: ['TERM=xterm-256color', 'HOME=/tmp', 'npm_config_registry=http://127.0.0.1:4873/',
            'npm_config_audit=false', 'npm_config_fund=false', 'npm_config_fetch_retries=0',
            'npm_config_replace_registry_host=always', 'npm_config_progress=false'],
          Tty: true, AttachStdin: true, AttachStdout: true, AttachStderr: true });
        stream = await terminal.start({ Tty: true, stdin: true, hijack: true });
        stream.on('data', data => {
          output += data.length;
          if (output > 1048576 || socket.conn.writeBuffer.length > 128) return stop();
          socket.emit('terminal', { data });
        });
        stream.once('error', stop);
        stream.once('close', () => {
          stream = terminal = null;
          socket.emit('terminalExit');
        });
        return { ok: true };
      });
      handle('terminalData', ({ data }) => {
        if (!stream || typeof data !== 'string' || Buffer.byteLength(data) > 8192 ||
            stream.writableLength > 65536) throw Error();
        stream.write(data);
        return { ok: true };
      });
      handle('resizeTerminal', async ({ cols, rows }) => {
        if (!stream || ![cols, rows].every(n => Number.isInteger(n) && n >= 2 && n <= 500)) throw Error();
        await terminal.resize({ w: cols, h: rows });
        return { ok: true };
      });
      socket.emit('loaded', { rootContent: await file(box, 'list', '') });
    }
    queue = load().catch(err => {
      if (err.code !== 'QUOTA') console.warn('Workspace startup failed', err.code, err.statusCode);
      socket.emit('workspaceError', err.code === 'QUOTA' ? 'Workspace quota reached' : 'Workspace unavailable');
      stop();
    });
  });
  io.drain = () => Promise.allSettled([...closing]);
  return io;
};
