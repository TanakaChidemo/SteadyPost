const GcsMediaStore = require("./GcsMediaStore");
const LocalMediaStore = require("./LocalMediaStore");

let customStore = null;
let cachedBucket = null;
let cachedGcsStore = null;
let cachedLocalStore = null;

function getMediaStore() {
  if (customStore) return customStore;

  const bucket = String(process.env.GCS_MEDIA_BUCKET || "").trim();
  if (bucket) {
    if (!cachedGcsStore || cachedBucket !== bucket) {
      cachedBucket = bucket;
      cachedGcsStore = new GcsMediaStore({ bucketName: bucket });
    }
    return cachedGcsStore;
  }

  if (!cachedLocalStore) {
    cachedLocalStore = new LocalMediaStore();
  }
  return cachedLocalStore;
}

function registerMediaStore(store) {
  customStore = store || null;
}

function resetMediaStore() {
  customStore = null;
  cachedBucket = null;
  cachedGcsStore = null;
  cachedLocalStore = null;
}

module.exports = {
  getMediaStore,
  registerMediaStore,
  resetMediaStore,
};
