import { randomUUID } from "node:crypto";
import { withTransaction } from "./db.js";
import { HttpError } from "./http-error.js";
import { COIN_PACKS, BATTLE_PASS, totalCoinsForPack } from "../src/shop-config.js";

const COIN_PACKS_BY_ID = Object.fromEntries(COIN_PACKS.map((pack) => [pack.id, pack]));

// The default Stripe loader is lazy and injectable so tests can supply a fake client without
// ever touching the real Stripe network or requiring a key to be configured.
async function defaultLoadStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const { default: Stripe } = await import("stripe");
  return new Stripe(key);
}

function resolveItem(kind, itemId) {
  if (kind === "coins") {
    const pack = COIN_PACKS_BY_ID[itemId];
    if (!pack) throw new HttpError(400, "Cette offre de pièces n’existe pas.");
    return { priceCents: pack.priceCents, coinsAwarded: totalCoinsForPack(pack), name: pack.label, description: pack.tagline };
  }
  if (kind === "battlepass") {
    if (itemId !== BATTLE_PASS.id) throw new HttpError(400, "Cette offre n’existe pas.");
    return { priceCents: BATTLE_PASS.priceCents, coinsAwarded: 0, name: BATTLE_PASS.label, description: BATTLE_PASS.tagline };
  }
  throw new HttpError(400, "Type d’achat de la boutique invalide.");
}

export function createShop(db, { loadStripe = defaultLoadStripe } = {}) {
  let stripeClientPromise = null;
  function stripeClient() {
    if (!stripeClientPromise) stripeClientPromise = Promise.resolve(loadStripe());
    return stripeClientPromise;
  }

  function catalog(user) {
    return {
      coinPacks: COIN_PACKS,
      battlePass: BATTLE_PASS,
      battlePassActive: !!user?.battle_pass_active,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
    };
  }

  function listPendingPurchases(user) {
    return db.prepare(`
      SELECT stripe_session_id AS sessionId, kind, item_id AS itemId, created_at AS createdAt
      FROM shop_purchases WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 5
    `).all(user.id);
  }

  async function createCheckoutSession(user, origin, kind, itemId) {
    if (kind === "battlepass" && user.battle_pass_active) {
      throw new HttpError(409, "Le pass de combat est déjà actif sur ce compte.");
    }
    if (typeof origin !== "string" || !/^https?:\/\//.test(origin)) {
      throw new HttpError(400, "Origine de demande invalide pour la boutique.");
    }
    const item = resolveItem(kind, itemId);
    const stripe = await stripeClient();
    if (!stripe) {
      throw new HttpError(
        503,
        "La boutique n’est pas configurée sur ce serveur : ajoutez STRIPE_SECRET_KEY dans un fichier .env à la racine du projet puis relancez le serveur (voir le README).",
      );
    }
    const purchaseId = randomUUID();
    let session;
    try {
      session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        line_items: [{
          price_data: {
            currency: "eur",
            product_data: { name: item.name, description: item.description },
            unit_amount: item.priceCents,
          },
          quantity: 1,
        }],
        success_url: `${origin}/?shop=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/?shop=cancel`,
        client_reference_id: String(user.id),
        metadata: { purchaseId, userId: String(user.id), kind, itemId },
      });
    } catch (error) {
      throw new HttpError(502, `Stripe n’a pas pu créer la session de paiement de la boutique : ${error.message}`);
    }
    db.prepare(`
      INSERT INTO shop_purchases (id, user_id, kind, item_id, stripe_session_id, amount_cents, currency, coins_awarded, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'eur', ?, 'pending', ?)
    `).run(purchaseId, user.id, kind, itemId, session.id, item.priceCents, item.coinsAwarded, new Date().toISOString());
    return { url: session.url };
  }

  async function verifyCheckout(user, sessionId) {
    if (typeof sessionId !== "string" || !sessionId) throw new HttpError(400, "Identifiant de session de paiement de la boutique manquant.");
    const purchase = db.prepare("SELECT * FROM shop_purchases WHERE stripe_session_id = ? AND user_id = ?").get(sessionId, user.id);
    if (!purchase) throw new HttpError(404, "Cet achat de la boutique n’a pas été trouvé pour ce compte.");
    if (purchase.status === "paid") {
      return { alreadyProcessed: true, kind: purchase.kind, coinsAwarded: purchase.coins_awarded };
    }
    const stripe = await stripeClient();
    if (!stripe) {
      throw new HttpError(503, "La boutique n’est pas configurée sur ce serveur : ajoutez STRIPE_SECRET_KEY dans un fichier .env à la racine du projet.");
    }
    let session;
    try {
      session = await stripe.checkout.sessions.retrieve(sessionId);
    } catch (error) {
      throw new HttpError(502, `Stripe n’a pas pu confirmer ce paiement de la boutique : ${error.message}`);
    }
    if (session.payment_status !== "paid") {
      throw new HttpError(402, "Le paiement de la boutique n’a pas encore été confirmé par Stripe. Si le montant a été prélevé, patientez puis réessayez.");
    }
    withTransaction(db, () => {
      const live = db.prepare("SELECT * FROM shop_purchases WHERE id = ? AND status = 'pending'").get(purchase.id);
      if (!live) return;
      if (live.kind === "coins") {
        db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(live.coins_awarded, user.id);
      } else if (live.kind === "battlepass") {
        db.prepare("UPDATE users SET battle_pass_active = 1 WHERE id = ?").run(user.id);
      }
      db.prepare("UPDATE shop_purchases SET status = 'paid', completed_at = ? WHERE id = ?").run(new Date().toISOString(), live.id);
    });
    return { alreadyProcessed: false, kind: purchase.kind, coinsAwarded: purchase.coins_awarded };
  }

  return { catalog, listPendingPurchases, createCheckoutSession, verifyCheckout };
}
