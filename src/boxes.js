import { RARITIES } from "./rarity.js";

export const BOXES = [
  {
    id: "standard",
    name: "Classique",
    label: "Paquet classique",
    icon: "C",
    theme: "violet",
    tagline: "Le premier frisson",
    description: "Cinq découvertes variées pour commencer votre collection.",
    chances: [64, 24, 8, 3, 0.8, 0.19, 0.01],
  },
  {
    id: "import",
    name: "Importé",
    label: "Paquet importé",
    icon: "↗",
    theme: "orange",
    tagline: "Cap sur les grandes raretés",
    description: "Un voyage haut en couleur à travers les univers de Wikipédia.",
    chances: [8, 12, 22, 24, 22, 10, 2],
  },
  {
    id: "prism",
    name: "Prisme",
    label: "Paquet prisme",
    icon: "P",
    theme: "blue",
    tagline: "Toutes les couleurs s’illuminent",
    description: "Des découvertes éclatantes parmi les cartes rares et très rares.",
    chances: [37, 30, 19, 9, 4, 0.9, 0.1],
  },
  {
    id: "exotic",
    name: "Marché noir",
    label: "Paquet marché noir",
    icon: "M",
    theme: "black-market",
    tagline: "Pour les collectionneurs audacieux",
    description: "Un tirage violet électrique, pour tenter les raretés les plus convoitées.",
    chances: [22, 26, 24, 16, 8, 3.5, 0.5],
  },
  {
    id: "black-market",
    name: "Marché noir",
    label: "Paquet marché noir",
    icon: "M",
    theme: "black-market",
    tagline: "Un tirage violet électrique",
    description: "Un paquet mystérieux aux reflets rose, violet et noir.",
    chances: [0, 5, 10, 20, 30, 25, 10],
  },
  {
    id: "archive",
    name: "Archive",
    label: "Paquet des archives",
    icon: "A",
    theme: "green",
    tagline: "Les curiosités d’un autre temps",
    description: "Un parcours pensé pour explorer les cartes moins communes.",
    chances: [30, 25, 20, 12, 8, 4, 1],
  },
];

export function getBox(id) {
  return BOXES.find((box) => box.id === id) || BOXES[0];
}

export function getBoxRarities(boxOrId) {
  const box = typeof boxOrId === "string" ? getBox(boxOrId) : boxOrId;
  return RARITIES.map((rarity, index) => ({ ...rarity, chance: box.chances[index] }));
}

function secureRandomPercent() {
  const randomBytes = new Uint32Array(1);
  crypto.getRandomValues(randomBytes);
  return (randomBytes[0] / 0x1_0000_0000) * 100;
}

export function rollBoxRarity(boxOrId, roll = secureRandomPercent()) {
  if (!Number.isFinite(roll) || roll < 0 || roll >= 100) {
    throw new RangeError("A box rarity roll must be between 0 inclusive and 100 exclusive.");
  }
  const rarities = getBoxRarities(boxOrId);
  let threshold = 0;
  const rarity = rarities.find((item) => {
    threshold += item.chance;
    return roll < threshold;
  });
  if (!rarity) throw new Error("Box rarity probabilities must total 100 percent.");
  return rarity;
}
