const source = 'base/nodejs/';
const collision = Symbol('collision');

module.exports = function projects(db, storage) {
  const registry = db.collection('projects');
  return async (req, res) => {
    const { projectName, techStack } = req.body || {};
    if (typeof projectName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(projectName) ||
        typeof techStack !== 'string' || !/^node\.?js$/i.test(techStack)) {
      return res.status(400).json({ error: 'Invalid project name or unsupported stack' });
    }
    const userId = req.user._id;
    const owner = req.user.username ?? userId.toHexString();
    const prefix = 'code/' + owner + '_' + projectName + '/';
    const project = { projectName, techStack: 'nodejs', prefix };
    const conflict = () => res.status(409).json({ error: 'Project already exists or is reserved' });
    const existing = await registry.find({ userId }, { projection: { slot: 1 } }).toArray();
    if (existing.some(p => p._id === prefix)) return conflict();
    const legacy = existing.filter(p => p.slot === undefined).length;
    let reserved = false;
    for (let slot = legacy; slot < 20; slot++) {
      if (existing.some(p => p.slot === slot)) continue;
      try {
        await registry.insertOne({ _id: prefix, userId, slot, ...project, state: 'creating', createdAt: new Date() });
        reserved = true;
        break;
      } catch (err) {
        if (err.code !== 11000) throw err;
        if (await registry.findOne({ _id: prefix })) return conflict();
      }
    }
    if (!reserved) return res.status(429).json({ error: 'Project quota reached' });

    const created = [];
    try {
      const container = storage();
      for await (const existing of container.listBlobsFlat({ prefix })) throw collision;
      for await (const item of container.listBlobsFlat({ prefix: source })) {
        const relative = item.name.slice(source.length);
        if (!relative || relative.endsWith('/')) continue;
        if (relative.includes('\\') || relative.split('/').some(p => !p || p === '.' || p === '..')) {
          throw Error('Invalid starter path');
        }
        const blob = container.getBlockBlobClient(prefix + relative);
        const data = await container.getBlobClient(item.name).downloadToBuffer(0, undefined, {
          conditions: { ifMatch: item.properties.etag }
        });
        try {
          const { etag } = await blob.uploadData(data, { conditions: { ifNoneMatch: '*' },
            blobHTTPHeaders: { blobContentType: item.properties.contentType } });
          created.push({ blob, etag });
        } catch (err) {
          if ([409, 412].includes(err.statusCode)) throw collision;
          throw err;
        }
      }
      if (!created.length) throw Error('Empty starter');
    } catch (err) {
      const cleanup = await Promise.allSettled(created.map(({ blob, etag }) =>
        blob.deleteIfExists({ conditions: { ifMatch: etag } })));
      if (cleanup.every(result => result.status === 'fulfilled')) {
        await registry.deleteOne({ _id: prefix, state: 'creating' });
      } else {
        await registry.updateOne({ _id: prefix }, { $set: { state: 'cleanup_required' } });
      }
      if (err === collision) return conflict();
      return res.status(502).json({ error: 'Starter copy failed' });
    }
    await registry.updateOne({ _id: prefix }, { $set: { state: 'ready', files: created.length } });
    res.status(201).json({ ...project, files: created.length });
  };
};
