import assert from "node:assert/strict";
import test from "node:test";
import { getAuctionTerms } from "./auction-policy.js";

test("auction suggestions scale price and duration with rarity", () => {
  assert.deepEqual(getAuctionTerms("common"), { startPrice: 2, durationHours: 24 });
  assert.deepEqual(getAuctionTerms("rare"), { startPrice: 10, durationHours: 16 });
  assert.deepEqual(getAuctionTerms("black-market"), { startPrice: 100, durationHours: 4 });
  assert.ok(getAuctionTerms("black-market").startPrice > getAuctionTerms("common").startPrice);
  assert.ok(getAuctionTerms("black-market").durationHours < getAuctionTerms("common").durationHours);
});
