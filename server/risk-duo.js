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

const DAMAGE_OPTIONS = new Set(RISK_DUEL_DAMAGE_OPTIONS);

function randomFloat() {
  return randomInt(0, 1_000_000) / 1_000_000;
}

export function createRiskDuo(db, economy, progression) {
  function getParticipants(duel) {
    return [duel.proposer_id, duel.teammate_id, duel.opponent_one_id, duel.opponent_two_id];
  }

  function getTeam(duel, userId) {
    return userId === duel.proposer_id || userId === duel.teammate_id ? "A" : "B";
  }

  function nextAttacker(duel, hitPoints, turnIndex = duel.turn_index) {
    const participants = getParticipants(duel);
    for (let offset = 0; offset < participants.length; offset += 1) {
      const candidate = participants[(turnIndex + offset) % participants.length];
      if ((hitPoints[candidate] ?? 0) > 0) return candidate;
    }
    return null;
  }

  function publicDuo(duel, userId) {
    const participants = getParticipants(duel);
    const acceptedIds = JSON.parse(duel.accepted_json);
    const cards = JSON.parse(duel.cards_json);
    const hitPoints = JSON.parse(duel.hit_points_json);
    const names = new Map(db.prepare(`SELECT id, username FROM users WHERE id IN (${participants.map(() => "?").join(",")})`)
      .all(...participants).map((player) => [player.id, player.username]));
    return {
      id: duel.id,
      status: duel.status,
      mode: duel.mode || RISK_DUEL_MODES.CLASSIC,
      proposerId: duel.proposer_id,
      teammateId: duel.teammate_id,
      opponentIds: [duel.opponent_one_id, duel.opponent_two_id],
      isIncoming: duel.proposer_id !== userId,
      myId: userId,
      acceptedIds,
      players: participants.map((id) => ({
        id,
        username: names.get(id),
        team: getTeam(duel, id),
        accepted: acceptedIds.includes(id),
        card: cards[id] || null,
        hp: hitPoints[id] ?? RISK_DUEL_STARTING_HP,
      })),
      hitPoints,
      attackerId: duel.status === "active" ? nextAttacker(duel, hitPoints) : null,
      winnerTeam: duel.winner_team || null,
      forfeitedBy: duel.forfeited_by || null,
      coinReward: duel.coin_reward || 0,
      cardTransfers: JSON.parse(duel.card_transfers_json || "[]"),
      turnIndex: duel.turn_index,
      log: JSON.parse(duel.log_json),
      createdAt: duel.created_at,
      damageOptions: RISK_DUEL_DAMAGE_OPTIONS,
      successRates: RISK_DUEL_SUCCESS_RATES,
    };
  }

  function requireParticipant(userId, id) {
    const duel = db.prepare(`SELECT * FROM risk_duo_duels WHERE id = ?
      AND (proposer_id = ? OR teammate_id = ? OR opponent_one_id = ? OR opponent_two_id = ?)`)
      .get(id, userId, userId, userId, userId);
    if (!duel) throw new Error("Ce duel 2v2 n’existe pas ou ne vous est pas destiné.");
    return duel;
  }

  function notifyPlayers(duel, kind, messageFor, data) {
    for (const id of getParticipants(duel)) economy.notify(id, kind, messageFor(id), data);
  }

  function grantTeamRewards(duel, winnerTeam, reward) {
    for (const id of getParticipants(duel)) {
      const won = getTeam(duel, id) === winnerTeam;
      if (won) {
        db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(reward, id);
      }
      progression.grantXp(id, won ? XP_RISK_DUEL_WIN : XP_RISK_DUEL_LOSS);
    }
  }

  function settleDuoCards(duel, winnerTeam) {
    const lockId = `risk-duo:${duel.id}`;
    const cards = JSON.parse(duel.cards_json);
    const winners = getParticipants(duel).filter((playerId) => getTeam(duel, playerId) === winnerTeam);
    const losers = getParticipants(duel).filter((playerId) => getTeam(duel, playerId) !== winnerTeam);
    const cardTransfers = [];
    if (duel.mode === RISK_DUEL_MODES.DEATHMATCH) {
      losers.forEach((loserId, index) => {
        const card = cards[loserId];
        if (!card) return;
        const winnerId = winners[index % winners.length];
        const transfer = db.prepare(`UPDATE cards SET owner_id = ?, state = 'owned', lock_id = NULL
          WHERE asset_id = ? AND owner_id = ? AND state = 'trade' AND lock_id = ?`)
          .run(winnerId, card.assetId, loserId, lockId);
        if (transfer.changes !== 1) throw new Error("Une carte perdante n’est plus verrouillée pour ce match à mort.");
        cardTransfers.push({ assetId: card.assetId, title: card.title, fromPlayerId: loserId, toPlayerId: winnerId });
      });
    }
    db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE state = 'trade' AND lock_id = ?").run(lockId);
    return cardTransfers;
  }

  function createRiskDuo(userId, { teammateId, opponentIds, mode = RISK_DUEL_MODES.CLASSIC }) {
    if (!Object.values(RISK_DUEL_MODES).includes(mode)) throw new Error("Choisissez un mode de duel valide.");
    const participants = [userId, teammateId, ...(Array.isArray(opponentIds) ? opponentIds : [])];
    if (participants.length !== 4 || participants.some((id) => !Number.isSafeInteger(id) || id <= 0)
      || new Set(participants).size !== 4) {
      throw new Error("Choisissez trois amis différents pour former votre équipe 2v2.");
    }
    for (const friendId of participants.slice(1)) {
      const friendship = db.prepare(`SELECT id FROM friend_requests WHERE status = 'accepted'
        AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))`)
        .get(userId, friendId, friendId, userId);
      if (!friendship) throw new Error("Les quatre joueurs doivent être amis avec la personne qui crée le duel.");
    }
    if (!db.prepare("SELECT 1 FROM cards WHERE owner_id = ? AND state = 'owned' LIMIT 1").get(userId)) {
      throw new Error("Vous devez avoir au moins une carte disponible pour lancer un duel 2v2.");
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const accepted = JSON.stringify([userId]);
    db.prepare(`INSERT INTO risk_duo_duels
      (id, proposer_id, teammate_id, opponent_one_id, opponent_two_id, mode, accepted_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, userId, teammateId, opponentIds[0], opponentIds[1], mode, accepted, now, now);
    const proposer = db.prepare("SELECT username FROM users WHERE id = ?").get(userId).username;
    const invitationRules = mode === RISK_DUEL_MODES.DEATHMATCH
      ? "un duel 2v2 en match à mort : les cartes choisies par l’équipe perdante seront transférées à l’équipe gagnante."
      : "un duel 2v2 classique, sans perte de carte.";
    for (const friendId of participants.slice(1)) {
      economy.notify(friendId, "risk_duo_invite", `${proposer} vous invite à ${invitationRules}`, { riskDuoId: id });
    }
    return { id };
  }

  function respondRiskDuo(userId, id, accept) {
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
      if (duel.status !== "pending" || duel.proposer_id === userId) throw new Error("Cette invitation de duel 2v2 n’est plus disponible.");
      const accepted = JSON.parse(duel.accepted_json);
      if (!accept) {
        db.prepare("UPDATE risk_duo_duels SET status = 'declined', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), id);
        notifyPlayers(duel, "risk_duo_declined", (playerId) => playerId === userId
          ? "Vous avez refusé l’invitation au duel 2v2."
          : "Un joueur a refusé l’invitation au duel 2v2.", { riskDuoId: id });
        return { status: "declined" };
      }
      if (!db.prepare("SELECT 1 FROM cards WHERE owner_id = ? AND state = 'owned' LIMIT 1").get(userId)) {
        throw new Error("Vous devez avoir au moins une carte disponible pour accepter ce duel 2v2.");
      }
      if (!accepted.includes(userId)) accepted.push(userId);
      const allAccepted = getParticipants(duel).every((participantId) => accepted.includes(participantId));
      const status = allAccepted ? "selecting" : "pending";
      db.prepare("UPDATE risk_duo_duels SET accepted_json = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(accepted), status, new Date().toISOString(), id);
      if (allAccepted) {
        notifyPlayers(duel, "risk_duo_started", () => "Les quatre joueurs ont accepté. Choisissez votre carte pour le duel 2v2.", { riskDuoId: id });
      }
      return { status };
    });
  }

  function cancelRiskDuo(userId, id) {
    return withTransaction(db, () => {
      const duel = db.prepare("SELECT * FROM risk_duo_duels WHERE id = ? AND proposer_id = ? AND status = 'pending'").get(id, userId);
      if (!duel) throw new Error("Cette invitation 2v2 ne peut plus être annulée.");
      db.prepare("UPDATE risk_duo_duels SET status = 'cancelled', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), id);
      notifyPlayers(duel, "risk_duo_cancelled", () => "L’invitation de duel 2v2 a été annulée.", { riskDuoId: id });
      return { status: "cancelled" };
    });
  }

  function setRiskDuoCard(userId, id, assetId) {
    if (typeof assetId !== "string" || !assetId) throw new Error("Choisissez une carte valide pour ce duel 2v2.");
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
      if (duel.status !== "selecting") throw new Error("La sélection de carte n’est pas ouverte pour ce duel 2v2.");
      const cards = JSON.parse(duel.cards_json);
      if (cards[userId]) throw new Error("Votre carte est déjà verrouillée pour ce duel 2v2.");
      const row = db.prepare("SELECT card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'")
        .get(assetId, userId);
      if (!row) throw new Error("Choisissez une carte de votre collection toujours disponible.");
      const card = JSON.parse(row.card_json);
      if (duel.mode === RISK_DUEL_MODES.DEATHMATCH) {
        const lockId = `risk-duo:${duel.id}`;
        const lock = db.prepare(`UPDATE cards SET state = 'trade', lock_id = ?
          WHERE asset_id = ? AND owner_id = ? AND state = 'owned'`).run(lockId, assetId, userId);
        if (lock.changes !== 1) throw new Error("Cette carte n’est plus disponible pour le match à mort.");
      }
      cards[userId] = {
        assetId,
        title: card.title,
        imageUrl: card.imageUrl || "",
        rarity: getRarity(card.rarity).id,
        articleUrl: card.articleUrl || "",
      };
      const allSelected = getParticipants(duel).every((participantId) => cards[participantId]);
      const hitPoints = allSelected
        ? Object.fromEntries(getParticipants(duel).map((participantId) => [participantId, RISK_DUEL_STARTING_HP]))
        : {};
      const status = allSelected ? "active" : "selecting";
      db.prepare("UPDATE risk_duo_duels SET cards_json = ?, hit_points_json = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(cards), JSON.stringify(hitPoints), status, new Date().toISOString(), id);
      if (allSelected) {
        notifyPlayers(duel, "risk_duo_started", () => "Les quatre cartes sont choisies : le duel 2v2 commence !", { riskDuoId: id });
      }
      return { status };
    });
  }

  function attackRiskDuo(userId, id, percent, targetId) {
    if (!DAMAGE_OPTIONS.has(percent)) throw new Error("Choisissez un pourcentage de dégâts valide pour ce duel 2v2.");
    if (!Number.isSafeInteger(targetId) || targetId <= 0) throw new Error("Choisissez une cible valide dans l’équipe adverse.");
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
      if (duel.status !== "active") throw new Error("Ce duel 2v2 n’attend pas d’attaque.");
      const hitPoints = JSON.parse(duel.hit_points_json);
      const attackerId = nextAttacker(duel, hitPoints);
      if (userId !== attackerId) throw new Error("Ce n’est pas votre tour d’attaquer dans le duel 2v2.");
      if (getTeam(duel, userId) === getTeam(duel, targetId) || !getParticipants(duel).includes(targetId)) {
        throw new Error("Vous devez cibler un joueur de l’équipe adverse.");
      }
      if ((hitPoints[targetId] ?? 0) <= 0) throw new Error("Ce joueur est déjà éliminé.");
      const outcome = resolveRiskDuelAttack(percent, randomFloat);
      const newHp = Math.max(0, hitPoints[targetId] - outcome.damage);
      hitPoints[targetId] = newHp;
      const turnIndex = duel.turn_index + 1;
      const log = JSON.parse(duel.log_json);
      log.push({
        turn: duel.turn_index,
        attackerId,
        defenderId: targetId,
        percent,
        success: outcome.success,
        damage: outcome.damage,
        roll: outcome.roll,
        rate: outcome.rate,
        hpAfter: newHp,
        at: new Date().toISOString(),
      });
      const losingTeam = getTeam(duel, targetId);
      const teamEliminated = getParticipants(duel)
        .filter((participantId) => getTeam(duel, participantId) === losingTeam)
        .every((participantId) => hitPoints[participantId] <= 0);
      const winnerTeam = teamEliminated ? getTeam(duel, attackerId) : null;
      const reward = winnerTeam ? randomInt(10, 21) : 0;
      const cardTransfers = winnerTeam ? settleDuoCards(duel, winnerTeam) : [];
      db.prepare(`UPDATE risk_duo_duels SET hit_points_json = ?, turn_index = ?, log_json = ?, status = ?,
        winner_team = ?, coin_reward = ?, card_transfers_json = ?, updated_at = ? WHERE id = ?`)
        .run(JSON.stringify(hitPoints), turnIndex, JSON.stringify(log), winnerTeam ? "completed" : "active",
          winnerTeam, reward, JSON.stringify(cardTransfers), new Date().toISOString(), id);
      if (winnerTeam) {
        grantTeamRewards(duel, winnerTeam, reward);
        notifyPlayers(duel, "risk_duo_finished", (playerId) => {
          const received = cardTransfers.filter((transfer) => transfer.toPlayerId === playerId);
          const lost = cardTransfers.filter((transfer) => transfer.fromPlayerId === playerId);
          if (getTeam(duel, playerId) === winnerTeam) {
            const cardNotice = received.length ? ` Vous récupérez : ${received.map((transfer) => `« ${transfer.title} »`).join(", ")}.` : "";
            return `Votre équipe remporte le duel 2v2 : +${reward} pièces.${cardNotice}`;
          }
          const cardNotice = lost.length ? ` Votre carte « ${lost[0].title} » est transférée à l’équipe gagnante.` : "";
          return `Votre équipe a perdu le duel 2v2.${cardNotice}`;
        }, { riskDuoId: id, winnerTeam, coinReward: reward, cardTransfers });
      }
      const updated = db.prepare("SELECT * FROM risk_duo_duels WHERE id = ?").get(id);
      return { duel: publicDuo(updated, userId), attack: outcome, defenderId: targetId, finished: Boolean(winnerTeam) };
    });
  }

  function forfeitRiskDuo(userId, id) {
    return withTransaction(db, () => {
      const duel = requireParticipant(userId, id);
      if (!["selecting", "active"].includes(duel.status)) throw new Error("Ce duel 2v2 ne peut plus être quitté.");
      const winnerTeam = getTeam(duel, userId) === "A" ? "B" : "A";
      const reward = randomInt(10, 21);
      const cardTransfers = settleDuoCards(duel, winnerTeam);
      db.prepare(`UPDATE risk_duo_duels SET status = 'completed', winner_team = ?, forfeited_by = ?, coin_reward = ?,
        card_transfers_json = ?, updated_at = ? WHERE id = ?`)
        .run(winnerTeam, userId, reward, JSON.stringify(cardTransfers), new Date().toISOString(), id);
      grantTeamRewards(duel, winnerTeam, reward);
      notifyPlayers(duel, "risk_duo_finished", (playerId) => {
        const received = cardTransfers.filter((transfer) => transfer.toPlayerId === playerId);
        const lost = cardTransfers.filter((transfer) => transfer.fromPlayerId === playerId);
        if (playerId === userId) {
          return lost.length ? `Vous avez quitté le duel 2v2. Votre carte « ${lost[0].title} » est transférée à l’équipe gagnante.` : "Vous avez quitté le duel 2v2.";
        }
        if (getTeam(duel, playerId) === winnerTeam) {
          const cardNotice = received.length ? ` Vous récupérez : ${received.map((transfer) => `« ${transfer.title} »`).join(", ")}.` : "";
          return `L’équipe adverse a abandonné. Vous gagnez ${reward} pièces.${cardNotice}`;
        }
        if (lost.length) return `Un joueur a quitté le duel 2v2. Votre carte « ${lost[0].title} » est transférée à l’équipe gagnante.`;
        return "Un joueur a quitté le duel 2v2.";
      }, {
        riskDuoId: id, winnerTeam, forfeitedBy: userId, coinReward: reward, cardTransfers,
      });
      const updated = db.prepare("SELECT * FROM risk_duo_duels WHERE id = ?").get(id);
      return { duel: publicDuo(updated, userId) };
    });
  }

  function listRiskDuos(userId) {
    const duos = db.prepare(`SELECT * FROM risk_duo_duels
      WHERE proposer_id = ? OR teammate_id = ? OR opponent_one_id = ? OR opponent_two_id = ?
      ORDER BY CASE WHEN status IN ('pending', 'selecting', 'active') THEN 0 ELSE 1 END, updated_at DESC LIMIT 30`)
      .all(userId, userId, userId, userId).map((duel) => publicDuo(duel, userId));
    return { riskDuos: duos, serverNow: Date.now() };
  }

  return {
    attackRiskDuo,
    cancelRiskDuo,
    createRiskDuo,
    forfeitRiskDuo,
    listRiskDuos,
    respondRiskDuo,
    setRiskDuoCard,
  };
}
