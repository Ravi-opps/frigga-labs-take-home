// This function runs as the container supervisor, separate from the shell UID.
function supervisor() {
  const http = require('node:http');
  const pending = new Map();
  let id = 0;
  const watchdog = setTimeout(() => process.exit(1), 90000);
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    if (line === 'renew') return watchdog.refresh();
    if (!line.startsWith('[')) return;
    const [key, status, data] = JSON.parse(line);
    const res = pending.get(key);
    if (!res) return;
    pending.delete(key);
    res.writeHead(status, { 'Content-Type': res.kind });
    res.end(Buffer.from(data, 'base64'));
  });
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || pending.size >= 8 || req.url.length > 350) {
      res.writeHead(403).end();
      return;
    }
    const key = ++id;
    res.kind = req.url.endsWith('.tgz') ? 'application/octet-stream' : 'application/json';
    pending.set(key, res);
    res.once('close', () => pending.delete(key));
    process.stdout.write(JSON.stringify([key, req.url]) + '\n');
  });
  server.maxConnections = 20;
  server.listen(4873, '127.0.0.1');
}

function permitted(path) {
  return typeof path === 'string' && path.length <= 350 &&
    /^\/(?:@[a-z0-9][a-z0-9._-]*(?:%2f|\/))?[a-z0-9][a-z0-9._-]*(?:\/-\/[a-z0-9][a-z0-9._+-]*\.tgz)?$/i.test(path);
}

async function broker(box) {
  const channel = await box.attach({ stream: true, stdin: true, stdout: true, stderr: true, hijack: true });
  const output = new (require('node:stream').PassThrough)();
  box.modem.demuxStream(channel, output, new (require("node:stream").Writable)({ write(chunk, enc, cb) { cb(); } }));
  let remaining = 32 * 1024 * 1024, requests = 256, busy = 0;
  const send = line => {
    if (!channel.destroyed && channel.writableLength < 10 * 1024 * 1024) channel.write('\n' + line + '\n');
  };
  channel.on('error', () => output.end());
  channel.on('close', () => output.end());
  require('node:readline').createInterface({ input: output }).on('line', async line => {
    let key, path;
    try { [key, path] = JSON.parse(line); } catch { return; }
    if (!Number.isSafeInteger(key)) return;
    const reply = (status, bytes = Buffer.alloc(0)) => send(JSON.stringify([key, status, bytes.toString('base64')]));
    if (!permitted(path) || --requests < 0 || busy >= 8 || remaining <= 0) return reply(403);
    busy++;
    try {
      const response = await fetch('https://registry.npmjs.org' + path, {
        redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { accept: path.endsWith('.tgz') ? '*/*' : 'application/vnd.npm.install-v1+json' }
      });
      if (!response.ok) {
        await response.body?.cancel();
        return reply(response.status === 404 ? 404 : 502);
      }
      const chunks = [];
      let length = 0;
      for await (const chunk of response.body) {
        remaining -= chunk.length;
        length += chunk.length;
        if (remaining < 0 || length > 4194304) return reply(413);
        chunks.push(chunk);
      }
      reply(200, Buffer.concat(chunks));
    } catch { reply(502); } finally { busy--; }
  });
  return { renew: () => send('renew'), close: () => channel.destroy() };
}

module.exports = { supervisor, broker, permitted };
