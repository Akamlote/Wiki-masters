export function sortAuctions(auctions, sortBy) {
  const date = (value) => Date.parse(value) || 0;
  return [...auctions].sort((left, right) => {
    if (sortBy === "newest") return date(right.createdAt) - date(left.createdAt);
    if (sortBy === "oldest") return date(left.createdAt) - date(right.createdAt);
    return left.endsAt - right.endsAt;
  });
}
