const { randomUUID } = require('node:crypto');

// Fixed slot IDs bound global concurrency. One unique owner per active slot.
module.exports = async function acquire(db, project) {
  const slots = db.collection('workspaceSlots');
  await slots.createIndex({ owner: 1 }, { unique: true });
  await slots.deleteMany({ expires: { $lte: new Date() } });
  const token = randomUUID();
  const expiry = () => new Date(Date.now() + 120000);
  for (let i = 0; i < 4; i++) {
    const id = { _id: i, token };
    try {
      await slots.insertOne({ ...id, owner: project.userId, prefix: project.prefix, expires: expiry() });
      return {
        async renew() {
          const result = await slots.updateOne({ ...id, expires: { $gt: new Date() } },
            { $set: { expires: expiry() } });
          if (!result.matchedCount) throw Error('Lease expired');
        },
        release: () => slots.deleteOne(id)
      };
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw Object.assign(Error('Workspace quota'), { code: 'QUOTA' });
};
