const { file, validate, max } = require('./sandbox');
const digest = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex');

module.exports = function persistence(box, container, prefix) {
  const versions = new Map();
  let total = 0;
  function check(path, size) {
    validate(path);
    const next = total + size - (versions.get(path)?.size || 0);
    if ((!versions.has(path) && versions.size >= 128) || size > max || next > 4194304) throw Error();
    return next;
  }
  async function hydrate() {
    for await (const item of container.listBlobsFlat({ prefix })) {
      const path = item.name.slice(prefix.length);
      const { etag, contentLength } = item.properties;
      total = check(path, contentLength);
      const bytes = await container.getBlobClient(item.name).downloadToBuffer(0, undefined,
        { conditions: { ifMatch: etag } });
      await file(box, 'write', path, bytes);
      versions.set(path, { etag, size: bytes.length, hash: digest(bytes) });
    }
  }
  async function save(path, bytes, editor = false) {
    const next = check(path, bytes.length);
    const old = versions.get(path);
    const hash = digest(bytes);
    if (editor) await file(box, 'write', path, bytes);
    if (!editor && old?.hash === hash) return false;
    const { etag } = await container.getBlockBlobClient(prefix + path).uploadData(bytes, {
      conditions: old ? { ifMatch: old.etag } : { ifNoneMatch: '*' }
    });
    versions.set(path, { etag, size: bytes.length, hash });
    total = next;
    return true;
  }
  async function sync() {
    const { files, skipped } = await file(box, 'scan', '');
    if (!Array.isArray(files) || !Array.isArray(skipped) || files.length > 128) throw Error();
    const current = new Map();
    for (const [path, encoded] of files) {
      validate(path);
      current.set(path, Buffer.from(encoded, 'base64'));
    }
    let changes = 0;
    for (const [path, old] of versions) {
      if (current.has(path) || skipped.some(p => path === p || path.startsWith(p + '/'))) continue;
      await container.getBlobClient(prefix + path).delete({ conditions: { ifMatch: old.etag } });
      versions.delete(path);
      total -= old.size;
      changes++;
    }
    for (const [path, bytes] of current) if (await save(path, bytes)) changes++;
    return changes;
  }
  return { hydrate, save, sync };
};
