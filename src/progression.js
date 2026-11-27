// Shared player level/XP progression formulas, used by both the server
// (XP bookkeeping, level-up rewards) and the client (progress bar display).

// Cumulative XP required to reach a given level. Level 1 starts at 0 XP.
// Growth is mostly linear with a light quadratic tail. The curve is paced
// for steady play while leaving room for long-term progression.
export function xpThresholdForLevel(level) {
  const safeLevel = Math.max(1, Math.floor(level));
  const n = safeLevel - 1;
  return Math.round(90 * n + 0.075 * n * n);
}

export function levelFromXp(xp) {
  const safeXp = Math.max(0, Math.floor(xp) || 0);
  let level = 1;
  // Keep progression bounded against corrupt XP while allowing long-term
  // collectors to reach the four-digit milestones.
  while (level < 9999 && xpThresholdForLevel(level + 1) <= safeXp) level += 1;
  return level;
}

export function levelProgress(xp) {
  const safeXp = Math.max(0, Math.floor(xp) || 0);
  const level = levelFromXp(safeXp);
  const currentThreshold = xpThresholdForLevel(level);
  const nextThreshold = xpThresholdForLevel(level + 1);
  const span = Math.max(1, nextThreshold - currentThreshold);
  const xpIntoLevel = safeXp - currentThreshold;
  return {
    level,
    xp: safeXp,
    xpIntoLevel,
    xpForNextLevel: span,
    progress: Math.min(1, Math.max(0, xpIntoLevel / span)),
  };
}

// Rarer cards grant more XP so hunting for rare pulls also speeds up
// leveling, not just filling the collection.
export const XP_BY_RARITY = {
  common: 12,
  uncommon: 20,
  rare: 35,
  "very-rare": 65,
  import: 120,
  exotic: 260,
  "black-market": 550,
};
export const XP_PER_COLLECTED_CARD = XP_BY_RARITY.common;
export const XP_BATTLE_WIN = 120;
export const XP_BATTLE_LOSS = 40;
export const XP_BATTLE_DRAW = 60;
export const XP_RISK_DUEL_WIN = 80;
export const XP_RISK_DUEL_LOSS = 25;
