const express = require('express');
const { MongoClient } = require('mongodb');
const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const isEmail = require('validator/lib/isEmail');
const { rateLimit } = require('express-rate-limit');

const localUri = 'mongodb://127.0.0.1:27018/tkhm';
const lifetime = 24 * 3600 * 1000;
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const random = () => crypto.randomBytes(32).toString('hex');
const derive = (password, salt) => scrypt(password, salt, 64, {
  N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024
});
const publicUser = ({ _id, email, username }) => ({ id: _id, email, username });

async function createApp(db, storage = require('./storage')) {
  const users = db.collection('users');
  const sessions = db.collection('sessions');
  await users.createIndex({ email: 1 }, { unique: true });
  await users.createIndex({ username: 1 }, { unique: true, sparse: true });
  await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection('projects').createIndex({ userId: 1, slot: 1 }, {
    unique: true, partialFilterExpression: { slot: { $exists: true } }
  });

  const app = express();
  const cookie = { httpOnly: true, sameSite: 'strict', path: '/',
    secure: process.env.NODE_ENV === 'production' };
  const name = cookie.secure ? '__Host-tkhm' : 'tkhm';
  app.use(require('helmet')(), require('cookie-parser')());
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ error: 'JSON required' });
    }
    const token = req.cookies[name];
    if (typeof token === 'string') req.sessionId = digest(token);
    next();
  });
  app.use(express.json({ limit: '4kb' }));
  const auth = express.Router();
  app.use('/api/auth', auth);
  const limit = rateLimit({ windowMs: 900000, limit: 30, legacyHeaders: false,
    message: { error: 'Too many attempts' } });

  function credentials(req, res, next) {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || !isEmail(email.trim()) ||
        typeof password !== 'string' || Array.from(password).length < 15 ||
        password.length > 256 || !password.trim()) {
      return res.status(400).json({ error: 'Provide a valid email and a 15–256 character password' });
    }
    req.email = email.trim().toLowerCase();
    next();
  }

  auth.post('/register', limit, credentials, async (req, res) => {
    const raw = req.body.username;
    if (raw !== undefined && (typeof raw !== 'string' || !/^[a-zA-Z][a-zA-Z0-9-]{0,22}$/.test(raw))) {
      return res.status(400).json({ error: 'Invalid username' });
    }
    const identity = raw === undefined ? {} : { username: raw.toLowerCase() };
    const salt = random();
    const hash = await derive(req.body.password, salt);
    try {
      const { insertedId } = await users.insertOne({
        ...identity, email: req.email, salt, passwordHash: hash.toString('hex'), createdAt: new Date()
      });
      res.status(201).json({ id: insertedId, email: req.email, ...identity });
    } catch (err) {
      if (err.code !== 11000) throw err;
      res.status(409).json({ error: 'Email or username already registered' });
    }
  });

  auth.post('/login', limit, credentials, async (req, res) => {
    const user = await users.findOne({ email: req.email });
    const hash = await derive(req.body.password, user?.salt || random());
    if (!user || !crypto.timingSafeEqual(hash, Buffer.from(user.passwordHash, 'hex'))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (req.sessionId) await sessions.deleteOne({ _id: req.sessionId });
    const token = random();
    await sessions.insertOne({ _id: digest(token), userId: user._id,
      expiresAt: new Date(Date.now() + lifetime) });
    res.cookie(name, token, { ...cookie, maxAge: lifetime }).json(publicUser(user));
  });

  async function lookup(sessionId) {
    const session = sessionId && await sessions.findOne({
      _id: sessionId, expiresAt: { $gt: new Date() }
    });
    return session && await users.findOne({ _id: session.userId },
      { projection: { email: 1, username: 1 } });
  }
  app.locals.attach = (server, origins) => require('./workspace')(server, origins, db, storage,
    token => lookup(digest(token)), name);
  async function requireUser(req, res, next) {
    const user = await lookup(req.sessionId);
    if (!user) return res.status(401).json({ error: 'Login required' });
    req.user = user;
    next();
  }
  auth.get('/me', requireUser, (req, res) => res.json(publicUser(req.user)));
  app.post('/api/projects', requireUser, rateLimit({
    windowMs: 60000, limit: 20, keyGenerator: req => req.user._id.toHexString()
  }), require('./projects')(db, storage));
  app.get('/api/projects', requireUser, async (req, res) => {
    const projects = await db.collection('projects').find({ userId: req.user._id, state: 'ready' },
      { projection: { _id: 0, projectName: 1, techStack: 1, prefix: 1, createdAt: 1 } }).toArray();
    res.json(projects.map(p => ({ ...p, roomId: p.prefix.slice(5, -1) })));
  });

  auth.post('/logout', async (req, res) => {
    if (req.sessionId) await sessions.deleteOne({ _id: req.sessionId });
    res.clearCookie(name, cookie).sendStatus(204);
  });

  app.use((err, req, res, next) => {
    const status = [400, 413, 415].includes(err.status) ? err.status : 500;
    res.status(status).json({ error: status === 500 ? 'Server error' : 'Invalid request' });
  });
  return app;
}

module.exports = { createApp, localUri };
if (require.main === module) {
  async function start() {
    const client = new MongoClient(process.env.MONGODB_URI || localUri);
    const app = await createApp(client.db());
    const port = Number(process.env.PORT || 4000);
    const server = require('node:http').createServer(app);
    const origins = process.env.WORKSPACE_ORIGINS || 'http://127.0.0.1:' + port + ',http://localhost:' + port;
    const io = app.locals.attach(server, origins.split(','));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
      await io.close();
      await io.drain();
      await client.close();
    });
    server.listen(port, '127.0.0.1', err => {
      if (err) process.exit(1);
      console.log('Auth API listening on port', port);
    });
  }
  start().catch(() => {
    console.error('Startup failed. Check MongoDB and configuration.');
    process.exit(1);
  });
}
