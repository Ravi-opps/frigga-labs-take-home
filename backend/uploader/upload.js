const { BlobServiceClient } = require("@azure/storage-blob");
const { readFileSync } = require("node:fs");
const path = require("node:path");

async function main() {
  process.loadEnvFile(path.join(__dirname, "../.env"));
  const { STR, ACC_NAME, KEY, CON_N1 } = process.env;
  if (!STR || !ACC_NAME || !KEY || !CON_N1) throw Error();
  const service = BlobServiceClient.fromConnectionString(STR);
  if (service.accountName !== ACC_NAME || !STR.split(";").includes("AccountKey=" + KEY)) {
    throw Object.assign(Error(), { code: "ConfigMismatch" });
  }
  const container = service.getContainerClient(CON_N1);
  for (const file of ["package.json", "package-lock.json", "src/index.js"]) {
    const name = "base/nodejs/" + file;
    const data = readFileSync(path.join(__dirname, "..", name));
    const blob = container.getBlockBlobClient(name);
    let action = "Uploaded";
    try {
      await blob.uploadData(data, { conditions: { ifNoneMatch: "*" } });
    } catch (err) {
      if (![409, 412].includes(err.statusCode)) throw err;
      action = "Existing";
    }
    if (!data.equals(await blob.downloadToBuffer())) {
      throw Object.assign(Error(), { code: "ContentMismatch" });
    }
    console.log(action, name, "verified", data.length);
  }
}

main().catch(err => {
  console.error("Upload failed", err.statusCode, err.code);
  process.exitCode = 1;
});
