import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { openDatabase } from "./db.js";
import { createEconomy } from "./economy.js";
import { createProgression } from "./progression.js";
import { createSocial } from "./social.js";

async function fixture() {
  const db = await openDatabase(":memory:");
  const now = new Date().toISOString();
  const insertUser = async (email, username, coins) => (await db.get(`
    INSERT INTO users (email, username, password_salt, password_hash, created_at, coins)
    VALUES (?, ?, 'salt', 'hash', ?, ?)
    RETURNING id
  `, email, username, now, coins)).id;
  const sellerId = await insertUser("seller@example.test", "seller", 0);
  const firstBidderId = await insertUser("first@example.test", "firstbidder", 100);
  const secondBidderId = await insertUser("second@example.test", "secondbidder", 100);
  async function card(ownerId, title) {
    const assetId = randomUUID();
    const item = {
      id: `enwiki:${title.replaceAll(" ", "_")}`,
      title,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
      rarity: "rare",
    };
    await db.run("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)", assetId, ownerId, JSON.stringify(item), now);
    return assetId;
  }
  return { db, sellerId, firstBidderId, secondBidderId, card };
}

test("a local database persists across restarts and reapplying the schema keeps the data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "wiki-wonders-pglite-"));
  let db = await openDatabase(directory);
  try {
    const { id } = await db.get(`INSERT INTO users (email, username, password_salt, password_hash, created_at)
      VALUES ('persist@example.test', 'Persist', 'salt', 'hash', ?) RETURNING id`, new Date().toISOString());
    await db.close();
    db = await openDatabase(directory);
    const user = await db.get("SELECT id, username, booster_updated_at, coins FROM users WHERE lower(username) = 'persist'");
    assert.deepEqual({ ...user }, { id, username: "Persist", booster_updated_at: 0, coins: 0 });
    await assert.rejects(
      () => db.run(`INSERT INTO users (email, username, password_salt, password_hash, created_at)
        VALUES ('other@example.test', 'PERSIST', 'salt', 'hash', '')`),
      (error) => error.code === "23505",
      "usernames stay unique regardless of case",
    );
  } finally {
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("millisecond timestamps round-trip as JavaScript numbers", async (t) => {
  const { db, sellerId } = await fixture();
  t.after(() => db.close());
  const endsAt = Date.now() + 24 * 60 * 60 * 1000;
  await db.run("UPDATE users SET booster_updated_at = ? WHERE id = ?", endsAt, sellerId);
  const row = await db.get("SELECT booster_updated_at, COUNT(*) OVER () AS total FROM users WHERE id = ?", sellerId);
  assert.equal(row.booster_updated_at, endsAt);
  assert.equal(row.total, 1);
});

test("level-ups award no booster packs and use the slower level curve", async (t) => {
  const { db, sellerId } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const progression = createProgression(db, economy);
  await db.run(`UPDATE users SET booster_charges = 0, booster_rare_charges = 0, booster_legendary_charges = 0
    WHERE id = ?`, sellerId);

  const result = await progression.grantXp(sellerId, 100);
  const user = (await db.get(`SELECT booster_charges, booster_rare_charges, booster_legendary_charges
    FROM users WHERE id = ?`, sellerId));
  const notification = await db.get("SELECT message, data_json FROM notifications WHERE user_id = ? AND kind = 'level_up'", sellerId);

  assert.equal(result.level, 2);
  assert.deepEqual({ ...user }, { booster_charges: 0, booster_rare_charges: 0, booster_legendary_charges: 0 });
  assert.equal(notification.message, "Niveau 2 atteint !");
  assert.deepEqual(JSON.parse(notification.data_json), { level: 2, previousLevel: 1 });
});

test("friend profile stats average currently collected cards and exclude sold cards", async (t) => {
  const { db, sellerId, firstBidderId } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const request = await social.addFriend(sellerId, "firstbidder");
  await social.respondFriend(firstBidderId, request.id, true);
  const now = new Date().toISOString();
  const insertCard = (...params) => db.run("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)", ...params);
  const cardData = [
    { title: "Profile total one", attack: 1000, defense: 2000, power: 4500 },
    { title: "Profile total two", attack: 3000, defense: 4000, power: 9500 },
  ];
  for (const card of cardData) {
    await insertCard(randomUUID(), firstBidderId, JSON.stringify({
      id: `enwiki:${card.title.replaceAll(" ", "_")}`,
      title: card.title,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(card.title.replaceAll(" ", "_"))}`,
      rarity: "rare",
      ...card,
      condition: "factory-new",
      wearFloat: 0.02,
    }), now);
  }
  await insertCard(randomUUID(), firstBidderId, JSON.stringify({
    id: "enwiki:Sold_Profile_Card",
    title: "Sold profile card",
    articleUrl: "https://en.wikipedia.org/wiki/Sold_Profile_Card",
    rarity: "rare",
    attack: 9000,
    defense: 9000,
    power: 18000,
    condition: "factory-new",
    wearFloat: 0.02,
  }), now);
  await db.run("DELETE FROM cards WHERE owner_id = ? AND card_json::jsonb ->> 'title' = ?", firstBidderId, "Sold profile card");

  const profile = await social.friendProfile(sellerId, firstBidderId);
  assert.deepEqual(profile.stats, {
    cardCount: 2,
    totalAttack: 2000,
    totalDefense: 3000,
    totalPower: 7000,
    battlePoints: 0,
  });
  assert.equal(profile.cards.some((card) => card.title === "Sold profile card"), false);
});

test("auction overbids refund the previous leader and settle to the seller", async (t) => {
  const { db, sellerId, firstBidderId, secondBidderId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = await card(sellerId, "Auction card");
  const auction = await economy.createAuction(sellerId, assetId, 10);

  await economy.placeBid(firstBidderId, auction.id, 12);
  await economy.placeBid(secondBidderId, auction.id, 14);
  const history = (await economy.listAuctions(sellerId)).find((item) => item.id === auction.id).bidHistory;
  assert.deepEqual(history.map(({ username, amount }) => ({ username, amount })), [
    { username: "secondbidder", amount: 14 },
    { username: "firstbidder", amount: 12 },
  ]);
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", firstBidderId)).coins, 100);
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", secondBidderId)).coins, 86);
  assert.equal((await db.get("SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND kind = 'outbid'", firstBidderId)).count, 1);

  await economy.placeBid(secondBidderId, auction.id, 15);
  assert.deepEqual(
    (await economy.listAuctions(sellerId)).find((item) => item.id === auction.id).bidHistory.map(({ username, amount }) => ({ username, amount })),
    [
      { username: "secondbidder", amount: 15 },
      { username: "secondbidder", amount: 14 },
      { username: "firstbidder", amount: 12 },
    ],
  );
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", secondBidderId)).coins, 85);
  await db.run("UPDATE auctions SET ends_at = 0 WHERE id = ?", auction.id);
  await economy.settleExpiredAuctions();

  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", sellerId)).coins, 15);
  assert.equal((await db.get("SELECT owner_id FROM cards WHERE asset_id = ?", assetId)).owner_id, secondBidderId);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", assetId)).state, "owned");
});

test("auction duration is chosen in whole hours from one to twenty-four", async (t) => {
  const { db, sellerId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = await card(sellerId, "Timed auction card");
  const before = Date.now();
  const auction = await economy.createAuction(sellerId, assetId, 10, 2);
  const expectedDuration = 2 * 60 * 60 * 1000;

  assert.ok(auction.endsAt >= before + expectedDuration);
  assert.ok(auction.endsAt <= Date.now() + expectedDuration);
  for (const invalidDuration of [0, 25, 1.5, "2"]) {
    await assert.rejects(() => economy.createAuction(sellerId, assetId, 3, invalidDuration), /durée de l’enchère/);
  }
  assert.ok((await economy.createAuction(sellerId, await card(sellerId, "Default duration card"), 10)).endsAt - Date.now() >= 16 * 60 * 60 * 1000 - 100);
});

test("active auction limit is five and published listings cannot be withdrawn", async (t) => {
  const { db, sellerId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const cards = await Promise.all(Array.from({ length: 6 }, (_, index) => card(sellerId, `Limited auction ${index}`)));
  const listings = [];
  for (const assetId of cards.slice(0, 5)) listings.push(await economy.createAuction(sellerId, assetId, 10, 16));
  assert.equal(listings.length, 5);
  await assert.rejects(() => economy.createAuction(sellerId, cards[5], 10, 16), /limite de 5 enchères actives/);
  await assert.rejects(() => economy.cancelAuction(sellerId, listings[0].id), /ne peut pas être retirée/);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", cards[0])).state, "auction");
});

test("selling an owned card credits exactly one coin and rejects locked cards", async (t) => {
  const { db, sellerId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = await card(sellerId, "Sale card");
  assert.equal((await economy.sellCard(sellerId, assetId)).coins, 1);
  assert.equal((await db.get("SELECT COUNT(*) AS count FROM cards WHERE asset_id = ?", assetId)).count, 0);
  await assert.rejects(() => economy.sellCard(sellerId, assetId), /disponible/);
});

test("batch selling validates every card and credits one coin per card atomically", async (t) => {
  const { db, sellerId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const first = await card(sellerId, "First batch sale");
  const second = await card(sellerId, "Second batch sale");
  const notOwned = await card(sellerId + 1, "Other player's card");
  await assert.rejects(() => economy.sellCards(sellerId, [first, notOwned]), /disponible/);
  assert.equal((await db.get("SELECT COUNT(*) AS count FROM cards WHERE asset_id IN (?, ?)", first, second)).count, 2);

  assert.deepEqual(await economy.sellCards(sellerId, [first, second]), { coins: 2, soldCount: 2 });
  assert.equal((await db.get("SELECT COUNT(*) AS count FROM cards WHERE asset_id IN (?, ?)", first, second)).count, 0);
});

test("accepted trades transfer both sides atomically and release ownership locks", async (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = await card(proposerId, "Offered card");
  const requestedAssetId = await card(recipientId, "Requested card");

  const request = await social.addFriend(proposerId, "firstbidder");
  await social.respondFriend(recipientId, request.id, true);
  const trade = await social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [requestedAssetId],
  });
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", offeredAssetId)).state, "trade");
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", requestedAssetId)).state, "trade");
  await assert.rejects(() => economy.sellCard(proposerId, offeredAssetId), /disponible/);
  await assert.rejects(() => economy.sellCard(recipientId, requestedAssetId), /disponible/);
  assert.equal((await social.respondTrade(recipientId, trade.id, true)).status, "negotiating");
  assert.equal((await social.setTradeReady(proposerId, trade.id, true)).countdownEndsAt, null);
  const countdown = (await social.setTradeReady(recipientId, trade.id, true)).countdownEndsAt;
  assert.ok(countdown >= Date.now() + 4_900);
  assert.ok(countdown <= Date.now() + 5_000);
  assert.equal((await db.get("SELECT message FROM notifications WHERE user_id = ? AND kind = 'trade_countdown'", proposerId)).message, "Les deux joueurs sont prêts : validation de l’échange dans 5 secondes.");
  await db.run("UPDATE trades SET countdown_ends_at = 0 WHERE id = ?", trade.id);
  await social.listTrades(proposerId);

  assert.equal((await db.get("SELECT owner_id FROM cards WHERE asset_id = ?", offeredAssetId)).owner_id, recipientId);
  assert.equal((await db.get("SELECT owner_id FROM cards WHERE asset_id = ?", requestedAssetId)).owner_id, proposerId);
  assert.equal((await db.get("SELECT status FROM trades WHERE id = ?", trade.id)).status, "accepted");
});

test("live trade edits atomically replace each player's locked cards and reset both confirmations", async (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const initialOffer = await card(proposerId, "Initial live offer");
  const replacementOffer = await card(proposerId, "Replacement live offer");
  const initialRequest = await card(recipientId, "Initial live request");
  const replacementRequest = await card(recipientId, "Replacement live request");
  const request = await social.addFriend(proposerId, "firstbidder");
  await social.respondFriend(recipientId, request.id, true);
  const trade = await social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [initialOffer],
    requestCardIds: [],
  });
  await social.respondTrade(recipientId, trade.id, true);
  await social.updateTradeItems(proposerId, trade.id, [replacementOffer]);
  await social.updateTradeItems(recipientId, trade.id, [initialRequest, replacementRequest]);
  await social.setTradeReady(proposerId, trade.id, true);
  await social.setTradeReady(recipientId, trade.id, true);

  let live = (await social.listTrades(proposerId))[0];
  assert.equal(live.offerCards[0].assetId, replacementOffer);
  assert.equal(live.requestCards.length, 2);
  assert.equal(live.proposerReady, true);
  assert.equal(live.recipientReady, true);
  assert.ok(live.countdownEndsAt);

  await social.updateTradeItems(recipientId, trade.id, [replacementRequest]);
  live = (await social.listTrades(proposerId))[0];
  assert.equal(live.requestCards[0].assetId, replacementRequest);
  assert.equal(live.requestCards.length, 1);
  assert.equal(live.proposerReady, false);
  assert.equal(live.recipientReady, false);
  assert.equal(live.countdownEndsAt, null);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", initialRequest)).state, "owned");
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", replacementRequest)).state, "trade");
});

test("declining a trade unlocks the proposer’s cards", async (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = await card(proposerId, "Declined offer");
  const requestedAssetId = await card(recipientId, "Declined request");
  const request = await social.addFriend(proposerId, "firstbidder");
  await social.respondFriend(recipientId, request.id, true);
  const trade = await social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [requestedAssetId],
  });

  await social.respondTrade(recipientId, trade.id, false);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", offeredAssetId)).state, "owned");
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", requestedAssetId)).state, "owned");
  assert.equal((await db.get("SELECT owner_id FROM cards WHERE asset_id = ?", offeredAssetId)).owner_id, proposerId);
});

test("either player can cancel during the countdown and both cards return unchanged", async (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = await fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = await card(proposerId, "Countdown offer");
  const requestedAssetId = await card(recipientId, "Countdown request");
  const request = await social.addFriend(proposerId, "firstbidder");
  await social.respondFriend(recipientId, request.id, true);
  const trade = await social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [],
  });
  await social.respondTrade(recipientId, trade.id, true);
  await social.updateTradeItems(recipientId, trade.id, [requestedAssetId]);
  await social.setTradeReady(proposerId, trade.id, true);
  await social.setTradeReady(recipientId, trade.id, true);

  assert.equal((await social.cancelTrade(recipientId, trade.id)).status, "cancelled");
  assert.equal((await db.get("SELECT owner_id, state FROM cards WHERE asset_id = ?", offeredAssetId)).owner_id, proposerId);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", offeredAssetId)).state, "owned");
  assert.equal((await db.get("SELECT owner_id, state FROM cards WHERE asset_id = ?", requestedAssetId)).owner_id, recipientId);
  assert.equal((await db.get("SELECT state FROM cards WHERE asset_id = ?", requestedAssetId)).state, "owned");
});
