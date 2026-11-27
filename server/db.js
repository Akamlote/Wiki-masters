import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(filename = resolve("data", "wiki-wonders.sqlite")) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
      profile_json TEXT NOT NULL DEFAULT '{}',
      last_seen_at TEXT,
      legacy_imported INTEGER NOT NULL DEFAULT 0 CHECK (legacy_imported IN (0, 1)),
      booster_charges INTEGER NOT NULL DEFAULT 10 CHECK (booster_charges >= 0),
      booster_updated_at INTEGER NOT NULL DEFAULT 0,
      booster_rare_charges INTEGER NOT NULL DEFAULT 3 CHECK (booster_rare_charges >= 0),
      booster_rare_updated_at INTEGER NOT NULL DEFAULT 0,
      booster_legendary_charges INTEGER NOT NULL DEFAULT 1 CHECK (booster_legendary_charges >= 0),
      booster_legendary_updated_at INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cards (
      asset_id TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_json TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'owned' CHECK (state IN ('owned', 'auction', 'trade')),
      lock_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS cards_owner_state ON cards(owner_id, state);
    CREATE TABLE IF NOT EXISTS packs (
      id TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cards_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auctions (
      id TEXT PRIMARY KEY,
      seller_id INTEGER NOT NULL REFERENCES users(id),
      asset_id TEXT NOT NULL UNIQUE REFERENCES cards(asset_id),
      start_price INTEGER NOT NULL CHECK (start_price > 0),
      current_bid INTEGER NOT NULL DEFAULT 0 CHECK (current_bid >= 0),
      high_bidder_id INTEGER REFERENCES users(id),
      ends_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'sold', 'cancelled', 'expired'))
    );
    CREATE TABLE IF NOT EXISTS auction_bids (
      id INTEGER PRIMARY KEY,
      auction_id TEXT NOT NULL REFERENCES auctions(id),
      bidder_id INTEGER NOT NULL REFERENCES users(id),
      amount INTEGER NOT NULL CHECK (amount > 0),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auction_bids_history ON auction_bids(auction_id, id DESC);
    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
      created_at TEXT NOT NULL,
      CHECK (requester_id != recipient_id),
      UNIQUE (requester_id, recipient_id)
    );
    CREATE TABLE IF NOT EXISTS direct_messages (
      id INTEGER PRIMARY KEY,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
      created_at TEXT NOT NULL,
      read_at TEXT,
      CHECK (sender_id != recipient_id)
    );
    CREATE INDEX IF NOT EXISTS direct_messages_pair ON direct_messages(sender_id, recipient_id, id DESC);
    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      offer_ids_json TEXT NOT NULL,
      request_ids_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
      created_at TEXT NOT NULL,
      accepted_at TEXT,
      proposer_ready INTEGER NOT NULL DEFAULT 0 CHECK (proposer_ready IN (0, 1)),
      recipient_ready INTEGER NOT NULL DEFAULT 0 CHECK (recipient_ready IN (0, 1)),
      countdown_ends_at INTEGER,
      CHECK (proposer_id != recipient_id)
    );
    CREATE TABLE IF NOT EXISTS battles (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'selecting', 'active', 'completed', 'declined', 'cancelled')),
      proposer_deck_json TEXT NOT NULL DEFAULT '[]',
      recipient_deck_json TEXT NOT NULL DEFAULT '[]',
      turn_index INTEGER NOT NULL DEFAULT 0,
      question_index INTEGER NOT NULL DEFAULT 0,
      current_question_json TEXT,
      question_started_at INTEGER,
      hit_points_json TEXT NOT NULL DEFAULT '{}',
      log_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (proposer_id != recipient_id)
    );
    CREATE INDEX IF NOT EXISTS battles_players_status ON battles(proposer_id, recipient_id, status);
    CREATE TABLE IF NOT EXISTS risk_duels (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'selecting', 'active', 'completed', 'declined', 'cancelled')),
      mode TEXT NOT NULL DEFAULT 'classic' CHECK (mode IN ('classic', 'deathmatch')),
      proposer_card_json TEXT,
      recipient_card_json TEXT,
      proposer_hp INTEGER NOT NULL DEFAULT 100,
      recipient_hp INTEGER NOT NULL DEFAULT 100,
      turn_index INTEGER NOT NULL DEFAULT 0,
      log_json TEXT NOT NULL DEFAULT '[]',
      winner_id INTEGER REFERENCES users(id),
      forfeited_by INTEGER REFERENCES users(id),
      coin_reward INTEGER NOT NULL DEFAULT 0,
      card_transfers_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (proposer_id != recipient_id)
    );
    CREATE INDEX IF NOT EXISTS risk_duels_players_status ON risk_duels(proposer_id, recipient_id, status);
    CREATE TABLE IF NOT EXISTS risk_duo_duels (
      id TEXT PRIMARY KEY,
      proposer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      teammate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      opponent_one_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      opponent_two_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'selecting', 'active', 'completed', 'declined', 'cancelled')),
      mode TEXT NOT NULL DEFAULT 'classic' CHECK (mode IN ('classic', 'deathmatch')),
      accepted_json TEXT NOT NULL DEFAULT '[]',
      cards_json TEXT NOT NULL DEFAULT '{}',
      hit_points_json TEXT NOT NULL DEFAULT '{}',
      turn_index INTEGER NOT NULL DEFAULT 0,
      log_json TEXT NOT NULL DEFAULT '[]',
      winner_team TEXT,
      forfeited_by INTEGER REFERENCES users(id),
      coin_reward INTEGER NOT NULL DEFAULT 0,
      card_transfers_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (proposer_id != teammate_id AND proposer_id != opponent_one_id AND proposer_id != opponent_two_id
        AND teammate_id != opponent_one_id AND teammate_id != opponent_two_id AND opponent_one_id != opponent_two_id)
    );
    CREATE INDEX IF NOT EXISTS risk_duo_players_status ON risk_duo_duels(proposer_id, teammate_id, opponent_one_id, opponent_two_id, status);
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      read_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notifications_user_created ON notifications(user_id, created_at DESC);
  `);
  const tradeColumns = new Set(db.prepare("PRAGMA table_info(trades)").all().map((column) => column.name));
  const tradeMigrations = [
    ["accepted_at", "TEXT"],
    ["proposer_ready", "INTEGER NOT NULL DEFAULT 0"],
    ["recipient_ready", "INTEGER NOT NULL DEFAULT 0"],
    ["countdown_ends_at", "INTEGER"],
  ];
  for (const [name, definition] of tradeMigrations) {
    if (!tradeColumns.has(name)) db.exec(`ALTER TABLE trades ADD COLUMN ${name} ${definition}`);
  }
  const userColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map((column) => column.name));
  const userMigrations = [
    ["booster_charges", "INTEGER NOT NULL DEFAULT 10"],
    ["booster_updated_at", "INTEGER NOT NULL DEFAULT 0"],
    ["booster_rare_charges", "INTEGER NOT NULL DEFAULT 3"],
    ["booster_rare_updated_at", "INTEGER NOT NULL DEFAULT 0"],
    ["booster_legendary_charges", "INTEGER NOT NULL DEFAULT 1"],
    ["booster_legendary_updated_at", "INTEGER NOT NULL DEFAULT 0"],
    ["xp", "INTEGER NOT NULL DEFAULT 0"],
    ["last_seen_at", "TEXT"],
  ];
  for (const [name, definition] of userMigrations) {
    if (!userColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
  const riskDuelColumns = new Set(db.prepare("PRAGMA table_info(risk_duels)").all().map((column) => column.name));
  const riskDuelMigrations = [
    ["mode", "TEXT NOT NULL DEFAULT 'classic' CHECK (mode IN ('classic', 'deathmatch'))"],
    ["card_transfers_json", "TEXT NOT NULL DEFAULT '[]'"],
  ];
  for (const [name, definition] of riskDuelMigrations) {
    if (!riskDuelColumns.has(name)) db.exec(`ALTER TABLE risk_duels ADD COLUMN ${name} ${definition}`);
  }
  const riskDuoColumns = new Set(db.prepare("PRAGMA table_info(risk_duo_duels)").all().map((column) => column.name));
  const riskDuoMigrations = [
    ["mode", "TEXT NOT NULL DEFAULT 'classic' CHECK (mode IN ('classic', 'deathmatch'))"],
    ["card_transfers_json", "TEXT NOT NULL DEFAULT '[]'"],
  ];
  for (const [name, definition] of riskDuoMigrations) {
    if (!riskDuoColumns.has(name)) db.exec(`ALTER TABLE risk_duo_duels ADD COLUMN ${name} ${definition}`);
  }
  const auctionColumns = new Set(db.prepare("PRAGMA table_info(auctions)").all().map((column) => column.name));
  if (!auctionColumns.has("created_at")) db.exec("ALTER TABLE auctions ADD COLUMN created_at TEXT NOT NULL DEFAULT ''");
  db.exec(`UPDATE auctions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', (ends_at / 1000.0) - 86400, 'unixepoch') WHERE created_at = ''`);

  const battleColumns = new Set(db.prepare("PRAGMA table_info(battles)").all().map((column) => column.name));
  const battleMigrations = [
    ["attack_card_json", "TEXT"],
    ["attack_selection_started_at", "INTEGER"],
    ["round_rewards_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["proposer_points", "INTEGER NOT NULL DEFAULT 0"],
    ["recipient_points", "INTEGER NOT NULL DEFAULT 0"],
    ["forfeited_by", "INTEGER REFERENCES users(id)"],
    ["coin_reward", "INTEGER NOT NULL DEFAULT 0"],
  ];
  for (const [name, definition] of battleMigrations) {
    if (!battleColumns.has(name)) db.exec(`ALTER TABLE battles ADD COLUMN ${name} ${definition}`);
  }
  if (!userColumns.has("battle_points")) db.exec("ALTER TABLE users ADD COLUMN battle_points INTEGER NOT NULL DEFAULT 0");
  db.exec(`UPDATE users SET battle_points = COALESCE((
    SELECT SUM(CASE WHEN b.proposer_id = users.id THEN b.proposer_points ELSE b.recipient_points END)
    FROM battles b WHERE b.status = 'completed'
  ), 0) WHERE battle_points = 0`);
  if (!userColumns.has("battle_pass_active")) db.exec("ALTER TABLE users ADD COLUMN battle_pass_active INTEGER NOT NULL DEFAULT 0 CHECK (battle_pass_active IN (0, 1))");
  db.exec(`
    CREATE TABLE IF NOT EXISTS shop_purchases (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('coins', 'battlepass')),
      item_id TEXT NOT NULL,
      stripe_session_id TEXT NOT NULL UNIQUE,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'eur',
      coins_awarded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS shop_purchases_user_created ON shop_purchases(user_id, created_at DESC);
  `);
  return db;
}

export function withTransaction(db, callback) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
