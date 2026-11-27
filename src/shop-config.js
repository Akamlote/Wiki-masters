// Shared configuration for the paid shop (coin bundles + battle pass), used by both the
// server (price source of truth, Stripe line items) and the client (UI labels/prices).
// All real purchases are processed through Stripe; nothing here fakes a payment.
export const SHOP_CURRENCY = "eur";

export const COIN_PACKS = [
  {
    id: "starter",
    coins: 500,
    bonusCoins: 0,
    priceCents: 199,
    label: "Pack découverte",
    tagline: "Idéal pour tenter un premier tirage prisme.",
    badge: null,
  },
  {
    id: "popular",
    coins: 1500,
    bonusCoins: 150,
    priceCents: 499,
    label: "Pack explorateur",
    tagline: "Le meilleur point de départ pour collectionner.",
    badge: "POPULAIRE",
  },
  {
    id: "premium",
    coins: 4000,
    bonusCoins: 800,
    priceCents: 999,
    label: "Pack érudit",
    tagline: "De quoi enchérir sereinement au marché.",
    badge: "MEILLEURE OFFRE",
  },
  {
    id: "ultimate",
    coins: 10000,
    bonusCoins: 3500,
    priceCents: 1999,
    label: "Pack légendaire",
    tagline: "La réserve des plus grands collectionneurs.",
    badge: "MEILLEUR RATIO",
  },
];

export const BATTLE_PASS = {
  id: "battle-pass",
  priceCents: 799,
  label: "Pass de combat",
  tagline: "Un achat unique, actif à vie sur ce compte : des paquets plus rapides et plus généreux.",
  perks: [
    "Recharge des paquets deux fois plus rapide",
    "Réserve maximale des 3 paquets doublée",
    "2× plus de cartes à chaque tirage",
  ],
  // Perk multipliers applied server-side once battle_pass_active = 1 for the account.
  rechargeDivisor: 2,
  chargeMultiplier: 2,
  yieldMultiplier: 2,
};

export function totalCoinsForPack(pack) {
  return pack.coins + (pack.bonusCoins || 0);
}

export function formatShopPrice(cents, currency = SHOP_CURRENCY) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(cents / 100);
}
