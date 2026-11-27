import { apiRequest } from "./api.js";
import { getLegacyInventory, signInLegacy } from "./legacy-auth.js";

function accountName(email) {
  const local = email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "").slice(0, 11) || "joueur";
  const suffix = crypto.getRandomValues(new Uint16Array(1))[0].toString(36).slice(0, 4);
  return `${local}_${suffix}`.slice(0, 18);
}

async function importLegacyInventory(email) {
  const { cards, profile } = getLegacyInventory(email);
  if (cards.length || profile) {
    await apiRequest("/legacy/import", { method: "POST", body: { cards, profile } });
  }
}

export async function createAccount(email, password, username, avatarImage = "") {
  const { user } = await apiRequest("/auth/register", {
    method: "POST",
    body: { email, password, username, avatarImage },
  });
  await importLegacyInventory(user.email);
  return user;
}

export async function signIn(email, password) {
  try {
    const result = await apiRequest("/auth/login", { method: "POST", body: { email, password } });
    return result.user;
  } catch (loginError) {
    if (loginError.status !== 401) throw loginError;
    try {
      const legacyEmail = await signInLegacy(email, password);
      const { user } = await apiRequest("/auth/register", {
        method: "POST",
        body: { email: legacyEmail, password, username: accountName(legacyEmail) },
      });
      await importLegacyInventory(user.email);
      return user;
    } catch (migrationError) {
      if (migrationError.status === 409) throw new Error("Ce compte existe déjà sur le serveur, mais le mot de passe ne correspond pas.");
      if (migrationError.status === undefined) throw migrationError;
      throw loginError;
    }
  }
}
