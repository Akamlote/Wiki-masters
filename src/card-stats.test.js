import test from "node:test";
import assert from "node:assert/strict";
import { enrichCard, getWearCondition, getWearCrowns, rollCardStats, WEAR_CONDITIONS } from "./card-stats.js";
import { getRarity, RARITIES } from "./rarity.js";

test("Rocket League rarity tiers are localized and sum to 100 percent", () => {
  assert.deepEqual(RARITIES.map((rarity) => rarity.label), ["Courant", "Inhabituel", "Rare", "Très rare", "Importé", "Exotique", "Marché noir"]);
  assert.equal(RARITIES.reduce((total, rarity) => total + rarity.chance, 0), 100);
  assert.equal(getRarity("legendary").id, "black-market");
  assert.equal(getRarity("epic").id, "exotic");
});

test("all generated combat stats and wear floats stay in the documented ranges", () => {
  for (const rarity of RARITIES) {
    for (let index = 0; index < 100; index += 1) {
      const card = rollCardStats(rarity.id);
      const [minimum, maximum] = {
        common: [15, 42], uncommon: [25, 54], rare: [38, 68], "very-rare": [52, 78],
        import: [66, 87], exotic: [79, 96], "black-market": [90, 100],
      }[rarity.id];
      assert.ok(card.attack >= 500);
      assert.ok(card.defense >= 500);
      assert.equal(card.power, card.attack + card.defense);
      assert.ok(card.power >= minimum * 100 && card.power <= maximum * 100);
      assert.ok(card.wearFloat >= 0 && card.wearFloat < 1);
      assert.ok(WEAR_CONDITIONS.some((condition) => condition.id === card.condition));
    }
  }
});

test("wear condition odds total 100 percent and condition lookup has a safe fallback", () => {
  assert.equal(WEAR_CONDITIONS.reduce((total, condition) => total + condition.chance, 0), 100);
  assert.equal(getWearCondition("unknown").id, "field-tested");
});

test("wear levels show one active crown when very worn and five when new", () => {
  assert.deepEqual(
    WEAR_CONDITIONS.map((condition) => getWearCrowns(condition.id)),
    [5, 4, 3, 2, 1],
  );
  assert.equal(getWearCrowns("unknown"), 3);
});

test("old collection cards keep existing rarities and receive missing game stats", () => {
  const oldCard = enrichCard({ id: "1", title: "Article", rarity: "legendary" });
  assert.equal(oldCard.rarity, "black-market");
  assert.equal(oldCard.power, oldCard.attack + oldCard.defense);
  assert.ok(oldCard.condition);
  const existing = enrichCard({ id: "2", rarity: "rare", attack: 22, defense: 24, power: 46, condition: "factory-new", wearFloat: 0.03 });
  assert.equal(existing.power, 4600);
  assert.equal(existing.attack, 2200);
  assert.equal(existing.defense, 2400);
});

test("enriching a partially saved card keeps the stats and wear values it already had", () => {
  const partial = enrichCard({ id: "3", rarity: "rare", attack: 17, condition: "factory-new", wearFloat: 0.02 });
  assert.equal(partial.attack, 1700);
  assert.equal(partial.condition, "factory-new");
  assert.equal(partial.wearFloat, 0.02);
  assert.equal(partial.power, partial.attack + partial.defense);
});

test("enriching an older mystery card removes its retired mystery flag", () => {
  const card = enrichCard({
    id: "enwiki:Legacy",
    title: "Legacy",
    rarity: "rare",
    isMystery: true,
  });
  assert.equal("isMystery" in card, false);
});
