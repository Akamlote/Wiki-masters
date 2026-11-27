import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { enrichCard, rollCardStats } from "../src/card-stats.js";
import { selectFreshArticles } from "../src/card-pool.js";
import { getBox, rollBoxRarity } from "../src/boxes.js";
import { discoverArticles } from "../src/wikipedia.js";
import { RARITIES } from "../src/rarity.js";
import { PACK_TYPES as PACK_TYPE_META, PACK_TYPE_IDS } from "../src/pack-types.js";
import { withTransaction } from "./db.js";
import { createEconomy } from "./economy.js";
import { createProgression } from "./progression.js";
import { createSocial } from "./social.js";
import { isCountryCode } from "../src/countries.js";
import { createRiskDuel } from "./risk-duel.js";
import { createRiskDuo } from "./risk-duo.js";
import { DEFAULT_THEME_ID, THEME_IDS } from "../src/themes.js";
import { AVATAR_IDS } from "../src/avatars.js";
import { XP_BY_RARITY, XP_PER_COLLECTED_CARD } from "../src/progression.js";
import { HttpError } from "./http-error.js";
import { createShop } from "./shop.js";
import { BATTLE_PASS } from "../src/shop-config.js";

const scrypt = promisify(scryptCallback);
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 256 * 1024;
const AUTH_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const AUTH_ATTEMPT_LIMIT = 20;
const PACK_COLUMNS = {
  classic: { chargesCol: "booster_charges", updatedCol: "booster_updated_at" },
  rare: { chargesCol: "booster_rare_charges", updatedCol: "booster_rare_updated_at" },
  legendary: { chargesCol: "booster_legendary_charges", updatedCol: "booster_legendary_updated_at" },
};
const PACK_TYPES = Object.fromEntries(PACK_TYPE_IDS.map((id) => [id, { ...PACK_TYPE_META[id], ...PACK_COLUMNS[id] }]));

export { HttpError };

function effectivePackConfig(packType, battlePassActive) {
  const base = PACK_TYPES[packType];
  if (!battlePassActive) return base;
  return {
    ...base,
    maxCharges: base.maxCharges * BATTLE_PASS.chargeMultiplier,
    rechargeMs: Math.round(base.rechargeMs / BATTLE_PASS.rechargeDivisor),
  };
}

function json(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "La demande est trop volumineuse.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Le format de la demande est invalide.");
  }
}

function cookieValue(req, name) {
  const cookie = (req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : "";
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function passwordInput(value) {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) {
    throw new HttpError(400, "Le mot de passe doit contenir entre 8 et 128 caractères.");
  }
  return value;
}

function validAvatarImage(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 190 * 1024
    || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new HttpError(400, "La photo doit être une image valide et compressée.");
  }
  return value;
}

function validEmail(value) {
  if (typeof value !== "string") throw new HttpError(400, "Entrez une adresse e-mail valide.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Entrez une adresse e-mail valide.");
  }
  return email;
}

function validUsername(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_]{3,18}$/.test(value.trim())) {
    throw new HttpError(400, "Le pseudo doit contenir de 3 à 18 lettres, chiffres ou tirets bas.");
  }
  return value.trim();
}

function validateOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) throw new HttpError(403, "Origine de demande non autorisée.");
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new HttpError(403, "Origine de demande non autorisée.");
  }
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(parsedOrigin.host);
  if (
    parsedOrigin.host.toLowerCase() !== req.headers.host.toLowerCase()
    || (parsedOrigin.protocol !== "https:" && !(localHost && parsedOrigin.protocol === "http:"))
    || parsedOrigin.origin === "null"
  ) {
    throw new HttpError(403, "Origine de demande non autorisée.");
  }
}

function secureRequest(req) {
  if (req.headers["x-forwarded-proto"] === "https") return true;
  try {
    return new URL(req.headers.origin).protocol === "https:";
  } catch {
    return false;
  }
}

function sessionCookie(token, req) {
  const secure = secureRequest(req) ? "; Secure" : "";
  return `ww_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
}

function clearSessionCookie(req) {
  const secure = secureRequest(req) ? "; Secure" : "";
  return `ww_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`;
}

function userSummary(row, booster, progression) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    coins: row.coins,
    battlePassActive: !!row.battle_pass_active,
    profile: JSON.parse(row.profile_json),
    booster,
    progression: { ...progression.progressionSummary(row), battlePoints: row.battle_points || 0 },
  };
}

function computeBoosterState(row, packType, now = Date.now()) {
  const config = effectivePackConfig(packType, !!row.battle_pass_active);
  let charges = Math.min(row[config.chargesCol], config.maxCharges);
  let updatedAt = row[config.updatedCol] || now;
  if (charges < config.maxCharges) {
    const elapsed = now - updatedAt;
    if (elapsed > 0) {
      const gained = Math.floor(elapsed / config.rechargeMs);
      if (gained > 0) {
        charges = Math.min(config.maxCharges, charges + gained);
        updatedAt = charges >= config.maxCharges ? now : updatedAt + gained * config.rechargeMs;
      }
    }
  }
  return { charges, updatedAt };
}

function syncBoosterState(db, row, packType, now = Date.now()) {
  const config = effectivePackConfig(packType, !!row.battle_pass_active);
  const state = computeBoosterState(row, packType, now);
  if (state.charges !== row[config.chargesCol] || state.updatedAt !== row[config.updatedCol]) {
    db.prepare(`UPDATE users SET ${config.chargesCol} = ?, ${config.updatedCol} = ? WHERE id = ?`).run(state.charges, state.updatedAt, row.id);
  }
  return state;
}

function boosterPayload(state, packType, battlePassActive, now = Date.now()) {
  const config = effectivePackConfig(packType, battlePassActive);
  return {
    charges: state.charges,
    maxCharges: config.maxCharges,
    rechargeMs: config.rechargeMs,
    nextChargeAt: state.charges < config.maxCharges ? state.updatedAt + config.rechargeMs : null,
    serverNow: now,
  };
}

function syncAllBoosterStates(db, row, now = Date.now()) {
  const states = {};
  for (const packType of PACK_TYPE_IDS) states[packType] = syncBoosterState(db, row, packType, now);
  return states;
}

function allBoosterPayload(states, battlePassActive, now = Date.now()) {
  const payload = {};
  for (const packType of PACK_TYPE_IDS) payload[packType] = boosterPayload(states[packType], packType, battlePassActive, now);
  return payload;
}

function packCardsFromDb(db, userId) {
  return db.prepare("SELECT card_json, state, lock_id FROM cards WHERE owner_id = ? ORDER BY created_at DESC")
    .all(userId)
    .map((row) => ({ ...enrichCard(JSON.parse(row.card_json)), ownershipState: row.state, lockId: row.lock_id }));
}

function packInputCard(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) throw new HttpError(400, "Une carte du paquet est invalide.");
  if (typeof card.id !== "string" || card.id.length > 100 || typeof card.title !== "string" || card.title.length > 300) {
    throw new HttpError(400, "Une carte du paquet est invalide.");
  }
  if (typeof card.articleUrl !== "string" || !/^https:\/\/[a-z0-9-]+\.wikipedia\.org\/wiki\//i.test(card.articleUrl)) {
    throw new HttpError(400, "Le lien de l’article n’est pas un lien Wikipédia valide.");
  }
  return card;
}

export function createApiHandler(db) {
  const economy = createEconomy(db);
  const progression = createProgression(db, economy);
  const social = createSocial(db, economy, progression);
  const riskDuel = createRiskDuel(db, economy, progression);
  const riskDuo = createRiskDuo(db, economy, progression);
  const shop = createShop(db);
  const authAttempts = new Map();
  const packOpenAttempts = new Map();
  const packsOpening = new Set();
  const PACK_OPEN_COOLDOWN_MS = 4_000;

  function limitAuthAttempts(req) {
    const now = Date.now();
    const remoteAddress = req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "unknown";
    const attempts = authAttempts.get(remoteAddress);
    if (!attempts || attempts.resetAt <= now) {
      if (!attempts && authAttempts.size >= 1000) {
        for (const [address, value] of authAttempts) {
          if (value.resetAt <= now) authAttempts.delete(address);
        }
        if (authAttempts.size >= 1000) {
          throw new HttpError(503, "Le service est temporairement trop occupé. Réessayez dans quelques minutes.");
        }
      }
      authAttempts.set(remoteAddress, { count: 1, resetAt: now + AUTH_ATTEMPT_WINDOW_MS });
      return;
    }
    attempts.count += 1;
    if (attempts.count > AUTH_ATTEMPT_LIMIT) {
      throw new HttpError(429, "Trop de tentatives. Réessayez dans quelques minutes.");
    }
  }

  async function authenticate(req) {
    const token = cookieValue(req, "ww_session");
    if (!token || token.length > 256) throw new HttpError(401, "Connectez-vous pour continuer.");
    const session = db.prepare(`
      SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(hashToken(token), Date.now());
    if (!session) throw new HttpError(401, "Votre session a expiré. Connectez-vous de nouveau.");
    return session;
  }

  async function openPack(user, packType) {
    if (!PACK_TYPES[packType]) throw new HttpError(400, "Type de paquet invalide.");
    const battlePassActive = !!user.battle_pass_active;
    const state = syncBoosterState(db, user, packType);
    if (state.charges < 1) throw new HttpError(409, "Aucun paquet disponible pour le moment. Patientez le temps de la recharge.");
    const box = getBox(PACK_TYPES[packType].boxId);
    const discoveries = [];
    const ownedIds = new Set(packCardsFromDb(db, user.id).map((card) => card.id));
    const cardsPerPack = battlePassActive ? 5 * BATTLE_PASS.yieldMultiplier : 5;
    let lastDiscoveryError = null;
    try {
      // One broad, lightweight Wikimedia request replaces up to three sequential enriched
      // searches. This gets the first cards to the opening animation as quickly as possible.
      const articles = await discoverArticles(cardsPerPack > 5 ? 60 : 30, { fast: true });
      for (const card of selectFreshArticles(articles, ownedIds, cardsPerPack)) {
        ownedIds.add(card.id);
        const rarity = rollBoxRarity(box);
        discoveries.push(enrichCard({
          ...card,
          rarity: rarity.id,
          ...rollCardStats(rarity.id),
          collectedAt: new Date().toISOString(),
        }));
      }
    } catch (error) {
      lastDiscoveryError = error;
    }
    if (!discoveries.length) {
      throw new HttpError(503, lastDiscoveryError
        ? "Le catalogue de cartes est temporairement sollicité. Patientez quelques secondes, puis réessayez."
        : "Aucun nouvel article n’est disponible pour ce tirage. Réessayez dans un instant.");
    }
    const packId = randomUUID();
    db.prepare("INSERT INTO packs (id, owner_id, cards_json, created_at) VALUES (?, ?, ?, ?)")
      .run(packId, user.id, JSON.stringify(discoveries), new Date().toISOString());
    const config = effectivePackConfig(packType, battlePassActive);
    const newCharges = state.charges - 1;
    const newUpdatedAt = state.charges >= config.maxCharges ? Date.now() : state.updatedAt;
    db.prepare(`UPDATE users SET ${config.chargesCol} = ?, ${config.updatedCol} = ? WHERE id = ?`).run(newCharges, newUpdatedAt, user.id);
    const freshUser = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
    const booster = allBoosterPayload(syncAllBoosterStates(db, freshUser), !!freshUser.battle_pass_active);
    return { packId, cards: discoveries, booster };
  }

  async function handle(req, res) {
    if (!req.url?.startsWith("/api/")) return false;
    const url = new URL(req.url, "http://localhost:5173");
    const path = url.pathname;
    const method = req.method || "GET";
    if (method === "GET" && path === "/api/health") {
      json(res, 200, { ok: true, apiVersion: 2, version2: true });
      return true;
    }
    const mutating = !["GET", "HEAD", "OPTIONS"].includes(method);
    try {
      if (mutating) validateOrigin(req);
      if (method === "POST" && (path === "/api/auth/register" || path === "/api/auth/login")) {
        limitAuthAttempts(req);
      }
      if (method === "POST" && path === "/api/auth/register") {
        const body = await readJson(req);
        const email = validEmail(body.email);
        const username = validUsername(body.username);
        const password = passwordInput(body.password);
        const salt = randomBytes(16);
        const passwordHash = await scrypt(password, salt, 64);
        let user;
        try {
          user = withTransaction(db, () => {
            const result = db.prepare(`
              INSERT INTO users (email, username, password_salt, password_hash, profile_json, created_at)
              VALUES (?, ?, ?, ?, ?, ?)
            `).run(email, username, salt.toString("base64"), Buffer.from(passwordHash).toString("base64"), JSON.stringify({
              displayName: username,
              featuredCardIds: [],
              theme: DEFAULT_THEME_ID,
              avatarImage: validAvatarImage(body.avatarImage),
            }), new Date().toISOString());
            return db.prepare("SELECT * FROM users WHERE id = ?").get(Number(result.lastInsertRowid));
          });
        } catch (error) {
          if (String(error).includes("UNIQUE")) throw new HttpError(409, "Cette adresse e-mail ou ce pseudo est déjà utilisé.");
          throw error;
        }
        const token = randomBytes(32).toString("base64url");
        db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
          .run(hashToken(token), user.id, Date.now() + SESSION_TTL_MS);
        json(res, 201, { user: userSummary(user, allBoosterPayload(syncAllBoosterStates(db, user), !!user.battle_pass_active), progression) }, { "Set-Cookie": sessionCookie(token, req) });
        return true;
      }

      if (method === "POST" && path === "/api/auth/login") {
        const body = await readJson(req);
        const email = validEmail(body.email);
        const password = passwordInput(body.password);
        const user = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email);
        if (!user) throw new HttpError(401, "Identifiants incorrects.");
        const passwordHash = await scrypt(password, Buffer.from(user.password_salt, "base64"), 64);
        const expectedHash = Buffer.from(user.password_hash, "base64");
        if (expectedHash.length !== passwordHash.length || !timingSafeEqual(expectedHash, Buffer.from(passwordHash))) {
          throw new HttpError(401, "Identifiants incorrects.");
        }
        const token = randomBytes(32).toString("base64url");
        db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
          .run(hashToken(token), user.id, Date.now() + SESSION_TTL_MS);
        json(res, 200, { user: userSummary(user, allBoosterPayload(syncAllBoosterStates(db, user), !!user.battle_pass_active), progression) }, { "Set-Cookie": sessionCookie(token, req) });
        return true;
      }

      if (method === "POST" && path === "/api/auth/logout") {
        const token = cookieValue(req, "ww_session");
        if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
        json(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie(req) });
        return true;
      }

      if (method === "GET" && path === "/api/auth/me") {
        const user = await authenticate(req);
        economy.settleExpiredAuctions();
        const unreadCount = db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL").get(user.id).count;
        const freshUser = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
        json(res, 200, { user: userSummary(freshUser, allBoosterPayload(syncAllBoosterStates(db, freshUser), !!freshUser.battle_pass_active), progression), cards: packCardsFromDb(db, user.id), unreadCount });
        return true;
      }

      const user = await authenticate(req);
      if (method === "GET" && path === "/api/activity/drops") {
        const cardRows = db.prepare(`
          SELECT c.asset_id, c.card_json, c.created_at, u.username
          FROM cards c
          JOIN users u ON u.id = c.owner_id
          ORDER BY c.created_at DESC
          LIMIT 30
        `).all();
        const packRows = db.prepare(`
          SELECT p.id, p.cards_json, p.created_at, u.username
          FROM packs p
          JOIN users u ON u.id = p.owner_id
          ORDER BY p.created_at DESC
          LIMIT 10
        `).all();
        const drops = cardRows.map((row) => {
          const card = JSON.parse(row.card_json);
          return {
            id: row.asset_id,
            articleId: card.id,
            player: row.username,
            title: card.title,
            rarity: card.rarity,
            imageUrl: typeof card.imageUrl === "string" ? card.imageUrl : "",
            createdAt: row.created_at,
          };
        });
        for (const row of packRows) {
          const cards = JSON.parse(row.cards_json);
          for (const card of cards) {
            drops.push({
              id: `${row.id}:${card.id}`,
              articleId: card.id,
              player: row.username,
              title: card.title,
              rarity: card.rarity,
              imageUrl: typeof card.imageUrl === "string" ? card.imageUrl : "",
              createdAt: card.collectedAt || row.created_at,
            });
          }
        }
        drops.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
        json(res, 200, { drops: drops.slice(0, 20) });
        return true;
      }
      if (method === "GET" && path === "/api/booster/state") {
        const freshUser = db.prepare("SELECT xp FROM users WHERE id = ?").get(user.id);
        json(res, 200, { booster: allBoosterPayload(syncAllBoosterStates(db, user), !!user.battle_pass_active), progression: progression.progressionSummary(freshUser) });
        return true;
      }
      if (method === "POST" && path === "/api/presence") {
        db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(new Date().toISOString(), user.id);
        json(res, 200, { ok: true });
        return true;
      }
      if (method === "POST" && path === "/api/profile") {
        const body = await readJson(req);
        const current = JSON.parse(user.profile_json);
        const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 32) : current.displayName;
        const ownsFeaturedUpdate = Array.isArray(body.featuredCardIds);
        const requestedFeaturedCardIds = ownsFeaturedUpdate ? body.featuredCardIds.slice(0, 4) : current.featuredCardIds;
        const theme = typeof body.theme === "string" ? body.theme : current.theme || DEFAULT_THEME_ID;
        const avatarId = body.avatarId === null
          ? ""
          : typeof body.avatarId === "string"
            ? body.avatarId
            : (current.avatarId || "");
        const avatarImage = body.avatarImage === null ? "" : validAvatarImage(body.avatarImage ?? current.avatarImage);
        const countryCode = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : current.countryCode || "";
        if (!displayName || !THEME_IDS.has(theme) || requestedFeaturedCardIds.some((id) => typeof id !== "string") || (countryCode && !isCountryCode(countryCode))) throw new HttpError(400, "Le profil, le thème, le pays ou les cartes à la une sont invalides.");
        if (avatarId && !AVATAR_IDS.has(avatarId)) throw new HttpError(400, "Choisissez une photo de profil valide.");
        const owned = new Set(db.prepare("SELECT asset_id FROM cards WHERE owner_id = ?").all(user.id).map((row) => row.asset_id));
        if (ownsFeaturedUpdate && (new Set(requestedFeaturedCardIds).size !== requestedFeaturedCardIds.length || requestedFeaturedCardIds.some((id) => !owned.has(id)))) {
          throw new HttpError(400, "La vitrine ne peut contenir que vos cartes.");
        }
        const featuredCardIds = ownsFeaturedUpdate
          ? requestedFeaturedCardIds
          : requestedFeaturedCardIds.filter((id) => owned.has(id));
        const profile = { ...current, displayName, featuredCardIds, theme, avatarId, avatarImage, countryCode };
        db.prepare("UPDATE users SET profile_json = ? WHERE id = ?").run(JSON.stringify(profile), user.id);
        json(res, 200, { profile });
        return true;
      }

      if (method === "POST" && path === "/api/legacy/import") {
        const body = await readJson(req);
        if (user.legacy_imported) throw new HttpError(409, "Les anciennes données ont déjà été importées.");
        if (!Array.isArray(body.cards) || body.cards.length > 100) {
          throw new HttpError(400, "L’importation est limitée à 100 cartes.");
        }
        const seen = new Set();
        const cards = body.cards.map((item) => {
          const card = packInputCard(item);
          if (seen.has(card.id)) throw new HttpError(400, "L’importation contient des cartes en double.");
          seen.add(card.id);
          if (!RARITIES.some((rarity) => rarity.id === card.rarity)) throw new HttpError(400, "Une rareté de carte est invalide.");
          return enrichCard(card);
        });
        const profileInput = body.profile && typeof body.profile === "object" ? body.profile : {};
        const displayName = typeof profileInput.displayName === "string" && profileInput.displayName.trim()
          ? profileInput.displayName.trim().slice(0, 32)
          : user.username;
        withTransaction(db, () => {
          const insert = db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, state, created_at) VALUES (?, ?, ?, 'legacy', ?)");
          const featuredCardIds = [];
          for (const card of cards) {
            const assetId = randomUUID();
            insert.run(assetId, user.id, JSON.stringify({ ...card, assetId }), card.collectedAt || new Date().toISOString());
            if (Array.isArray(profileInput.featuredCardIds) && profileInput.featuredCardIds.includes(card.id) && featuredCardIds.length < 4) {
              featuredCardIds.push(assetId);
            }
          }
          const currentProfile = JSON.parse(user.profile_json);
          db.prepare("UPDATE users SET legacy_imported = 1, profile_json = ? WHERE id = ?")
            .run(JSON.stringify({ ...currentProfile, displayName, featuredCardIds, theme: THEME_IDS.has(profileInput.theme) ? profileInput.theme : currentProfile.theme || DEFAULT_THEME_ID }), user.id);
        });
        json(res, 200, { imported: cards.length });
        return true;
      }

      if (method === "POST" && path === "/api/packs/open") {
        const body = await readJson(req);
        const packType = typeof body.type === "string" && PACK_TYPES[body.type] ? body.type : "classic";
        const now = Date.now();
        const lastAttempt = packOpenAttempts.get(user.id) || 0;
        if (packsOpening.has(user.id) || now - lastAttempt < PACK_OPEN_COOLDOWN_MS) {
          throw new HttpError(429, "Vous ouvrez les paquets trop vite. Patientez quelques secondes avant de relancer un tirage.");
        }
        packsOpening.add(user.id);
        packOpenAttempts.set(user.id, now);
        try {
          const result = await openPack(user, packType);
          json(res, 201, result);
        } finally {
          packsOpening.delete(user.id);
          packOpenAttempts.set(user.id, Date.now());
          for (const [id, timestamp] of packOpenAttempts) {
            if (Date.now() - timestamp > 60_000) packOpenAttempts.delete(id);
          }
        }
        return true;
      }

      const packCollectMatch = path.match(/^\/api\/packs\/([0-9a-f-]{36})\/collect$/i);
      if (method === "POST" && packCollectMatch) {
        const pack = db.prepare("SELECT cards_json FROM packs WHERE id = ? AND owner_id = ?").get(packCollectMatch[1], user.id);
        if (!pack) throw new HttpError(404, "Ce tirage n’est plus disponible.");
        const cards = JSON.parse(pack.cards_json);
        withTransaction(db, () => {
          const insert = db.prepare("INSERT INTO cards (asset_id, owner_id, card_json, created_at) VALUES (?, ?, ?, ?)");
          for (const card of cards) {
            const assetId = randomUUID();
            insert.run(assetId, user.id, JSON.stringify({ ...card, assetId }), card.collectedAt || new Date().toISOString());
          }
          db.prepare("DELETE FROM packs WHERE id = ? AND owner_id = ?").run(packCollectMatch[1], user.id);
        });
        const totalXp = cards.reduce((sum, card) => sum + (XP_BY_RARITY[card.rarity] || XP_PER_COLLECTED_CARD), 0);
        progression.grantXp(user.id, totalXp);
        json(res, 200, { cards: packCardsFromDb(db, user.id), collectedCount: cards.length });
        return true;
      }

      const packDiscardMatch = path.match(/^\/api\/packs\/([0-9a-f-]{36})$/i);
      if (method === "DELETE" && packDiscardMatch) {
        db.prepare("DELETE FROM packs WHERE id = ? AND owner_id = ?").run(packDiscardMatch[1], user.id);
        json(res, 200, { ok: true });
        return true;
      }

      if (method === "GET" && path === "/api/market/auctions") {
        json(res, 200, { auctions: economy.listAuctions(user.id) });
        return true;
      }
      if (method === "POST" && path === "/api/market/auctions") {
        const body = await readJson(req);
        json(res, 201, economy.createAuction(user.id, body.assetId, body.startPrice, body.durationHours));
        return true;
      }
      const bidMatch = path.match(/^\/api\/market\/auctions\/([0-9a-f-]{36})\/bid$/i);
      if (method === "POST" && bidMatch) {
        const body = await readJson(req);
        json(res, 200, economy.placeBid(user.id, bidMatch[1], body.amount));
        return true;
      }
      const cancelAuctionMatch = path.match(/^\/api\/market\/auctions\/([0-9a-f-]{36})$/i);
      if (method === "DELETE" && cancelAuctionMatch) {
        json(res, 200, economy.cancelAuction(user.id, cancelAuctionMatch[1]));
        return true;
      }
      if (method === "POST" && path === "/api/cards/sell") {
        const body = await readJson(req);
        json(res, 200, economy.sellCards(user.id, body.assetIds));
        return true;
      }
      const sellMatch = path.match(/^\/api\/cards\/([0-9a-f-]{36})\/sell$/i);
      if (method === "POST" && sellMatch) {
        json(res, 200, economy.sellCard(user.id, sellMatch[1]));
        return true;
      }

      if (method === "GET" && path === "/api/friends") {
        json(res, 200, social.listFriends(user.id));
        return true;
      }
      const friendProfileMatch = path.match(/^\/api\/friends\/([1-9]\d*)\/profile$/);
      if (method === "GET" && friendProfileMatch) {
        json(res, 200, { profile: social.friendProfile(user.id, Number(friendProfileMatch[1])) });
        return true;
      }
      const friendMessagesMatch = path.match(/^\/api\/friends\/([1-9]\d*)\/messages$/);
      if (friendMessagesMatch && method === "GET") {
        json(res, 200, social.listDirectMessages(user.id, Number(friendMessagesMatch[1])));
        return true;
      }
      if (friendMessagesMatch && method === "POST") {
        const body = await readJson(req);
        json(res, 201, social.sendDirectMessage(user.id, Number(friendMessagesMatch[1]), body.body));
        return true;
      }
      if (method === "GET" && path === "/api/guild/leaderboard") {
        json(res, 200, { leaderboard: social.friendLeaderboard(user.id) });
        return true;
      }
      const friendCardsMatch = path.match(/^\/api\/friends\/([0-9]+)\/cards$/);
      if (method === "GET" && friendCardsMatch) {
        json(res, 200, { cards: social.friendCards(user.id, Number(friendCardsMatch[1])) });
        return true;
      }
      if (method === "POST" && path === "/api/friends/requests") {
        const body = await readJson(req);
        json(res, 201, social.addFriend(user.id, body.username));
        return true;
      }
      const friendRequestMatch = path.match(/^\/api\/friends\/requests\/([0-9a-f-]{36})\/(accept|decline)$/i);
      if (method === "POST" && friendRequestMatch) {
        json(res, 200, social.respondFriend(user.id, friendRequestMatch[1], friendRequestMatch[2] === "accept"));
        return true;
      }

      if (method === "GET" && path === "/api/trades") {
        json(res, 200, { trades: social.listTrades(user.id), friends: social.listFriends(user.id).friends, serverNow: Date.now() });
        return true;
      }
      if (method === "POST" && path === "/api/trades") {
        const body = await readJson(req);
        json(res, 201, social.createTrade(user.id, body));
        return true;
      }
      const tradeItemsMatch = path.match(/^\/api\/trades\/([0-9a-f-]{36})\/items$/i);
      if (method === "POST" && tradeItemsMatch) {
        const body = await readJson(req);
        json(res, 200, social.updateTradeItems(user.id, tradeItemsMatch[1], body.assetIds));
        return true;
      }
      const tradeReadyMatch = path.match(/^\/api\/trades\/([0-9a-f-]{36})\/ready$/i);
      if (method === "POST" && tradeReadyMatch) {
        const body = await readJson(req);
        if (typeof body.ready !== "boolean") throw new HttpError(400, "La confirmation doit être vraie ou fausse.");
        json(res, 200, { ...social.setTradeReady(user.id, tradeReadyMatch[1], body.ready), serverNow: Date.now() });
        return true;
      }
      const tradeResponseMatch = path.match(/^\/api\/trades\/([0-9a-f-]{36})\/(accept|decline|cancel)$/i);
      if (method === "POST" && tradeResponseMatch) {
        const [, tradeId, action] = tradeResponseMatch;
        const result = action === "cancel"
          ? social.cancelTrade(user.id, tradeId)
          : social.respondTrade(user.id, tradeId, action === "accept");
        json(res, 200, result);
        return true;
      }

      if (method === "GET" && path === "/api/battles") {
        json(res, 200, social.listBattles(user.id));
        return true;
      }
      if (method === "POST" && path === "/api/battles") {
        const body = await readJson(req);
        json(res, 201, social.createBattle(user.id, body));
        return true;
      }
      const battleResponseMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/(accept|decline)$/i);
      if (method === "POST" && battleResponseMatch) {
        const [, battleId, action] = battleResponseMatch;
        json(res, 200, social.respondBattle(user.id, battleId, action === "accept"));
        return true;
      }
      const battleCancelMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/cancel$/i);
      if (method === "POST" && battleCancelMatch) {
        json(res, 200, social.cancelBattle(user.id, battleCancelMatch[1]));
        return true;
      }
      const battleForfeitMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/forfeit$/i);
      if (method === "POST" && battleForfeitMatch) {
        json(res, 200, social.forfeitBattle(user.id, battleForfeitMatch[1]));
        return true;
      }
      const battleDeckMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/deck$/i);
      if (method === "POST" && battleDeckMatch) {
        const body = await readJson(req);
        json(res, 200, social.setBattleDeck(user.id, battleDeckMatch[1], body.assetIds));
        return true;
      }
      const battleAttackMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/attack-card$/i);
      if (method === "POST" && battleAttackMatch) {
        const body = await readJson(req);
        json(res, 200, social.selectBattleAttackCard(user.id, battleAttackMatch[1], body.assetId));
        return true;
      }
      const battleAnswerMatch = path.match(/^\/api\/battles\/([0-9a-f-]{36})\/answer$/i);
      if (method === "POST" && battleAnswerMatch) {
        const body = await readJson(req);
        json(res, 200, social.answerBattle(user.id, battleAnswerMatch[1], body.questionId, body.answerIndex));
        return true;
      }

      if (method === "GET" && path === "/api/risk-duels") {
        json(res, 200, riskDuel.listRiskDuels(user.id));
        return true;
      }
      if (method === "POST" && path === "/api/risk-duels") {
        const body = await readJson(req);
        json(res, 201, riskDuel.createRiskDuel(user.id, body));
        return true;
      }
      if (method === "GET" && path === "/api/risk-duos") {
        json(res, 200, riskDuo.listRiskDuos(user.id));
        return true;
      }
      if (method === "POST" && path === "/api/risk-duos") {
        const body = await readJson(req);
        json(res, 201, riskDuo.createRiskDuo(user.id, body));
        return true;
      }
      const riskDuoResponseMatch = path.match(/^\/api\/risk-duos\/([0-9a-f-]{36})\/(accept|decline)$/i);
      if (method === "POST" && riskDuoResponseMatch) {
        const [, riskDuoId, action] = riskDuoResponseMatch;
        json(res, 200, riskDuo.respondRiskDuo(user.id, riskDuoId, action === "accept"));
        return true;
      }
      const riskDuoCancelMatch = path.match(/^\/api\/risk-duos\/([0-9a-f-]{36})\/cancel$/i);
      if (method === "POST" && riskDuoCancelMatch) {
        json(res, 200, riskDuo.cancelRiskDuo(user.id, riskDuoCancelMatch[1]));
        return true;
      }
      const riskDuoForfeitMatch = path.match(/^\/api\/risk-duos\/([0-9a-f-]{36})\/forfeit$/i);
      if (method === "POST" && riskDuoForfeitMatch) {
        json(res, 200, riskDuo.forfeitRiskDuo(user.id, riskDuoForfeitMatch[1]));
        return true;
      }
      const riskDuoCardMatch = path.match(/^\/api\/risk-duos\/([0-9a-f-]{36})\/card$/i);
      if (method === "POST" && riskDuoCardMatch) {
        const body = await readJson(req);
        json(res, 200, riskDuo.setRiskDuoCard(user.id, riskDuoCardMatch[1], body.assetId));
        return true;
      }
      const riskDuoAttackMatch = path.match(/^\/api\/risk-duos\/([0-9a-f-]{36})\/attack$/i);
      if (method === "POST" && riskDuoAttackMatch) {
        const body = await readJson(req);
        json(res, 200, riskDuo.attackRiskDuo(user.id, riskDuoAttackMatch[1], body.percent, body.targetId));
        return true;
      }
      const riskDuelResponseMatch = path.match(/^\/api\/risk-duels\/([0-9a-f-]{36})\/(accept|decline)$/i);
      if (method === "POST" && riskDuelResponseMatch) {
        const [, riskDuelId, action] = riskDuelResponseMatch;
        json(res, 200, riskDuel.respondRiskDuel(user.id, riskDuelId, action === "accept"));
        return true;
      }
      const riskDuelCancelMatch = path.match(/^\/api\/risk-duels\/([0-9a-f-]{36})\/cancel$/i);
      if (method === "POST" && riskDuelCancelMatch) {
        json(res, 200, riskDuel.cancelRiskDuel(user.id, riskDuelCancelMatch[1]));
        return true;
      }
      const riskDuelForfeitMatch = path.match(/^\/api\/risk-duels\/([0-9a-f-]{36})\/forfeit$/i);
      if (method === "POST" && riskDuelForfeitMatch) {
        json(res, 200, riskDuel.forfeitRiskDuel(user.id, riskDuelForfeitMatch[1]));
        return true;
      }
      const riskDuelCardMatch = path.match(/^\/api\/risk-duels\/([0-9a-f-]{36})\/card$/i);
      if (method === "POST" && riskDuelCardMatch) {
        const body = await readJson(req);
        json(res, 200, riskDuel.setRiskDuelCard(user.id, riskDuelCardMatch[1], body.assetId));
        return true;
      }
      const riskDuelAttackMatch = path.match(/^\/api\/risk-duels\/([0-9a-f-]{36})\/attack$/i);
      if (method === "POST" && riskDuelAttackMatch) {
        const body = await readJson(req);
        json(res, 200, riskDuel.attackRiskDuel(user.id, riskDuelAttackMatch[1], body.percent));
        return true;
      }

      if (method === "GET" && path === "/api/notifications") {
        json(res, 200, { notifications: social.listNotifications(user.id) });
        return true;
      }
      if (method === "POST" && path === "/api/notifications/read-all") {
        json(res, 200, social.markAllNotificationsRead(user.id));
        return true;
      }
      const notificationMatch = path.match(/^\/api\/notifications\/([0-9a-f-]{36})\/read$/i);
      if (method === "POST" && notificationMatch) {
        json(res, 200, social.markNotificationRead(user.id, notificationMatch[1]));
        return true;
      }

      if (method === "GET" && path === "/api/shop/catalog") {
        json(res, 200, shop.catalog(user));
        return true;
      }
      if (method === "GET" && path === "/api/shop/pending") {
        json(res, 200, { pending: shop.listPendingPurchases(user) });
        return true;
      }
      if (method === "POST" && path === "/api/shop/checkout") {
        const body = await readJson(req);
        const origin = req.headers.origin || `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
        json(res, 201, await shop.createCheckoutSession(user, origin, body.kind, body.itemId));
        return true;
      }
      if (method === "GET" && path === "/api/shop/verify") {
        const result = await shop.verifyCheckout(user, url.searchParams.get("session_id"));
        const freshUser = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
        json(res, 200, {
          ...result,
          user: userSummary(freshUser, allBoosterPayload(syncAllBoosterStates(db, freshUser), !!freshUser.battle_pass_active), progression),
        });
        return true;
      }

      throw new HttpError(404, path.startsWith("/api/battles")
        ? "Action Battle inconnue. Fermez Wiki Wonders puis relancez start.bat pour mettre à jour le serveur local."
        : path.startsWith("/api/risk-duels")
          ? "Action du duel du risque inconnue. Fermez Wiki Wonders puis relancez start.bat pour mettre à jour le serveur local."
          : "Cette opération n’existe pas.");
    } catch (error) {
      if (error instanceof HttpError) {
        json(res, error.status, { error: error.message });
      } else if (error instanceof Error && (error.message.includes("disponible") || error.message.includes("pseudo") || error.message.includes("amitié") || error.message.includes("enchère") || error.message.includes("mise") || error.message.includes("carte") || error.message.includes("cartes") || error.message.includes("prix") || error.message.includes("ami") || error.message.includes("offre") || error.message.includes("demande") || error.message.includes("duel") || error.message.includes("invitation") || error.message.includes("réponse") || error.message.includes("sélection") || error.message.includes("question") || error.message.includes("joueur") || error.message.includes("points"))) {
        json(res, 400, { error: error.message });
      } else {
        console.error("Wiki Wonders API error:", error);
        json(res, 500, { error: "Le serveur a rencontré une erreur. Réessayez." });
      }
      return true;
    }
  }

  handle.maintenance = () => {
    economy.settleExpiredAuctions();
    social.settleActiveBattles();
  };
  return handle;
}
