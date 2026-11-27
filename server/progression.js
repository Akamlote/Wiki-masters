import { levelFromXp, levelProgress } from "../src/progression.js";

export { levelFromXp, levelProgress };

export function createProgression(db, economy) {
  function grantXp(userId, amount) {
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const row = db.prepare("SELECT xp FROM users WHERE id = ?").get(userId);
    if (!row) return null;
    const previousLevel = levelFromXp(row.xp);
    const newXp = row.xp + Math.round(amount);
    db.prepare("UPDATE users SET xp = ? WHERE id = ?").run(newXp, userId);
    const newLevel = levelFromXp(newXp);
    if (newLevel > previousLevel) {
      economy.notify(userId, "level_up", `Niveau ${newLevel} atteint !`, { level: newLevel, previousLevel });
    }
    return { level: newLevel, previousLevel, xp: newXp, leveledUp: newLevel > previousLevel };
  }

  function progressionSummary(row) {
    return levelProgress(row.xp || 0);
  }

  return { grantXp, progressionSummary };
}
