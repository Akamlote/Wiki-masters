import test from "node:test";
import assert from "node:assert/strict";
import { preloadCardImages } from "./image-preloader.js";

function createMockImage(outcome) {
  return () => {
    const image = { complete: false, naturalWidth: 0, src: "" };
    Object.defineProperty(image, "src", {
      set(value) {
        this.url = value;
        if (outcome === "loaded") queueMicrotask(() => image.onload?.());
        if (outcome === "failed") queueMicrotask(() => image.onerror?.());
      },
    });
    return image;
  };
}

test("roulette image preloading deduplicates urls and reports load failures", async () => {
  const result = await preloadCardImages([
    { imageUrl: "https://images.example/one.jpg" },
    { imageUrl: "https://images.example/one.jpg" },
    { imageUrl: "https://images.example/two.jpg" },
  ], { createImage: createMockImage("loaded"), timeoutMs: 30 });

  assert.deepEqual(result, { loaded: 2, failed: 0, timedOut: 0, timedOutUrls: [], failedUrls: [] });
});

test("failed images are counted while the caller can continue with fallback artwork", async () => {
  const result = await preloadCardImages([{ imageUrl: "https://images.example/broken.jpg" }], {
    createImage: createMockImage("failed"),
    timeoutMs: 30,
  });
  assert.deepEqual(result, {
    loaded: 0,
    failed: 1,
    timedOut: 0,
    timedOutUrls: [],
    failedUrls: ["https://images.example/broken.jpg"],
  });
});

test("timed-out images are reported so the reel can use its visible fallback before spinning", async () => {
  const result = await preloadCardImages([{ imageUrl: "https://images.example/slow.jpg" }], {
    createImage: createMockImage("pending"),
    timeoutMs: 5,
  });
  assert.deepEqual(result, {
    loaded: 0,
    failed: 0,
    timedOut: 1,
    timedOutUrls: ["https://images.example/slow.jpg"],
    failedUrls: [],
  });
});

test("image preloading limits concurrent downloads while prioritizing the first cards", async () => {
  let active = 0;
  let peak = 0;
  const priorities = [];
  const result = await preloadCardImages(
    Array.from({ length: 6 }, (_, index) => ({ imageUrl: `https://images.example/${index}.jpg` })),
    {
      concurrency: 2,
      timeoutMs: 100,
      createImage: () => {
        const image = { complete: false, naturalWidth: 0 };
        Object.defineProperty(image, "src", {
          set() {
            active += 1;
            peak = Math.max(peak, active);
            setTimeout(() => {
              active -= 1;
              image.onload?.();
            }, 5);
          },
        });
        Object.defineProperty(image, "fetchPriority", {
          set(value) { priorities.push(value); },
        });
        return image;
      },
    },
  );

  assert.equal(result.loaded, 6);
  assert.equal(peak, 2);
  assert.deepEqual(priorities.slice(0, 3), ["high", "high", "high"]);
  assert.ok(priorities.slice(3).every((priority) => priority === "auto"));
});
