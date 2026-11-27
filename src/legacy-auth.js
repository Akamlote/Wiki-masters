import { getAccounts, saveAccount } from "./storage.js";

const ITERATIONS = 210_000;

function bytesToBase64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function derivePassword(password, salt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return bytesToBase64(bits);
}

export async function signInLegacy(emailInput, password) {
  const email = emailInput.trim().toLowerCase();
  const account = getAccounts().find((candidate) => candidate.email === email);
  if (!account) throw new Error("Identifiants incorrects.");
  const candidateHash = await derivePassword(password, base64ToBytes(account.salt));
  if (candidateHash !== account.passwordHash) throw new Error("Identifiants incorrects.");
  return email;
}

export function getLegacyInventory(email) {
  let cards = [];
  let profile = null;
  try {
    cards = JSON.parse(localStorage.getItem("wiki-wonders.collections.v1") || "{}")[email] || [];
    profile = JSON.parse(localStorage.getItem("wiki-wonders.profiles.v1") || "{}")[email] || null;
  } catch {
    throw new Error("Les anciennes données locales ne peuvent pas être lues.");
  }
  return { cards, profile };
}

export function saveLegacyAccount(account) {
  saveAccount(account);
}
