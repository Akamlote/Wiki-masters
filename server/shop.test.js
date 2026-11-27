import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "./db.js";
import { createShop } from "./shop.js";
import { COIN_PACKS, BATTLE_PASS, totalCoinsForPack } from "../src/shop-config.js";

async function fixture({ loadStripe } = {}) {
  const db = await openDatabase(":memory:");
  const user = await db.get(`
    INSERT INTO users (email, username, password_salt, password_hash, created_at, coins)
    VALUES (?, ?, 'salt', 'hash', ?, 0)
    RETURNING *
  `, "buyer@example.test", "buyer", new Date().toISOString());
  const shop = createShop(db, loadStripe ? { loadStripe } : undefined);
  return { db, user, shop };
}

function fakeStripe({ sessions = new Map() } = {}) {
  let counter = 0;
  return {
    sessions,
    client: {
      checkout: {
        sessions: {
          create: async (params) => {
            counter += 1;
            const id = `cs_test_${counter}`;
            const session = { id, url: `https://stripe.test/checkout/${id}`, payment_status: "unpaid", metadata: params.metadata };
            sessions.set(id, session);
            return session;
          },
          retrieve: async (id) => {
            const session = sessions.get(id);
            if (!session) throw new Error("No such session");
            return session;
          },
        },
      },
    },
  };
}

test("shop catalog exposes coin packs, battle pass, and stripe configuration state", async () => {
  const { user, shop } = await fixture({ loadStripe: async () => null });
  const catalog = shop.catalog(user);
  assert.equal(catalog.coinPacks, COIN_PACKS);
  assert.equal(catalog.battlePass, BATTLE_PASS);
  assert.equal(catalog.battlePassActive, false);
  assert.equal(catalog.stripeConfigured, false);
});

test("checkout fails clearly without faking success when Stripe is not configured", async () => {
  const { user, shop } = await fixture({ loadStripe: async () => null });
  await assert.rejects(
    () => shop.createCheckoutSession(user, "http://localhost:5173", "coins", "starter"),
    (error) => {
      assert.equal(error.status, 503);
      assert.match(error.message, /STRIPE_SECRET_KEY/);
      return true;
    },
  );
});

test("checkout rejects unknown items", async () => {
  const stripe = fakeStripe();
  const { user, shop } = await fixture({ loadStripe: async () => stripe.client });
  await assert.rejects(
    () => shop.createCheckoutSession(user, "http://localhost:5173", "coins", "does-not-exist"),
    (error) => {
      assert.equal(error.status, 400);
      return true;
    },
  );
});

test("coin pack purchase credits coins only after Stripe confirms payment", async () => {
  const stripe = fakeStripe();
  const { db, user, shop } = await fixture({ loadStripe: async () => stripe.client });
  const pack = COIN_PACKS[0];
  const { url } = await shop.createCheckoutSession(user, "http://localhost:5173", "coins", pack.id);
  const sessionId = url.split("/").pop();

  // Payment not confirmed yet: verifying must not credit any coins.
  await assert.rejects(() => shop.verifyCheckout(user, sessionId), (error) => {
    assert.equal(error.status, 402);
    return true;
  });
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", user.id)).coins, 0);

  stripe.sessions.get(sessionId).payment_status = "paid";
  const result = await shop.verifyCheckout(user, sessionId);
  assert.equal(result.alreadyProcessed, false);
  assert.equal(result.coinsAwarded, totalCoinsForPack(pack));
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", user.id)).coins, totalCoinsForPack(pack));

  // Verifying again is idempotent and does not double-credit coins.
  const second = await shop.verifyCheckout(user, sessionId);
  assert.equal(second.alreadyProcessed, true);
  assert.equal((await db.get("SELECT coins FROM users WHERE id = ?", user.id)).coins, totalCoinsForPack(pack));
});

test("battle pass purchase activates the flag exactly once and blocks repurchasing", async () => {
  const stripe = fakeStripe();
  const { db, user, shop } = await fixture({ loadStripe: async () => stripe.client });
  const { url } = await shop.createCheckoutSession(user, "http://localhost:5173", "battlepass", BATTLE_PASS.id);
  const sessionId = url.split("/").pop();
  stripe.sessions.get(sessionId).payment_status = "paid";
  await shop.verifyCheckout(user, sessionId);
  assert.equal((await db.get("SELECT battle_pass_active FROM users WHERE id = ?", user.id)).battle_pass_active, 1);

  const freshUser = await db.get("SELECT * FROM users WHERE id = ?", user.id);
  await assert.rejects(
    () => shop.createCheckoutSession(freshUser, "http://localhost:5173", "battlepass", BATTLE_PASS.id),
    (error) => {
      assert.equal(error.status, 409);
      return true;
    },
  );
});

test("verify refuses a session that does not belong to the requesting user", async () => {
  const stripe = fakeStripe();
  const { db, user, shop } = await fixture({ loadStripe: async () => stripe.client });
  const other = await db.get("INSERT INTO users (email, username, password_salt, password_hash, created_at, coins) VALUES (?, ?, 'salt', 'hash', ?, 0) RETURNING *",
    "other@example.test", "other", new Date().toISOString());
  const { url } = await shop.createCheckoutSession(user, "http://localhost:5173", "coins", COIN_PACKS[0].id);
  const sessionId = url.split("/").pop();
  stripe.sessions.get(sessionId).payment_status = "paid";
  await assert.rejects(() => shop.verifyCheckout(other, sessionId), (error) => {
    assert.equal(error.status, 404);
    return true;
  });
});

test("pending purchases are listed for reconciliation and cleared once paid", async () => {
  const stripe = fakeStripe();
  const { user, shop } = await fixture({ loadStripe: async () => stripe.client });
  const { url } = await shop.createCheckoutSession(user, "http://localhost:5173", "coins", COIN_PACKS[0].id);
  const sessionId = url.split("/").pop();
  assert.equal((await shop.listPendingPurchases(user)).length, 1);
  stripe.sessions.get(sessionId).payment_status = "paid";
  await shop.verifyCheckout(user, sessionId);
  assert.equal((await shop.listPendingPurchases(user)).length, 0);
});
