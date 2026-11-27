import test from "node:test";
import assert from "node:assert/strict";
import { BOXES, getBox, getBoxRarities, rollBoxRarity } from "./boxes.js";

test("six free boxes define complete rarity distributions", () => {
  assert.equal(BOXES.length, 6);
  for (const box of BOXES) {
    assert.equal(box.chances.length, 7);
    assert.equal(box.chances.reduce((total, chance) => total + chance, 0), 100);
    assert.equal(getBoxRarities(box).length, 7);
  }
});

test("standard box uses reduced rare odds while themed boxes change them", () => {
  assert.deepEqual(getBoxRarities("standard").map((rarity) => rarity.chance), [64, 24, 8, 3, 0.8, 0.19, 0.01]);
  assert.equal(getBox("import").chances[4], 22);
  assert.equal(getBox("black-market").chances[6], 10);
  assert.deepEqual(getBox("prism").chances, [37, 30, 19, 9, 4, 0.9, 0.1]);
});

test("box rarity rolls use each box's weighted thresholds", () => {
  assert.equal(rollBoxRarity("standard", 63.999).id, "common");
  assert.equal(rollBoxRarity("standard", 64).id, "uncommon");
  assert.equal(rollBoxRarity("import", 65.999).id, "very-rare");
  assert.equal(rollBoxRarity("import", 66).id, "import");
  assert.equal(rollBoxRarity("black-market", 99.9).id, "black-market");
  assert.throws(() => rollBoxRarity("standard", 100), RangeError);
});
