export function getRouletteCandidates(cards, winner, limit = 15, recentIds = []) {
  const decoys = [...new Map(
    cards.filter((card) => card && card !== winner && (card.id || card.assetId) !== (winner.id || winner.assetId))
      .map((card) => [card.id || card.assetId, card]),
  ).values()];
  const imageDecoys = [...new Map(
    decoys.filter((card) => card.imageUrl).map((card) => [card.imageUrl, card]),
  ).values()];
  const candidates = imageDecoys.length >= limit
    ? imageDecoys
    : [...imageDecoys, ...decoys.filter((card) => !card.imageUrl)];

  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
  }
  const recent = new Set(recentIds);
  const fresh = candidates.filter((card) => !recent.has(card.id || card.assetId));
  const previouslyShown = candidates.filter((card) => recent.has(card.id || card.assetId));
  return [...fresh, ...previouslyShown].slice(0, limit);
}

export function makeRoulette(cards, winner, recentIds = []) {
  const winnerIndex = 26;
  const sequence = Array(31).fill(null);
  const selectedDecoys = getRouletteCandidates(cards, winner, 30, recentIds);
  const positions = Array.from({ length: sequence.length }, (_, index) => index)
    .filter((index) => index !== winnerIndex);
  if (selectedDecoys.length) {
    const startAt = Math.floor(Math.random() * selectedDecoys.length);
    positions.forEach((position, index) => {
      sequence[position] = selectedDecoys[(startAt + index) % selectedDecoys.length];
    });
  }
  sequence[winnerIndex] = winner;
  return { sequence, winnerIndex };
}

export function getRouletteDurationMs(doubleSpeed = false) {
  return doubleSpeed ? 5250 : 10500;
}
