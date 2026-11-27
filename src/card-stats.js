import { getRarity } from "./rarity.js";

export const WEAR_CONDITIONS = [
  { id: "factory-new", label: "Factory New", chance: 7, min: 0, max: 0.07 },
  { id: "minimal-wear", label: "Minimal Wear", chance: 8, min: 0.07, max: 0.15 },
  { id: "field-tested", label: "Field-Tested", chance: 23, min: 0.15, max: 0.38 },
  { id: "well-worn", label: "Well-Worn", chance: 7, min: 0.38, max: 0.45 },
  { id: "battle-scarred", label: "Battle-Scarred", chance: 55, min: 0.45, max: 1 },
];

const STAT_RANGES = {
  common: [15, 42],
  uncommon: [25, 54],
  rare: [38, 68],
  "very-rare": [52, 78],
  import: [66, 87],
  exotic: [79, 96],
  "black-market": [90, 100],
};

function randomUnit() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return bytes[0] / 0x1_0000_0000;
}

function randomInteger(min, max) {
  return min + Math.floor(randomUnit() * (max - min + 1));
}

export function rollWear() {
  const roll = randomUnit() * 100;
  let chanceEnd = 0;
  const condition = WEAR_CONDITIONS.find((item) => {
    chanceEnd += item.chance;
    return roll < chanceEnd;
  }) || WEAR_CONDITIONS[WEAR_CONDITIONS.length - 1];
  const float = condition.min + randomUnit() * (condition.max - condition.min);
  return { condition: condition.id, float: Number(Math.min(float, 0.9999).toFixed(4)) };
}

export function rollCardStats(rarityId) {
  const rarity = getRarity(rarityId);
  const [minimum, maximum] = STAT_RANGES[rarity.id] || STAT_RANGES.common;
  const total = randomInteger(minimum, maximum);
  const attack = randomInteger(Math.max(5, Math.round(total * 0.25)), Math.min(total - 5, Math.round(total * 0.75)));
  const wear = rollWear();
  return {
    attack: attack * 100,
    defense: (total - attack) * 100,
    power: total * 100,
    condition: wear.condition,
    wearFloat: wear.float,
  };
}

export function getWearCondition(condition) {
  return WEAR_CONDITIONS.find((item) => item.id === condition) || WEAR_CONDITIONS[2];
}

export function getWearCrowns(condition) {
  const crownsByCondition = {
    "factory-new": 5,
    "minimal-wear": 4,
    "field-tested": 3,
    "well-worn": 2,
    "battle-scarred": 1,
  };
  return crownsByCondition[getWearCondition(condition).id];
}

export function enrichCard(card) {
  const cardData = { ...card };
  delete cardData.isMystery;
  const rarity = getRarity(card.rarity);
  const normalized = { ...cardData, rarity: rarity.id };
  const hasStats = Number.isFinite(normalized.attack)
    && Number.isFinite(normalized.defense)
    && Number.isFinite(normalized.power)
    && Number.isFinite(normalized.wearFloat)
    && WEAR_CONDITIONS.some((condition) => condition.id === normalized.condition);
  if (hasStats) {
    return {
      ...normalized,
      attack: normalized.attack <= 100 ? normalized.attack * 100 : normalized.attack,
      defense: normalized.defense <= 100 ? normalized.defense * 100 : normalized.defense,
      power: normalized.power <= 100 ? normalized.power * 100 : normalized.power,
    };
  }
  const generated = rollCardStats(rarity.id);
  const attack = Number.isFinite(normalized.attack)
    ? (normalized.attack <= 100 ? normalized.attack * 100 : normalized.attack)
    : generated.attack;
  const defense = Number.isFinite(normalized.defense)
    ? (normalized.defense <= 100 ? normalized.defense * 100 : normalized.defense)
    : generated.defense;
  const power = Number.isFinite(normalized.power)
    ? (normalized.power <= 100 ? normalized.power * 100 : normalized.power)
    : attack + defense;
  return {
    ...normalized,
    attack,
    defense,
    power,
    condition: WEAR_CONDITIONS.some((condition) => condition.id === normalized.condition) ? normalized.condition : generated.condition,
    wearFloat: Number.isFinite(normalized.wearFloat) ? normalized.wearFloat : generated.wearFloat,
  };
}
