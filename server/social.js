import { randomInt, randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { RARITIES } from "../src/rarity.js";
import { enrichCard } from "../src/card-stats.js";
import { levelFromXp, XP_BATTLE_DRAW, XP_BATTLE_LOSS, XP_BATTLE_WIN } from "../src/progression.js";
import { createBattleQuestion } from "./battle-questions.js";
import { getLiveQuizExtract, getLiveQuizLinks } from "../src/wikipedia.js";

const TRADE_COUNTDOWN_MS = 5_000;
const ONLINE_WINDOW_MS = 60_000;

function isOnline(lastSeenAt) {
  const timestamp = Date.parse(lastSeenAt || "");
  return Number.isFinite(timestamp) && timestamp >= Date.now() - ONLINE_WINDOW_MS;
}

function parseIds(value) {
  let ids;
  try {
    ids = JSON.parse(value);
  } catch {
    throw new Error("Les cartes proposées ne sont pas valides.");
  }
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
    throw new Error("Chaque sélection doit contenir des cartes différentes.");
  }
  return ids;
}

function validateSide(ids, label, minimum = 0) {
  if (!Array.isArray(ids) || ids.length < minimum || ids.length > 5 || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
    throw new Error(`${label} : choisissez entre ${minimum} et 5 cartes différentes.`);
  }
}

const BATTLE_QUESTION_MS = 60_000;
const BATTLE_QUIZ_VERSION = 14;
const BATTLE_TURN_COUNT = 8;
const BATTLE_ATTACK_SELECTION_MS = 30_000;

export function createSocial(db, economy, progression) {
  // Keyed by `${battleId}:${turnIndex}` so each attack card draw gets its own live fetch.
  // In-memory only: it is a latency-hiding cache, never the source of truth, so a server
  // restart simply falls back to the extract already stored on the card.
  const liveExtractCache = new Map();

  function kickOffLiveExtract(battleId, turnIndex, card) {
    const key = `${battleId}:${turnIndex}`;
    if (liveExtractCache.has(key)) return;
    liveExtractCache.set(key, { status: "pending" });
    Promise.all([
      getLiveQuizExtract(card.title, card.articleUrl || ""),
      getLiveQuizLinks(card.title, card.articleUrl || ""),
    ])
      .then(([extractResult, linksResult]) => {
        liveExtractCache.set(key, extractResult.extract
          ? { status: "ready", extract: extractResult.extract, links: linksResult.links || [] }
          : { status: "failed", error: extractResult.extractError || "Contenu Wikipédia indisponible pour cette carte." });
      })
      .catch((error) => {
        liveExtractCache.set(key, {
          status: "failed",
          error: error instanceof Error ? error.message : "Contenu Wikipédia indisponible pour cette carte.",
        });
      });
  }

  function liveExtractForBattle(battle) {
    const card = JSON.parse(battle.attack_card_json);
    const key = `${battle.id}:${battle.turn_index}`;
    if (!liveExtractCache.has(key)) kickOffLiveExtract(battle.id, battle.turn_index, card);
    return liveExtractCache.get(key);
  }

  function listFriends(userId) {
    const friends = db.prepare(`
      SELECT u.id, u.username, u.battle_points AS battlePoints, u.profile_json, u.last_seen_at
      FROM friend_requests f
      JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.recipient_id ELSE f.requester_id END
      WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.recipient_id = ?)
      ORDER BY u.username COLLATE NOCASE
    `).all(userId, userId, userId).map((friend) => {
      const profile = JSON.parse(friend.profile_json);
      return {
        id: friend.id,
        username: friend.username,
        battlePoints: friend.battlePoints,
        countryCode: profile.countryCode || "",
        isOnline: isOnline(friend.last_seen_at),
      };
    });
    const incoming = db.prepare(`
      SELECT f.id, u.username AS from_username, f.created_at
      FROM friend_requests f JOIN users u ON u.id = f.requester_id
      WHERE f.recipient_id = ? AND f.status = 'pending'
      ORDER BY f.created_at DESC
    `).all(userId);
    const outgoing = db.prepare(`
      SELECT f.id, u.username AS to_username, f.created_at
      FROM friend_requests f JOIN users u ON u.id = f.recipient_id
      WHERE f.requester_id = ? AND f.status = 'pending'
      ORDER BY f.created_at DESC
    `).all(userId);
    return { friends, incoming, outgoing };
  }

  function requireFriendship(userId, friendId) {
    if (!Number.isSafeInteger(friendId) || friendId <= 0 || friendId === userId) throw new Error("Choisissez un ami valide.");
    const friendship = db.prepare(`SELECT id FROM friend_requests WHERE status = 'accepted'
      AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))`)
      .get(userId, friendId, friendId, userId);
    if (!friendship) throw new Error("Le chat est réservé à vos amis acceptés.");
  }

  function listDirectMessages(userId, friendId) {
    requireFriendship(userId, friendId);
    db.prepare(`UPDATE direct_messages SET read_at = ?
      WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL`)
      .run(new Date().toISOString(), friendId, userId);
    const rows = db.prepare(`SELECT message.id, message.sender_id AS senderId, sender.username AS senderName,
        message.body, message.created_at AS createdAt
      FROM (
        SELECT id, sender_id, recipient_id, body, created_at
        FROM direct_messages
        WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
        ORDER BY id DESC LIMIT 100
      ) message
      JOIN users sender ON sender.id = message.sender_id
      ORDER BY message.id`)
      .all(userId, friendId, friendId, userId);
    return { messages: rows.map((message) => ({ ...message, isMine: message.senderId === userId })) };
  }

  function sendDirectMessage(userId, friendId, value) {
    requireFriendship(userId, friendId);
    const body = typeof value === "string" ? value.trim() : "";
    if (!body || body.length > 1000) throw new Error("Un message doit contenir entre 1 et 1 000 caractères.");
    const createdAt = new Date().toISOString();
    const result = db.prepare(`INSERT INTO direct_messages (sender_id, recipient_id, body, created_at)
      VALUES (?, ?, ?, ?)`).run(userId, friendId, body, createdAt);
    return { id: Number(result.lastInsertRowid), body, createdAt };
  }

  function addFriend(userId, usernameInput) {
    const username = typeof usernameInput === "string" ? usernameInput.trim() : "";
    if (!/^[a-zA-Z0-9_]{3,18}$/.test(username)) throw new Error("Entrez un pseudo de 3 à 18 lettres, chiffres ou tirets bas.");
    const target = db.prepare("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE").get(username);
    if (!target) throw new Error("Aucun joueur ne correspond à ce pseudo.");
    if (target.id === userId) throw new Error("Vous ne pouvez pas vous ajouter vous-même.");
    const existing = db.prepare(`
      SELECT * FROM friend_requests
      WHERE (requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?)
    `).get(userId, target.id, target.id, userId);
    if (existing?.status === "accepted") throw new Error("Ce joueur est déjà votre ami.");
    if (existing?.status === "pending") throw new Error("Une demande d’amitié est déjà en attente.");
    return withTransaction(db, () => {
      const id = randomUUID();
      if (existing) {
        db.prepare("UPDATE friend_requests SET id = ?, requester_id = ?, recipient_id = ?, status = 'pending', created_at = ? WHERE id = ?")
          .run(id, userId, target.id, new Date().toISOString(), existing.id);
      } else {
        db.prepare("INSERT INTO friend_requests (id, requester_id, recipient_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
          .run(id, userId, target.id, new Date().toISOString());
      }
      economy.notify(target.id, "friend_request", "Vous avez reçu une demande d’amitié.", { requestId: id });
      return { id, username: target.username };
    });
  }

  function friendCards(userId, friendId) {
    if (!Number.isSafeInteger(friendId)) throw new Error("Choisissez un ami valide.");
    const friendship = db.prepare(`
      SELECT id FROM friend_requests
      WHERE status = 'accepted'
        AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))
    `).get(userId, friendId, friendId, userId);
    if (!friendship) throw new Error("Les collections sont visibles uniquement entre amis.");
    return db.prepare("SELECT card_json FROM cards WHERE owner_id = ? AND state = 'owned' ORDER BY created_at DESC")
      .all(friendId).map((item) => JSON.parse(item.card_json));
  }

  function friendProfile(userId, friendId) {
    if (!Number.isSafeInteger(friendId) || friendId <= 0) throw new Error("Choisissez un ami valide.");
    const friend = db.prepare(`
      SELECT u.id, u.username, u.profile_json, u.xp, u.coins, u.battle_points, u.last_seen_at
      FROM users u
      WHERE u.id = ? AND EXISTS (
        SELECT 1 FROM friend_requests f
        WHERE f.status = 'accepted'
          AND ((f.requester_id = ? AND f.recipient_id = u.id)
            OR (f.requester_id = u.id AND f.recipient_id = ?))
      )
    `).get(friendId, userId, userId);
    if (!friend) throw new Error("Ce profil est visible uniquement entre amis.");
    const profile = JSON.parse(friend.profile_json);
    const cards = db.prepare(`
      SELECT asset_id, card_json, state, lock_id
      FROM cards
      WHERE owner_id = ? AND state != 'sold'
      ORDER BY created_at DESC
    `).all(friendId).map((row) => ({
      ...enrichCard(JSON.parse(row.card_json)),
      assetId: row.asset_id,
      ownershipState: "public",
    }));
    const totals = cards.reduce((acc, card) => ({
      attack: acc.attack + (card.attack || 0),
      defense: acc.defense + (card.defense || 0),
      power: acc.power + (card.power ?? ((card.attack || 0) + (card.defense || 0))),
    }), { attack: 0, defense: 0, power: 0 });
    if (cards.length) {
      totals.attack /= cards.length;
      totals.defense /= cards.length;
      totals.power /= cards.length;
    }
    return {
      username: friend.username,
      displayName: profile.displayName || friend.username,
      avatarId: profile.avatarId || "",
      avatarImage: profile.avatarImage || "",
      countryCode: profile.countryCode || "",
      isOnline: isOnline(friend.last_seen_at),
      featuredCardIds: Array.isArray(profile.featuredCardIds) ? profile.featuredCardIds : [],
      cards,
      level: levelFromXp(friend.xp || 0),
      stats: { cardCount: cards.length, totalAttack: totals.attack, totalDefense: totals.defense, totalPower: totals.power, coins: friend.coins, battlePoints: friend.battle_points || 0 },
    };
  }

  function friendLeaderboard(userId) {
    const members = db.prepare(`
      SELECT u.id, u.username, u.coins, u.battle_points AS battlePoints, u.profile_json, u.last_seen_at
      FROM users u
      WHERE u.id = ? OR u.id IN (
        SELECT CASE WHEN f.requester_id = ? THEN f.recipient_id ELSE f.requester_id END
        FROM friend_requests f
        WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.recipient_id = ?)
      )
    `).all(userId, userId, userId, userId);
    const scores = new Map(members.map((member) => [member.id, {
      username: member.username,
      cardCount: 0,
      score: 0,
      coins: member.coins,
      battlePoints: member.battlePoints || 0,
      topRarity: null,
      isYou: member.id === userId,
      countryCode: JSON.parse(member.profile_json).countryCode || "",
      isOnline: isOnline(member.last_seen_at),
    }]));
    const rarityRanks = new Map(RARITIES.map((rarity, index) => [rarity.id, index + 1]));
    const ownedCards = db.prepare(`
      SELECT owner_id, card_json FROM cards WHERE state = 'owned'
        AND owner_id IN (${members.map(() => "?").join(",")})
    `).all(...members.map((member) => member.id));
    for (const row of ownedCards) {
      const card = JSON.parse(row.card_json);
      const member = scores.get(row.owner_id);
      const rank = rarityRanks.get(card.rarity) || 1;
      member.cardCount += 1;
      member.score += rank;
      if (!member.topRarity || rank > (rarityRanks.get(member.topRarity) || 0)) member.topRarity = card.rarity;
    }
    return [...scores.values()].sort((left, right) =>
      right.score - left.score || right.cardCount - left.cardCount || left.username.localeCompare(right.username),
    );
  }

  function respondFriend(userId, requestId, accept) {
    return withTransaction(db, () => {
      const request = db.prepare("SELECT * FROM friend_requests WHERE id = ? AND recipient_id = ? AND status = 'pending'").get(requestId, userId);
      if (!request) throw new Error("Cette demande n’est plus disponible.");
      const status = accept ? "accepted" : "declined";
      db.prepare("UPDATE friend_requests SET status = ? WHERE id = ?").run(status, requestId);
      if (accept) economy.notify(request.requester_id, "friend_accepted", "Votre demande d’amitié a été acceptée.", { requestId });
      return { status };
    });
  }

  function selectedCards(ids, ownerId, tradeId, allowUnlocked = false) {
    return ids.map((id) => {
      const row = db.prepare(`
        SELECT asset_id, owner_id, state, lock_id, card_json FROM cards
        WHERE asset_id = ? AND owner_id = ?
      `).get(id, ownerId);
      if (!row || (row.state !== "trade" || row.lock_id !== tradeId) && !(allowUnlocked && row.state === "owned")) {
        throw new Error("Une carte sélectionnée n’est plus disponible pour l’échange.");
      }
      return { ...JSON.parse(row.card_json), assetId: row.asset_id };
    });
  }

  function cardsLockedForTrade(ids, ownerId, tradeId) {
    const lockedIds = new Set(db.prepare(`
      SELECT asset_id FROM cards WHERE owner_id = ? AND state = 'trade' AND lock_id = ?
    `).all(ownerId, tradeId).map((row) => row.asset_id));
    return ids.every((id) => lockedIds.has(id));
  }

  function publicTrade(row, userId) {
    const offerIds = parseIds(row.offer_ids_json);
    const requestIds = parseIds(row.request_ids_json);
    const offerCards = selectedCards(offerIds, row.proposer_id, row.id, row.accepted_at === null);
    const requestCards = selectedCards(requestIds, row.recipient_id, row.id, row.accepted_at === null);
    const ownCards = db.prepare(`
      SELECT asset_id, card_json, state, lock_id FROM cards
      WHERE owner_id = ? AND (state = 'owned' OR (state = 'trade' AND lock_id = ?))
      ORDER BY created_at DESC
    `).all(userId, row.id).map((item) => ({
      ...JSON.parse(item.card_json),
      assetId: item.asset_id,
      ownershipState: item.state,
      lockId: item.lock_id,
    }));
    return {
      id: row.id,
      proposer: row.proposer_name,
      recipient: row.recipient_name,
      proposerId: row.proposer_id,
      recipientId: row.recipient_id,
      isIncoming: row.recipient_id === userId,
      isNegotiating: Boolean(row.accepted_at),
      offerCards,
      requestCards,
      ownCards,
      proposerReady: Boolean(row.proposer_ready),
      recipientReady: Boolean(row.recipient_ready),
      countdownEndsAt: row.countdown_ends_at,
      createdAt: row.created_at,
    };
  }

  function finalizeTradeCountdown(tradeId, now = Date.now()) {
    return withTransaction(db, () => {
      const trade = db.prepare(`
        SELECT * FROM trades WHERE id = ? AND status = 'pending' AND accepted_at IS NOT NULL AND countdown_ends_at <= ?
      `).get(tradeId, now);
      if (!trade) return false;
      const offerIds = parseIds(trade.offer_ids_json);
      const requestIds = parseIds(trade.request_ids_json);
      if (
        !offerIds.length
        || !requestIds.length
        || !cardsLockedForTrade(offerIds, trade.proposer_id, tradeId)
        || !cardsLockedForTrade(requestIds, trade.recipient_id, tradeId)
      ) {
        db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE state = 'trade' AND lock_id = ?").run(tradeId);
        db.prepare("UPDATE trades SET status = 'cancelled', countdown_ends_at = NULL WHERE id = ?").run(tradeId);
        economy.notify(trade.proposer_id, "trade_cancelled", "L’échange a été annulé, car une carte n’était plus disponible.", { tradeId });
        economy.notify(trade.recipient_id, "trade_cancelled", "L’échange a été annulé, car une carte n’était plus disponible.", { tradeId });
        return true;
      }

      const transfer = db.prepare("UPDATE cards SET owner_id = ?, state = 'owned', lock_id = NULL WHERE asset_id = ? AND owner_id = ? AND state = 'trade' AND lock_id = ?");
      offerIds.forEach((id) => transfer.run(trade.recipient_id, id, trade.proposer_id, tradeId));
      requestIds.forEach((id) => transfer.run(trade.proposer_id, id, trade.recipient_id, tradeId));
      db.prepare("UPDATE trades SET status = 'accepted', countdown_ends_at = NULL WHERE id = ?").run(tradeId);
      economy.notify(trade.proposer_id, "trade_accepted", "L’échange est terminé : les cartes sont dans votre collection.", { tradeId });
      economy.notify(trade.recipient_id, "trade_accepted", "L’échange est terminé : les cartes sont dans votre collection.", { tradeId });
      return true;
    });
  }

  function settleTradeCountdowns(now = Date.now()) {
    const due = db.prepare(`
      SELECT id FROM trades WHERE status = 'pending' AND accepted_at IS NOT NULL AND countdown_ends_at <= ?
    `).all(now);
    due.forEach(({ id }) => finalizeTradeCountdown(id, now));
  }

  function listTrades(userId) {
    settleTradeCountdowns();
    const rows = db.prepare(`
      SELECT t.*, proposer.username AS proposer_name, recipient.username AS recipient_name
      FROM trades t
      JOIN users proposer ON proposer.id = t.proposer_id
      JOIN users recipient ON recipient.id = t.recipient_id
      WHERE t.status = 'pending' AND (t.proposer_id = ? OR t.recipient_id = ?)
      ORDER BY t.created_at DESC
    `).all(userId, userId);
    return rows.map((row) => publicTrade(row, userId));
  }

  function createTrade(userId, { friendId, offerCardIds, requestCardIds = [] }) {
    offerCardIds = offerCardIds ?? [];
    validateSide(offerCardIds, "Votre proposition");
    validateSide(requestCardIds, "La demande initiale");
    if (!Number.isSafeInteger(friendId) || friendId === userId) throw new Error("Choisissez un ami valide.");
    return withTransaction(db, () => {
      const friendship = db.prepare(`
        SELECT id FROM friend_requests
        WHERE status = 'accepted'
          AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))
      `).get(userId, friendId, friendId, userId);
      if (!friendship) throw new Error("Les échanges sont réservés à vos amis.");
      const offerRows = offerCardIds.map((id) => db.prepare("SELECT asset_id FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'").get(id, userId));
      const requestedRows = requestCardIds.map((id) => db.prepare("SELECT asset_id FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'").get(id, friendId));
      if (offerRows.some((row) => !row) || requestedRows.some((row) => !row)) throw new Error("Une carte sélectionnée n’est plus disponible pour l’échange.");
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO trades (id, proposer_id, recipient_id, offer_ids_json, request_ids_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, userId, friendId, JSON.stringify(offerCardIds), JSON.stringify(requestCardIds), createdAt);
      const lock = db.prepare("UPDATE cards SET state = 'trade', lock_id = ? WHERE asset_id = ? AND owner_id = ? AND state = 'owned'");
      offerCardIds.forEach((cardId) => lock.run(id, cardId, userId));
      requestCardIds.forEach((cardId) => lock.run(id, cardId, friendId));
      economy.notify(friendId, "trade_offer", "Vous avez reçu une invitation à négocier un échange.", { tradeId: id });
      return { id, createdAt };
    });
  }

  function respondTrade(userId, tradeId, accept) {
    return withTransaction(db, () => {
      const trade = db.prepare("SELECT * FROM trades WHERE id = ? AND recipient_id = ? AND status = 'pending'").get(tradeId, userId);
      if (!trade || trade.accepted_at) throw new Error("Cette invitation n’est plus disponible.");
      if (accept) {
        db.prepare("UPDATE trades SET accepted_at = ? WHERE id = ?").run(new Date().toISOString(), tradeId);
        economy.notify(trade.proposer_id, "trade_room_open", "Votre ami a rejoint la salle d’échange.", { tradeId });
        return { status: "negotiating" };
      }
      db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE state = 'trade' AND lock_id = ?").run(tradeId);
      db.prepare("UPDATE trades SET status = 'declined' WHERE id = ?").run(tradeId);
      economy.notify(trade.proposer_id, "trade_declined", "Votre invitation à échanger a été refusée.", { tradeId });
      return { status: "declined" };
    });
  }

  function updateTradeItems(userId, tradeId, cardIds) {
    validateSide(cardIds, "Votre sélection");
    return withTransaction(db, () => {
      const trade = db.prepare(`
        SELECT * FROM trades WHERE id = ? AND status = 'pending' AND accepted_at IS NOT NULL
          AND (proposer_id = ? OR recipient_id = ?)
      `).get(tradeId, userId, userId);
      if (!trade) throw new Error("Cette salle d’échange n’est plus active.");
      const isProposer = trade.proposer_id === userId;
      const ownerId = userId;
      selectedCards(cardIds, ownerId, tradeId, true);
      db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE owner_id = ? AND state = 'trade' AND lock_id = ?")
        .run(ownerId, tradeId);
      const lock = db.prepare("UPDATE cards SET state = 'trade', lock_id = ? WHERE asset_id = ? AND owner_id = ? AND state = 'owned'");
      cardIds.forEach((cardId) => {
        const result = lock.run(tradeId, cardId, ownerId);
        if (!result.changes) throw new Error("Une carte sélectionnée vient d’être utilisée ailleurs.");
      });
      const column = isProposer ? "offer_ids_json" : "request_ids_json";
      db.prepare(`UPDATE trades SET ${column} = ?, proposer_ready = 0, recipient_ready = 0, countdown_ends_at = NULL WHERE id = ?`)
        .run(JSON.stringify(cardIds), tradeId);
      return { updated: true };
    });
  }

  function setTradeReady(userId, tradeId, ready) {
    return withTransaction(db, () => {
      const trade = db.prepare(`
        SELECT * FROM trades WHERE id = ? AND status = 'pending' AND accepted_at IS NOT NULL
          AND (proposer_id = ? OR recipient_id = ?)
      `).get(tradeId, userId, userId);
      if (!trade) throw new Error("Cette salle d’échange n’est plus active.");
      const offerIds = parseIds(trade.offer_ids_json);
      const requestIds = parseIds(trade.request_ids_json);
      if (!offerIds.length || !requestIds.length) throw new Error("Les cartes des deux joueurs sont requises avant la confirmation de l’échange.");
      selectedCards(offerIds, trade.proposer_id, tradeId);
      selectedCards(requestIds, trade.recipient_id, tradeId);
      const column = trade.proposer_id === userId ? "proposer_ready" : "recipient_ready";
      if (Boolean(trade[column]) === ready && trade.countdown_ends_at) {
        return { ready, countdownEndsAt: trade.countdown_ends_at };
      }
      db.prepare(`UPDATE trades SET ${column} = ?, countdown_ends_at = NULL WHERE id = ?`).run(ready ? 1 : 0, tradeId);
      const updated = db.prepare("SELECT * FROM trades WHERE id = ?").get(tradeId);
      if (updated.proposer_ready && updated.recipient_ready) {
        db.prepare("UPDATE trades SET countdown_ends_at = ? WHERE id = ?").run(Date.now() + TRADE_COUNTDOWN_MS, tradeId);
        economy.notify(trade.proposer_id, "trade_countdown", "Les deux joueurs sont prêts : validation de l’échange dans 5 secondes.", { tradeId });
        economy.notify(trade.recipient_id, "trade_countdown", "Les deux joueurs sont prêts : validation de l’échange dans 5 secondes.", { tradeId });
      }
      return { ready: Boolean(ready), countdownEndsAt: updated.proposer_ready && updated.recipient_ready ? db.prepare("SELECT countdown_ends_at AS endsAt FROM trades WHERE id = ?").get(tradeId).endsAt : null };
    });
  }

  function cancelTrade(userId, tradeId) {
    return withTransaction(db, () => {
      const trade = db.prepare(`
        SELECT * FROM trades WHERE id = ? AND status = 'pending' AND (proposer_id = ? OR recipient_id = ?)
      `).get(tradeId, userId, userId);
      if (!trade) throw new Error("Cette salle d’échange n’est plus active.");
      db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE state = 'trade' AND lock_id = ?").run(tradeId);
      db.prepare("UPDATE trades SET status = 'cancelled', countdown_ends_at = NULL WHERE id = ?").run(tradeId);
      const otherUserId = trade.proposer_id === userId ? trade.recipient_id : trade.proposer_id;
      economy.notify(otherUserId, "trade_cancelled", "L’autre joueur a annulé la salle d’échange ; vos cartes sont de nouveau disponibles.", { tradeId });
      return { status: "cancelled" };
    });
  }

  function listNotifications(userId) {
    return db.prepare(`
      SELECT id, kind, message, data_json, read_at, created_at
      FROM notifications WHERE user_id = ?
      ORDER BY created_at DESC LIMIT 50
    `).all(userId).map((item) => {
      const data = JSON.parse(item.data_json);
      let actionValid = true;
      if (item.kind === "battle_invite") {
        actionValid = Boolean(data.battleId && db.prepare(
          "SELECT 1 FROM battles WHERE id = ? AND recipient_id = ? AND status = 'pending'",
        ).get(data.battleId, userId));
      } else if (item.kind === "trade_offer") {
        actionValid = Boolean(data.tradeId && db.prepare(
          "SELECT 1 FROM trades WHERE id = ? AND recipient_id = ? AND status = 'pending' AND accepted_at IS NULL",
        ).get(data.tradeId, userId));
      } else if (item.kind === "friend_request") {
        actionValid = Boolean(data.requestId && db.prepare(
          "SELECT 1 FROM friend_requests WHERE id = ? AND recipient_id = ? AND status = 'pending'",
        ).get(data.requestId, userId));
      } else if (item.kind === "risk_duo_invite") {
        const duel = data.riskDuoId && db.prepare(`SELECT accepted_json FROM risk_duo_duels
          WHERE id = ? AND status = 'pending' AND proposer_id != ?
            AND (teammate_id = ? OR opponent_one_id = ? OR opponent_two_id = ?)`)
          .get(data.riskDuoId, userId, userId, userId, userId);
        actionValid = Boolean(duel && !JSON.parse(duel.accepted_json).includes(userId));
      }
      return { ...item, data, unread: !item.read_at, actionValid };
    });
  }

  function markNotificationRead(userId, notificationId) {
    const result = db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL")
      .run(new Date().toISOString(), notificationId, userId);
    if (!result.changes) throw new Error("Cette notification n’existe pas ou a déjà été lue.");
    return { ok: true };
  }

  function markAllNotificationsRead(userId) {
    const result = db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
      .run(new Date().toISOString(), userId);
    return { ok: true, updated: result.changes };
  }

  function requireBattleParticipant(userId, battleId) {
    const battle = db.prepare("SELECT * FROM battles WHERE id = ? AND (proposer_id = ? OR recipient_id = ?)")
      .get(battleId, userId, userId);
    if (!battle) throw new Error("Ce duel n’existe pas ou ne vous est pas destiné.");
    return battle;
  }

  function battleCardSnapshot(assetId, ownerId) {
    const row = db.prepare("SELECT asset_id, card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'").get(assetId, ownerId);
    if (!row) throw new Error("Une carte choisie n’est plus disponible.");
    return { ...enrichCard(JSON.parse(row.card_json)), assetId: row.asset_id };
  }

  function battleQuestion(battle, questionIndex, liveState) {
    const card = JSON.parse(battle.attack_card_json);
    const log = JSON.parse(battle.log_json || "[]");
    const allDecks = [...JSON.parse(battle.proposer_deck_json), ...JSON.parse(battle.recipient_deck_json)];
    const questionRecipientId = battle.turn_index % 2 === 0 ? battle.recipient_id : battle.proposer_id;
    const previousEntries = db.prepare(`
      SELECT log_json FROM battles
      WHERE id != ? AND (proposer_id = ? OR recipient_id = ?)
      ORDER BY updated_at DESC LIMIT 40
    `).all(battle.id, questionRecipientId, questionRecipientId)
      .flatMap(({ log_json }) => JSON.parse(log_json || "[]"))
      .filter((entry) => entry.cardTitle === card.title);
    const usedFacts = log
      .filter((entry) => entry.cardTitle === card.title)
      .map((entry) => entry.fact || entry.excerpt)
      .concat(previousEntries.map((entry) => entry.fact || entry.excerpt))
      .filter(Boolean);
    const usedPrompts = log
      .filter((entry) => entry.cardTitle === card.title)
      .map((entry) => entry.prompt)
      .concat(previousEntries.map((entry) => entry.prompt))
      .filter(Boolean);
    const usedAnswers = log
      .filter((entry) => entry.cardTitle === card.title)
      .map((entry) => entry.answer)
      .concat(previousEntries.map((entry) => entry.answer))
      .filter(Boolean);
    // Prefer the richer live-fetched extract (started when the attack card was chosen, and
    // hidden behind the "préparation des questions" animation) over the short extract stored
    // on the card, so questions draw on fresh, varied facts fetched straight from Wikipedia.
    const effectiveCard = liveState?.status === "ready" ? { ...card, extract: liveState.extract } : card;
    const links = liveState?.status === "ready" ? liveState.links || [] : [];
    const generated = createBattleQuestion(effectiveCard, allDecks, questionIndex, usedFacts, Math.random, usedPrompts, usedAnswers, links);
    return {
      id: randomUUID(),
      quizVersion: BATTLE_QUIZ_VERSION,
      ...generated,
      sourceTitle: card.title,
      sourceUrl: card.articleUrl || "",
      attackCard: { assetId: card.assetId, title: card.title, imageUrl: card.imageUrl || "", rarity: card.rarity, attack: card.attack },
      liveSource: liveState?.status === "ready",
      liveSourceError: liveState?.status === "failed" ? liveState.error : "",
    };
  }

  function finishBattleIfNeeded(battle, hp) {
    if (hp[battle.proposer_id] > 0 && hp[battle.recipient_id] > 0 && battle.turn_index < BATTLE_TURN_COUNT) return false;
    const winnerId = hp[battle.proposer_id] === hp[battle.recipient_id]
      ? null
      : hp[battle.proposer_id] > hp[battle.recipient_id] ? battle.proposer_id : battle.recipient_id;
    const battleReward = winnerId ? randomInt(15, 31) : 0;
    const coinReward = winnerId ? randomInt(10, 16) : 0;
    const proposerPoints = winnerId === battle.proposer_id ? battleReward : 0;
    const recipientPoints = winnerId === battle.recipient_id ? battleReward : 0;
    const finalized = db.prepare(`UPDATE battles SET status = 'completed', turn_index = ?, question_index = ?,
      hit_points_json = ?, log_json = ?, current_question_json = NULL, question_started_at = NULL,
      attack_card_json = NULL, attack_selection_started_at = NULL, round_rewards_json = ?, proposer_points = ?,
      recipient_points = ?, coin_reward = ?, updated_at = ? WHERE id = ? AND status = 'active'`)
      .run(battle.turn_index, battle.question_index, JSON.stringify(hp), battle.log_json, "[]",
        proposerPoints, recipientPoints, coinReward, new Date().toISOString(), battle.id);
    if (finalized.changes !== 1) return false;
    for (const key of liveExtractCache.keys()) {
      if (key.startsWith(`${battle.id}:`)) liveExtractCache.delete(key);
    }
    const winnerName = winnerId ? db.prepare("SELECT username FROM users WHERE id = ?").get(winnerId).username : "";
    if (winnerId) db.prepare("UPDATE users SET coins = coins + ?, battle_points = battle_points + ? WHERE id = ?")
      .run(coinReward, battleReward, winnerId);
    const outcome = winnerName
      ? `${winnerName} remporte le duel : ${coinReward} pièces et ${battleReward} points Battle.`
      : "Le duel se termine sur une égalité : aucune récompense n’est attribuée.";
    economy.notify(battle.proposer_id, "battle_finished", outcome, { battleId: battle.id, winnerId, battleReward, coinReward });
    economy.notify(battle.recipient_id, "battle_finished", outcome, { battleId: battle.id, winnerId, battleReward, coinReward });
    if (winnerId) {
      const loserId = winnerId === battle.proposer_id ? battle.recipient_id : battle.proposer_id;
      progression.grantXp(winnerId, XP_BATTLE_WIN);
      progression.grantXp(loserId, XP_BATTLE_LOSS);
    } else {
      progression.grantXp(battle.proposer_id, XP_BATTLE_DRAW);
      progression.grantXp(battle.recipient_id, XP_BATTLE_DRAW);
    }
    return { coinReward };
  }

  function recordBattleAnswer(battle, answerIndex, timedOut = false) {
    const question = JSON.parse(battle.current_question_json);
    const defenderId = battle.turn_index % 2 === 0 ? battle.recipient_id : battle.proposer_id;
    const attackerId = battle.turn_index % 2 === 0 ? battle.proposer_id : battle.recipient_id;
    const legacyDeck = JSON.parse(attackerId === battle.proposer_id ? battle.proposer_deck_json : battle.recipient_deck_json);
    const attackCard = battle.attack_card_json
      ? JSON.parse(battle.attack_card_json)
      : legacyDeck[Math.floor(battle.turn_index / 2) % legacyDeck.length];
    const hp = JSON.parse(battle.hit_points_json);
    const skipped = Boolean(question.unavailable);
    const correct = !timedOut && !skipped && answerIndex === question.correctIndex;
    const damage = correct || skipped ? 0 : Math.max(1, Math.ceil((attackCard.attack || 100) / 100));
    hp[defenderId] = Math.max(0, hp[defenderId] - damage);
    const log = JSON.parse(battle.log_json);
    log.push({
      questionId: question.id,
      attacker: attackerId,
      defender: defenderId,
      cardTitle: attackCard.title,
      difficulty: question.difficulty,
      excerpt: question.excerpt,
      fact: question.fact,
      prompt: question.prompt,
      answer: question.options[question.correctIndex],
      correct,
      skipped,
      timedOut,
      damage,
      sourceTitle: question.sourceTitle,
      sourceUrl: question.sourceUrl,
      answeredAt: new Date().toISOString(),
    });
    const answerReveal = skipped ? null : {
      questionId: question.id,
      selectedIndex: timedOut ? null : answerIndex,
      correctIndex: question.correctIndex,
      options: question.options,
      damage,
      timedOut,
      defenderId,
    };
    const nextQuestionIndex = battle.question_index + 1;
    const nextTurnIndex = nextQuestionIndex >= 3 ? battle.turn_index + 1 : battle.turn_index;
    const nextTurnStartedAt = nextQuestionIndex >= 3 ? Date.now() : battle.attack_selection_started_at;
    const updatedBattle = {
      ...battle,
      turn_index: nextTurnIndex,
      question_index: nextQuestionIndex >= 3 ? 0 : nextQuestionIndex,
      hit_points_json: JSON.stringify(hp),
      log_json: JSON.stringify(log),
      attack_card_json: nextQuestionIndex >= 3 ? null : battle.attack_card_json,
      attack_selection_started_at: nextQuestionIndex >= 3 ? nextTurnStartedAt : battle.attack_selection_started_at,
      round_rewards_json: "[]",
      proposer_points: battle.proposer_points,
      recipient_points: battle.recipient_points,
    };
    const completionReward = finishBattleIfNeeded(updatedBattle, hp);
    if (completionReward !== false) {
      return { correct, damage, answerReveal, ...completionReward };
    }
    db.prepare(`UPDATE battles SET turn_index = ?, question_index = ?, current_question_json = NULL,
      question_started_at = NULL, attack_card_json = ?, attack_selection_started_at = ?,
      hit_points_json = ?, log_json = ?, round_rewards_json = ?, proposer_points = ?, recipient_points = ?, updated_at = ? WHERE id = ?`)
      .run(updatedBattle.turn_index, updatedBattle.question_index, updatedBattle.attack_card_json, updatedBattle.attack_selection_started_at,
        JSON.stringify(hp), JSON.stringify(log), updatedBattle.round_rewards_json,
        updatedBattle.proposer_points, updatedBattle.recipient_points, new Date().toISOString(), battle.id);
    return { correct, damage, answerReveal, skipped };
  }

  function prepareBattleQuestion(battle) {
    if (battle.status !== "active") return battle;
    if (battle.current_question_json && (JSON.parse(battle.current_question_json).quizVersion || 0) < BATTLE_QUIZ_VERSION) {
      db.prepare("UPDATE battles SET current_question_json = NULL, question_started_at = NULL, updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), battle.id);
      battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battle.id);
    }
    if (battle.current_question_json && Date.now() >= battle.question_started_at + BATTLE_QUESTION_MS) {
      recordBattleAnswer(battle, -1, true);
      battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battle.id);
      if (battle.status !== "active") return battle;
    }
    if (!battle.current_question_json) {
      if (!battle.attack_card_json) {
        const selectionStartedAt = battle.attack_selection_started_at ?? Date.now();
        const attackerId = battle.turn_index % 2 === 0 ? battle.proposer_id : battle.recipient_id;
        const attackerDeck = JSON.parse(attackerId === battle.proposer_id ? battle.proposer_deck_json : battle.recipient_deck_json);
        const isSelectionExpired = Date.now() >= selectionStartedAt + BATTLE_ATTACK_SELECTION_MS;
        if (battle.attack_selection_started_at === null) {
          db.prepare("UPDATE battles SET attack_selection_started_at = ?, updated_at = ? WHERE id = ?")
            .run(selectionStartedAt, new Date().toISOString(), battle.id);
        } else if (isSelectionExpired) {
          db.prepare("UPDATE battles SET attack_card_json = ?, updated_at = ? WHERE id = ? AND attack_card_json IS NULL")
            .run(JSON.stringify(attackerDeck[0]), new Date().toISOString(), battle.id);
          kickOffLiveExtract(battle.id, battle.turn_index, attackerDeck[0]);
        }
        battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battle.id);
        if (!battle.attack_card_json) return battle;
      }
      const liveState = liveExtractForBattle(battle);
      if (liveState.status === "pending") return battle;
      const question = battleQuestion(battle, battle.question_index, liveState);
      db.prepare("UPDATE battles SET current_question_json = ?, question_started_at = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(question), Date.now(), new Date().toISOString(), battle.id);
      battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battle.id);
    }
    return battle;
  }

  function publicBattle(battle, userId) {
    const current = battle.current_question_json ? JSON.parse(battle.current_question_json) : null;
    const attackerId = battle.turn_index % 2 === 0 ? battle.proposer_id : battle.recipient_id;
    const question = current ? {
      id: current.id,
      difficulty: current.difficulty,
      prompt: current.prompt,
      excerpt: current.excerpt,
      options: current.options,
      unavailable: Boolean(current.unavailable),
      sourceTitle: current.sourceTitle,
      sourceUrl: current.sourceUrl,
      liveSourceError: current.liveSourceError || "",
      ...(userId === (attackerId === battle.proposer_id ? battle.recipient_id : battle.proposer_id) ? { attackCard: current.attackCard } : {}),
    } : null;
    const safeDeck = (value) => JSON.parse(value).map(({ assetId, title, imageUrl, rarity, attack, defense, power, articleUrl }) => ({ assetId, title, imageUrl, rarity, attack, defense, power, articleUrl }));
    const hp = JSON.parse(battle.hit_points_json);
    return {
      id: battle.id,
      status: battle.status,
      proposerId: battle.proposer_id,
      recipientId: battle.recipient_id,
      proposer: db.prepare("SELECT username FROM users WHERE id = ?").get(battle.proposer_id).username,
      recipient: db.prepare("SELECT username FROM users WHERE id = ?").get(battle.recipient_id).username,
      isIncoming: battle.recipient_id === userId,
      myId: userId,
      proposerDeck: safeDeck(battle.proposer_deck_json),
      recipientDeck: safeDeck(battle.recipient_deck_json),
      turnIndex: battle.turn_index,
      questionIndex: battle.question_index,
      phase: battle.status === "active" && !current ? "attack-selection" : battle.status === "active" ? "question" : battle.status,
      attackerId,
      attackSelectionDeadline: battle.attack_selection_started_at
        ? battle.attack_selection_started_at + BATTLE_ATTACK_SELECTION_MS : null,
      attackCard: battle.attack_card_json ? JSON.parse(battle.attack_card_json) : null,
      points: { [battle.proposer_id]: battle.proposer_points, [battle.recipient_id]: battle.recipient_points },
      coinReward: battle.coin_reward || 0,
      winnerId: battle.status === "completed"
        ? battle.proposer_points > 0 ? battle.proposer_id : battle.recipient_points > 0 ? battle.recipient_id : null
        : null,
      forfeitedBy: battle.forfeited_by || null,
      roundRewards: JSON.parse(battle.round_rewards_json || "[]"),
      question,
      questionDeadline: battle.question_started_at ? battle.question_started_at + BATTLE_QUESTION_MS : null,
      hitPoints: hp,
      log: JSON.parse(battle.log_json),
      createdAt: battle.created_at,
    };
  }

  function createBattle(userId, { friendId }) {
    if (!Number.isSafeInteger(friendId) || friendId === userId) throw new Error("Choisissez un ami valide.");
    const friendship = db.prepare(`SELECT id FROM friend_requests WHERE status = 'accepted'
      AND ((requester_id = ? AND recipient_id = ?) OR (requester_id = ? AND recipient_id = ?))`)
      .get(userId, friendId, friendId, userId);
    if (!friendship) throw new Error("Vous pouvez défier uniquement un ami.");
    const busy = db.prepare(`SELECT id FROM battles WHERE status IN ('pending', 'selecting', 'active')
      AND ((proposer_id = ? AND recipient_id = ?) OR (proposer_id = ? AND recipient_id = ?))`)
      .get(userId, friendId, friendId, userId);
    if (busy) throw new Error("Un duel est déjà en attente ou en cours avec cet ami.");
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare("INSERT INTO battles (id, proposer_id, recipient_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, userId, friendId, now, now);
    const proposer = db.prepare("SELECT username FROM users WHERE id = ?").get(userId).username;
    economy.notify(friendId, "battle_invite", `${proposer} vous défie en duel de cartes.`, { battleId: id });
    return { id };
  }

  function respondBattle(userId, battleId, accept) {
    return withTransaction(db, () => {
      const battle = db.prepare("SELECT * FROM battles WHERE id = ? AND recipient_id = ? AND status = 'pending'").get(battleId, userId);
      if (!battle) throw new Error("Cette invitation de duel n’est plus disponible.");
      const status = accept ? "selecting" : "declined";
      db.prepare("UPDATE battles SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), battleId);
      economy.notify(battle.proposer_id, accept ? "battle_accepted" : "battle_declined",
        accept ? "Votre ami a accepté le duel. Choisissez vos trois cartes." : "Votre invitation de duel a été refusée.", { battleId });
      return { status };
    });
  }

  function cancelBattle(userId, battleId) {
    return withTransaction(db, () => {
      const battle = db.prepare("SELECT * FROM battles WHERE id = ? AND proposer_id = ? AND status = 'pending'").get(battleId, userId);
      if (!battle) throw new Error("Cette invitation ne peut plus être annulée.");
      db.prepare("UPDATE battles SET status = 'cancelled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), battleId);
      const proposer = db.prepare("SELECT username FROM users WHERE id = ?").get(userId)?.username || "Votre ami";
      economy.notify(battle.recipient_id, "battle_cancelled", `${proposer} a annulé son invitation de duel.`, { battleId });
      return { status: "cancelled" };
    });
  }

  function forfeitBattle(userId, battleId) {
    return withTransaction(db, () => {
      const battle = db.prepare(`SELECT * FROM battles WHERE id = ?
        AND (proposer_id = ? OR recipient_id = ?) AND status IN ('selecting', 'active')`)
        .get(battleId, userId, userId);
      if (!battle) throw new Error("Ce duel ne peut plus être quitté.");
      const winnerId = battle.proposer_id === userId ? battle.recipient_id : battle.proposer_id;
      const reward = randomInt(15, 31);
      const proposerPoints = winnerId === battle.proposer_id ? reward : 0;
      const recipientPoints = winnerId === battle.recipient_id ? reward : 0;
      db.prepare(`UPDATE battles SET status = 'completed', current_question_json = NULL, question_started_at = NULL,
        attack_card_json = NULL, attack_selection_started_at = NULL, proposer_points = ?, recipient_points = ?,
        forfeited_by = ?, updated_at = ? WHERE id = ?`)
        .run(proposerPoints, recipientPoints, userId, new Date().toISOString(), battleId);
      db.prepare("UPDATE users SET battle_points = battle_points + ? WHERE id = ?").run(reward, winnerId);
      const quitter = db.prepare("SELECT username FROM users WHERE id = ?").get(userId)?.username || "Votre adversaire";
      economy.notify(winnerId, "battle_finished", `${quitter} a quitté la battle. Vous gagnez le duel et ${reward} points Battle, sans pièces.`, { battleId, winnerId, battleReward: reward, coinReward: 0, forfeited: true });
      economy.notify(userId, "battle_finished", `Vous avez quitté la battle. Votre adversaire gagne ${reward} points Battle, sans pièces.`, { battleId, winnerId, battleReward: reward, coinReward: 0, forfeited: true });
      progression.grantXp(winnerId, XP_BATTLE_WIN);
      return { status: "completed", winnerId, forfeitedBy: userId, reward };
    });
  }

  function setBattleDeck(userId, battleId, assetIds) {
    if (!Array.isArray(assetIds) || assetIds.length !== 3 || new Set(assetIds).size !== 3 || assetIds.some((id) => typeof id !== "string")) {
      throw new Error("Choisissez exactement trois cartes différentes pour le duel.");
    }
    return withTransaction(db, () => {
      const battle = requireBattleParticipant(userId, battleId);
      if (battle.status !== "selecting") throw new Error("La sélection des cartes n’est pas ouverte.");
      const deck = assetIds.map((id) => battleCardSnapshot(id, userId));
      const column = battle.proposer_id === userId ? "proposer_deck_json" : "recipient_deck_json";
      db.prepare(`UPDATE battles SET ${column} = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(deck), new Date().toISOString(), battleId);
      const updated = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      const proposerDeck = JSON.parse(updated.proposer_deck_json);
      const recipientDeck = JSON.parse(updated.recipient_deck_json);
      if (proposerDeck.length === 3 && recipientDeck.length === 3) {
        const hp = {
          [updated.proposer_id]: Math.max(1, Math.ceil(proposerDeck.reduce((sum, card) => sum + (card.defense || 0), 0) / 50)),
          [updated.recipient_id]: Math.max(1, Math.ceil(recipientDeck.reduce((sum, card) => sum + (card.defense || 0), 0) / 50)),
        };
        db.prepare("UPDATE battles SET status = 'active', hit_points_json = ?, attack_selection_started_at = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(hp), Date.now(), new Date().toISOString(), battleId);
        economy.notify(updated.proposer_id, "battle_started", "Les deux decks sont prêts : le duel commence !", { battleId });
        economy.notify(updated.recipient_id, "battle_started", "Les deux decks sont prêts : le duel commence !", { battleId });
      }
      return { status: db.prepare("SELECT status FROM battles WHERE id = ?").get(battleId).status };
    });
  }

  function listBattles(userId) {
    const battles = db.prepare(`SELECT * FROM battles WHERE (proposer_id = ? OR recipient_id = ?)
      ORDER BY CASE WHEN status IN ('pending', 'selecting', 'active') THEN 0 ELSE 1 END, updated_at DESC LIMIT 30`)
      .all(userId, userId).map((battle) => publicBattle(prepareBattleQuestion(battle), userId));
    return { battles, serverNow: Date.now() };
  }

  function answerBattle(userId, battleId, questionId, answerIndex) {
    if (!Number.isInteger(answerIndex) || answerIndex < -1 || answerIndex > 3) throw new Error("Choisissez une réponse valide.");
    if (typeof questionId !== "string") throw new Error("Cette question n’est plus active.");
    return withTransaction(db, () => {
      let battle = requireBattleParticipant(userId, battleId);
      if (battle.status !== "active") throw new Error("Ce duel n’attend pas de réponse.");
      const questionBeforeCheck = battle.current_question_json ? JSON.parse(battle.current_question_json) : null;
      const previousLogLength = JSON.parse(battle.log_json).length;
      battle = prepareBattleQuestion(battle);
      if (battle.status !== "active") return { battle: publicBattle(battle, userId), timedOut: true };
      const question = JSON.parse(battle.current_question_json);
      if (questionBeforeCheck?.id === questionId && question.id !== questionId) {
        const timedOutEntry = JSON.parse(battle.log_json)[previousLogLength];
        return {
          battle: publicBattle(battle, userId),
          timedOut: true,
          correct: false,
          damage: timedOutEntry?.damage || 0,
          answerReveal: timedOutEntry && !timedOutEntry.skipped ? {
            questionId: timedOutEntry.questionId,
            selectedIndex: null,
            correctIndex: questionBeforeCheck.correctIndex,
            options: questionBeforeCheck.options,
            damage: timedOutEntry.damage,
            timedOut: true,
            defenderId: timedOutEntry.defender,
          } : null,
          skipped: Boolean(timedOutEntry?.skipped),
        };
      }
      if (question.id !== questionId) throw new Error("Cette question n’est plus active.");
      if (answerIndex === -1 && !question.unavailable) throw new Error("Choisissez une réponse valide.");
      if (answerIndex >= question.options.length) throw new Error("Choisissez une réponse valide.");
      const defenderId = battle.turn_index % 2 === 0 ? battle.recipient_id : battle.proposer_id;
      if (userId !== defenderId) throw new Error("C’est au joueur adverse de répondre à cette question.");
      if (Date.now() >= battle.question_started_at + BATTLE_QUESTION_MS) {
        const result = recordBattleAnswer(battle, -1, true);
        return {
          battle: publicBattle(prepareBattleQuestion(db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId)), userId),
          timedOut: true,
          ...result,
        };
      }
      const result = recordBattleAnswer(battle, answerIndex);
      battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      return { battle: publicBattle(prepareBattleQuestion(battle), userId), timedOut: false, ...result };
    });
  }

  function selectBattleAttackCard(userId, battleId, assetId) {
    if (typeof assetId !== "string") throw new Error("Choisissez une carte d’attaque valide.");
    return withTransaction(db, () => {
      let battle = requireBattleParticipant(userId, battleId);
      if (battle.status !== "active" || battle.current_question_json) throw new Error("La sélection de carte d’attaque n’est pas ouverte.");
      battle = prepareBattleQuestion(battle);
      if (battle.status !== "active" || battle.current_question_json) throw new Error("Le délai de sélection est terminé.");
      const attackerId = battle.turn_index % 2 === 0 ? battle.proposer_id : battle.recipient_id;
      if (userId !== attackerId) throw new Error("C’est à l’autre joueur de choisir sa carte d’attaque.");
      if (battle.attack_card_json) throw new Error("La carte de ce tour a déjà été choisie.");
      const deck = JSON.parse(userId === battle.proposer_id ? battle.proposer_deck_json : battle.recipient_deck_json);
      const attackCard = deck.find((card) => card.assetId === assetId);
      if (!attackCard) throw new Error("Choisissez une carte de votre deck.");
      db.prepare("UPDATE battles SET attack_card_json = ?, updated_at = ? WHERE id = ? AND attack_card_json IS NULL")
        .run(JSON.stringify(attackCard), new Date().toISOString(), battleId);
      battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      // Fire-and-forget: this begins immediately while the client plays its "carte
      // sélectionnée · préparation des questions" animation, and the next poll (~1.5s later)
      // picks up the live extract if it finished in time.
      kickOffLiveExtract(battleId, battle.turn_index, attackCard);
      return { battle: publicBattle(battle, userId) };
    });
  }

  function settleActiveBattles() {
    const now = Date.now();
    const activeIds = db.prepare(`SELECT id FROM battles
      WHERE status = 'active' AND (
        (current_question_json IS NOT NULL AND (question_started_at IS NULL OR question_started_at <= ?))
        OR (current_question_json IS NULL AND (
          attack_card_json IS NOT NULL OR attack_selection_started_at IS NULL OR attack_selection_started_at <= ?
        ))
      )`).all(now - BATTLE_QUESTION_MS, now - BATTLE_ATTACK_SELECTION_MS);
    for (const { id } of activeIds) {
      withTransaction(db, () => prepareBattleQuestion(db.prepare("SELECT * FROM battles WHERE id = ?").get(id)));
    }
  }

  return {
    addFriend, answerBattle, cancelBattle, cancelTrade, createBattle, createTrade, forfeitBattle, friendCards, friendLeaderboard,
    listDirectMessages, sendDirectMessage,
    friendProfile, listBattles, listFriends, listNotifications, listTrades, markAllNotificationsRead, markNotificationRead, respondBattle,
    respondFriend, respondTrade, selectBattleAttackCard, setBattleDeck, setTradeReady, settleActiveBattles, updateTradeItems,
  };
}
