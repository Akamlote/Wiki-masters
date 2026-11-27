import test from "node:test";
import assert from "node:assert/strict";
import { getRouletteCandidates, getRouletteDurationMs, makeRoulette } from "./roulette.js";

test("the winning card stays visible while a pool of up to thirty unique cards repeats", () => {
  const winner = { id: "winner", title: "Visible winner" };
  const decoys = Array.from({ length: 20 }, (_, index) => ({ id: `decoy-${index}`, imageUrl: `https://example.test/${index}.jpg` }));
  const { sequence, winnerIndex } = makeRoulette([...decoys, winner, decoys[0]], winner);

  assert.equal(sequence.length, 31);
  assert.equal(winnerIndex, 26);
  assert.equal(sequence[winnerIndex], winner);
  assert.equal(sequence[winnerIndex].title, "Visible winner");
  const visibleDecoys = sequence.filter((card, index) => card && index !== winnerIndex);
  assert.equal(visibleDecoys.length, 30);
  assert.equal(new Set(visibleDecoys.map((card) => card.id)).size, 20);
  assert.ok(visibleDecoys.every((card) => decoys.includes(card)));
  assert.ok(visibleDecoys.every((card, index) => card.id !== visibleDecoys[index - 1]?.id));
});

test("roulette candidates prioritize loaded-image cards and cap the image pool at fifteen", () => {
  const winner = { id: "winner" };
  const cards = [
    ...Array.from({ length: 8 }, (_, index) => ({ id: `no-image-${index}` })),
    ...Array.from({ length: 20 }, (_, index) => ({ id: `image-${index}`, imageUrl: `https://example.test/${index}.jpg` })),
    winner,
  ];
  const candidates = getRouletteCandidates(cards, winner);
  assert.equal(candidates.length, 15);
  assert.ok(candidates.every((card) => card.imageUrl));
});

test("roulette prefers articles not used in the recent spins", () => {
  const winner = { id: "winner" };
  const recentIds = Array.from({ length: 15 }, (_, index) => `card-${index}`);
  const cards = [
    ...recentIds.map((id) => ({ id, imageUrl: `https://example.test/${id}.jpg` })),
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `fresh-${index}`,
      imageUrl: `https://example.test/fresh-${index}.jpg`,
    })),
    winner,
  ];
  const candidates = getRouletteCandidates(cards, winner, 15, recentIds);

  assert.equal(candidates.length, 15);
  assert.ok(candidates.slice(0, 5).every((card) => card.id.startsWith("fresh-")));
});

test("roulette candidates do not repeat the same thumbnail under different article titles", () => {
  const winner = { id: "winner" };
  const duplicates = Array.from({ length: 20 }, (_, index) => ({
    id: `duplicate-${index}`,
    imageUrl: "https://example.test/shared.jpg",
  }));
  const unique = { id: "unique", imageUrl: "https://example.test/unique.jpg" };
  const candidates = getRouletteCandidates([...duplicates, unique, winner], winner);
  assert.equal(candidates.filter((card) => card.imageUrl === "https://example.test/shared.jpg").length, 1);
  assert.ok(candidates.some((card) => card.id === "unique"));
});

test("when there are no decoys, blank spaces stay neutral and the winner remains visible", () => {
  const winner = { id: "only-card", title: "Visible card" };
  const { sequence, winnerIndex } = makeRoulette([winner], winner);

  assert.equal(sequence[winnerIndex], winner);
  assert.ok(sequence.every((card, index) => index === winnerIndex || card === null));
});

test("double-speed roulette runs in exactly half the normal animation time", () => {
  assert.equal(getRouletteDurationMs(false), 10500);
  assert.equal(getRouletteDurationMs(true), 5250);
});
