import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { openDatabase } from "./db.js";
import { createEconomy } from "./economy.js";
import { createProgression } from "./progression.js";
import { createSocial } from "./social.js";
import { createRiskDuel } from "./risk-duel.js";

async function fixture() {
  const db = await openDatabase(":memory:");
  const now = new Date().toISOString();
  const insertUser = async (email, username, coins) => (await db.get(`
    INSERT INTO users (email, username, password_salt, password_hash, created_at, coins)
    VALUES (?, ?, 'salt', 'hash', ?, ?)
    RETURNING id
  `, email, username, now, coins)).id;
  const proposerId = await insertUser("proposer@example.test", "proposer", 0);
  const recipientId = await insertUser("recipient@example.test", "recipient", 0);
  const strangerId = await insertUser("stranger@example.test", "stranger", 0);
  async function card(ownerId, title, extra = {}) {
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
    await db.run("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)", assetId, ownerId, JSON.stringify(item), now);
    return assetId;
  }
  const economy = createEconomy(db);
  const progression = createProgression(db, economy);
  const social = createSocial(db, economy, progression);
  const riskDuel = createRiskDuel(db, economy, progression);
  const request = await social.addFriend(proposerId, "recipient");
  await social.respondFriend(recipientId, request.id, true);
  return { db, economy, progression, riskDuel, proposerId, recipientId, strangerId, card };
}

test("a risk duel can only be created between accepted friends", async (t) => {
  const { db, riskDuel, proposerId, strangerId } = await fixture();
  t.after(() => db.close());
  await assert.rejects(() => riskDuel.createRiskDuel(proposerId, { friendId: strangerId }), /ami/);
});

test("the full risk duel flow runs end to end: invite, accept, card pick, and authoritative attacks", async (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = await fixture();
  t.after(() => db.close());
  const proposerCard = await card(proposerId, "Proposer's cosmetic card");
  const recipientCard = await card(recipientId, "Recipient's cosmetic card");

  const invite = await riskDuel.createRiskDuel(proposerId, { friendId: recipientId });
  assert.ok(invite.id);
  assert.equal((await riskDuel.listRiskDuels(proposerId)).riskDuels[0].status, "pending");

  assert.equal((await riskDuel.respondRiskDuel(recipientId, invite.id, true)).status, "selecting");
  assert.equal((await riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard)).status, "selecting");
  assert.equal((await riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard)).status, "active");

  const started = (await riskDuel.listRiskDuels(proposerId)).riskDuels[0];
  assert.equal(started.hitPoints[proposerId], 100);
  assert.equal(started.hitPoints[recipientId], 100);
  // The stored cards must only ever carry cosmetic fields, never gameplay stats.
  assert.deepEqual(Object.keys(started.proposerCard).sort(), ["articleUrl", "assetId", "imageUrl", "rarity", "title"]);
  assert.equal(started.attackerId, proposerId);

  await assert.rejects(() => riskDuel.attackRiskDuel(recipientId, invite.id, 50), /tour/);
  await assert.rejects(() => riskDuel.attackRiskDuel(proposerId, invite.id, 15), /pourcentage/);

  const result = await riskDuel.attackRiskDuel(proposerId, invite.id, 50);
  assert.equal(result.attack.percent, 50);
  assert.ok(result.attack.damage === 0 || result.attack.damage === 50);
  assert.equal(result.duel.attackerId, recipientId);
});

test("the server resolves attacks authoritatively until a winner is declared and rewarded", async (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = await fixture();
  t.after(() => db.close());
  const proposerCard = await card(proposerId, "Attacker's cosmetic card");
  const recipientCard = await card(recipientId, "Defender's cosmetic card");
  const invite = await riskDuel.createRiskDuel(proposerId, { friendId: recipientId });
  await riskDuel.respondRiskDuel(recipientId, invite.id, true);
  await riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard);
  await riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard);

  let finished = false;
  let turn = 0;
  // 50% damage has a 35% success rate, so two hits land often enough well within 200 real
  // attacks to end a 100-HP duel; this loop drives authoritative server attacks to completion
  // without making the test flaky (a rarer, higher-damage percent could occasionally need far
  // more than 200 tries to land just two hits).
  while (!finished && turn < 200) {
    const attackerId = turn % 2 === 0 ? proposerId : recipientId;
    const outcome = await riskDuel.attackRiskDuel(attackerId, invite.id, 50);
    finished = outcome.finished;
    turn += 1;
  }
  assert.ok(finished, "the duel should reach 0 HP within a bounded number of authoritative attacks");
  const duel = (await riskDuel.listRiskDuels(proposerId)).riskDuels[0];
  assert.equal(duel.status, "completed");
  assert.ok(duel.winnerId === proposerId || duel.winnerId === recipientId);
  assert.ok(duel.coinReward >= 10 && duel.coinReward <= 20);
  const winnerCoins = (await db.get("SELECT coins FROM users WHERE id = ?", duel.winnerId)).coins;
  assert.equal(winnerCoins, duel.coinReward);
});

test("forfeiting a risk duel ends it immediately and rewards the remaining player", async (t) => {
  const { db, riskDuel, proposerId, recipientId, card } = await fixture();
  t.after(() => db.close());
  const proposerCard = await card(proposerId, "Forfeiting player's card");
  const recipientCard = await card(recipientId, "Remaining player's card");
  const invite = await riskDuel.createRiskDuel(proposerId, { friendId: recipientId });
  await riskDuel.respondRiskDuel(recipientId, invite.id, true);
  await riskDuel.setRiskDuelCard(proposerId, invite.id, proposerCard);
  await riskDuel.setRiskDuelCard(recipientId, invite.id, recipientCard);

  const outcome = await riskDuel.forfeitRiskDuel(proposerId, invite.id);
  assert.equal(outcome.winnerId, recipientId);
  assert.equal(outcome.forfeitedBy, proposerId);
  const duel = (await riskDuel.listRiskDuels(recipientId)).riskDuels[0];
  assert.equal(duel.status, "completed");
  assert.equal(duel.forfeitedBy, proposerId);
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", recipientId)).coins, duel.coinReward);
});
