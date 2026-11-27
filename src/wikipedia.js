const WIKIPEDIA_API = "https://fr.wikipedia.org/w/api.php";
// Wikimedia asks API clients to send a descriptive User-Agent; anonymous requests without
// one are more likely to be throttled. See https://meta.wikimedia.org/wiki/User-Agent_policy
const WIKIPEDIA_USER_AGENT = "WikiWonders/1.0 (local-first hobby project; no contact URL, dev use only)";
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOnce(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": WIKIPEDIA_USER_AGENT },
    });
    if (!response.ok) {
      const retryAfter = response.headers.get("Retry-After");
      throw new Error(response.status === 429
        ? "Le service d’articles est momentanément sollicité. Patientez quelques secondes, puis réessayez."
        : "Impossible de charger le contenu demandé. Réessayez dans un instant.", {
        cause: {
          status: response.status,
          retryAfterMs: retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000 : 0,
        },
      });
    }
    const data = await response.json();
    if (data.error) {
      const throttled = ["ratelimited", "maxlag"].includes(data.error.code);
      throw new Error(throttled
        ? "Le service d’articles est momentanément sollicité. Patientez quelques secondes, puis réessayez."
        : "Impossible de charger le contenu demandé.");
    }
    return data;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Wikimedia ne répond pas dans les délais. Vérifiez votre connexion et réessayez.");
    }
    if (error instanceof TypeError) {
      throw new Error("La bibliothèque d’articles est momentanément inaccessible. Vérifiez votre connexion puis réessayez.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// Wikimedia occasionally throttles bursts of requests (HTTP 429) or has brief 5xx blips.
// Retry those transient failures with a short backoff instead of surfacing an error to the
// player immediately, since a real request is usually just one player opening one pack.
async function getJson(url, timeoutMs = 18_000, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetchOnce(url, timeoutMs);
    } catch (error) {
      lastError = error;
      const status = error?.cause?.status;
      if (attempt < retries && RETRYABLE_STATUS.has(status)) {
        await sleep(Math.min(2500, Math.max(300 * 2 ** attempt, error?.cause?.retryAfterMs || 0)));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

// Fetch page details with limited concurrency instead of firing everything at once — bursts
// of parallel requests are more likely to trigger Wikimedia's rate limiting (HTTP 429).
async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function getImageDetails(filenames) {
  if (!filenames.length) return new Map();
  const params = new URLSearchParams({
    action: "query",
    titles: filenames.map((filename) => `File:${filename}`).join("|"),
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    format: "json",
    origin: "*",
  });
  const data = await getJson(`${WIKIPEDIA_API}?${params}`);
  return new Map(Object.values(data.query?.pages || {}).flatMap((page) => {
    const image = page.imageinfo?.[0];
    if (!image) return [];
    const metadata = image.extmetadata || {};
    const filename = page.title.replace(/^File:/i, "").replaceAll("_", " ").toLocaleLowerCase();
    return [[filename, {
      descriptionUrl: image.descriptionurl,
      artist: metadata.Artist?.value?.replace(/<[^>]*>/g, "").trim() || "",
      credit: metadata.Credit?.value?.replace(/<[^>]*>/g, "").trim() || "",
      licenseName: metadata.LicenseShortName?.value?.trim() || "",
      licenseUrl: metadata.LicenseUrl?.value?.trim() || image.descriptionurl,
    }]];
  }));
}

function articleApiUrl(articleUrl) {
  try {
    const url = new URL(articleUrl);
    if (!/^https:\/\/[a-z0-9-]+\.wikipedia\.org$/i.test(url.origin)) {
      throw new Error("L’adresse de l’article Wikipédia n’est pas reconnue.");
    }
    return `${url.origin}/w/api.php`;
  } catch {
    throw new Error("L’adresse de l’article Wikipédia n’est pas reconnue.");
  }
}

export function condenseExtract(extract, { maxSentences = 4, maxLength = 540 } = {}) {
  const normalized = extract
    .replace(/={2,}[^=]+={2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";
  const sentences = normalized.split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ«“(])/u);
  let summary = sentences.slice(0, maxSentences).join(" ");
  if (summary.length > maxLength) {
    summary = `${summary.slice(0, maxLength - 3).replace(/\s+\S*$/, "")}…`;
  }
  return summary;
}

// Battle questions need a richer fact pool than the short card summary, so this fetches a
// larger live extract straight from Wikipedia at quiz time instead of reusing the already
// condensed text stored on the card. Failures are reported, never silently swallowed, so the
// caller can fall back to the stored extract and still surface that the live fetch failed.
export async function getLiveQuizExtract(title, articleUrl) {
  try {
    const apiUrl = articleApiUrl(articleUrl);
    const params = new URLSearchParams({
      action: "query",
      titles: title,
      prop: "extracts",
      explaintext: "1",
      // MediaWiki's extracts module rejects values over 1,200 characters. That
      // validation failure is returned as a warning, not as a JSON API error.
      exchars: "1200",
      format: "json",
      origin: "*",
    });
    const data = await getJson(`${apiUrl}?${params}`, 6000, 1);
    const page = Object.values(data.query?.pages || {})[0];
    const extract = condenseExtract(page?.extract || "", { maxSentences: 24, maxLength: 1200 });
    if (extract.length >= 180) return { extract, extractError: "" };
    return {
      extract: "",
      extractError: "Wikipédia n’a pas fourni assez de contenu pour générer des questions variées.",
    };
  } catch (error) {
    return {
      extract: "",
      extractError: error instanceof Error ? error.message : "Contenu Wikipédia indisponible pour cette carte.",
    };
  }
}

// Battle questions built purely from extracted facts tend to repeat the same handful of
// templates (population, founding year…). Wikipedia's own internal links give a much larger,
// naturally varied pool of real subjects genuinely connected to the article, so this fetches
// them alongside the extract to power a "which of these is linked from this article?" style
// of question. Never throws: a failure here just means fewer link-based questions are offered.
export async function getLiveQuizLinks(title, articleUrl) {
  try {
    const apiUrl = articleApiUrl(articleUrl);
    const params = new URLSearchParams({
      action: "query",
      titles: title,
      prop: "links",
      plnamespace: "0",
      pllimit: "80",
      format: "json",
      origin: "*",
    });
    const data = await getJson(`${apiUrl}?${params}`, 6000, 1);
    const page = Object.values(data.query?.pages || {})[0];
    const normalizedTitle = title.toLocaleLowerCase("fr");
    const links = (page?.links || [])
      .map((entry) => entry.title)
      .filter((linkTitle) => linkTitle
        && linkTitle.length >= 3
        && linkTitle.length <= 80
        && !/\(homonymie\)/i.test(linkTitle)
        && !/^liste\s+/i.test(linkTitle)
        && linkTitle.toLocaleLowerCase("fr") !== normalizedTitle);
    return { links, linksError: links.length ? "" : "Aucun lien exploitable n’a été trouvé dans l’article." };
  } catch (error) {
    return {
      links: [],
      linksError: error instanceof Error ? error.message : "Liens Wikipédia indisponibles pour cette carte.",
    };
  }
}

export async function getArticleSummary(title, articleUrl) {
  const apiUrl = articleApiUrl(articleUrl);
  const params = new URLSearchParams({
    action: "query",
    titles: title,
    prop: "extracts|description",
    explaintext: "1",
    exchars: "2200",
    format: "json",
    origin: "*",
  });
  try {
    const data = await getJson(`${apiUrl}?${params}`);
    const page = Object.values(data.query?.pages || {})[0];
    const summary = condenseExtract(page?.extract || "");
    if (summary.length >= 180) return { extract: summary, extractError: "" };
    const description = page?.description?.trim() || "";
    if (description.length >= 30) return { extract: description, extractError: "" };
    return {
      extract: summary,
      extractError: "Wikipédia n’a pas fourni de résumé lisible pour cet article.",
    };
  } catch (error) {
    return {
      extract: "",
      extractError: error instanceof Error ? error.message : "Résumé Wikipédia indisponible.",
    };
  }
}

export async function discoverArticles(limit = 6, { fast = false } = {}) {
  const candidateLimit = Math.min(30, limit * 5);
  const params = new URLSearchParams({
    action: "query",
    generator: "random",
    grnnamespace: "0",
    grnlimit: String(candidateLimit),
    prop: "pageimages|info|extracts",
    piprop: "thumbnail|name",
    pithumbsize: "256",
    inprop: "url",
    exintro: "1",
    explaintext: "1",
    exchars: "1000",
    format: "json",
    origin: "*",
  });
  // Pack opening needs a fast first paint. Fetch article titles, thumbnails and intro facts
  // in one request; optional image-credit and summary enrichment must not hold the roulette.
  const data = await getJson(`${WIKIPEDIA_API}?${params}`, fast ? 7000 : 18_000, fast ? 0 : 2);
  const pages = Object.values(data.query?.pages || {});
  if (!pages.length) {
    throw new Error("Wikipedia did not return any articles. Please try again.");
  }
  const pagesWithImages = pages.filter((page) => page.thumbnail?.source);
  const pagesWithoutImages = pages.filter((page) => !page.thumbnail?.source);
  const selectedPages = [...pagesWithImages, ...pagesWithoutImages].slice(0, limit);

  const cards = selectedPages.map((page) => ({
        id: String(page.pageid),
        title: page.title,
        extract: condenseExtract(page.extract || ""),
        articleUrl: page.fullurl,
        imageUrl: page.thumbnail?.source || "",
        imageName: page.pageimage || "",
        imageInfo: null,
        imageInfoError: "",
        extractError: "",
      }));
  const files = cards.map((card) => card.imageName).filter(Boolean);
  const cardsNeedingSummary = cards.filter((card) => card.extract.length < 220);
  if (fast) {
    return cards.map((card) => ({
      ...card,
      imageInfoError: card.imageName ? "Le crédit Wikimedia de cette image n’est pas disponible pour ce tirage." : "",
      extractError: card.extract.length < 180
        ? "L’article ne fournit pas encore assez de texte pour un résumé plus détaillé."
        : "",
    }));
  }
  const [imageDetails, summaries] = await Promise.all([
    getImageDetails(files).catch(() => new Map()),
    mapWithConcurrency(cardsNeedingSummary, 2, (card) => getArticleSummary(card.title, card.articleUrl)),
  ]);
  const summariesById = new Map(cardsNeedingSummary.map((card, index) => [card.id, summaries[index]]));
  return cards.map((card) => {
    const filename = card.imageName.replaceAll("_", " ").toLocaleLowerCase();
    const imageInfo = imageDetails.get(filename);
    const summary = summariesById.get(card.id);
    return {
      ...card,
      ...(summary || {}),
      imageInfo: imageInfo || null,
      imageInfoError: card.imageName && !imageInfo ? "Les crédits de cette image ne sont pas disponibles pour le moment." : "",
    };
  });
}

export async function discoverRouletteCards(limit = 15, excludeIds = new Set()) {
  const candidateLimit = Math.min(40, Math.max(limit * 3, limit));
  const params = new URLSearchParams({
    action: "query",
    generator: "random",
    grnnamespace: "0",
    grnlimit: String(candidateLimit),
    prop: "pageimages|info",
    piprop: "thumbnail|name",
    pithumbsize: "256",
    inprop: "url",
    format: "json",
    origin: "*",
  });
  const data = await getJson(`${WIKIPEDIA_API}?${params}`, 6000);
  const pages = Object.values(data.query?.pages || {});
  const selectedPages = pages
    .filter((page) => page.thumbnail?.source && !excludeIds.has(String(page.pageid)))
    .slice(0, limit);

  return selectedPages.map((page) => ({
    id: String(page.pageid),
    title: page.title,
    articleUrl: page.fullurl,
    imageUrl: page.thumbnail.source,
    imageName: page.pageimage || "",
    extract: "",
    imageInfo: null,
    imageInfoError: "",
    extractError: "",
  }));
}
