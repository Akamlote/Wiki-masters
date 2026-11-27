import { getRarity } from "./rarity.js";

const AUCTION_TERMS = {
  common: { startPrice: 2, durationHours: 24 },
  uncommon: { startPrice: 5, durationHours: 20 },
  rare: { startPrice: 10, durationHours: 16 },
  "very-rare": { startPrice: 20, durationHours: 12 },
  import: { startPrice: 35, durationHours: 8 },
  exotic: { startPrice: 60, durationHours: 6 },
  "black-market": { startPrice: 100, durationHours: 4 },
};

export function getAuctionTerms(rarity) {
  return AUCTION_TERMS[getRarity(rarity).id];
}
