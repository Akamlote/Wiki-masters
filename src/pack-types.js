// Shared configuration for the three pack tiers, used by both the server
// (booster charge bookkeeping) and the client (UI labels and countdowns).
export const PACK_TYPES = {
  classic: {
    id: "classic",
    boxId: "standard",
    maxCharges: 10,
    rechargeMs: 10 * 60 * 1000,
    label: "Paquet classique",
    tagline: "Le tirage du quotidien, à ouvrir souvent.",
  },
  rare: {
    id: "rare",
    boxId: "prism",
    maxCharges: 3,
    rechargeMs: 4 * 60 * 60 * 1000,
    label: "Paquet prisme",
    tagline: "Des découvertes bleutées et des raretés difficiles à trouver.",
  },
  legendary: {
    id: "legendary",
    boxId: "exotic",
    maxCharges: 1,
    rechargeMs: 24 * 60 * 60 * 1000,
    label: "Paquet marché noir",
    tagline: "Un tirage violet électrique, rare et spectaculaire.",
  },
};

export const PACK_TYPE_IDS = Object.keys(PACK_TYPES);
