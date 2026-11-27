import test from "node:test";
import assert from "node:assert/strict";
import { selectFreshArticles } from "./card-pool.js";

test("a box only gets unique articles not already owned by the collector", () => {
  const knownIds = new Set(["owned"]);
  const discoveries = [
    { id: "owned" },
    { id: "new-1" },
    { id: "new-1" },
    { id: "new-2" },
    { id: "" },
    { id: "new-3" },
  ];

  const fresh = selectFreshArticles(discoveries, knownIds, 5);

  assert.deepEqual(fresh.map((card) => card.id), ["new-1", "new-2", "new-3"]);
  assert.deepEqual([...knownIds], ["owned"]);
});

test("article selection fills only up to the requested number of unique cards", () => {
  const discoveries = Array.from({ length: 8 }, (_, index) => ({ id: `article-${index % 3}` }));
  assert.deepEqual(
    selectFreshArticles(discoveries, new Set(), 2).map((card) => card.id),
    ["article-0", "article-1"],
  );
});
