import test from "node:test";
import assert from "node:assert/strict";
import { sortCollectionCards } from "./collection-sort.js";

const cards = [
  { id: "b", title: "Beta", rarity: "rare", condition: "battle-scarred", power: 8200 },
  { id: "a", title: "Alpha", rarity: "common", condition: "factory-new", power: 3000 },
  { id: "c", title: "Gamma", rarity: "black-market", condition: "field-tested", power: 9900 },
];

test("collection sorting supports name, rarity, wear, and strength without mutating the source", () => {
  assert.deepEqual(sortCollectionCards(cards, "name-asc").map((card) => card.id), ["a", "b", "c"]);
  assert.deepEqual(sortCollectionCards(cards, "rarity-desc").map((card) => card.id), ["c", "b", "a"]);
  assert.deepEqual(sortCollectionCards(cards, "worn").map((card) => card.id), ["b", "c", "a"]);
  assert.deepEqual(sortCollectionCards(cards, "clean").map((card) => card.id), ["a", "c", "b"]);
  assert.deepEqual(sortCollectionCards(cards, "power").map((card) => card.id), ["c", "b", "a"]);
  assert.deepEqual(sortCollectionCards(cards).map((card) => card.id), ["b", "a", "c"]);
  assert.deepEqual(cards.map((card) => card.id), ["b", "a", "c"]);
});
