import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { createApiHandler } from "./app.js";
import { openDatabase } from "./db.js";

function addCard(db, ownerId, title) {
  const assetId = randomUUID();
  const card = {
    id: `enwiki:${title.replaceAll(" ", "_")}`,
    title,
    articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
    extract: `${title} is the subject of a documented encyclopedia article with a distinctive historical introduction. The article describes how ${title} developed through several major events and discoveries. Its sources explain the lasting influence of ${title} across different fields.`,
    rarity: "rare",
    attack: 2000,
    defense: 10000,
    power: 12000,
  };
  db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)")
    .run(assetId, ownerId, JSON.stringify(card), new Date().toISOString());
  return assetId;
}

function updateCardExtract(db, assetId, extract) {
  const row = db.prepare("SELECT card_json FROM cards WHERE asset_id = ?").get(assetId);
  const card = JSON.parse(row.card_json);
  card.extract = extract;
  db.prepare("UPDATE cards SET card_json = ? WHERE asset_id = ?").run(JSON.stringify(card), assetId);
}

test("authenticated API supports wallet auctions, friends, secure trades, and logout", async (t) => {
  const db = openDatabase(":memory:");
  const handleApi = createApiHandler(db);
  const server = createServer((req, res) => handleApi(req, res));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  // Battle question generation fetches a richer live extract from Wikipedia. Stub the global
  // fetch so that call resolves instantly with canned content instead of hitting the real
  // network, while leaving requests to this test's own local server untouched.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || "";
    if (url.includes("wikipedia.org")) {
      const title = new URL(url).searchParams.get("titles") || "Article";
      return new Response(JSON.stringify({
        query: { pages: { "1": { extract: `${title} a été fondé en 1987 à Lyon. ${title} compte 42 000 habitants. ${title} a porté le nom de Valdor avant 1990. La ville accueille chaque été le festival des Rives. ${title} est située dans la région du Centre. ${title} se distingue par son pont historique.` } } },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return originalFetch(input, init);
  };
  t.after(async () => {
    globalThis.fetch = originalFetch;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const localOrigin = new URL(baseUrl).origin;
  const health = await fetch(`${baseUrl}/health`);
  assert.deepEqual(await health.json(), { ok: true, apiVersion: 2, version2: true });

  async function request(path, { method = "GET", cookie = "", body, origin = localOrigin, clientIp } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(clientIp ? { "CF-Connecting-IP": clientIp } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, payload: await response.json() };
  }

  async function register(email, username, avatarImage) {
    const { response, payload } = await request("/auth/register", {
      method: "POST",
      body: { email, username, password: "local-test-password", ...(avatarImage ? { avatarImage } : {}) },
    });
    assert.equal(response.status, 201);
    return { user: payload.user, cookie: response.headers.get("set-cookie").split(";")[0] };
  }

  const seller = await register("seller@example.test", "seller", "data:image/jpeg;base64,QUJD");
  const bidder = await register("bidder@example.test", "bidder");
  const missingBattleAction = await request(`/battles/${randomUUID()}/unknown`, { cookie: seller.cookie });
  assert.equal(missingBattleAction.response.status, 404);
  assert.match(missingBattleAction.payload.error, /Action Battle inconnue/);
  assert.equal(seller.user.profile.theme, "violet");
  assert.equal(seller.user.profile.avatarImage, "data:image/jpeg;base64,QUJD");
  assert.equal(seller.user.booster.rare.maxCharges, 3);
  assert.equal(seller.user.booster.legendary.maxCharges, 1);
  const themeUpdate = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { theme: "emerald" },
  });
  assert.equal(themeUpdate.response.status, 200);
  assert.equal(themeUpdate.payload.profile.theme, "emerald");
  const profileWithStaleShowcase = {
    ...themeUpdate.payload.profile,
    featuredCardIds: [randomUUID()],
  };
  db.prepare("UPDATE users SET profile_json = ? WHERE id = ?").run(JSON.stringify(profileWithStaleShowcase), seller.user.id);
  const themeUpdateWithStaleShowcase = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { theme: "ruby" },
  });
  assert.equal(themeUpdateWithStaleShowcase.response.status, 200);
  assert.equal(themeUpdateWithStaleShowcase.payload.profile.theme, "ruby");
  assert.deepEqual(themeUpdateWithStaleShowcase.payload.profile.featuredCardIds, []);
  const countryUpdate = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { countryCode: "fr" },
  });
  assert.equal(countryUpdate.response.status, 200);
  assert.equal(countryUpdate.payload.profile.countryCode, "FR");
  const invalidCountry = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { countryCode: "ZZ" },
  });
  assert.equal(invalidCountry.response.status, 400);
  const restoreTheme = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { theme: "emerald" },
  });
  assert.equal(restoreTheme.response.status, 200);
  const invalidTheme = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { theme: "not-a-real-theme" },
  });
  assert.equal(invalidTheme.response.status, 400);
  const profileUpdate = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { displayName: "Seller Prime" },
  });
  assert.equal(profileUpdate.payload.profile.theme, "emerald");
  const photoUpdate = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { avatarImage: "data:image/webp;base64,QUJD" },
  });
  assert.equal(photoUpdate.response.status, 200);
  assert.equal(photoUpdate.payload.profile.avatarImage, "data:image/webp;base64,QUJD");
  const invalidPhoto = await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { avatarImage: "https://example.test/photo.jpg" },
  });
  assert.equal(invalidPhoto.response.status, 400);
  const uncollectedCard = {
    id: "uncollected-article",
    title: "Article awaiting collection",
    rarity: "exotic",
    imageUrl: "https://example.test/uncollected.jpg",
  };
  db.prepare("INSERT INTO packs (id, owner_id, cards_json, created_at) VALUES (?, ?, ?, ?)")
    .run("recent-uncollected-pack", bidder.user.id, JSON.stringify([uncollectedCard]), new Date().toISOString());
  const secureLogin = await request("/auth/login", {
    method: "POST",
    origin: localOrigin.replace("http:", "https:"),
    body: { email: "bidder@example.test", password: "local-test-password" },
  });
  assert.equal(secureLogin.response.status, 200);
  assert.match(secureLogin.response.headers.get("set-cookie"), /;\s*Secure(?:;|$)/);
  const auctionCardId = addCard(db, seller.user.id, "Auction asset");
  const saleCardId = addCard(db, seller.user.id, "Sale asset");
  const recentDrops = await request("/activity/drops", { cookie: bidder.cookie });
  assert.equal(recentDrops.response.status, 200);
  assert.deepEqual(
    recentDrops.payload.drops.map(({ player, title, rarity }) => ({ player, title, rarity })).sort((left, right) => left.title.localeCompare(right.title)),
    [
      { player: "bidder", title: "Article awaiting collection", rarity: "exotic" },
      { player: "seller", title: "Auction asset", rarity: "rare" },
      { player: "seller", title: "Sale asset", rarity: "rare" },
    ],
  );
  assert.equal("email" in recentDrops.payload.drops[0], false);
  db.prepare("DELETE FROM packs WHERE id = ?").run("recent-uncollected-pack");
  db.prepare("UPDATE users SET coins = 100 WHERE id = ?").run(bidder.user.id);

  const listing = await request("/market/auctions", {
    method: "POST",
    cookie: seller.cookie,
    body: { assetId: auctionCardId, startPrice: 10, durationHours: 2 },
  });
  assert.equal(listing.response.status, 201);
  assert.ok(listing.payload.endsAt - Date.now() <= 2 * 60 * 60 * 1000);
  assert.ok(listing.payload.endsAt - Date.now() > 2 * 60 * 60 * 1000 - 1000);
  const bid = await request(`/market/auctions/${listing.payload.id}/bid`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { amount: 10 },
  });
  assert.equal(bid.response.status, 200);
  assert.equal(bid.payload.coins, 90);
  const liveAuctions = await request("/market/auctions", { cookie: seller.cookie });
  assert.equal(liveAuctions.payload.auctions.find((auction) => auction.id === listing.payload.id).currentBid, 10);
  assert.ok(liveAuctions.payload.auctions.find((auction) => auction.id === listing.payload.id).createdAt);
  assert.deepEqual(
    liveAuctions.payload.auctions.find((auction) => auction.id === listing.payload.id).bidHistory.map(({ username, amount }) => ({ username, amount })),
    [{ username: "bidder", amount: 10 }],
  );
  assert.equal("email" in liveAuctions.payload.auctions.find((auction) => auction.id === listing.payload.id).bidHistory[0], false);

  const sale = await request(`/cards/${saleCardId}/sell`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(sale.response.status, 200);
  assert.equal(sale.payload.coins, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM cards WHERE asset_id = ?").get(saleCardId).count, 0);
  const secondSaleCardId = addCard(db, seller.user.id, "Second sale asset");
  const batchSale = await request("/cards/sell", {
    method: "POST",
    cookie: seller.cookie,
    body: { assetIds: [secondSaleCardId] },
  });
  assert.equal(batchSale.response.status, 200);
  assert.equal(batchSale.payload.soldCount, 1);
  assert.equal(batchSale.payload.coins, 2);

  const friendCardId = addCard(db, seller.user.id, "Trade offer asset");
  const extraOfferCardId = addCard(db, seller.user.id, "Second trade offer asset");
  const requestedCardId = addCard(db, bidder.user.id, "Trade requested asset");
  const extraRequestCardId = addCard(db, bidder.user.id, "Second trade requested asset");
  const friendRequest = await request("/friends/requests", {
    method: "POST",
    cookie: seller.cookie,
    body: { username: "bidder" },
  });
  assert.equal(friendRequest.response.status, 201);
  const acceptFriend = await request(`/friends/requests/${friendRequest.payload.id}/accept`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
  });
  assert.equal(acceptFriend.response.status, 200);
  const presence = await request("/presence", { method: "POST", cookie: seller.cookie, body: {} });
  assert.equal(presence.response.status, 200);
  assert.ok(db.prepare("SELECT last_seen_at FROM users WHERE id = ?").get(seller.user.id).last_seen_at);
  const sentMessage = await request(`/friends/${bidder.user.id}/messages`, {
    method: "POST",
    cookie: seller.cookie,
    body: { body: "Salut, on joue ?" },
  });
  assert.equal(sentMessage.response.status, 201);
  const receivedMessages = await request(`/friends/${seller.user.id}/messages`, { cookie: bidder.cookie });
  assert.equal(receivedMessages.response.status, 200);
  assert.equal(receivedMessages.payload.messages[0].body, "Salut, on joue ?");
  assert.equal(receivedMessages.payload.messages[0].isMine, false);
  await request("/profile", {
    method: "POST",
    cookie: seller.cookie,
    body: { featuredCardIds: [friendCardId] },
  });
  const friendProfile = await request(`/friends/${seller.user.id}/profile`, { cookie: bidder.cookie });
  assert.equal(friendProfile.response.status, 200);
  assert.equal(friendProfile.payload.profile.username, "seller");
  assert.equal(friendProfile.payload.profile.displayName, "Seller Prime");
  assert.equal(friendProfile.payload.profile.countryCode, "FR");
  assert.deepEqual(friendProfile.payload.profile.featuredCardIds, [friendCardId]);
  assert.ok(friendProfile.payload.profile.cards.some((card) => card.assetId === friendCardId));
  assert.equal("email" in friendProfile.payload.profile, false);
  assert.equal("lockId" in friendProfile.payload.profile.cards[0], false);

  const trade = await request("/trades", {
    method: "POST",
    cookie: seller.cookie,
    body: { friendId: bidder.user.id, offerCardIds: [], requestCardIds: [] },
  });
  assert.equal(trade.response.status, 201);
  const receivedInvite = await request("/trades", { cookie: bidder.cookie });
  assert.equal(receivedInvite.payload.trades.some((item) => item.id === trade.payload.id && item.isIncoming), true);
  assert.equal(receivedInvite.payload.trades.find((item) => item.id === trade.payload.id).offerCards.length, 0);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(friendCardId).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(requestedCardId).state, "owned");
  const inviteNotifications = await request("/notifications", { cookie: bidder.cookie });
  const tradeOfferNotification = inviteNotifications.payload.notifications.find((item) => item.kind === "trade_offer" && item.data.tradeId === trade.payload.id);
  assert.ok(tradeOfferNotification);
  assert.equal(tradeOfferNotification.actionValid, true);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(friendCardId).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(requestedCardId).state, "owned");
  const acceptedTrade = await request(`/trades/${trade.payload.id}/accept`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
  });
  assert.equal(acceptedTrade.response.status, 200);
  assert.equal(acceptedTrade.payload.status, "negotiating");
  const acceptedTradeNotifications = await request("/notifications", { cookie: bidder.cookie });
  assert.equal(acceptedTradeNotifications.payload.notifications.find((item) => item.id === tradeOfferNotification.id).actionValid, false);
  const openedRoom = await request("/trades", { cookie: bidder.cookie });
  assert.equal(openedRoom.payload.trades[0].isNegotiating, true);
  assert.ok(Number.isFinite(openedRoom.payload.serverNow));
  assert.equal(openedRoom.payload.trades[0].offerCards.length, 0);
  const emptyTradeConfirmation = await request(`/trades/${trade.payload.id}/ready`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { ready: true },
  });
  assert.equal(emptyTradeConfirmation.response.status, 400);
  assert.match(emptyTradeConfirmation.payload.error, /cartes des deux joueurs/i);
  const updatedOffer = await request(`/trades/${trade.payload.id}/items`, {
    method: "POST",
    cookie: seller.cookie,
    body: { assetIds: [friendCardId, extraOfferCardId] },
  });
  assert.equal(updatedOffer.response.status, 200);
  const updatedRequest = await request(`/trades/${trade.payload.id}/items`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { assetIds: [requestedCardId, extraRequestCardId] },
  });
  assert.equal(updatedRequest.response.status, 200);
  const liveTradeRoom = await request("/trades", { cookie: bidder.cookie });
  assert.equal(liveTradeRoom.payload.trades[0].offerCards.length, 2);
  assert.equal(liveTradeRoom.payload.trades[0].requestCards.length, 2);
  const sellerReady = await request(`/trades/${trade.payload.id}/ready`, {
    method: "POST",
    cookie: seller.cookie,
    body: { ready: true },
  });
  assert.equal(sellerReady.response.status, 200);
  assert.ok(sellerReady.payload.serverNow > 0);
  const bidderReady = await request(`/trades/${trade.payload.id}/ready`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { ready: true },
  });
  assert.equal(bidderReady.response.status, 200);
  assert.ok(bidderReady.payload.countdownEndsAt > bidderReady.payload.serverNow);
  assert.ok(bidderReady.payload.countdownEndsAt <= bidderReady.payload.serverNow + 5000);
  db.prepare("UPDATE trades SET countdown_ends_at = 0 WHERE id = ?").run(trade.payload.id);
  await request("/trades", { cookie: seller.cookie });
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(friendCardId).owner_id, bidder.user.id);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(extraOfferCardId).owner_id, bidder.user.id);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(requestedCardId).owner_id, seller.user.id);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(extraRequestCardId).owner_id, seller.user.id);

  const sellerBattleCards = ["Seller Battle One", "Seller Battle Two", "Seller Battle Three"].map((title) => addCard(db, seller.user.id, title));
  const bidderBattleCards = ["Bidder Battle One", "Bidder Battle Two", "Bidder Battle Three"].map((title) => addCard(db, bidder.user.id, title));
  updateCardExtract(db, sellerBattleCards[0], [
    "Seller Battle One est un modèle présenté en 1978.",
    "Seller Battle One a été conçu par Jean Dupont.",
    "Seller Battle One est équipé d'un moteur six cylindres.",
    "Seller Battle One est connu pour son design aérodynamique.",
    "Seller Battle One a participé au rallye des Alpes.",
    "Seller Battle One était anciennement appelé Projet A.",
    "Seller Battle One a accueilli une édition spéciale en 1984.",
    "Seller Battle One se distingue par sa carrosserie légère.",
  ].join(" "));
  const sellerCoinsBeforeBattle = db.prepare("SELECT coins FROM users WHERE id = ?").get(seller.user.id).coins;
  const bidderCoinsBeforeBattle = db.prepare("SELECT coins FROM users WHERE id = ?").get(bidder.user.id).coins;
  const cancellableInvite = await request("/battles", {
    method: "POST",
    cookie: seller.cookie,
    body: { friendId: bidder.user.id },
  });
  assert.equal(cancellableInvite.response.status, 201);
  const cancelledInvite = await request(`/battles/${cancellableInvite.payload.id}/cancel`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(cancelledInvite.response.status, 200);
  assert.equal(cancelledInvite.payload.status, "cancelled");
  const cancelledBattleNotifications = await request("/notifications", { cookie: bidder.cookie });
  assert.equal(cancelledBattleNotifications.payload.notifications.find((item) =>
    item.kind === "battle_invite" && item.data.battleId === cancellableInvite.payload.id).actionValid, false);
  const cancelledBattleView = await request("/battles", { cookie: bidder.cookie });
  assert.equal(cancelledBattleView.payload.battles.find((item) => item.id === cancellableInvite.payload.id).status, "cancelled");
  const forbiddenCancel = await request(`/battles/${cancellableInvite.payload.id}/cancel`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
  });
  assert.equal(forbiddenCancel.response.status, 400);
  const battleInvite = await request("/battles", {
    method: "POST",
    cookie: seller.cookie,
    body: { friendId: bidder.user.id },
  });
  assert.equal(battleInvite.response.status, 201);
  const battleInviteNotification = await request("/notifications", { cookie: bidder.cookie });
  const activeBattleInvite = battleInviteNotification.payload.notifications.find((item) => item.kind === "battle_invite" && item.data.battleId === battleInvite.payload.id);
  assert.ok(activeBattleInvite);
  assert.equal(activeBattleInvite.actionValid, true);
  const acceptedBattle = await request(`/battles/${battleInvite.payload.id}/accept`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
  });
  assert.equal(acceptedBattle.response.status, 200);
  const acceptedBattleNotifications = await request("/notifications", { cookie: bidder.cookie });
  assert.equal(acceptedBattleNotifications.payload.notifications.find((item) => item.id === activeBattleInvite.id).actionValid, false);
  const sellerDeck = await request(`/battles/${battleInvite.payload.id}/deck`, {
    method: "POST",
    cookie: seller.cookie,
    body: { assetIds: sellerBattleCards },
  });
  assert.equal(sellerDeck.payload.status, "selecting");
  const bidderDeck = await request(`/battles/${battleInvite.payload.id}/deck`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { assetIds: bidderBattleCards },
  });
  assert.equal(bidderDeck.payload.status, "active");
  let battleRoom = await request("/battles", { cookie: bidder.cookie });
  let liveBattle = battleRoom.payload.battles.find((item) => item.id === battleInvite.payload.id);
  assert.equal(liveBattle.status, "active");
  assert.equal(liveBattle.recipientDeck.length, 3);
  assert.equal(liveBattle.phase, "attack-selection");
  assert.equal(liveBattle.question, null);
  assert.equal(liveBattle.hitPoints[seller.user.id], 600);
  assert.equal(liveBattle.hitPoints[bidder.user.id], 600);
  assert.ok(liveBattle.attackSelectionDeadline > Date.now());
  const wrongAttackerChoice = await request(`/battles/${battleInvite.payload.id}/attack-card`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { assetId: bidderBattleCards[0] },
  });
  assert.equal(wrongAttackerChoice.response.status, 400);
  const firstAttackChoice = await request(`/battles/${battleInvite.payload.id}/attack-card`, {
    method: "POST",
    cookie: seller.cookie,
    body: { assetId: sellerBattleCards[0] },
  });
  assert.equal(firstAttackChoice.response.status, 200);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    battleRoom = await request("/battles", { cookie: bidder.cookie });
    liveBattle = battleRoom.payload.battles.find((item) => item.id === battleInvite.payload.id);
    if (liveBattle?.question) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(liveBattle.questionDeadline > Date.now());
  assert.equal("correctIndex" in liveBattle.question, false);
  assert.equal(liveBattle.question.difficulty, "Facile");
  assert.equal(liveBattle.question.attackCard.title, "Seller Battle One");
  const attackerView = await request("/battles", { cookie: seller.cookie });
  const attackerQuestion = attackerView.payload.battles.find((item) => item.id === battleInvite.payload.id).question;
  const storedInitialQuestion = JSON.parse(db.prepare("SELECT current_question_json FROM battles WHERE id = ?")
    .get(battleInvite.payload.id).current_question_json);
  assert.equal(storedInitialQuestion.quizVersion, 14);
  assert.equal("correctIndex" in attackerQuestion, false);
  assert.equal("attackCard" in attackerQuestion, false);
  db.prepare("UPDATE battles SET current_question_json = ? WHERE id = ?").run(JSON.stringify({
    ...storedInitialQuestion,
    quizVersion: 2,
    prompt: "Quel fait est vrai à propos de ce sujet ?",
  }), battleInvite.payload.id);
  const refreshedQuiz = await request("/battles", { cookie: bidder.cookie });
  const refreshedQuestion = refreshedQuiz.payload.battles.find((item) => item.id === battleInvite.payload.id).question;
  assert.notEqual(refreshedQuestion.prompt, "Quel fait est vrai à propos de ce sujet ?");
  assert.equal(JSON.parse(db.prepare("SELECT current_question_json FROM battles WHERE id = ?")
    .get(battleInvite.payload.id).current_question_json).quizVersion, 14);
  liveBattle = refreshedQuiz.payload.battles.find((item) => item.id === battleInvite.payload.id);
  const attackerAnswer = await request(`/battles/${battleInvite.payload.id}/answer`, {
    method: "POST",
    cookie: seller.cookie,
    body: { questionId: liveBattle.question.id, answerIndex: 0 },
  });
  assert.equal(attackerAnswer.response.status, 400);
  const storedWrongTestQuestion = JSON.parse(db.prepare("SELECT current_question_json FROM battles WHERE id = ?")
    .get(battleInvite.payload.id).current_question_json);
  const wrongIndex = (storedWrongTestQuestion.correctIndex + 1) % liveBattle.question.options.length;
  const wrongAnswer = await request(`/battles/${battleInvite.payload.id}/answer`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { questionId: liveBattle.question.id, answerIndex: wrongIndex },
  });
  assert.equal(wrongAnswer.response.status, 200);
  assert.equal(wrongAnswer.payload.battle.log[0].correct, false);
  assert.equal(wrongAnswer.payload.answerReveal.selectedIndex, wrongIndex);
  assert.equal(wrongAnswer.payload.answerReveal.correctIndex, storedWrongTestQuestion.correctIndex);
  assert.equal(wrongAnswer.payload.answerReveal.damage, wrongAnswer.payload.battle.log[0].damage);
  assert.ok(wrongAnswer.payload.battle.hitPoints[bidder.user.id] < liveBattle.hitPoints[bidder.user.id]);
  db.prepare("UPDATE battles SET question_started_at = 0 WHERE id = ?").run(battleInvite.payload.id);
  const timeoutAnswer = await request(`/battles/${battleInvite.payload.id}/answer`, {
    method: "POST",
    cookie: bidder.cookie,
    body: { questionId: wrongAnswer.payload.battle.question.id, answerIndex: 0 },
  });
  assert.equal(timeoutAnswer.response.status, 200);
  assert.equal(timeoutAnswer.payload.timedOut, true);
  assert.equal(timeoutAnswer.payload.battle.log[1].timedOut, true);
  assert.equal(timeoutAnswer.payload.answerReveal.timedOut, true);
  assert.equal(timeoutAnswer.payload.answerReveal.selectedIndex, null);
  assert.ok(Number.isInteger(timeoutAnswer.payload.answerReveal.correctIndex));
  let lastBattleAnswer;
  for (let index = 2; index < 24; index += 1) {
    const turnIndex = Math.floor(index / 3);
    const attackerCookie = turnIndex % 2 === 0 ? seller.cookie : bidder.cookie;
    const defenderCookie = turnIndex % 2 === 0 ? bidder.cookie : seller.cookie;
    let battleState = await request("/battles", { cookie: defenderCookie });
    liveBattle = battleState.payload.battles.find((item) => item.id === battleInvite.payload.id);
    if (!liveBattle.question) {
      const attackCards = turnIndex % 2 === 0 ? sellerBattleCards : bidderBattleCards;
      if (turnIndex === 1) {
        db.prepare("UPDATE battles SET attack_selection_started_at = 0 WHERE id = ?").run(battleInvite.payload.id);
        handleApi.maintenance();
      } else {
        const attackChoice = await request(`/battles/${battleInvite.payload.id}/attack-card`, {
          method: "POST",
          cookie: attackerCookie,
          body: { assetId: attackCards[turnIndex % 3] },
        });
        assert.equal(attackChoice.response.status, 200);
      }
      battleState = await request("/battles", { cookie: defenderCookie });
      liveBattle = battleState.payload.battles.find((item) => item.id === battleInvite.payload.id);
      if (turnIndex === 1) assert.equal(liveBattle.question.attackCard.title, "Bidder Battle One");
    }
    const attackerTitle = liveBattle.question.attackCard.title;
    const storedQuestion = JSON.parse(db.prepare("SELECT current_question_json FROM battles WHERE id = ?")
      .get(battleInvite.payload.id).current_question_json);
    assert.equal(liveBattle.question.sourceTitle, attackerTitle);
    const hpBeforeAnswer = liveBattle.hitPoints[liveBattle.myId];
    const answer = await request(`/battles/${battleInvite.payload.id}/answer`, {
      method: "POST",
      cookie: defenderCookie,
      body: {
        questionId: liveBattle.question.id,
        answerIndex: storedQuestion.unavailable ? -1 : storedQuestion.correctIndex,
      },
    });
    lastBattleAnswer = answer;
    assert.equal(answer.response.status, 200);
    if (storedQuestion.unavailable) {
      assert.equal(answer.payload.skipped, true);
      assert.equal(answer.payload.damage, 0);
      assert.equal(answer.payload.battle.hitPoints[liveBattle.myId], hpBeforeAnswer);
      assert.equal(answer.payload.battle.log.at(-1).skipped, true);
    } else {
      assert.ok(storedQuestion.correctIndex >= 0 && storedQuestion.correctIndex < 4);
      assert.equal(answer.payload.battle.log.at(-1).correct, true, `question ${index + 1} should be answered correctly`);
    }
    assert.equal(answer.payload.roundReward, undefined);
    if (answer.payload.battle.status !== "completed") {
      assert.equal(answer.payload.battle.points[seller.user.id], 0);
      assert.equal(answer.payload.battle.points[bidder.user.id], 0);
      assert.equal(answer.payload.coinReward, undefined);
    } else {
      assert.ok(Number.isInteger(answer.payload.coinReward));
      assert.ok(answer.payload.coinReward >= 10 && answer.payload.coinReward <= 15);
    }
  }
  battleRoom = await request("/battles", { cookie: seller.cookie });
  liveBattle = battleRoom.payload.battles.find((item) => item.id === battleInvite.payload.id);
  assert.equal(liveBattle.status, "completed");
  assert.equal(liveBattle.log.length, 24);
  assert.equal(liveBattle.turnIndex, 8);
  assert.ok(liveBattle.winnerId === seller.user.id || liveBattle.winnerId === bidder.user.id);
  assert.ok(liveBattle.points[liveBattle.winnerId] >= 15 && liveBattle.points[liveBattle.winnerId] <= 30);
  assert.ok(Number.isInteger(liveBattle.coinReward) && liveBattle.coinReward >= 10 && liveBattle.coinReward <= 15);
  const normalBattleCoinReward = db.prepare("SELECT coins FROM users WHERE id = ?").get(liveBattle.winnerId).coins
    - (liveBattle.winnerId === seller.user.id ? sellerCoinsBeforeBattle : bidderCoinsBeforeBattle);
  assert.equal(normalBattleCoinReward, liveBattle.coinReward);
  assert.equal(db.prepare("SELECT battle_points FROM users WHERE id = ?").get(liveBattle.winnerId).battle_points, liveBattle.points[liveBattle.winnerId]);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(liveBattle.winnerId === seller.user.id ? bidder.user.id : seller.user.id).coins,
    liveBattle.winnerId === seller.user.id ? bidderCoinsBeforeBattle : sellerCoinsBeforeBattle);
  assert.equal(lastBattleAnswer.payload.coinReward, normalBattleCoinReward);
  const sellerCoinsAfterNormalBattle = db.prepare("SELECT coins FROM users WHERE id = ?").get(seller.user.id).coins;
  const bidderCoinsAfterNormalBattle = db.prepare("SELECT coins FROM users WHERE id = ?").get(bidder.user.id).coins;
  const normalBattleNotifications = await request("/notifications", { cookie: liveBattle.winnerId === seller.user.id ? seller.cookie : bidder.cookie });
  const normalBattleNotification = normalBattleNotifications.payload.notifications.find((item) =>
    item.kind === "battle_finished" && item.data.battleId === battleInvite.payload.id);
  assert.match(normalBattleNotification.message, new RegExp(`${liveBattle.coinReward} pièces et ${liveBattle.points[liveBattle.winnerId]} points Battle`));
  const previousSellerCardQuestions = liveBattle.log
    .filter((entry) => entry.cardTitle === "Seller Battle One" && entry.defender === bidder.user.id)
    .map((entry) => entry.prompt)
    .filter(Boolean);
  const repeatBattleInvite = await request("/battles", {
    method: "POST",
    cookie: seller.cookie,
    body: { friendId: bidder.user.id },
  });
  const repeatedBattle = repeatBattleInvite.payload.id;
  await request(`/battles/${repeatedBattle}/accept`, { method: "POST", cookie: bidder.cookie, body: {} });
  await request(`/battles/${repeatedBattle}/deck`, { method: "POST", cookie: seller.cookie, body: { assetIds: sellerBattleCards } });
  await request(`/battles/${repeatedBattle}/deck`, { method: "POST", cookie: bidder.cookie, body: { assetIds: bidderBattleCards } });
  await request(`/battles/${repeatedBattle}/attack-card`, {
    method: "POST",
    cookie: seller.cookie,
    body: { assetId: sellerBattleCards[0] },
  });
  const repeatBattleView = await request("/battles", { cookie: bidder.cookie });
  const repeatQuestion = repeatBattleView.payload.battles.find((item) => item.id === repeatedBattle).question;
  assert.ok(repeatQuestion);
  const repeatedQuestionStored = JSON.parse(db.prepare("SELECT current_question_json FROM battles WHERE id = ?")
    .get(repeatedBattle).current_question_json);
  const previousSellerCardAnswers = liveBattle.log
    .filter((entry) => entry.cardTitle === "Seller Battle One" && entry.defender === bidder.user.id)
    .map((entry) => entry.answer)
    .filter(Boolean);
  if (repeatQuestion.unavailable) {
    assert.equal(repeatQuestion.options.length, 0);
  } else {
    assert.equal(previousSellerCardQuestions.includes(repeatQuestion.prompt), false, "a returning player should not see the same question again");
    assert.equal(previousSellerCardAnswers.includes(repeatedQuestionStored.options[repeatedQuestionStored.correctIndex]), false, "a returning player should not see the same answer again");
  }
  db.prepare("UPDATE battles SET status = 'cancelled' WHERE id = ?").run(repeatedBattle);
  const forfeitableInvite = await request("/battles", {
    method: "POST",
    cookie: seller.cookie,
    body: { friendId: bidder.user.id },
  });
  assert.equal(forfeitableInvite.response.status, 201);
  const acceptedForfeitBattle = await request(`/battles/${forfeitableInvite.payload.id}/accept`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
  });
  assert.equal(acceptedForfeitBattle.response.status, 200);
  const forfeited = await request(`/battles/${forfeitableInvite.payload.id}/forfeit`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(forfeited.response.status, 200);
  assert.equal(forfeited.payload.status, "completed");
  assert.equal(forfeited.payload.winnerId, bidder.user.id);
  const forfeitedBattleView = await request("/battles", { cookie: seller.cookie });
  const completedByForfeit = forfeitedBattleView.payload.battles.find((item) => item.id === forfeitableInvite.payload.id);
  assert.equal(completedByForfeit.forfeitedBy, seller.user.id);
  assert.equal(completedByForfeit.winnerId, bidder.user.id);
  assert.ok(completedByForfeit.points[bidder.user.id] >= 15 && completedByForfeit.points[bidder.user.id] <= 30);
  assert.equal(completedByForfeit.coinReward, 0);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(seller.user.id).coins, sellerCoinsAfterNormalBattle);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(bidder.user.id).coins, bidderCoinsAfterNormalBattle);
  assert.equal(db.prepare("SELECT battle_points FROM users WHERE id = ?").get(bidder.user.id).battle_points,
    (liveBattle.winnerId === bidder.user.id ? liveBattle.points[bidder.user.id] : 0) + completedByForfeit.points[bidder.user.id]);
  const invalidRepeatedForfeit = await request(`/battles/${forfeitableInvite.payload.id}/forfeit`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(invalidRepeatedForfeit.response.status, 400);
  assert.equal(liveBattle.points[liveBattle.winnerId === seller.user.id ? bidder.user.id : seller.user.id], 0);

  const forbidden = await request(`/cards/${requestedCardId}/sell`, {
    method: "POST",
    cookie: bidder.cookie,
    body: {},
    origin: "https://untrusted.example",
  });
  assert.equal(forbidden.response.status, 403);
  const notifications = await request("/notifications", { cookie: bidder.cookie });
  assert.equal(notifications.payload.notifications.some((item) => item.kind === "friend_request"), true);
  assert.equal(notifications.payload.notifications.some((item) => item.kind === "trade_offer"), true);
  const guild = await request("/guild/leaderboard", { cookie: bidder.cookie });
  assert.equal(guild.response.status, 200);
  assert.deepEqual(guild.payload.leaderboard.map(({ username }) => username).sort(), ["bidder", "seller"]);
  assert.equal(guild.payload.leaderboard.find((member) => member.username === "bidder").isYou, true);
  assert.equal(guild.payload.leaderboard.find((member) => member.username === "seller").countryCode, "FR");
  assert.equal(guild.payload.leaderboard.find((member) => member.username === "seller").isOnline, true);
  assert.equal(guild.payload.leaderboard.find((member) => member.username === "bidder").battlePoints,
    db.prepare("SELECT battle_points FROM users WHERE id = ?").get(bidder.user.id).battle_points);
  assert.equal("email" in guild.payload.leaderboard[0], false);
  const bidderFriends = await request("/friends", { cookie: bidder.cookie });
  assert.equal(bidderFriends.payload.friends.find((friend) => friend.id === seller.user.id).battlePoints,
    db.prepare("SELECT battle_points FROM users WHERE id = ?").get(seller.user.id).battle_points);
  const bidderProfile = await request("/friends/" + seller.user.id + "/profile", { cookie: bidder.cookie });
  assert.equal(bidderProfile.payload.profile.stats.battlePoints,
    db.prepare("SELECT battle_points FROM users WHERE id = ?").get(seller.user.id).battle_points);
  const refreshedBidder = await request("/auth/me", { cookie: bidder.cookie });
  assert.equal(refreshedBidder.payload.user.progression.battlePoints, db.prepare("SELECT battle_points FROM users WHERE id = ?").get(bidder.user.id).battle_points);
  assert.equal(refreshedBidder.payload.user.coins, db.prepare("SELECT coins FROM users WHERE id = ?").get(bidder.user.id).coins);

  const duoPlayers = await Promise.all([
    register("teammate@example.test", "teammate"),
    register("opponent-one@example.test", "opponentone"),
    register("opponent-two@example.test", "opponenttwo"),
  ]);
  const duoCardIds = new Map([[seller.user.id, addCard(db, seller.user.id, "Risk Duo seller")]]);
  for (const player of duoPlayers) {
    const requestFriendship = await request("/friends/requests", {
      method: "POST",
      cookie: seller.cookie,
      body: { username: player.user.username },
    });
    const acceptFriendship = await request(`/friends/requests/${requestFriendship.payload.id}/accept`, {
      method: "POST",
      cookie: player.cookie,
      body: {},
    });
    assert.equal(acceptFriendship.response.status, 200);
    duoCardIds.set(player.user.id, addCard(db, player.user.id, `Risk Duo ${player.user.username}`));
  }
  const duo = await request("/risk-duos", {
    method: "POST",
    cookie: seller.cookie,
    body: {
      teammateId: duoPlayers[0].user.id,
      opponentIds: [duoPlayers[1].user.id, duoPlayers[2].user.id],
    },
  });
  assert.equal(duo.response.status, 201);
  for (const player of duoPlayers) {
    const duoNotification = await request("/notifications", { cookie: player.cookie });
    assert.equal(duoNotification.payload.notifications.some((item) => item.kind === "risk_duo_invite" && item.actionValid), true);
  }
  for (const player of duoPlayers.slice(0, 2)) {
    const accepted = await request(`/risk-duos/${duo.payload.id}/accept`, {
      method: "POST",
      cookie: player.cookie,
      body: {},
    });
    assert.equal(accepted.payload.status, "pending");
  }
  const finalAcceptance = await request(`/risk-duos/${duo.payload.id}/accept`, {
    method: "POST",
    cookie: duoPlayers[2].cookie,
    body: {},
  });
  assert.equal(finalAcceptance.payload.status, "selecting");
  const duelCards = [seller.user, ...duoPlayers.map((player) => player.user)]
    .map((player) => [player, duoCardIds.get(player.id)]);
  for (const [player, assetId] of duelCards) {
    const selected = await request(`/risk-duos/${duo.payload.id}/card`, {
      method: "POST",
      cookie: [seller, ...duoPlayers].find((account) => account.user.id === player.id).cookie,
      body: { assetId },
    });
    assert.equal(selected.response.status, 200);
  }
  const activeDuo = await request("/risk-duos", { cookie: seller.cookie });
  const activeDuoGame = activeDuo.payload.riskDuos.find((item) => item.id === duo.payload.id);
  assert.equal(activeDuoGame.status, "active");
  assert.equal(activeDuoGame.players.length, 4);
  assert.equal(activeDuoGame.attackerId, seller.user.id);
  const friendlyTarget = await request(`/risk-duos/${duo.payload.id}/attack`, {
    method: "POST",
    cookie: seller.cookie,
    body: { percent: 5, targetId: duoPlayers[0].user.id },
  });
  assert.equal(friendlyTarget.response.status, 400);
  const duoAttack = await request(`/risk-duos/${duo.payload.id}/attack`, {
    method: "POST",
    cookie: seller.cookie,
    body: { percent: 5, targetId: duoPlayers[1].user.id },
  });
  assert.equal(duoAttack.response.status, 200);
  assert.equal(duoAttack.payload.duel.attackerId, duoPlayers[0].user.id);
  const opponentOneCoins = db.prepare("SELECT coins FROM users WHERE id = ?").get(duoPlayers[1].user.id).coins;
  const opponentTwoCoins = db.prepare("SELECT coins FROM users WHERE id = ?").get(duoPlayers[2].user.id).coins;
  const leftDuo = await request(`/risk-duos/${duo.payload.id}/forfeit`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(leftDuo.response.status, 200);
  assert.equal(leftDuo.payload.duel.winnerTeam, "B");
  assert.equal(leftDuo.payload.duel.mode, "classic");
  assert.deepEqual(leftDuo.payload.duel.cardTransfers, []);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(duoCardIds.get(seller.user.id)).owner_id, seller.user.id);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(duoPlayers[1].user.id).coins, opponentOneCoins + leftDuo.payload.duel.coinReward);
  assert.equal(db.prepare("SELECT coins FROM users WHERE id = ?").get(duoPlayers[2].user.id).coins, opponentTwoCoins + leftDuo.payload.duel.coinReward);

  const deathmatchDuo = await request("/risk-duos", {
    method: "POST",
    cookie: seller.cookie,
    body: {
      teammateId: duoPlayers[0].user.id,
      opponentIds: [duoPlayers[1].user.id, duoPlayers[2].user.id],
      mode: "deathmatch",
    },
  });
  assert.equal(deathmatchDuo.response.status, 201);
  const pendingDuoList = await request("/risk-duos", { cookie: seller.cookie });
  assert.equal(pendingDuoList.payload.riskDuos.find((item) => item.id === deathmatchDuo.payload.id).mode, "deathmatch");
  for (const player of duoPlayers) {
    const accepted = await request(`/risk-duos/${deathmatchDuo.payload.id}/accept`, {
      method: "POST",
      cookie: player.cookie,
      body: {},
    });
    assert.equal(accepted.response.status, 200);
  }
  for (const [player, assetId] of duelCards) {
    const selected = await request(`/risk-duos/${deathmatchDuo.payload.id}/card`, {
      method: "POST",
      cookie: [seller, ...duoPlayers].find((account) => account.user.id === player.id).cookie,
      body: { assetId },
    });
    assert.equal(selected.response.status, 200);
  }
  for (const [player, assetId] of duelCards) {
    const lockedCard = db.prepare("SELECT state, lock_id FROM cards WHERE asset_id = ?").get(assetId);
    assert.equal(lockedCard.state, "trade");
    assert.equal(lockedCard.lock_id, `risk-duo:${deathmatchDuo.payload.id}`);
  }
  const deathmatchForfeit = await request(`/risk-duos/${deathmatchDuo.payload.id}/forfeit`, {
    method: "POST",
    cookie: seller.cookie,
    body: {},
  });
  assert.equal(deathmatchForfeit.response.status, 200);
  assert.deepEqual(deathmatchForfeit.payload.duel.cardTransfers.map((transfer) => transfer.toPlayerId), [
    duoPlayers[1].user.id,
    duoPlayers[2].user.id,
  ]);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(duoCardIds.get(seller.user.id)).owner_id, duoPlayers[1].user.id);
  assert.equal(db.prepare("SELECT owner_id FROM cards WHERE asset_id = ?").get(duoCardIds.get(duoPlayers[0].user.id)).owner_id, duoPlayers[2].user.id);
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(duoCardIds.get(duoPlayers[1].user.id)).state, "owned");
  assert.equal(db.prepare("SELECT state FROM cards WHERE asset_id = ?").get(duoCardIds.get(duoPlayers[2].user.id)).state, "owned");

  const visitor = await register("visitor@example.test", "visitor");
  const privateMessages = await request(`/friends/${seller.user.id}/messages`, { cookie: visitor.cookie });
  assert.equal(privateMessages.response.status, 400);
  assert.match(privateMessages.payload.error, /amis acceptés/i);
  const privateMessageSend = await request(`/friends/${seller.user.id}/messages`, {
    method: "POST",
    cookie: visitor.cookie,
    body: { body: "Un message non autorisé" },
  });
  assert.equal(privateMessageSend.response.status, 400);
  const privateProfile = await request(`/friends/${seller.user.id}/profile`, { cookie: visitor.cookie });
  assert.equal(privateProfile.response.status, 400);
  assert.match(privateProfile.payload.error, /visible uniquement entre amis/i);

  await request("/auth/logout", { method: "POST", cookie: bidder.cookie, body: {} });
  const loggedOut = await request("/auth/me", { cookie: bidder.cookie });
  assert.equal(loggedOut.response.status, 401);

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const limited = await request("/auth/login", {
      method: "POST",
      body: { email: "missing@example.test", password: "local-test-password" },
      clientIp: "198.51.100.55",
    });
    assert.equal(limited.response.status, 401);
  }
  const rateLimited = await request("/auth/login", {
    method: "POST",
    body: { email: "missing@example.test", password: "local-test-password" },
    clientIp: "198.51.100.55",
  });
  assert.equal(rateLimited.response.status, 429);
});
