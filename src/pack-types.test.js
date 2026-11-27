import assert from "node:assert/strict";
import test from "node:test";
import { getBox } from "./boxes.js";
import { PACK_TYPES } from "./pack-types.js";

test("the daily black-market pack keeps its daily charge and elevated rarity distribution", () => {
  const pack = PACK_TYPES.legendary;
  const exoticBox = getBox(pack.boxId);
  const rareBox = getBox(PACK_TYPES.rare.boxId);

  assert.equal(pack.label, "Paquet marché noir");
  assert.equal(exoticBox.name, "Marché noir");
  assert.deepEqual(exoticBox.chances, [22, 26, 24, 16, 8, 3.5, 0.5]);
  assert.equal(pack.maxCharges, 1);
  assert.equal(pack.rechargeMs, 24 * 60 * 60 * 1000);
  assert.equal(exoticBox.chances.reduce((total, chance) => total + chance, 0), 100);
  assert.ok(exoticBox.chances[3] > rareBox.chances[3]);
  assert.ok(exoticBox.chances[4] > rareBox.chances[4]);
  assert.ok(exoticBox.chances[5] > rareBox.chances[5]);
});

test("classic and rare packs keep their requested capacity and recharge intervals", () => {
  assert.equal(PACK_TYPES.rare.label, "Paquet prisme");
  assert.equal(PACK_TYPES.classic.maxCharges, 10);
  assert.equal(PACK_TYPES.classic.rechargeMs, 10 * 60 * 1000);
  assert.equal(PACK_TYPES.rare.maxCharges, 3);
  assert.equal(PACK_TYPES.rare.rechargeMs, 4 * 60 * 60 * 1000);
});
