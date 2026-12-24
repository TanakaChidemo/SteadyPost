const mongoose = require("mongoose");
const { setupTestDB, teardownTestDB } = require("./testHelpers");
const { syncTelegramIndex, INDEX_NAME } = require("../scripts/telegram-index");

jest.setTimeout(30000);

/**
 * scripts/telegram-index.js (#24.1): upgrades the pre-#24.1 non-unique index
 * on telegramIdentity.id to a unique one. Runs on a scratch collection shaped
 * like an old users collection, never the real one.
 */
describe("telegram-index script", () => {
  let users;

  beforeAll(async () => {
    await setupTestDB();
  });

  beforeEach(async () => {
    users = mongoose.connection.collection(`tg_index_test_${Date.now()}`);
    // As main had it before #24.1: { type: String, sparse: true }.
    await users.createIndex({ "telegramIdentity.id": 1 }, { sparse: true, name: INDEX_NAME });
    await users.insertMany([
      { _id: "u1", telegramIdentity: { id: "111" } },
      { _id: "u2", telegramIdentity: { id: null } },
      { _id: "u3", email: "no-telegram@example.com" },
    ]);
  });

  afterEach(async () => {
    await users.drop();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  const indexOf = async () => (await users.indexes()).find((ix) => ix.name === INDEX_NAME);

  it("changes nothing on a dry run", async () => {
    expect(await syncTelegramIndex(users)).toEqual({ state: "non_unique", nulls: 1, duplicates: 0, applied: false });
    expect((await indexOf()).unique).toBeUndefined();
    expect(await users.countDocuments({ "telegramIdentity.id": { $type: "null" } })).toBe(1);
  });

  it("removes nulls and makes the index unique with apply, then refuses duplicates", async () => {
    expect((await syncTelegramIndex(users, { apply: true })).applied).toBe(true);
    const ix = await indexOf();
    expect(ix.unique).toBe(true);
    expect(ix.sparse).toBe(true);
    expect(await users.countDocuments({ "telegramIdentity.id": { $type: "null" } })).toBe(0);
    await expect(users.insertOne({ _id: "u4", telegramIdentity: { id: "111" } })).rejects.toMatchObject({ code: 11000 });
    await users.insertOne({ _id: "u5", email: "also-unlinked@example.com" }); // no id: still fine

    expect(await syncTelegramIndex(users, { apply: true })).toMatchObject({ state: "already_unique", applied: false });
  });

  it("refuses, changing nothing, when two users already share a Telegram id", async () => {
    await users.insertOne({ _id: "u4", telegramIdentity: { id: "111" } });
    expect(await syncTelegramIndex(users, { apply: true })).toMatchObject({ duplicates: 1, applied: false });
    expect((await indexOf()).unique).toBeUndefined();
    expect(await users.countDocuments({ "telegramIdentity.id": { $type: "null" } })).toBe(1);
  });
});
