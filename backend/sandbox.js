const Docker = require('dockerode');
const docker = new Docker({ socketPath: process.platform === 'win32'
  ? '//./pipe/docker_engine' : '/var/run/docker.sock' });
const max = 65536;
const { supervisor } = require('./registry');
const image = 'node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
function runtime(env = process.env) {
  const name = env.WORKSPACE_RUNTIME;
  if (env.NODE_ENV === 'production' && !['runsc', 'kata-runtime', 'io.containerd.kata.v2'].includes(name)) {
    throw Error('Isolated runtime required');
  }
  return name || 'runc';
}
function excluded(name) {
  return ['node_modules', '.git', '.npm', '.cache', '.npmrc', '.env'].includes(name) ||
    name.startsWith('.env.') || name.startsWith('.save-');
}

function validate(path, root = false) {
  if (root && path === '') return;
  if (typeof path !== 'string' || path.length > 240 ||
      path.split('/').some(p => excluded(p) || !/^[a-zA-Z0-9_.@ -]{1,100}$/.test(p) || p === '.' || p === '..')) {
    throw Error('Invalid path');
  }
}

// Runs only inside the container. Pin each parent directory before descending.
function fileWorker(excluded) {
  const fs = require('node:fs');
  const c = fs.constants;
  const [op, path, data] = process.argv.slice(1);
  const parts = path.split('/');
  const name = parts.pop();
  let dir = '/workspace';
  for (const part of parts) {
    const next = dir + '/' + part;
    if (op === 'write') {
      try { fs.mkdirSync(next); } catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
    dir = '/proc/self/fd/' + fs.openSync(next, c.O_DIRECTORY | c.O_NOFOLLOW);
  }
  const target = dir + '/' + name;
  let result = true;
  if (op === 'scan') {
    result = { files: [], skipped: [] };
    let count = 0, total = 0;
    function visit(dir, prefix) {
      const entries = fs.opendirSync(dir);
      for (let entry; (entry = entries.readSync());) {
        if (++count > 512) throw Error();
        if (excluded(entry.name)) continue;
        const relative = prefix + entry.name;
        if (relative.length > 240 || !/^[a-zA-Z0-9_.@ -]{1,100}$/.test(entry.name)) {
          result.skipped.push(relative);
          continue;
        }
        const path = dir + '/' + entry.name;
        if (!entry.isDirectory() && !entry.isFile()) {
          result.skipped.push(relative);
          continue;
        }
        const fd = fs.openSync(path, c.O_NOFOLLOW | c.O_NONBLOCK | (entry.isDirectory() ? c.O_DIRECTORY : 0));
        const stat = fs.fstatSync(fd);
        if (stat.isDirectory()) visit('/proc/self/fd/' + fd, relative + '/');
        else if (stat.isFile() && stat.nlink === 1) {
          if (stat.size > 65536 || (total += stat.size) > 4194304 || result.files.length >= 128) throw Error();
          const bytes = Buffer.alloc(stat.size);
          if (fs.readSync(fd, bytes) !== stat.size || fs.fstatSync(fd).mtimeMs !== stat.mtimeMs) throw Error();
          result.files.push([relative, bytes.toString('base64')]);
        } else result.skipped.push(relative);
        fs.closeSync(fd);
      }
      entries.closeSync();
    }
    visit(dir, '');
  } else if (op === 'list') {
    const fd = fs.openSync(target, c.O_DIRECTORY | c.O_NOFOLLOW);
    result = [];
    const entries = fs.opendirSync('/proc/self/fd/' + fd);
    for (let e; (e = entries.readSync());) {
      if (excluded(e.name) || (!e.isFile() && !e.isDirectory())) continue;
      if (result.length >= 256) throw Error();
      result.push({ name: e.name, type: e.isDirectory() ? 'dir' : 'file',
        path: path ? path + '/' + e.name : e.name });
    }
  } else if (op === 'read') {
    const fd = fs.openSync(target, c.O_NOFOLLOW | c.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) throw Error();
    const buf = Buffer.alloc(65537);
    const size = fs.readSync(fd, buf);
    if (size > 65536) throw Error();
    result = buf.subarray(0, size).toString('base64');
  } else {
    try {
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.nlink !== 1) throw Error();
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const tmp = dir + '/.save-' + require('node:crypto').randomUUID();
    fs.writeFileSync(tmp, Buffer.from(data, 'base64'), { flag: 'wx' });
    fs.renameSync(tmp, target);
  }
  process.stdout.write(JSON.stringify(result));
}

async function createBox() {
  const requested = runtime();
  if (process.env.NODE_ENV === 'production') {
    const info = await docker.info();
    if (!Object.hasOwn(info.Runtimes, requested) || !info.MemoryLimit || !info.CpuCfsQuota ||
        !info.PidsLimit || !info.SwapLimit || !info.SecurityOptions.some(s => s.includes('seccomp'))) {
      throw Error('Sandbox prerequisites unavailable');
    }
  }
  const memory = 256 * 1024 * 1024;
  const box = await docker.createContainer({
    Image: image, User: '1001:1001', WorkingDir: '/',
    Entrypoint: ['/usr/local/bin/node'], Cmd: ['-e', '(' + supervisor.toString() + ')()'],
    OpenStdin: true, NetworkDisabled: true,
    Labels: { 'tkhm.workspace': 'true' },
    HostConfig: {
      AutoRemove: true, NetworkMode: 'none', ReadonlyRootfs: true,
      CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges:true'],
      Memory: memory, MemorySwap: memory, NanoCpus: 500000000, PidsLimit: 64,
      LogConfig: { Type: 'none' }, Init: true, Runtime: requested,
      Tmpfs: { '/workspace': 'rw,nosuid,nodev,size=32m,uid=1000,gid=1000,mode=0700',
        '/tmp': 'rw,nosuid,nodev,noexec,size=32m,mode=1777' }
    }
  });
  try {
    const config = await box.inspect();
    const host = config.HostConfig;
    if (host.Runtime !== requested || host.Privileged || host.NetworkMode !== 'none' ||
        host.Binds?.length || host.VolumesFrom?.length || host.PidMode === 'host' ||
        !host.ReadonlyRootfs || host.Memory !== memory || host.PidsLimit !== 64) throw Error();
    return box;
  } catch (err) {
    await box.remove({ force: true });
    throw err;
  }
}

async function file(box, op, path, data = Buffer.alloc(0)) {
  validate(path, op === 'list' || op === 'scan');
  if (data.length > max) throw Error();
  const exec = await box.exec({ User: '1000:1000', WorkingDir: '/workspace',
    Cmd: ['node', '-e', '(' + fileWorker.toString() + ')(' + excluded.toString() + ')',
    '--', op, path, data.toString('base64')], AttachStdout: true, Tty: true });
  const stream = await exec.start({ Tty: true, hijack: true });
  const timer = setTimeout(() => stream.destroy(Error()), 10000);
  try {
    let output = '';
    stream.setEncoding('utf8');
    for await (const chunk of stream) {
      output += chunk;
      if (output.length > (op === 'scan' ? 6200000 : 150000)) throw Error();
    }
    return JSON.parse(output);
  } finally { clearTimeout(timer); }
}

module.exports = { createBox, file, validate, max, runtime, image };
