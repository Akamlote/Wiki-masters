import test from "node:test";
import assert from "node:assert/strict";
import { createPlayerDrop, mergeLiveDrops } from "./drop-feed.js";

test("a real player drop keeps the actual card and is not marked simulated", () => {
  const card = { title: "Carte gagnée", rarity: "exotic", imageUrl: "https://example.test/card.jpg" };
  const drop = createPlayerDrop(card, "Vous");
  assert.equal(drop.card, card);
  assert.equal(drop.player, "Vous");
  assert.equal(drop.isCurrentPlayer, true);
  assert.equal(drop.imageUrl, card.imageUrl);
});

test("invalid player cards are rejected instead of shown as drops", () => {
  assert.throws(() => createPlayerDrop({}, "Vous"), TypeError);
});

test("live feed keeps recent real and optimistic player drops visible together", () => {
  const now = Date.now();
  const optimistic = Array.from({ length: 2 }, (_, index) => ({
    ...createPlayerDrop({ title: `Local ${index}`, rarity: "common", id: `local-${index}` }, "Vous"),
    createdAt: new Date(now - index * 1000).toISOString(),
  }));
  const savedDrops = Array.from({ length: 8 }, (_, index) => ({
    id: `saved-${index}`,
    articleId: `article-${index}`,
    title: `Saved article ${index}`,
    rarity: "rare",
    player: `Player${index}`,
    createdAt: new Date(now - index * 1000).toISOString(),
  }));
  const merged = mergeLiveDrops(optimistic, savedDrops, now);

  assert.equal(merged.length, 5);
  assert.ok(merged.some((drop) => drop.id === "saved-0"));
  assert.ok(merged.some((drop) => drop.isCurrentPlayer));
});

test("live feed drops optimistic entries after persistence and keeps only actual activity", () => {
  const now = Date.now();
  const card = { id: "persisted-article", title: "Persisted", rarity: "rare" };
  const optimisticDrop = { ...createPlayerDrop(card, "Vous"), id: "optimistic", createdAt: new Date(now - 1000).toISOString() };
  const savedDrop = { id: "saved", articleId: card.id, title: card.title, rarity: card.rarity, player: "Vous", createdAt: new Date(now).toISOString() };
  const merged = mergeLiveDrops([optimisticDrop], [savedDrop], now);

  assert.deepEqual(merged.map((drop) => drop.id), ["saved"]);
});
