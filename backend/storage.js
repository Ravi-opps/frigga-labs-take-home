const { BlobServiceClient } = require('@azure/storage-blob');
const { readFileSync, existsSync } = require('node:fs');
const file = require('node:path').join(__dirname, '.env');

function storage() {
  const config = existsSync(file) ? require('node:util').parseEnv(readFileSync(file, 'utf8')) : {};
  const { STR, CON_N1, ACC_NAME, KEY } = { ...config, ...process.env };
  const service = BlobServiceClient.fromConnectionString(STR);
  if (!CON_N1 || !KEY || service.accountName !== ACC_NAME ||
      !STR.split(';').includes('AccountKey=' + KEY)) throw Error('Invalid storage configuration');
  return service.getContainerClient(CON_N1);
}
module.exports = storage;

if (require.main === module) {
  async function ensureCode() {
    const container = storage();
    const marker = container.getBlockBlobClient('code/.keep');
    try {
      await marker.upload('', 0, { conditions: { ifNoneMatch: '*' } });
    } catch (err) {
      if (![409, 412].includes(err.statusCode)) throw err;
    }
    if (!(await marker.exists())) throw Error();
    console.log('Verified code/.keep');
    let count = 0;
    for await (const item of container.listBlobsFlat({ prefix: 'base/nodejs/' })) count++;
    console.log('Starter blobs:', count);
  }
  ensureCode().catch(err => {
    console.error('Storage check failed', err.statusCode);
    process.exitCode = 1;
  });
}
