import { levelFromXp, levelProgress } from "../src/progression.js";

export { levelFromXp, levelProgress };

export function createProgression(db, economy) {
  async function grantXp(userId, amount) {
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const gained = Math.round(amount);
    // Single atomic increment: concurrent rewards can no longer overwrite each other.
    const row = await db.get("UPDATE users SET xp = xp + ? WHERE id = ? RETURNING xp", gained, userId);
    if (!row) return null;
    const newXp = row.xp;
    const previousLevel = levelFromXp(newXp - gained);
    const newLevel = levelFromXp(newXp);
    if (newLevel > previousLevel) {
      await economy.notify(userId, "level_up", `Niveau ${newLevel} atteint !`, { level: newLevel, previousLevel });
    }
    return { level: newLevel, previousLevel, xp: newXp, leveledUp: newLevel > previousLevel };
  }

  function progressionSummary(row) {
    return levelProgress(row.xp || 0);
  }

  return { grantXp, progressionSummary };
}
