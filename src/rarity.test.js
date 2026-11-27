import test from "node:test";
import assert from "node:assert/strict";
import { getRarity, pickRarity, RARITIES } from "./rarity.js";

test("rarity chances total exactly 100 percent", () => {
  assert.equal(RARITIES.reduce((total, rarity) => total + rarity.chance, 0), 100);
});

test("weighted rolls use the published inclusive thresholds", () => {
  assert.equal(pickRarity(0).id, "common");
  assert.equal(pickRarity(49.999).id, "common");
  assert.equal(pickRarity(50).id, "uncommon");
  assert.equal(pickRarity(75).id, "rare");
  assert.equal(pickRarity(88.999).id, "rare");
  assert.equal(pickRarity(89).id, "very-rare");
  assert.equal(pickRarity(96).id, "import");
  assert.equal(pickRarity(99).id, "exotic");
  assert.equal(pickRarity(99.9).id, "black-market");
  assert.throws(() => pickRarity(100), RangeError);
  assert.throws(() => pickRarity(-1), RangeError);
});

test("unknown saved rarity defaults to common for old collections", () => {
  assert.equal(getRarity(undefined).id, "common");
});
