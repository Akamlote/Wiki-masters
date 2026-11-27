import { randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { getAuctionTerms } from "../src/auction-policy.js";

const MAX_AUCTION_DURATION_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const MAX_BID = 1_000_000;
const MAX_ACTIVE_AUCTIONS = 5;

export function createEconomy(db) {
  async function notify(userId, kind, message, data = {}) {
    await db.run(
      "INSERT INTO notifications (id, user_id, kind, message, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      randomUUID(), userId, kind, message, JSON.stringify(data), new Date().toISOString(),
    );
  }

  async function settleExpiredAuctions(now = Date.now()) {
    const auctions = await db.all("SELECT id FROM auctions WHERE status = 'open' AND ends_at <= ?", now);
    for (const auction of auctions) {
      await withTransaction(db, async () => {
        const live = await db.get("SELECT * FROM auctions WHERE id = ? AND status = 'open' AND ends_at <= ?", auction.id, now);
        if (!live) return;
        if (live.high_bidder_id) {
          await db.run("UPDATE cards SET owner_id = ?, state = 'owned', lock_id = NULL WHERE asset_id = ? AND state = 'auction' AND lock_id = ?",
            live.high_bidder_id, live.asset_id, live.id);
          await db.run("UPDATE users SET coins = coins + ? WHERE id = ?", live.current_bid, live.seller_id);
          await db.run("UPDATE auctions SET status = 'sold' WHERE id = ?", live.id);
          await notify(live.seller_id, "auction_sold", `Votre carte a été vendue pour ${live.current_bid} pièce${live.current_bid > 1 ? "s" : ""}.`, { auctionId: live.id });
          await notify(live.high_bidder_id, "auction_won", "Vous avez remporté une enchère. La carte est dans votre collection.", { auctionId: live.id });
        } else {
          await db.run("UPDATE cards SET state = 'owned', lock_id = NULL WHERE asset_id = ? AND state = 'auction' AND lock_id = ?",
            live.asset_id, live.id);
          await db.run("UPDATE auctions SET status = 'expired' WHERE id = ?", live.id);
        }
      });
    }
  }

  async function listAuctions(userId) {
    await settleExpiredAuctions();
    const auctions = await db.all(`
      SELECT a.id, a.seller_id, a.asset_id, a.start_price, a.current_bid, a.high_bidder_id, a.ends_at, a.created_at,
        seller.username AS seller_name, c.card_json,
        CASE WHEN a.high_bidder_id = ? THEN 1 ELSE 0 END AS is_leading
      FROM auctions a
      JOIN users seller ON seller.id = a.seller_id
      JOIN cards c ON c.asset_id = a.asset_id
      WHERE a.status = 'open'
      ORDER BY a.ends_at ASC
    `, userId);
    // One query for every bid history instead of one per auction (the database may be remote).
    const bids = auctions.length ? await db.all(`
      SELECT auction_id, username, amount, "createdAt" FROM (
        SELECT b.auction_id, u.username, b.amount, b.created_at AS "createdAt",
          ROW_NUMBER() OVER (PARTITION BY b.auction_id ORDER BY b.id DESC) AS position
        FROM auction_bids b
        JOIN users u ON u.id = b.bidder_id
        WHERE b.auction_id = ANY(?)
      ) ranked
      WHERE position <= 50
      ORDER BY auction_id, position
    `, auctions.map((item) => item.id)) : [];
    const bidsByAuction = new Map();
    for (const { auction_id: auctionId, ...bid } of bids) {
      if (!bidsByAuction.has(auctionId)) bidsByAuction.set(auctionId, []);
      bidsByAuction.get(auctionId).push(bid);
    }
    return auctions.map((item) => ({
      id: item.id,
      seller: item.seller_name,
      card: JSON.parse(item.card_json),
      startPrice: item.start_price,
      currentBid: item.current_bid,
      endsAt: item.ends_at,
      createdAt: item.created_at,
      isMine: item.seller_id === userId,
      isLeading: Boolean(item.is_leading),
      bidHistory: bidsByAuction.get(item.id) || [],
    }));
  }

  async function createAuction(userId, cardId, startPrice, durationHours) {
    if (!Number.isSafeInteger(durationHours) || durationHours < 1 || durationHours > MAX_AUCTION_DURATION_HOURS) {
      if (durationHours !== undefined) throw new Error("La durée de l’enchère doit être un nombre entier entre 1 et 24 heures.");
    }
    return withTransaction(db, async () => {
      const { count: activeCount } = await db.get("SELECT COUNT(*) AS count FROM auctions WHERE seller_id = ? AND status = 'open'", userId);
      if (activeCount >= MAX_ACTIVE_AUCTIONS) throw new Error(`Vous avez atteint la limite de ${MAX_ACTIVE_AUCTIONS} enchères actives.`);
      const card = await db.get("SELECT card_json FROM cards WHERE asset_id = ? AND owner_id = ? AND state = 'owned'", cardId, userId);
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
      await db.run("INSERT INTO auctions (id, seller_id, asset_id, start_price, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        id, userId, cardId, price, endsAt, createdAt);
      await db.run("UPDATE cards SET state = 'auction', lock_id = ? WHERE asset_id = ?", id, cardId);
      return { id, endsAt, createdAt, startPrice: price, durationHours: duration };
    });
  }

  async function placeBid(userId, auctionId, amount) {
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_BID) {
      throw new Error("Votre mise doit être un nombre entier valide.");
    }
    await settleExpiredAuctions();
    return withTransaction(db, async () => {
      const auction = await db.get("SELECT * FROM auctions WHERE id = ? AND status = 'open'", auctionId);
      if (!auction) throw new Error("Cette enchère n’est plus disponible.");
      if (auction.ends_at <= Date.now()) throw new Error("Cette enchère est terminée.");
      if (auction.seller_id === userId) throw new Error("Vous ne pouvez pas miser sur votre propre carte.");
      const minimum = auction.current_bid ? auction.current_bid + 1 : auction.start_price;
      if (amount < minimum) throw new Error(`La mise minimale est de ${minimum} pièce${minimum > 1 ? "s" : ""}.`);
      const bidder = await db.get("SELECT coins FROM users WHERE id = ?", userId);
      const sameLeader = auction.high_bidder_id === userId;
      const requiredCoins = sameLeader ? amount - auction.current_bid : amount;
      if (bidder.coins < requiredCoins) throw new Error("Vous n’avez pas assez de pièces pour cette mise.");
      if (auction.high_bidder_id && !sameLeader) {
        await db.run("UPDATE users SET coins = coins + ? WHERE id = ?", auction.current_bid, auction.high_bidder_id);
        await notify(auction.high_bidder_id, "outbid", `Votre mise a été dépassée. ${auction.current_bid} pièce${auction.current_bid > 1 ? "s ont été remboursées" : " a été remboursée"}.`, { auctionId });
      }
      await db.run("UPDATE users SET coins = coins - ? WHERE id = ?", requiredCoins, userId);
      await db.run("UPDATE auctions SET current_bid = ?, high_bidder_id = ? WHERE id = ?", amount, userId, auctionId);
      await db.run("INSERT INTO auction_bids (auction_id, bidder_id, amount, created_at) VALUES (?, ?, ?, ?)",
        auctionId, userId, amount, new Date().toISOString());
      return { currentBid: amount, coins: bidder.coins - requiredCoins };
    });
  }

  async function cancelAuction(userId, auctionId) {
    void userId;
    void auctionId;
    throw new Error("Une enchère publiée ne peut pas être retirée. Elle se terminera automatiquement à la fin du compte à rebours.");
  }

  function sellCard(userId, cardId) {
    return sellCards(userId, [cardId]);
  }

  async function sellCards(userId, cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length < 1 || cardIds.length > 100
      || cardIds.some((id) => typeof id !== "string") || new Set(cardIds).size !== cardIds.length) {
      throw new Error("Sélectionnez entre 1 et 100 cartes différentes à vendre.");
    }
    return withTransaction(db, async () => {
      const available = new Set((await db.all(`
        SELECT asset_id FROM cards WHERE owner_id = ? AND state = 'owned'
      `, userId)).map((row) => row.asset_id));
      if (cardIds.some((id) => !available.has(id))) throw new Error("Une carte sélectionnée n’est plus disponible à la vente.");
      const removed = await db.run("DELETE FROM cards WHERE asset_id = ANY(?) AND owner_id = ? AND state = 'owned'", cardIds, userId);
      if (removed.changes !== cardIds.length) throw new Error("Une carte sélectionnée vient d’être utilisée ailleurs.");
      await db.run("UPDATE users SET coins = coins + ? WHERE id = ?", cardIds.length, userId);
      await notify(userId, "cards_sold", `${cardIds.length} carte${cardIds.length > 1 ? "s" : ""} vendue${cardIds.length > 1 ? "s" : ""} : +${cardIds.length} pièce${cardIds.length > 1 ? "s" : ""}.`, { cardIds });
      const { coins } = await db.get("SELECT coins FROM users WHERE id = ?", userId);
      return { coins, soldCount: cardIds.length };
    });
  }

  return { cancelAuction, createAuction, listAuctions, notify, placeBid, sellCard, sellCards, settleExpiredAuctions };
}
