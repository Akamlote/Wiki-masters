import test from "node:test";
import assert from "node:assert/strict";
import {
  RISK_DUEL_DAMAGE_OPTIONS,
  RISK_DUEL_STARTING_HP,
  RISK_DUEL_SUCCESS_RATES,
  resolveRiskDuelAttack,
  riskDuelSuccessRate,
} from "./risk-duel.js";

test("the success-rate table matches the exact odds requested for every damage option", () => {
  assert.deepEqual(RISK_DUEL_DAMAGE_OPTIONS, [5, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  assert.deepEqual(RISK_DUEL_SUCCESS_RATES, {
    5: 95, 10: 90, 20: 80, 30: 65, 40: 50, 50: 35, 60: 25, 70: 15, 80: 8, 90: 3,
  });
  assert.equal(RISK_DUEL_STARTING_HP, 100);
  for (const percent of RISK_DUEL_DAMAGE_OPTIONS) assert.equal(riskDuelSuccessRate(percent), RISK_DUEL_SUCCESS_RATES[percent]);
});

test("rejects any damage percent outside the fixed option list", () => {
  assert.throws(() => riskDuelSuccessRate(15), /pourcentage de dégâts valide/);
  assert.throws(() => resolveRiskDuelAttack(0), /pourcentage de dégâts valide/);
  assert.throws(() => resolveRiskDuelAttack(100), /pourcentage de dégâts valide/);
});

test("a roll within the success rate lands the hit for exactly the chosen damage", () => {
  // random() = 0 -> roll = 1, always within any positive success rate.
  const hit = resolveRiskDuelAttack(90, () => 0);
  assert.equal(hit.roll, 1);
  assert.equal(hit.rate, 3);
  assert.equal(hit.success, true);
  assert.equal(hit.damage, 90);
});

test("a roll beyond the success rate always misses and deals zero damage", () => {
  // random() just under 1 -> roll = 100, only ever a hit when the rate is 100 (never the case here).
  const miss = resolveRiskDuelAttack(5, () => 0.999999);
  assert.equal(miss.roll, 100);
  assert.equal(miss.rate, 95);
  assert.equal(miss.success, false);
  assert.equal(miss.damage, 0);
});

test("the boundary roll equal to the success rate still counts as a hit", () => {
  // rate for 40% is 50, so a roll of exactly 50 (random() = 0.49) must succeed.
  const boundary = resolveRiskDuelAttack(40, () => 0.49);
  assert.equal(boundary.roll, 50);
  assert.equal(boundary.success, true);
  assert.equal(boundary.damage, 40);
  // One roll above the boundary (51) must fail.
  const justOver = resolveRiskDuelAttack(40, () => 0.50);
  assert.equal(justOver.roll, 51);
  assert.equal(justOver.success, false);
  assert.equal(justOver.damage, 0);
});

test("defaults to Math.random when no generator is supplied and always returns a valid outcome shape", () => {
  const outcome = resolveRiskDuelAttack(20);
  assert.ok(outcome.roll >= 1 && outcome.roll <= 100);
  assert.equal(outcome.rate, 80);
  assert.ok(typeof outcome.success === "boolean");
  assert.ok(outcome.damage === 0 || outcome.damage === 20);
});
