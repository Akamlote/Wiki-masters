export function preloadCardImages(cards, { createImage = () => new Image(), timeoutMs = 3200, concurrency = 5 } = {}) {
  const imageUrls = [...new Set(cards.map((card) => card.imageUrl).filter(Boolean))];
  if (!imageUrls.length) return Promise.resolve({ loaded: 0, failed: 0, timedOut: 0, timedOutUrls: [], failedUrls: [] });

  const results = new Array(imageUrls.length);
  let cursor = 0;
  async function worker() {
    while (cursor < imageUrls.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await new Promise((resolve) => {
        const image = createImage();
        let settled = false;
        const timeout = setTimeout(() => finish("timedOut"), timeoutMs);

        function finish(result) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          image.onload = null;
          image.onerror = null;
          resolve({ url: imageUrls[index], result });
        }

        image.decoding = "async";
        image.fetchPriority = index < 3 ? "high" : "auto";
        image.onload = () => finish("loaded");
        image.onerror = () => finish("failed");
        image.src = imageUrls[index];
        if (image.complete && image.naturalWidth > 0) finish("loaded");
      });
    }
  }
  const workerCount = Math.max(1, Math.min(imageUrls.length, Math.floor(concurrency) || 1));
  return Promise.all(Array.from({ length: workerCount }, worker)).then(() => ({
    loaded: results.filter(({ result }) => result === "loaded").length,
    failed: results.filter(({ result }) => result === "failed").length,
    timedOut: results.filter(({ result }) => result === "timedOut").length,
    timedOutUrls: results.filter(({ result }) => result === "timedOut").map(({ url }) => url),
    failedUrls: results.filter(({ result }) => result === "failed").map(({ url }) => url),
  }));
}
