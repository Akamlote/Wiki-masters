export function selectFreshArticles(discoveries, knownIds, limit) {
  if (limit <= 0) return [];
  const uniqueIds = new Set(knownIds);
  const fresh = [];
  for (const card of discoveries) {
    if (!card?.id || uniqueIds.has(card.id)) continue;
    uniqueIds.add(card.id);
    fresh.push(card);
    if (fresh.length === limit) break;
  }
  return fresh;
}
