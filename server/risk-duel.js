import { randomInt, randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { getRarity } from "../src/rarity.js";
import { XP_RISK_DUEL_LOSS, XP_RISK_DUEL_WIN } from "../src/progression.js";
import {
  RISK_DUEL_DAMAGE_OPTIONS,
  RISK_DUEL_STARTING_HP,
  RISK_DUEL_SUCCESS_RATES,
  resolveRiskDuelAttack,
} from "../src/risk-duel.js";

const DAMAGE_OPTION_SET = new Set(RISK_DUEL_DAMAGE_OPTIONS);

// Node's crypto RNG (already used elsewhere in this codebase for reward rolls) keeps the
// outcome fully server-authoritative: the client never supplies or can influence the roll.
function cryptoRandomFloat() {
  return randomInt(0, 1_000_000) / 1_000_000;
}

export function createRiskDuel(db, economy, progression) {
  async function username(userId) {
    return (await db.get("SELECT username FROM users WHERE id = ?", userId))?.username;
  }

  async function requireParticipant(userId, id) {
    const duel = await db.get("SELECT * FROM risk_duels WHERE id = ? AND (proposer_id = ? OR recipient_id = ?)", id, userId, userId);
    if (!duel) throw new Error("Ce duel du risque n’existe pas ou ne vous est pas destiné.");
    return duel;
  }

  // Cosmetic snapshot only: deliberately omits attack/defense/power so no card can ever
  // change the odds or the damage dealt in a risk duel.
  async function cardSnapshot(assetId, ownerId) {
    const row = await db.get("SELECT card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'", assetId, ownerId);
    if (!row) throw new Error("Choisissez une carte de votre collection toujours disponible pour ce duel du risque.");
    const card = JSON.parse(row.card_json);
    return {
      assetId,
      title: card.title,
      imageUrl: card.imageUrl || "",
      rarity: getRarity(card.rarity).id,
      articleUrl: card.articleUrl || "",
    };
  }

  // `duel` may already carry proposer_name / recipient_name (joined by listRiskDuels).
  async function publicRiskDuel(duel, userId) {
    const attackerId = duel.turn_index % 2 === 0 ? duel.proposer_id : duel.recipient_id;
    return {
      id: duel.id,
      status: duel.status,
      proposerId: duel.proposer_id,
      recipientId: duel.recipient_id,
      proposer: duel.proposer_name ?? await username(duel.proposer_id),
      recipient: duel.recipient_name ?? await username(duel.recipient_id),
      isIncoming: duel.recipient_id === userId,
      myId: userId,
      proposerCard: duel.proposer_card_json ? JSON.parse(duel.proposer_card_json) : null,
      recipientCard: duel.recipient_card_json ? JSON.parse(duel.recipient_card_json) : null,
      hitPoints: { [duel.proposer_id]: duel.proposer_hp, [duel.recipient_id]: duel.recipient_hp },
      turnIndex: duel.turn_index,
      attackerId,
      winnerId: duel.winner_id || null,
      forfeitedBy: duel.forfeited_by || null,
      coinReward: duel.coin_reward || 0,
      log: JSON.parse(duel.log_json),
      createdAt: duel.created_at,
      damageOptions: RISK_DUEL_DAMAGE_OPTIONS,
      successRates: RISK_DUEL_SUCCESS_RATES,
    };
  }

  async function createRiskDuelInvite(userId, { friendId }) {
    if (!Number.isSafeInteger(friendId) || friendId === userId) throw new Error("Choisissez un ami valide pour ce duel du risque.");
    return withTransaction(db, async () => {
      const friendship = await db.get(`SELECT id FROM friend_requests WHERE status = 'accepted'
        AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))`,
      userId, friendId, friendId, userId);
      if (!friendship) throw new Error("Vous pouvez défier uniquement un ami dans un duel du risque.");
      const busy = await db.get(`SELECT id FROM risk_duels WHERE status IN ('pending', 'selecting', 'active')
        AND ((proposer_id = ? AND recipient_id = ?) OR (proposer_id = ? AND recipient_id = ?))`,
      userId, friendId, friendId, userId);
      if (busy) throw new Error("Un duel du risque est déjà en attente ou en cours avec cet ami.");
      const id = randomUUID();
      const now = new Date().toISOString();
      await db.run("INSERT INTO risk_duels (id, proposer_id, recipient_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        id, userId, friendId, now, now);
      const proposer = await username(userId);
      await economy.notify(friendId, "risk_duel_invite", `${proposer} vous défie dans un duel du risque.`, { riskDuelId: id });
      return { id };
    });
  }

  function respondRiskDuel(userId, id, accept) {
    return withTransaction(db, async () => {
      const duel = await db.get("SELECT * FROM risk_duels WHERE id = ? AND recipient_id = ? AND status = 'pending'", id, userId);
      if (!duel) throw new Error("Cette invitation de duel du risque n’est plus disponible.");
      const status = accept ? "selecting" : "declined";
      await db.run("UPDATE risk_duels SET status = ?, updated_at = ? WHERE id = ?", status, new Date().toISOString(), id);
      await economy.notify(duel.proposer_id, accept ? "risk_duel_accepted" : "risk_duel_declined",
        accept ? "Votre ami a accepté le duel du risque. Choisissez votre carte." : "Votre invitation de duel du risque a été refusée.", { riskDuelId: id });
      return { status };
    });
  }

  function cancelRiskDuel(userId, id) {
    return withTransaction(db, async () => {
      const duel = await db.get("SELECT * FROM risk_duels WHERE id = ? AND proposer_id = ? AND status = 'pending'", id, userId);
      if (!duel) throw new Error("Cette invitation de duel du risque ne peut plus être annulée.");
      await db.run("UPDATE risk_duels SET status = 'cancelled', updated_at = ? WHERE id = ?", new Date().toISOString(), id);
      const proposer = (await username(userId)) || "Votre ami";
      await economy.notify(duel.recipient_id, "risk_duel_cancelled", `${proposer} a annulé son invitation de duel du risque.`, { riskDuelId: id });
      return { status: "cancelled" };
    });
  }

  function forfeitRiskDuel(userId, id) {
    return withTransaction(db, async () => {
      const duel = await db.get(`SELECT * FROM risk_duels WHERE id = ?
        AND (proposer_id = ? OR recipient_id = ?) AND status IN ('selecting', 'active')`, id, userId, userId);
      if (!duel) throw new Error("Ce duel du risque ne peut plus être quitté.");
      const winnerId = duel.proposer_id === userId ? duel.recipient_id : duel.proposer_id;
      const coinReward = randomInt(10, 21);
      await db.run(`UPDATE risk_duels SET status = 'completed', winner_id = ?, forfeited_by = ?, coin_reward = ?, updated_at = ? WHERE id = ?`,
        winnerId, userId, coinReward, new Date().toISOString(), id);
      await db.run("UPDATE users SET coins = coins + ? WHERE id = ?", coinReward, winnerId);
      const quitter = (await username(userId)) || "Votre adversaire";
      await economy.notify(winnerId, "risk_duel_finished", `${quitter} a quitté le duel du risque. Vous gagnez ${coinReward} pièces.`, { riskDuelId: id, winnerId, coinReward, forfeited: true });
      await economy.notify(userId, "risk_duel_finished", "Vous avez quitté le duel du risque.", { riskDuelId: id, winnerId, coinReward: 0, forfeited: true });
      await progression.grantXp(winnerId, XP_RISK_DUEL_WIN);
      return { status: "completed", winnerId, forfeitedBy: userId, coinReward };
    });
  }

  async function setRiskDuelCard(userId, id, assetId) {
    if (typeof assetId !== "string" || !assetId) throw new Error("Choisissez une carte valide pour ce duel du risque.");
    return withTransaction(db, async () => {
      const duel = await requireParticipant(userId, id);
      if (duel.status !== "selecting") throw new Error("La sélection de carte n’est pas ouverte pour ce duel du risque.");
      const card = await cardSnapshot(assetId, userId);
      const column = duel.proposer_id === userId ? "proposer_card_json" : "recipient_card_json";
      await db.run(`UPDATE risk_duels SET ${column} = ?, updated_at = ? WHERE id = ?`, JSON.stringify(card), new Date().toISOString(), id);
      const updated = await db.get("SELECT * FROM risk_duels WHERE id = ?", id);
      if (updated.proposer_card_json && updated.recipient_card_json) {
        await db.run("UPDATE risk_duels SET status = 'active', proposer_hp = ?, recipient_hp = ?, updated_at = ? WHERE id = ?",
          RISK_DUEL_STARTING_HP, RISK_DUEL_STARTING_HP, new Date().toISOString(), id);
        await economy.notify(updated.proposer_id, "risk_duel_started", "Les deux cartes sont choisies : le duel du risque commence !", { riskDuelId: id });
        await economy.notify(updated.recipient_id, "risk_duel_started", "Les deux cartes sont choisies : le duel du risque commence !", { riskDuelId: id });
      }
      return { status: (await db.get("SELECT status FROM risk_duels WHERE id = ?", id)).status };
    });
  }

  async function listRiskDuels(userId) {
    const rows = await db.all(`SELECT d.*, proposer.username AS proposer_name, recipient.username AS recipient_name
      FROM risk_duels d
      JOIN users proposer ON proposer.id = d.proposer_id
      JOIN users recipient ON recipient.id = d.recipient_id
      WHERE (d.proposer_id = ? OR d.recipient_id = ?)
      ORDER BY CASE WHEN d.status IN ('pending', 'selecting', 'active') THEN 0 ELSE 1 END, d.updated_at DESC LIMIT 30`,
    userId, userId);
    const riskDuels = [];
    for (const duel of rows) riskDuels.push(await publicRiskDuel(duel, userId));
    return { riskDuels, serverNow: Date.now() };
  }

  async function attackRiskDuel(userId, id, percent) {
    if (!DAMAGE_OPTION_SET.has(percent)) throw new Error("Choisissez un pourcentage de dégâts valide pour ce duel du risque.");
    return withTransaction(db, async () => {
      const duel = await requireParticipant(userId, id);
      if (duel.status !== "active") throw new Error("Ce duel du risque n’attend pas d’attaque.");
      const attackerId = duel.turn_index % 2 === 0 ? duel.proposer_id : duel.recipient_id;
      if (userId !== attackerId) throw new Error("C’est au tour de l’autre joueur d’attaquer dans ce duel du risque.");
      const defenderId = attackerId === duel.proposer_id ? duel.recipient_id : duel.proposer_id;
      const outcome = resolveRiskDuelAttack(percent, cryptoRandomFloat);
      const hpColumn = defenderId === duel.proposer_id ? "proposer_hp" : "recipient_hp";
      const currentHp = defenderId === duel.proposer_id ? duel.proposer_hp : duel.recipient_hp;
      const newHp = Math.max(0, currentHp - outcome.damage);
      const log = JSON.parse(duel.log_json);
      log.push({
        turn: duel.turn_index, attackerId, defenderId, percent,
        success: outcome.success, damage: outcome.damage, roll: outcome.roll, rate: outcome.rate,
        hpAfter: newHp, at: new Date().toISOString(),
      });
      const finished = newHp <= 0;
      if (finished) {
        const coinReward = randomInt(10, 21);
        await db.run(`UPDATE risk_duels SET ${hpColumn} = ?, turn_index = ?, log_json = ?, status = 'completed',
          winner_id = ?, coin_reward = ?, updated_at = ? WHERE id = ?`,
        newHp, duel.turn_index + 1, JSON.stringify(log), attackerId, coinReward, new Date().toISOString(), id);
        await db.run("UPDATE users SET coins = coins + ? WHERE id = ?", coinReward, attackerId);
        const winnerName = await username(attackerId);
        await economy.notify(attackerId, "risk_duel_finished", `Vous remportez le duel du risque et gagnez ${coinReward} pièces.`, { riskDuelId: id, winnerId: attackerId, coinReward });
        await economy.notify(defenderId, "risk_duel_finished", `${winnerName} remporte le duel du risque.`, { riskDuelId: id, winnerId: attackerId, coinReward: 0 });
        await progression.grantXp(attackerId, XP_RISK_DUEL_WIN);
        await progression.grantXp(defenderId, XP_RISK_DUEL_LOSS);
      } else {
        await db.run(`UPDATE risk_duels SET ${hpColumn} = ?, turn_index = ?, log_json = ?, updated_at = ? WHERE id = ?`,
          newHp, duel.turn_index + 1, JSON.stringify(log), new Date().toISOString(), id);
      }
      const updated = await db.get("SELECT * FROM risk_duels WHERE id = ?", id);
      return { duel: await publicRiskDuel(updated, userId), attack: outcome, defenderId, finished };
    });
  }

  return {
    listRiskDuels,
    createRiskDuel: createRiskDuelInvite,
    respondRiskDuel,
    cancelRiskDuel,
    forfeitRiskDuel,
    setRiskDuelCard,
    attackRiskDuel,
  };
}
