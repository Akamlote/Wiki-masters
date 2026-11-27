import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { openDatabase } from "./db.js";
import { createEconomy } from "./economy.js";
import { createProgression } from "./progression.js";
import { createSocial } from "./social.js";
import { createRiskDuel } from "./risk-duel.js";

function fixture() {
  const db = openDatabase(":memory:");
  const insertUser = db.prepare(`
    INSERT INTO users (email, username, password_salt, password_hash, created_at, coins)
    VALUES (?, ?, 'salt', 'hash', ?, ?)
  `);
  const now = new Date().toISOString();
  const proposerId = Number(insertUser.run("proposer@example.test", "proposer", now, 0).lastInsertRowid);
  const recipientId = Number(insertUser.run("recipient@example.test", "recipient", now, 0).lastInsertRowid);
  const strangerId = Number(insertUser.run("stranger@example.test", "stranger", now, 0).lastInsertRowid);
  function card(ownerId, title, extra = {}) {
    const assetId = randomUUID();
    const item = {
      id: `enwiki:${title.replaceAll(" ", "_")}`,
      title,
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
      rarity: "rare",
      // Deliberately huge stats: a risk duel must never read or apply them.
      attack: 99_999,
      defense: 99_999,
      power: 99_999,
      ...extra,
    };
    db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)")
      .run(assetId, ownerId, JSON.stringify(item), now);
    return assetId;
  }
  const economy = createEconomy(db);
  const progression = createProgression(db, economy);
  const social = createSocial(db, economy, progression);
  const riskDuel = createRiskDuel(db, economy, progression);
  const request = social.addFriend(proposerId, "recipient");
  social.respondFriend(recipientId, request.id, true);
  return { db, economy, progression, riskDuel, proposerId, recipientId, strangerId, card };
}

test("a risk duel can only be created between accepted friends", (t) => {
  const { db, riskDuel, proposerId, strangerId } = fixture();
  t.after(() => db.close());
  assert.throws(() => riskDuel.createRiskDuel(proposerId, { friendId: strangerId }), /ami/);
  assert.throws(() => riskDuel.createRiskDuel(proposerId, { friendId: strangerId, mode: "invalid" }), /mode/i);
});

test("the full risk duel flow runs end to end: invite, accept, card pick, and authoritative attacks", (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = fixture();
  t.after(() => db.close());
  const proposerCard = card(proposerId, "Proposer's cosmetic card");
  const recipientCard = card(recipientId, "Recipient's cosmetic card");

  const invite = riskDuel.createRiskDuel(proposerId, { friendId: recipientId });
  assert.ok(invite.id);
  assert.equal(riskDuel.listRiskDuels(proposerId).riskDuels[0].status, "pending");

  assert.equal(riskDuel.respondRiskDuel(recipientId, invite.id, true).status, "selecting");
  assert.equal(riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard).status, "selecting");
  assert.equal(riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard).status, "active");

  const started = riskDuel.listRiskDuels(proposerId).riskDuels[0];
  assert.equal(started.mode, "classic");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(proposerCard).state, "owned");
  assert.equal(started.hitPoints[proposerId], 100);
  assert.equal(started.hitPoints[recipientId], 100);
  // The stored cards must only ever carry cosmetic fields, never gameplay stats.
  assert.deepEqual(Object.keys(started.proposerCard).sort(), ["articleUrl", "assetId", "imageUrl", "rarity", "title"]);
  assert.equal(started.attackerId, proposerId);

  assert.throws(() => riskDuel.attackRiskDuel(recipientId, invite.id, 50), /tour/);
  assert.throws(() => riskDuel.attackRiskDuel(proposerId, invite.id, 15), /pourcentage/);

  const result = riskDuel.attackRiskDuel(proposerId, invite.id, 50);
  assert.equal(result.attack.percent, 50);
  assert.ok(result.attack.damage === 0 || result.attack.damage === 50);
  assert.equal(result.duel.attackerId, recipientId);
});

test("the server resolves attacks authoritatively until a winner is declared and rewarded", (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = fixture();
  t.after(() => db.close());
  const proposerCard = card(proposerId, "Attacker's cosmetic card");
  const recipientCard = card(recipientId, "Defender's cosmetic card");
  const invite = riskDuel.createRiskDuel(proposerId, { friendId: recipientId, mode: "deathmatch" });
  riskDuel.respondRiskDuel(recipientId, invite.id, true);
  riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard);
  riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(proposerCard).state, "trade");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(recipientCard).state, "trade");

  let finished = false;
  let turn = 0;
  // 50% damage has a 35% success rate, so two hits land often enough well within 200 real
  // attacks to end a 100-HP duel; this loop drives authoritative server attacks to completion
  // without making the test flaky (a rarer, higher-damage percent could occasionally need far
  // more than 200 tries to land just two hits).
  while (!finished && turn < 200) {
    const attackerId = turn % 2 === 0 ? proposerId : recipientId;
    const outcome = riskDuel.attackRiskDuel(attackerId, invite.id, 50);
    finished = outcome.finished;
    turn += 1;
  }
  assert.ok(finished, "the duel should reach 0 HP within a bounded number of authoritative attacks");
  const duel = riskDuel.listRiskDuels(proposerId).riskDuels[0];
  assert.equal(duel.status, "completed");
  assert.equal(duel.mode, "deathmatch");
  assert.ok(duel.winnerId === proposerId || duel.winnerId === recipientId);
  assert.ok(duel.coinReward >= 10 && duel.coinReward <= 20);
  const losingCard = duel.winnerId === proposerId ? recipientCard : proposerCard;
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(losingCard).owner_id, duel.winnerId);
  assert.deepEqual(duel.cardTransfers.map((transfer) => transfer.assetId), [losingCard]);
  const winnerCoins = db.prepare("SELECT coins FROM users WHERE id = ?").get(duel.winnerId).coins;
  assert.equal(winnerCoins, duel.coinReward);
});

test("forfeiting a risk duel ends it immediately and rewards the remaining player", (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = fixture();
  t.after(() => db.close());
  const proposerCard = card(proposerId, "Forfeiting player's card");
  const recipientCard = card(recipientId, "Remaining player's card");
  const invite = riskDuel.createRiskDuel(proposerId, { friendId: recipientId, mode: "deathmatch" });
  riskDuel.respondRiskDuel(recipientId, invite.id, true);
  riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard);
  riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard);

  const outcome = riskDuel.forfeitRiskDuel(proposerId, invite.id);
  assert.equal(outcome.winnerId, recipientId);
  assert.equal(outcome.forfeitedBy, proposerId);
  assert.deepEqual(outcome.cardTransfers, [{
    assetId: proposerCard,
    title: "Forfeiting player's card",
    fromPlayerId: proposerId,
    toPlayerId: recipientId,
  }]);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(proposerCard).owner_id, recipientId);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(recipientCard).state, "owned");
  const duel = riskDuel.listRiskDuels(recipientId).riskDuels[0];
  assert.equal(duel.status, "completed");
  assert.equal(duel.forfeitedBy, proposerId);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(recipientId).coins, duel.coinReward);
});

test("a classic risk duel keeps both cards when a player forfeits", (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = fixture();
  t.after(() => db.close());
  const proposerCard = card(proposerId, "Classic proposer card");
  const recipientCard = card(recipientId, "Classic recipient card");
  const invite = riskDuel.createRiskDuel(proposerId, { friendId: recipientId });
  riskDuel.respondRiskDuel(recipientId, invite.id, true);
  riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard);
  riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard);

  const outcome = riskDuel.forfeitRiskDuel(proposerId, invite.id);
  assert.deepEqual(outcome.cardTransfers, []);
  assert.equal(db.prepare("SELECT owner_id, state FROM cards WHERE asset_id = ?").get(proposerCard).owner_id, proposerId);
  assert.equal(db.prepare("SELECT owner_id, state FROM cards WHERE asset_id = ?").get(recipientCard).owner_id, recipientId);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(proposerCard).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(recipientCard).state, "owned");
});
