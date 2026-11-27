let playerDropSequence = 0;

export function createPlayerDrop(card, player) {
  if (!card || typeof card.title !== "string" || typeof card.rarity !== "string") {
    throw new TypeError("A player drop requires a card title and rarity.");
  }
  return {
    id: `player-${Date.now()}-${++playerDropSequence}`,
    player,
    title: card.title,
    rarity: card.rarity,
    imageUrl: card.imageUrl || "",
    card,
    isCurrentPlayer: true,
    isSimulated: false,
    createdAt: new Date().toISOString(),
  };
}

export function mergeLiveDrops(currentDrops, serverDrops, now = Date.now()) {
  const savedArticleIds = new Set(serverDrops.map((drop) => drop.articleId).filter(Boolean));
  const unsavedPlayerDrops = currentDrops.filter((drop) => drop.isCurrentPlayer
    && !savedArticleIds.has(drop.card?.id)
    && now - Date.parse(drop.createdAt || "") < 60_000);
  const cachedRealDrops = currentDrops.filter((drop) => !drop.isCurrentPlayer);
  const realDrops = [...new Map([...cachedRealDrops, ...serverDrops, ...unsavedPlayerDrops]
    .map((drop) => [`${drop.player}:${drop.articleId || drop.id}`, drop])).values()]
    .sort((left, right) => Date.parse(right.createdAt || "") - Date.parse(left.createdAt || ""))
    .slice(0, 5);
  return realDrops;
}
