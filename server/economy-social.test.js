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

function fixture() {
  const db = openDatabase(":memory:");
  const insertUser = db.prepare(`
    INSERT INTO users (email, username, password_salt, password_hash, created_at, coins)
    VALUES (?, ?, 'salt', 'hash', ?, ?)
  `);
  const now = new Date().toISOString();
  const sellerId = Number(insertUser.run("seller@example.test", "seller", now, 0).lastInsertRowid);
  const firstBidderId = Number(insertUser.run("first@example.test", "firstbidder", now, 100).lastInsertRowid);
  const secondBidderId = Number(insertUser.run("second@example.test", "secondbidder", now, 100).lastInsertRowid);
  function card(ownerId, title) {
    const assetId = randomUUID();
    const item = {
      id: `enwiki:${title.replaceAll(" ", "_")}`,
      title,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
      rarity: "rare",
    };
    db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)")
      .run(assetId, ownerId, JSON.stringify(item), now);
    return assetId;
  }
  return { db, sellerId, firstBidderId, secondBidderId, card };
}

test("existing local databases migrate auction, battle, and trade fields", () => {
  const directory = mkdtempSync(join(tmpdir(), "wiki-wonders-trade-migration-"));
  const filename = join(directory, "legacy.sqlite");
  let db = openDatabase(filename);
  db.exec(`
    DROP TABLE trades;
    DROP TABLE auctions;
    DROP TABLE battles;
    CREATE TABLE trades (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      offer_ids_json TEXT NOT NULL,
      request_ids_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
      created_at TEXT NOT NULL,
      CHECK (proposer_id != recipient_id)
    );
    CREATE TABLE auctions (
      id TEXT PRIMARY KEY,
      seller_id INTEGER NOT NULL REFERENCES users(id),
      asset_id TEXT NOT NULL UNIQUE REFERENCES cards(asset_id),
      start_price INTEGER NOT NULL CHECK (start_price > 0),
      current_bid INTEGER NOT NULL DEFAULT 0 CHECK (current_bid >= 0),
      high_bidder_id INTEGER REFERENCES users(id),
      ends_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
    );
    CREATE TABLE battles (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id),
      recipient_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      proposer_deck_json TEXT NOT NULL DEFAULT '[]',
      recipient_deck_json TEXT NOT NULL DEFAULT '[]',
      turn_index INTEGER NOT NULL DEFAULT 0,
      question_index INTEGER NOT NULL DEFAULT 0,
      current_question_json TEXT,
      question_started_at INTEGER,
      hit_points_json TEXT NOT NULL DEFAULT '{}',
      log_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (proposer_id != recipient_id)
    );
  `);
  db.close();
  try {
    db = openDatabase(filename);
    const columns = new Set(db.prepare("PRAGMA table_info(trades)").all().map((column) => column.name));
    assert.equal(columns.has("accepted_at"), true);
    assert.equal(columns.has("proposer_ready"), true);
    assert.equal(columns.has("recipient_ready"), true);
    assert.equal(columns.has("countdown_ends_at"), true);
    const auctionColumns = new Set(db.prepare("PRAGMA table_info(auctions)").all().map((column) => column.name));
    assert.equal(auctionColumns.has("created_at"), true);
    const battleColumns = new Set(db.prepare("PRAGMA table_info(battles)").all().map((column) => column.name));
    assert.equal(battleColumns.has("attack_card_json"), true);
    assert.equal(battleColumns.has("round_rewards_json"), true);
    assert.equal(battleColumns.has("proposer_points"), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("level-ups award no booster packs and use the slower level curve", (t) => {
  const { db, sellerId } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const progression = createProgression(db, economy);
  db.prepare(`UPDATE users SET booster_charges = 0, booster_rare_charges = 0, booster_legendary_charges = 0
    WHERE id = ?`).run(sellerId);

  const result = progression.grantXp(sellerId, 100);
  const user = db.prepare(`SELECT booster_charges, booster_rare_charges, booster_legendary_charges
    FROM users WHERE id = ?`).get(sellerId);
  const notification = db.prepare("SELECT message, data_json FROM notifications WHERE user_id = ? AND kind = 'level_up'").get(sellerId);

  assert.equal(result.level, 2);
  assert.deepEqual({ ...user }, { booster_charges: 0, booster_rare_charges: 0, booster_legendary_charges: 0 });
  assert.equal(notification.message, "Niveau 2 atteint !");
  assert.deepEqual(JSON.parse(notification.data_json), { level: 2, previousLevel: 1 });
});

test("friend profile stats average currently collected cards and exclude sold cards", (t) => {
  const { db, sellerId, firstBidderId } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const request = social.addFriend(sellerId, "firstbidder");
  social.respondFriend(firstBidderId, request.id, true);
  const now = new Date().toISOString();
  const insertCard = db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)");
  const cardData = [
    { title: "Profile total one", attack: 1000, defense: 2000, power: 4500 },
    { title: "Profile total two", attack: 3000, defense: 4000, power: 9500 },
  ];
  for (const card of cardData) {
    insertCard.run(randomUUID(), firstBidderId, JSON.stringify({
      id: `enwiki:${card.title.replaceAll(" ", "_")}`,
      title: card.title,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(card.title.replaceAll(" ", "_"))}`,
      rarity: "rare",
      ...card,
      condition: "factory-new",
      wearFloat: 0.02,
    }), now);
  }
  insertCard.run(randomUUID(), firstBidderId, JSON.stringify({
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
  db.prepare("DELETE FROM cards WHERE owner_id = ? AND json_extract(card_json, '$.title') = ?")
    .run(firstBidderId, "Sold profile card");

  const profile = social.friendProfile(sellerId, firstBidderId);
  assert.deepEqual(profile.stats, {
    cardCount: 2,
    totalAttack: 2000,
    totalDefense: 3000,
    totalPower: 7000,
    coins: 100,
    battlePoints: 0,
  });
  assert.equal(social.friendLeaderboard(sellerId).find((member) => member.username === "firstbidder").coins, 100);
  assert.equal(profile.cards.some((card) => card.title === "Sold profile card"), false);
});

test("auction overbids refund the previous leader and settle to the seller", (t) => {
  const { db, sellerId, firstBidderId, secondBidderId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = card(sellerId, "Auction card");
  const auction = economy.createAuction(sellerId, assetId, 10);

  economy.placeBid(firstBidderId, auction.id, 12);
  economy.placeBid(secondBidderId, auction.id, 14);
  const history = economy.listAuctions(sellerId).find((item) => item.id === auction.id).bidHistory;
  assert.deepEqual(history.map(({ username, amount }) => ({ username, amount })), [
    { username: "secondbidder", amount: 14 },
    { username: "firstbidder", amount: 12 },
  ]);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(firstBidderId).coins, 100);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(secondBidderId).coins, 86);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND kind = 'outbid'").get(firstBidderId).count, 1);

  economy.placeBid(secondBidderId, auction.id, 15);
  assert.deepEqual(
    economy.listAuctions(sellerId).find((item) => item.id === auction.id).bidHistory.map(({ username, amount }) => ({ username, amount })),
    [
      { username: "secondbidder", amount: 15 },
      { username: "secondbidder", amount: 14 },
      { username: "firstbidder", amount: 12 },
    ],
  );
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(secondBidderId).coins, 85);
  db.prepare("UPDATE auctions SET ends_at = 0 WHERE id = ?").run(auction.id);
  economy.settleExpiredAuctions();

  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(sellerId).coins, 15);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(assetId).owner_id, secondBidderId);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(assetId).state, "owned");
});

test("auction duration is chosen in whole hours from one to twenty-four", (t) => {
  const { db, sellerId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = card(sellerId, "Timed auction card");
  const before = Date.now();
  const auction = economy.createAuction(sellerId, assetId, 10, 2);
  const expectedDuration = 2 * 60 * 60 * 1000;

  assert.ok(auction.endsAt >= before + expectedDuration);
  assert.ok(auction.endsAt <= Date.now() + expectedDuration);
  for (const invalidDuration of [0, 25, 1.5, "2"]) {
    assert.throws(() => economy.createAuction(sellerId, assetId, 3, invalidDuration), /durée de l’enchère/);
  }
  assert.ok(economy.createAuction(sellerId, card(sellerId, "Default duration card"), 10).endsAt - Date.now() >= 16 * 60 * 60 * 1000 - 100);
});

test("active auction limit is five and published listings cannot be withdrawn", (t) => {
  const { db, sellerId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const cards = Array.from({ length: 6 }, (_, index) => card(sellerId, `Limited auction ${index}`));
  const listings = cards.slice(0, 5).map((assetId) => economy.createAuction(sellerId, assetId, 10, 16));
  assert.equal(listings.length, 5);
  assert.throws(() => economy.createAuction(sellerId, cards[5], 10, 16), /limite de 5 enchères actives/);
  assert.throws(() => economy.cancelAuction(sellerId, listings[0].id), /ne peut pas être retirée/);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(cards[0]).state, "auction");
});

test("selling an owned card credits exactly one coin and rejects locked cards", (t) => {
  const { db, sellerId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const assetId = card(sellerId, "Sale card");
  assert.equal(economy.sellCard(sellerId, assetId).coins, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cards WHERE asset_id = ?").get(assetId).count, 0);
  assert.throws(() => economy.sellCard(sellerId, assetId), /disponible/);
});

test("batch selling validates every card and credits one coin per card atomically", (t) => {
  const { db, sellerId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const first = card(sellerId, "First batch sale");
  const second = card(sellerId, "Second batch sale");
  const notOwned = card(sellerId + 1, "Other player's card");
  assert.throws(() => economy.sellCards(sellerId, [first, notOwned]), /disponible/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cards WHERE asset_id IN (?, ?)").get(first, second).count, 2);

  assert.deepEqual(economy.sellCards(sellerId, [first, second]), { coins: 2, soldCount: 2 });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cards WHERE asset_id IN (?, ?)").get(first, second).count, 0);
});

test("accepted trades transfer both sides atomically and release ownership locks", (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = card(proposerId, "Offered card");
  const requestedAssetId = card(recipientId, "Requested card");

  const request = social.addFriend(proposerId, "firstbidder");
  social.respondFriend(recipientId, request.id, true);
  const trade = social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [requestedAssetId],
  });
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(offeredAssetId).state, "trade");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(requestedAssetId).state, "trade");
  assert.throws(() => economy.sellCard(proposerId, offeredAssetId), /disponible/);
  assert.throws(() => economy.sellCard(recipientId, requestedAssetId), /disponible/);
  assert.equal(social.respondTrade(recipientId, trade.id, true).status, "negotiating");
  assert.equal(social.setTradeReady(proposerId, trade.id, true).countdownEndsAt, null);
  const countdown = social.setTradeReady(recipientId, trade.id, true).countdownEndsAt;
  assert.ok(countdown >= Date.now() + 4_900);
  assert.ok(countdown <= Date.now() + 5_000);
  assert.equal(db.prepare("SELECT message FROM notifications WHERE user_id = ? AND kind = 'trade_countdown'").get(proposerId).message, "Les deux joueurs sont prêts : validation de l’échange dans 5 secondes.");
  db.prepare("UPDATE trades SET countdown_ends_at = 0 WHERE id = ?").run(trade.id);
  social.listTrades(proposerId);

  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(offeredAssetId).owner_id, recipientId);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(requestedAssetId).owner_id, proposerId);
  assert.equal(db.prepare("SELECT status FROM trades WHERE id = ?").get(trade.id).status, "accepted");
});

test("live trade edits atomically replace each player's locked cards and reset both confirmations", (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const initialOffer = card(proposerId, "Initial live offer");
  const replacementOffer = card(proposerId, "Replacement live offer");
  const initialRequest = card(recipientId, "Initial live request");
  const replacementRequest = card(recipientId, "Replacement live request");
  const request = social.addFriend(proposerId, "firstbidder");
  social.respondFriend(recipientId, request.id, true);
  const trade = social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [initialOffer],
    requestCardIds: [],
  });
  social.respondTrade(recipientId, trade.id, true);
  social.updateTradeItems(proposerId, trade.id, [replacementOffer]);
  social.updateTradeItems(recipientId, trade.id, [initialRequest, replacementRequest]);
  social.setTradeReady(proposerId, trade.id, true);
  social.setTradeReady(recipientId, trade.id, true);

  let live = social.listTrades(proposerId)[0];
  assert.equal(live.offerCards[0].assetId, replacementOffer);
  assert.equal(live.requestCards.length, 2);
  assert.equal(live.proposerReady, true);
  assert.equal(live.recipientReady, true);
  assert.ok(live.countdownEndsAt);

  social.updateTradeItems(recipientId, trade.id, [replacementRequest]);
  live = social.listTrades(proposerId)[0];
  assert.equal(live.requestCards[0].assetId, replacementRequest);
  assert.equal(live.requestCards.length, 1);
  assert.equal(live.proposerReady, false);
  assert.equal(live.recipientReady, false);
  assert.equal(live.countdownEndsAt, null);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(initialRequest).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(replacementRequest).state, "trade");
});

test("declining a trade unlocks the proposer’s cards", (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = card(proposerId, "Declined offer");
  const requestedAssetId = card(recipientId, "Declined request");
  const request = social.addFriend(proposerId, "firstbidder");
  social.respondFriend(recipientId, request.id, true);
  const trade = social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [requestedAssetId],
  });

  social.respondTrade(recipientId, trade.id, false);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(offeredAssetId).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(requestedAssetId).state, "owned");
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(offeredAssetId).owner_id, proposerId);
});

test("either player can cancel during the countdown and both cards return unchanged", (t) => {
  const { db, sellerId: proposerId, firstBidderId: recipientId, card } = fixture();
  t.after(() => db.close());
  const economy = createEconomy(db);
  const social = createSocial(db, economy, createProgression(db, economy));
  const offeredAssetId = card(proposerId, "Countdown offer");
  const requestedAssetId = card(recipientId, "Countdown request");
  const request = social.addFriend(proposerId, "firstbidder");
  social.respondFriend(recipientId, request.id, true);
  const trade = social.createTrade(proposerId, {
    friendId: recipientId,
    offerCardIds: [offeredAssetId],
    requestCardIds: [],
  });
  social.respondTrade(recipientId, trade.id, true);
  social.updateTradeItems(recipientId, trade.id, [requestedAssetId]);
  social.setTradeReady(proposerId, trade.id, true);
  social.setTradeReady(recipientId, trade.id, true);

  assert.equal(social.cancelTrade(recipientId, trade.id).status, "cancelled");
  assert.equal(db.prepare("SELECT owner_id, state FROM cards WHERE asset_id = ?").get(offeredAssetId).owner_id, proposerId);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(offeredAssetId).state, "owned");
  assert.equal(db.prepare("SELECT owner_id, state FROM cards WHERE asset_id = ?").get(requestedAssetId).owner_id, recipientId);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(requestedAssetId).state, "owned");
});
