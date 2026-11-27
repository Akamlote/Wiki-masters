// Shared config and pure resolution logic for the "Duel du risque" PvP mini-game.
// Both the server (authoritative outcome) and the client (odds preview) import this
// module so the damage options and success rates can never drift out of sync, and so
// tweaking the balance only ever requires editing this single file.

// Cards used in a risk duel are purely cosmetic: only these display fields are ever
// stored or shown for a chosen card. Gameplay stats (attack/defense/power) are
// intentionally never read here, so every card gives exactly the same odds and damage.
export const RISK_DUEL_CARD_FIELDS = ["assetId", "title", "imageUrl", "rarity", "articleUrl"];
export const RISK_DUEL_MODES = Object.freeze({
  CLASSIC: "classic",
  DEATHMATCH: "deathmatch",
});

export const RISK_DUEL_DAMAGE_OPTIONS = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90];

// Success chance (in percent) for each damage percent a player may attempt. This is the
// single source of truth for the probability table requested by the design: the higher
// the risked damage, the lower the odds of landing the hit.
export const RISK_DUEL_SUCCESS_RATES = Object.freeze({
  5: 95,
  10: 90,
  20: 80,
  30: 65,
  40: 50,
  50: 35,
  60: 25,
  70: 15,
  80: 8,
  90: 3,
});

export const RISK_DUEL_STARTING_HP = 100;

export function riskDuelSuccessRate(percent) {
  const rate = RISK_DUEL_SUCCESS_RATES[percent];
  if (!Number.isFinite(rate)) throw new Error("Choisissez un pourcentage de dégâts valide pour ce duel du risque.");
  return rate;
}

// Resolves one attack attempt. `random` must return a float in [0, 1) — the caller
// supplies Math.random, a crypto-backed generator for the authoritative server roll, or a
// deterministic stub in tests. Kept pure and dependency-free so it can be unit tested
// without any server/database involvement.
export function resolveRiskDuelAttack(percent, random = Math.random) {
  const rate = riskDuelSuccessRate(percent);
  const roll = Math.floor(random() * 100) + 1; // integer roll in [1, 100]
  const success = roll <= rate;
  return { percent, rate, roll, success, damage: success ? percent : 0 };
}
