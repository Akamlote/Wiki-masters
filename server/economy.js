import { randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { getAuctionTerms } from "../src/auction-policy.js";

const MAX_AUCTION_DURATION_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const MAX_BID = 1_000_000;
const MAX_ACTIVE_AUCTIONS = 5;

export function createEconomy(db) {
  function notify(userId, kind, message, data = {}) {
    db.prepare(
      "INSERT INTO notifications (id, user_id, kind, message, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(randomUUID(), userId, kind, message, JSON.stringify(data), new Date().toISOString());
  }

  function settleExpiredAuctions(now = Date.now()) {
    const auctions = db.prepare(`
      SELECT a.*, u.username AS seller_name
      FROM auctions a JOIN users u ON u.id = a.seller_id
      WHERE a.status = 'open' AND a.ends_at <= ?
    `).all(now);
    for (const auction of auctions) {
      withTransaction(db, () => {
        const live = db.prepare("SELECT * FROM auctions WHERE id = ? AND status = 'open' AND ends_at <= ?").get(auction.id, now);
        if (!live) return;
        if (live.high_bidder_id) {
          db.prepare("UPDATE cards SET owner_id = ?, state = 'owned', lock_id = NULL WHERE asset_id = ? AND state = 'auction' AND lock_id = ?")
            .run(live.high_bidder_id, live.asset_id, live.id);
          db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(live.current_bid, live.seller_id);
          db.prepare("UPDATE auctions SET status = 'sold' WHERE id = ?").run(live.id);
          notify(live.seller_id, "auction_sold", `Votre carte a été vendue pour ${live.current_bid} pièce${live.current_bid > 1 ? "s" : ""}.`, { auctionId: live.id });
          notify(live.high_bidder_id, "auction_won", "Vous avez remporté une enchère. La carte est dans votre collection.", { auctionId: live.id });
        } else {
          db.prepare("UPDATE cards SET state = 'owned', lock_id = NULL WHERE asset_id = ? AND state = 'auction' AND lock_id = ?")
            .run(live.asset_id, live.id);
          db.prepare("UPDATE auctions SET status = 'expired' WHERE id = ?").run(live.id);
        }
      });
    }
  }

  function listAuctions(userId) {
    settleExpiredAuctions();
    return db.prepare(`
      SELECT a.id, a.seller_id, a.asset_id, a.start_price, a.current_bid, a.high_bidder_id, a.ends_at, a.created_at,
        seller.username AS seller_name, c.card_json,
        CASE WHEN a.high_bidder_id = ? THEN 1 ELSE 0 END AS is_leading
      FROM auctions a
      JOIN users seller ON seller.id = a.seller_id
      JOIN cards c ON c.asset_id = a.asset_id
      WHERE a.status = 'open'
      ORDER BY a.ends_at ASC
    `).all(userId).map((item) => ({
      id: item.id,
      seller: item.seller_name,
      card: JSON.parse(item.card_json),
      startPrice: item.start_price,
      currentBid: item.current_bid,
      endsAt: item.ends_at,
      createdAt: item.created_at,
      isMine: item.seller_id === userId,
      isLeading: Boolean(item.is_leading),
      bidHistory: db.prepare(`
        SELECT u.username, b.amount, b.created_at AS createdAt
        FROM auction_bids b
        JOIN users u ON u.id = b.bidder_id
        WHERE b.auction_id = ?
        ORDER BY b.id DESC
        LIMIT 50
      `).all(item.id),
    }));
  }

  function createAuction(userId, cardId, startPrice, durationHours) {
    if (!Number.isSafeInteger(durationHours) || durationHours < 1 || durationHours > MAX_AUCTION_DURATION_HOURS) {
      if (durationHours !== undefined) throw new Error("La durée de l’enchère doit être un nombre entier entre 1 et 24 heures.");
    }
    return withTransaction(db, () => {
      const activeCount = db.prepare("SELECT COUNT(*) AS count FROM auctions WHERE seller_id = ? AND status = 'open'").get(userId).count;
      if (activeCount >= MAX_ACTIVE_AUCTIONS) throw new Error(`Vous avez atteint la limite de ${MAX_ACTIVE_AUCTIONS} enchères actives.`);
      const card = db.prepare("SELECT card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'").get(cardId, userId);
      if (!card) throw new Error("Cette carte n’est pas disponible dans votre collection.");
      const cardData = JSON.parse(card.card_json);
      const terms = getAuctionTerms(cardData.rarity);
      const price = startPrice === undefined ? terms.startPrice : startPrice;
      const duration = durationHours === undefined ? terms.durationHours : durationHours;
      if (!Number.isSafeInteger(price) || price < terms.startPrice || price > MAX_BID) {
        throw new Error(`Le prix de départ minimum pour cette rareté est de ${terms.startPrice} pièces.`);
      }
      if (!Number.isSafeInteger(duration) || duration < 1 || duration > MAX_AUCTION_DURATION_HOURS) {
        throw new Error("La durée de l’enchère doit être un nombre entier entre 1 et 24 heures.");
      }
      const createdAt = new Date().toISOString();
      const id = randomUUID();
      const endsAt = Date.now() + duration * HOUR_MS;
      db.prepare("INSERT INTO auctions (id, seller_id, asset_id, start_price, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, userId, cardId, price, endsAt, createdAt);
      db.prepare("UPDATE cards SET state = 'auction', lock_id = ? WHERE asset_id = ?").run(id, cardId);
      return { id, endsAt, createdAt, startPrice: price, durationHours: duration };
    });
  }

  function placeBid(userId, auctionId, amount) {
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BID) {
      throw new Error("Votre mise doit être un nombre entier valide.");
    }
    settleExpiredAuctions();
    return withTransaction(db, () => {
      const auction = db.prepare("SELECT * FROM auctions WHERE id = ? AND status = 'open'").get(auctionId);
      if (!auction) throw new Error("Cette enchère n’est plus disponible.");
      if (auction.ends_at <= Date.now()) throw new Error("Cette enchère est terminée.");
      if (auction.seller_id === userId) throw new Error("Vous ne pouvez pas miser sur votre propre carte.");
      const minimum = auction.current_bid ? auction.current_bid + 1 : auction.start_price;
      if (amount < minimum) throw new Error(`La mise minimale est de ${minimum} pièce${minimum > 1 ? "s" : ""}.`);
      const bidder = db.prepare("SELECT coins FROM users WHERE id = ?").get(userId);
      const sameLeader = auction.high_bidder_id === userId;
      const requiredCoins = sameLeader ? amount - auction.current_bid : amount;
      if (bidder.coins < requiredCoins) throw new Error("Vous n’avez pas assez de pièces pour cette mise.");
      if (auction.high_bidder_id && !sameLeader) {
        db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(auction.current_bid, auction.high_bidder_id);
        notify(auction.high_bidder_id, "outbid", `Votre mise a été dépassée. ${auction.current_bid} pièce${auction.current_bid > 1 ? "s ont été remboursées" : " a été remboursée"}.`, { auctionId });
      }
      db.prepare("UPDATE users SET coins = coins - ? WHERE id = ?").run(requiredCoins, userId);
      db.prepare("UPDATE auctions SET current_bid = ?, high_bidder_id = ? WHERE id = ?").run(amount, userId, auctionId);
      db.prepare("INSERT INTO auction_bids (auction_id, bidder_id, amount, created_at) VALUES (?, ?, ?, ?)")
        .run(auctionId, userId, amount, new Date().toISOString());
      return { currentBid: amount, coins: bidder.coins - requiredCoins };
    });
  }

  function cancelAuction(userId, auctionId) {
    void userId;
    void auctionId;
    throw new Error("Une enchère publiée ne peut pas être retirée. Elle se terminera automatiquement à la fin du compte à rebours.");
  }

  function sellCard(userId, cardId) {
    return sellCards(userId, [cardId]);
  }

  function sellCards(userId, cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length < 1 || cardIds.length > 100
      || cardIds.some((id) => typeof id !== "string") || new Set(cardIds).size !== cardIds.length) {
      throw new Error("Sélectionnez entre 1 et 100 cartes différentes à vendre.");
    }
    return withTransaction(db, () => {
      const available = new Set(db.prepare(`
        SELECT asset_id FROM cards WHERE owner_id = ? AND state = 'owned'
      `).all(userId).map((row) => row.asset_id));
      if (cardIds.some((id) => !available.has(id))) throw new Error("Une carte sélectionnée n’est plus disponible à la vente.");
      const remove = db.prepare("DELETE FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'");
      cardIds.forEach((id) => {
        if (!remove.run(id, userId).changes) throw new Error("Une carte sélectionnée vient d’être utilisée ailleurs.");
      });
      db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(cardIds.length, userId);
      notify(userId, "cards_sold", `${cardIds.length} carte${cardIds.length > 1 ? "s" : ""} vendue${cardIds.length > 1 ? "s" : ""} : +${cardIds.length} pièce${cardIds.length > 1 ? "s" : ""}.`, { cardIds });
      return { coins: db.prepare("SELECT coins FROM users WHERE id = ?").get(userId).coins, soldCount: cardIds.length };
    });
  }

  return { cancelAuction, createAuction, listAuctions, notify, placeBid, sellCard, sellCards, settleExpiredAuctions };
}
