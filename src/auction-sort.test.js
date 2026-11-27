import assert from "node:assert/strict";
import test from "node:test";
import { sortAuctions } from "./auction-sort.js";

const sample = [
  { id: "ending-later", createdAt: "2026-01-01T00:00:00.000Z", endsAt: 30 },
  { id: "ending-soon", createdAt: "2026-01-02T00:00:00.000Z", endsAt: 10 },
  { id: "newest", createdAt: "2026-01-03T00:00:00.000Z", endsAt: 20 },
];

test("auctions sort by creation date or nearest ending time without mutating the source", () => {
  assert.deepEqual(sortAuctions(sample, "newest").map(({ id }) => id), ["newest", "ending-soon", "ending-later"]);
  assert.deepEqual(sortAuctions(sample, "oldest").map(({ id }) => id), ["ending-later", "ending-soon", "newest"]);
  assert.deepEqual(sortAuctions(sample, "ending").map(({ id }) => id), ["ending-soon", "newest", "ending-later"]);
  assert.equal(sample[0].id, "ending-later");
});
