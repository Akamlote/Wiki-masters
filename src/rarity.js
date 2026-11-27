export const RARITIES = [
  { id: "common", label: "Courant", chance: 50, color: "#c7d2e2" },
  { id: "uncommon", label: "Inhabituel", chance: 25, color: "#45f0a0" },
  { id: "rare", label: "Rare", chance: 14, color: "#34a7ff" },
  { id: "very-rare", label: "Très rare", chance: 7, color: "#b66aff" },
  { id: "import", label: "Importé", chance: 3, color: "#ff604f" },
  { id: "exotic", label: "Exotique", chance: 0.9, color: "#ffd34e" },
  { id: "black-market", label: "Marché noir", chance: 0.1, color: "#fa72dc" },
];

const LEGACY_RARITY_IDS = {
  epic: "exotic",
  legendary: "black-market",
};

export function pickRarity(roll) {
  if (!Number.isFinite(roll) || roll < 0 || roll >= 100) {
    throw new RangeError("A rarity roll must be between 0 inclusive and 100 exclusive.");
  }
  let threshold = 0;
  return RARITIES.find((rarity) => {
    threshold += rarity.chance;
    return roll < threshold;
  }) || RARITIES[0];
}

export function rollRarity() {
  const randomBytes = new Uint32Array(1);
  crypto.getRandomValues(randomBytes);
  return pickRarity((randomBytes[0] / 0x1_0000_0000) * 100);
}

export function getRarity(id) {
  const normalizedId = LEGACY_RARITY_IDS[id] || id;
  return RARITIES.find((rarity) => rarity.id === normalizedId) || RARITIES[0];
}

export function getRarityStars(id) {
  return RARITIES.findIndex((rarity) => rarity.id === getRarity(id).id) + 1;
}
