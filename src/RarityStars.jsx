import { getRarityStars, getRarity } from "./rarity.js";

export default function RarityStars({ rarityId, large = false }) {
  const rarity = getRarity(rarityId);
  const count = getRarityStars(rarity.id);
  return (
    <span className={`rarity-stars${large ? " rarity-stars-large" : ""}`} aria-label={`${count} étoile${count > 1 ? "s" : ""} · ${rarity.label}`}>
      {Array.from({ length: count }, (_, index) => (
        <svg aria-hidden="true" key={index} viewBox="0 0 24 24">
          <path d="m12 2.5 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.5Z" />
        </svg>
      ))}
    </span>
  );
}
