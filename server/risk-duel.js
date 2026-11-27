import { randomInt, randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { getRarity } from "../src/rarity.js";
import { XP_RISK_DUEL_LOSS, XP_RISK_DUEL_WIN } from "../src/progression.js";
import {
  RISK_DUEL_DAMAGE_OPTIONS,
  RISK_DUEL_MODES,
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
  function requireParticipant(userId, id) {
    const duel = db.prepare("SELECT * FROM risk_duels WHERE id = ? AND (proposer_id = ? OR recipient_id = ?)").get(id, userId, userId);
    if (!duel) throw new Error("Ce duel du risque n’existe pas ou ne vous est pas destiné.");
    return duel;
  }

  // Cosmetic snapshot only: deliberately omits attack/defense/power so no card can ever
  // change the odds or the damage dealt in a risk duel.
  function cardSnapshot(assetId, ownerId) {
    const row = db.prepare("SELECT card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'").get(assetId, ownerId);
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

  function publicRiskDuel(duel, userId) {
    const attackerId = duel.turn_index % 2 === 0 ? duel.proposer_id : duel.recipient_id;
    return {
      id: duel.id,
      status: duel.status,
      proposerId: duel.proposer_id,
      recipientId: duel.recipient_id,
      proposer: db.prepare("SELECT username FROM users WHERE id = ?").get(duel.proposer_id).username,
      recipient: db.prepare("SELECT username FROM users WHERE id = ?").get(duel.recipient_id).username,
      mode: duel.mode || RISK_DUEL_MODES.CLASSIC,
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
      cardTransfers: JSON.parse(duel.card_transfers_json || "[]"),
      log: JSON.parse(duel.log_json),
      createdAt: duel.created_at,
      damageOptions: RISK_DUEL_DAMAGE_OPTIONS,
      successRates: RISK_DUEL_SUCCESS_RATES,
    };
  }

  function settleDuelCards(duel, winnerId, loserId) {
    const lockId = `risk-duel:${duel.id}`;
    const cardTransfers = [];
    const loserCardJson = loserId === duel.proposer_id ? duel.proposer_card_json : duel.recipient_card_json;
    if (duel.mode === RISK_DUEL_MODES.DEATHMATCH && loserCardJson) {
      const card = JSON.parse(loserCardJson);
      const transfer = db.prepare(`UPDATE cards SET owner_id = ?, state = 'owned', lock_id = NULL
        WHERE asset_id = ? AND owner_id = ? AND state = 'trade' AND lock_id = ?`)
        .run(winnerId, card.assetId, loserId, lockId);
      if (transfer.changes !== 1) throw new Error("La carte perdante n’est plus verrouillée pour ce match à mort.");
      cardTransfers.push({ assetId: card.assetId, title: card.title, fromPlayerId: loserId, toPlayerId: winnerId });
    }
    db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE state = 'trade' AND lock_id = ?").run(lockId);
    return cardTransfers;
  }

  function createRiskDuelInvite(userId, { friendId, mode = RISK_DUEL_MODES.CLASSIC }) {
    if (!Object.values(RISK_DUEL_MODES).includes(mode)) throw new Error("Choisissez un mode de duel valide.");
    if (!Number.isSafeInteger(friendId) || friendId === userId) throw new Error("Choisissez un ami valide pour ce duel du risque.");
    const friendship = db.prepare(`SELECT id FROM friend_requests WHERE status = 'accepted'
      AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))`)
      .get(userId, friendId, friendId, userId);
    if (!friendship) throw new Error("Vous pouvez défier uniquement un ami dans un duel du risque.");
    const busy = db.prepare(`SELECT id FROM risk_duels WHERE status IN ('pending', 'selecting', 'active')
      AND ((proposer_id = ? AND recipient_id = ?) OR (proposer_id = ? AND recipient_id = ?))`)
      .get(userId, friendId, friendId, userId);
    if (busy) throw new Error("Un duel du risque est déjà en attente ou en cours avec cet ami.");
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare("INSERT INTO risk_duels (id, proposer_id, recipient_id, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, userId, friendId, mode, now, now);
    const proposer = db.prepare("SELECT username FROM users WHERE id = ?").get(userId).username;
    const invitationRules = mode === RISK_DUEL_MODES.DEATHMATCH
      ? "un match à mort : la carte choisie par le perdant sera transférée au gagnant."
      : "un duel classique, sans perte de carte.";
    economy.notify(friendId, "risk_duel_invite", `${proposer} vous défie dans ${invitationRules}`, { riskDuelId: id });
    return { id };
  }

  function respondRiskDuel(userId, id, accept) {
    return withTransaction(db, () => {
      const duel = db.prepare("SELECT * FROM risk_duels WHERE id = ? AND recipient_id = ? AND status = 'pending'").get(id, userId);
      if (!duel) throw new Error("Cette invitation de duel du risque n’est plus disponible.");
      const status = accept ? "selecting" : "declined";
      db.prepare("UPDATE risk_duels SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), id);
      economy.notify(duel.proposer_id, accept ? "risk_duel_accepted" : "risk_duel_declined",
        accept ? "Votre ami a accepté le duel du risque. Choisissez votre carte." : "Votre invitation de duel du risque a été refusée.", { riskDuelId: id });
      return { status };
    });
  }

  function cancelRiskDuel(userId, id) {
    return withTransaction(db, () => {
      const duel = db.prepare("SELECT * FROM risk_duels WHERE id = ? AND proposer_id = ? AND status = 'pending'").get(id, userId);
      if (!duel) throw new Error("Cette invitation de duel du risque ne peut plus être annulée.");
      db.prepare("UPDATE risk_duels SET status = 'cancelled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      const proposer = db.prepare("SELECT username FROM users WHERE id = ?").get(userId)?.username || "Votre ami";
      economy.notify(duel.recipient_id, "risk_duel_cancelled", `${proposer} a annulé son invitation de duel du risque.`, { riskDuelId: id });
      return { status: "cancelled" };
    });
  }

  function forfeitRiskDuel(userId, id) {
    return withTransaction(db, () => {
      const duel = db.prepare(`SELECT * FROM risk_duels WHERE id = ?
        AND (proposer_id = ? OR recipient_id = ?) AND status IN ('selecting', 'active')`).get(id, userId, userId);
      if (!duel) throw new Error("Ce duel du risque ne peut plus être quitté.");
      const winnerId = duel.proposer_id === userId ? duel.recipient_id : duel.proposer_id;
      const coinReward = randomInt(10, 21);
      const cardTransfers = settleDuelCards(duel, winnerId, userId);
      db.prepare(`UPDATE risk_duels SET status = 'completed', winner_id = ?, forfeited_by = ?, coin_reward = ?,
        card_transfers_json = ?, updated_at = ? WHERE id = ?`)
        .run(winnerId, userId, coinReward, JSON.stringify(cardTransfers), new Date().toISOString(), id);
      db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(coinReward, winnerId);
      const quitter = db.prepare("SELECT username FROM users WHERE id = ?").get(userId)?.username || "Votre adversaire";
      const transferNotice = cardTransfers.length ? ` Vous récupérez aussi la carte « ${cardTransfers[0].title} ».` : "";
      economy.notify(winnerId, "risk_duel_finished", `${quitter} a quitté le duel du risque. Vous gagnez ${coinReward} pièces.${transferNotice}`, { riskDuelId: id, winnerId, coinReward, cardTransfers, forfeited: true });
      economy.notify(userId, "risk_duel_finished", cardTransfers.length
        ? `Vous avez quitté le duel et votre carte « ${cardTransfers[0].title} » a été transférée au gagnant.`
        : "Vous avez quitté le duel du risque.", { riskDuelId: id, winnerId, coinReward: 0, cardTransfers, forfeited: true });
      progression.grantXp(winnerId, XP_RISK_DUEL_WIN);
      return { status: "completed", winnerId, forfeitedBy: userId, coinReward, cardTransfers };
    });
  }

  function setRiskDuelCard(userId, id, assetId) {
    if (typeof assetId !== "string" || !assetId) throw new Error("Choisissez une carte valide pour ce duel du risque.");
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
      if (duel.status !== "selecting") throw new Error("La sélection de carte n’est pas ouverte pour ce duel du risque.");
      const card = cardSnapshot(assetId, userId);
      if (duel.mode === RISK_DUEL_MODES.DEATHMATCH) {
        const lockId = `risk-duel:${duel.id}`;
        const lock = db.prepare(`UPDATE cards SET state = 'trade', lock_id = ?
          WHERE asset_id = ? AND owner_id = ? AND state = 'owned'`).run(lockId, assetId, userId);
        if (lock.changes !== 1) throw new Error("Cette carte n’est plus disponible pour le match à mort.");
      }
      const column = duel.proposer_id === userId ? "proposer_card_json" : "recipient_card_json";
      db.prepare(`UPDATE risk_duels SET ${column} = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(card), new Date().toISOString(), id);
      const updated = db.prepare("SELECT * FROM risk_duels WHERE id = ?").get(id);
      if (updated.proposer_card_json && updated.recipient_card_json) {
        db.prepare("UPDATE risk_duels SET status = 'active', proposer_hp = ?, recipient_hp = ?, updated_at = ? WHERE id = ?")
          .run(RISK_DUEL_STARTING_HP, RISK_DUEL_STARTING_HP, new Date().toISOString(), id);
        economy.notify(updated.proposer_id, "risk_duel_started", "Les deux cartes sont choisies : le duel du risque commence !", { riskDuelId: id });
        economy.notify(updated.recipient_id, "risk_duel_started", "Les deux cartes sont choisies : le duel du risque commence !", { riskDuelId: id });
      }
      return { status: db.prepare("SELECT status FROM risk_duels WHERE id = ?").get(id).status };
    });
  }

  function listRiskDuels(userId) {
    const riskDuels = db.prepare(`SELECT * FROM risk_duels WHERE (proposer_id = ? OR recipient_id = ?)
      ORDER BY CASE WHEN status IN ('pending', 'selecting', 'active') THEN 0 ELSE 1 END, updated_at DESC LIMIT 30`)
      .all(userId, userId).map((duel) => publicRiskDuel(duel, userId));
    return { riskDuels, serverNow: Date.now() };
  }

  function attackRiskDuel(userId, id, percent) {
    if (!DAMAGE_OPTION_SET.has(percent)) throw new Error("Choisissez un pourcentage de dégâts valide pour ce duel du risque.");
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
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
        const cardTransfers = settleDuelCards(duel, attackerId, defenderId);
        db.prepare(`UPDATE risk_duels SET ${hpColumn} = ?, turn_index = ?, log_json = ?, status = 'completed',
          winner_id = ?, coin_reward = ?, card_transfers_json = ?, updated_at = ? WHERE id = ?`)
          .run(newHp, duel.turn_index + 1, JSON.stringify(log), attackerId, coinReward, JSON.stringify(cardTransfers), new Date().toISOString(), id);
        db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(coinReward, attackerId);
        const winnerName = db.prepare("SELECT username FROM users WHERE id = ?").get(attackerId).username;
        const transferNotice = cardTransfers.length ? ` Vous récupérez aussi la carte « ${cardTransfers[0].title} ».` : "";
        economy.notify(attackerId, "risk_duel_finished", `Vous remportez le duel du risque et gagnez ${coinReward} pièces.${transferNotice}`, { riskDuelId: id, winnerId: attackerId, coinReward, cardTransfers });
        economy.notify(defenderId, "risk_duel_finished", cardTransfers.length
          ? `${winnerName} remporte le duel : votre carte « ${cardTransfers[0].title} » lui est transférée.`
          : `${winnerName} remporte le duel du risque.`, { riskDuelId: id, winnerId: attackerId, coinReward: 0, cardTransfers });
        progression.grantXp(attackerId, XP_RISK_DUEL_WIN);
        progression.grantXp(defenderId, XP_RISK_DUEL_LOSS);
      } else {
        db.prepare(`UPDATE risk_duels SET ${hpColumn} = ?, turn_index = ?, log_json = ?, updated_at = ? WHERE id = ?`)
          .run(newHp, duel.turn_index + 1, JSON.stringify(log), new Date().toISOString(), id);
      }
      const updated = db.prepare("SELECT * FROM risk_duels WHERE id = ?").get(id);
      return { duel: publicRiskDuel(updated, userId), attack: outcome, defenderId, finished };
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
