const ACCOUNTS_KEY = "wiki-wonders.accounts.v1";
const COLLECTIONS_KEY = "wiki-wonders.collections.v1";
const PROFILES_KEY = "wiki-wonders.profiles.v1";
const SESSION_KEY = "wiki-wonders.session.v1";

function readJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    throw new Error("This browser could not read your saved Wiki Wonders data.");
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error("Your browser could not save this change. Check available storage and try again.");
  }
}

export function getAccounts() {
  return readJson(ACCOUNTS_KEY, []);
}

export function saveAccount(account) {
  const accounts = getAccounts();
  accounts.push(account);
  writeJson(ACCOUNTS_KEY, accounts);
}

export function getSession() {
  return readJson(SESSION_KEY, null);
}

export function saveSession(email) {
  writeJson(SESSION_KEY, { email });
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

export function getCollection(email) {
  const collections = readJson(COLLECTIONS_KEY, {});
  return collections[email] || [];
}

export function saveCollection(email, cards) {
  const collections = readJson(COLLECTIONS_KEY, {});
  collections[email] = cards;
  writeJson(COLLECTIONS_KEY, collections);
}

export function getProfile(email) {
  const profiles = readJson(PROFILES_KEY, {});
  return profiles[email] || { displayName: email.split("@")[0], featuredCardIds: [] };
}

export function saveProfile(email, profile) {
  const profiles = readJson(PROFILES_KEY, {});
  profiles[email] = profile;
  writeJson(PROFILES_KEY, profiles);
}
