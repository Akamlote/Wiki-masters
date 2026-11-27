import assert from "node:assert/strict";
import test from "node:test";
import { levelFromXp, levelProgress, xpThresholdForLevel } from "./progression.js";

test("the level curve grows at a steadier pace and stays consistent with progress", () => {
  assert.equal(xpThresholdForLevel(1), 0);
  assert.equal(xpThresholdForLevel(2), 90);
  assert.equal(xpThresholdForLevel(1000), 164_760);
  assert.equal(levelFromXp(89), 1);
  assert.equal(levelFromXp(90), 2);
  assert.equal(levelFromXp(xpThresholdForLevel(1000)), 1000);
  assert.deepEqual(levelProgress(90), {
    level: 2,
    xp: 90,
    xpIntoLevel: 0,
    xpForNextLevel: 90,
    progress: 0,
  });
});
