/**
 * One-time fix for databases made before #24.1: makes the index on
 * users.telegramIdentity.id unique, so one Telegram account can only ever
 * link to one SteadyPost user.
 *
 * Before #24.1 the field had a non-unique sparse index with the same name.
 * Mongoose won't replace an existing index whose options differ, so without
 * this the old one stays and duplicates aren't refused by the database.
 *
 *   docker exec steadypost_backend node scripts/telegram-index.js          # dry run: reports only
 *   docker exec steadypost_backend node scripts/telegram-index.js --apply  # makes the change
 *
 * It uses MONGODB_URI from the environment or backend/.env. To point it at
 * another database, pass it in: docker exec -e MONGODB_URI=... steadypost_backend ...
 *
 * With --apply it removes any `telegramIdentity.id: null` (a unique sparse
 * index only skips a missing field, not a null one), drops the old index and
 * builds the unique one. It refuses, changing nothing, if two users already
 * share a Telegram id. Safe to run again: it does nothing once the index is unique.
 */
const path = require("path");

const FIELD = "telegramIdentity.id";
const INDEX_NAME = "telegramIdentity.id_1";

/** Returns what it found and did: { state, nulls, duplicates, applied }. */
async function syncTelegramIndex(users, { apply = false } = {}) {
  const indexes = await users.indexes().catch((err) => {
    if (err.codeName === "NamespaceNotFound") return []; // no users collection yet
    throw err;
  });
  const existing = indexes.find((ix) => Object.keys(ix.key).length === 1 && ix.key[FIELD] === 1);
  if (existing?.unique && existing?.sparse) return { state: "already_unique", nulls: 0, duplicates: 0, applied: false };

  const nulls = await users.countDocuments({ [FIELD]: { $type: "null" } });
  const duplicates = (
    await users
      .aggregate([
        { $match: { [FIELD]: { $type: "string" } } },
        { $group: { _id: `$${FIELD}`, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: "ids" },
      ])
      .toArray()
  )[0]?.ids || 0;

  const state = existing ? "non_unique" : "missing";
  if (duplicates) return { state, nulls, duplicates, applied: false };
  if (!apply) return { state, nulls, duplicates, applied: false };

  if (nulls) await users.updateMany({ [FIELD]: { $type: "null" } }, { $unset: { [FIELD]: "" } });
  if (existing) await users.dropIndex(existing.name);
  await users.createIndex({ [FIELD]: 1 }, { unique: true, sparse: true, name: INDEX_NAME });
  return { state, nulls, duplicates, applied: true };
}

async function main() {
  require("dotenv").config({ path: path.join(__dirname, "../.env") });
  const mongoose = require("mongoose");
  const apply = process.argv.includes("--apply");
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set in the environment or backend/.env");

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false });
  try {
    const result = await syncTelegramIndex(mongoose.connection.collection("users"), { apply });
    if (result.state === "already_unique") {
      console.log(`${INDEX_NAME} is already unique. Nothing to do.`);
    } else if (result.duplicates) {
      console.error(
        `Refusing: ${result.duplicates} Telegram id(s) are linked to more than one user. ` +
          "Unlink the extra users first (DELETE /api/v1/telegram/link as each), then run this again."
      );
      process.exitCode = 1;
    } else if (!result.applied) {
      console.log(
        `Dry run. ${INDEX_NAME} is ${result.state === "missing" ? "missing" : "not unique"}; ` +
          `${result.nulls} user(s) have a null Telegram id. Run again with --apply to ` +
          `${result.nulls ? "remove those nulls and " : ""}${result.state === "missing" ? "" : "drop the old index and "}build the unique one.`
      );
    } else {
      console.log(`Done. Removed ${result.nulls} null Telegram id(s) and built ${INDEX_NAME} as unique.`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { syncTelegramIndex, INDEX_NAME };
