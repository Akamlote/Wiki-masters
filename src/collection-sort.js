import { RARITIES, getRarity } from "./rarity.js";

const rarityOrder = new Map(RARITIES.map((rarity, index) => [rarity.id, index]));

function wearValue(card) {
  if (Number.isFinite(card.wearFloat)) return card.wearFloat;
  const byCondition = {
    "factory-new": 0.03,
    "minimal-wear": 0.11,
    "field-tested": 0.265,
    "well-worn": 0.415,
    "battle-scarred": 0.72,
  };
  return byCondition[card.condition] ?? 0.5;
}

export function sortCollectionCards(cards, sortBy = "recent") {
  return cards.map((card, index) => ({ card, index })).sort((left, right) => {
    const a = left.card;
    const b = right.card;
    let comparison = 0;
    switch (sortBy) {
      case "name-asc":
        comparison = a.title.localeCompare(b.title, "fr", { sensitivity: "base" });
        break;
      case "name-desc":
        comparison = b.title.localeCompare(a.title, "fr", { sensitivity: "base" });
        break;
      case "rarity-desc":
        comparison = (rarityOrder.get(getRarity(b.rarity).id) ?? 0) - (rarityOrder.get(getRarity(a.rarity).id) ?? 0);
        break;
      case "rarity-asc":
        comparison = (rarityOrder.get(getRarity(a.rarity).id) ?? 0) - (rarityOrder.get(getRarity(b.rarity).id) ?? 0);
        break;
      case "worn":
        comparison = wearValue(b) - wearValue(a);
        break;
      case "clean":
        comparison = wearValue(a) - wearValue(b);
        break;
      case "power":
        comparison = (b.power || 0) - (a.power || 0);
        break;
      case "rarity-power":
        comparison = (rarityOrder.get(getRarity(b.rarity).id) ?? 0) - (rarityOrder.get(getRarity(a.rarity).id) ?? 0)
          || (b.power || 0) - (a.power || 0);
        break;
      default:
        return left.index - right.index;
    }
    return comparison || left.index - right.index;
  }).map(({ card }) => card);
}
